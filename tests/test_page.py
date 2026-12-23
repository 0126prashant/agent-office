"""The page runs in the browser, so its own test is JavaScript. It needs Node.js."""

import shutil
import subprocess
from pathlib import Path

import pytest


@pytest.mark.skipif(not shutil.which("node"), reason="Node.js is not installed")
def test_nobody_walks_through_a_desk():
    done = subprocess.run(["node", "--test", Path(__file__).parent / "layout.test.mjs"], capture_output=True, text=True, check=False)
    assert done.returncode == 0, done.stdout
