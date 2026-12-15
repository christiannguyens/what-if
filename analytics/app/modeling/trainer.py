"""Training / prediction / evaluation orchestration.

Order of operations for tabular models (leakage prevention):
  1. drop rows with a missing target (reported), sort by time if a time column is used
  2. SPLIT into train / validation / test (chronological if time-based)
  3. fit each candidate Pipeline(preprocess -> estimator) on TRAIN only
  4. select the candidate with the best VALIDATION score
  5. evaluate the selected model ONCE on TEST
  6. calibrate conformal intervals on VALIDATION residuals (regression)
"""

from __future__ import annotations

import math
import warnings as _warnings
from typing import Any, Optional

import numpy as np
import pandas as pd
import sklearn
import statsmodels
from sklearn.base import clone
from sklearn.exceptions import ConvergenceWarning

from .. import config
from ..datasets import registry as dataset_registry
from ..datasets import validation
from ..errors import APIError, bad_request
from ..schemas import TrainRequest
from . import classification, evaluation, features, forecasting, regression, registry, splits, uncertainty

SYNTHETIC_DISCLAIMER = (
    "Trained and evaluated on synthetic data. These metrics describe fit to generated data, "
    "not real-world accuracy."
)
SYNTHETIC_EVAL_DISCLAIMER = (
    "Evaluated on synthetic data. These metrics describe fit to generated data, not real-world accuracy."
)


def library_versions() -> dict[str, str]:
    import joblib

    return {
        "sklearn": sklearn.__version__,
        "statsmodels": statsmodels.__version__,
        "pandas": pd.__version__,
        "numpy": np.__version__,
        "joblib": joblib.__version__,
    }


# =========================================================================== helpers


def _check_columns(ds: dataset_registry.LoadedDataset, req: TrainRequest) -> None:
    columns = set(ds.raw.columns)
    wanted = [req.target] + (list(req.features) if req.task != "forecast" else [])
    if req.time_column:
        wanted.append(req.time_column)
    unknown = [c for c in wanted if c not in columns]
    if unknown:
        raise bad_request(
            "unknown_column",
            f"Column(s) not found in dataset: {', '.join(unknown)}",
            {"unknown": unknown, "available": list(ds.raw.columns)},
        )
    if req.task != "forecast" and req.time_column and req.time_column == req.target:
        raise bad_request("invalid_time_column", "time_column must differ from target.")
    empty = [c for c in wanted if ds.raw[c].isna().all()]
    if empty:
        raise bad_request(
            "empty_column", f"Column(s) are completely empty: {', '.join(empty)}", {"columns": empty}
        )


def _parse_times(ds: dataset_registry.LoadedDataset, column: str) -> pd.Series:
    kind = ds.dtypes.get(column)
    raw = ds.raw[column]
    if kind == "datetime":
        return validation.to_datetime(raw)
    if kind in ("integer", "numeric"):
        return validation.to_numeric(raw)  # e.g. a year column
    parsed = validation.to_datetime(raw)
    if parsed.notna().mean() >= 0.8:
        return parsed
    raise bad_request(
        "invalid_time_column",
        f"Column '{column}' (type {kind}) cannot be used as a time column; expected dates or numbers.",
    )


def _feature_warnings(ds: dataset_registry.LoadedDataset, feats: list[str], n_rows: int) -> list[str]:
    out: list[str] = []
    id_cols = {i.get("column") for i in ds.meta.get("issues", []) if i.get("code") == "possible_id_column"}
    const_cols = {i.get("column") for i in ds.meta.get("issues", []) if i.get("code") == "constant_column"}
    for f in feats:
        if f in id_cols:
            out.append(f"Feature '{f}' looks like an identifier (unique per row); it is unlikely to generalise.")
        if f in const_cols:
            out.append(f"Feature '{f}' is constant and carries no information.")
        kind = ds.dtypes.get(f)
        if kind == "text":
            nun = int(ds.raw[f].nunique())
            out.append(
                f"Feature '{f}' is free text with {nun} distinct values; it is one-hot encoded keeping at most "
                f"{features.MAX_ONE_HOT_CATEGORIES} categories (rarer values grouped)."
            )
        if kind == "datetime":
            out.append(f"Datetime feature '{f}' is converted to days since 1970-01-01 (a linear time index).")
        miss = float(ds.raw[f].isna().mean())
        if miss > 0.5:
            out.append(f"Feature '{f}' is {miss:.0%} missing; imputed values dominate this feature.")
    return out


