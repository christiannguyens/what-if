"""Uncertainty quantification helpers.

* Regression: split-conformal prediction intervals. The model is fitted on the
  training split only; absolute residuals on the (untouched) validation split
  calibrate the interval half-width. Under exchangeability this gives marginal
  coverage >= 1 - alpha.
* Naive forecasts: residual-based normal intervals (Hyndman & Athanasopoulos,
  FPP3 section 5.5): sigma_h = sigma * sqrt(h) for naive, sigma * sqrt(k + 1)
  with k = floor((h - 1) / m) for seasonal naive.
"""

from __future__ import annotations

import math
from typing import Sequence

import numpy as np

Z = {0.80: 1.2815515655446004, 0.95: 1.959963984540054}
LEVELS = (0.80, 0.95)


def conformal_quantile(abs_residuals: Sequence[float], level: float) -> tuple[float, bool]:
    """Return (half_width, exact). ``exact`` is False when the calibration set is
    too small for the finite-sample guarantee, in which case the max residual is
    used and coverage may fall short of ``level``."""
    r = np.sort(np.asarray(abs_residuals, dtype=float))
    n = len(r)
    if n == 0:
        return float("nan"), False
    k = math.ceil((n + 1) * level)
    if k > n:
        return float(r[-1]), False
    return float(r[k - 1]), True


def conformal_widths(abs_residuals: Sequence[float]) -> tuple[dict[str, float], list[str]]:
    widths: dict[str, float] = {}
    warnings: list[str] = []
    for level in LEVELS:
        q, exact = conformal_quantile(abs_residuals, level)
        widths[str(int(level * 100))] = q
        if not exact:
            warnings.append(
                f"Only {len(abs_residuals)} validation rows were available for conformal calibration; "
                f"the {int(level * 100)}% interval uses the largest validation residual and may under-cover."
            )
    return widths, warnings


def naive_sigma(y: Sequence[float], lag: int = 1) -> float:
    y = np.asarray(y, dtype=float)
    if len(y) <= lag:
        return 0.0
    resid = y[lag:] - y[:-lag]
    return float(math.sqrt(np.mean(resid**2)))


def normal_interval(mean: np.ndarray, sd: np.ndarray) -> dict[str, np.ndarray]:
    return {
        "lower_80": mean - Z[0.80] * sd,
        "upper_80": mean + Z[0.80] * sd,
        "lower_95": mean - Z[0.95] * sd,
        "upper_95": mean + Z[0.95] * sd,
    }
