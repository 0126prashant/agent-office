"""Translates what was already said."""

import asyncio
import json

from .ai import Ai, AiError
from .prompts import translate_prompt

TEXTS_PER_CALL = 20


async def translate_texts(ai: Ai, texts: list[str], language: str) -> list[str | None]:
    """Translates a list of texts and keeps their order.

    A text that could not be translated comes back as None, so the page can keep
    showing the original.
    """

    async def translate(part: list[str]) -> list[str | None]:
        try:
            question = json.dumps({"texts": part}, ensure_ascii=False, separators=(",", ":"))
            answer = await ai.ask("translate", translate_prompt(language), question, max_tokens=6000)
            done = answer.get("texts")
            if isinstance(done, list) and len(done) == len(part):
                return [text.strip() or None if isinstance(text, str) else None for text in done]
        except AiError as err:
            if err.fatal:
                raise
        # Usually one text was split or joined. Smaller parts put that right.
        if len(part) == 1:
            return [None]
        half = (len(part) + 1) // 2
        return await together([part[:half], part[half:]])

    async def together(parts: list[list[str]]) -> list[str | None]:
        return [text for done in await asyncio.gather(*map(translate, parts)) for text in done]

    return await together([texts[i : i + TEXTS_PER_CALL] for i in range(0, len(texts), TEXTS_PER_CALL)])
