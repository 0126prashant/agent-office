"""Settings from the .env file."""

import math
import os
import re
from dataclasses import dataclass
from pathlib import Path

ENV_FILE = Path(__file__).parent.parent / ".env"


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

    def get(key: str, fallback="") -> str:
        return (os.environ.get(key) or file.get(key) or str(fallback)).strip()

    def number(key: str, fallback: float) -> float:
        try:
            value = float(get(key, fallback))
        except ValueError:
            value = math.nan
        if not math.isfinite(value) or value < 0:
            raise ValueError(f"{key} in .env must be a number")
        return value

    return Config(
        api_key=get("MUSE_API_KEY"),
        base_url=get("MUSE_BASE_URL", Config.base_url).rstrip("/"),
        model=get("MUSE_MODEL", Config.model),
        price_in=number("PRICE_IN_USD", Config.price_in),
        price_out=number("PRICE_OUT_USD", Config.price_out),
        usd_to_inr=number("USD_TO_INR", Config.usd_to_inr),
        sarvam_key=get("SARVAM_API_KEY") or key_from(get("SARVAM_KEY_FILE")).strip(),
        sarvam_url=get("SARVAM_BASE_URL", Config.sarvam_url).rstrip("/"),
        sarvam_model=get("SARVAM_MODEL", Config.sarvam_model),
        sarvam_inr_per_1000=number("SARVAM_INR_PER_1000", Config.sarvam_inr_per_1000),
    )
