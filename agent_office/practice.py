"""A pretend AI service with ready-made wedding replies.

It is used by the tests and by practice mode, so the app can be tried without a
key or any cost.
"""

import asyncio
import json
import re

from aiohttp import web

TEAM = [
    {
        "name": "Meena",
        "role": "Guests",
        "task": "Confirm the guest count and their needs.",
        "cares": "every guest feeling welcome",
    },
    {
        "name": "Ravi",
        "role": "Catering",
        "task": "Choose the menu and the caterer.",
        "cares": "tasty food for all",
    },
    {
        "name": "Arjun",
        "role": "Budget",
        "task": "Keep all costs inside the budget.",
        "cares": "spending less",
    },
    {
        "name": "Kavya",
        "role": "Tents and decor",
        "task": "Arrange the tents, stage and flowers.",
        "cares": "a beautiful look",
    },
]

LINES = {
    "Meena": [
        {
            "to": "Ravi",
            "say": "We have 280 guests confirmed. Around 90 of them are pure veg.",
            "why": "Ravi needs the count to plan food.",
            "decision": "280 guests, 90 pure veg",
            "doing": "Calling guests",
        },
        {
            "to": "Everyone",
            "say": "Many older guests are coming, so please keep some chairs near the stage.",
            "why": "Older guests cannot stand for long.",
            "decision": "40 chairs near the stage for older guests",
            "doing": "Planning seats",
            "done": True,
        },
    ],
    "Ravi": [
        {
            "to": "Arjun",
            "say": "I want two food counters, veg and non-veg. It will cost 4 lakh 20 thousand.",
            "why": "Mixing both would upset the veg guests.",
            "decision": "",
            "doing": "Comparing caterers",
        },
        {
            "to": "Arjun",
            "say": "Fine, I will drop two starters. That brings it to 3 lakh 80 thousand, but both counters stay.",
            "why": "I can save money without hurting the main food.",
            "decision": "Two food counters for 3,80,000 rupees",
            "doing": "Booking the caterer",
            "done": True,
        },
        {
            "to": "Everyone",
            "say": "Oh no, not today! Okay, I called another caterer. Same menu, but it costs 15 thousand more.",
            "why": "We cannot have a wedding without food.",
            "decision": "New caterer for 3,95,000 rupees, replaces the old one",
            "doing": "Booking the new caterer",
            "mood": "worried",
            "done": True,
        },
    ],
    "Arjun": [
        {
            "to": "Ravi",
            "say": "That is too high. I can give you 3 lakh 80 thousand and not more.",
            "why": "The tent still has to be paid for.",
            "mood": "annoyed",
            "decision": "Food limit is 3,80,000 rupees",
            "doing": "Checking costs",
        },
        {
            "to": "Kavya",
            "say": "Kavya, the decor has to stay under 2 lakh 50 thousand.",
            "why": "We need to keep some money for surprises.",
            "decision": "Decor limit is 2,50,000 rupees",
            "doing": "Adding up costs",
            "done": True,
        },
    ],
    "Kavya": [
        {
            "to": "Arjun",
            "say": "Real flowers alone cost 1 lakh. Can I use real ones only on the stage?",
            "why": "The stage is in all the photos.",
            "decision": "",
            "doing": "Pricing flowers",
        },
        {
            "to": "Everyone",
            "say": "Decided. Real flowers on the stage, cloth decor in the tent. The total is 2 lakh 40 thousand.",
            "why": "It looks good and fits the limit.",
            "mood": "happy",
            "decision": "Tent and decor for 2,40,000 rupees",
            "doing": "Booking the tent",
            "done": True,
        },
    ],
}

PLAN = {
    "title": "Wedding plan for 280 guests",
    "summary": "The team planned the food, tent and seating. Both food counters stay and the decor is inside its limit.",
    "sections": [
        {
            "heading": "Food",
            "points": ["Two counters, veg and non-veg.", "Two starters were dropped to save money."],
        },
        {
            "heading": "Tent and decor",
            "points": ["Real flowers on the stage only.", "Cloth decor inside the tent."],
        },
    ],
    "surprises": [{"what": "The caterer cancelled.", "fix": "Ravi found another one for 15,000 rupees more."}],
    "costs": [{"item": "Food", "amount": 395000}, {"item": "Tent and decor", "amount": 240000}],
    "open": ["The wedding date is not fixed yet."],
}