def detect_leakage(
    X_train: pd.DataFrame,
    raw_train: pd.DataFrame,
    y_train: pd.Series,
    raw_target: pd.Series,
    kinds: dict[str, str],
    task: str,
) -> list[str]:
    """Flag features that are (near-)copies of the target. Computed on TRAIN rows only.

    Suspicious features are reported, never silently dropped.
    """
    out: list[str] = []
    target_norm = raw_target.map(validation.normalize_label)
    if task == "regression":
        y_num = pd.Series(np.asarray(y_train, dtype=float), index=X_train.index)
    else:
        labels = sorted(pd.Series(y_train).dropna().unique().tolist())
        if len(labels) == 2:
            y_num = pd.Series((np.asarray(y_train) == labels[1]).astype(float), index=X_train.index)
        else:
            y_num = None
    for f, kind in kinds.items():
        f_norm = raw_train[f].map(validation.normalize_label)
        both = f_norm.notna() & target_norm.notna()
        if both.sum() >= 2 and (f_norm[both] == target_norm[both]).all():
            out.append(
                f"Possible target leakage: feature '{f}' is an exact copy of the target '{raw_target.name}'. "
                "Remove it unless it is genuinely known before the outcome."
            )
            continue
        if y_num is not None and kind in features.NUMERIC_KINDS:
            x = X_train[f].astype(float)
            ok = x.notna() & y_num.notna()
            if ok.sum() >= 3 and x[ok].std() > 0 and y_num[ok].std() > 0:
                corr = float(np.corrcoef(x[ok], y_num[ok])[0, 1])
                if math.isfinite(corr) and abs(corr) > config.LEAKAGE_CORR_THRESHOLD:
                    out.append(
                        f"Possible target leakage: feature '{f}' has |correlation| {abs(corr):.3f} with the target "
                        f"on the training split (> {config.LEAKAGE_CORR_THRESHOLD}). Check that it is not derived "
                        "from the outcome."
                    )
    return out


def _base_limitations(task: str, provenance: str, n_test: int, beats: bool, strategy: str) -> list[str]:
    lim: list[str] = []
    if provenance == "synthetic":
        lim.append(SYNTHETIC_DISCLAIMER)
    lim.append(
        f"Test metrics come from {n_test} held-out rows; with few rows they are noisy estimates, "
        "not guarantees of future performance."
    )
    if task in ("regression", "classification"):
        lim.append(
            "The model learns statistical associations in this dataset, not causal effects; "
            "changing an input in a what-if scenario does not guarantee the predicted change in outcome."
        )
        lim.append(
            "Predictions are only meaningful for inputs similar to the training data; "
            "values outside the training range are extrapolations."
        )
    if task == "regression":
        lim.append(
            "Prediction intervals are split-conformal: they cover the true value at the stated rate on average "
            "across predictions (assuming new data resemble the validation data), not for every individual case."
        )
        if strategy == "time":
            lim.append(
                "With a chronological split, conformal coverage assumes the residual distribution does not drift "
                "over time; it can under-cover if conditions change."
            )
    if task == "classification":
        lim.append(
            "Class probabilities are the model's estimates and may be miscalibrated, especially with little data."
        )
    if task == "forecast":
        lim.append(
            "Forecasts assume historical patterns (trend, seasonality) continue; they cannot anticipate "
            "structural breaks or one-off events. Uncertainty grows with the horizon."
        )
    if not beats:
        lim.append(
            "The model did not beat the simple baseline on the test set; prefer the baseline or treat "
            "these predictions with extra caution."
        )
    return lim


def _default_name(dataset_name: str, target: str, algorithm: str) -> str:
    return f"{dataset_name} · {target} · {algorithm}"


# =========================================================================== training


def train(req: TrainRequest) -> dict[str, Any]:
    ds = dataset_registry.load(req.dataset_id)
    _check_columns(ds, req)
    if req.task == "forecast":
        meta, artifact = _train_forecast(ds, req)
    else:
        meta, artifact = _train_tabular(ds, req)
    meta.update(
        name=req.name or _default_name(ds.meta["name"], req.target, req.algorithm),
        task=req.task,
        algorithm=req.algorithm,
        target=req.target,
        time_column=req.time_column,
        dataset_id=ds.meta["id"],
        dataset_name=ds.meta["name"],
        dataset_sha256=ds.meta["sha256"],
        data_provenance=ds.meta["provenance"],
        seed=req.seed,
        request=req.model_dump(),
        library_versions=library_versions(),
    )
    return registry.save(meta, artifact)


