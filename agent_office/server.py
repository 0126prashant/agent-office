"""Small web server. Only this computer can open it, or your own devices through a private link."""

import asyncio
import errno
import json
import logging
import math
import os
import re
import sys
from collections.abc import Callable
from dataclasses import replace
from datetime import UTC, datetime
from pathlib import Path
from uuid import uuid4

from aiohttp import web

from .ai import Ai, AiError, open_http
from .config import Config, keys_are_fixed, load_config, save_env
from .office import Office, Settings
from .people import LANGUAGES, MOODS, TONES
from .speech import Line, Speech, SpeechError
from .translate import translate_texts

log = logging.getLogger(__name__)

ROOT = Path(__file__).parent.parent
PUBLIC_DIR = ROOT / "public"
RUNS_DIR = ROOT / "runs"
AUDIO_DIR = ROOT / "audio"
PAGES = {
    "/": ("index.html", "text/html"),
    "/app.js": ("app.js", "text/javascript"),
    "/scene.js": ("scene.js", "text/javascript"),
    "/sound.js": ("sound.js", "text/javascript"),
    "/words.js": ("words.js", "text/javascript"),
    "/layout.js": ("layout.js", "text/javascript"),
    "/style.css": ("style.css", "text/css"),
}
SAVED_NAME = re.compile(r"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9-]+Z\.json")
AUDIO_NAME = r"{name:[0-9a-f]{40}\.mp3}"
# Only an address like this may get a key: safe on the way, or on this computer.
SAFE_ADDRESS = re.compile(r"https://[\w.-]+(:\d+)?(/[\w./-]*)?|http://(localhost|127\.0\.0\.1)(:\d+)?(/[\w./-]*)?", re.ASCII)
SETTING = re.compile(r"""[^\s"'#\\\x00-\x1f\x7f-\U0010ffff]{0,300}""")
# A run nobody is watching is stopped after this time, so it cannot spend money unseen.
UNWATCHED_SECONDS = 120


class Run:
    """One goal the team is working on, with everything that has happened so far."""

    def __init__(self, goal: str, settings: Settings):
        self.id = str(uuid4())
        self.goal = goal
        self.settings = settings
        self.events: list[dict] = []
        self.inbox: list[tuple[str, str]] = []
        self.viewers: set[asyncio.Event] = set()
        self.closing = False
        self.ended = False
        self.skip = False
        self.last_talk = -1
        self.seen = -1
        self.changed = asyncio.Event()
        self.task: asyncio.Task | None = None
        self.unwatched: asyncio.TimerHandle | None = None

    def emit(self, kind: str, data: dict) -> None:
        self.events.append({"id": len(self.events), "type": kind, "data": data})
        if kind == "end":
            self.ended = True
        if kind in ("end", "closing"):
            self.closing = True
        if kind in ("message", "surprise"):
            self.last_talk = len(self.events) - 1
        for viewer in self.viewers:
            viewer.set()

    async def wait_for_viewer(self) -> None:
        """The AI stays at most one message ahead of the viewer.

        That way pausing also pauses the spending, and the boss can speak before
        it is too late.
        """
        while not (self.skip or self.inbox or self.settings.tone_changes or self.seen >= self.last_talk):
            self.changed.clear()
            await self.changed.wait()

    def stop(self) -> None:
        if self.task and not self.ended:
            self.task.cancel()

    def watch_for_leaving(self) -> None:
        if self.unwatched:
            self.unwatched.cancel()
        if not self.ended and not self.viewers:
            self.unwatched = asyncio.get_running_loop().call_later(UNWATCHED_SECONDS, self.stop)


def refuse(status: int, message: str, **more) -> web.Response:
    return web.json_response({"error": message, **more}, status=status)


async def read_body(request: web.Request, limit: int = 20_000) -> dict:
    try:
        text = await request.text()
        body = json.loads(text) if len(text) <= limit else None
    except (ValueError, web.HTTPRequestEntityTooLarge):
        body = None
    if not isinstance(body, dict):
        raise web.HTTPBadRequest(text='{"error": "The request could not be read."}', content_type="application/json")
    return body


