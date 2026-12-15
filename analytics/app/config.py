"""Runtime configuration.

Paths are resolved on every call (not cached at import time) so tests can point
``ANALYTICS_DATA_DIR`` at a temporary directory before creating the app.
"""

from __future__ import annotations

import os
from pathlib import Path

VERSION = "0.1.0"

ANALYTICS_ROOT = Path(__file__).resolve().parents[1]
SAMPLE_DATA_DIR = ANALYTICS_ROOT / "sample_data"

# Vite dev server (5173) and `vite preview` of the production build (4173).
DEFAULT_CORS_ORIGINS = [
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    "http://localhost:4173",
    "http://127.0.0.1:4173",
]

# Upload / dataset limits
MAX_UPLOAD_BYTES = 10 * 1024 * 1024
MAX_COLUMNS = 200
MAX_ROWS = 200_000
PREVIEW_ROWS = 20

# Training limits
MIN_ROWS_TABULAR = 30
MIN_ROWS_FORECAST = 24
MAX_CLASSES = 20
LEAKAGE_CORR_THRESHOLD = 0.98


def data_dir() -> Path:
    raw = os.environ.get("ANALYTICS_DATA_DIR")
    path = Path(raw).expanduser().resolve() if raw else ANALYTICS_ROOT / "storage"
    path.mkdir(parents=True, exist_ok=True)
    return path


def datasets_dir() -> Path:
    path = data_dir() / "datasets"
    path.mkdir(parents=True, exist_ok=True)
    return path


def models_dir() -> Path:
    path = data_dir() / "models"
    path.mkdir(parents=True, exist_ok=True)
    return path


def cors_origins() -> list[str]:
    origins = list(DEFAULT_CORS_ORIGINS)
    extra = os.environ.get("ANALYTICS_CORS_ORIGINS", "")
    for item in extra.split(","):
        item = item.strip().rstrip("/")
        if item and item not in origins:
            origins.append(item)
    return origins
