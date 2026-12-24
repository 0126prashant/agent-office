import asyncio

import pytest
from aiohttp import web
from aiohttp.test_utils import TestServer

from agent_office.ai import Ai, extract_json, open_http
from agent_office.config import Config
from agent_office.office import Agent, Settings, pick_next, read_plan, read_team
from agent_office.practice import FakeAi
from agent_office.translate import translate_texts

from .helpers import run


async def test_a_full_run_hires_talks_and_writes_a_plan():
    result = await run()
    assert len(result.of("hired")[0]["team"]) == 4
    assert result.of("end") == [{"reason": "finished"}]
    assert {m["from"] for m in result.of("message")} == {"Arjun", "Kavya", "Manager", "Meena", "Ravi"}
    assert len(result.of("plan")[0]["costs"]) == 2
    assert result.of("cost")[-1]["inr"] > 0


async def test_a_team_of_one_works():
    result = await run(max_agents=1)
    assert len(result.of("hired")[0]["team"]) == 1
    assert result.of("end") == [{"reason": "finished"}]


async def test_surprises_reopen_the_work_and_the_person_hit_answers_first():
    result = await run()
    assert len(result.of("surprise")) == 2
    for i, (kind, data) in enumerate(result.events):
        if kind != "surprise":
            continue
        later = result.events[i + 1 :]
        assert next(d for k, d in later if k == "agent")["done"] is False
        assert next(d for k, d in later if k == "message")["from"] == data["affects"]
    assert len(result.of("plan")[0]["surprises"]) == 1


async def test_surprises_can_be_off_and_a_failed_one_does_not_stop_the_work():
    assert not (await run(surprises=False)).of("surprise")
    failed = await run(override=lambda kind, **_: {} if kind == "surprise" else None)
    assert not failed.of("surprise")
    assert failed.of("end")[0]["reason"] == "finished"


async def test_a_finished_person_given_new_work_answers_before_the_manager_speaks_again():
    asked = False

    def override(kind, user, **_):
        nonlocal asked
        if kind != "check" or asked or "still working" in user:
            return None
        asked = True
        return {"to": "Ravi", "say": "Please add a kids menu.", "needs_answer": True, "finished": False}

    talk = (await run(surprises=False, override=override)).of("message")
    i = next(i for i, m in enumerate(talk) if m["text"] == "Please add a kids menu.")
    assert talk[i + 1]["from"] == "Ravi"


@pytest.mark.parametrize(("to", "answered_by"), [("Kavya", "Kavya"), ("Everyone", "Manager"), ("Nobody", "Manager")])
async def test_the_boss_is_answered_by_the_person_spoken_to_or_else_the_manager(to, answered_by):
    inbox, sent = [], []

    def speak(kind, data):
        if kind == "message" and data["from"] == "Arjun" and not sent:
            sent.append(inbox.append((to, "Use only yellow flowers.")))

    result = await run(inbox=inbox, on_event=speak)
    talk = result.of("message")
    i = next(i for i, m in enumerate(talk) if m["from"] == "Boss")
    assert (talk[i + 1]["from"], talk[i + 1]["to"]) == (answered_by, "Boss")
    assert result.of("end")[0]["reason"] == "finished"


async def test_the_boss_can_still_speak_after_the_manager_says_the_work_is_finished():
    inbox, sent = [], []

    def speak(kind, data):
        if kind == "message" and data["text"].startswith("Great work") and not sent:
            sent.append(inbox.append(("Ravi", "Add ice cream.")))

    result = await run(inbox=inbox, on_event=speak)
    talk = result.of("message")
    i = next(i for i, m in enumerate(talk) if m["from"] == "Boss")
    assert talk[i + 1]["from"] == "Ravi"
    assert len(result.of("closing")) == len(result.of("plan")) == 1


async def test_the_team_waits_for_the_viewer_before_every_turn():
    waits = []

    async def wait():
        waits.append(1)

    result = await run(wait_for_viewer=wait)
    assert len(waits) >= len(result.of("message")) - 1


async def test_the_language_can_change_in_the_middle_of_a_run():
    settings = Settings(language="hinglish")

    def switch(kind, data):
        if kind == "message" and data["from"] == "Arjun":
            settings.language = "hindi"

    result = await run(settings=settings, surprises=False, on_event=switch)
    languages = [m["language"] for m in result.of("message")]
    assert list(dict.fromkeys(languages)) == ["hinglish", "hindi"]
    assert languages[-1] == result.of("plan")[0]["language"] == "hindi"
    assert "Devanagari letters" in result.system(-1)


