"""Loads .env.local for local use. Values already in the environment win."""

from __future__ import annotations

import os
from pathlib import Path


def load(path: str = ".env.local") -> None:
    file = Path(path)
    if not file.is_file():
        return
    for line in file.read_text().splitlines():
        key, sep, value = line.partition("=")
        if sep and key.strip() and not key.lstrip().startswith("#"):
            os.environ.setdefault(key.strip(), value.strip().strip('"'))
