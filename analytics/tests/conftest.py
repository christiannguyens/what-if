from __future__ import annotations

import io
import numpy as np
import pandas as pd
import pytest


@pytest.fixture()
def data_dir(tmp_path, monkeypatch):
    path = tmp_path / "storage"
    monkeypatch.setenv("ANALYTICS_DATA_DIR", str(path))
    from app.datasets import registry

    registry._FRAME_CACHE.clear()
    return path


@pytest.fixture()
def client(data_dir):
    from fastapi.testclient import TestClient

    from app.main import create_app

    with TestClient(create_app()) as c:
        yield c


def csv_bytes(df: pd.DataFrame) -> bytes:
    buf = io.StringIO()
    df.to_csv(buf, index=False)
    return buf.getvalue().encode("utf-8")


@pytest.fixture()
def make_dataset(data_dir):
    """Register a DataFrame as a dataset and return its id."""
    from app.datasets import registry

    def _make(df: pd.DataFrame, provenance: str = "synthetic", name: str = "test data") -> str:
        meta = registry.register(
            csv_bytes(df), filename="test.csv", name=name, provenance=provenance, source="unit test fixture"
        )
        return meta["id"]

    return _make


def linear_frame(n: int = 200, seed: int = 0, noise: float = 0.0) -> pd.DataFrame:
    rng = np.random.default_rng(seed)
    x1 = rng.uniform(-10, 10, n)
    x2 = rng.uniform(-10, 10, n)
    y = 3 * x1 - 2 * x2 + 5 + rng.normal(0, noise, n) if noise else 3 * x1 - 2 * x2 + 5
    return pd.DataFrame({"x1": x1, "x2": x2, "y": y})
