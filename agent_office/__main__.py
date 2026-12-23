"""Starts the app: python -m agent_office, with --practice to try it without a key."""

import asyncio
import os
import signal
import sys

from .server import serve


async def main() -> None:
    task = asyncio.current_task()
    asyncio.get_running_loop().add_signal_handler(signal.SIGTERM, task.cancel)
    if "--practice" not in sys.argv:
        return await serve()
    from .practice import FakeAi

    async with FakeAi(delay=0.9) as fake:
        os.environ.update(MUSE_BASE_URL=fake.url, MUSE_API_KEY="practice")
        await serve(practice=True)


try:
    asyncio.run(main())
except (KeyboardInterrupt, asyncio.CancelledError):
    pass
