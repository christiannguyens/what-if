"""Generate the bundled SYNTHETIC sample datasets.

These files are made up. They exist so the analytics pipeline can be exercised
end-to-end without real data. They are NOT historical records and must never be
presented as such: every file name starts with ``synthetic_`` and MANIFEST.json
declares ``"provenance": "synthetic"``.

Run from the analytics/ directory:
    .venv/bin/python sample_data/generate_synthetic.py

Output is fully deterministic for a given seed (numpy default_rng).
"""

from __future__ import annotations

import json
from pathlib import Path

import numpy as np
import pandas as pd

OUT_DIR = Path(__file__).resolve().parent
GENERATOR = "generate_synthetic.py"

SEEDS = {"relocation": 42, "course": 43, "savings": 44}


def relocation_costs(seed: int, n: int = 400) -> pd.DataFrame:
    """Regression example.

    total_cost_usd = 800 + 1.1*distance_km + 350*household_size + 0.9*home_size_sqft
                     + 400*has_pets + season_effect + Normal(0, 600)
    season_effect: winter 0, spring 250, summer 600, fall 150.
    ~2% of home_size_sqft values are blanked to exercise missing-value handling.
    """
    rng = np.random.default_rng(seed)
    distance = np.round(rng.uniform(5, 3000, n), 1)
    household = rng.integers(1, 7, n)
    sqft = np.clip(np.round(rng.normal(1600, 500, n)), 400, 5000)
    pets = rng.binomial(1, 0.4, n)
    seasons = np.array(["winter", "spring", "summer", "fall"])
    season = seasons[rng.integers(0, 4, n)]
    effect = pd.Series(season).map({"winter": 0, "spring": 250, "summer": 600, "fall": 150}).to_numpy()
    noise = rng.normal(0, 600, n)
    cost = 800 + 1.1 * distance + 350 * household + 0.9 * sqft + 400 * pets + effect + noise
    df = pd.DataFrame(
        {
            "distance_km": distance,
            "household_size": household,
            "home_size_sqft": sqft.astype(int).astype(object),
            "has_pets": pets,
            "season": season,
            "total_cost_usd": np.round(cost, 2),
        }
    )
    blank = rng.random(n) < 0.02
    df.loc[blank, "home_size_sqft"] = ""
    return df


def course_completion(seed: int, n: int = 500) -> pd.DataFrame:
    """Binary classification example.

    logit = -2.0 + 0.25*hours_per_week + 0.12*prior_experience_years
            + 0.9*employer_support - 0.12*program_months
    completed ~ Bernoulli(sigmoid(logit))
    """
    rng = np.random.default_rng(seed)
    hours = np.round(rng.uniform(1, 20, n), 1)
    exp_years = np.minimum(rng.poisson(3, n), 15)
    support = rng.binomial(1, 0.35, n)
    months = rng.choice([3, 6, 9, 12], n)
    logit = -2.0 + 0.25 * hours + 0.12 * exp_years + 0.9 * support - 0.12 * months
    p = 1 / (1 + np.exp(-logit))
    completed = rng.binomial(1, p)
    return pd.DataFrame(
        {
            "hours_per_week": hours,
            "prior_experience_years": exp_years,
            "employer_support": support,
            "program_months": months,
            "completed": completed,
        }
    )


def monthly_savings(seed: int, n: int = 60) -> pd.DataFrame:
    """Time-series example (monthly, starting 2021-01-01).

    savings_balance = 2000 + 150*t + 400*sin(2*pi*t/12) + Normal(0, 120), t = 0..n-1
    """
    rng = np.random.default_rng(seed)
    t = np.arange(n)
    months = pd.date_range("2021-01-01", periods=n, freq="MS")
    balance = 2000 + 150 * t + 400 * np.sin(2 * np.pi * t / 12) + rng.normal(0, 120, n)
    return pd.DataFrame({"month": months.strftime("%Y-%m-%d"), "savings_balance": np.round(balance, 2)})


def main() -> None:
    specs = [
        {
            "file": "synthetic_relocation_costs.csv",
            "name": "Synthetic relocation costs",
            "frame": relocation_costs(SEEDS["relocation"]),
            "seed": SEEDS["relocation"],
            "task": "regression",
            "target": "total_cost_usd",
            "features": ["distance_km", "household_size", "home_size_sqft", "has_pets", "season"],
            "time_column": None,
            "description": (
                "SYNTHETIC. 400 made-up household moves. total_cost_usd = 800 + 1.1*distance_km + "
                "350*household_size + 0.9*home_size_sqft + 400*has_pets + season effect "
                "(winter 0, spring 250, summer 600, fall 150) + Normal(0, 600) noise. ~2% of home_size_sqft blanked."
            ),
        },
        {
            "file": "synthetic_course_completion.csv",
            "name": "Synthetic course completion",
            "frame": course_completion(SEEDS["course"]),
            "seed": SEEDS["course"],
            "task": "classification",
            "target": "completed",
            "features": ["hours_per_week", "prior_experience_years", "employer_support", "program_months"],
            "time_column": None,
            "description": (
                "SYNTHETIC. 500 made-up learners. completed ~ Bernoulli(sigmoid(-2 + 0.25*hours_per_week + "
                "0.12*prior_experience_years + 0.9*employer_support - 0.12*program_months))."
            ),
        },
        {
            "file": "synthetic_monthly_savings.csv",
            "name": "Synthetic monthly savings",
            "frame": monthly_savings(SEEDS["savings"]),
            "seed": SEEDS["savings"],
            "task": "forecast",
            "target": "savings_balance",
            "features": [],
            "time_column": "month",
            "description": (
                "SYNTHETIC. 60 made-up monthly balances from 2021-01. savings_balance = 2000 + 150*t + "
                "400*sin(2*pi*t/12) + Normal(0, 120). Suggested seasonal_period: 12."
            ),
        },
    ]
    manifest = {
        "notice": "All files listed here are SYNTHETIC (generated), not historical or real-world data.",
        "generator": GENERATOR,
        "files": [],
    }
    for spec in specs:
        frame = spec.pop("frame")
        frame.to_csv(OUT_DIR / spec["file"], index=False, lineterminator="\n")
        manifest["files"].append(
            {
                "file": spec["file"],
                "name": spec["name"],
                "provenance": "synthetic",
                "generator": GENERATOR,
                "seed": spec["seed"],
                "rows": int(len(frame)),
                "task": spec["task"],
                "target": spec["target"],
                "features": spec["features"],
                "time_column": spec["time_column"],
                "description": spec["description"],
            }
        )
    (OUT_DIR / "MANIFEST.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    print(f"Wrote {len(specs)} synthetic datasets to {OUT_DIR}")


if __name__ == "__main__":
    main()
