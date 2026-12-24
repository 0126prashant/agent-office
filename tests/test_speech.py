import asyncio
import base64
import json
from contextlib import asynccontextmanager

import pytest
from aiohttp import web

from agent_office.ai import open_http
from agent_office.config import Config
from agent_office.practice import FakeAi
from agent_office.speech import Line, Speech, SpeechError
from agent_office.voices import VOICES, voice_for

LINE = Line("Haan", "hindi")
PAY = {"payer": "run", "limit": 500}


@asynccontextmanager
async def studio(folder, *, statuses=(), key="k", act=lambda text: {"text": text}):
    """A pretend Sarvam and a pretend AI."""
    calls, statuses = [], list(statuses)

    async def sarvam(request):
        calls.append(await request.json())
        sound = base64.b64encode(b"sound").decode()
        return web.json_response({"audios": [sound]}, status=statuses.pop(0) if statuses else 200)

    def override(kind, user, **_):
        if kind == "speech":
            return {"genders": ["female", "male"], **act(json.loads(user).get("text"))}

    app = web.Application()
    app.router.add_post("/text-to-speech", sarvam)
    runner = web.AppRunner(app)
    await runner.setup()
    await web.TCPSite(runner, "127.0.0.1", 0).start()
    try:
        async with FakeAi(override=override) as fake, open_http() as http:
            config = Config(
                api_key="x", base_url=fake.url, price_in=0, price_out=0,
                sarvam_key=key, sarvam_url=f"http://127.0.0.1:{runner.addresses[0][1]}", sarvam_inr_per_1000=1000,
            )
            yield Speech(folder, lambda: config, http, retry_delay=0.001), calls
    finally:
        await runner.cleanup()


async def test_a_line_is_made_once_saved_and_paid_for_once(tmp_path):
    async with studio(tmp_path / "audio") as (speech, calls):
        a, b = await asyncio.gather(speech.speak(LINE, **PAY), speech.speak(LINE, **PAY))
        assert a == b == await speech.speak(LINE, **PAY)
        assert len(calls) == 1
        assert (tmp_path / "audio" / a).read_bytes() == b"sound"
        assert speech.spent("run") == {"inr": 4, "calls": 1}
        assert speech.spent("other") == {"inr": 0, "calls": 0}


async def test_a_line_is_saved_even_if_the_page_is_closed(tmp_path):
    async with studio(tmp_path) as (speech, _):
        page = asyncio.create_task(speech.speak(LINE, **PAY))
        await asyncio.sleep(0)
        page.cancel()
        await asyncio.gather(page, *speech.making.values(), return_exceptions=True)
        assert len(list(tmp_path.glob("*.mp3"))) == 1


async def test_saved_sounds_keep_their_names(tmp_path):
    """Sounds that were already paid for must be found again."""
    async with studio(tmp_path) as (speech, _):
        line = Line("अरे, 4 लाख?", "hindi", mood="angry", tone="funny", gender="female", slot=1)
        assert await speech.speak(line, **PAY) == "c5ca7446cdf5849baa8e2e342e4efc2d945d1233.mp3"


async def test_a_line_is_acted_out_with_the_voice_and_delivery_for_its_feeling(tmp_path):
    async with studio(tmp_path, act=lambda _: {"text": "अरे! 5 लाख?!", "feeling": "angry"}) as (speech, calls):
        await speech.speak(Line("Kya, 5 lakh?", "hinglish"), **PAY)
    assert calls[0]["text"] == "अरे! 5 लाख?!"
    assert calls[0]["language_code"] == "hi-IN"
    assert calls[0]["speaker"] == VOICES["hinglish"]["male"][0][1]
    assert calls[0]["pace"] > 1.1 and calls[0]["loudness"] > 1.4
    assert "strong" not in calls[0]


async def test_sarcasm_is_spoken_in_two_parts_sweet_and_then_dry(tmp_path):
    async with studio(tmp_path, act=lambda _: {"text": "वाआआह! | 5 लाख, है ना?", "feeling": "sarcastic"}) as (speech, calls):
        file = await speech.speak(Line("Wah, 5 lakh", "hindi", tone="sarcastic"), **PAY)
        assert speech.spent("run")["calls"] == 2
    sweet, dry = sorted(calls, key=lambda call: -call["loudness"])
    assert (sweet["text"], dry["text"]) == ("वाआआह!", "5 लाख, है ना?")
    assert [sweet["speaker"], dry["speaker"]] == VOICES["hindi"]["male"][0][::-1]
    assert (tmp_path / file).read_bytes() == b"soundsound"


async def test_a_line_acted_with_a_wrong_number_is_spoken_as_it_was_written(tmp_path):
    async with studio(tmp_path, act=lambda _: {"text": "अरे! 6 लाख?!", "feeling": "happy"}) as (speech, calls):
        await speech.speak(Line("5 lakh", "hindi", mood="annoyed"), **PAY)
    assert calls[0]["text"] == "5 lakh"
    assert calls[0]["loudness"] > 1.2


async def test_the_audio_limit_holds_even_for_lines_made_together(tmp_path):
    async with studio(tmp_path) as (speech, calls):
        lines = [Line(text, "hindi") for text in ("one", "two", "six", "ten")]
        results = await asyncio.gather(*(speech.speak(line, payer="run", limit=10) for line in lines), return_exceptions=True)
        refused = [r for r in results if isinstance(r, SpeechError)]
        assert len(refused) == 2 and all(r.stop for r in refused)
        assert len(calls) == 2
        assert speech.spent("run")["inr"] <= 10


async def test_a_busy_service_is_tried_again_and_a_refused_key_is_explained(tmp_path):
    async with studio(tmp_path / "a", statuses=[429, 503]) as (speech, calls):
        await speech.speak(LINE, **PAY)
        assert len(calls) == 3
    async with studio(tmp_path / "b", statuses=[403]) as (speech, _):
        with pytest.raises(SpeechError, match="did not accept") as refused:
            await speech.speak(LINE, **PAY)
        assert refused.value.stop
        assert speech.spent("run")["inr"] == 0
    async with studio(tmp_path / "c", key="") as (speech, _):
        with pytest.raises(SpeechError, match="no Sarvam key"):
            await speech.speak(LINE, **PAY)


def test_ten_people_of_one_gender_all_get_different_voices():
    for language, voices in VOICES.items():
        for gender in ("male", "female"):
            used = {voice_for(language, gender, slot) for slot in range(10)}
            assert len(used | {voices["manager"][0]}) == 11, (language, gender)


async def test_genders_come_back_for_old_runs(tmp_path):
    async with studio(tmp_path, act=lambda _: {}) as (speech, _):
        assert await speech.genders(["Priya", "Ravi", "Sam"], payer="run") == ["female", "male", "male"]
