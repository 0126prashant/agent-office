import asyncio
import json
from contextlib import asynccontextmanager

from aiohttp.test_utils import TestClient, TestServer

from agent_office import config
from agent_office import server as module
from agent_office.practice import FakeAi
from agent_office.server import Server

NAME = "office.example.ts.net"


@asynccontextmanager
async def office(monkeypatch, tmp_path, *, practice=True, delay=0):
    monkeypatch.setattr(module, "RUNS_DIR", tmp_path / "runs")
    monkeypatch.setattr(module, "AUDIO_DIR", tmp_path / "audio")
    monkeypatch.setenv("PRIVATE_HOST", NAME)
    async with FakeAi(delay=delay) as fake:
        monkeypatch.setenv("AI_BASE_URL", fake.url)
        monkeypatch.setenv("AI_API_KEY", "x")
        server = Server(0, practice=practice)
        site = TestServer(server.app())
        await site.start_server()
        server.port = site.port
        async with TestClient(site) as client:
            yield client, server, fake


async def post(client, path, body=None, status=200):
    async with client.post(path, json=body or {}) as response:
        assert response.status == status
        return await response.json()


async def watch(client, run_id, *, since=None):
    """Reads the live events as the page does, and says when each message was seen."""
    events = []
    async with client.get(f"/api/runs/{run_id}/events", headers={"Last-Event-ID": str(since)} if since else {}) as response:
        assert response.content_type == "text/event-stream"
        async for line in response.content:
            if line.startswith(b"data: "):
                events.append(json.loads(line[6:]))
                if events[-1]["type"] in ("message", "surprise"):
                    await post(client, f"/api/runs/{run_id}/seen", {"id": events[-1]["id"]})
    return events


async def test_only_the_app_itself_and_its_private_link_may_talk_to_the_server(monkeypatch, tmp_path):
    async with office(monkeypatch, tmp_path) as (client, server, _):
        for headers, status in (
            ({}, 200),
            ({"Host": f"localhost:{server.port}"}, 200),
            ({"Host": NAME, "Origin": f"https://{NAME}"}, 200),
            ({"Host": "evil.example.com"}, 403),
            ({"Host": "example.ts.net"}, 403),
            ({"Host": NAME, "Origin": "https://evil.example.com"}, 403),
            ({"Host": NAME, "Origin": f"http://{NAME}"}, 403),
        ):
            async with client.get("/api/status", headers=headers) as response:
                assert response.status == status, headers


async def test_the_page_and_all_its_files_are_served_and_nothing_else(monkeypatch, tmp_path):
    async with office(monkeypatch, tmp_path) as (client, _, _):
        for path in module.PAGES:
            async with client.get(path) as response:
                assert response.status == 200
                assert response.headers["Cache-Control"] == "no-store"
        for path in ("/.env", "/..%2f.env", "/api/saved/..%2f..%2f.env", "/audio/..%2f..%2f.env", "/api/runs/none/events"):
            async with client.get(path) as response:
                assert response.status == 404, path


async def test_a_run_is_watched_live_saved_and_listed(monkeypatch, tmp_path):
    async with office(monkeypatch, tmp_path, practice=False) as (client, server, _):
        run_id = (await post(client, "/api/runs", {"goal": "A wedding", "language": "hindi"}, 201))["id"]
        await post(client, "/api/runs", {"goal": "Another"}, 409)
        events = await asyncio.wait_for(watch(client, run_id), 20)
        assert [e["id"] for e in events] == list(range(len(events)))
        assert events[-1]["data"] == {"reason": "finished"}
        assert await watch(client, run_id, since=events[-3]["id"]) == events[-2:]
        await post(client, f"/api/runs/{run_id}/say", {"text": "Too late"}, 409)
        await server.runs[run_id].task

        [saved] = await (await client.get("/api/saved")).json()
        assert (saved["goal"], saved["people"], saved["finished"]) == ("A wedding", 4, True)
        assert (await (await client.get(f"/api/saved/{saved['name']}")).json())["events"] == events


