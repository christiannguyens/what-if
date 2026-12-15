import { useState } from "react";
import { AlertTriangle, ChevronRight, FileUp, FlaskConical, Info, Trash2, XCircle } from "lucide-react";
import { analytics, AnalyticsError, type DataProvenance, type DatasetDetail, type DatasetSummary } from "../../services/analytics/analyticsClient";
import { Button, IconButton } from "../../components/ui/Button";
import { Badge, Callout, EmptyState, Panel, Spinner } from "../../components/ui/Display";
import { Field, Input, Textarea } from "../../components/ui/Form";
import { ConfirmDialog } from "../../components/ui/Overlay";
import { useToast } from "../../components/ui/Toast";
import { relativeTime } from "../../lib/format";
import { cn } from "../../lib/cn";

export function ProvenanceTag({ p }: { p: DataProvenance }) {
  return p === "synthetic" ? (
    <Badge tone="warn" title="Generated data. Not real-world observations."><FlaskConical className="size-3" />Synthetic</Badge>
  ) : (
    <Badge tone="good" title="Declared by the uploader as real historical data">Real</Badge>
  );
}

export function DatasetsPanel({ datasets, onChanged, onTrain }: { datasets: DatasetSummary[]; onChanged: () => Promise<void>; onTrain: () => void }) {
  const [detail, setDetail] = useState<DatasetDetail | null>(null);
  const [loadingId, setLoadingId] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<DatasetSummary | null>(null);
  const toast = useToast();

  const open = async (id: string) => {
    setLoadingId(id);
    try {
      setDetail(await analytics.getDataset(id));
    } catch (e) {
      toast.push({ title: "Could not open dataset", description: e instanceof Error ? e.message : undefined, tone: "error" });
    } finally {
      setLoadingId(null);
    }
  };

  return (
    <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_380px]">
      <div className="grid min-w-0 content-start gap-6">
        <Panel title="Datasets" description="Every dataset declares its provenance and source. Synthetic samples can't be deleted." bodyClassName="p-0">
          {datasets.length === 0 ? (
            <div className="p-4"><EmptyState title="No datasets" description="Import a CSV to get started." /></div>
          ) : (
            <ul>
              {datasets.map((d) => {
                const errors = d.issues.filter((i) => i.severity === "error").length;
                const warnings = d.issues.filter((i) => i.severity === "warning").length;
                return (
                  <li key={d.id} className={cn("flex items-center gap-3 border-b border-line px-4 py-3 last:border-0", detail?.id === d.id && "bg-surface-2")}>
                    <button type="button" onClick={() => void open(d.id)} className="min-w-0 flex-1 text-left">
                      <span className="flex flex-wrap items-center gap-2">
                        <span className="truncate text-[13px] font-medium">{d.name}</span>
                        <ProvenanceTag p={d.provenance} />
                        {d.is_sample && <Badge>Sample</Badge>}
                      </span>
                      <span className="mt-0.5 flex flex-wrap gap-x-3 text-xs text-subtle">
                        <span className="num">{d.rows.toLocaleString()} rows × {d.columns.length} cols</span>
                        {errors > 0 && <span className="text-bad">{errors} error{errors === 1 ? "" : "s"}</span>}
                        {warnings > 0 && <span className="text-warn">{warnings} warning{warnings === 1 ? "" : "s"}</span>}
                        <span>{relativeTime(d.created_at)}</span>
                      </span>
                    </button>
                    {loadingId === d.id ? <Spinner /> : <ChevronRight className="size-4 text-subtle" aria-hidden />}
                    {!d.is_sample && (
                      <IconButton label={`Delete ${d.name}`} tone="danger" onClick={() => setPendingDelete(d)}>
                        <Trash2 className="size-4" />
                      </IconButton>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </Panel>

        {detail && <DatasetDetailView detail={detail} onTrain={onTrain} />}
      </div>

      <ImportForm
        onImported={async (d) => {
          await onChanged();
          await open(d.id);
        }}
      />

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        onCancel={() => setPendingDelete(null)}
        onConfirm={async () => {
          if (!pendingDelete) return;
          try {
            await analytics.deleteDataset(pendingDelete.id);
            if (detail?.id === pendingDelete.id) setDetail(null);
            await onChanged();
            toast.push({ title: "Dataset deleted", tone: "success" });
          } catch (e) {
            toast.push({ title: "Could not delete", description: e instanceof Error ? e.message : undefined, tone: "error" });
          }
          setPendingDelete(null);
        }}
        title="Delete dataset?"
        description={<>“{pendingDelete?.name}” will be removed. Models trained on it keep their recorded metadata.</>}
        confirmLabel="Delete"
      />
    </div>
  );
}

function DatasetDetailView({ detail, onTrain }: { detail: DatasetDetail; onTrain: () => void }) {
  const cols = detail.columns.map((c) => c.name);
  return (
    <Panel
      title={
        <span className="flex items-center gap-2">
          {detail.name} <ProvenanceTag p={detail.provenance} />
        </span>
      }
      description={<>Source: {detail.source}{detail.notes ? ` · ${detail.notes}` : ""}</>}
      actions={<Button size="sm" variant="primary" onClick={onTrain}>Train a model</Button>}
    >
      <div className="grid grid-cols-1 gap-5">
        {detail.issues.length > 0 && (
          <div>
            <p className="eyebrow mb-2">Validation report</p>
            <ul className="grid grid-cols-1 gap-1.5">
              {detail.issues.map((i, k) => {
                const Icon = i.severity === "error" ? XCircle : i.severity === "warning" ? AlertTriangle : Info;
                return (
                  <li key={k} className="flex gap-2 text-[13px]">
                    <Icon className={cn("mt-0.5 size-3.5 shrink-0", i.severity === "error" ? "text-bad" : i.severity === "warning" ? "text-warn" : "text-muted")} aria-hidden />
                    <span className="text-muted">
                      {i.column && <span className="num text-fg">{i.column}: </span>}
                      {i.message}
                    </span>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
        <div>
          <p className="eyebrow mb-2">Columns</p>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] text-[13px]">
              <thead>
                <tr className="border-b border-line text-[11px] uppercase tracking-wider text-subtle">
                  {["Column", "Type", "Missing", "Unique", "Min", "Mean", "Max"].map((h, i) => (
                    <th key={h} className={cn("px-2 py-2 font-medium", i > 1 ? "text-right" : "text-left")}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {detail.columns.map((c) => (
                  <tr key={c.name} className="border-b border-line/60 last:border-0">
                    <td className="num px-2 py-1.5 text-fg">{c.name}</td>
                    <td className="px-2 py-1.5"><Badge>{c.dtype}</Badge></td>
                    <td className={cn("num px-2 py-1.5 text-right", c.missing ? "text-warn" : "text-muted")}>{c.missing ? `${c.missing} (${c.missing_pct.toFixed(1)}%)` : "0"}</td>
                    <td className="num px-2 py-1.5 text-right text-muted">{c.unique}</td>
                    <td className="num px-2 py-1.5 text-right text-muted">{fmt(c.min)}</td>
                    <td className="num px-2 py-1.5 text-right text-muted">{fmt(c.mean)}</td>
                    <td className="num px-2 py-1.5 text-right text-muted">{fmt(c.max)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
        <div>
          <p className="eyebrow mb-2">Preview (first {detail.preview.length} rows)</p>
          <div className="max-h-72 overflow-auto rounded-md border border-line">
            <table className="w-full text-xs">
              <thead className="sticky top-0 bg-surface-2">
                <tr>
                  {cols.map((c) => (
                    <th key={c} className="num whitespace-nowrap px-2 py-1.5 text-left font-medium text-muted">{c}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {detail.preview.map((row, i) => (
                  <tr key={i} className="border-t border-line/60">
                    {cols.map((c) => (
                      <td key={c} className="num whitespace-nowrap px-2 py-1 text-fg">{row[c] == null || row[c] === "" ? <span className="text-warn">∅</span> : String(row[c])}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </Panel>
  );
}

function fmt(v: number | null) {
  if (v == null) return "—";
  return Math.abs(v) >= 1000 ? v.toLocaleString(undefined, { maximumFractionDigits: 0 }) : v.toFixed(2);
}

function ImportForm({ onImported }: { onImported: (d: DatasetSummary) => Promise<void> }) {
  const [file, setFile] = useState<File | null>(null);
  const [name, setName] = useState("");
  const [provenance, setProvenance] = useState<DataProvenance | null>(null);
  const [source, setSource] = useState("");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<AnalyticsError | null>(null);
  const toast = useToast();

  const canSubmit = file && name.trim() && provenance && source.trim().length >= 1 && !busy;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!file || !provenance) return;
    if (file.size > 10 * 1024 * 1024) {
      setError(new AnalyticsError("file_too_large", "Files must be 10 MB or smaller.", 413));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const d = await analytics.uploadDataset({ file, name: name.trim(), provenance, source: source.trim(), notes: notes.trim() || undefined });
      toast.push({ title: "Dataset imported", description: `${d.rows.toLocaleString()} rows · ${d.issues.length} validation note${d.issues.length === 1 ? "" : "s"}`, tone: "success" });
      setFile(null);
      setName("");
      setProvenance(null);
      setSource("");
      setNotes("");
      await onImported(d);
    } catch (err) {
      setError(err instanceof AnalyticsError ? err : new AnalyticsError("unknown", "Import failed.", null));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Panel title="Import CSV" description="Up to 10 MB. You'll get a validation report for missing values, malformed rows, mixed types and duplicates." className="self-start">
      <form onSubmit={submit} className="grid grid-cols-1 gap-4">
        <label className={cn("flex cursor-pointer flex-col items-center justify-center gap-2 rounded-md border border-dashed px-4 py-6 text-center transition-colors", file ? "border-accent/50 bg-accent-soft/40" : "border-line-strong hover:border-[#36475a]")}>
          <FileUp className="size-5 text-muted" aria-hidden />
          <span className="text-[13px] text-fg">{file ? file.name : "Choose a .csv file"}</span>
          {file && <span className="num text-xs text-subtle">{(file.size / 1024).toFixed(1)} KB</span>}
          <input
            type="file"
            accept=".csv,text/csv"
            className="sr-only"
            onChange={(e) => {
              const f = e.target.files?.[0] ?? null;
              setFile(f);
              if (f && !name) setName(f.name.replace(/\.csv$/i, ""));
            }}
          />
        </label>
        <Field label="Name">{(p) => <Input {...p} value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />}</Field>
        <fieldset>
          <legend className="text-[13px] font-medium">Provenance <span className="text-xs font-normal text-subtle">Required</span></legend>
          <div className="mt-1.5 grid grid-cols-2 gap-2">
            {(["real", "synthetic"] as const).map((p) => (
              <label key={p} className={cn("cursor-pointer rounded-md border p-2.5 text-xs transition-colors", provenance === p ? "border-accent bg-accent-soft" : "border-line-strong hover:border-[#36475a]")}>
                <input type="radio" name="provenance" value={p} checked={provenance === p} onChange={() => setProvenance(p)} className="sr-only" />
                <span className="block text-[13px] font-medium capitalize text-fg">{p}</span>
                <span className="text-muted">{p === "real" ? "Observed historical records" : "Generated or simulated data"}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <Field label="Source" hint="Where the data came from: an organization, a URL or a collection method.">
          {(p) => <Input {...p} value={source} maxLength={500} onChange={(e) => setSource(e.target.value)} placeholder="e.g. Household budget records 2019–2024" />}
        </Field>
        <Field label="Notes" optional>{(p) => <Textarea {...p} rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />}</Field>
        {error && (
          <Callout tone="bad" title="Import rejected">
            {error.message}
            {error.code === "provenance_conflict" && " This file is identical to a synthetic sample and can't be labeled as real."}
          </Callout>
        )}
        <Button type="submit" variant="primary" loading={busy} disabled={!canSubmit}>Import & validate</Button>
      </form>
    </Panel>
  );
}
