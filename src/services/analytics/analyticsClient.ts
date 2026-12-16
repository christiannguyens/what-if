/**
 * Typed client for the FastAPI analytics service (analytics/). Mirrors
 * analytics/app/schemas.py. All calls time out and surface structured errors.
 */
const raw = import.meta.env;

/**
 * Base URL of the analytics service: VITE_ANALYTICS_URL, or
 * http://localhost:8000 during local development. A production build without
 * VITE_ANALYTICS_URL has no analytics service (null), rather than probing the
 * visitor's own machine.
 */
export function analyticsBaseUrl(): string | null {
  const configured = (raw.VITE_ANALYTICS_URL as string | undefined)?.trim();
  if (configured) return configured.replace(/\/$/, "");
  return raw.DEV ? "http://localhost:8000" : null;
}

/** True when the service runs on this machine (so setup instructions apply). */
export function analyticsIsLocal(): boolean {
  const base = analyticsBaseUrl();
  if (!base) return false;
  try {
    const host = new URL(base).hostname;
    return host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]";
  } catch {
    return false;
  }
}

export type DataProvenance = "real" | "synthetic";
export type Task = "regression" | "classification" | "forecast";
export type MetricDict = Record<string, number | null>;

export const ALGORITHMS: Record<Task, Array<{ value: string; label: string }>> = {
  regression: [
    { value: "linear", label: "Linear regression" },
    { value: "ridge", label: "Ridge regression" },
    { value: "random_forest", label: "Random forest" },
    { value: "gradient_boosting", label: "Gradient boosting" },
  ],
  classification: [
    { value: "logistic", label: "Logistic regression" },
    { value: "random_forest", label: "Random forest" },
    { value: "gradient_boosting", label: "Gradient boosting" },
  ],
  forecast: [
    { value: "naive", label: "Naive (last value)" },
    { value: "seasonal_naive", label: "Seasonal naive" },
    { value: "ets", label: "Exponential smoothing (ETS)" },
    { value: "arima", label: "ARIMA" },
  ],
};

export interface Health {
  status: "ok";
  version: string;
  datasets: number;
  models: number;
  libraries: Record<string, string>;
  /** "ephemeral" when the host deletes uploads and models on restart. Absent on older servers. */
  storage?: "persistent" | "ephemeral";
}

export interface ColumnProfile {
  name: string;
  dtype: "numeric" | "integer" | "boolean" | "datetime" | "categorical" | "text";
  missing: number;
  missing_pct: number;
  unique: number;
  example: string | null;
  min: number | null;
  max: number | null;
  mean: number | null;
}

export interface DatasetIssue {
  severity: "info" | "warning" | "error";
  column: string | null;
  code: string;
  message: string;
  count: number | null;
}

export interface DatasetSummary {
  id: string;
  name: string;
  provenance: DataProvenance;
  source: string;
  notes: string | null;
  filename: string;
  sha256: string;
  rows: number;
  columns: ColumnProfile[];
  issues: DatasetIssue[];
  created_at: string;
  is_sample: boolean;
}

export interface DatasetDetail extends DatasetSummary {
  preview: Array<Record<string, unknown>>;
}

export interface ForecastPoint {
  time: string;
  mean: number | null;
  lower_80: number | null;
  upper_80: number | null;
  lower_95: number | null;
  upper_95: number | null;
}

export interface ModelRecord {
  id: string;
  name: string;
  version: number;
  task: Task;
  algorithm: string;
  target: string;
  /** Unit of the target as recorded at training (e.g. "USD", "months"), when known. */
  target_unit?: string | null;
  features: string[];
  time_column: string | null;
  dataset_id: string;
  dataset_name: string;
  data_provenance: DataProvenance;
  created_at: string;
  split: { train: number; validation: number; test: number; strategy: "random" | "time" };
  metrics: { validation: MetricDict; test: MetricDict };
  baseline_metrics: { validation: MetricDict; test: MetricDict };
  beats_baseline: boolean;
  warnings: string[];
  limitations: string[];
  forecast: { horizon: number; points: ForecastPoint[] } | null;
  baseline?: string | null;
  comparison?: BaselineComparison | null;
  /** 95% bootstrap intervals for test metrics. */
  metric_ci?: { test?: Record<string, [number | null, number | null]> } | null;
  /** Models with the same split_id were scored on exactly the same test rows. */
  split_id?: string | null;
  duplicate_rows?: number | null;
  feature_types?: Record<string, string>;
  feature_categories?: Record<string, string[]>;
  interval_widening?: Record<string, number> | null;
  /** How forecast intervals were calibrated: rolling origins over train + validation, or one validation window. */
  interval_calibration?: { method: string; origins: number; errors: number; horizon: number } | null;
}

export interface BaselineComparison {
  metric: string;
  model_value: number | null;
  baseline_value: number | null;
  baseline: string;
  difference: number | null;
  ci_low: number | null;
  ci_high: number | null;
  level: number;
  n: number;
  n_boot: number;
  method: string;
  verdict: "better" | "inconclusive" | "worse";
  note: string | null;
}