async def test_the_ai_waits_until_the_page_has_shown_the_last_message(monkeypatch, tmp_path):
    async with office(monkeypatch, tmp_path) as (client, server, fake):
        run_id = (await post(client, "/api/runs", {"goal": "A wedding"}, 201))["id"]
        await asyncio.sleep(0.2)
        assert len(fake.requests) == 1
        await post(client, f"/api/runs/{run_id}/seen", {"id": server.runs[run_id].last_talk})
        await asyncio.sleep(0.2)
        assert len(fake.requests) == 2
        await post(client, f"/api/runs/{run_id}/say", {"to": "Ravi", "text": "Only veg food"})
        await post(client, f"/api/runs/{run_id}/settings", {"language": "hindi", "blame": True, "tone": "angry", "who": "Ravi"})
        await post(client, f"/api/runs/{run_id}/settings", {"language": "klingon"}, 400)
        await post(client, f"/api/runs/{run_id}/skip")
        events = await watch(client, run_id)
        assert any(e["type"] == "message" and e["data"]["text"] == "Only veg food" for e in events)
        assert {"blame", "tones", "plan"} <= {e["type"] for e in events}


async def test_a_run_stops_when_asked_and_when_nobody_watches(monkeypatch, tmp_path):
    async with office(monkeypatch, tmp_path, delay=0.05) as (client, _, _):
        run_id = (await post(client, "/api/runs", {"goal": "A wedding"}, 201))["id"]
        await post(client, f"/api/runs/{run_id}/stop")
        assert (await watch(client, run_id))[-1]["data"] == {"reason": "stopped"}
        monkeypatch.setattr(module, "UNWATCHED_SECONDS", 0.1)
        run_id = (await post(client, "/api/runs", {"goal": "A wedding"}, 201))["id"]
        await asyncio.sleep(0.2)
        assert (await watch(client, run_id))[-1]["data"] == {"reason": "stopped"}


async def test_texts_are_translated_and_bad_requests_are_refused(monkeypatch, tmp_path):
    async with office(monkeypatch, tmp_path) as (client, _, _):
        done = await post(client, "/api/translate", {"language": "hindi", "texts": ["One", "Two"]})
        assert done["texts"] == ["[Hindi] One", "[Hindi] Two"] and done["inr"] > 0
        await post(client, "/api/translate", {"language": "hindi", "texts": [1]}, 400)
        assert (await post(client, "/api/speak", {"payer": "x"}, 400))["stop"] is True
        for body in ("[]", "{", '"x"', json.dumps({"goal": "x" * 21_000})):
            async with client.post("/api/runs", data=body) as response:
                assert response.status == 400
                assert "error" in await response.json()




async def test_people_can_save_their_own_keys_and_the_page_never_gets_them_back(monkeypatch, tmp_path):
    async with office(monkeypatch, tmp_path, practice=False) as (client, _, fake):
        for name in ("AI_API_KEY", "AI_BASE_URL", "MUSE_API_KEY", "MUSE_BASE_URL", "SARVAM_API_KEY", "PRICE_IN_USD"):
            monkeypatch.delenv(name, raising=False)
        monkeypatch.setattr(config, "ENV_FILE", tmp_path / ".env")
        good = {"address": fake.url, "model": "m1", "key": "secret-1", "priceIn": 1, "priceOut": 2, "sarvamKey": "secret-2"}
        for wrong in (
            {"key": ""}, {"model": ""}, {"priceIn": ""}, {"key": "a b"}, {"key": "a\nAI_BASE_URL=x"},
            {"address": "http://example.com/v1"}, {"address": "https://x.com@evil.com"},
        ):
            await post(client, "/api/keys", good | wrong, 400)
        assert not fake.requests and not (tmp_path / ".env").exists()

        fake.override = lambda **_: {"status": 401}
        assert "did not accept" in (await post(client, "/api/keys", good, 400))["error"]
        assert not (tmp_path / ".env").exists()
        fake.override = None
        await post(client, "/api/keys", good)
        async with client.get("/api/status") as response:
            text = await response.text()
        status = json.loads(text)
        assert (status["ready"], status["voices"], status["model"], status["priceOut"]) == (True, True, "m1", 2)
        assert "secret" not in text

        # Another price is fine with the saved key, but the key never goes to another address.
        await post(client, "/api/keys", good | {"key": "", "sarvamKey": "", "priceOut": 3})
        await post(client, "/api/keys", good | {"key": "", "address": "https://example.com/v1"}, 400)
        monkeypatch.setenv("AI_API_KEY", "from the server")
        await post(client, "/api/keys", good, 403)