def clamp(value, low: float, high: float, fallback: float) -> float:
    try:
        number = float(value)
    except (TypeError, ValueError):
        return fallback
    return min(high, max(low, number)) if math.isfinite(number) else fallback


def one_of(value, allowed) -> str | None:
    return value if isinstance(value, str) and value in allowed else None


def text_of(value) -> str:
    return value.strip() if isinstance(value, str) else ""


def valid_tone(value) -> str | None:
    return one_of(value, ("auto", *TONES))


def only_own_pages(sites: Callable[[], list[str]]):
    """Only the app's own page may talk to the server.

    Other websites could otherwise start runs and spend money on the key.
    """

    @web.middleware
    async def guard(request: web.Request, handler):
        allowed = sites()
        origin = request.headers.get("Origin")
        known = any(site.split("//")[1] == request.headers.get("Host") for site in allowed)
        if not known or (origin and origin not in allowed):
            return refuse(403, "Not allowed.")
        try:
            return await handler(request)
        except web.HTTPNotFound:
            return refuse(404, "Not found.")
        except web.HTTPException:
            raise
        except Exception as err:
            log.exception("A request failed")
            return refuse(500, str(err))

    return guard


class Server:
    def __init__(self, port: int, *, practice: bool = False):
        self.port = port
        self.practice = practice
        # The name of the private link, such as agent-office.my-net.ts.net, when the app runs on a server.
        self.private_host = os.environ.get("PRIVATE_HOST", "").strip().lower()
        self.runs: dict[str, Run] = {}
        self.saved: dict[str, dict | None] = {}

    def sites(self) -> list[str]:
        private = [f"https://{self.private_host}"] if self.private_host else []
        return [f"http://localhost:{self.port}", f"http://127.0.0.1:{self.port}", *private]

    def app(self) -> web.Application:
        app = web.Application(middlewares=[only_own_pages(self.sites)], client_max_size=2_000_000)
        app.cleanup_ctx.append(self.connections)
        app.add_routes([
            *(web.get(path, self.page) for path in PAGES),
            web.get("/api/status", self.status),
            web.post("/api/keys", self.change_keys),
            web.get("/api/saved", self.list_saved),
            web.get("/api/saved/{name}", self.saved_run),
            web.get(f"/audio/{AUDIO_NAME}", self.sound),
            web.post("/api/genders", self.genders),
            web.post("/api/speak", self.speak),
            web.post("/api/translate", self.translate),
            web.post("/api/runs", self.start_run),
            web.get("/api/runs/{id}/events", self.events),
            web.post("/api/runs/{id}/stop", self.stop),
            web.post("/api/runs/{id}/skip", self.skip),
            web.post("/api/runs/{id}/seen", self.seen),
            web.post("/api/runs/{id}/settings", self.change_settings),
            web.post("/api/runs/{id}/say", self.say),
        ])
        return app

    async def connections(self, _app: web.Application):
        async with open_http() as self.http:
            self.speech = Speech(AUDIO_DIR, load_config, self.http)
            yield
            tasks = [run.task for run in self.runs.values() if run.task and not run.task.done()]
            for run in self.runs.values():
                run.stop()
            await asyncio.gather(*tasks, return_exceptions=True)

    # The page and its files

    async def page(self, request: web.Request) -> web.Response:
        file, kind = PAGES[request.path]
        body = (PUBLIC_DIR / file).read_bytes()
        return web.Response(body=body, content_type=kind, charset="utf-8", headers={"Cache-Control": "no-store"})

    async def status(self, _request: web.Request) -> web.Response:
        config = load_config()
        run = self.running()
        return web.json_response({
            "ready": bool(config.api_key), "model": config.model, "practice": self.practice,
            "address": config.base_url, "priceIn": config.price_in, "priceOut": config.price_out,
            "keysFixed": self.practice or keys_are_fixed(),
            "voices": not self.practice and bool(config.sarvam_key),
            "running": run and {
                "id": run.id, "goal": run.goal, "lastEvent": len(run.events) - 1, "language": run.settings.language,
                "blame": run.settings.blame, "audio": self.speech.spent(run.id),
            },
        })

    async def change_keys(self, request: web.Request) -> web.Response:
        """Saves the user's own keys on this computer. They are never sent back to the page."""
        if self.practice or keys_are_fixed():
            return refuse(403, "The keys are set outside the page here, so they cannot be changed on it.")
        body = await read_body(request)
        address, model, key, sarvam = (text_of(body.get(name)) for name in ("address", "model", "key", "sarvamKey"))
        address = address.rstrip("/")
        prices = [clamp(body.get(name), 0, 1000, -1) for name in ("priceIn", "priceOut")]
        if not all(SETTING.fullmatch(value) for value in (address, model, key, sarvam)):
            return refuse(400, "A key, model or address cannot have spaces or quotes in it.")
        old = load_config()
        changes = {"SARVAM_API_KEY": sarvam} if sarvam else {}
        if key or not sarvam or (address, model, *prices) != (old.base_url, old.model, old.price_in, old.price_out):
            if not SAFE_ADDRESS.fullmatch(address):
                return refuse(400, "The address must start with https://, or be on this computer.")
            if not model or min(prices) < 0:
                return refuse(400, "Fill in the model and both prices. The cost limit needs the prices.")
            # A key is never sent to a service it was not entered for.
            if not key and (address != old.base_url or not old.api_key):
                return refuse(400, "Enter the API key for this AI service.")
            new = replace(
                old, base_url=address, model=model, api_key=key or old.api_key, price_in=prices[0], price_out=prices[1],
            )
            try:
                await Ai(new, self.http, retry_delay=0.5).ask("test", 'Answer only with this JSON: {"ok": true}', "Go")
            except AiError as err:
                return refuse(400, f"Not saved. {err}")
            changes |= {
                "AI_API_KEY": new.api_key, "AI_BASE_URL": address, "AI_MODEL": model,
                "PRICE_IN_USD": str(prices[0]), "PRICE_OUT_USD": str(prices[1]),
            }
        save_env(changes)
        return web.json_response({"ok": True})

    async def sound(self, request: web.Request) -> web.Response:
        try:
            body = (AUDIO_DIR / request.match_info["name"]).read_bytes()
        except FileNotFoundError:
            return refuse(404, "That sound was not found.")
        return web.Response(body=body, content_type="audio/mpeg")

    # Earlier runs

    def summary(self, name: str) -> dict | None:
        """What the start page shows about a saved run. Saved runs never change, so this is read once."""
        if name not in self.saved:
            try:
                run = json.loads((RUNS_DIR / name).read_text("utf-8"))
                last = {event["type"]: event["data"] for event in run["events"]}
                people = len(last["hired"]["team"]) if "hired" in last else 0
                self.saved[name] = people and {
                    "name": name, "goal": run["goal"], "savedAt": f"{name[:11]}{name[11:19].replace('-', ':')}Z",
                    "people": people, "finished": "plan" in last,
                }
            except (OSError, ValueError, LookupError, TypeError):
                return None
        return self.saved[name]

    async def list_saved(self, _request: web.Request) -> web.Response:
        names = [path.name for path in RUNS_DIR.glob("*.json") if SAVED_NAME.fullmatch(path.name)]
        recent = sorted(names, reverse=True)[:20]
        return web.json_response([run for run in map(self.summary, recent) if run])

    async def saved_run(self, request: web.Request) -> web.Response:
        name = request.match_info["name"]
        if not SAVED_NAME.fullmatch(name):
            raise web.HTTPNotFound
        try:
            return web.Response(body=(RUNS_DIR / name).read_bytes(), content_type="application/json")
        except FileNotFoundError:
            return refuse(404, "That run was not found.")

    # Voices and translating

    async def genders(self, request: web.Request) -> web.Response:
        body = await read_body(request)
        payer = text_of(body.get("payer"))[:60]
        if self.practice or not payer:
            return refuse(400, "There are no voices in practice mode.", stop=True)
        names = body.get("names")
        names = [str(name)[:30] for name in names[:10]] if isinstance(names, list) else []
        genders = await self.speech.genders(names, payer=payer)
        return web.json_response({"genders": genders, "payer": payer, "spent": self.speech.spent(payer)})

    async def speak(self, request: web.Request) -> web.Response:
        body = await read_body(request)
        payer = text_of(body.get("payer"))[:60]
        if self.practice or not payer:
            return refuse(400, "There are no voices in practice mode.", stop=True)
        language = one_of(body.get("language"), LANGUAGES)
        text = text_of(body.get("text"))
        if not language or not text or len(text) > 2000:
            return refuse(400, "This line cannot be spoken.")
        slot = body.get("slot")
        line = Line(
            text=text, language=language,
            mood=one_of(body.get("mood"), MOODS) or "calm",
            tone=one_of(body.get("tone"), TONES) or "normal",
            gender="female" if body.get("gender") == "female" else "male",
            slot=slot if slot == "manager" else round(clamp(slot, 0, 9, 0)),
        )
        try:
            file = await self.speech.speak(line, payer=payer, limit=clamp(body.get("limit"), 1, 500, 10))
        except (SpeechError, OSError) as err:
            return refuse(502, str(err), stop=getattr(err, "stop", False), payer=payer, spent=self.speech.spent(payer))
        return web.json_response({"file": file, "payer": payer, "spent": self.speech.spent(payer)})

    async def translate(self, request: web.Request) -> web.Response:
        body = await read_body(request, 400_000)
        language, texts = one_of(body.get("language"), LANGUAGES), body.get("texts")
        fine = isinstance(texts, list) and len(texts) <= 600 and all(isinstance(t, str) and len(t) <= 2000 for t in texts)
        if not language or not fine:
            return refuse(400, "These texts cannot be translated.")
        ai = Ai(load_config(), self.http)
        try:
            return web.json_response({"texts": await translate_texts(ai, texts, language), "inr": ai.inr})
        except AiError as err:
            return refuse(502, str(err), inr=ai.inr)

    # The run the team is working on

    def running(self) -> Run | None:
        return next((run for run in self.runs.values() if not run.ended), None)

    def find_run(self, request: web.Request) -> Run:
        try:
            return self.runs[request.match_info["id"]]
        except KeyError:
            raise web.HTTPNotFound from None

    async def start_run(self, request: web.Request) -> web.Response:
        body = await read_body(request)
        goal = text_of(body.get("goal"))[:2000]
        if not goal:
            return refuse(400, "Write a goal first.")
        config = load_config()
        if not config.api_key:
            return refuse(400, "Add your own API key first, under Your API keys.")
        if self.running():
            return refuse(409, "The team is already working on a goal. Stop it first.")
        run = Run(goal, Settings(
            language=one_of(body.get("language"), LANGUAGES) or "english",
            tone=valid_tone(body.get("tone")) or "auto",
            blame=body.get("blame") is True,
        ))
        office = Office(
            goal, config=config, http=self.http, emit=run.emit,
            max_agents=round(clamp(body.get("maxAgents"), 1, 10, 10)),
            cost_limit=clamp(body.get("costLimit"), 1, 500, 20),
            surprises=body.get("surprises") is not False,
            settings=run.settings, inbox=run.inbox, wait_for_viewer=run.wait_for_viewer,
        )
        self.runs[run.id] = run
        run.watch_for_leaving()
        run.task = asyncio.create_task(self.work(run, office, config))
        return web.json_response({"id": run.id}, status=201)

    async def work(self, run: Run, office: Office, config: Config) -> None:
        await office.run()
        if self.practice:
            return
        now = datetime.now(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z")
        content = json.dumps({"goal": run.goal, "model": config.model, "events": run.events}, ensure_ascii=False, indent=2)
        try:
            RUNS_DIR.mkdir(exist_ok=True)
            (RUNS_DIR / f"{re.sub('[:.]', '-', now)}.json").write_text(content, "utf-8")
        except OSError:
            log.exception("Could not save the run")

    async def events(self, request: web.Request) -> web.StreamResponse:
        """Sends what has happened, and then every new event the moment it comes."""
        run = self.find_run(request)
        response = web.StreamResponse(headers={"Content-Type": "text/event-stream", "Cache-Control": "no-cache"})
        await response.prepare(request)
        following = int(clamp(request.headers.get("Last-Event-ID"), -1, len(run.events), -1)) + 1
        news = asyncio.Event()
        run.viewers.add(news)
        run.watch_for_leaving()
        try:
            while True:
                news.clear()
                new = run.events[following:]
                if new:
                    following += len(new)
                    blocks = (
                        f"id: {event['id']}\nevent: update\ndata: {json.dumps(event, ensure_ascii=False)}\n\n" for event in new
                    )
                    await response.write("".join(blocks).encode())
                elif run.ended:
                    return response
                else:
                    await news.wait()
        except ConnectionResetError:
            return response
        finally:
            run.viewers.discard(news)
            run.watch_for_leaving()

    async def stop(self, request: web.Request) -> web.Response:
        self.find_run(request).stop()
        return web.json_response({"ok": True})

    async def skip(self, request: web.Request) -> web.Response:
        run = self.find_run(request)
        run.skip = True
        run.changed.set()
        return web.json_response({"ok": True})

    async def seen(self, request: web.Request) -> web.Response:
        run = self.find_run(request)
        event_id = (await read_body(request)).get("id")
        if type(event_id) is int:
            run.seen = max(run.seen, event_id)
            run.changed.set()
        return web.json_response({"ok": True})

    async def change_settings(self, request: web.Request) -> web.Response:
        run = self.find_run(request)
        body = await read_body(request)
        language, tone, blame = one_of(body.get("language"), LANGUAGES), valid_tone(body.get("tone")), body.get("blame")
        if not language and not tone and not isinstance(blame, bool):
            return refuse(400, "That setting is not known.")
        if language:
            run.settings.language = language
        if isinstance(blame, bool):
            run.settings.blame = blame
        if tone:
            run.settings.tone_changes.append((text_of(body.get("who")), tone))
        run.changed.set()
        return web.json_response({"ok": True})

    async def say(self, request: web.Request) -> web.Response:
        run = self.find_run(request)
        body = await read_body(request)
        said = text_of(body.get("text"))[:500]
        if not said:
            return refuse(400, "Write something first.")
        if run.closing:
            return refuse(409, "The team has finished talking, so it is too late to add this.")
        run.inbox.append((text_of(body.get("to")), said))
        run.changed.set()
        return web.json_response({"ok": True})


async def serve(*, practice: bool = False) -> None:
    chosen = os.environ.get("PORT")
    first = int(chosen or 4310)
    server = Server(first, practice=practice)
    # When the page is closed, work done only for that page is stopped too.
    runner = web.AppRunner(server.app(), access_log=None, handler_cancellation=True, shutdown_timeout=1)
    await runner.setup()
    try:
        while True:
            try:
                await web.TCPSite(runner, "127.0.0.1", server.port).start()
                break
            except OSError as err:
                if err.errno != errno.EADDRINUSE:
                    raise
                if chosen or server.port >= first + 9:
                    sys.exit(f"Agent Office could not start: port {server.port} is already in use.")
                # An older copy of the app is most likely still running.
                server.port += 1
        if server.port != first:
            print(f"Port {first} is busy, most likely with an older copy of this app, so this one uses {server.port}.")
        print(f"Agent Office is open at http://localhost:{server.port}{' (practice mode)' if practice else ''}", flush=True)
        await asyncio.Event().wait()
    finally:
        await runner.cleanup()
