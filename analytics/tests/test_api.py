from __future__ import annotations

import numpy as np
import pandas as pd

from app.modeling.trainer import SYNTHETIC_DISCLAIMER

from .conftest import csv_bytes, linear_frame


def _upload(client, df, name="houses", provenance="real", source="unit test", filename="data.csv"):
    return client.post(
        "/datasets",
        files={"file": (filename, csv_bytes(df), "text/csv")},
        data={"name": name, "provenance": provenance, "source": source},
    )


def _assert_error_shape(resp, status, code=None):
    assert resp.status_code == status, resp.text
    body = resp.json()
    assert set(body) == {"error"}
    assert set(body["error"]) == {"code", "message", "details"}
    assert isinstance(body["error"]["message"], str)
    if code:
        assert body["error"]["code"] == code


def test_health_and_samples_registered(client):
    r = client.get("/health")
    assert r.status_code == 200
    body = r.json()
    assert body["status"] == "ok" and body["version"] == "0.1.0"
    assert body["datasets"] == 3 and body["models"] == 0
    assert set(body["libraries"]) == {"sklearn", "statsmodels", "pandas"}
    datasets = client.get("/datasets").json()["datasets"]
    assert len(datasets) == 3
    assert all(d["is_sample"] and d["provenance"] == "synthetic" for d in datasets)
    assert all(d["filename"].startswith("synthetic_") for d in datasets)


def test_sample_registration_is_idempotent(data_dir):
    from fastapi.testclient import TestClient

    from app.main import create_app

    with TestClient(create_app()):
        pass
    with TestClient(create_app()) as c:
        assert c.get("/health").json()["datasets"] == 3


def test_sample_delete_is_forbidden(client):
    ds = client.get("/datasets").json()["datasets"][0]
    _assert_error_shape(client.delete(f"/datasets/{ds['id']}"), 403, "sample_protected")


def test_full_workflow_upload_train_predict_evaluate_version(client):
    r = _upload(client, linear_frame(200, noise=0.5), name="linear data")
    assert r.status_code == 201, r.text
    ds = r.json()
    assert ds["provenance"] == "real" and ds["rows"] == 200 and not ds["is_sample"]
    assert len(ds["sha256"]) == 64
    assert {c["name"] for c in ds["columns"]} == {"x1", "x2", "y"}

    detail = client.get(f"/datasets/{ds['id']}").json()
    assert len(detail["preview"]) == 20 and set(detail["preview"][0]) == {"x1", "x2", "y"}

    body = {"dataset_id": ds["id"], "task": "regression", "target": "y", "features": ["x1", "x2"],
            "algorithm": "ridge", "name": "my model"}
    m1 = client.post("/models/train", json=body)
    assert m1.status_code == 201, m1.text
    m1 = m1.json()
    assert m1["version"] == 1 and m1["name"] == "my model"
    assert m1["data_provenance"] == "real" and m1["dataset_name"] == "linear data"
    assert set(m1["metrics"]) == {"validation", "test"}
    assert {"mae", "rmse", "r2"} <= set(m1["metrics"]["test"])
    assert m1["limitations"] and SYNTHETIC_DISCLAIMER not in m1["limitations"]
    assert m1["forecast"] is None

    m2 = client.post("/models/train", json=body).json()
    assert m2["version"] == 2 and m2["id"] != m1["id"]
    listed = client.get("/models").json()["models"]
    assert [m["id"] for m in listed][:2] == [m2["id"], m1["id"]]  # newest first

    pred = client.post(f"/models/{m1['id']}/predict", json={"rows": [{"x1": 1, "x2": 2}, {"x1": "3", "x2": None}]})
    assert pred.status_code == 200, pred.text
    pred = pred.json()
    assert pred["model_id"] == m1["id"] and pred["version"] == 1
    p0 = pred["predictions"][0]
    assert abs(p0["value"] - (3 - 4 + 5)) < 1.0
    assert p0["lower_95"] <= p0["lower_80"] <= p0["value"] <= p0["upper_80"] <= p0["upper_95"]
    assert p0["probabilities"] is None
    assert any("imputed" in w for w in pred["warnings"])

    # Evaluate on a separate, newly observed dataset.
    ev_ds = _upload(client, linear_frame(60, seed=9, noise=0.5), name="new observations").json()
    ev = client.post(f"/models/{m1['id']}/evaluate", json={"dataset_id": ev_ds["id"]})
    assert ev.status_code == 200, ev.text
    ev = ev.json()
    assert ev["rows_evaluated"] == 60 and ev["dataset_provenance"] == "real"
    assert ev["metrics"]["mae"] < ev["baseline_metrics"]["mae"]
    assert not any("IN-SAMPLE" in w for w in ev["warnings"])

    # Evaluating on the training file excludes the rows the model was trained on.
    ins = client.post(f"/models/{m1['id']}/evaluate", json={"dataset_id": ds["id"]}).json()
    assert ins["rows_excluded_in_training"] > 0
    assert ins["rows_evaluated"] == m1["split"]["test"]
    assert any("Training rows are excluded" in w for w in ins["warnings"])

    assert client.delete(f"/models/{m2['id']}").json() == {"id": m2["id"], "deleted": True}
    _assert_error_shape(client.get(f"/models/{m2['id']}"), 404, "not_found")
    assert client.delete(f"/datasets/{ev_ds['id']}").status_code == 200


