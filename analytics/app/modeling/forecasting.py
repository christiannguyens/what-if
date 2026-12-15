"""Univariate time-series forecasting: naive, seasonal naive, ETS and ARIMA.

Each method is described by a small JSON-serialisable ``spec`` so it can be
re-fitted deterministically on any prefix of the series (used for validation,
test, the final full-series forecast and the /forecast endpoint).
"""

from __future__ import annotations

import warnings as _warnings
from typing import Any, Optional

import numpy as np
import pandas as pd

from . import uncertainty

PERIOD_BY_FREQ = {"MS": 12, "ME": 12, "M": 12, "QS": 4, "QE": 4, "Q": 4, "W": 52, "D": 7, "h": 24, "H": 24}


class ForecastFitError(Exception):
    pass


# --------------------------------------------------------------------------- time handling


def infer_frequency(times: pd.Series) -> tuple[Optional[str], pd.Timedelta, list[str]]:
    """Return (pandas freq alias or None, median step, warnings)."""
    idx = pd.DatetimeIndex(times)
    warnings: list[str] = []
    diffs = np.diff(idx.asi8)
    step = pd.Timedelta(int(np.median(diffs)), unit="ns") if len(diffs) else pd.Timedelta(days=1)
    freq = None
    if len(idx) >= 3:
        try:
            with _warnings.catch_warnings():
                _warnings.simplefilter("ignore")
                inferred = pd.infer_freq(idx)
            freq = inferred if (inferred is None or isinstance(inferred, str)) else inferred.freqstr
        except (TypeError, ValueError):
            freq = None
    if freq is None:
        days = step / pd.Timedelta(days=1)
        if 27 <= days <= 32:
            freq = "MS" if (idx.day == 1).all() else ("ME" if idx.is_month_end.all() else None)
        if freq is None:
            warnings.append(
                "The time column is not regularly spaced; future timestamps use the median gap "
                f"({step}). Forecasts assume evenly spaced observations."
            )
    return freq, step, warnings


def base_freq(freq: Optional[str]) -> Optional[str]:
    if not freq:
        return None
    alias = freq.split("-")[0]
    return alias.lstrip("0123456789") or None


def default_period(freq: Optional[str]) -> Optional[int]:
    return PERIOD_BY_FREQ.get(base_freq(freq) or "")


def future_times(last: pd.Timestamp, freq: Optional[str], step: pd.Timedelta, h: int) -> list[pd.Timestamp]:
    if freq:
        try:
            return list(pd.date_range(start=last, periods=h + 1, freq=freq)[1:])
        except (ValueError, TypeError):
            pass
    return [last + step * (i + 1) for i in range(h)]


def format_time(ts: pd.Timestamp) -> str:
    ts = pd.Timestamp(ts)
    if ts == ts.normalize():
        return ts.strftime("%Y-%m-%d")
    return ts.isoformat()


# --------------------------------------------------------------------------- candidate specs


def candidate_specs(algorithm: str, period: Optional[int], n_train: int) -> list[dict[str, Any]]:
    if algorithm == "naive":
        return [{"method": "naive"}]
    if algorithm == "seasonal_naive":
        return [{"method": "seasonal_naive", "period": period}]
    seasonal_ok = period is not None and n_train >= 2 * period + 4
    if algorithm == "ets":
        specs = [
            {"method": "ets", "trend": None, "damped": False, "seasonal": None},
            {"method": "ets", "trend": "add", "damped": False, "seasonal": None},
            {"method": "ets", "trend": "add", "damped": True, "seasonal": None},
        ]
        if seasonal_ok:
            specs += [dict(s, seasonal="add", period=period) for s in specs]
        return specs
    if algorithm == "arima":
        specs = [
            {"method": "arima", "order": [0, 1, 0], "seasonal_order": [0, 0, 0, 0], "trend": "t"},
            {"method": "arima", "order": [1, 1, 0], "seasonal_order": [0, 0, 0, 0], "trend": "t"},
            {"method": "arima", "order": [0, 1, 1], "seasonal_order": [0, 0, 0, 0], "trend": "t"},
            {"method": "arima", "order": [1, 1, 1], "seasonal_order": [0, 0, 0, 0], "trend": "t"},
            {"method": "arima", "order": [1, 0, 0], "seasonal_order": [0, 0, 0, 0], "trend": "c"},
        ]
        if seasonal_ok:
            specs += [
                {"method": "arima", "order": [0, 1, 1], "seasonal_order": [0, 1, 1, period], "trend": "n"},
                {"method": "arima", "order": [1, 0, 0], "seasonal_order": [0, 1, 1, period], "trend": "t"},
            ]
        return specs
    raise ValueError(f"unknown forecast algorithm {algorithm}")


# --------------------------------------------------------------------------- fit + forecast