def _train_tabular(ds: dataset_registry.LoadedDataset, req: TrainRequest) -> tuple[dict, dict]:
    warnings: list[str] = []
    task = req.task
    feats = list(req.features)
    target_kind = ds.dtypes.get(req.target)
    typed = ds.typed()

    if task == "regression":
        if target_kind not in ("numeric", "integer"):
            raise bad_request(
                "invalid_target",
                f"Regression needs a numeric target; '{req.target}' is {target_kind}.",
                {"dtype": target_kind},
            )
        y_all = typed[req.target].astype(float)
    else:
        if target_kind == "datetime":
            raise bad_request("invalid_target", "A datetime column cannot be a classification target.")
        y_all = ds.raw[req.target].map(validation.normalize_label)

    keep = y_all.notna()
    dropped = int((~keep).sum())
    if dropped:
        warnings.append(f"Dropped {dropped} row(s) with a missing target value.")

    times = None
    strategy = req.split.strategy
    if req.time_column:
        times_all = _parse_times(ds, req.time_column)
        missing_t = keep & times_all.isna()
        if missing_t.any():
            warnings.append(
                f"Dropped {int(missing_t.sum())} row(s) with a missing/unparseable '{req.time_column}' value."
            )
            keep &= times_all.notna()
        if strategy != "time" and "strategy" in req.split.model_fields_set:
            warnings.append(
                "A time_column was given, so a chronological split was used instead of a random split "
                "(random splits leak future information into training)."
            )
        strategy = "time"
    elif strategy == "time":
        warnings.append("Split strategy 'time' without a time_column: the file's row order is treated as time order.")

    idx = np.flatnonzero(keep.to_numpy())
    n = len(idx)
    if n < config.MIN_ROWS_TABULAR:
        raise bad_request(
            "insufficient_rows",
            f"At least {config.MIN_ROWS_TABULAR} rows with a target value are required; found {n}.",
            {"rows": n, "required": config.MIN_ROWS_TABULAR},
        )

    raw = ds.raw.iloc[idx].reset_index(drop=True)
    typed = typed.iloc[idx].reset_index(drop=True)
    y = y_all.iloc[idx].reset_index(drop=True)
    if req.time_column:
        times = _parse_times(ds, req.time_column).iloc[idx].reset_index(drop=True)
        if req.time_column in feats:
            warnings.append(f"The time column '{req.time_column}' is also used as a feature.")

    classes: list[str] = []
    if task == "classification":
        counts = y.value_counts()
        if len(counts) < 2 or len(counts) > config.MAX_CLASSES:
            raise bad_request(
                "invalid_target",
                f"Classification needs between 2 and {config.MAX_CLASSES} classes; "
                f"'{req.target}' has {len(counts)}.",
                {"classes": int(len(counts))},
            )
        rare = counts[counts < 5]
        if len(rare):
            warnings.append(
                "Some classes have fewer than 5 examples ("
                + ", ".join(f"{k}: {v}" for k, v in rare.items())
                + "); metrics for them are unreliable."
            )
        classes = sorted(counts.index.tolist())

    kinds = features.feature_kinds(ds.dtypes, feats)
    X = features.prepare_X(typed, kinds)
    warnings += _feature_warnings(ds, feats, n)

    split = splits.split_indices(
        n,
        req.split.validation,
        req.split.test,
        strategy,
        req.seed,
        times=None if times is None else times.to_numpy(),
        stratify=y.to_numpy() if (task == "classification" and strategy == "random") else None,
    )
    tr, va, te = split.train, split.validation, split.test
    X_tr, X_va, X_te = X.iloc[tr], X.iloc[va], X.iloc[te]
    y_tr, y_va, y_te = y.iloc[tr], y.iloc[va], y.iloc[te]

    if task == "classification":
        missing_in_train = sorted(set(y.unique()) - set(y_tr.unique()))
        if missing_in_train:
            warnings.append(
                "Class(es) absent from the training split cannot be predicted: " + ", ".join(missing_in_train)
            )
        if y_tr.nunique() < 2:
            raise bad_request("invalid_target", "The training split contains only one class.")

    warnings += detect_leakage(X_tr, raw.iloc[tr], y_tr, raw[req.target].iloc[tr], kinds, task)

    # ---- candidate selection on validation
    module = regression if task == "regression" else classification
    cands = module.candidates(req.algorithm, req.seed, n)
    best = None
    convergence = False
    for params, est in cands:
        pipe = features.make_pipeline(kinds, clone(est))
        with _warnings.catch_warnings(record=True) as caught:
            _warnings.simplefilter("always", ConvergenceWarning)
            _warnings.filterwarnings("ignore", category=UserWarning)
            _warnings.filterwarnings("ignore", category=FutureWarning)
            pipe.fit(X_tr, y_tr)
        if any(issubclass(w.category, ConvergenceWarning) for w in caught):
            convergence = True
        if task == "regression":
            m = evaluation.regression_metrics(y_va, pipe.predict(X_va))
            score = m["mae"]
        else:
            proba = pipe.predict_proba(X_va)
            m = evaluation.classification_metrics(y_va, pipe.predict(X_va), proba, pipe.classes_)
            score = m["log_loss"] if m["log_loss"] is not None else 1.0 - (m["accuracy"] or 0.0)
        score = float("inf") if score is None else score
        if best is None or score < best[0] - 1e-12:
            best = (score, params, pipe, m)
    assert best is not None
    _, params, pipe, val_metrics = best
    if convergence:
        warnings.append("The optimiser did not fully converge for at least one candidate; results may be suboptimal.")

    artifact: dict[str, Any] = {"pipeline": pipe, "kinds": kinds, "task": task}
    numeric_ranges = {
        f: [float(X_tr[f].min()), float(X_tr[f].max())]
        for f, k in kinds.items()
        if k in ("numeric", "integer") and X_tr[f].notna().any()
    }
    artifact["numeric_ranges"] = numeric_ranges

    # ---- test: evaluated once, with the selected model only
    if task == "regression":
        resid = np.abs(np.asarray(y_va, dtype=float) - pipe.predict(X_va))
        widths, cw = uncertainty.conformal_widths(resid)
        warnings += cw
        pred_te = pipe.predict(X_te)
        test_metrics = evaluation.regression_metrics(y_te, pred_te)
        yt = np.asarray(y_te, dtype=float)
        test_metrics["coverage_80"] = evaluation.clean(np.mean(np.abs(yt - pred_te) <= widths["80"]))
        test_metrics["coverage_95"] = evaluation.clean(np.mean(np.abs(yt - pred_te) <= widths["95"]))
        base_val = evaluation.regression_baseline(y_tr, y_va)
        base_te = evaluation.regression_baseline(y_tr, y_te)
        beats = bool(
            test_metrics["mae"] is not None
            and base_te["mae"] is not None
            and test_metrics["mae"] < base_te["mae"]
        )
        artifact["conformal"] = widths
        artifact["train_mean"] = float(np.mean(np.asarray(y_tr, dtype=float)))
    else:
        proba_te = pipe.predict_proba(X_te)
        test_metrics = evaluation.classification_metrics(y_te, pipe.predict(X_te), proba_te, pipe.classes_)
        base_val = evaluation.classification_baseline(y_tr, y_va)
        base_te = evaluation.classification_baseline(y_tr, y_te)
        beats = bool(
            test_metrics["accuracy"] is not None
            and base_te["accuracy"] is not None
            and test_metrics["accuracy"] > base_te["accuracy"]
        )
        prior_classes, prior_probs, majority = evaluation.class_prior(y_tr)
        artifact["classes"] = [str(c) for c in pipe.classes_]
        artifact["prior"] = {"classes": prior_classes, "probs": prior_probs.tolist(), "majority": majority}

    limitations = _base_limitations(task, ds.meta["provenance"], len(te), beats, split.strategy)
    meta = {
        "features": feats,
        "feature_types": kinds,
        "params": params,
        "selection": {
            "metric": "validation MAE" if task == "regression" else "validation log loss",
            "candidates": [p for p, _ in cands],
        },
        "classes": classes,
        "rows_dropped_missing_target": dropped,
        "split": split.sizes(),
        "metrics": {"validation": val_metrics, "test": test_metrics},
        "baseline_metrics": {"validation": base_val, "test": base_te},
        "baseline": "mean of training target" if task == "regression" else "majority class of training split",
        "beats_baseline": beats,
        "warnings": warnings,
        "limitations": limitations,
        "forecast": None,
    }
    return meta, artifact


