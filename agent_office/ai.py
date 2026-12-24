"""Talks to the AI service, tries again when needed, and adds up the cost."""

import asyncio
import json
import re
from collections.abc import Callable

import aiohttp

from .config import Config

TIMEOUT_SECONDS = 90
MAX_TRIES = 4
# Not every AI service knows these settings. When one is refused, the same call is
# made with the other name, or without it, and that is remembered.
SPARE = {"max_tokens": "max_completion_tokens", "prompt_cache_key": None, "reasoning_effort": None}
refused: dict[tuple[str, str], set[str]] = {}


class AiError(Exception):
    """An error whose message is safe and clear enough to show on screen."""

    def __init__(self, message: str, *, fatal: bool = False):
        super().__init__(message)
        self.fatal = fatal


def open_http() -> aiohttp.ClientSession:
    """Connections stay open between calls, so most calls skip the slow part of connecting."""
    return aiohttp.ClientSession(connector=aiohttp.TCPConnector(keepalive_timeout=75, ttl_dns_cache=300))


def extract_json(text: str) -> dict | None:
    """Finds the first complete JSON object in a model answer."""
    clean = re.sub(r"<think>.*?</think>", "", text, flags=re.DOTALL)
    start = clean.find("{")
    while start != -1:
        try:
            return json.JSONDecoder().raw_decode(clean, start)[0]
        except ValueError:
            start = clean.find("{", start + 1)
    return None


def explain(status: int) -> str:
    if status in (401, 403):
        return "The AI service did not accept the API key. Check the key."
    if status == 402:
        return "The AI account has a billing problem, such as no credit left."
    if status == 404:
        return "The AI service does not know this model. Check the name of the model."
    return f"The AI service refused the request (code {status})."


class Ai:
    """One client per run. It adds up what the run has cost.

    Cached input is counted at full price, so the shown cost can only be too high.
    """

    def __init__(
        self, config: Config, http: aiohttp.ClientSession, *,
        on_cost: Callable[[dict], None] = lambda cost: None, retry_delay: float = 2,
    ):
        self.config = config
        self.http = http
        self.on_cost = on_cost
        self.retry_delay = retry_delay
        self.calls = 0
        self.input_tokens = 0
        self.output_tokens = 0
        self.inr = 0.0

    async def _post(self, body: dict) -> dict:
        without = refused.setdefault((self.config.base_url, self.config.model), set())
        attempt = 1
        while True:
            delay = self.retry_delay * 2 ** (attempt - 1)
            try:
                async with self.http.post(
                    f"{self.config.base_url}/chat/completions",
                    headers={"Authorization": f"Bearer {self.config.api_key}"},
                    json=self._known(body, without),
                    timeout=aiohttp.ClientTimeout(total=TIMEOUT_SECONDS),
                ) as response:
                    if response.ok:
                        return await response.json(content_type=None)
                    if response.status in (400, 422):
                        reply = await response.text()
                        unknown = next((name for name in SPARE if name in body and name not in without and name in reply), None)
                        if unknown:
                            without.add(unknown)
                            continue
                    if response.status != 429 and response.status < 500:
                        raise AiError(explain(response.status), fatal=True)
                    busy = response.status == 429
                    problem = "The AI service is too busy right now." if busy else "The AI service is having trouble."
            except (aiohttp.ClientError, TimeoutError, ValueError) as err:
                problem = "Could not get an answer from the AI service. Check the internet connection."
                if attempt == 1 and isinstance(err, aiohttp.ServerDisconnectedError):
                    delay = 0  # An old connection was closed. A new one works at once.
            if attempt >= MAX_TRIES:
                raise AiError(problem)
            await asyncio.sleep(delay)
            attempt += 1

    @staticmethod
    def _known(body: dict, without: set[str]) -> dict:
        names = {name: SPARE[name] if name in without else name for name in body}
        return {names[name]: value for name, value in body.items() if names[name]}

    async def ask(self, kind: str, system: str, user: str, *, max_tokens: int = 3000, effort: str = "low") -> dict:
        """Asks for a JSON object. `kind` names the type of call."""
        # Thinking counts towards max_tokens and can leave no room for the answer,
        # so an empty or cut-off answer is tried again with more room.
        for room in (1, 2, 3):
            data = await self._post({
                "model": self.config.model,
                "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}],
                "max_tokens": max_tokens * room,
                "reasoning_effort": effort,
                "prompt_cache_key": f"agent-office-{kind}",
            })
            usage = data.get("usage") or {}
            self.calls += 1
            self.input_tokens += usage.get("prompt_tokens") or 0
            self.output_tokens += usage.get("completion_tokens") or 0
            dollars = (self.input_tokens * self.config.price_in + self.output_tokens * self.config.price_out) / 1e6
            self.inr = dollars * self.config.usd_to_inr
            self.on_cost({"calls": self.calls, "inr": self.inr})

            choices = data.get("choices") or [{}]
            answer = extract_json((choices[0].get("message") or {}).get("content") or "")
            if answer is not None:
                return answer
        raise AiError("The AI gave an answer that could not be read.")