class FakeAi:
    """Use it with `async with`. `override` can give another answer, or {"status": code} for an error."""

    def __init__(self, *, delay: float = 0, override=None):
        self.delay = delay
        self.override = override
        self.requests: list[dict] = []

    async def __aenter__(self):
        app = web.Application()
        app.router.add_post("/chat/completions", self.reply)
        self.runner = web.AppRunner(app, access_log=None)
        await self.runner.setup()
        await web.TCPSite(self.runner, "127.0.0.1", 0).start()
        self.url = f"http://127.0.0.1:{self.runner.addresses[0][1]}"
        return self

    async def __aexit__(self, *_error):
        await self.runner.cleanup()

    async def reply(self, request: web.Request) -> web.Response:
        body = await request.json()
        self.requests.append(body)
        kind = body["prompt_cache_key"].removeprefix("agent-office-")
        system, user = (message["content"] for message in body["messages"])
        await asyncio.sleep(self.delay)

        answer = self.override(kind=kind, system=system, user=user, count=len(self.requests)) if self.override else None
        if isinstance(answer, dict) and "status" in answer:
            return web.json_response({}, status=answer["status"])
        language = None
        if "written only in English letters" in system:
            language = "Hinglish"
        elif "written in Devanagari letters" in system:
            language = "Hindi"
        if answer is None:
            answer = self.answer(kind, system, user, language)
        if language and isinstance(answer, dict) and answer.get("say"):
            answer = {**answer, "say": f"[{language}] {answer['say']}"}
        return web.json_response({
            "choices": [{"message": {"content": answer if isinstance(answer, str) else json.dumps(answer)}}],
            "usage": {"prompt_tokens": 1500, "completion_tokens": 300},
        })

    def answer(self, kind: str, system: str, user: str, language: str | None) -> dict:
        if kind == "translate":
            texts = (re.sub(r"^\[\w+\] ", "", text) for text in json.loads(user)["texts"])
            return {"texts": [f"[{language or 'English'}] {text}" for text in texts]}
        if kind == "hire":
            most = int(re.search(r"between 1 and (\d+)", system)[1])
            hello = "I picked a small team for this wedding. Let us start with the guest count."
            return {"say": hello, "why": "These are the jobs a wedding needs.", "team": TEAM[:most]}
        if kind in ("turn", "check"):
            talk = [line for line in user.split("\n") if re.search(r" to \w+: ", line) and not line.startswith("-")]
            if talk and talk[-1].startswith("Boss to "):
                return {
                    "to": "Boss", "say": "Got it, boss. I will take care of that right away.", "why": "The boss decides.",
                    "decision": "Do what the boss asked" if kind == "turn" else "", "mood": "happy",
                    "done": True, "finished": True,
                }
        if kind == "turn":
            name = re.match(r"You are (\w+)", system)[1]
            before = len(re.findall(rf"^{name} to ", user, re.MULTILINE))
            return LINES[name][min(before, len(LINES[name]) - 1)]
        if kind == "surprise":
            if re.search(r"^Ravi \(.*\n  - Two", user, re.MULTILINE):
                what = "The caterer just called. Their kitchen has flooded, so they cannot cook for the wedding."
                return {"title": "The caterer cancelled", "text": what, "affects": "Ravi"}
            return {"title": "Twenty more guests", "text": "Twenty more relatives just said they are coming.", "affects": "Meena"}
        if kind == "check":
            finished = "still working" not in user
            say = "Great work. Everything is settled, I will write the plan." if finished else (
                "Good progress. Please close your open points."
            )
            return {"to": "Everyone", "say": say, "why": "I want us to finish on time.", "finished": finished}
        return PLAN
