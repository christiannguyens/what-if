# WHAT IF? analytics service

A self-contained FastAPI service that imports and validates historical datasets,
trains and evaluates simple statistical / machine-learning models, serves
predictions with uncertainty, and keeps a versioned record of every model.

Stack: FastAPI, pydantic v2, pandas, numpy, scikit-learn, statsmodels, joblib.
No deep learning, no paid services, no network calls at runtime.

## Setup

```bash
cd analytics
python3 -m venv .venv
.venv/bin/pip install -r requirements.lock   # exact tested versions (ranges: requirements.txt)
```

## Run

```bash
cd analytics
.venv/bin/uvicorn app.main:app --reload --port 8000
# interactive docs: http://localhost:8000/docs
```

Tests:

```bash
cd analytics
.venv/bin/python -m pytest -q
```

Regenerate the synthetic sample data (deterministic):

```bash
.venv/bin/python sample_data/generate_synthetic.py
```

### Environment variables

| Variable | Default | Meaning |
| --- | --- | --- |
| `ANALYTICS_DATA_DIR` | `analytics/storage` | Where uploaded datasets and trained models are stored (gitignored). |
| `ANALYTICS_CORS_ORIGINS` | *(empty)* | Extra comma-separated CORS origins. The dev server (`localhost:5173`) and `vite preview` (`localhost:4173`), on both `localhost` and `127.0.0.1`, are allowed unless `ANALYTICS_CORS_INCLUDE_LOCALHOST=false`. |
| `ANALYTICS_CORS_ORIGIN_REGEX` | *(empty)* | Optional regex an origin must fully match to be allowed (e.g. Vercel preview URLs). |
| `ANALYTICS_CORS_INCLUDE_LOCALHOST` | `true` | `false` drops the localhost development origins (for public deployments). |
| `ANALYTICS_ENFORCE_ORIGIN` | `false` | `true` rejects POST/PUT/PATCH/DELETE requests whose `Origin` is not allowed (403). CORS alone does not stop a foreign page from *sending* a multipart upload. |
| `ANALYTICS_EPHEMERAL_STORAGE` | `false` | `true` makes `/health` report `"storage": "ephemeral"` so the app warns that uploads are temporary (free hosting without a disk). |

## Endpoints

