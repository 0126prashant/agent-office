"""Runs the team: hiring, whose turn it is, surprises, fights, and when to stop."""

import asyncio
import logging
import math
import random as chance
import re
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field

import aiohttp

from .ai import Ai, AiError
from .config import Config
from .people import MOODS, NATURES, SURPRISE_KINDS, TONES, shuffle
from .prompts import check_prompt, describe_state, final_prompt, hire_prompt, surprise_prompt, turn_prompt

log = logging.getLogger(__name__)

MANAGER = "Manager"
EVERYONE = "Everyone"
BOSS = "Boss"
NEWS = "News"
# Extra turns the team gets each time the boss says something.
TURNS_FOR_BOSS = 5
MAX_BACK_AND_FORTH = 4
# Turns the team gets to deal with one surprise before the next can come.
TURNS_TO_RECOVER = 5
# Part of the cost limit kept aside so the final plan can still be written.
TALK_SHARE = 0.85
# Extra turns for each person when the team also fights about whose fault things are.
TURNS_FOR_BLAME = 2


@dataclass
class Agent:
    name: str
    role: str = "Helper"
    task: str = ""
    nature: dict = field(default_factory=dict)
    tone: str = "normal"
    gender: str | None = None
    cares: str = "doing the job well"
    decisions: list[str] = field(default_factory=list)
    decision_languages: list[str] = field(default_factory=list)
    doing: str = ""
    doing_language: str = "english"
    done: bool = False
    last_spoke: int = -1


@dataclass
class Settings:
    """These can be changed while the run is going.

    `language` is read before every AI call. `tone_changes` holds what the boss
    has asked for as (who, tone), where the tone "auto" leaves it to the Manager.
    With `blame` on, people fight about whose fault things are.
    """

    language: str = "english"
    tone: str = "auto"
    blame: bool = False
    tone_changes: list[tuple[str, str]] = field(default_factory=list)


def tidy(value, longest: int = 600) -> str:
    """Text from the AI, without symbols and extra spaces."""
    if not isinstance(value, str):
        return ""
    return re.sub(r"\s+", " ", re.sub(r"[*#`]", "", value)).strip()[:longest]


def rows(value) -> list[dict]:
    return [row for row in value if isinstance(row, dict)] if isinstance(value, list) else []


def texts(value) -> list[str]:
    return [text for text in map(tidy, value) if text] if isinstance(value, list) else []


def same_name(a: str, b: str) -> bool:
    return a.lower() == b.lower()


def amount(value) -> int | float:
    """A number from the AI, or 0 if it is not one. Some answers have it as text."""
    try:
        number = float(value)
    except (TypeError, ValueError):
        return 0
    if not math.isfinite(number):
        return 0
    return int(number) if number.is_integer() else number


def read_team(answer: dict, max_agents: int, random: Callable[[], float] = chance.random) -> list[Agent]:
    natures = shuffle(NATURES, random)
    team = []
    for raw in rows(answer.get("team")):
        name = tidy(raw.get("name"), 30)
        task = tidy(raw.get("task"))
        if not name or not task:
            continue
        if any(same_name(used, name) for used in (MANAGER, EVERYONE, BOSS, NEWS, *(a.name for a in team))):
            continue
        tone, gender = raw.get("tone"), raw.get("gender")
        team.append(Agent(
            name=name,
            role=tidy(raw.get("role"), 40) or "Helper",
            task=task,
            nature=natures[len(team)],
            tone=tone if tone in list(TONES) else "normal",
            gender=gender if gender in ("male", "female") else None,
            cares=tidy(raw.get("cares"), 200) or "doing the job well",
        ))
        if len(team) == max_agents:
            break
    return team


def read_plan(answer: dict) -> dict:
    sections = [{"heading": tidy(s.get("heading"), 120), "points": texts(s.get("points"))} for s in rows(answer.get("sections"))]
    costs = [{"item": tidy(c.get("item"), 160), "amount": amount(c.get("amount"))} for c in rows(answer.get("costs"))]
    surprises = [{"what": tidy(s.get("what")), "fix": tidy(s.get("fix"))} for s in rows(answer.get("surprises"))]
    return {
        "title": tidy(answer.get("title"), 120) or "Final plan",
        "summary": tidy(answer.get("summary"), 1200),
        "sections": [s for s in sections if s["heading"] and s["points"]],
        "costs": [c for c in costs if c["item"] and c["amount"] > 0],
        "surprises": [s for s in surprises if s["what"] and s["fix"]],
        "open": texts(answer.get("open")),
    }


