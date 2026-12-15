"""Uncertainty-aware model-vs-baseline comparison (paired bootstrap).

A point comparison of two test metrics on a few dozen rows is mostly noise
(a model trained on pure noise "beats" the mean baseline 20-40% of the time).
Instead we bootstrap the *paired* per-row loss difference

    d_i = loss_baseline_i - loss_model_i        (positive = model better)

whose mean is exactly ``metric(baseline) - metric(model)`` for mean-decomposable
metrics (MAE, log loss, Brier score). The verdict has three states:

* ``better``       – the whole 95% interval of the mean difference is > 0;
* ``worse``        – the whole interval is < 0;
* ``inconclusive`` – the interval contains 0 (or there are too few rows).

Forecast errors are autocorrelated, so forecasts use a moving-block bootstrap.
"""

from __future__ import annotations

import math
from typing import Callable, Optional, Sequence

import numpy as np

LEVEL = 0.95
N_BOOT = 2000
MIN_ROWS = 5
_MAX_CELLS = 4_000_000  # resample-matrix cells per chunk (memory bound)

VERDICTS = ("better", "inconclusive", "worse")


def _resample_indices(rng: np.random.Generator, n: int, size: int, block: int) -> np.ndarray:
    if block <= 1:
        return rng.integers(0, n, size=(size, n))
    block = min(block, n)
    k = math.ceil(n / block)
    starts = rng.integers(0, n - block + 1, size=(size, k))
    idx = (starts[:, :, None] + np.arange(block)[None, None, :]).reshape(size, -1)
    return idx[:, :n]