All error responses (4xx/5xx), including request-validation errors (422), have the body
`{"error": {"code": str, "message": str, "details": any | null}}`.

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/health` | Status, version, counts, library versions |
| POST | `/datasets` | Upload a CSV (multipart: `file`, `name`, `provenance` = `real`\|`synthetic`, `source`, optional `notes`) → `DatasetSummary` (201) |
| GET | `/datasets` | `{"datasets": [DatasetSummary]}` |
| GET | `/datasets/{id}` | `DatasetSummary` + `preview` (first 20 rows) |
| DELETE | `/datasets/{id}` | Delete an uploaded dataset (samples → 403 `sample_protected`) → `{"id", "deleted": true}` |
| POST | `/models/train` | Train a model → `ModelRecord` (201) |
| GET | `/models` | `{"models": [ModelRecord]}`, newest first |
| GET | `/models/{id}` | `ModelRecord` |
| POST | `/models/{id}/predict` | `{"rows": [{feature: value}]}` (1–1000 rows), regression/classification only |
| POST | `/models/{id}/forecast` | `{"horizon": 1..120}`, forecast models only |
| POST | `/models/{id}/evaluate` | `{"dataset_id"}` – score a model against a separate dataset of observed outcomes |
| DELETE | `/models/{id}` | Delete one model version → `{"id", "deleted": true}` |

Common error codes: `validation_error` (422), `invalid_rows` (422, predict input),
`not_found` (404), `sample_protected` (403), `unsupported_file_type` (415),
`file_too_large` / `too_many_rows` / `too_many_columns` (413), and 400s such as
`not_csv`, `empty_file`, `no_data_rows`, `missing_header`, `single_column`,
`provenance_conflict`, `unknown_column`, `empty_column`, `invalid_target`,
`invalid_time_column`, `insufficient_rows`, `seasonal_period_required`, `fit_failed`,
`use_forecast`, `not_forecast_model`, `missing_columns`, `no_rows`.
Request-shape problems are 422; checks that need the dataset contents (unknown columns,
too few rows, bad target) are 400.

Notes on fields:

* `columns[].missing_pct` is a percentage (0–100). `min`/`max`/`mean` are set for
  numeric, integer and boolean columns (boolean mean = share of true/1).
* Column `dtype` is one of `numeric`, `integer`, `boolean`, `datetime`, `categorical`, `text`
  (a fully empty column is reported as `text` with an `empty_column` error issue).
  Columns containing only 0/1 are inferred as `boolean`.
* Every metric dict also contains `n` (row count, integer). Regression and forecast **test**
  metrics include `coverage_80` / `coverage_95` (empirical interval coverage); forecast
  validation metrics include them too. Forecast `baseline_metrics` contain the naive
  baseline as `mae`/`rmse`/`mape` plus, when a seasonal period is known,
  `seasonal_naive_mae`/`seasonal_naive_rmse`/`seasonal_naive_mape`.
* `mape` is a percentage computed over non-zero actual values only (`null` if all are zero).
* Classification labels are strings (`"0"`, `"1"`, `"yes"`…); numeric labels are normalised
  (`1.0` → `"1"`). Prediction `value` is the label string for classification and a number
  for regression.
* Forecast point `time` is `YYYY-MM-DD` when timestamps are at midnight, otherwise ISO-8601.

## Data provenance policy

* Every dataset must be declared `real` or `synthetic` at upload, with a free-text `source`.
  The service never infers or upgrades provenance.
* Bundled sample files are generated by `sample_data/generate_synthetic.py` (seeded, formulas
  documented in the script and `MANIFEST.json`), are named `synthetic_*.csv`, are registered
  at startup as `provenance: "synthetic"`, `is_sample: true` (idempotent by sha256), and cannot
  be deleted through the API.
* Data copied from a synthetic dataset cannot be re-uploaded as `real` (`provenance_conflict`).
  The check uses row fingerprints (normalized values, ignoring column names and order), so a
  trailing newline, CRLF line endings, a removed row or a renamed column do not get around it.
  Half or more of the rows matching a synthetic dataset is refused; 10% or more is flagged.
* Every dataset stores the sha256 of the exact uploaded bytes; models record the training
  dataset's id, sha256 and provenance.
* Dates written like `01/02/2024` are read in one day/month order per column (never row by
  row); a column where no part exceeds 12 is flagged as ambiguous. Columns that look like
  formatted numbers (`$1,200`, `1,5`) are flagged instead of silently becoming categories.
* Models trained on synthetic data always carry the limitation
  *"Trained and evaluated on synthetic data. These metrics describe fit to generated data,
  not real-world accuracy."* and their predictions carry a warning that they are illustrative.
* No historical data is fabricated anywhere in this service.

## Leakage-prevention design

1. Rows with a missing target are dropped (and counted in `warnings`).
2. The data are **split first** into train / validation / test.
   * `random`: seeded permutation (stratified by class for classification). Rows that repeat
     another row's features and target are kept together in one split, so a test row never
     has a copy in training; the duplicate count is reported in `duplicate_rows` and `warnings`.
   * `time`: stable sort by time, earliest block = train, then validation, then test; no shuffling.
     Chosen automatically whenever a `time_column` is given, and always for forecasts.
3. All preprocessing (median / most-frequent imputation, standard scaling, one-hot encoding with
   unknown categories ignored) lives inside an sklearn `Pipeline` that is fitted on the
   **training split only**; validation, test and prediction rows only pass through `transform`.
4. Suspected leakage is **reported, not silently fixed**: a feature that is an exact copy of
   the target, has |Pearson| or |rank| correlation > 0.98 with it on the training split, or on
   its own predicts the validation target almost perfectly (a small tree per feature: catches a
   re-encoded class label) produces a warning.
5. Other feature warnings: identifier-like columns, constant columns, free-text columns,
   mostly-missing columns, datetime features (converted to days since 1970-01-01).

## Evaluation methodology

* **Validation is for selection**: each algorithm has a small grid of candidate settings
  (e.g. ridge alpha, logistic C, forest leaf size, ARIMA orders, ETS trend/seasonal options).
  Every candidate is fitted on train and scored on validation (regression: MAE;
  classification: log loss; forecast: MAE of a multi-step forecast over the validation window).
* **Test is evaluated once**, after selection, with the selected model only. Test metrics are
  the headline numbers. For forecasts the selected configuration is re-fitted on
  train+validation and forecasts the test window.
* **Baselines are always reported** for validation and test:
  regression → mean of the training target; classification → majority class of the training
  split (log loss uses training class frequencies); forecast → naive last value (and seasonal
  naive if a period is known).
* `comparison` gives a three-way verdict, `better` / `inconclusive` / `worse`, from a paired
  bootstrap 95% interval of the mean per-row loss difference on the test set (absolute error
  for regression and forecasts, log loss for classification; a moving-block bootstrap for
  forecasts). `beats_baseline` is true only for `better`. A point comparison on a few dozen
  rows called pure noise "better" 20–40% of the time; the interval does not.
* `metric_ci.test` holds 95% bootstrap intervals for the test metrics. `split_id` identifies
  the exact test rows: compare metrics across models only when it matches.
* Training is deterministic for a given request (seeded splits and estimators, single-threaded
  forests): the same request reproduces identical metrics.
* `POST /models/{id}/evaluate` scores a trained model on a separate dataset of observed outcomes,
  with the stored training baseline. Rows the model was trained on are found by row
  fingerprint and excluded (`rows_excluded_in_training`), however the file is encoded.
  Features more than 20% missing or unusable, inputs mostly outside the training range, and a
  target on a different scale are flagged. Forecasts are compared only to observations after
  the end of the training series that fall on the model's time grid.

## Uncertainty

* **Regression**: split-conformal prediction intervals. The model is fitted on train; the
  absolute residuals on the validation split give the `ceil((n+1)·level)`-th order statistic as
  the half-width for 80% and 95% intervals. Coverage is marginal and assumes exchangeability; if
  the validation split is too small for the finite-sample guarantee, the largest residual is used
  and a warning is emitted. Test-set coverage is reported as `coverage_80`/`coverage_95`.
* **Classification**: class probabilities from `predict_proba` (not recalibrated).
* **Forecast**: ETS and ARIMA use statsmodels' model-based prediction intervals; naive and seasonal
  naive use residual-based normal intervals (σ·√h, and σ·√(⌊(h−1)/m⌋+1) for seasonal naive).
  Model selection makes these intervals too narrow, so they are calibrated on **rolling
  origins**: the selected configuration is refitted at up to 8 evenly spaced points in the
  train + validation data (never the test window), each forecasting as many steps as the
  validation window, and the intervals are widened (never narrowed) until they would have
  covered those pooled errors at their nominal rates (`interval_widening`; how it was done is in
  `interval_calibration`). If fewer than 2 origins fit, the validation window alone is used.
  With no `seasonal_period`, ETS and ARIMA also try the period implied by the data's
  frequency (e.g. 12 for monthly).
  In a simulation of 60 monthly series per type (72 points; 40 for "short"), test-window
  80% coverage moved as follows, ETS / ARIMA. Before is one validation window; after is rolling origins.

  | Series | Before | After |
  |---|---|---|
  | Trend that drifts (local linear trend) | 0.70 / 0.74 | 0.80 / 0.77 |
  | Trend break late in the series | 0.69 / 0.77 | 0.78 / 0.77 |
  | Short (40 points, AR noise) | 0.66 / 0.67 | 0.74 / 0.77 |
  | Random walk with drift | 0.80 / 0.78 | 0.89 / 0.86 |
  | Heavy-tailed noise (t₃) | 0.78 / 0.84 | 0.83 / 0.84 |
  | Trend, seasonality, AR(1) noise | 0.81 / 0.79 | 0.89 / 0.84 |

  Under-coverage shrinks but does not vanish when the series changes behaviour; well-behaved
  series are now somewhat over-covered, the cost of never narrowing. These are simulated
  series, not a guarantee for real data.
* Prediction intervals hold **on average** across cases, not for each individual case.

## Model versioning

Models are grouped by `name` and `task` (default name `"{dataset name} · {target} · {algorithm}"`).
Each training run in a family creates a new version (v1, v2, …); versions are never overwritten,
and a deleted version's number is never reused (`storage/models/_versions.json`). The target's
unit (`target_unit`, e.g. `USD`) and each categorical feature's known values are recorded. Each
version is stored in `storage/models/<id>/` as `model.joblib` plus `metadata.json` (id, name,
version, task, algorithm, target, features, feature types, time column, dataset id / sha256 /
provenance, selected params and candidate grid, seed, full request, split sizes, metrics,
baseline metrics, warnings, limitations, library versions, created_at).

## Limitations

* Small, classical model families only (linear/ridge/logistic, random forest, gradient boosting,
  naive/seasonal naive/ETS/ARIMA); hyper-parameter grids are deliberately tiny.
* Forecasting is univariate (no exogenous regressors) and assumes evenly spaced observations;
  missing periods are dropped rather than imputed.
* Conformal intervals have constant width (not adaptive to input difficulty) and assume
  exchangeability, which time-ordered data may violate.
* Classification probabilities are not calibrated; class imbalance is not re-weighted.
* Associations are not causal effects; "what-if" changes to inputs are not interventions.
* Storage is a local folder with a process-level lock: single-instance use only, no auth.
* Uploads are parsed in memory (10 MB / 200k rows / 200 columns limits).
* joblib artifacts must be loaded with compatible library versions (recorded in metadata;
  predictions and evaluations warn when scikit-learn or statsmodels has changed). Install the
  pinned versions from `requirements.lock`. Never load model files from untrusted sources.
* Resource bounds: one training job at a time (others get `429 busy`), a 60-second budget
  after which remaining candidates are skipped, forests on large data use capped bootstrap
  samples, and models over 50 MB or storage over 500 MB are refused
  (`ANALYTICS_MAX_CONCURRENT_TRAINING`, `ANALYTICS_TRAIN_TIME_BUDGET_SECONDS`,
  `ANALYTICS_MAX_MODEL_MB`, `ANALYTICS_MAX_STORAGE_MB`). A job that has started still runs to
  completion if the client gives up.

## Remaining work

* Authentication / per-user storage and a real database for metadata.
* A real background job queue with cancellation for long trainings; progress reporting.
* Cross-validation and wider hyper-parameter search; probability calibration; adaptive
  (normalized / quantile) conformal intervals; conformal intervals for forecasts.
* Exogenous regressors and gap handling for forecasts; holiday effects.
* Dataset versioning / lineage between uploads.
* Drift monitoring when evaluating models on new real-world data.