# =========================================================================== forecasting


def _prepare_series(ds: dataset_registry.LoadedDataset, time_column: str, target: str) -> tuple[pd.DataFrame, list[str]]:
    warnings: list[str] = []
    if ds.dtypes.get(target) not in ("numeric", "integer"):
        raise bad_request(
            "invalid_target", f"Forecasting needs a numeric target; '{target}' is {ds.dtypes.get(target)}."
        )
    times = validation.to_datetime(ds.raw[time_column])
    if times.notna().mean() < 0.8:
        raise bad_request(
            "invalid_time_column", f"Column '{time_column}' could not be parsed as dates for forecasting."
        )
    y = validation.to_numeric(ds.raw[target])
    df = pd.DataFrame({"time": times, "y": y})
    bad_t = int(df["time"].isna().sum())
    if bad_t:
        warnings.append(f"Dropped {bad_t} row(s) with a missing/unparseable time value.")
    bad_y = int((df["time"].notna() & df["y"].isna()).sum())
    if bad_y:
        warnings.append(f"Dropped {bad_y} row(s) with a missing target value (the series now has gaps).")
    df = df.dropna()
    if df["time"].duplicated().any():
        n_dup = int(df["time"].duplicated().sum())
        warnings.append(f"{n_dup} duplicate timestamp(s) were averaged into a single observation each.")
        df = df.groupby("time", as_index=False)["y"].mean()
    df = df.sort_values("time", kind="stable").reset_index(drop=True)
    return df, warnings


