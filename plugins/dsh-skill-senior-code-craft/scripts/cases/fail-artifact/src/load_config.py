"""Load one configuration file and return the parsed mapping."""

from __future__ import annotations

import json
from pathlib import Path


def load_config(path: Path) -> dict:
    """Read one JSON configuration file from disk."""
    if not path.is_file():
        raise FileNotFoundError(path)
    return json.loads(path.read_text(encoding="utf-8"))