def test_classification_api_probabilities(client):
    rng = np.random.default_rng(2)
    df = pd.DataFrame({"a": rng.normal(size=120), "b": rng.choice(["x", "y", "z"], 120)})
    df["label"] = np.where(df["a"] > 0, 1, 0)
    ds = _upload(client, df, name="clf", provenance="synthetic").json()
    m = client.post("/models/train", json={"dataset_id": ds["id"], "task": "classification", "target": "label",
                                           "features": ["a", "b"], "algorithm": "random_forest"}).json()
    assert SYNTHETIC_DISCLAIMER in m["limitations"]
    assert m["name"] == "clf · label · random_forest"
    out = client.post(f"/models/{m['id']}/predict", json={"rows": [{"a": 2.0, "b": "x"}]}).json()
    p = out["predictions"][0]
    assert p["value"] == "1" and set(p["probabilities"]) == {"0", "1"}
    assert abs(sum(p["probabilities"].values()) - 1) < 1e-6
    assert p["lower_80"] is None


def test_forecast_api(client):
    savings = next(d for d in client.get("/datasets").json()["datasets"] if "savings" in d["filename"])
    m = client.post("/models/train", json={"dataset_id": savings["id"], "task": "forecast", "target": "savings_balance",
                                           "time_column": "month", "algorithm": "ets", "seasonal_period": 12,
                                           "horizon": 6})
    assert m.status_code == 201, m.text
    m = m.json()
    assert m["split"]["strategy"] == "time" and m["forecast"]["horizon"] == 6
    assert SYNTHETIC_DISCLAIMER in m["limitations"]
    assert m["forecast"]["points"][0]["time"] == "2026-01-01"
    f = client.post(f"/models/{m['id']}/forecast", json={"horizon": 3}).json()
    assert f["model_id"] == m["id"] and len(f["points"]) == 3
    _assert_error_shape(client.post(f"/models/{m['id']}/predict", json={"rows": [{"x": 1}]}), 400, "use_forecast")
    _assert_error_shape(client.post(f"/models/{m['id']}/forecast", json={"horizon": 0}), 422, "validation_error")

    # Evaluate against later observations (a separate file of "future" months).
    future = pd.DataFrame({"month": ["2026-01-01", "2026-02-01", "2026-03-01"], "savings_balance": [11000, 11300, 11500]})
    ev_ds = _upload(client, future, name="observed", provenance="real").json()
    ev = client.post(f"/models/{m['id']}/evaluate", json={"dataset_id": ev_ds["id"]})
    assert ev.status_code == 200, ev.text
    ev = ev.json()
    assert ev["rows_evaluated"] == 3 and {"mae", "rmse", "mape"} <= set(ev["metrics"])


def test_upload_validation_errors(client):
    df = linear_frame(10)
    # provenance missing -> 422 with structured body
    r = client.post("/datasets", files={"file": ("d.csv", csv_bytes(df), "text/csv")},
                    data={"name": "x", "source": "s"})
    _assert_error_shape(r, 422, "validation_error")
    assert any("provenance" in d["loc"] for d in r.json()["error"]["details"])
    _assert_error_shape(_upload(client, df, provenance="maybe"), 422, "validation_error")
    _assert_error_shape(_upload(client, df, source=""), 422, "validation_error")
    _assert_error_shape(_upload(client, df, filename="d.xlsx"), 415, "unsupported_file_type")
    r = client.post("/datasets", files={"file": ("d.csv", b"\x00\x01\x02binary", "text/csv")},
                    data={"name": "x", "provenance": "real", "source": "s"})
    _assert_error_shape(r, 400, "not_csv")


