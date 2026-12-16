from __future__ import annotations

import numpy as np
import pandas as pd

from app.modeling import evaluation, trainer
from app.schemas import TrainRequest

from .conftest import linear_frame


def _train(**kw):
    return trainer.train(TrainRequest(**kw))


def test_regression_known_linear_case_and_reproducibility(make_dataset):
    ds = make_dataset(linear_frame(200))
    req = dict(dataset_id=ds, task="regression", target="y", features=["x1", "x2"], algorithm="linear", seed=3)
    a = _train(**req)
    assert a["metrics"]["test"]["mae"] < 1e-6
    assert a["beats_baseline"] is True
    b = _train(**req)
    assert a["metrics"] == b["metrics"] and a["baseline_metrics"] == b["baseline_metrics"]
    assert a["split"] == b["split"]


def test_random_forest_reproducible(make_dataset):
    ds = make_dataset(linear_frame(150, noise=2.0))
    req = dict(dataset_id=ds, task="regression", target="y", features=["x1", "x2"], algorithm="random_forest")
    assert _train(**req)["metrics"] == _train(**req)["metrics"]


def test_regression_baseline_is_train_mean():
    m = evaluation.regression_baseline([1.0, 2.0, 3.0], [2.0, 4.0])
    assert m["mae"] == 1.0  # predicts 2.0 -> errors 0 and 2


def test_conformal_coverage_on_noisy_data(make_dataset):
    ds = make_dataset(linear_frame(1000, seed=11, noise=3.0))
    rec = _train(dataset_id=ds, task="regression", target="y", features=["x1", "x2"], algorithm="linear")
    cov80 = rec["metrics"]["test"]["coverage_80"]
    cov95 = rec["metrics"]["test"]["coverage_95"]
    assert 0.65 <= cov80 <= 0.95
    assert 0.85 <= cov95 <= 1.0
    # Same check through the public predict path.
    df = linear_frame(400, seed=99, noise=3.0)
    out = trainer.predict(rec["id"], df[["x1", "x2"]].to_dict("records"))
    lo = np.array([p["lower_80"] for p in out["predictions"]])
    hi = np.array([p["upper_80"] for p in out["predictions"]])
    emp = np.mean((df["y"].to_numpy() >= lo) & (df["y"].to_numpy() <= hi))
    assert 0.65 <= emp <= 0.95


def test_classification_separable_and_majority_baseline(make_dataset):
    rng = np.random.default_rng(5)
    n = 300
    x1 = rng.uniform(-5, 5, n)
    x2 = rng.uniform(-5, 5, n)
    label = np.where(x1 + 0.5 * x2 > 1.0, "yes", "no")
    ds = make_dataset(pd.DataFrame({"x1": x1, "x2": x2, "label": label}))
    rec = _train(dataset_id=ds, task="classification", target="label", features=["x1", "x2"], algorithm="logistic")
    assert rec["metrics"]["test"]["accuracy"] >= 0.95
    assert rec["beats_baseline"] is True
    # Majority baseline computed by hand from the same split.
    from app.modeling.splits import split_indices

    sp = split_indices(n, 0.15, 0.15, "random", seed=42, stratify=label)
    values, counts = np.unique(label[sp.train], return_counts=True)
    majority = values[np.argmax(counts)]
    expected = float(np.mean(label[sp.test] == majority))
    assert rec["baseline_metrics"]["test"]["accuracy"] == expected
    assert rec["split"]["test"] == len(sp.test)


def test_classification_baseline_function():
    m = evaluation.classification_baseline(["a", "a", "b"], ["a", "b", "b", "a"])
    assert m["accuracy"] == 0.5
    assert m["log_loss"] is not None


def _series_frame(values, start="2015-01-01"):
    months = pd.date_range(start, periods=len(values), freq="MS")
    return pd.DataFrame({"month": months.strftime("%Y-%m-%d"), "value": values})


def test_forecast_naive_constant_series_zero_error(make_dataset):
    ds = make_dataset(_series_frame(np.full(48, 250.0)))
    rec = _train(dataset_id=ds, task="forecast", target="value", time_column="month", algorithm="naive", horizon=6)
    assert rec["metrics"]["validation"]["mae"] == 0.0
    assert rec["metrics"]["test"]["mae"] == 0.0
    assert rec["metrics"]["test"]["mape"] == 0.0
    assert len(rec["forecast"]["points"]) == 6
    assert rec["forecast"]["points"][0]["time"] == "2019-01-01"
    assert rec["forecast"]["points"][0]["mean"] == 250.0


def test_forecast_trend_models_beat_naive(make_dataset):
    rng = np.random.default_rng(1)
    t = np.arange(60)
    ds = make_dataset(_series_frame(100 + 5 * t + rng.normal(0, 1.0, 60)))
    for alg in ("arima", "ets"):
        rec = _train(dataset_id=ds, task="forecast", target="value", time_column="month", algorithm=alg)
        assert rec["metrics"]["test"]["mae"] < rec["baseline_metrics"]["test"]["mae"], alg
        assert rec["beats_baseline"] is True
        pts = rec["forecast"]["points"]
        assert len(pts) == 12
        assert all(p["lower_95"] <= p["lower_80"] <= p["mean"] <= p["upper_80"] <= p["upper_95"] for p in pts)


def test_leakage_warning_for_target_copy(make_dataset):
    df = linear_frame(120, noise=1.0)
    df["y_copy"] = df["y"]
    ds = make_dataset(df)
    rec = _train(dataset_id=ds, task="regression", target="y", features=["x1", "x2", "y_copy"], algorithm="ridge")
    assert any("leakage" in w and "y_copy" in w for w in rec["warnings"])


