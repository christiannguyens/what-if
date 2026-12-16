import { useEffect, useMemo, useState } from "react";
import { Term } from "../../components/ui/Term";
import { AlertTriangle, ArrowRightLeft, CheckCircle2, Trash2, XCircle } from "lucide-react";
import { Area, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { analytics, AnalyticsError, METRIC_LABELS, type BaselineComparison, type DatasetSummary, type EvaluateResponse, type MetricDict, type ModelRecord, type PredictResponse } from "../../services/analytics/analyticsClient";
import { Button, IconButton } from "../../components/ui/Button";
import { Badge, Callout, EmptyState, Panel } from "../../components/ui/Display";
import { Input, Select } from "../../components/ui/Form";
import { ConfirmDialog, Dialog } from "../../components/ui/Overlay";
import { useToast } from "../../components/ui/Toast";
import { AXIS, ChartTooltip } from "../../components/charts/common";
import { ProvenanceTag } from "./DatasetsPanel";
import { useSimulations } from "../../state/SimulationsProvider";
import { applyModelEstimate, applyModelRating, defaultModelConfidence, linkableCriteria, modelQuantilePoints, probabilityToRating } from "../../engine/modelLink";
import type { Level } from "../../types/domain";
import { relativeTime } from "../../lib/format";
import { cn } from "../../lib/cn";
import { forecastAxis } from "../../lib/forecastAxis";
import { percentileLabel } from "../../engine/montecarlo/random";


function metricRows(m: MetricDict, b: MetricDict | undefined) {
  return Object.keys(METRIC_LABELS)
    .filter((k) => k in m && m[k] != null)
    .map((k) => ({ key: k, ...METRIC_LABELS[k], value: m[k] as number, baseline: b?.[k] ?? null }));
}

function fmtMetric(v: number | null, percent?: boolean) {
  if (v == null) return "—";
  if (percent) return `${v.toFixed(1)}%`;
  const a = Math.abs(v);
  return a >= 1000 ? v.toLocaleString(undefined, { maximumFractionDigits: 0 }) : a >= 10 ? v.toFixed(1) : v.toFixed(3);
}

function MetricsTable({ metrics, baseline, title, ci }: { metrics: MetricDict; baseline?: MetricDict; title: string; ci?: Record<string, [number | null, number | null]> }) {
  const rows = metricRows(metrics, baseline);
  const seasonal = baseline && Object.keys(baseline).some((k) => k.startsWith("seasonal_naive_"));
  const mapeExcluded = Number(metrics.mape_excluded ?? 0);
  return (
    <div>
      <p className="eyebrow mb-1.5">{title} <span className="num normal-case tracking-normal">n = {metrics.n ?? "—"}</span></p>
      <table className="w-full text-[13px]">
        <thead>
          <tr className="border-b border-line text-[11px] uppercase tracking-wider text-subtle">
            <th className="py-1.5 text-left font-medium">Metric</th>
            <th className="py-1.5 text-right font-medium">Model</th>
            <th className="py-1.5 text-right font-medium">{seasonal ? "Naive" : "Baseline"}</th>
            {seasonal && <th className="py-1.5 text-right font-medium">Seasonal naive</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const coverage = r.key.startsWith("coverage");
            const better = r.baseline == null || coverage ? null : r.better === "lower" ? r.value < r.baseline : r.value > r.baseline;
            const interval = ci?.[r.key];
            const target = r.key === "coverage_80" ? 0.8 : r.key === "coverage_95" ? 0.95 : null;
            return (
              <tr key={r.key} className="border-b border-line/60 last:border-0">
                <td className="py-1.5 text-muted">{r.label}</td>
                <td className={cn("num py-1.5 text-right", better === true ? "text-good" : better === false ? "text-warn" : "text-fg")}>
                  {coverage ? `${Math.round(r.value * 100)}%` : fmtMetric(r.value, r.percent)}
                  {interval && interval[0] != null && interval[1] != null && (
                    <span className="block text-[10px] text-subtle" title="95% bootstrap interval">{fmtMetric(interval[0], r.percent)} – {fmtMetric(interval[1], r.percent)}</span>
                  )}
                </td>
                <td className="num py-1.5 text-right text-subtle">{target != null ? <span title="The rate the interval should reach, on average">target {target * 100}%</span> : fmtMetric(r.baseline, r.percent)}</td>
                {seasonal && <td className="num py-1.5 text-right text-subtle">{coverage ? "—" : fmtMetric((baseline?.[`seasonal_naive_${r.key}`] as number | undefined) ?? null, r.percent)}</td>}
              </tr>
            );
          })}
        </tbody>
      </table>
      {mapeExcluded > 0 && <p className="mt-1 text-[11px] text-subtle">MAPE skips {mapeExcluded} row(s) whose actual value is 0 (percentage error is undefined there).</p>}
    </div>
  );
}

const VERDICT_TEXT: Record<BaselineComparison["verdict"], string> = { better: "Better than baseline", inconclusive: "Not distinguishable from baseline", worse: "Worse than baseline" };

function verdictOf(model: ModelRecord) {
  return model.comparison?.verdict ?? (model.beats_baseline ? "better" : "inconclusive");
}

function VerdictBadge({ model }: { model: ModelRecord }) {
  const v = verdictOf(model);
  return (
    <Badge tone={v === "better" ? "good" : "warn"}>
      {v === "better" ? <CheckCircle2 className="size-3" /> : <XCircle className="size-3" />}
      {v === "better" ? "Better" : v === "worse" ? "Worse" : "Inconclusive"}
    </Badge>
  );
}