def test_sample_cannot_be_reuploaded_as_real(client):
    from app import config

    raw = (config.SAMPLE_DATA_DIR / "synthetic_monthly_savings.csv").read_bytes()
    r = client.post("/datasets", files={"file": ("x.csv", raw, "text/csv")},
                    data={"name": "x", "provenance": "real", "source": "s"})
    _assert_error_shape(r, 400, "provenance_conflict")


def test_train_and_predict_validation_errors(client):
    ds = _upload(client, linear_frame(100, noise=1.0)).json()
    base = {"dataset_id": ds["id"], "task": "regression", "target": "y", "features": ["x1"], "algorithm": "linear"}
    _assert_error_shape(client.post("/models/train", json={**base, "algorithm": "arima"}), 422, "validation_error")
    _assert_error_shape(client.post("/models/train", json={**base, "features": ["x1", "y"]}), 422, "validation_error")
    _assert_error_shape(client.post("/models/train", json={**base, "task": "forecast", "algorithm": "naive"}), 422)
    _assert_error_shape(client.post("/models/train", json={**base, "split": {"validation": 0.9}}), 422)
    _assert_error_shape(client.post("/models/train", json={**base, "features": ["nope"]}), 400, "unknown_column")
    _assert_error_shape(client.post("/models/train", json={**base, "dataset_id": "missing"}), 404, "not_found")
    _assert_error_shape(client.post("/models/train", content=b"not json",
                                    headers={"content-type": "application/json"}), 422, "validation_error")

    small = _upload(client, linear_frame(20)).json()
    _assert_error_shape(client.post("/models/train", json={**base, "dataset_id": small["id"]}), 400,
                        "insufficient_rows")

    m = client.post("/models/train", json=base).json()
    _assert_error_shape(client.post(f"/models/{m['id']}/predict", json={"rows": [{"x2": 1}]}), 422, "invalid_rows")
    _assert_error_shape(client.post(f"/models/{m['id']}/predict", json={"rows": [{"x1": "abc"}]}), 422,
                        "invalid_rows")
    _assert_error_shape(client.post(f"/models/{m['id']}/predict", json={"rows": []}), 422, "validation_error")
    _assert_error_shape(client.post(f"/models/{m['id']}/forecast", json={"horizon": 3}), 400, "not_forecast_model")


def test_404s(client):
    _assert_error_shape(client.get("/datasets/doesnotexist"), 404, "not_found")
    _assert_error_shape(client.delete("/datasets/doesnotexist"), 404, "not_found")
    _assert_error_shape(client.get("/models/doesnotexist"), 404, "not_found")
    _assert_error_shape(client.post("/models/doesnotexist/predict", json={"rows": [{"a": 1}]}), 404, "not_found")
    _assert_error_shape(client.post("/models/doesnotexist/evaluate", json={"dataset_id": "x"}), 404, "not_found")
    _assert_error_shape(client.get("/no/such/route"), 404, "not_found")


def test_cors_headers(client):
    r = client.options("/health", headers={"Origin": "http://localhost:5173", "Access-Control-Request-Method": "GET"})
    assert r.headers.get("access-control-allow-origin") == "http://localhost:5173"


def _app_client(monkeypatch, data_dir, **env):
    from fastapi.testclient import TestClient

    from app.main import create_app

    for key, value in env.items():
        monkeypatch.setenv(key, value)
    return TestClient(create_app())


def test_cors_production_settings(monkeypatch, data_dir):
    with _app_client(
        monkeypatch,
        data_dir,
        ANALYTICS_CORS_ORIGINS="https://what-if.example.app/",
        ANALYTICS_CORS_ORIGIN_REGEX=r"https://what-if(-[a-z0-9-]+)?\.vercel\.app",
        ANALYTICS_CORS_INCLUDE_LOCALHOST="false",
    ) as c:
        def allowed(origin: str) -> str | None:
            r = c.options("/health", headers={"Origin": origin, "Access-Control-Request-Method": "GET"})
            return r.headers.get("access-control-allow-origin")

        assert allowed("https://what-if.example.app") == "https://what-if.example.app"
        assert allowed("https://what-if-git-main-someone.vercel.app") == "https://what-if-git-main-someone.vercel.app"
        assert allowed("https://evil.vercel.app") is None
        assert allowed("https://what-if.vercel.app.evil.example") is None
        assert allowed("http://localhost:5173") is None