def _points(times: list[pd.Timestamp], fc: dict[str, np.ndarray]) -> list[dict[str, Any]]:
    pts = []
    for i, t in enumerate(times):
        pts.append(
            {
                "time": forecasting.format_time(t),
                "mean": evaluation.clean(fc["mean"][i]),
                "lower_80": evaluation.clean(fc["lower_80"][i]),
                "upper_80": evaluation.clean(fc["upper_80"][i]),
                "lower_95": evaluation.clean(fc["lower_95"][i]),
                "upper_95": evaluation.clean(fc["upper_95"][i]),
            }
        )
    return pts


def _interval_coverage(y: np.ndarray, fc: dict[str, np.ndarray]) -> dict[str, Optional[float]]:
    return {
        "coverage_80": evaluation.clean(np.mean((y >= fc["lower_80"]) & (y <= fc["upper_80"]))),
        "coverage_95": evaluation.clean(np.mean((y >= fc["lower_95"]) & (y <= fc["upper_95"]))),
    }


def _baseline_forecast_metrics(fit_y: np.ndarray, actual: np.ndarray, period: Optional[int]) -> dict:
    out = evaluation.forecast_metrics(actual, forecasting.forecast(fit_y, {"method": "naive"}, len(actual))["mean"])
    if period and len(fit_y) > period:
        sn = evaluation.forecast_metrics(
            actual, forecasting.forecast(fit_y, {"method": "seasonal_naive", "period": period}, len(actual))["mean"]
        )
        out.update({f"seasonal_naive_{k}": v for k, v in sn.items() if k != "n"})
    return out


