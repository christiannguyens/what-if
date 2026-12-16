"""Pydantic v2 request/response models. Field names are the public API contract."""

from __future__ import annotations

from typing import Any, Literal, Optional, Union

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

Provenance = Literal["real", "synthetic"]
Severity = Literal["info", "warning", "error"]
ColumnDType = Literal["numeric", "integer", "boolean", "datetime", "categorical", "text"]
Task = Literal["regression", "classification", "forecast"]
SplitStrategy = Literal["random", "time"]

ALGORITHMS: dict[str, tuple[str, ...]] = {
    "regression": ("linear", "ridge", "random_forest", "gradient_boosting"),
    "classification": ("logistic", "random_forest", "gradient_boosting"),
    "forecast": ("naive", "seasonal_naive", "ets", "arima"),
}

# Metric values are floats, except "n" (row count) which is an int.
MetricDict = dict[str, Optional[Union[int, float]]]


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


# --------------------------------------------------------------------------- errors


class ErrorInfo(BaseModel):
    code: str
    message: str
    details: Any = None


class ErrorResponse(BaseModel):
    error: ErrorInfo


# --------------------------------------------------------------------------- health


class HealthResponse(BaseModel):
    status: Literal["ok"]
    version: str
    datasets: int
    models: int
    libraries: dict[str, str]
    storage: Literal["persistent", "ephemeral"] = "persistent"


# --------------------------------------------------------------------------- datasets


class ColumnProfile(BaseModel):
    name: str
    dtype: ColumnDType
    missing: int
    missing_pct: float = Field(description="Percentage 0-100 of rows where the value is missing.")
    unique: int
    example: Optional[str] = None
    min: Optional[float] = None
    max: Optional[float] = None
    mean: Optional[float] = None


class DatasetIssue(BaseModel):
    severity: Severity
    column: Optional[str] = None
    code: str
    message: str
    count: Optional[int] = None


class DatasetSummary(BaseModel):
    id: str
    name: str
    provenance: Provenance
    source: str
    notes: Optional[str] = None
    filename: str
    sha256: str
    rows: int
    columns: list[ColumnProfile]
    issues: list[DatasetIssue]
    created_at: str
    is_sample: bool


class DatasetDetail(DatasetSummary):
    preview: list[dict[str, Any]]


class DatasetList(BaseModel):
    datasets: list[DatasetSummary]


class DeletedResponse(BaseModel):
    id: str
    deleted: bool


# --------------------------------------------------------------------------- models


class SplitConfig(StrictModel):
    validation: float = Field(0.15, gt=0.0, lt=0.5)
    test: float = Field(0.15, gt=0.0, lt=0.5)
    strategy: SplitStrategy = "random"

    @model_validator(mode="after")
    def _check_sum(self) -> "SplitConfig":
        if self.validation + self.test > 0.6:
            raise ValueError("validation + test fractions must be <= 0.6 so enough rows remain for training")
        return self