async def test_the_boss_can_set_tones_and_the_manager_cannot_undo_them():
    settings = Settings()
    tones = [{"name": "Ravi", "tone": "polite"}, {"name": "Kavya", "tone": "funny"}, {"name": "Meena", "tone": "rude"}]
    result = await run(
        settings=settings, surprises=False,
        on_event=lambda kind, _: kind == "hired" and settings.tone_changes.append(("Ravi", "angry")),
        override=lambda kind, **_: {"to": "Everyone", "say": "Be nice.", "finished": True, "tones": tones} if kind == "check" else None,
    )
    assert result.of("tones")[0]["now"]["Ravi"] == "angry"
    last = result.of("tones")[-1]["now"]
    assert (last["Ravi"], last["Kavya"], last["Meena"]) == ("angry", "funny", "normal")
    ravi = next(i for i in range(len(result.requests)) if result.system(i).startswith("You are Ravi"))
    assert "lost your temper. Use short" in result.system(ravi)


async def test_one_tone_for_everyone_includes_the_manager_and_auto_hands_it_back():
    settings = Settings(tone="sarcastic")
    result = await run(
        settings=settings, surprises=False,
        on_event=lambda kind, _: kind == "hired" and settings.tone_changes.append(("Everyone", "auto")),
    )
    assert set(result.of("hired")[0]["now"].values()) == {"sarcastic"}
    assert set(result.of("tones")[0]["now"].values()) == {"normal"}


async def test_in_blame_mode_people_accuse_each_other_and_there_is_a_verdict():
    plain = await run(surprises=False)
    assert not any("blames" in m for m in plain.of("message"))
    assert not any("Blame mode is on" in plain.system(i) for i in range(len(plain.requests)))
    verdict = {"name": "ravi", "reason": "He forgot the spoons.", "punishment": "Tea for all"}
    first = True

    def override(kind, system, **_):
        nonlocal first
        if kind == "final":
            return {"title": "Plan", "summary": "Done.", "verdict": verdict}
        if kind == "check":
            return {"to": "Everyone", "say": "All good.", "finished": True, "blame_mode": "off"}
        if kind != "turn" or not first or not system.startswith("You are Meena"):
            return None
        first = False
        return {"to": "Everyone", "say": "Kavya made it late.", "blames": "Kavya"}

    result = await run(surprises=False, settings=Settings(blame=True), override=override)
    assert result.of("blame") == [{"on": True}]
    talk = result.of("message")
    at = next(i for i, m in enumerate(talk) if m.get("blames") == "Kavya")
    assert talk[at]["to"] == talk[at + 1]["from"] == "Kavya"
    assert any("Blame mode is on" in result.system(i) for i in range(len(result.requests)))
    assert [m["from"] for m in talk[-2:]] == ["Kavya", "Manager"]
    assert "time to make up" in result.system(-3)
    assert result.of("plan")[0]["verdict"] == {**verdict, "name": "Ravi"}
    assert result.of("end")[0]["reason"] == "finished"


async def test_blame_mode_can_be_turned_on_by_asking_the_manager():
    inbox, settings = [], Settings()

    def override(kind, user, **_):
        if kind == "check" and not settings.blame and "blame each other" in user:
            return {"to": "Boss", "say": "Okay.", "blame_mode": "on"}

    result = await run(
        inbox=inbox, settings=settings, surprises=False, override=override,
        on_event=lambda kind, _: kind == "hired" and inbox.append(("Manager", "Let them blame each other")),
    )
    assert result.of("blame")[0]["on"] is True


async def test_translating_keeps_the_order_and_a_wrong_count_is_tried_in_smaller_parts():
    texts = [f"text {i}" for i in range(45)]
    async with FakeAi(override=lambda count, **_: {"texts": ["only one"]} if count == 1 else None) as fake, open_http() as http:
        done = await translate_texts(Ai(Config(api_key="x", base_url=fake.url), http), texts, "hinglish")
    assert done == [f"[Hinglish] {text}" for text in texts]


def test_everyone_in_a_team_has_a_different_nature():
    team = read_team({"team": [{"name": f"P{i}", "task": "y"} for i in range(10)]}, 10)
    assert len({a.nature["label"] for a in team}) == 10