def test_enforce_origin_blocks_cross_site_writes(monkeypatch, data_dir):
    with _app_client(
        monkeypatch,
        data_dir,
        ANALYTICS_CORS_ORIGINS="https://what-if.example.app",
        ANALYTICS_ENFORCE_ORIGIN="true",
    ) as c:
        files = {"file": ("x.csv", b"a,b\n1,2\n3,4\n", "text/csv")}
        data = {"name": "fromEvil", "provenance": "real"}
        r = c.post("/datasets", files=files, data=data, headers={"Origin": "http://evil.example"})
        assert r.status_code == 403
        assert r.json()["error"]["code"] == "forbidden"
        # No Origin header at all (e.g. curl) is also refused for writes.
        assert c.post("/datasets", files=files, data=data).status_code == 403
        assert c.delete("/datasets/anything").status_code == 403
        # Reads stay open, and an allowed origin can write.
        assert c.get("/datasets").status_code == 200
        ok = c.post("/datasets", files=files, data={"name": "ok", "provenance": "real"}, headers={"Origin": "https://what-if.example.app"})
        assert ok.status_code != 403
        assert ok.headers.get("access-control-allow-origin") == "https://what-if.example.app"


def test_health_reports_storage_mode(monkeypatch, data_dir):
    with _app_client(monkeypatch, data_dir) as c:
        assert c.get("/health").json()["storage"] == "persistent"
    with _app_client(monkeypatch, data_dir, ANALYTICS_EPHEMERAL_STORAGE="true") as c:
        assert c.get("/health").json()["storage"] == "ephemeral"


def test_reencoded_training_file_is_not_evaluated_as_new_data(client):
    """A CRLF copy of the training data differs byte-for-byte but not row-for-row (audit A6)."""
    df = linear_frame(80, seed=4, noise=0.5)
    ds = _upload(client, df, name="train").json()
    m = client.post("/models/train", json={"dataset_id": ds["id"], "task": "regression", "target": "y",
                                           "features": ["x1", "x2"], "algorithm": "linear"}).json()
    crlf = df.to_csv(index=False, lineterminator="\r\n").encode() + b"\r\n"
    copy = client.post("/datasets", files={"file": ("copy.csv", crlf, "text/csv")},
                       data={"name": "copy", "provenance": "real", "source": "unit test"}).json()
    ev = client.post(f"/models/{m['id']}/evaluate", json={"dataset_id": copy["id"]}).json()
    assert ev["rows_excluded_in_training"] == m["split"]["train"] + m["split"]["validation"]
    assert ev["rows_evaluated"] == m["split"]["test"]


def test_synthetic_rows_cannot_be_reuploaded_as_real(client):
    """Renaming a column and dropping a row must not launder synthetic data (audit A5)."""
    df = linear_frame(60, seed=5)
    assert _upload(client, df, name="gen", provenance="synthetic").status_code == 201
    changed = df.iloc[1:].rename(columns={"x1": "feature_one"})
    _assert_error_shape(_upload(client, changed, name="laundered"), 400, "provenance_conflict")


def test_duplicates_stay_in_one_split_and_noise_is_not_called_better(client):
    """Pure noise repeated 3 times: no leakage across splits, and no 'beats baseline' (audit A2, A3)."""
    rng = np.random.default_rng(0)
    base = pd.DataFrame({"a": rng.normal(size=60), "b": rng.normal(size=60), "y": rng.normal(size=60)})
    df = pd.concat([base] * 3, ignore_index=True)
    ds = _upload(client, df, name="noise x3").json()
    m = client.post("/models/train", json={"dataset_id": ds["id"], "task": "regression", "target": "y",
                                           "features": ["a", "b"], "algorithm": "random_forest"}).json()
    assert m["duplicate_rows"] == 120
    assert any("Copies were kept in the same split" in w for w in m["warnings"])
    assert m["comparison"]["verdict"] in ("inconclusive", "worse")
    assert m["beats_baseline"] is False
    assert m["split_id"]


def test_oversized_upload_is_refused_from_its_declared_length(client):
    from app import config

    resp = client.post(
        "/datasets",
        content=b"x" * 10,
        headers={"content-length": str(config.MAX_UPLOAD_BYTES * 2), "content-type": "multipart/form-data; boundary=x"},
    )
    _assert_error_shape(resp, 413, "file_too_large")


def test_training_is_one_job_at_a_time(client, monkeypatch):
    from app.routers import models as models_router

    assert models_router._TRAINING_SLOTS.acquire(blocking=False)
    try:
        ds = _upload(client, linear_frame(60, seed=1, noise=1.0)).json()
        resp = client.post("/models/train", json={"dataset_id": ds["id"], "task": "regression", "target": "y",
                                                  "features": ["x1", "x2"], "algorithm": "linear"})
        _assert_error_shape(resp, 429, "busy")
    finally:
        models_router._TRAINING_SLOTS.release()