def bootstrap_stat(
    n: int,
    stat: Callable[[np.ndarray], np.ndarray],
    seed: int,
    n_boot: int = N_BOOT,
    block: int = 1,
) -> np.ndarray:
    """Evaluate ``stat(index_matrix) -> (rows,)`` over ``n_boot`` resamples, in chunks."""
    rng = np.random.default_rng(seed)
    chunk = max(1, min(n_boot, _MAX_CELLS // max(n, 1)))
    out = []
    done = 0
    while done < n_boot:
        size = min(chunk, n_boot - done)
        out.append(np.asarray(stat(_resample_indices(rng, n, size, block)), dtype=float))
        done += size
    return np.concatenate(out)


def _interval(values: np.ndarray, level: float = LEVEL) -> tuple[Optional[float], Optional[float]]:
    values = values[np.isfinite(values)]
    if len(values) == 0:
        return None, None
    a = (1 - level) / 2
    lo, hi = np.quantile(values, [a, 1 - a])
    return float(lo), float(hi)


def block_length(n: int) -> int:
    """Rule-of-thumb block length for autocorrelated series (~n^(1/3))."""
    return max(1, int(round(n ** (1 / 3))))


def paired_comparison(
    loss_model: Sequence[float],
    loss_baseline: Sequence[float],
    *,
    metric: str,
    model_value: Optional[float],
    baseline_value: Optional[float],
    baseline: str,
    seed: int,
    block: int = 1,
    n_boot: int = N_BOOT,
) -> dict:
    """Three-state verdict from a paired bootstrap CI of the mean loss difference."""
    lm = np.asarray(loss_model, dtype=float)
    lb = np.asarray(loss_baseline, dtype=float)
    ok = np.isfinite(lm) & np.isfinite(lb)
    d = lb[ok] - lm[ok]
    n = int(len(d))
    method = "paired bootstrap" if block <= 1 else f"paired moving-block bootstrap (block {block})"
    out = {
        "metric": metric,
        "model_value": _clean(model_value),
        "baseline_value": _clean(baseline_value),
        "baseline": baseline,
        "difference": _clean(float(np.mean(d))) if n else None,
        "ci_low": None,
        "ci_high": None,
        "level": LEVEL,
        "n": n,
        "n_boot": n_boot,
        "method": method,
        "verdict": "inconclusive",
        "note": None,
    }
    if n < MIN_ROWS:
        out["note"] = f"Only {n} test row(s); too few to tell the model from the baseline."
        return out
    if np.all(d == d[0]):
        lo = hi = float(d[0])
    else:
        means = bootstrap_stat(n, lambda idx: d[idx].mean(axis=1), seed, n_boot, block)
        lo, hi = _interval(means)
    out["ci_low"], out["ci_high"] = _clean(lo), _clean(hi)
    if lo is not None and hi is not None:
        if lo > 0:
            out["verdict"] = "better"
        elif hi < 0:
            out["verdict"] = "worse"
    return out


def _clean(v) -> Optional[float]:
    if v is None:
        return None
    try:
        f = float(v)
    except (TypeError, ValueError):
        return None
    return f if math.isfinite(f) else None


# --------------------------------------------------------------------------- per-row losses


def absolute_errors(y_true: Sequence[float], y_pred: Sequence[float]) -> np.ndarray:
    return np.abs(np.asarray(y_true, dtype=float) - np.asarray(y_pred, dtype=float))


def _prob_of_true(y_true: Sequence[str], proba: np.ndarray, classes: Sequence[str]) -> np.ndarray:
    pos = {str(c): i for i, c in enumerate(classes)}
    p = np.clip(np.asarray(proba, dtype=float), 1e-15, 1.0)
    p = p / p.sum(axis=1, keepdims=True)
    out = np.full(len(y_true), 1e-15)
    for i, y in enumerate(y_true):
        j = pos.get(str(y))
        if j is not None:
            out[i] = p[i, j]
    return out


def log_losses(y_true: Sequence[str], proba: np.ndarray, classes: Sequence[str]) -> np.ndarray:
    return -np.log(_prob_of_true(y_true, proba, classes))


def brier_losses(y_true: Sequence[str], proba: np.ndarray, classes: Sequence[str]) -> np.ndarray:
    """Multi-class Brier score per row (sum over classes of squared error);
    a label the model never saw counts as an extra class with probability 0."""
    p = np.asarray(proba, dtype=float)
    pos = {str(c): i for i, c in enumerate(classes)}
    out = np.sum(p**2, axis=1)
    for i, y in enumerate(y_true):
        j = pos.get(str(y))
        out[i] += 1.0 if j is None else (1.0 - 2.0 * p[i, j])
    return out


# --------------------------------------------------------------------------- metric CIs


def regression_metric_ci(y_true, y_pred, seed: int, block: int = 1, n_boot: int = N_BOOT) -> dict:
    y = np.asarray(y_true, dtype=float)
    p = np.asarray(y_pred, dtype=float)
    n = len(y)
    if n < MIN_ROWS:
        return {}
    err = y - p

    def stat(idx):
        e = err[idx]
        yb = y[idx]
        mae = np.abs(e).mean(axis=1)
        rmse = np.sqrt((e**2).mean(axis=1))
        sst = ((yb - yb.mean(axis=1, keepdims=True)) ** 2).sum(axis=1)
        with np.errstate(divide="ignore", invalid="ignore"):
            r2 = np.where(sst > 0, 1 - (e**2).sum(axis=1) / sst, np.nan)
        return np.stack([mae, rmse, r2], axis=1)

    res = _bootstrap_matrix(n, stat, seed, n_boot, block, 3)
    out = {"mae": _interval(res[:, 0]), "rmse": _interval(res[:, 1])}
    if np.var(y) > 0:
        out["r2"] = _interval(res[:, 2])
    return {k: [_clean(v[0]), _clean(v[1])] for k, v in out.items() if v[0] is not None}


def forecast_metric_ci(y_true, y_pred, seed: int) -> dict:
    n = len(np.asarray(y_true))
    out = regression_metric_ci(y_true, y_pred, seed, block=block_length(n))
    out.pop("r2", None)
    return out


def classification_metric_ci(y_true, y_pred, proba, classes, seed: int, n_boot: int = N_BOOT) -> dict:
    y = np.asarray(y_true, dtype=object).astype(str)
    yp = np.asarray(y_pred, dtype=object).astype(str)
    n = len(y)
    if n < MIN_ROWS:
        return {}
    correct = (y == yp).astype(float)
    cols = [correct]
    have_ll = proba is not None and classes is not None and set(y.tolist()) <= {str(c) for c in classes}
    if have_ll:
        cols.append(log_losses(y, proba, classes))
    mat = np.stack(cols, axis=1)
    res = _bootstrap_matrix(n, lambda idx: mat[idx].mean(axis=1), seed, n_boot, 1, mat.shape[1])
    out = {"accuracy": _interval(res[:, 0])}
    if have_ll:
        out["log_loss"] = _interval(res[:, 1])
    return {k: [_clean(v[0]), _clean(v[1])] for k, v in out.items() if v[0] is not None}


def _bootstrap_matrix(n, stat, seed, n_boot, block, width) -> np.ndarray:
    rng = np.random.default_rng(seed)
    chunk = max(1, min(n_boot, _MAX_CELLS // max(n, 1)))
    parts = []
    done = 0
    while done < n_boot:
        size = min(chunk, n_boot - done)
        parts.append(np.asarray(stat(_resample_indices(rng, n, size, block)), dtype=float).reshape(size, width))
        done += size
    return np.concatenate(parts, axis=0)
