"""Feature preparation and the leakage-safe preprocessing pipeline.

The preprocessing steps (imputation, scaling, one-hot encoding) live *inside*
the sklearn Pipeline, so calling ``fit`` on the training split is the only way
their statistics are learned. Validation/test/prediction rows only ever pass
through ``transform``.
"""

from __future__ import annotations

import math
from typing import Any

import numpy as np
import pandas as pd
from sklearn.compose import ColumnTransformer
from sklearn.impute import SimpleImputer
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import OneHotEncoder, StandardScaler

from ..datasets import validation
from ..errors import APIError

NUMERIC_KINDS = {"numeric", "integer", "boolean", "datetime"}
MAX_ONE_HOT_CATEGORIES = 30
_EPOCH = pd.Timestamp("1970-01-01")


def feature_kinds(dtypes: dict[str, str], features: list[str]) -> dict[str, str]:
    """Map each feature to its dataset dtype."""
    return {f: dtypes.get(f, "text") for f in features}


def _datetime_to_days(series: pd.Series) -> pd.Series:
    dt = pd.to_datetime(series, errors="coerce")
    return ((dt - _EPOCH) / pd.Timedelta(days=1)).astype("float64")


def prepare_X(typed: pd.DataFrame, kinds: dict[str, str]) -> pd.DataFrame:
    cols = {}
    for f, kind in kinds.items():
        s = typed[f]
        if kind == "datetime":
            cols[f] = _datetime_to_days(s)
        elif kind in NUMERIC_KINDS:
            cols[f] = s.astype("float64")
        else:
            cols[f] = s.astype(object).where(s.notna(), np.nan)
    return pd.DataFrame(cols, index=typed.index)


def build_preprocessor(kinds: dict[str, str]) -> ColumnTransformer:
    numeric = [f for f, k in kinds.items() if k in NUMERIC_KINDS]
    categorical = [f for f, k in kinds.items() if k not in NUMERIC_KINDS]
    transformers = []
    if numeric:
        transformers.append(
            (
                "num",
                Pipeline([("impute", SimpleImputer(strategy="median")), ("scale", StandardScaler())]),
                numeric,
            )
        )
    if categorical:
        transformers.append(
            (
                "cat",
                Pipeline(
                    [
                        ("impute", SimpleImputer(strategy="most_frequent")),
                        (
                            "onehot",
                            OneHotEncoder(
                                handle_unknown="ignore",
                                max_categories=MAX_ONE_HOT_CATEGORIES,
                                sparse_output=False,
                            ),
                        ),
                    ]
                ),
                categorical,
            )
        )
    return ColumnTransformer(transformers, remainder="drop")


def make_pipeline(kinds: dict[str, str], estimator) -> Pipeline:
    return Pipeline([("preprocess", build_preprocessor(kinds)), ("model", estimator)])


# --------------------------------------------------------------------------- prediction input


def _is_missing(v: Any) -> bool:
    if v is None:
        return True
    if isinstance(v, float) and math.isnan(v):
        return True
    if isinstance(v, str) and v.strip().lower() in validation.NA_TOKENS:
        return True
    return False


def coerce_rows(rows: list[dict[str, Any]], kinds: dict[str, str]) -> tuple[pd.DataFrame, list[str]]:
    """Validate and coerce user-supplied rows into a model-ready frame.

    Raises a 422 APIError listing every problem (missing keys, uncoercible values).
    Missing values (null / "") are allowed and imputed by the pipeline, with a warning.
    """
    features = list(kinds)
    problems: list[dict[str, Any]] = []
    warnings: list[str] = []
    missing_counts: dict[str, int] = {}
    extra_keys: set[str] = set()
    data: dict[str, list[Any]] = {f: [] for f in features}

    for i, row in enumerate(rows):
        absent = [f for f in features if f not in row]
        if absent:
            problems.append({"row": i, "missing_features": absent})
        extra_keys.update(k for k in row if k not in kinds)
        for f in features:
            v = row.get(f)
            kind = kinds[f]
            if _is_missing(v):
                if f in row:
                    missing_counts[f] = missing_counts.get(f, 0) + 1
                data[f].append(np.nan)
                continue
            if kind in ("numeric", "integer"):
                if isinstance(v, bool):
                    data[f].append(float(v))
                    continue
                try:
                    fv = float(v)
                    if not math.isfinite(fv):
                        raise ValueError
                    data[f].append(fv)
                except (TypeError, ValueError):
                    problems.append({"row": i, "feature": f, "value": str(v)[:100], "expected": "number"})
                    data[f].append(np.nan)
            elif kind == "boolean":
                conv = validation.to_boolean(pd.Series([v if not isinstance(v, bool) else str(v)], dtype=object))[0]
                if isinstance(v, bool):
                    conv = 1.0 if v else 0.0
                if math.isnan(conv):
                    problems.append(
                        {"row": i, "feature": f, "value": str(v)[:100], "expected": "boolean (true/false/0/1)"}
                    )
                data[f].append(conv)
            elif kind == "datetime":
                ts = pd.to_datetime(str(v), errors="coerce")
                if pd.isna(ts):
                    problems.append({"row": i, "feature": f, "value": str(v)[:100], "expected": "date/time"})
                    data[f].append(np.nan)
                else:
                    if ts.tzinfo is not None:
                        ts = ts.tz_convert("UTC").tz_localize(None)
                    data[f].append(float((ts - _EPOCH) / pd.Timedelta(days=1)))
            else:
                if isinstance(v, float) and v.is_integer():
                    v = int(v)
                data[f].append(str(v).strip())

    if problems:
        raise APIError(
            422,
            "invalid_rows",
            "Some prediction rows are missing features or contain values of the wrong type.",
            problems[:100],
        )
    if missing_counts:
        detail = ", ".join(f"{k} ({v})" for k, v in sorted(missing_counts.items()))
        warnings.append(
            f"Missing values were imputed with training-set statistics for: {detail}. "
            "Predictions for these rows are less reliable."
        )
    if extra_keys:
        warnings.append("Ignored keys that are not model features: " + ", ".join(sorted(extra_keys)[:20]))

    frame = pd.DataFrame(
        {f: pd.Series(vals, dtype="float64" if kinds[f] in NUMERIC_KINDS else object) for f, vals in data.items()}
    )
    return frame, warnings


def frame_from_raw(raw: pd.DataFrame, kinds: dict[str, str]) -> tuple[pd.DataFrame, dict[str, int]]:
    """Coerce raw string columns of an *evaluation* dataset to the types the model
    was trained with. Returns the frame and, per feature, how many non-missing
    values could not be coerced (they become missing and are imputed)."""
    cols: dict[str, pd.Series] = {}
    failures: dict[str, int] = {}
    for f, kind in kinds.items():
        s = raw[f]
        if kind in ("numeric", "integer"):
            out = validation.to_numeric(s)
        elif kind == "boolean":
            out = validation.to_boolean(s)
        elif kind == "datetime":
            out = _datetime_to_days(validation.to_datetime(s))
        else:
            out = s.astype(object)
        bad = int((s.notna() & pd.isna(out)).sum())
        if bad:
            failures[f] = bad
        cols[f] = out
    return pd.DataFrame(cols, index=raw.index), failures
