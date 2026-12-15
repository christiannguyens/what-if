"""Metric computation and baselines. All metric dicts are JSON-safe (NaN/inf -> None)."""

from __future__ import annotations

import math
from typing import Optional, Sequence

import numpy as np
from sklearn.metrics import accuracy_score, f1_score, log_loss, mean_absolute_error, r2_score


def clean(value) -> Optional[float]:
    if value is None:
        return None
    try:
        f = float(value)
    except (TypeError, ValueError):
        return None
    return f if math.isfinite(f) else None


def clean_dict(d: dict) -> dict:
    """NaN/inf -> None; the row count ``n`` stays an int."""
    return {k: (int(v) if k == "n" and v is not None else clean(v)) for k, v in d.items()}


# --------------------------------------------------------------------------- regression


def regression_metrics(y_true: Sequence[float], y_pred: Sequence[float]) -> dict:
    y_true = np.asarray(y_true, dtype=float)
    y_pred = np.asarray(y_pred, dtype=float)
    n = len(y_true)
    if n == 0:
        return {"n": 0, "mae": None, "rmse": None, "r2": None}
    mae = mean_absolute_error(y_true, y_pred)
    rmse = math.sqrt(float(np.mean((y_true - y_pred) ** 2)))
    r2 = r2_score(y_true, y_pred) if n >= 2 and np.var(y_true) > 0 else None
    return clean_dict({"n": n, "mae": mae, "rmse": rmse, "r2": r2})


def regression_baseline(train_y: Sequence[float], y_true: Sequence[float]) -> dict:
    mean = float(np.mean(np.asarray(train_y, dtype=float)))
    return regression_metrics(y_true, np.full(len(y_true), mean))


# --------------------------------------------------------------------------- classification


def classification_metrics(
    y_true: Sequence[str],
    y_pred: Sequence[str],
    proba: Optional[np.ndarray] = None,
    classes: Optional[Sequence[str]] = None,
) -> dict:
    y_true = np.asarray(y_true, dtype=object)
    y_pred = np.asarray(y_pred, dtype=object)
    n = len(y_true)
    if n == 0:
        return {"n": 0, "accuracy": None, "macro_f1": None, "log_loss": None}
    acc = accuracy_score(y_true, y_pred)
    labels = sorted(set(y_true.tolist()) | set(y_pred.tolist()))
    f1 = f1_score(y_true, y_pred, labels=labels, average="macro", zero_division=0)
    ll = None
    if proba is not None and classes is not None:
        classes = list(classes)
        if set(y_true.tolist()) <= set(classes) and len(classes) >= 2:
            p = np.clip(np.asarray(proba, dtype=float), 1e-15, 1.0)
            p = p / p.sum(axis=1, keepdims=True)
            ll = log_loss(y_true, p, labels=classes)
    return clean_dict({"n": n, "accuracy": acc, "macro_f1": f1, "log_loss": ll})


def class_prior(train_y: Sequence[str]) -> tuple[list[str], np.ndarray, str]:
    """Training class frequencies; majority ties are broken by sorted label order."""
    values, counts = np.unique(np.asarray(train_y, dtype=object).astype(str), return_counts=True)
    classes = values.tolist()
    probs = counts / counts.sum()
    majority = classes[int(np.argmax(counts))]
    return classes, probs, majority


def classification_baseline(train_y: Sequence[str], y_true: Sequence[str]) -> dict:
    """Majority-class baseline; log loss uses the training class frequencies."""
    classes, probs, majority = class_prior(train_y)
    n = len(y_true)
    y_pred = np.full(n, majority, dtype=object)
    proba = np.tile(probs, (n, 1)) if n else None
    return classification_metrics(y_true, y_pred, proba, classes)


# --------------------------------------------------------------------------- forecasting


def forecast_metrics(y_true: Sequence[float], y_pred: Sequence[float]) -> dict:
    y_true = np.asarray(y_true, dtype=float)
    y_pred = np.asarray(y_pred, dtype=float)
    n = len(y_true)
    if n == 0:
        return {"n": 0, "mae": None, "rmse": None, "mape": None}
    err = y_true - y_pred
    mae = float(np.mean(np.abs(err)))
    rmse = math.sqrt(float(np.mean(err**2)))
    nonzero = np.abs(y_true) > 1e-12
    mape = float(np.mean(np.abs(err[nonzero] / y_true[nonzero])) * 100.0) if nonzero.any() else None
    out = {"n": n, "mae": mae, "rmse": rmse, "mape": mape}
    if not nonzero.all():
        # MAPE is undefined where the actual value is 0; say how many rows it skips.
        out["mape_excluded"] = int(n - nonzero.sum())
    return clean_dict(out)