def forecast(y: np.ndarray, spec: dict[str, Any], h: int) -> dict[str, np.ndarray]:
    """Fit ``spec`` on ``y`` and forecast ``h`` steps. Returns mean + 80/95% bounds."""
    y = np.asarray(y, dtype=float)
    method = spec["method"]
    if method == "naive":
        if len(y) < 2:
            raise ForecastFitError("naive forecast needs at least 2 observations")
        mean = np.full(h, y[-1])
        sd = uncertainty.naive_sigma(y, 1) * np.sqrt(np.arange(1, h + 1))
        return {"mean": mean, **uncertainty.normal_interval(mean, sd)}
    if method == "seasonal_naive":
        m = int(spec["period"])
        if len(y) < m + 1:
            raise ForecastFitError(f"seasonal naive needs more than one full season ({m}) of data")
        steps = np.arange(1, h + 1)
        mean = y[len(y) - m + (steps - 1) % m]
        k = np.floor((steps - 1) / m)
        sd = uncertainty.naive_sigma(y, m) * np.sqrt(k + 1)
        return {"mean": mean, **uncertainty.normal_interval(mean, sd)}
    with _warnings.catch_warnings():
        _warnings.simplefilter("ignore")
        try:
            if method == "ets":
                return _ets(y, spec, h)
            if method == "arima":
                return _arima(y, spec, h)
        except ForecastFitError:
            raise
        except Exception as exc:  # statsmodels raises many exception types
            raise ForecastFitError(str(exc)) from exc
    raise ValueError(f"unknown method {method}")


def _ets(y: np.ndarray, spec: dict[str, Any], h: int) -> dict[str, np.ndarray]:
    from statsmodels.tsa.exponential_smoothing.ets import ETSModel

    if np.ptp(y) == 0:
        # Degenerate constant series: the ETS likelihood is undefined; the optimal
        # forecast is the constant with zero-width intervals.
        mean = np.full(h, y[-1])
        return {"mean": mean, **uncertainty.normal_interval(mean, np.zeros(h))}
    kwargs: dict[str, Any] = {"error": "add", "trend": spec.get("trend"), "damped_trend": bool(spec.get("damped"))}
    if spec.get("seasonal"):
        kwargs.update(seasonal=spec["seasonal"], seasonal_periods=int(spec["period"]))
    # statsmodels' ETS prediction code expects a pandas object (fails on bare ndarrays).
    model = ETSModel(pd.Series(y), **kwargs)
    res = model.fit(disp=False, maxiter=2000)
    n = len(y)
    out = {}
    for level, lo, hi in ((0.80, "lower_80", "upper_80"), (0.95, "lower_95", "upper_95")):
        frame = res.get_prediction(start=n, end=n + h - 1).summary_frame(alpha=1 - level)
        out["mean"] = np.asarray(frame["mean"], dtype=float)
        out[lo] = np.asarray(frame["pi_lower"], dtype=float)
        out[hi] = np.asarray(frame["pi_upper"], dtype=float)
    if not np.all(np.isfinite(out["mean"])):
        raise ForecastFitError("ETS produced non-finite forecasts")
    return out


def _arima(y: np.ndarray, spec: dict[str, Any], h: int) -> dict[str, np.ndarray]:
    from statsmodels.tsa.arima.model import ARIMA

    if np.ptp(y) == 0:
        mean = np.full(h, y[-1])
        return {"mean": mean, **uncertainty.normal_interval(mean, np.zeros(h))}
    model = ARIMA(
        y,
        order=tuple(spec["order"]),
        seasonal_order=tuple(spec["seasonal_order"]),
        trend=spec["trend"],
    )
    res = model.fit()
    fc = res.get_forecast(steps=h)
    mean = np.asarray(fc.predicted_mean, dtype=float)
    ci80 = np.asarray(fc.conf_int(alpha=0.20), dtype=float)
    ci95 = np.asarray(fc.conf_int(alpha=0.05), dtype=float)
    if not np.all(np.isfinite(mean)):
        raise ForecastFitError("ARIMA produced non-finite forecasts")
    return {
        "mean": mean,
        "lower_80": ci80[:, 0],
        "upper_80": ci80[:, 1],
        "lower_95": ci95[:, 0],
        "upper_95": ci95[:, 1],
    }


def describe(spec: dict[str, Any]) -> str:
    m = spec["method"]
    if m == "naive":
        return "naive (last value)"
    if m == "seasonal_naive":
        return f"seasonal naive (period {spec['period']})"
    if m == "ets":
        parts = [f"trend={spec.get('trend') or 'none'}"]
        if spec.get("damped"):
            parts.append("damped")
        if spec.get("seasonal"):
            parts.append(f"seasonal={spec['seasonal']} (period {spec['period']})")
        return "ETS(" + ", ".join(parts) + ")"
    so = spec["seasonal_order"]
    s = f"ARIMA{tuple(spec['order'])}"
    if so[3]:
        s += f"x{tuple(so)}"
    return s + f" trend={spec['trend']}"
