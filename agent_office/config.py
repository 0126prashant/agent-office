"""Settings from the .env file."""

import math
import os
import re
from dataclasses import dataclass
from pathlib import Path

ENV_FILE = Path(__file__).parent.parent / ".env"
# The MUSE_ names are from before other AI services could be used.
AI_KEY = ("AI_API_KEY", "MUSE_API_KEY")
AI_URL = ("AI_BASE_URL", "MUSE_BASE_URL")
AI_MODEL = ("AI_MODEL", "MUSE_MODEL")


def read_env(path: Path) -> dict[str, str]:
    """Reads KEY=value lines. Quotes and comments are left out."""
    values = {}
    for line in path.read_text("utf-8").splitlines():
        found = re.match(r"""\s*(?:export\s+)?([\w.-]+)\s*=\s*("[^"]*"|'[^']*'|[^#]*)""", line)
        if found:
            value = found[2].strip()
            quoted = len(value) > 1 and value[0] in "\"'" and value[0] == value[-1]
            values[found[1]] = value[1:-1] if quoted else value
    return values


def save_env(changes: dict[str, str]) -> None:
    """Changes values in the .env file and leaves its other lines as they are. Only this user can read the file."""
    path = ENV_FILE.resolve()
    lines = path.read_text("utf-8").splitlines() if path.exists() else []
    left = dict(changes)
    for i, line in enumerate(lines):
        name = line.removeprefix("export ").partition("=")[0].strip()
        if name in changes:
            lines[i] = f"{name}={changes[name]}"
            left.pop(name, None)
    lines += [f"{name}={value}" for name, value in left.items()]
    new = path.with_name(".env.new")
    new.unlink(missing_ok=True)
    with os.fdopen(os.open(new, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "w", encoding="utf-8") as file:
        file.write("\n".join(lines) + "\n")
    new.replace(path)


def keys_are_fixed() -> bool:
    """On a server the key comes from outside the app, so it cannot be changed on the page."""
    return any(os.environ.get(name) for name in AI_KEY)


def key_from(path: str) -> str:
    """The Sarvam key can stay in another project's .env file, so there is no second copy of it."""
    if not path:
        return ""
    try:
        return read_env(Path(path).expanduser()).get("SARVAM_API_KEY", "")
    except OSError:
        return ""


@dataclass(frozen=True)
class Config:
    api_key: str = ""
    base_url: str = "https://api.meta.ai/v1"
    model: str = "muse-ember-1.1"
    price_in: float = 0.07
    price_out: float = 0.35
    usd_to_inr: float = 90
    sarvam_key: str = ""
    sarvam_url: str = "https://api.sarvam.ai"
    sarvam_model: str = "bulbul:v4-flash"
    sarvam_inr_per_1000: float = 2.36


def load_config() -> Config:
    """Read fresh for every run, so a key added to .env works without a restart."""
    try:
        file = read_env(ENV_FILE)
    except FileNotFoundError:
        file = {}

    def get(*names: str, fallback="") -> str:
        found = (source.get(name) for source in (os.environ, file) for name in names)
        return next(filter(None, found), str(fallback)).strip()

    def number(key: str, fallback: float) -> float:
        try:
            value = float(get(key, fallback=fallback))
        except ValueError:
            value = math.nan
        if not math.isfinite(value) or value < 0:
            raise ValueError(f"{key} in .env must be a number")
        return value

    return Config(
        api_key=get(*AI_KEY),
        base_url=get(*AI_URL, fallback=Config.base_url).rstrip("/"),
        model=get(*AI_MODEL, fallback=Config.model),
        price_in=number("PRICE_IN_USD", Config.price_in),
        price_out=number("PRICE_OUT_USD", Config.price_out),
        usd_to_inr=number("USD_TO_INR", Config.usd_to_inr),
        sarvam_key=get("SARVAM_API_KEY") or key_from(get("SARVAM_KEY_FILE")).strip(),
        sarvam_url=get("SARVAM_BASE_URL", fallback=Config.sarvam_url).rstrip("/"),
        sarvam_model=get("SARVAM_MODEL", fallback=Config.sarvam_model),
        sarvam_inr_per_1000=number("SARVAM_INR_PER_1000", Config.sarvam_inr_per_1000),
    )
