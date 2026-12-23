from collections.abc import Callable
from dataclasses import dataclass, field

from agent_office.ai import open_http
from agent_office.config import Config
from agent_office.office import Office
from agent_office.practice import FakeAi


@dataclass
class Result:
    events: list[tuple[str, dict]] = field(default_factory=list)
    requests: list[dict] = field(default_factory=list)

    def of(self, kind: str) -> list[dict]:
        return [data for name, data in self.events if name == kind]

    def system(self, i: int) -> str:
        return self.requests[i]["messages"][0]["content"]


async def run(*, override=None, on_event: Callable = lambda kind, data: None, **options) -> Result:
    """Runs one goal with the pretend AI, and checks that it ends exactly once."""
    result = Result()

    def emit(kind, data):
        result.events.append((kind, data))
        on_event(kind, data)

    async with FakeAi(override=override) as fake, open_http() as http:
        config = Config(api_key="x", base_url=fake.url, model="m")
        await Office("Arrange a wedding for 300 guests", config=config, http=http, emit=emit, retry_delay=0.001, **options).run()
    result.requests = fake.requests
    assert len(result.of("end")) == 1
    assert result.events[-1][0] == "end"
    return result