def pick_next(team: list[Agent], messages: list[dict]) -> str:
    """Picks who talks next: the person spoken to, or else whoever has been quiet longest."""
    last = messages[-1]
    quiet_first = sorted(team, key=lambda a: (a.done, a.last_spoke))
    quietest = next((a for a in quiet_first if a.name != last["from"]), quiet_first[0])
    if last["to"] in (EVERYONE, BOSS):
        return quietest.name
    # Someone who has finished only speaks again if a reply is really needed.
    if not last.get("needsAnswer") and any(a.name == last["to"] and a.done for a in team):
        return quietest.name

    pair = {last["from"], last["to"]}
    back_and_forth = 0
    for message in reversed(messages):
        if message["from"] not in pair or message["to"] not in pair:
            break
        back_and_forth += 1
    # With one agent, the agent and the Manager are the only two people here.
    if back_and_forth >= MAX_BACK_AND_FORTH and len(team) > 1:
        return next((a for a in quiet_first if a.name not in pair), quietest).name
    return last["to"]


async def at_once() -> None:
    """Nobody is watching, so nothing has to wait."""


class Office:
    """Runs one goal from start to finish and reports everything through `emit`.

    `inbox` is a list the caller can add boss messages to, as (to, text), while
    the run is going. `wait_for_viewer` holds the next turn until the viewer has
    caught up. After the `closing` event it is too late for the boss to speak.
    """

    def __init__(
        self, goal: str, *, config: Config, http: aiohttp.ClientSession, emit: Callable[[str, dict], None],
        max_agents: int = 10, cost_limit: float = 20, surprises: bool = True, settings: Settings | None = None,
        inbox: list[tuple[str, str]] | None = None, wait_for_viewer: Callable[[], Awaitable[None]] = at_once,
        random: Callable[[], float] = chance.random, retry_delay: float = 2,
    ):
        self.goal = goal
        self.emit = emit
        self.max_agents = max_agents
        self.cost_limit = cost_limit
        self.surprises = surprises
        self.settings = settings or Settings()
        self.inbox = inbox if inbox is not None else []
        self.wait_for_viewer = wait_for_viewer
        self.random = random
        self.ai = Ai(config, http, on_cost=lambda cost: emit("cost", cost), retry_delay=retry_delay)

        self.team: list[Agent] = []
        self.messages: list[dict] = []
        self.kinds = shuffle(SURPRISE_KINDS, random)
        self.news: list[str] = []
        self.boss_said: list[str] = []
        # What the boss chose, for everyone and for single people.
        self.tone_for_everyone = self.settings.tone
        self.own_tones: dict[str, str] = {}
        # The name of the person who must speak next, because of news or the boss.
        self.must_react: str | None = None
        # How often each person has been blamed.
        self.blamed: dict[str, int] = {}
        # True near the end of a fight, when it is time to make up.
        self.cooling = False
        # Who still has to speak in the make-up scene that closes a fight, or None before it.
        self.make_up: list[str] | None = None

    async def run(self) -> None:
        """Always finishes with exactly one `end` event. Cancel the task to stop the run."""
        try:
            await self.hire()
            reason = await self.discuss()
            await self.write_plan()
            self.emit("end", {"reason": reason})
        except asyncio.CancelledError:
            self.emit("end", {"reason": "stopped"})
        except AiError as err:
            self.emit("end", {"reason": "error", "message": str(err)})
        except Exception:
            log.exception("The run failed")
            self.emit("end", {"reason": "error", "message": "Something went wrong inside the app."})

    # Small helpers

    def agent(self, name: str) -> Agent | None:
        return next((a for a in self.team if a.name == name), None)

    def state(self, recent: int = 24) -> str:
        return describe_state(self.team, self.messages, recent=recent, boss_said=self.boss_said)

    def resolve_name(self, name, speaker: str) -> str:
        wanted = tidy(name, 40)
        found = next((n for n in (MANAGER, BOSS, *(a.name for a in self.team)) if same_name(n, wanted)), None)
        return found if found and found != speaker else EVERYONE

    def decided_share(self) -> float:
        return sum(bool(a.decisions) for a in self.team) / len(self.team)

    def blame_now(self) -> str | None:
        if not self.settings.blame:
            return None
        return "cooling" if self.cooling else "on"

    # Ways of talking

    def chosen_tone(self, name: str) -> str:
        return self.own_tones.get(name, self.tone_for_everyone)

    def tone_of(self, name: str) -> str:
        chosen = self.chosen_tone(name)
        if chosen != "auto":
            return chosen
        agent = self.agent(name)
        return agent.tone if agent else "normal"

    def tones(self) -> dict:
        return {
            "now": {name: self.tone_of(name) for name in (MANAGER, *(a.name for a in self.team))},
            "chosen": {"everyone": self.tone_for_everyone, "own": dict(self.own_tones)},
        }

    def apply_tone_changes(self) -> bool:
        """Uses the tones the boss has asked for. Says whether there were any."""
        changes = self.settings.tone_changes[:]
        self.settings.tone_changes.clear()
        for who, tone in changes:
            name = self.resolve_name(who, BOSS)
            if name == EVERYONE:
                self.tone_for_everyone = tone
                self.own_tones = {}
            else:
                self.own_tones[name] = tone
            self.emit("tones", {"by": BOSS, "who": name, "tone": tone, **self.tones()})
        return bool(changes)

    def manager_tones(self, wanted) -> None:
        """The Manager can change tones too, but never one the boss has chosen."""
        for change in rows(wanted):
            name, tone = tidy(change.get("name"), 40), change.get("tone")
            agent = next((a for a in self.team if same_name(a.name, name)), None)
            if not agent or tone not in list(TONES) or self.tone_of(agent.name) == tone:
                continue
            if self.chosen_tone(agent.name) != "auto":
                continue
            agent.tone = tone
            self.emit("tones", {"by": MANAGER, "who": agent.name, "tone": tone, **self.tones()})

    # What people do

    def say(self, speaker: str, to: str, answer: dict, language: str) -> None:
        said = tidy(answer.get("say"))
        if not said:
            raise AiError("The AI gave an empty reply.")
        accused = self.resolve_name(answer.get("blames"), speaker) if self.blame_now() == "on" else EVERYONE
        blames = None if accused in (EVERYONE, BOSS) else accused
        if blames:
            self.blamed[blames] = self.blamed.get(blames, 0) + 1
            if to == EVERYONE:
                to = blames
        mood = answer.get("mood")
        message = {
            "from": speaker, "to": to, "text": said, "why": tidy(answer.get("why")),
            "mood": mood if mood in MOODS else "calm",
            "tone": self.tone_of(speaker),
            # Whoever is blamed to their face gets to hit back.
            "needsAnswer": answer.get("needs_answer") is True or "?" in said or (blames is not None and blames == to),
            "language": language,
        }
        if blames:
            message["blames"] = blames
        self.messages.append(message)
        self.emit("message", message)

    def show_agent(self, agent: Agent) -> None:
        self.emit("agent", {
            "name": agent.name, "doing": agent.doing, "done": agent.done, "decisions": agent.decisions[:],
            "decisionLanguages": agent.decision_languages[:], "language": agent.doing_language,
        })

    async def hire(self) -> None:
        self.emit("thinking", {"who": MANAGER, "about": "who to hire"})
        for _ in range(2):
            self.apply_tone_changes()
            language = self.settings.language
            prompt = hire_prompt(
                self.max_agents, language=language, tone=self.tone_of(MANAGER), blame=self.settings.blame,
            )
            answer = await self.ai.ask("hire", prompt, f"The boss's goal: {self.goal}", max_tokens=6000)
            self.team = read_team(answer, self.max_agents, self.random)
            if not self.team:
                continue
            hello = answer.get("say") or "I have picked the team. Let us start."
            self.say(MANAGER, BOSS, {"say": hello, "why": answer.get("why")}, language)
            team = [
                {"name": a.name, "role": a.role, "task": a.task, "nature": a.nature["label"], "cares": a.cares, "gender": a.gender}
                for a in self.team
            ]
            self.emit("hired", {"team": team, **self.tones(), "language": language})
            return
        raise AiError("The Manager could not put a team together. Try writing the goal with more detail.")

    async def agent_turn(self, agent: Agent, turn: int) -> None:
        self.emit("thinking", {"who": agent.name})
        language = self.settings.language
        prompt = turn_prompt(
            agent, self.team, self.goal, language=language, tone=self.tone_of(agent.name), blame=self.blame_now(),
        )
        question = f"{self.state()}\n\nNow it is your turn, {agent.name}. What do you say?"
        answer = await self.ai.ask("turn", prompt, question)
        self.say(agent.name, self.resolve_name(answer.get("to"), agent.name), answer, language)
        agent.last_spoke = turn
        if self.must_react == agent.name:
            self.must_react = None
        agent.done = answer.get("done") is True
        decision = tidy(answer.get("decision"), 300)
        if decision and not any(same_name(d, decision) for d in agent.decisions):
            agent.decisions.append(decision)
            agent.decision_languages.append(language)
        agent.doing = tidy(answer.get("doing"), 80)
        agent.doing_language = language
        self.show_agent(agent)

    async def surprise(self) -> None:
        """Something goes wrong with a thing the team has already decided."""
        kind = self.kinds[len(self.news) % len(self.kinds)]
        language = self.settings.language
        prompt = surprise_prompt(self.goal, kind, self.news, language, self.settings.blame)
        answer = await self.ai.ask("surprise", prompt, f"{self.state()}\n\nWhat goes wrong now?")
        title = tidy(answer.get("title"), 80)
        what = tidy(answer.get("text"), 500)
        if not title or not what:
            raise AiError("The surprise was empty.")
        decided = [a for a in self.team if a.decisions]
        hit = tidy(answer.get("affects"), 40)
        agent = next((a for a in decided if same_name(a.name, hit)), decided[0])
        self.news.append(f"{title}: {what}")
        self.messages.append({"from": NEWS, "to": agent.name, "text": what, "needsAnswer": True})
        self.must_react = agent.name
        agent.done = False
        agent.doing = "Dealing with a surprise"
        agent.doing_language = "english"
        self.emit("surprise", {"title": title, "text": what, "affects": agent.name, "language": language})
        self.show_agent(agent)

    def hear_boss(self) -> int:
        """Passes on what the boss has said. Returns how many messages there were."""
        heard = self.inbox[:]
        self.inbox.clear()
        for to, text in heard:
            listener = self.resolve_name(to, BOSS)
            message = {
                "from": BOSS, "to": listener, "text": tidy(text, 500), "why": "", "mood": "calm",
                "needsAnswer": True, "language": self.settings.language,
            }
            self.messages.append(message)
            self.emit("message", message)
            self.boss_said.append(f"To {listener}: {message['text']}")
            # The Manager answers when the boss speaks to everyone.
            self.must_react = MANAGER if listener == EVERYONE else listener
            agent = self.agent(listener)
            if agent:
                agent.done = False
                self.show_agent(agent)
        return len(heard)

    async def manager_turn(self, turns_left: int) -> bool:
        """The Manager checks on the team. Says whether the work is finished."""
        self.emit("thinking", {"who": MANAGER, "about": "how the team is doing"})
        language = self.settings.language
        prompt = check_prompt(
            self.team, self.tones()["now"], self.goal,
            language=language, tone=self.tone_of(MANAGER), blame=self.blame_now(),
        )
        hurry = " Time is almost over, so close the open points now." if turns_left <= len(self.team) else ""
        answer = await self.ai.ask("check", prompt, f"{self.state()}\n\nCheck on the team now.{hurry}")
        self.say(MANAGER, self.resolve_name(answer.get("to"), MANAGER), answer, language)
        self.manager_tones(answer.get("tones"))
        answered_boss = self.must_react == MANAGER and self.make_up is None
        if answered_boss and answer.get("blame_mode") in ("on", "off"):
            self.settings.blame = answer["blame_mode"] == "on"
        self.must_react = None
        # What the boss just asked for still has to be done.
        return answer.get("finished") is True and not answered_boss

    async def discuss(self) -> str:
        """The whole talk. Gives the reason why it ended."""
        team = self.team
        surprise_count = 0 if not self.surprises else 1 if len(team) < 4 else 2
        # The first comes when half the team has made choices, the second when nearly all have.
        surprise_due = (0.5, 0.9)
        max_turns = min(60, 10 + len(team) * 5) + surprise_count * TURNS_TO_RECOVER
        surprises_tried = 0
        last_surprise = -TURNS_TO_RECOVER
        check_every = max(4, len(team) + 1)
        since_check = 0
        failures = 0
        finished = False
        blame_was = False
        turn = -1

        while True:
            turn += 1
            await self.wait_for_viewer()
            while self.apply_tone_changes():
                await self.wait_for_viewer()
            heard = self.hear_boss()
            if self.settings.blame != blame_was:
                blame_was = self.settings.blame
                if blame_was:
                    max_turns += len(team) * TURNS_FOR_BLAME
                self.emit("blame", {"on": blame_was})
            rested = turn - last_surprise
            surprises_over = surprises_tried >= surprise_count and rested >= TURNS_TO_RECOVER + len(team)
            self.cooling = (
                self.make_up is not None
                or turn >= max_turns - len(team) - 2
                or (turn >= len(team) * 3 and surprises_over and self.decided_share() == 1)
            )
            if heard:
                finished = False
                self.make_up = None
                max_turns += heard * TURNS_FOR_BOSS
            if finished:
                return "finished"
            if turn >= max_turns:
                return "turns"
            if self.ai.inr >= self.cost_limit * TALK_SHARE:
                return "cost"

            if (
                not self.must_react and surprises_tried < surprise_count and turn > 0
                and rested >= TURNS_TO_RECOVER and max_turns - turn >= TURNS_TO_RECOVER
                and self.decided_share() >= surprise_due[surprises_tried]
            ):
                surprises_tried += 1
                last_surprise = turn
                try:
                    await self.surprise()
                except AiError as err:
                    # The work can go on without a surprise.
                    if err.fatal:
                        raise

            following = pick_next(team, self.messages)
            last = self.messages[-1]
            # Someone asked a question gets to answer it, even if all the work looks done.
            answering = last.get("needsAnswer") and following == last["to"]
            all_done = all(a.done for a in team) and not answering
            try:
                if self.must_react is None and self.make_up:
                    self.must_react = self.make_up.pop(0)
                last_word = self.make_up == [] and self.must_react == MANAGER
                time_to_check = all_done or following == MANAGER or since_check >= check_every
                if self.must_react == MANAGER or (not self.must_react and time_to_check):
                    says_finished = await self.manager_turn(max_turns - turn)
                    since_check = 0
                    # The Manager cannot close before everyone has had a say.
                    finished = last_word or (says_finished and all(a.last_spoke >= 0 for a in team))
                    if finished and self.blame_now() == "on" and self.blamed:
                        # A fight ends with the two who got the most of it making up.
                        hurt = sorted((a.name for a in team if a.name in self.blamed), key=lambda n: -self.blamed[n])
                        self.make_up = [*hurt[:2], MANAGER]
                        max_turns += len(self.make_up)
                        finished = False
                else:
                    await self.agent_turn(self.agent(self.must_react or following), turn)
                    since_check += 1
                failures = 0
            except AiError as err:
                failures += 1
                if err.fatal or failures >= 3:
                    raise
                # Let someone else speak instead of getting stuck on the same person.
                agent = self.agent(following)
                if agent:
                    agent.last_spoke = turn
                message = {"from": MANAGER, "to": EVERYONE, "text": "Let us keep going.", "why": "", "language": "english"}
                self.messages.append(message)
                self.emit("message", message)

    async def write_plan(self) -> None:
        self.emit("closing", {})
        self.emit("thinking", {"who": MANAGER, "about": "the final plan"})
        language = self.settings.language
        counts = ", ".join(f"{name} {times}" for name, times in self.blamed.items())
        counts = f"How often each person was blamed: {counts}.\n\n" if counts else ""
        answer = await self.ai.ask(
            "final", final_prompt(self.goal, language, bool(self.blamed)),
            f"{self.state(recent=60)}\n\n{counts}Write the final plan.", max_tokens=6000,
        )
        plan = read_plan(answer)
        verdict = answer.get("verdict")
        if self.blamed and isinstance(verdict, dict):
            guilty, reason = self.resolve_name(verdict.get("name"), BOSS), tidy(verdict.get("reason"))
            if guilty != EVERYONE and reason:
                plan["verdict"] = {"name": guilty, "reason": reason, "punishment": tidy(verdict.get("punishment"), 200)}
        self.emit("plan", {**plan, "language": language})