def test_leakage_warning_for_near_copy(make_dataset):
    df = linear_frame(120, noise=1.0)
    df["almost"] = df["y"] * 2 + np.random.default_rng(0).normal(0, 0.01, len(df))
    ds = make_dataset(df)
    rec = _train(dataset_id=ds, task="regression", target="y", features=["x1", "almost"], algorithm="linear")
    assert any("leakage" in w and "almost" in w and "correlation" in w for w in rec["warnings"])


def test_synthetic_provenance_disclaimer(make_dataset):
    ds = make_dataset(linear_frame(100, noise=1.0), provenance="synthetic")
    rec = _train(dataset_id=ds, task="regression", target="y", features=["x1", "x2"], algorithm="linear")
    assert trainer.SYNTHETIC_DISCLAIMER in rec["limitations"]
    assert rec["data_provenance"] == "synthetic"
    real = make_dataset(linear_frame(100, seed=4, noise=1.0), provenance="real", name="real")
    rec2 = _train(dataset_id=real, task="regression", target="y", features=["x1", "x2"], algorithm="linear")
    assert trainer.SYNTHETIC_DISCLAIMER not in rec2["limitations"]
    assert rec2["limitations"]  # always populated


def test_missing_target_rows_dropped(make_dataset):
    df = linear_frame(80, noise=1.0)
    df.loc[[3, 7, 11], "y"] = np.nan
    ds = make_dataset(df)
    rec = _train(dataset_id=ds, task="regression", target="y", features=["x1", "x2"], algorithm="linear")
    assert any("Dropped 3 row(s)" in w for w in rec["warnings"])
    assert sum(rec["split"][k] for k in ("train", "validation", "test")) == 77


def test_time_column_forces_chronological_split(make_dataset):
    df = linear_frame(100, noise=1.0)
    df["date"] = pd.date_range("2020-01-01", periods=100, freq="D").strftime("%Y-%m-%d")
    df = df.sample(frac=1.0, random_state=0)  # shuffled file order
    ds = make_dataset(df)
    rec = _train(
        dataset_id=ds, task="regression", target="y", features=["x1", "x2"], time_column="date",
        algorithm="linear", split={"strategy": "random"},
    )
    assert rec["split"]["strategy"] == "time"
    assert any("chronological" in w for w in rec["warnings"])


def test_leakage_warning_for_rank_transform(make_dataset):
    """A rank transform has modest linear correlation with a skewed target but determines it (audit A15)."""
    rng = np.random.default_rng(3)
    x = rng.normal(size=150)
    y = np.exp(2 * x) + rng.normal(0, 0.01, 150)
    import pandas as pd

    df = pd.DataFrame({"noise": rng.normal(size=150), "y_rank": pd.Series(y).rank().to_numpy(), "y": y})
    ds = make_dataset(df)
    rec = _train(dataset_id=ds, task="regression", target="y", features=["noise", "y_rank"], algorithm="ridge")
    assert any("leakage" in w and "y_rank" in w for w in rec["warnings"])


def test_leakage_warning_for_reencoded_multiclass(make_dataset):
    rng = np.random.default_rng(4)
    import pandas as pd

    label = rng.choice(["red", "green", "blue"], 150)
    code = pd.Series(label).map({"red": 7, "green": 3, "blue": 11}).to_numpy()
    df = pd.DataFrame({"x": rng.normal(size=150), "code": code, "label": label})
    ds = make_dataset(df)
    rec = _train(dataset_id=ds, task="classification", target="label", features=["x", "code"], algorithm="logistic")
    assert any("leakage" in w and "code" in w for w in rec["warnings"])


def test_version_numbers_are_not_reused_after_delete(make_dataset):
    from app.modeling import registry

    ds = make_dataset(linear_frame(80, noise=1.0))
    kw = dict(dataset_id=ds, task="regression", target="y", features=["x1", "x2"], algorithm="linear", name="fam")
    v1 = _train(**kw)
    v2 = _train(**kw)
    registry.delete(v2["id"])
    v3 = _train(**kw)
    assert (v1["version"], v3["version"]) == (1, 3)


def test_rolling_origin_widening_uses_many_full_horizon_origins():
    # A steady climb with a naive forecast: the lag grows with lead time and the
    # naive intervals are far too narrow, so the intervals must widen.
    y = 2.0 * np.arange(60) + np.random.default_rng(0).normal(0, 0.5, 60)
    widen, used, errors = trainer._rolling_origin_widening(y, {"method": "naive"}, horizon=6, first_origin=20)
    assert used == trainer.ROLLING_ORIGINS
    assert errors == used * 6
    assert widen["80"] > 1.0 and widen["95"] > 1.0
    # Too little history for even one full-horizon origin: no widening, no origins.
    assert trainer._rolling_origin_widening(y[:10], {"method": "naive"}, horizon=6, first_origin=8) == (
        {"80": 1.0, "95": 1.0}, 0, 0
    )


def test_forecast_records_how_intervals_were_calibrated(make_dataset):
    rng = np.random.default_rng(4)
    ds = make_dataset(_series_frame(100 + np.cumsum(1 + rng.normal(0, 2, 72))))
    rec = _train(dataset_id=ds, task="forecast", target="value", time_column="month", algorithm="ets")
    cal = rec["interval_calibration"]
    assert cal["method"] == "rolling origin" and cal["origins"] >= 2
    assert cal["errors"] == cal["origins"] * cal["horizon"]
    assert all(v >= 1.0 for v in rec["interval_widening"].values())
