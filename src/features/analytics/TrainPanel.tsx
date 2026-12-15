import { useMemo, useState } from "react";
import { Term } from "../../components/ui/Term";
import { FlaskConical } from "lucide-react";
import { ALGORITHMS, analytics, AnalyticsError, type DatasetSummary, type ModelRecord, type Task } from "../../services/analytics/analyticsClient";
import { Button } from "../../components/ui/Button";
import { Callout, EmptyState, Panel } from "../../components/ui/Display";
import { Field, Input, NumberInput, Segmented, Select } from "../../components/ui/Form";
import { useToast } from "../../components/ui/Toast";
import { ProvenanceTag } from "./DatasetsPanel";
import { cn } from "../../lib/cn";

export function TrainPanel({ datasets, onTrained }: { datasets: DatasetSummary[]; onTrained: (m: ModelRecord) => Promise<void> }) {
  const toast = useToast();
  const [datasetId, setDatasetId] = useState(datasets[0]?.id ?? "");
  const dataset = datasets.find((d) => d.id === datasetId);
  const [task, setTask] = useState<Task>("regression");
  const [target, setTarget] = useState("");
  const [features, setFeatures] = useState<string[]>([]);
  const [timeColumn, setTimeColumn] = useState("");
  const [algorithm, setAlgorithm] = useState("linear");
  const [name, setName] = useState("");
  const [seed, setSeed] = useState<number | null>(42);
  const [validation, setValidation] = useState(0.15);
  const [test, setTest] = useState(0.15);
  const [horizon, setHorizon] = useState<number | null>(12);
  const [seasonal, setSeasonal] = useState<number | null>(null);
  const [targetUnit, setTargetUnit] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<AnalyticsError | null>(null);

  const columns = useMemo(() => dataset?.columns ?? [], [dataset]);
  const idLike = useMemo(() => new Set((dataset?.issues ?? []).filter((i) => i.code === "possible_id_column").map((i) => i.column)), [dataset]);
  // Yes/no columns are classification targets, not regression targets.
  const numericCols = columns.filter((c) => c.dtype === "numeric" || c.dtype === "integer");
  // Forecasts need real dates; for a chronological split an integer year (or period number) works too.
  const timeCols = columns.filter((c) => c.dtype === "datetime" || (task !== "forecast" && c.dtype === "integer"));
  const targetOptions = task === "classification" ? columns.filter((c) => c.unique >= 2 && c.unique <= 20) : numericCols;

  const chooseDataset = (id: string) => {
    setDatasetId(id);
    setTarget("");
    setFeatures([]);
    setTimeColumn("");
  };
  const chooseTask = (t: Task) => {
    setTask(t);
    setAlgorithm(ALGORITHMS[t][0].value);
    setTarget("");
    setFeatures([]);
  };
  const chooseTarget = (t: string) => {
    setTarget(t);
    // Sensible default: every other usable column except dates, free text and
    // identifier-like columns. (A continuous measurement can be unique on every row.)
    setFeatures(columns.filter((c) => c.name !== t && c.dtype !== "datetime" && c.dtype !== "text" && !idLike.has(c.name)).map((c) => c.name));
  };

  if (datasets.length === 0) return <EmptyState title="No datasets yet" description="Import a dataset first." />;

  const valid = dataset && target && algorithm && (task === "forecast" ? Boolean(timeColumn) : features.length > 0) && validation + test <= 0.6;

  const submit = async () => {
    if (!dataset || !valid) return;
    setBusy(true);
    setError(null);
    try {
      const model = await analytics.train({
        dataset_id: dataset.id,
        task,
        target,
        features: task === "forecast" ? [] : features.filter((f) => f !== target && f !== timeColumn),
        time_column: timeColumn || null,
        algorithm,
        name: name.trim() || null,
        seed: seed ?? 42,
        split: { validation, test, strategy: timeColumn ? "time" : "random" },
        horizon: horizon ?? 12,
        seasonal_period: seasonal,
        target_unit: task === "classification" ? null : targetUnit.trim() || null,
      });
      const verdict = model.comparison?.verdict ?? (model.beats_baseline ? "better" : "inconclusive");
      toast.push({
        title: `Trained ${model.name} v${model.version}`,
        description:
          verdict === "better"
            ? "Better than its baseline on the test set (95% interval excludes no difference)."
            : verdict === "worse"
              ? "Worse than its baseline on the test set."
              : "The test set cannot tell it apart from its baseline.",
        tone: verdict === "better" ? "success" : "warn",
      });
      await onTrained(model);
    } catch (e) {
      setError(e instanceof AnalyticsError ? e : new AnalyticsError("unknown", "Training failed.", null));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_340px]">
      <Panel title="Train a model" description="Data is split before any preprocessing. Imputation, scaling and encoding are fit on the training rows only.">
        <div className="grid grid-cols-1 gap-5">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Dataset">
              {(p) => (
                <Select {...p} value={datasetId} onChange={(e) => chooseDataset(e.target.value)}>
                  {datasets.map((d) => (
                    <option key={d.id} value={d.id}>{d.name} ({d.provenance})</option>
                  ))}
                </Select>
              )}
            </Field>
            <div>
              <p className="mb-1.5 text-[13px] font-medium">Task</p>
              <Segmented<Task>
                label="Task"
                value={task}
                onChange={chooseTask}
                options={[
                  { value: "regression", label: "Regression" },
                  { value: "classification", label: "Classification" },
                  { value: "forecast", label: "Forecast" },
                ]}
              />
            </div>
          </div>
          {dataset && (
            <p className="flex items-center gap-2 text-xs text-muted">
              <ProvenanceTag p={dataset.provenance} /> {dataset.rows.toLocaleString()} rows · {dataset.source}
            </p>
          )}

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <Field label={task === "classification" ? "Target (class label)" : "Target (value to predict)"}>
              {(p) => (
                <Select {...p} value={target} onChange={(e) => chooseTarget(e.target.value)}>
                  <option value="">Select…</option>
                  {targetOptions.map((c) => (
                    <option key={c.name} value={c.name}>{c.name}</option>
                  ))}
                </Select>
              )}
            </Field>
            <Field label={task === "forecast" ? "Time column" : "Time column"} optional={task !== "forecast"} hint={task === "forecast" ? undefined : "If set, the split is chronological."}>
              {(p) => (
                <Select {...p} value={timeColumn} onChange={(e) => setTimeColumn(e.target.value)}>
                  <option value="">{task === "forecast" ? "Select…" : "None"}</option>
                  {timeCols.map((c) => (
                    <option key={c.name} value={c.name}>{c.name}</option>
                  ))}
                </Select>
              )}
            </Field>
            <Field label="Algorithm">
              {(p) => (
                <Select {...p} value={algorithm} onChange={(e) => setAlgorithm(e.target.value)}>
                  {ALGORITHMS[task].map((a) => (
                    <option key={a.value} value={a.value}>{a.label}</option>
                  ))}
                </Select>
              )}
            </Field>
          </div>

          {task !== "forecast" && target && (
            <div>
              <p className="mb-2 text-[13px] font-medium">Features <span className="text-xs font-normal text-subtle">{features.length} selected</span></p>
              <div className="flex flex-wrap gap-1.5">
                {columns
                  .filter((c) => c.name !== target && c.name !== timeColumn)
                  .map((c) => {
                    const on = features.includes(c.name);
                    return (
                      <button
                        key={c.name}
                        type="button"
                        aria-pressed={on}
                        onClick={() => setFeatures((f) => (on ? f.filter((x) => x !== c.name) : [...f, c.name]))}
                        className={cn("num rounded-md border px-2 py-1 text-xs transition-colors", on ? "border-accent/60 bg-accent-soft text-fg" : "border-line-strong text-muted hover:text-fg")}
                      >
                        {c.name} <span className="text-subtle">· {c.dtype}</span>
                      </button>
                    );
                  })}
              </div>
            </div>
          )}

          {task !== "classification" && target && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
              <Field label="Unit of the target" optional hint="e.g. USD, months. Checked when a prediction is used in a scenario.">
                {(p) => <Input {...p} value={targetUnit} maxLength={40} onChange={(e) => setTargetUnit(e.target.value)} placeholder="e.g. USD" />}
              </Field>
            </div>
          )}

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
            <Field label="Validation share" hint="Used to select settings.">
              {(p) => <NumberInput {...p} min={0.05} max={0.45} step={0.05} value={validation} onChange={(v) => v != null && setValidation(Math.min(0.45, Math.max(0.05, v)))} />}
            </Field>
            <Field label="Test share" hint="Evaluated once, at the end.">
              {(p) => <NumberInput {...p} min={0.05} max={0.45} step={0.05} value={test} onChange={(v) => v != null && setTest(Math.min(0.45, Math.max(0.05, v)))} />}
            </Field>
            <Field label="Seed" hint="Same seed, same result.">
              {(p) => <NumberInput {...p} min={0} value={seed} onChange={(v) => setSeed(v == null ? null : Math.max(0, Math.round(v)))} />}
            </Field>
            {task === "forecast" ? (
              <Field label="Horizon" hint="Periods ahead.">
                {(p) => <NumberInput {...p} min={1} max={120} value={horizon} onChange={(v) => setHorizon(v == null ? null : Math.min(120, Math.max(1, Math.round(v))))} />}
              </Field>
            ) : (
              <Field label="Model name" optional>
                {(p) => <Input {...p} value={name} maxLength={120} onChange={(e) => setName(e.target.value)} placeholder="Auto" />}
              </Field>
            )}
          </div>
          {task === "forecast" && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
              <Field label="Seasonal period" optional hint="Blank: inferred from the dates (e.g. 12 for monthly).">
                {(p) => <NumberInput {...p} min={2} max={366} value={seasonal} onChange={(v) => setSeasonal(v == null ? null : Math.round(v))} />}
              </Field>
              <Field label="Model name" optional className="sm:col-span-2">
                {(p) => <Input {...p} value={name} maxLength={120} onChange={(e) => setName(e.target.value)} placeholder="Auto" />}
              </Field>
            </div>
          )}
          {validation + test > 0.6 && <p className="text-xs text-bad">Validation and test shares together must be 0.6 or less.</p>}
          {error && (
            <Callout tone="bad" title="Training failed">
              {error.message}
              {Array.isArray(error.details) && error.details.length > 0 && (
                <ul className="mt-1 list-disc pl-4 text-xs">
                  {(error.details as Array<{ msg?: string; message?: string }>).slice(0, 4).map((d, i) => (
                    <li key={i}>{d.msg ?? d.message ?? JSON.stringify(d)}</li>
                  ))}
                </ul>
              )}
            </Callout>
          )}
          <div className="flex justify-end">
            <Button variant="primary" icon={<FlaskConical className="size-4" />} loading={busy} disabled={!valid} onClick={() => void submit()}>
              {busy ? "Training…" : "Train & evaluate"}
            </Button>
          </div>
        </div>
      </Panel>

      <Panel title="What happens" className="self-start">
        <ol className="grid list-decimal gap-2 pl-4 text-[13px] leading-relaxed text-muted">
          <li>Rows with a missing target are dropped and reported.</li>
          <li>Data is split into train, validation and test sets. With a time column the split is chronological, with no shuffling.</li>
          <li>Preprocessing is fit on training rows only, so test data never leaks into the model.</li>
          <li>Settings are chosen on validation. The test set is scored once.</li>
          <li>Metrics are reported next to a naive <Term id="baseline">baseline</Term> (mean, class frequencies or last value). A <Term id="bootstrap">bootstrap interval</Term> says whether the model is better, worse, or indistinguishable.</li>
          <li>Repeated rows are kept together in one split, so the test set never contains a copy of a training row.</li>
          <li>Each training run of the same name and task creates a new version.</li>
        </ol>
      </Panel>
    </div>
  );
}