def _train_forecast(ds: dataset_registry.LoadedDataset, req: TrainRequest) -> tuple[dict, dict]:
    df, warnings = _prepare_series(ds, req.time_column, req.target)
    n = len(df)
    if n < config.MIN_ROWS_FORECAST:
        raise bad_request(
            "insufficient_rows",
            f"Forecasting needs at least {config.MIN_ROWS_FORECAST} observations; found {n}.",
            {"rows": n, "required": config.MIN_ROWS_FORECAST},
        )
    if req.split.strategy != "time" and "strategy" in req.split.model_fields_set:
        warnings.append("Forecast models always use a chronological split; the requested random split was ignored.")
    if req.features:
        warnings.append("features are ignored for forecast models (univariate forecasting).")

    freq, step, fw = forecasting.infer_frequency(df["time"])
    warnings += fw
    period = req.seasonal_period
    if req.algorithm == "seasonal_naive" and period is None:
        period = forecasting.default_period(freq)
        if period is None:
            raise bad_request(
                "seasonal_period_required",
                "seasonal_naive needs seasonal_period; it could not be inferred from the time column.",
            )
        warnings.append(f"seasonal_period was not given; inferred {period} from the data frequency ({freq}).")

    split = splits.split_indices(n, req.split.validation, req.split.test, "time", req.seed)
    n_tr, n_va = len(split.train), len(split.validation)
    y = df["y"].to_numpy(dtype=float)
    y_tr, y_va, y_te = y[:n_tr], y[n_tr : n_tr + n_va], y[n_tr + n_va :]
    y_trva = y[: n_tr + n_va]

    if period and req.algorithm in ("ets", "arima") and n_tr < 2 * period + 4:
        warnings.append(
            f"Not enough training data for seasonal {req.algorithm.upper()} with period {period} "
            f"(need {2 * period + 4}, have {n_tr}); only non-seasonal configurations were tried."
        )
    if req.algorithm == "seasonal_naive" and n_tr <= period:
        raise bad_request(
            "insufficient_rows", f"seasonal_naive needs more than {period} training observations; have {n_tr}."
        )

    # ---- selection on validation (multi-step forecast from the end of train)
    specs = forecasting.candidate_specs(req.algorithm, period, n_tr)
    best = None
    failures = 0
    for spec in specs:
        try:
            fc = forecasting.forecast(y_tr, spec, n_va)
        except forecasting.ForecastFitError:
            failures += 1
            continue
        m = evaluation.forecast_metrics(y_va, fc["mean"])
        if m["mae"] is None:
            continue
        if best is None or m["mae"] < best[0] - 1e-12:
            best = (m["mae"], spec, m, fc)
    if best is None:
        raise bad_request("fit_failed", f"No {req.algorithm} configuration could be fitted to this series.")
    if failures:
        warnings.append(f"{failures} candidate configuration(s) failed to fit and were skipped.")
    _, spec, val_metrics, fc_va = best
    val_metrics = {**val_metrics, **_interval_coverage(y_va, fc_va)}

    # ---- test once: refit the selected configuration on train+validation
    try:
        fc_te = forecasting.forecast(y_trva, spec, len(y_te))
    except forecasting.ForecastFitError as exc:
        raise bad_request("fit_failed", f"Selected configuration failed on train+validation: {exc}") from exc
    test_metrics = {**evaluation.forecast_metrics(y_te, fc_te["mean"]), **_interval_coverage(y_te, fc_te)}

    base_period = req.seasonal_period or (period if req.algorithm == "seasonal_naive" else None)
    base_val = _baseline_forecast_metrics(y_tr, y_va, base_period)
    base_te = _baseline_forecast_metrics(y_trva, y_te, base_period)
    comparators = []
    if req.algorithm != "naive":
        comparators.append(base_te.get("mae"))
    if req.algorithm != "seasonal_naive" and "seasonal_naive_mae" in base_te:
        comparators.append(base_te.get("seasonal_naive_mae"))
    comparators = [c for c in comparators if c is not None]
    if not comparators:
        beats = False
        warnings.append("The naive method is itself the baseline, so beats_baseline is false by definition.")
    else:
        beats = bool(test_metrics["mae"] is not None and test_metrics["mae"] < min(comparators))

    # ---- final forecast: selected configuration refitted on the full series
    try:
        fc_full = forecasting.forecast(y, spec, req.horizon)
    except forecasting.ForecastFitError as exc:
        raise bad_request("fit_failed", f"Selected configuration failed on the full series: {exc}") from exc
    last = df["time"].iloc[-1]
    times = forecasting.future_times(last, freq, step, req.horizon)

    limitations = _base_limitations("forecast", ds.meta["provenance"], len(y_te), beats, "time")
    limitations.append(
        "Validation/test scores are multi-step forecasts from the end of the fitting window; the returned "
        "forecast is re-fitted on the full series with the selected configuration."
    )
    if n < 48:
        limitations.append(f"The series is short ({n} observations); trend and seasonality estimates are uncertain.")
    if req.algorithm in ("naive", "seasonal_naive"):
        limitations.append("Naive-method intervals assume normally distributed, uncorrelated one-step errors.")

    meta = {
        "features": [],
        "feature_types": {},
        "params": {"selected": spec, "description": forecasting.describe(spec), "seasonal_period": period,
                   "frequency": freq},
        "selection": {"metric": "validation MAE", "candidates": [forecasting.describe(s) for s in specs]},
        "split": split.sizes(),
        "metrics": {"validation": val_metrics, "test": test_metrics},
        "baseline_metrics": {"validation": base_val, "test": base_te},
        "baseline": "naive (last value)" + (f" and seasonal naive (period {base_period})" if base_period else ""),
        "beats_baseline": beats,
        "warnings": warnings,
        "limitations": limitations,
        "forecast": {"horizon": req.horizon, "points": _points(times, fc_full)},
    }
    artifact = {
        "task": "forecast",
        "spec": spec,
        "y": y,
        "times": df["time"].to_numpy(),
        "freq": freq,
        "step_ns": int(step.value),
        "period": base_period,
    }
    return meta, artifact


def forecast_points(model_id: str, horizon: int) -> list[dict[str, Any]]:
    meta = registry.get_meta(model_id)
    if meta["task"] != "forecast":
        raise bad_request("not_forecast_model", "Only forecast models support /forecast; use /predict instead.")
    art = registry.load_artifact(model_id)
    fc = forecasting.forecast(art["y"], art["spec"], horizon)
    last = pd.Timestamp(art["times"][-1])
    times = forecasting.future_times(last, art["freq"], pd.Timedelta(art["step_ns"], unit="ns"), horizon)
    return _points(times, fc)


# =========================================================================== prediction