def test_the_team_never_goes_above_the_limit_and_names_stay_unique():
    assert len(read_team({"team": [{"name": f"P{i}", "task": "y"} for i in range(15)]}, 10)) == 10
    people = [*({"name": name, "task": "y"} for name in ("Asha", "asha", "Manager")), {}, None, "x"]
    assert [a.name for a in read_team({"team": people}, 10)] == ["Asha"]


def test_a_strange_plan_is_cleaned_up_instead_of_failing():
    plan = read_plan({
        "title": 5, "sections": [None, {"heading": "Food", "points": ["*One*", 2]}], "open": "x",
        "costs": [{"item": "a", "amount": "12.5"}, {"item": "b", "amount": "many"}, {"item": "c", "amount": None}, "d"],
    })
    assert plan["title"] == "Final plan"
    assert plan["sections"] == [{"heading": "Food", "points": ["One"]}]
    assert plan["costs"] == [{"item": "a", "amount": 12.5}]
    assert plan["open"] == []


async def test_endless_talking_is_stopped_and_still_gives_a_plan():
    answers = {"turn": {"to": "Ravi", "say": "What do you think?"}, "check": {"to": "Everyone", "say": "Keep going."}}
    result = await run(override=lambda kind, **_: answers.get(kind))
    assert result.of("end")[0]["reason"] == "turns"
    assert len(result.of("plan")) == 1


async def test_the_cost_limit_stops_the_talking():
    result = await run(cost_limit=0.1)
    assert result.of("end")[0]["reason"] == "cost"
    assert len(result.of("plan")) == 1


async def test_stopping_ends_the_run_without_a_plan():
    result = await run(on_event=lambda kind, _: kind == "hired" and asyncio.current_task().cancel())
    assert result.of("end")[0]["reason"] == "stopped"
    assert not result.of("plan")


async def test_a_wrong_key_gives_a_clear_message_at_once():
    result = await run(override=lambda **_: {"status": 401})
    assert "did not accept the API key" in result.of("end")[0]["message"]
    assert len(result.requests) == 1


async def test_a_busy_service_and_empty_answers_are_tried_again():
    result = await run(override=lambda count, **_: {1: {"status": 429}, 2: ""}.get(count))
    assert result.of("end")[0]["reason"] == "finished"
    assert result.requests[2]["max_tokens"] > result.requests[1]["max_tokens"]


def test_two_people_cannot_talk_only_to_each_other_forever():
    team = [Agent("A", last_spoke=5), Agent("B", last_spoke=5), Agent("C")]
    messages = [{"from": a, "to": b} for a, b in ("AB", "BA", "AB", "BA")]
    assert pick_next(team, messages[:2]) == "A"
    assert pick_next(team, messages) == "C"


def test_a_finished_person_is_only_called_back_for_a_real_question():
    team = [Agent("A", done=True, last_spoke=1), Agent("B", last_spoke=2), Agent("C", last_spoke=0)]
    assert pick_next(team, [{"from": "B", "to": "A", "needsAnswer": False}]) == "C"
    assert pick_next(team, [{"from": "B", "to": "A", "needsAnswer": True}]) == "A"


def test_json_is_found_inside_extra_text():
    assert extract_json('Sure! ```json\n{"say": "a } b"}\n```') == {"say": "a } b"}
    assert extract_json('<think>{"say": "no"}</think> {oops} {"say": "yes"}') == {"say": "yes"}
    assert extract_json("no json") is None


async def test_settings_an_ai_service_does_not_know_are_left_out():
    async def picky(request):
        body = await request.json()
        bodies.append(body)
        for name in ("max_tokens", "prompt_cache_key"):
            if name in body:
                return web.json_response({"error": {"message": f"Unsupported parameter: '{name}'"}}, status=400)
        return web.json_response({"choices": [{"message": {"content": '{"ok": true}'}}]})

    bodies = []
    app = web.Application()
    app.router.add_post("/chat/completions", picky)
    async with TestServer(app) as service, open_http() as http:
        config = Config(api_key="x", base_url=str(service.make_url("")).rstrip("/"), model="m")
        assert await Ai(config, http).ask("test", "s", "u") == {"ok": True}
        assert await Ai(config, http).ask("test", "s", "u") == {"ok": True}
    assert len(bodies) == 4  # Two tries were refused, and that is remembered for the next call.
    assert bodies[-1]["max_completion_tokens"] == 3000
    assert "prompt_cache_key" not in bodies[-1] and bodies[-1]["reasoning_effort"] == "low"
