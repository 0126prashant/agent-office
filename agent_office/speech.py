"""Makes the voices with Sarvam, saves them, and keeps to the audio limit."""

import asyncio
import base64
import json
import re
from collections import defaultdict
from collections.abc import Callable
from dataclasses import dataclass
from hashlib import sha256
from pathlib import Path

import aiohttp

from .ai import Ai, AiError
from .config import Config
from .prompts import act_prompt, gender_prompt
from .voices import FEELINGS, SARCASM, voice_for

TIMEOUT_SECONDS = 30
MAX_TRIES = 3
# Change this when lines are acted or spoken differently, so old sounds are not used again.
ACTING = 3
MOST_LONGER = 1.6


class SpeechError(Exception):
    """`stop` means every other line would fail too, so the page turns the voices off."""

    def __init__(self, message: str, *, stop: bool = False):
        super().__init__(message)
        self.stop = stop


@dataclass(frozen=True)
class Line:
    text: str
    language: str
    mood: str = "calm"
    tone: str = "normal"
    gender: str = "male"
    slot: int | str = 0

    def voice(self, *, strong: bool = False) -> str:
        return voice_for(self.language, self.gender, self.slot, strong=strong)

    def feeling(self) -> str:
        return next((name for name in (self.mood, self.tone) if name in FEELINGS and name != "calm"), "calm")


@dataclass
class Account:
    inr: float = 0
    calls: int = 0
    held: float = 0


def compact(value) -> str:
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))


def numbers_in(text: str) -> list[str]:
    return sorted(re.findall(r"[0-9]+(?:\.[0-9]+)?", re.sub(r"(?<=[0-9]),(?=[0-9])", "", text)))


def explain(status: int) -> str:
    if status in (401, 403):
        return "Sarvam did not accept the key. Check the key."
    if status == 402:
        return "The Sarvam account has no credit left."
    return f"Sarvam refused to make the voice (code {status})."


class Speech:
    """Turns lines into sound files with Sarvam.

    Every file is kept in `folder`, so the same line in the same voice is only
    ever paid for once.
    """

    def __init__(
        self, folder: Path, load_config: Callable[[], Config], http: aiohttp.ClientSession, *, retry_delay: float = 1,
    ):
        self.folder = folder
        self.load_config = load_config
        self.http = http
        self.retry_delay = retry_delay
        self.accounts: dict[str, Account] = defaultdict(Account)
        self.making: dict[str, asyncio.Task] = {}

    def spent(self, payer: str) -> dict:
        account = self.accounts.get(payer, Account())
        return {"inr": account.inr, "calls": account.calls}

    async def _ask(self, config: Config, account: Account, system: str, question: dict) -> dict:
        """Gives an empty answer when the AI cannot help, because a plain voice still works then."""
        ai = Ai(config, self.http)
        try:
            async with asyncio.timeout(60):
                return await ai.ask("speech", system, compact(question), max_tokens=2500)
        except (AiError, TimeoutError):
            return {}
        finally:
            account.inr += ai.inr

    async def _call_sarvam(self, config: Config, body: dict) -> bytes:
        attempt = 1
        while True:
            try:
                async with self.http.post(
                    f"{config.sarvam_url}/text-to-speech",
                    headers={"api-subscription-key": config.sarvam_key},
                    json=body,
                    timeout=aiohttp.ClientTimeout(total=TIMEOUT_SECONDS),
                ) as response:
                    if response.ok:
                        return base64.b64decode((await response.json(content_type=None))["audios"][0])
                    if response.status != 429 and response.status < 500:
                        raise SpeechError(explain(response.status), stop=response.status in (401, 402, 403))
                    problem = "Sarvam is too busy right now."
            except (aiohttp.ClientError, TimeoutError, ValueError, LookupError, TypeError):
                problem = "Could not reach Sarvam. Check the internet connection."
            if attempt >= MAX_TRIES:
                raise SpeechError(problem)
            await asyncio.sleep(self.retry_delay * attempt)
            attempt += 1

    async def _direct(self, line: Line, config: Config, account: Account) -> list[tuple[str, dict]]:
        """Turns a written line into one to act out: one part, or two for sarcasm."""
        prompt = act_prompt(line.language, line.mood, line.tone)
        for _ in range(2):
            answer = await self._ask(config, account, prompt, {"text": line.text})
            acted, feeling = answer.get("text"), answer.get("feeling")
            parts = [part.strip() for part in acted.split("|") if part.strip()] if isinstance(acted, str) else []
            text = " ".join(parts)
            too_long = len(text) > len(line.text) * MOST_LONGER + 20
            if not text or too_long or numbers_in(text) != numbers_in(line.text):
                continue
            if feeling == "sarcastic" and len(parts) == 2:
                return list(zip(parts, SARCASM))
            known = isinstance(feeling, str) and feeling in FEELINGS
            return [(text, FEELINGS[feeling if known else line.feeling()])]
        # Better a plain line than one that says a wrong price.
        return [(line.text, FEELINGS[line.feeling()])]

    async def _record(self, text: str, delivery: dict, line: Line, config: Config, account: Account) -> bytes:
        sound = await self._call_sarvam(config, {
            "text": text,
            "model": config.sarvam_model,
            "speaker": line.voice(strong=delivery.get("strong", False)),
            "language_code": "en-IN" if line.language == "english" else "hi-IN",
            "speech_sample_rate": 24000,
            "output_audio_codec": "mp3",
            **{name: value for name, value in delivery.items() if name != "strong"},
        })
        account.calls += 1
        account.inr += len(text) / 1000 * config.sarvam_inr_per_1000
        return sound

    async def _make(self, name: str, line: Line, config: Config, account: Account, held: float) -> str:
        try:
            parts = await self._direct(line, config, account)
            sounds = await asyncio.gather(*(self._record(text, how, line, config, account) for text, how in parts))
            self.folder.mkdir(parents=True, exist_ok=True)
            # MP3 is a row of small pieces, so two sounds can simply follow each other.
            (self.folder / name).write_bytes(b"".join(sounds))
            return name
        finally:
            account.held -= held
            del self.making[name]

    async def speak(self, line: Line, *, payer: str, limit: float) -> str:
        """Makes one line, or finds it if it was made before. Gives the name of the sound file."""
        config = self.load_config()
        look = [ACTING, config.sarvam_model, line.voice(), line.mood, line.tone, line.language, line.text]
        name = f"{sha256(compact(look).encode()).hexdigest()[:40]}.mp3"
        if name not in self.making:
            if (self.folder / name).exists():
                return name
            if not config.sarvam_key:
                raise SpeechError("There is no Sarvam key yet. Add one under Your API keys.", stop=True)

            account = self.accounts[payer]
            # A little more than the line should cost, so lines made together cannot pass the limit.
            guess = len(line.text) / 1000 * config.sarvam_inr_per_1000 * MOST_LONGER + 0.05
            if account.inr + account.held + guess > limit:
                raise SpeechError("The audio limit is reached, so the team carries on without voices.", stop=True)
            account.held += guess
            self.making[name] = asyncio.create_task(self._make(name, line, config, account, guess))
        # It is paid for, so it is finished and saved even if the page is closed.
        return await asyncio.shield(self.making[name])

    async def genders(self, names: list[str], *, payer: str) -> list[str]:
        """Runs saved before voices existed do not say who is a man or a woman."""
        answer = await self._ask(self.load_config(), self.accounts[payer], gender_prompt(), {"names": names})
        said = answer.get("genders")
        said = said if isinstance(said, list) else []
        return ["female" if i < len(said) and said[i] == "female" else "male" for i in range(len(names))]
