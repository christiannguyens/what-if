"""Versioned, file-backed model store.

Layout: ``<data_dir>/models/<id>/model.joblib`` + ``metadata.json``.
Models are grouped into families by ``name`` and ``task``; each new training
run in a family gets the next version number (v1, v2, ...). The counter is
stored in ``models/_versions.json``, so a deleted version's number is never
reused. Versions are never overwritten.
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
from ..errors import APIError, not_found

_LOCK = threading.RLock()

RECORD_KEYS = (
    "id", "name", "version", "task", "algorithm", "target", "features", "time_column",
    "dataset_id", "dataset_name", "data_provenance", "created_at", "split", "metrics",
    "baseline_metrics", "beats_baseline", "warnings", "limitations", "forecast",
    "target_unit", "baseline", "comparison", "metric_ci", "split_id", "duplicate_rows",
    "feature_types", "feature_categories", "interval_widening", "interval_calibration",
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
    # Keys added later are absent from older models: leave them out so the
    # response schema's defaults apply.
    return {k: meta[k] for k in RECORD_KEYS if k in meta}


def save(meta: dict[str, Any], artifact: dict[str, Any]) -> dict[str, Any]:
    """Assign id + version, then persist artifact and metadata atomically-ish."""
    with _LOCK:
        family = f"{meta.get('task', '')}:{meta['name']}"
        counter_path = config.models_dir() / "_versions.json"
        try:
            counters = json.loads(counter_path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            counters = {}
        existing = [
            m.get("version", 0) for m in list_models() if m.get("name") == meta["name"] and m.get("task") == meta.get("task")
        ]
        meta = dict(meta)
        meta["id"] = uuid.uuid4().hex[:16]
        meta["version"] = max([int(counters.get(family, 0))] + existing) + 1
        counters[family] = meta["version"]
        tmp_counter = counter_path.with_suffix(".tmp")
        tmp_counter.write_text(json.dumps(counters, indent=2), encoding="utf-8")
        tmp_counter.replace(counter_path)
        now = datetime.now(timezone.utc)
        meta["created_at"] = now.isoformat(timespec="milliseconds").replace("+00:00", "Z")
        meta["created_ns"] = time.time_ns()
        used = sum(f.stat().st_size for f in config.models_dir().rglob("*") if f.is_file())
        if used > config.MAX_STORAGE_BYTES:
            raise APIError(
                507,
                "storage_full",
                f"Model storage is full ({used // (1024 * 1024)} MB). Delete unused models and try again.",
                {"used_bytes": used, "max_bytes": config.MAX_STORAGE_BYTES},
            )
        path = config.models_dir() / meta["id"]
        path.mkdir(parents=True, exist_ok=False)
        joblib.dump(artifact, path / "model.joblib", compress=3)
        size = (path / "model.joblib").stat().st_size
        if size > config.MAX_MODEL_BYTES:
            shutil.rmtree(path, ignore_errors=True)
            raise APIError(
                413,
                "model_too_large",
                f"The trained model is {size // (1024 * 1024)} MB, over the {config.MAX_MODEL_BYTES // (1024 * 1024)} MB "
                "limit. Use fewer rows or a simpler algorithm.",
                {"bytes": size},
            )
        tmp = path / "metadata.json.tmp"
        tmp.write_text(json.dumps(meta, indent=2, default=str), encoding="utf-8")
        tmp.replace(path / "metadata.json")
    return meta


def delete(model_id: str) -> None:
    get_meta(model_id)
    with _LOCK:
        shutil.rmtree(_dir(model_id), ignore_errors=True)