export interface TrainRequest {
  dataset_id: string;
  task: Task;
  target: string;
  features: string[];
  time_column: string | null;
  algorithm: string;
  name: string | null;
  seed: number;
  split: { validation: number; test: number; strategy: "random" | "time" };
  horizon: number;
  seasonal_period: number | null;
  target_unit?: string | null;
}

export interface Prediction {
  value: number | string;
  lower_80: number | null;
  upper_80: number | null;
  lower_95: number | null;
  upper_95: number | null;
  probabilities: Record<string, number> | null;
}

export interface PredictResponse {
  model_id: string;
  version: number;
  predictions: Prediction[];
  warnings: string[];
}

export interface EvaluateResponse {
  model_id: string;
  dataset_id: string;
  dataset_provenance: DataProvenance;
  rows_evaluated: number;
  rows_excluded_in_training?: number;
  comparison?: BaselineComparison | null;
  metrics: MetricDict;
  baseline_metrics: MetricDict;
  warnings: string[];
  limitations: string[];
}

export class AnalyticsError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status: number | null,
    readonly details: unknown = null,
  ) {
    super(message);
    this.name = "AnalyticsError";
  }
}

async function request<T>(path: string, init: RequestInit & { timeoutMs?: number } = {}): Promise<T> {
  const controller = new AbortController();
  const base = analyticsBaseUrl();
  if (!base) throw new AnalyticsError("not_configured", "No analytics service is configured for this deployment.", null);
  const timer = setTimeout(() => controller.abort(), init.timeoutMs ?? 60_000);
  let res: Response;
  try {
    res = await fetch(`${base}${path}`, { ...init, signal: controller.signal });
  } catch {
    if (controller.signal.aborted) throw new AnalyticsError("timeout", "The analytics service took too long to respond.", null);
    throw new AnalyticsError("offline", "The analytics service is not reachable.", null);
  } finally {
    clearTimeout(timer);
  }
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    /* non-JSON */
  }
  if (!res.ok) {
    const err = (body as { error?: { code?: string; message?: string; details?: unknown } } | null)?.error;
    throw new AnalyticsError(err?.code ?? `http_${res.status}`, err?.message ?? `Request failed (${res.status}).`, res.status, err?.details ?? null);
  }
  return body as T;
}

const json = (body: unknown): RequestInit => ({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

export const analytics = {
  /**
   * A hosted service on a free plan may be asleep; waking it can take about a
   * minute, so remote health checks wait longer than local ones.
   */
  health: (timeoutMs = analyticsIsLocal() ? 4000 : 75_000) => request<Health>("/health", { timeoutMs }),
  listDatasets: () => request<{ datasets: DatasetSummary[] }>("/datasets").then((r) => r.datasets),
  getDataset: (id: string) => request<DatasetDetail>(`/datasets/${encodeURIComponent(id)}`),
  deleteDataset: (id: string) => request<{ id: string; deleted: boolean }>(`/datasets/${encodeURIComponent(id)}`, { method: "DELETE" }),
  uploadDataset: (form: { file: File; name: string; provenance: DataProvenance; source: string; notes?: string }) => {
    const fd = new FormData();
    fd.append("file", form.file);
    fd.append("name", form.name);
    fd.append("provenance", form.provenance);
    fd.append("source", form.source);
    if (form.notes) fd.append("notes", form.notes);
    return request<DatasetSummary>("/datasets", { method: "POST", body: fd });
  },
  listModels: () => request<{ models: ModelRecord[] }>("/models").then((r) => r.models),
  train: (req: TrainRequest) => request<ModelRecord>("/models/train", { ...json(req), timeoutMs: 180_000 }),
  deleteModel: (id: string) => request<{ id: string; deleted: boolean }>(`/models/${encodeURIComponent(id)}`, { method: "DELETE" }),
  predict: (id: string, rows: Array<Record<string, unknown>>) => request<PredictResponse>(`/models/${encodeURIComponent(id)}/predict`, json({ rows })),
  forecast: (id: string, horizon: number) => request<{ model_id: string; points: ForecastPoint[] }>(`/models/${encodeURIComponent(id)}/forecast`, json({ horizon })),
  evaluate: (id: string, datasetId: string) => request<EvaluateResponse>(`/models/${encodeURIComponent(id)}/evaluate`, json({ dataset_id: datasetId })),
};

/** Human labels for metric keys. */
export const METRIC_LABELS: Record<string, { label: string; better: "lower" | "higher"; percent?: boolean }> = {
  mae: { label: "MAE", better: "lower" },
  rmse: { label: "RMSE", better: "lower" },
  r2: { label: "R²", better: "higher" },
  mape: { label: "MAPE", better: "lower", percent: true },
  accuracy: { label: "Accuracy", better: "higher" },
  f1_macro: { label: "Macro F1", better: "higher" },
  macro_f1: { label: "Macro F1", better: "higher" },
  f1: { label: "F1", better: "higher" },
  log_loss: { label: "Log loss", better: "lower" },
  coverage_80: { label: "80% interval coverage", better: "higher" },
  coverage_95: { label: "95% interval coverage", better: "higher" },
};