def predict(model_id: str, rows: list[dict[str, Any]]) -> dict[str, Any]:
    meta = registry.get_meta(model_id)
    if meta["task"] == "forecast":
        raise bad_request("use_forecast", "This is a forecast model; use POST /models/{id}/forecast instead.")
    art = registry.load_artifact(model_id)
    kinds = art["kinds"]
    X, warnings = features.coerce_rows(rows, kinds)
    pipe = art["pipeline"]

    out_of_range: dict[str, int] = {}
    for f, (lo, hi) in art.get("numeric_ranges", {}).items():
        col = X[f]
        n_out = int(((col < lo) | (col > hi)).sum())
        if n_out:
            out_of_range[f] = n_out
    if out_of_range:
        warnings.append(
            "Some inputs are outside the range seen in training (extrapolation, less reliable): "
            + ", ".join(f"{k} ({v} row(s))" for k, v in sorted(out_of_range.items()))
        )
    if meta.get("data_provenance") == "synthetic":
        warnings.append(
            "This model was trained on synthetic data; predictions are illustrative, not real-world estimates."
        )
    if not meta.get("beats_baseline"):
        warnings.append("This model did not beat its baseline on the test set; treat predictions with caution.")

    preds: list[dict[str, Any]] = []
    with _warnings.catch_warnings():
        _warnings.simplefilter("ignore")
        if meta["task"] == "regression":
            values = pipe.predict(X)
            w = art["conformal"]
            for v in values:
                v = float(v)
                preds.append(
                    {
                        "value": v,
                        "lower_80": evaluation.clean(v - w["80"]),
                        "upper_80": evaluation.clean(v + w["80"]),
                        "lower_95": evaluation.clean(v - w["95"]),
                        "upper_95": evaluation.clean(v + w["95"]),
                        "probabilities": None,
                    }
                )
        else:
            labels = pipe.predict(X)
            proba = pipe.predict_proba(X)
            classes = [str(c) for c in pipe.classes_]
            for lab, p in zip(labels, proba):
                preds.append(
                    {
                        "value": str(lab),
                        "lower_80": None,
                        "upper_80": None,
                        "lower_95": None,
                        "upper_95": None,
                        "probabilities": {c: float(round(pi, 6)) for c, pi in zip(classes, p)},
                    }
                )
    return {"model_id": meta["id"], "version": meta["version"], "predictions": preds, "warnings": warnings}


# =========================================================================== external evaluation


def evaluate(model_id: str, dataset_id: str) -> dict[str, Any]:
    meta = registry.get_meta(model_id)
    ds = dataset_registry.load(dataset_id)
    art = registry.load_artifact(model_id)
    warnings: list[str] = []
    limitations: list[str] = []

    in_sample = ds.meta["sha256"] == meta.get("dataset_sha256")
    if in_sample:
        warnings.append(
            "IN-SAMPLE EVALUATION: this dataset is byte-identical to the training dataset. The model has already "
            "seen these rows, so these metrics are optimistic and say nothing about performance on new data."
        )
        limitations.append("In-sample evaluation: metrics overstate real-world performance.")
    if ds.meta["provenance"] == "synthetic":
        limitations.append(SYNTHETIC_EVAL_DISCLAIMER)
    if meta.get("data_provenance") == "synthetic" and ds.meta["provenance"] == "real":
        limitations.append(
            "The model was trained on synthetic data; poor performance on real observations is expected "
            "unless the generator matches reality."
        )

    required = [meta["target"]] + ([meta["time_column"]] if meta["task"] == "forecast" else list(meta["features"]))
    missing = [c for c in required if c not in ds.raw.columns]
    if missing:
        raise bad_request(
            "missing_columns",
            f"The evaluation dataset is missing required column(s): {', '.join(missing)}",
            {"missing": missing},
        )

    if meta["task"] == "forecast":
        rows, metrics, base = _evaluate_forecast(meta, art, ds, warnings)
    else:
        rows, metrics, base = _evaluate_tabular(meta, art, ds, warnings)

    limitations.append(
        f"Metrics are based on {rows} observed outcome(s)"
        + ("; fewer than 30 gives a very noisy estimate." if rows < 30 else ".")
    )
    return {
        "model_id": meta["id"],
        "dataset_id": ds.meta["id"],
        "dataset_provenance": ds.meta["provenance"],
        "rows_evaluated": rows,
        "metrics": metrics,
        "baseline_metrics": base,
        "warnings": warnings,
        "limitations": limitations,
    }


