"""Loads .env.local and .env for local use. Values already in the environment win."""

from __future__ import annotations

import os
from pathlib import Path


def load(*paths: str) -> None:
    for path in paths or (".env.local", ".env"):
        _load(Path(path))


def _load(file: Path) -> None:
    if not file.is_file():
        return
    for line in file.read_text().splitlines():
        key, sep, value = line.partition("=")
        if sep and key.strip() and not key.lstrip().startswith("#"):
            os.environ.setdefault(key.strip(), value.strip().strip('"'))
