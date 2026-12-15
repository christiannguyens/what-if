"""Classification estimators and their small validation-selected hyper-parameter grids."""

from __future__ import annotations

from sklearn.ensemble import GradientBoostingClassifier, RandomForestClassifier
from sklearn.linear_model import LogisticRegression


def candidates(algorithm: str, seed: int, n_rows: int) -> list[tuple[dict, object]]:
    if algorithm == "logistic":
        return [
            ({"C": c}, LogisticRegression(C=c, max_iter=2000, random_state=seed)) for c in (0.1, 1.0, 10.0)
        ]
    if algorithm == "random_forest":
        n_est = 200 if n_rows <= 20_000 else 100
        return [
            (
                {"n_estimators": n_est, "min_samples_leaf": leaf},
                RandomForestClassifier(n_estimators=n_est, min_samples_leaf=leaf, random_state=seed, n_jobs=1),
            )
            for leaf in (1, 5)
        ]
    if algorithm == "gradient_boosting":
        grid = [
            {"n_estimators": 150, "learning_rate": 0.1, "max_depth": 3},
            {"n_estimators": 300, "learning_rate": 0.05, "max_depth": 2},
        ]
        return [(p, GradientBoostingClassifier(random_state=seed, **p)) for p in grid]
    raise ValueError(f"unknown classification algorithm {algorithm}")
