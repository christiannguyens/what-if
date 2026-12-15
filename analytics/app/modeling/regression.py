"""Regression estimators and their small validation-selected hyper-parameter grids."""

from __future__ import annotations

from sklearn.ensemble import GradientBoostingRegressor, RandomForestRegressor
from sklearn.linear_model import LinearRegression, Ridge


def candidates(algorithm: str, seed: int, n_rows: int) -> list[tuple[dict, object]]:
    """Return [(params, unfitted estimator)]. The best is chosen on the validation split."""
    if algorithm == "linear":
        return [({}, LinearRegression())]
    if algorithm == "ridge":
        return [({"alpha": a}, Ridge(alpha=a)) for a in (0.1, 1.0, 10.0, 100.0)]
    if algorithm == "random_forest":
        # Bounded size and time on large data: fewer trees, each grown on a
        # capped bootstrap sample with a minimum leaf size (a fully grown
        # forest on 50k rows took ~12 s and ~74 MB on disk).
        large = n_rows > 20_000
        n_est = 100 if large else 200
        max_samples = min(1.0, 20_000 / n_rows) if large else None
        leaves = (5, 20) if large else (1, 5)
        return [
            (
                {"n_estimators": n_est, "min_samples_leaf": leaf, "max_samples": max_samples},
                RandomForestRegressor(
                    n_estimators=n_est, min_samples_leaf=leaf, max_samples=max_samples, random_state=seed, n_jobs=1
                ),
            )
            for leaf in leaves
        ]
    if algorithm == "gradient_boosting":
        grid = [
            {"n_estimators": 200, "learning_rate": 0.1, "max_depth": 3},
            {"n_estimators": 300, "learning_rate": 0.05, "max_depth": 2},
        ]
        return [(p, GradientBoostingRegressor(random_state=seed, **p)) for p in grid]
    raise ValueError(f"unknown regression algorithm {algorithm}")