class TrainRequest(StrictModel):
    dataset_id: str = Field(min_length=1, max_length=100)
    task: Task
    target: str = Field(min_length=1, max_length=500)
    features: list[str] = Field(default_factory=list, max_length=200)
    time_column: Optional[str] = Field(None, min_length=1, max_length=500)
    algorithm: str
    name: Optional[str] = Field(None, min_length=1, max_length=200)
    seed: int = Field(42, ge=0, le=2**32 - 1)
    split: SplitConfig = Field(default_factory=SplitConfig)
    horizon: int = Field(12, ge=1, le=120)
    seasonal_period: Optional[int] = Field(None, ge=2, le=366)
    # Unit of the target, e.g. "USD" or "months", recorded so predictions are
    # not linked into a scenario in the wrong unit.
    target_unit: Optional[str] = Field(None, max_length=40)

    @field_validator("name")
    @classmethod
    def _strip_name(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return v
        v = v.strip()
        if not v:
            raise ValueError("name must not be blank")
        return v

    @model_validator(mode="after")
    def _check_combo(self) -> "TrainRequest":
        allowed = ALGORITHMS[self.task]
        if self.algorithm not in allowed:
            raise ValueError(
                f"algorithm '{self.algorithm}' is not valid for task '{self.task}'; "
                f"choose one of: {', '.join(allowed)}"
            )
        if self.task == "forecast":
            if not self.time_column:
                raise ValueError("time_column is required for forecast models")
            if self.time_column == self.target:
                raise ValueError("time_column must differ from target")
        else:
            if not self.features:
                raise ValueError("features must contain at least one column for regression/classification")
            if len(set(self.features)) != len(self.features):
                raise ValueError("features must not contain duplicates")
            if self.target in self.features:
                raise ValueError("target must not be listed in features")
        return self


class SplitSizes(BaseModel):
    train: int
    validation: int
    test: int
    strategy: SplitStrategy


class SplitMetrics(BaseModel):
    validation: MetricDict
    test: MetricDict


class ForecastPoint(BaseModel):
    time: str
    mean: Optional[float]
    lower_80: Optional[float]
    upper_80: Optional[float]
    lower_95: Optional[float]
    upper_95: Optional[float]


class ForecastBlock(BaseModel):
    horizon: int
    points: list[ForecastPoint]


class BaselineComparison(BaseModel):
    """Model vs baseline on the test set, with a paired bootstrap interval."""

    metric: str
    model_value: Optional[float] = None
    baseline_value: Optional[float] = None
    baseline: str
    # Mean per-row loss reduction (baseline − model); positive = model better.
    difference: Optional[float] = None
    ci_low: Optional[float] = None
    ci_high: Optional[float] = None
    level: float
    n: int
    n_boot: int
    method: str
    verdict: Literal["better", "inconclusive", "worse"]
    note: Optional[str] = None


class ModelRecord(BaseModel):
    id: str
    name: str
    version: int
    task: Task
    algorithm: str
    target: str
    features: list[str]
    time_column: Optional[str]
    dataset_id: str
    dataset_name: str
    data_provenance: Provenance
    created_at: str
    split: SplitSizes
    metrics: SplitMetrics
    baseline_metrics: SplitMetrics
    beats_baseline: bool
    warnings: list[str]
    limitations: list[str]
    forecast: Optional[ForecastBlock] = None
    target_unit: Optional[str] = None
    baseline: Optional[str] = None
    comparison: Optional[BaselineComparison] = None
    # 95% bootstrap intervals for test metrics: {"test": {"mae": [lo, hi], ...}}
    metric_ci: Optional[dict[str, dict[str, list[Optional[float]]]]] = None
    # Models with the same split_id were scored on exactly the same test rows.
    split_id: Optional[str] = None
    duplicate_rows: Optional[int] = None
    feature_types: dict[str, str] = Field(default_factory=dict)
    # Known values of each categorical feature (for prediction forms).
    feature_categories: dict[str, list[str]] = Field(default_factory=dict)
    interval_widening: Optional[dict[str, float]] = None
    interval_calibration: Optional[dict[str, Any]] = None


class ModelList(BaseModel):
    models: list[ModelRecord]


class PredictRequest(StrictModel):
    rows: list[dict[str, Any]] = Field(min_length=1, max_length=1000)


class Prediction(BaseModel):
    value: Union[float, str]
    lower_80: Optional[float] = None
    upper_80: Optional[float] = None
    lower_95: Optional[float] = None
    upper_95: Optional[float] = None
    probabilities: Optional[dict[str, float]] = None


class PredictResponse(BaseModel):
    model_id: str
    version: int
    predictions: list[Prediction]
    warnings: list[str]


class ForecastRequest(StrictModel):
    horizon: int = Field(ge=1, le=120)


class ForecastResponse(BaseModel):
    model_id: str
    points: list[ForecastPoint]


class EvaluateRequest(StrictModel):
    dataset_id: str = Field(min_length=1, max_length=100)


class EvaluateResponse(BaseModel):
    model_id: str
    dataset_id: str
    dataset_provenance: Provenance
    rows_evaluated: int
    metrics: MetricDict
    baseline_metrics: MetricDict
    warnings: list[str]
    limitations: list[str]
    # Rows dropped because the model was trained on them.
    rows_excluded_in_training: int = 0
    comparison: Optional[BaselineComparison] = None
