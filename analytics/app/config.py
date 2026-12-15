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

# Resource bounds (T14). Training runs one job at a time; candidates after the
# time budget are skipped; saving is refused beyond the storage quota.
MAX_CONCURRENT_TRAINING = int(os.environ.get("ANALYTICS_MAX_CONCURRENT_TRAINING", "1"))
TRAIN_TIME_BUDGET_SECONDS = float(os.environ.get("ANALYTICS_TRAIN_TIME_BUDGET_SECONDS", "60"))
MAX_MODEL_BYTES = int(os.environ.get("ANALYTICS_MAX_MODEL_MB", "50")) * 1024 * 1024
MAX_STORAGE_BYTES = int(os.environ.get("ANALYTICS_MAX_STORAGE_MB", "500")) * 1024 * 1024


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


def _flag(name: str, default: bool) -> bool:
    raw = os.environ.get(name)
    if raw is None or not raw.strip():
        return default
    return raw.strip().lower() in {"1", "true", "yes", "on"}


def cors_origins() -> list[str]:
    """Allowed browser origins.

    ``ANALYTICS_CORS_ORIGINS`` adds comma-separated origins (for example the
    production frontend). ``ANALYTICS_CORS_INCLUDE_LOCALHOST=false`` drops the
    local development origins, which a public deployment does not need.
    """
    origins = list(DEFAULT_CORS_ORIGINS) if _flag("ANALYTICS_CORS_INCLUDE_LOCALHOST", True) else []
    extra = os.environ.get("ANALYTICS_CORS_ORIGINS", "")
    for item in extra.split(","):
        item = item.strip().rstrip("/")
        if item and item not in origins:
            origins.append(item)
    return origins


def cors_origin_regex() -> str | None:
    """Optional full-match regex for extra origins, e.g. Vercel preview URLs:
    ``https://what-if(-[a-z0-9-]+)?\\.vercel\\.app``."""
    raw = os.environ.get("ANALYTICS_CORS_ORIGIN_REGEX", "").strip()
    return raw or None


def enforce_origin() -> bool:
    """When true, state-changing requests (POST, PUT, PATCH, DELETE) must carry
    an ``Origin`` header that is allowed by the CORS settings. CORS alone does
    not stop a foreign page from *sending* a simple request such as a
    multipart upload; this does. Off by default for local use and scripts."""
    return _flag("ANALYTICS_ENFORCE_ORIGIN", False)


def storage_mode() -> str:
    """``ephemeral`` when the host discards the data directory on restart
    (e.g. a free Render instance), so the UI can warn users."""
    return "ephemeral" if _flag("ANALYTICS_EPHEMERAL_STORAGE", False) else "persistent"