/** One sentence: model vs baseline, with the bootstrap interval of the difference. */
function comparisonSentence(c: BaselineComparison | null | undefined): string | null {
  if (!c) return null;
  const label = METRIC_LABELS[c.metric]?.label ?? c.metric;
  if (c.note && (c.ci_low == null || c.ci_high == null)) return `${VERDICT_TEXT[c.verdict]}. ${c.note}`;
  if (c.difference == null || c.ci_low == null || c.ci_high == null) return VERDICT_TEXT[c.verdict] + ".";
  return `${VERDICT_TEXT[c.verdict]} (${c.baseline}): ${label} ${fmtMetric(c.model_value)} vs ${fmtMetric(c.baseline_value)}. Improvement ${fmtMetric(c.difference)}, 95% interval ${fmtMetric(c.ci_low)} to ${fmtMetric(c.ci_high)} (${c.method}, ${c.n} test rows).`;
}

export function ModelsPanel({ models, datasets, focusId, onChanged, onTrain }: { models: ModelRecord[]; datasets: DatasetSummary[]; focusId: string | null; onChanged: () => Promise<void>; onTrain: () => void }) {
  const [selectedId, setSelectedId] = useState<string | null>(focusId ?? models[0]?.id ?? null);
  const [pendingDelete, setPendingDelete] = useState<ModelRecord | null>(null);
  const toast = useToast();
  useEffect(() => {
    // Follow a newly trained model when the parent focuses it.
    if (focusId) setSelectedId(focusId);
  }, [focusId]);
  const selected = models.find((m) => m.id === selectedId) ?? models[0];

  if (models.length === 0) {
    return <EmptyState title="No models yet" description="Train a model on one of the datasets to see its evaluation here." action={<Button variant="primary" onClick={onTrain}>Train a model</Button>} />;
  }

  return (
    <div className="grid grid-cols-1 gap-6">
      <ComparisonTable models={models} selectedId={selected?.id} onSelect={setSelectedId} onDelete={setPendingDelete} />
      {selected && <ModelDetail key={selected.id} model={selected} datasets={datasets} />}
      <ConfirmDialog
        open={Boolean(pendingDelete)}
        onCancel={() => setPendingDelete(null)}
        onConfirm={async () => {
          if (!pendingDelete) return;
          try {
            await analytics.deleteModel(pendingDelete.id);
            await onChanged();
            toast.push({ title: "Model version deleted", tone: "success" });
          } catch (e) {
            toast.push({ title: "Could not delete", description: e instanceof Error ? e.message : undefined, tone: "error" });
          }
          setPendingDelete(null);
        }}
        title="Delete model version?"
        description={<>{pendingDelete?.name} v{pendingDelete?.version} will be removed.</>}
        confirmLabel="Delete"
      />
    </div>
  );
}

