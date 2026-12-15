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
.venv/bin/pip install -r requirements.txt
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
* A byte-identical copy of a synthetic dataset cannot be re-uploaded as `real`
  (`provenance_conflict`).
* Every dataset stores the sha256 of the exact uploaded bytes; models record the training
  dataset's id, sha256 and provenance.
* Models trained on synthetic data always carry the limitation
  *"Trained and evaluated on synthetic data. These metrics describe fit to generated data,
  not real-world accuracy."* and their predictions carry a warning that they are illustrative.
* No historical data is fabricated anywhere in this service.

## Leakage-prevention design

1. Rows with a missing target are dropped (and counted in `warnings`).
2. The data are **split first** into train / validation / test.
   * `random`: seeded permutation (stratified by class for classification).
   * `time`: stable sort by time, earliest block = train, then validation, then test; no shuffling.
     Chosen automatically whenever a `time_column` is given, and always for forecasts.
3. All preprocessing (median / most-frequent imputation, standard scaling, one-hot encoding with
   unknown categories ignored) lives inside an sklearn `Pipeline` that is fitted on the
   **training split only**; validation, test and prediction rows only pass through `transform`.
4. Suspected leakage is **reported, not silently fixed**: any feature that is an exact copy of
   the target, or has |Pearson correlation| > 0.98 with it on the training split, produces a
   warning.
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
* `beats_baseline`: regression — test MAE < baseline test MAE; classification — test accuracy >
  baseline test accuracy; forecast — test MAE < the best applicable baseline test MAE (a naive
  model cannot beat itself, so it is always `false`).
* Training is deterministic for a given request (seeded splits and estimators, single-threaded
  forests): the same request reproduces identical metrics.
* `POST /models/{id}/evaluate` scores a trained model on a separate dataset of observed outcomes,
  with the stored training baseline. Using the training file itself (same sha256) is flagged as
  `IN-SAMPLE EVALUATION`. Forecasts are compared only to observations after the end of the
  training series that fall on the model's time grid.

## Uncertainty

* **Regression**: split-conformal prediction intervals. The model is fitted on train; the
  absolute residuals on the validation split give the `ceil((n+1)·level)`-th order statistic as
  the half-width for 80% and 95% intervals. Coverage is marginal and assumes exchangeability; if
  the validation split is too small for the finite-sample guarantee, the largest residual is used
  and a warning is emitted. Test-set coverage is reported as `coverage_80`/`coverage_95`.
* **Classification**: class probabilities from `predict_proba` (not recalibrated).
* **Forecast**: ETS and ARIMA use statsmodels' model-based prediction intervals; naive and seasonal
  naive use residual-based normal intervals (σ·√h, and σ·√(⌊(h−1)/m⌋+1) for seasonal naive).

## Model versioning

Models are grouped by `name` (default `"{dataset name} · {target} · {algorithm}"`). Each training
run with the same name creates a new version (v1, v2, …); versions are never overwritten. Each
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
* joblib artifacts must be loaded with compatible library versions (recorded in metadata);
  never load model files from untrusted sources.

## Remaining work

* Authentication / per-user storage and a real database for metadata.
* Background job queue for long trainings; progress reporting.
* Cross-validation and wider hyper-parameter search; probability calibration; adaptive
  (normalized / quantile) conformal intervals; conformal intervals for forecasts.
* Exogenous regressors and gap handling for forecasts; holiday effects.
* Dataset versioning / lineage between uploads; schema checks between training and evaluation sets.
* Drift monitoring when evaluating models on new real-world data.