def _evaluate_tabular(meta, art, ds, warnings) -> tuple[int, dict, dict]:
    kinds = art["kinds"]
    target = meta["target"]
    if meta["task"] == "regression":
        y = validation.to_numeric(ds.raw[target])
    else:
        y = ds.raw[target].map(validation.normalize_label)
    keep = y.notna()
    if (~keep).any():
        warnings.append(f"Skipped {int((~keep).sum())} row(s) with a missing target value.")
    raw = ds.raw[keep].reset_index(drop=True)
    y = y[keep].reset_index(drop=True)
    if len(y) == 0:
        raise bad_request("no_rows", "The evaluation dataset has no rows with an observed target value.")
    X, failures = features.frame_from_raw(raw, kinds)
    if failures:
        warnings.append(
            "Values that could not be converted to the training type were treated as missing: "
            + ", ".join(f"{k} ({v})" for k, v in sorted(failures.items()))
        )
    n_missing = int(X.isna().any(axis=1).sum())
    if n_missing:
        warnings.append(f"{n_missing} row(s) had missing feature values that were imputed.")
    pipe = art["pipeline"]
    with _warnings.catch_warnings():
        _warnings.simplefilter("ignore")
        if meta["task"] == "regression":
            pred = pipe.predict(X)
            metrics = evaluation.regression_metrics(y, pred)
            w = art["conformal"]
            yt = np.asarray(y, dtype=float)
            metrics["coverage_80"] = evaluation.clean(np.mean(np.abs(yt - pred) <= w["80"]))
            metrics["coverage_95"] = evaluation.clean(np.mean(np.abs(yt - pred) <= w["95"]))
            base = evaluation.regression_metrics(y, np.full(len(y), art["train_mean"]))
        else:
            proba = pipe.predict_proba(X)
            classes = [str(c) for c in pipe.classes_]
            unseen = sorted(set(y.tolist()) - set(classes))
            if unseen:
                warnings.append(
                    "Labels never seen in training (always mispredicted; log loss not computed): " + ", ".join(unseen)
                )
            metrics = evaluation.classification_metrics(y, pipe.predict(X), proba, classes)
            prior = art["prior"]
            base = evaluation.classification_metrics(
                y,
                np.full(len(y), prior["majority"], dtype=object),
                np.tile(np.asarray(prior["probs"]), (len(y), 1)),
                prior["classes"],
            )
    return int(len(y)), metrics, base


def _evaluate_forecast(meta, art, ds, warnings) -> tuple[int, dict, dict]:
    times = validation.to_datetime(ds.raw[meta["time_column"]])
    y = validation.to_numeric(ds.raw[meta["target"]])
    df = pd.DataFrame({"time": times, "y": y}).dropna()
    if df.empty:
        raise bad_request("no_rows", "The evaluation dataset has no rows with both a time and a target value.")
    last_train = pd.Timestamp(art["times"][-1])
    before = df["time"] <= last_train
    if before.any():
        warnings.append(
            f"Ignored {int(before.sum())} row(s) at or before the end of the training series ({last_train.date()}); "
            "only future observations can evaluate a forecast."
        )
    future = df[~before].groupby("time", as_index=False)["y"].mean().sort_values("time")
    if future.empty:
        raise bad_request(
            "no_rows", "No observations fall after the end of the training series; nothing to compare against."
        )
    step = pd.Timedelta(art["step_ns"], unit="ns")
    max_h = 1000
    grid = forecasting.future_times(last_train, art["freq"], step, max_h)
    pos = {pd.Timestamp(t): i for i, t in enumerate(grid)}
    matched_idx, matched_y = [], []
    for t, v in zip(future["time"], future["y"]):
        key = pd.Timestamp(t)
        if key in pos:
            matched_idx.append(pos[key])
            matched_y.append(v)
    unmatched = len(future) - len(matched_idx)
    if unmatched:
        warnings.append(
            f"{unmatched} observation(s) did not align with the model's time grid "
            f"(frequency {art['freq'] or step}) or were beyond {max_h} steps, and were ignored."
        )
    if not matched_idx:
        raise bad_request("no_rows", "No observations aligned with the forecast time grid.")
    h = max(matched_idx) + 1
    fc = forecasting.forecast(art["y"], art["spec"], h)
    sel = np.asarray(matched_idx)
    actual = np.asarray(matched_y, dtype=float)
    metrics = evaluation.forecast_metrics(actual, fc["mean"][sel])
    metrics.update(_interval_coverage(actual, {k: v[sel] for k, v in fc.items()}))
    naive = forecasting.forecast(art["y"], {"method": "naive"}, h)["mean"][sel]
    base = evaluation.forecast_metrics(actual, naive)
    period = art.get("period")
    if period and len(art["y"]) > period:
        sn = forecasting.forecast(art["y"], {"method": "seasonal_naive", "period": period}, h)["mean"][sel]
        base.update({f"seasonal_naive_{k}": v for k, v in evaluation.forecast_metrics(actual, sn).items() if k != "n"})
    return int(len(actual)), metrics, base