function ComparisonTable({ models, selectedId, onSelect, onDelete }: { models: ModelRecord[]; selectedId?: string; onSelect: (id: string) => void; onDelete: (m: ModelRecord) => void }) {
  const primary = (m: ModelRecord) => (m.task === "classification" ? (m.comparison?.metric ?? "accuracy") : "mae");
  const selected = models.find((m) => m.id === selectedId);
  const sameRows = (m: ModelRecord) => Boolean(selected?.split_id && m.split_id === selected.split_id);
  return (
    <Panel
      title="Model comparison"
      description="Held-out test metrics. Metrics of different models are comparable only when they were scored on the same test rows: those rows are marked when you select a model."
      bodyClassName="p-0"
    >
      <div className="overflow-x-auto">
        <table className="w-full min-w-[760px] text-[13px]">
          <thead>
            <tr className="border-b border-line text-[11px] uppercase tracking-wider text-subtle">
              {["Model", "Task · target", "Data", "Test metric", "Baseline", "vs baseline", "Test rows", ""].map((h, i) => (
                <th key={i} className={cn("px-4 py-2 font-medium", i >= 3 && i <= 4 ? "text-right" : "text-left")}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {models.map((m) => {
              const k = primary(m);
              return (
                <tr key={m.id} className={cn("cursor-pointer border-b border-line/60 last:border-0 hover:bg-surface-2/60", m.id === selectedId && "bg-surface-2")} onClick={() => onSelect(m.id)}>
                  <td className="px-4 py-2.5">
                    <button type="button" className="text-left font-medium text-fg" onClick={() => onSelect(m.id)}>
                      {m.name} <span className="num text-xs text-subtle">v{m.version}</span>
                    </button>
                    <span className="block text-xs text-subtle">{m.algorithm.replace("_", " ")}</span>
                  </td>
                  <td className="px-4 py-2.5 text-muted"><span className="capitalize">{m.task}</span> · <span className="num">{m.target}</span></td>
                  <td className="px-4 py-2.5"><ProvenanceTag p={m.data_provenance} /></td>
                  <td className="num px-4 py-2.5 text-right text-fg">{METRIC_LABELS[k].label} {fmtMetric(m.metrics.test[k] ?? null)}</td>
                  <td className="num px-4 py-2.5 text-right text-subtle">{fmtMetric(m.baseline_metrics.test[k] ?? null)}</td>
                  <td className="px-4 py-2.5" title={comparisonSentence(m.comparison) ?? undefined}><VerdictBadge model={m} /></td>
                  <td className="px-4 py-2.5 text-xs text-subtle">
                    {m.id === selectedId ? (
                      <span className="text-muted">selected</span>
                    ) : sameRows(m) ? (
                      <span className="text-good" title="Scored on exactly the same test rows as the selected model">same as selected</span>
                    ) : (
                      <span title="Scored on different test rows: do not rank against the selected model">different</span>
                    )}
                    <span className="block">{relativeTime(m.created_at)}</span>
                  </td>
                  <td className="px-2 py-2.5 text-right">
                    <IconButton
                      label={`Delete ${m.name} v${m.version}`}
                      tone="danger"
                      onClick={(e) => {
                        e.stopPropagation();
                        onDelete(m);
                      }}
                    >
                      <Trash2 className="size-4" />
                    </IconButton>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}

function ModelDetail({ model, datasets }: { model: ModelRecord; datasets: DatasetSummary[] }) {
  return (
    <div className="grid grid-cols-1 gap-6">
      <Panel
        title={
          <span className="flex flex-wrap items-center gap-2">
            {model.name} <span className="num text-xs font-normal text-subtle">v{model.version}</span> <ProvenanceTag p={model.data_provenance} />
            <VerdictBadge model={model} />
          </span>
        }
        description={
          <span className="num">
            {model.algorithm} · target {model.target} · trained on “{model.dataset_name}” · split {model.split.train}/{model.split.validation}/{model.split.test} ({model.split.strategy})
          </span>
        }
      >
        <div className="grid grid-cols-1 gap-6">
          {comparisonSentence(model.comparison) && <p className="text-[13px] leading-relaxed text-muted">{comparisonSentence(model.comparison)}</p>}
          {model.limitations.length > 0 && (
            <Callout tone="warn" title="Limitations">
              <ul className="list-disc pl-4">
                {model.limitations.map((l, i) => (
                  <li key={i}>{l}</li>
                ))}
              </ul>
            </Callout>
          )}
          {model.warnings.length > 0 && (
            <ul className="grid grid-cols-1 gap-1">
              {model.warnings.map((w, i) => (
                <li key={i} className="flex gap-2 text-xs text-muted">
                  <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-warn" aria-hidden /> {w}
                </li>
              ))}
            </ul>
          )}
          <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
            <MetricsTable title="Validation" metrics={model.metrics.validation} baseline={model.baseline_metrics.validation} />
            <MetricsTable title="Test (held out, scored once)" metrics={model.metrics.test} baseline={model.baseline_metrics.test} ci={model.metric_ci?.test} />
          </div>
          {model.task !== "forecast" && model.features.length > 0 && (
            <p className="text-xs text-subtle">Features: <span className="num text-muted">{model.features.join(", ")}</span>{model.target_unit && <> · target unit <span className="num text-muted">{model.target_unit}</span></>}</p>
          )}
          <p className="text-xs text-muted">
            <span className="font-medium text-fg">Use in a decision: </span>
            {model.task === "regression" && <>predict a case below, then choose <em>Use in a scenario</em> to set a scenario's cost or duration.</>}
            {model.task === "classification" && <>predict a case below, then choose <em>Use as a rating</em> to turn a class probability into a scenario's rating on one criterion.</>}
            {model.task === "forecast" && <>pick a period under the forecast, then choose <em>Use in a scenario</em> to set a scenario's cost or duration.</>}
          </p>
          {model.task === "regression" && (
            <p className="text-xs text-subtle">Prediction intervals cover the true value at their stated rate <em>on average</em> across cases similar to the validation data, not for every individual case.</p>
          )}
        </div>
      </Panel>

      {model.task === "forecast" && model.forecast && <ForecastPanel model={model} />}
      {model.task !== "forecast" && <PredictPanel model={model} />}
      <EvaluatePanel model={model} datasets={datasets} />
    </div>
  );
}

/**
 * Forecast chart colours (screen). index.css overrides them through
 * `.forecast-chart` with theme variables, so printing uses the print palette.
 */
const FORECAST = { line: "#3fd6c3", band: "#2cc2b0", ring: "#10161d" } as const;

function ForecastPanel({ model }: { model: ModelRecord }) {
  const points = model.forecast?.points ?? [];
  // Periods that can be linked: a value and at least the 80% interval.
  const linkable = points.flatMap((p, i) => (p.mean != null && p.lower_80 != null && p.upper_80 != null ? [{ ...p, step: i + 1 }] : []));
  const [pick, setPick] = useState(0);
  const [linkOpen, setLinkOpen] = useState(false);
  const chosen = linkable[Math.min(pick, linkable.length - 1)];
  const data = points.map((p) => ({
    time: p.time,
    mean: p.mean,
    band95: p.lower_95 != null && p.upper_95 != null ? [p.lower_95, p.upper_95] : null,
    band80: p.lower_80 != null && p.upper_80 != null ? [p.lower_80, p.upper_80] : null,
  }));
  // Fit the y-axis to the forecast and its intervals rather than starting at
  // 0, which squeezes a series far from zero into a thin strip.
  const yAxis = forecastAxis(points);
  return (
    <Panel title="Forecast" description={`Next ${model.forecast?.horizon} periods with 80% and 95% prediction intervals. Intervals assume the future resembles the past.`}>
      <div className="forecast-chart h-72 w-full">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={data} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
            <CartesianGrid vertical={false} stroke="#1e2a36" />
            <XAxis dataKey="time" {...AXIS} tickLine={false} minTickGap={32} />
            <YAxis {...AXIS} tickLine={false} axisLine={false} width={64} domain={yAxis?.domain ?? ["auto", "auto"]} ticks={yAxis?.ticks} interval={0} tickFormatter={(v: number) => v.toLocaleString(undefined, { notation: "compact" })} />
            <Area dataKey="band95" stroke="none" fill={FORECAST.band} fillOpacity={0.14} activeDot={false} isAnimationActive={false} />
            <Area dataKey="band80" stroke="none" fill={FORECAST.band} fillOpacity={0.26} activeDot={false} isAnimationActive={false} />
            {/* A surface-coloured ring under the line separates it from the bands. */}
            <Line className="forecast-ring" dataKey="mean" stroke={FORECAST.ring} strokeWidth={5} dot={false} activeDot={false} isAnimationActive={false} legendType="none" tooltipType="none" />
            <Line className="forecast-line" dataKey="mean" stroke={FORECAST.line} strokeWidth={2} dot={false} activeDot={{ r: 5, fill: FORECAST.line, stroke: FORECAST.ring, strokeWidth: 2 }} isAnimationActive={false} />
            <Tooltip
              content={({ active, payload, label }) => {
                const p = payload?.[0]?.payload as (typeof data)[number] | undefined;
                return (
                  <ChartTooltip
                    active={active}
                    label={label}
                    rows={p ? [
                      { color: FORECAST.line, name: "Forecast", value: fmtMetric(p.mean) },
                      { name: "80% interval", value: p.band80 ? `${fmtMetric(p.band80[0])} – ${fmtMetric(p.band80[1])}` : "—" },
                      { name: "95% interval", value: p.band95 ? `${fmtMetric(p.band95[0])} – ${fmtMetric(p.band95[1])}` : "—" },
                    ] : []}
                  />
                );
              }}
            />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-muted" aria-label="Chart key">
        <li className="flex items-center gap-1.5"><span className="h-0.5 w-4 rounded-full" style={{ background: "var(--forecast-line)" }} aria-hidden />Forecast</li>
        <li className="flex items-center gap-1.5"><span className="h-2.5 w-4 rounded-sm" style={{ background: "var(--forecast-band)", opacity: 0.26 + 0.14 * (1 - 0.26) }} aria-hidden />80% interval</li>
        <li className="flex items-center gap-1.5"><span className="h-2.5 w-4 rounded-sm" style={{ background: "var(--forecast-band)", opacity: 0.14 }} aria-hidden />95% interval</li>
      </ul>
      {model.interval_calibration && <p className="mt-2 text-xs text-subtle">{calibrationNote(model)}</p>}
      {chosen && (
        <div className="mt-4 flex flex-wrap items-end gap-3 border-t border-line pt-4">
          <label className="grid gap-1 text-xs text-muted">
            Period
            <Select value={String(Math.min(pick, linkable.length - 1))} onChange={(e) => setPick(Number(e.target.value))} aria-label="Forecast period" className="w-48">
              {linkable.map((p, i) => <option key={p.time} value={i}>{p.time}</option>)}
            </Select>
          </label>
          <p className="num pb-2 text-xs text-muted">
            {fmtMetric(chosen.mean)} · 80% {fmtMetric(chosen.lower_80)} – {fmtMetric(chosen.upper_80)}
            {chosen.lower_95 != null && chosen.upper_95 != null && <> · 95% {fmtMetric(chosen.lower_95)} – {fmtMetric(chosen.upper_95)}</>}
          </p>
          <Button size="sm" icon={<ArrowRightLeft className="size-3.5" />} onClick={() => setLinkOpen(true)}>
            Use in a scenario
          </Button>
          <LinkToScenarioDialog
            open={linkOpen}
            onClose={() => setLinkOpen(false)}
            model={model}
            origin={{ kind: "forecast", period: chosen.time, step: chosen.step }}
            value={chosen.mean!}
            lower80={chosen.lower_80!}
            upper80={chosen.upper_80!}
            lower95={chosen.lower_95}
            upper95={chosen.upper_95}
            warnings={[]}
          />
        </div>
      )}
    </Panel>
  );
}

function PredictPanel({ model }: { model: ModelRecord }) {
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(model.features.map((f) => [f, ""])));
  const [result, setResult] = useState<PredictResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [linkOpen, setLinkOpen] = useState(false);
  const [ratingOpen, setRatingOpen] = useState(false);

  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      const row: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(values)) {
        const t = v.trim();
        const kind = model.feature_types?.[k];
        if (t === "") row[k] = null;
        else if (kind === "numeric" || kind === "integer") row[k] = Number.isFinite(Number(t)) ? Number(t) : t;
        else if (kind === "boolean") row[k] = t === "true";
        // Categories stay text: "01" and "1" are different codes.
        else if (kind) row[k] = t;
        else row[k] = Number.isFinite(Number(t)) ? Number(t) : t; // older models without feature types
      }
      setResult(await analytics.predict(model.id, [row]));
    } catch (e) {
      if (e instanceof AnalyticsError && Array.isArray(e.details)) {
        setError(`${e.message} ${(e.details as Array<{ message?: string; msg?: string }>).map((d) => d.message ?? d.msg).filter(Boolean).join("; ")}`);
      } else setError(e instanceof Error ? e.message : "Prediction failed.");
      setResult(null);
    } finally {
      setBusy(false);
    }
  };

  const p = result?.predictions[0];
  return (
    <Panel title="Predict" description="Enter feature values for one case. Leave a field blank to let the model impute it (you'll see a warning).">
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {model.features.map((f) => {
            const kind = model.feature_types?.[f];
            const cats = model.feature_categories?.[f];
            const set = (value: string) => setValues((v) => ({ ...v, [f]: value }));
            return (
              <label key={f} className="grid grid-cols-1 gap-1">
                <span className="num text-xs text-muted">
                  {f} {kind && <span className="text-subtle">· {kind === "integer" ? "number" : kind}</span>}
                </span>
                {kind === "boolean" ? (
                  <Select value={values[f]} onChange={(e) => set(e.target.value)}>
                    <option value="">(blank: impute)</option>
                    <option value="true">yes / true</option>
                    <option value="false">no / false</option>
                  </Select>
                ) : cats && cats.length > 0 ? (
                  <Select value={values[f]} onChange={(e) => set(e.target.value)}>
                    <option value="">(blank: impute)</option>
                    {cats.map((c) => <option key={c} value={c}>{c}</option>)}
                  </Select>
                ) : (
                  <Input
                    type={kind === "numeric" || kind === "integer" ? "number" : kind === "datetime" ? "date" : "text"}
                    inputMode={kind === "numeric" || kind === "integer" ? "decimal" : undefined}
                    value={values[f]}
                    onChange={(e) => set(e.target.value)}
                  />
                )}
              </label>
            );
          })}
          <div className="sm:col-span-2 xl:col-span-3">
            <Button variant="primary" loading={busy} onClick={() => void run()}>Predict</Button>
          </div>
        </div>
        <div className="rounded-md border border-line bg-surface-2/50 p-4">
          {error && <Callout tone="bad">{error}</Callout>}
          {!error && !p && <p className="text-[13px] text-subtle">The prediction and its uncertainty appear here.</p>}
          {p && (
            <div className="grid grid-cols-1 gap-3">
              <div>
                <p className="eyebrow">Predicted {model.target}</p>
                <p className="mt-1 text-2xl font-semibold tracking-tight">{typeof p.value === "number" ? fmtMetric(p.value) : p.value}</p>
              </div>
              {p.lower_80 != null && (
                <dl className="grid grid-cols-2 gap-2 text-xs">
                  <dt className="text-muted"><Term id="predictionInterval">80% interval (avg.)</Term></dt>
                  <dd className="num text-right">{fmtMetric(p.lower_80)} – {fmtMetric(p.upper_80)}</dd>
                  <dt className="text-muted" title="Covers the true value 95% of the time on average, not for every case">95% interval (avg.)</dt>
                  <dd className="num text-right">{fmtMetric(p.lower_95)} – {fmtMetric(p.upper_95)}</dd>
                </dl>
              )}
              {p.probabilities && (
                <p className="text-[11px] text-subtle">The model's probability estimates. They may be miscalibrated, especially with little training data.</p>
              )}
              {p.probabilities && (
                <ul className="grid grid-cols-1 gap-1.5">
                  {Object.entries(p.probabilities).sort((a, b) => b[1] - a[1]).map(([cls, pr]) => (
                    <li key={cls} className="grid grid-cols-[60px_1fr_44px] items-center gap-2 text-xs">
                      <span className="num truncate text-muted">{cls}</span>
                      <span className="h-1.5 rounded-full bg-line"><span className="block h-1.5 rounded-full bg-accent" style={{ width: `${pr * 100}%` }} /></span>
                      <span className="num text-right">{(pr * 100).toFixed(0)}%</span>
                    </li>
                  ))}
                </ul>
              )}
              {result && result.warnings.length > 0 && (
                <ul className="grid gap-1 border-t border-line pt-2">
                  {result.warnings.map((w, i) => (
                    <li key={i} className="flex gap-1.5 text-[11px] text-warn"><AlertTriangle className="mt-0.5 size-3 shrink-0" />{w}</li>
                  ))}
                </ul>
              )}
              {model.task === "regression" && p.lower_80 != null && typeof p.value === "number" && (
                <Button size="sm" icon={<ArrowRightLeft className="size-3.5" />} onClick={() => setLinkOpen(true)}>
                  Use in a scenario
                </Button>
              )}
              {model.task === "classification" && p.probabilities && Object.keys(p.probabilities).length > 0 && (
                <Button size="sm" icon={<ArrowRightLeft className="size-3.5" />} onClick={() => setRatingOpen(true)}>
                  Use as a rating
                </Button>
              )}
            </div>
          )}
        </div>
      </div>
      {p && typeof p.value === "number" && p.lower_80 != null && p.upper_80 != null && (
        <LinkToScenarioDialog open={linkOpen} onClose={() => setLinkOpen(false)} model={model} value={p.value} lower80={p.lower_80} upper80={p.upper_80} lower95={p.lower_95} upper95={p.upper_95} warnings={result?.warnings ?? []} />
      )}
      {p?.probabilities && Object.keys(p.probabilities).length > 0 && (
        <LinkRatingDialog key={JSON.stringify(p.probabilities)} open={ratingOpen} onClose={() => setRatingOpen(false)} model={model} probabilities={p.probabilities} warnings={result?.warnings ?? []} />
      )}
    </Panel>
  );
}

/** Months per unit, for converting a duration model's output into scenario months. */
const MONTHS_PER: Record<"days" | "weeks" | "months" | "years", number> = { days: 12 / 365.25, weeks: 12 / 52.1775, months: 1, years: 12 };
type TimeUnit = keyof typeof MONTHS_PER;

function unitHint(model: ModelRecord): { currency: string | null; time: TimeUnit | null } {
  const u = (model.target_unit ?? "").trim();
  if (!u) return { currency: null, time: null };
  const lower = u.toLowerCase();
  const time = (["days", "weeks", "months", "years"] as const).find((t) => lower === t || lower === t.slice(0, -1)) ?? null;
  return { currency: time ? null : /^[A-Za-z]{3}$/.test(u) ? u.toUpperCase() : null, time };
}

/** What is being linked: a regression prediction for one case, or one period of a forecast. */
type EstimateOrigin = { kind: "prediction" } | { kind: "forecast"; period: string; step: number };

/**
 * Push a regression prediction or a forecast into a scenario's cost or
 * duration, labeled with provenance. The model's distribution is stored as a
 * Monte Carlo override (unrounded). The scenario's range shows the model's
 * 95% interval when there is one (else the 80% interval), so that if the
 * override is reset, the triangular default over that range is not narrower
 * than the model's uncertainty. The previous range is kept in the basis note.
 */
function LinkToScenarioDialog({
  open,
  onClose,
  model,
  origin = { kind: "prediction" },
  value,
  lower80,
  upper80,
  lower95,
  upper95,
  warnings,
}: {
  open: boolean;
  onClose: () => void;
  model: ModelRecord;
  origin?: EstimateOrigin;
  value: number;
  lower80: number;
  upper80: number;
  lower95: number | null;
  upper95: number | null;
  warnings: string[];
}) {
  const { simulations, update } = useSimulations();
  const toast = useToast();
  const hint = unitHint(model);
  const [simId, setSimId] = useState(simulations[0]?.id ?? "");
  const sim = simulations.find((s) => s.id === simId);
  const [scenarioId, setScenarioId] = useState("");
  const [field, setField] = useState<"cost" | "time">(hint.time ? "time" : "cost");
  const [timeUnit, setTimeUnit] = useState<TimeUnit>(hint.time ?? "months");
  const [currencyConfirmed, setCurrencyConfirmed] = useState(false);
  const scenario = sim?.scenarios.find((s) => s.id === scenarioId) ?? sim?.scenarios[0];
  const currency = scenario?.cost.currency || sim?.input.constraints.currency || "USD";
  const currencyMismatch = field === "cost" && hint.currency != null && hint.currency !== currency;
  const unitOk = field === "time" ? true : hint.currency ? !currencyMismatch : currencyConfirmed;

  // Convert to the scenario's unit (months for duration).
  const factor = field === "time" ? MONTHS_PER[timeUnit] : 1;
  const mean = value * factor;
  const wide = lower95 != null && upper95 != null;
  const lo = Math.max(0, (wide ? lower95 : lower80) * factor);
  const hi = Math.max(0, (wide ? upper95 : upper80) * factor);
  // The model's own percentiles go to Monte Carlo, not a Normal fitted to
  // them, so a skewed or heavy-tailed interval keeps its shape.
  const points = modelQuantilePoints({ value, lower80, upper80, lower95, upper95 }, factor);
  const unitLabel = field === "time" ? (timeUnit === "months" ? "months" : `${timeUnit} → months`) : currency;
  const what = origin.kind === "forecast" ? `forecast for ${origin.period}` : "prediction";
  const What = what.charAt(0).toUpperCase() + what.slice(1);
  const forecastNote = origin.kind === "forecast" ? ` · ${origin.step} period${origin.step === 1 ? "" : "s"} ahead, assumes the future resembles the past` : "";
  const note = `${model.name} v${model.version} · ${wide ? "95%" : "80%"} interval${forecastNote} · ${model.data_provenance === "synthetic" ? "trained on SYNTHETIC data" : "trained on real data"}${field === "time" && timeUnit !== "months" ? ` · converted from ${timeUnit}` : ""}`;
  const counted = sim?.input.criteria.some((c) => c.kind === field) ?? false;

  const apply = () => {
    if (!sim || !scenario || !unitOk) return;
    const prev = field === "cost" ? scenario.cost : scenario.time;
    const prevText = prev.low != null && prev.high != null && prev.source !== "model" ? ` Previous estimate: ${prev.low}–${prev.high}${field === "cost" ? ` ${currency}` : " months"} (${prev.source}).` : "";
    const caveats = warnings.length ? ` Prediction warnings: ${warnings.join(" ")}` : "";
    const basis = `Model ${what} ${fmtMetric(mean)}${field === "cost" ? ` ${currency}` : " months"} (${note}).${prevText}${caveats}`;
    update(sim.id, (s) =>
      applyModelEstimate(s, {
        scenarioId: scenario.id,
        field,
        points,
        low: lo,
        high: hi,
        basis,
        note: warnings.length ? `${note} · ${warnings.length} warning${warnings.length === 1 ? "" : "s"}` : note,
      }),
    );
    toast.push({
      title: "Linked to scenario",
      description: `${scenario.name}: ${field === "cost" ? "cost" : "duration"} now uses the model's ${what} in Monte Carlo.${
        counted ? "" : ` It is shown alongside the score; add a ${field === "cost" ? "cost" : "duration"} criterion in Inputs to make it count.`
      }`,
      tone: "success",
    });
    onClose();
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={`Use ${what} in a scenario`}
      description={`Sets the scenario's cost or duration range to the model's 95% interval (or its 80% interval if that is all there is). In Monte Carlo it draws from the model's own percentiles (P10 and P90 from the 80% interval, P2.5 and P97.5 from the 95% one, the ${what} as the median), kept at 0 or above and labeled as a model output. ${origin.kind === "forecast" ? "Forecast intervals assume the future resembles the past." : "The intervals hold on average, not for every case."}`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={!sim || !scenario || !unitOk} onClick={apply}>Apply</Button>
        </>
      }
    >
      {simulations.length === 0 ? (
        <p className="text-[13px] text-muted">Create a simulation first.</p>
      ) : (
        <div className="grid grid-cols-1 gap-3">
          <label className="grid gap-1 text-xs text-muted">
            Simulation
            <Select value={simId} onChange={(e) => { setSimId(e.target.value); setScenarioId(""); }}>
              {simulations.map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}
            </Select>
          </label>
          <label className="grid gap-1 text-xs text-muted">
            Scenario
            <Select value={scenario?.id ?? ""} onChange={(e) => setScenarioId(e.target.value)}>
              {sim?.scenarios.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </Select>
          </label>
          <label className="grid gap-1 text-xs text-muted">
            Apply to
            <Select value={field} onChange={(e) => setField(e.target.value as "cost" | "time")}>
              <option value="cost">Cost ({currency})</option>
              <option value="time">Duration (months)</option>
            </Select>
          </label>
          {field === "time" ? (
            <label className="grid gap-1 text-xs text-muted">
              The model predicts {model.target} in
              <Select value={timeUnit} onChange={(e) => setTimeUnit(e.target.value as TimeUnit)} aria-label="Prediction unit">
                {(Object.keys(MONTHS_PER) as TimeUnit[]).map((u) => <option key={u} value={u}>{u}</option>)}
              </Select>
              {hint.time && <span className="text-[11px] text-subtle">Recorded with the model: {model.target_unit}</span>}
            </label>
          ) : hint.currency ? (
            currencyMismatch ? (
              <Callout tone="bad">This model predicts amounts in {hint.currency}, but this scenario's cost is in {currency}. Convert outside the app, or pick a scenario in {hint.currency}.</Callout>
            ) : (
              <p className="text-xs text-muted">Unit recorded with the model: {hint.currency}.</p>
            )
          ) : (
            <label className="flex items-start gap-2 text-xs text-muted">
              <input type="checkbox" className="mt-0.5" checked={currencyConfirmed} onChange={(e) => setCurrencyConfirmed(e.target.checked)} />
              <span>The model predicts {model.target} as an amount in <span className="text-fg">{currency}</span> (no unit was recorded with this model).</span>
            </label>
          )}
          <p className="num rounded-md bg-surface-2 p-2.5 text-xs text-muted">
            {What} {fmtMetric(mean)} · {wide ? "95%" : "80%"} interval {fmtMetric(lo)} – {fmtMetric(hi)} ({unitLabel})
            <span className="mt-1 block text-subtle">Monte Carlo percentiles: {points.map((q) => `${percentileLabel(q.p)} ${fmtMetric(Math.max(0, q.value))}`).join(" · ")}</span>
          </p>
          {warnings.length > 0 && (
            <Callout tone="warn" title={`This ${origin.kind === "forecast" ? "forecast" : "prediction"} came with warnings`}>
              <ul className="grid list-disc gap-1 pl-4">{warnings.map((w, i) => <li key={i}>{w}</li>)}</ul>
              <span className="mt-1 block">They will be kept in the scenario's note.</span>
            </Callout>
          )}
          {model.data_provenance === "synthetic" && (
            <Callout tone="warn">This model was trained on synthetic data. Its output is useful for exploring the workflow, not as a real-world estimate.</Callout>
          )}
        </div>
      )}
    </Dialog>
  );
}

const POSITIVE_CLASS = /^(1|true|yes|y|success|successful|pass|passed|positive|win|won)$/i;

/** The class most likely meant as "the outcome": a conventional positive label, else the most probable class. */
function defaultClass(probabilities: Record<string, number>): string {
  const classes = Object.keys(probabilities);
  return classes.find((c) => POSITIVE_CLASS.test(c.trim())) ?? classes.sort((a, b) => probabilities[b] - probabilities[a])[0];
}

/**
 * Turn a classifier's probability for one class into a scenario's rating on
 * one criterion: 10 × p for a good outcome, 10 × (1 − p) for a bad one.
 */
function LinkRatingDialog({
  open,
  onClose,
  model,
  probabilities,
  warnings,
}: {
  open: boolean;
  onClose: () => void;
  model: ModelRecord;
  probabilities: Record<string, number>;
  warnings: string[];
}) {
  const { simulations, update } = useSimulations();
  const toast = useToast();
  const verdict = verdictOf(model);
  const [simId, setSimId] = useState(simulations[0]?.id ?? "");
  const sim = simulations.find((s) => s.id === simId);
  const [scenarioId, setScenarioId] = useState("");
  const [criterionId, setCriterionId] = useState("");
  const [className, setClassName] = useState(() => defaultClass(probabilities));
  const [favorable, setFavorable] = useState(true);
  const [confidence, setConfidence] = useState<Level>(() => defaultModelConfidence(verdict, model.data_provenance));
  const scenario = sim?.scenarios.find((s) => s.id === scenarioId) ?? sim?.scenarios[0];
  const criteria = sim ? linkableCriteria(sim) : [];
  const criterion = criteria.find((c) => c.id === criterionId) ?? criteria[0];
  const probability = probabilities[className] ?? 0;
  const rating = probabilityToRating(probability, favorable);
  const previous = scenario?.ratings.find((r) => r.criterionId === criterion?.id);
  const spread = confidence === "medium" ? 2 : 3;
  const modelLabel = `${model.name} v${model.version}, ${verdict === "better" ? "beats its baseline" : verdict === "worse" ? "worse than its baseline" : "not clearly better than its baseline"}, ${model.data_provenance === "synthetic" ? "trained on SYNTHETIC data" : "trained on real data"}`;

  const apply = () => {
    if (!sim || !scenario || !criterion) return;
    const link = { scenarioId: scenario.id, criterionId: criterion.id, probability, className, favorable, confidence, modelLabel, warnings };
    let removedOverride: boolean;
    try {
      removedOverride = applyModelRating(sim, link).removedOverride;
    } catch (e) {
      toast.push({ title: "Could not use this prediction", description: e instanceof Error ? e.message : undefined, tone: "error" });
      return;
    }
    update(sim.id, (s) => {
      try {
        return applyModelRating(s, link).sim;
      } catch {
        return s; // the scenario or criterion was removed meanwhile
      }
    });
    toast.push({
      title: "Rating set from the model",
      description: `${scenario.name} · ${criterion.name}: ${rating}/10, ${confidence} confidence.${removedOverride ? " Its Monte Carlo override was removed so the new rating is used." : ""}`,
      tone: "success",
    });
    onClose();
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Use as a rating"
      description="Sets one scenario's rating on one criterion from the predicted probability of a class: 10 × p when that class is a good outcome, 10 × (1 − p) when it is a bad one. So a 70% chance of a good outcome becomes 7/10. The rating is labeled as a model output and can be edited like any other."
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={!sim || !scenario || !criterion} onClick={apply}>Apply</Button>
        </>
      }
    >
      {simulations.length === 0 ? (
        <p className="text-[13px] text-muted">Create a simulation first.</p>
      ) : (
        <div className="grid grid-cols-1 gap-3">
          <label className="grid gap-1 text-xs text-muted">
            Simulation
            <Select value={simId} onChange={(e) => { setSimId(e.target.value); setScenarioId(""); setCriterionId(""); }}>
              {simulations.map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}
            </Select>
          </label>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="grid gap-1 text-xs text-muted">
              Scenario
              <Select value={scenario?.id ?? ""} onChange={(e) => setScenarioId(e.target.value)}>
                {sim?.scenarios.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </Select>
            </label>
            <label className="grid gap-1 text-xs text-muted">
              Criterion
              <Select value={criterion?.id ?? ""} onChange={(e) => setCriterionId(e.target.value)} disabled={criteria.length === 0}>
                {criteria.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </Select>
            </label>
          </div>
          {sim && criteria.length === 0 && <Callout tone="warn">This simulation has no criteria to rate. Cost and duration criteria are calculated from estimates.</Callout>}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="grid gap-1 text-xs text-muted">
              Class
              <Select value={className} onChange={(e) => setClassName(e.target.value)}>
                {Object.entries(probabilities).sort((a, b) => b[1] - a[1]).map(([c, pr]) => <option key={c} value={c}>{c} ({Math.round(pr * 100)}%)</option>)}
              </Select>
            </label>
            <label className="grid gap-1 text-xs text-muted">
              For {criterion?.name ?? "this criterion"}, {model.target} = “{className}” is
              <Select value={favorable ? "good" : "bad"} onChange={(e) => setFavorable(e.target.value === "good")} aria-label="Is this class a good outcome?">
                <option value="good">a good outcome</option>
                <option value="bad">a bad outcome</option>
              </Select>
            </label>
          </div>
          <label className="grid gap-1 text-xs text-muted">
            Confidence
            <Select value={confidence} onChange={(e) => setConfidence(e.target.value as Level)}>
              <option value="low">Low</option>
              <option value="medium">Medium</option>
            </Select>
            <span className="text-[11px] text-subtle">High isn't offered: a classifier's probabilities have no interval and may be miscalibrated.</span>
          </label>
          <p className="num rounded-md bg-surface-2 p-2.5 text-xs text-muted">
            P({className}) = {Math.round(probability * 100)}% → rating {rating}/10 · Monte Carlo draws it from {Math.max(0, rating - spread).toFixed(1)} to {Math.min(10, rating + spread).toFixed(1)}
          </p>
          {previous?.value != null && scenario && criterion && (
            <p className="text-xs text-muted">This replaces the current rating of {previous.value}/10 ({previous.source}). The old value is kept in the new rating's rationale.</p>
          )}
          {verdict !== "better" && (
            <Callout tone="warn">This model did not clearly beat its baseline, which predicts from the class frequencies alone. Its probabilities may tell you little more than how common each class is.</Callout>
          )}
          {warnings.length > 0 && (
            <Callout tone="warn" title="This prediction came with warnings">
              <ul className="grid list-disc gap-1 pl-4">{warnings.map((w, i) => <li key={i}>{w}</li>)}</ul>
              <span className="mt-1 block">They will be kept in the rating's rationale.</span>
            </Callout>
          )}
          {model.data_provenance === "synthetic" && (
            <Callout tone="warn">This model was trained on synthetic data. Its output is useful for exploring the workflow, not as a real-world estimate.</Callout>
          )}
        </div>
      )}
    </Dialog>
  );
}

function EvaluatePanel({ model, datasets }: { model: ModelRecord; datasets: DatasetSummary[] }) {
  const candidates = useMemo(() => datasets.filter((d) => d.columns.some((c) => c.name === model.target)), [datasets, model.target]);
  const [datasetId, setDatasetId] = useState(candidates.find((d) => d.id !== model.dataset_id)?.id ?? candidates[0]?.id ?? "");
  const [result, setResult] = useState<EvaluateResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const run = async () => {
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      setResult(await analytics.evaluate(model.id, datasetId));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Evaluation failed.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Panel title="Evaluate against observed outcomes" description="Score this model on a separate dataset of real outcomes. This is the only evidence of real-world accuracy.">
      <div className="flex flex-wrap items-end gap-2">
        <label className="grid min-w-64 flex-1 gap-1 text-xs text-muted">
          Dataset with observed {model.target}
          <Select value={datasetId} onChange={(e) => setDatasetId(e.target.value)}>
            {candidates.length === 0 && <option value="">No dataset contains “{model.target}”</option>}
            {candidates.map((d) => (
              <option key={d.id} value={d.id}>{d.name} ({d.provenance}){d.id === model.dataset_id ? " · training data" : ""}</option>
            ))}
          </Select>
        </label>
        <Button loading={busy} disabled={!datasetId} onClick={() => void run()}>Evaluate</Button>
      </div>
      {datasetId === model.dataset_id && (
        <p className="mt-2 text-xs text-warn">
          {model.task === "forecast"
            ? "This is the training dataset. Only observations after the training series can be scored."
            : "This is the training dataset. Rows the model was trained on are excluded; any remaining rows are ones it did not see during fitting."}
        </p>
      )}
      {error && <Callout tone="bad" className="mt-3">{error}</Callout>}
      {result && (
        <div className="mt-4 grid gap-4">
          <p className="flex flex-wrap items-center gap-2 text-xs text-muted">
            <ProvenanceTag p={result.dataset_provenance} /> {result.rows_evaluated.toLocaleString()} rows evaluated
            {(result.rows_excluded_in_training ?? 0) > 0 && <span>· {result.rows_excluded_in_training!.toLocaleString()} excluded (used in training)</span>}
          </p>
          {comparisonSentence(result.comparison) && <p className="text-[13px] text-muted">{comparisonSentence(result.comparison)}</p>}
          <MetricsTable title="Observed-outcome metrics" metrics={result.metrics} baseline={result.baseline_metrics} />
          {[...result.warnings, ...result.limitations].length > 0 && (
            <ul className="grid grid-cols-1 gap-1">
              {[...result.warnings, ...result.limitations].map((w, i) => (
                <li key={i} className="flex gap-2 text-xs text-muted"><AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-warn" />{w}</li>
              ))}
            </ul>
          )}
        </div>
      )}
    </Panel>
  );
}

/** One sentence on how a forecast's intervals were checked and widened. */
function calibrationNote(model: ModelRecord): string {
  const c = model.interval_calibration!;
  const w = model.interval_widening ?? {};
  const widened = (w["80"] ?? 1) > 1 || (w["95"] ?? 1) > 1;
  const basis =
    c.method === "rolling origin"
      ? `Intervals were checked against forecasts from ${c.origins} earlier starting points (${c.horizon} periods ahead each, before the test period)`
      : "Intervals were checked against the validation period";
  return `${basis}; ${widened ? `they were widened ×${(w["80"] ?? 1).toFixed(2)} (80%) and ×${(w["95"] ?? 1).toFixed(2)} (95%) to cover those errors` : "the model's own widths already covered those errors"}. They are never narrowed.`;
}
