"""Versioned, file-backed model store.

Layout: ``<data_dir>/models/<id>/model.joblib`` + ``metadata.json``.
Models are grouped by ``name``; each new training run with the same name gets
the next version number (v1, v2, ...). Versions are never overwritten.
"""

from __future__ import annotations

import json
import shutil
import threading
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import joblib

from .. import config
from ..errors import not_found

_LOCK = threading.RLock()

RECORD_KEYS = (
    "id", "name", "version", "task", "algorithm", "target", "features", "time_column",
    "dataset_id", "dataset_name", "data_provenance", "created_at", "split", "metrics",
    "baseline_metrics", "beats_baseline", "warnings", "limitations", "forecast",
)


def _dir(model_id: str) -> Path:
    if not model_id or not all(c.isalnum() or c in "-_" for c in model_id):
        raise not_found("Model", model_id)
    return config.models_dir() / model_id


def _read(path: Path) -> dict[str, Any] | None:
    try:
        return json.loads((path / "metadata.json").read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return None


def list_models() -> list[dict[str, Any]]:
    metas = []
    for child in config.models_dir().iterdir():
        if child.is_dir():
            meta = _read(child)
            if meta:
                metas.append(meta)
    metas.sort(key=lambda m: (m.get("created_ns", 0), m.get("version", 0)), reverse=True)
    return metas


def count() -> int:
    return len(list_models())


def get_meta(model_id: str) -> dict[str, Any]:
    meta = _read(_dir(model_id))
    if meta is None:
        raise not_found("Model", model_id)
    return meta


def load_artifact(model_id: str) -> dict[str, Any]:
    path = _dir(model_id) / "model.joblib"
    if not path.exists():
        raise not_found("Model", model_id)
    return joblib.load(path)


def public_record(meta: dict[str, Any]) -> dict[str, Any]:
    return {k: meta.get(k) for k in RECORD_KEYS}


def save(meta: dict[str, Any], artifact: dict[str, Any]) -> dict[str, Any]:
    """Assign id + version, then persist artifact and metadata atomically-ish."""
    with _LOCK:
        versions = [m.get("version", 0) for m in list_models() if m.get("name") == meta["name"]]
        meta = dict(meta)
        meta["id"] = uuid.uuid4().hex[:16]
        meta["version"] = (max(versions) if versions else 0) + 1
        now = datetime.now(timezone.utc)
        meta["created_at"] = now.isoformat(timespec="milliseconds").replace("+00:00", "Z")
        meta["created_ns"] = time.time_ns()
        path = config.models_dir() / meta["id"]
        path.mkdir(parents=True, exist_ok=False)
        joblib.dump(artifact, path / "model.joblib")
        tmp = path / "metadata.json.tmp"
        tmp.write_text(json.dumps(meta, indent=2, default=str), encoding="utf-8")
        tmp.replace(path / "metadata.json")
    return meta


def delete(model_id: str) -> None:
    get_meta(model_id)
    with _LOCK:
        shutil.rmtree(_dir(model_id), ignore_errors=True)
