"""Starts the app: python -m agent_office, with --practice to try it without a key."""

import asyncio
import contextlib
import os
import signal
import sys

from .server import serve


async def main() -> None:
    task = asyncio.current_task()
    with contextlib.suppress(NotImplementedError):  # Windows has no such signal.
        asyncio.get_running_loop().add_signal_handler(signal.SIGTERM, task.cancel)
    if "--practice" not in sys.argv:
        return await serve()
    from .practice import FakeAi

    async with FakeAi(delay=0.9) as fake:
        os.environ.update(AI_BASE_URL=fake.url, AI_API_KEY="practice", AI_MODEL="practice")
        await serve(practice=True)


try:
    asyncio.run(main())
except (KeyboardInterrupt, asyncio.CancelledError):
    pass
