import { useMemo, useState } from "react";
import { Term } from "../../components/ui/Term";
import { RotateCcw } from "lucide-react";
import type { Distribution, DistributionKind, DistributionOverride } from "../../types/domain";
import type { UncertainVariable, VariableKind } from "../../engine/montecarlo/variables";
import { describeDistribution, mean, percentileLabel, quantile } from "../../engine/montecarlo/random";
import { Badge, ProvenanceBadge, provenanceLabel } from "../../components/ui/Display";
import { IconButton } from "../../components/ui/Button";
import { NumberInput, Segmented, Select } from "../../components/ui/Form";
import { cn } from "../../lib/cn";

const KIND_LABEL: Record<DistributionKind, string> = { triangular: "Triangular", normal: "Normal", uniform: "Uniform", fixed: "Fixed", quantiles: "Percentiles" };

/** Convert a distribution to another kind while preserving its center and rough spread. */
export function convertDistribution(d: Distribution, kind: DistributionKind, bounds: UncertainVariable["bounds"]): Distribution {
  const lo = quantile(d, 0.05);
  const hi = quantile(d, 0.95);
  const m = mean(d);
  switch (kind) {
    case "fixed":
      return { kind, value: round(m) };
    case "uniform":
      return { kind, min: round(lo), max: round(hi) };
    case "triangular":
      return { kind, min: round(lo), mode: round(m), max: round(hi) };
    case "normal":
      return { kind, mean: round(m), sd: round(Math.max(0.01, (hi - lo) / 3.29)), min: bounds.min, max: bounds.max };
    case "quantiles":
      return { kind, points: [0.1, 0.5, 0.9].map((p) => ({ p, value: round(quantile(d, p)) })), min: bounds.min, max: bounds.max };
  }
}

/** Variables grouped by scenario (weights under "Priorities (shared)"), in list order. */
function groupVariables(variables: UncertainVariable[], scenarioNames: Record<string, string>): Array<[string, UncertainVariable[]]> {
  const map = new Map<string, UncertainVariable[]>();
  for (const v of variables) {
    const k = v.scenarioId ? scenarioNames[v.scenarioId] ?? "Scenario" : "Priorities (shared)";
    map.set(k, [...(map.get(k) ?? []), v]);
  }
  return [...map.entries()];
}

const KIND_NAME: Record<VariableKind, string> = { rating: "Rating", weight: "Weight", cost: "Cost", time: "Duration" };

/** "Rating: Growth", "Weight: Risk", or just "Cost" / "Duration". */
function variableName(v: UncertainVariable): string {
  if (v.kind === "cost" || v.kind === "time") return KIND_NAME[v.kind];
  const name = v.kind === "weight" ? v.label.replace("Importance of ", "") : v.shortLabel.split(" · ")[1] ?? v.shortLabel;
  return `${KIND_NAME[v.kind]}: ${name}`;
}

/** Distribution in words with grouped digits (costs whole, everything else to one decimal). */
function printedDistribution(d: Distribution, kind: VariableKind): string {
  const digits = kind === "cost" ? 0 : 1;
  const n = (x: number) => x.toLocaleString(undefined, { minimumFractionDigits: digits, maximumFractionDigits: digits });
  switch (d.kind) {
    case "fixed":
      return `Fixed at ${n(d.value)}`;
    case "uniform":
      return `Uniform ${n(d.min)} to ${n(d.max)}`;
    case "triangular":
      return `Triangular ${n(d.min)} / ${n(d.mode)} / ${n(d.max)}`;
    case "normal":
      return `Normal, mean ${n(d.mean)}, SD ${n(d.sd)}${d.min != null || d.max != null ? `, kept within ${d.min != null ? n(d.min) : "−∞"} to ${d.max != null ? n(d.max) : "∞"}` : ""}`;
    case "quantiles":
      return `Percentiles ${d.points.map((q) => `${percentileLabel(q.p)} ${n(q.value)}`).join(", ")}`;
  }
}

/**
 * Read-only list of every variable and its distribution, for printing: the
 * editor above is collapsed, shows one group at a time and is made of form
 * fields, none of which reads well on paper.
 */
export function UncertainVariablesTable({ variables, scenarioNames }: { variables: UncertainVariable[]; scenarioNames: Record<string, string> }) {
  const groups = groupVariables(variables, scenarioNames);
  return (
    <div className="grid grid-cols-1 gap-3">
      <p className="text-xs text-muted">
        All {variables.length} variables. Triangular values are low / most likely / high. “Custom” marks a distribution you edited; the rest use the defaults described above.
      </p>
      {groups.map(([name, vars]) => (
        <table key={name} className="w-full table-fixed break-inside-avoid text-left text-[12px]">
          <caption className="eyebrow pb-1 text-left">{name}</caption>
          <colgroup>
            <col className="w-[38%]" />
            <col className="w-[40%]" />
            <col className="w-[22%]" />
          </colgroup>
          <thead>
            <tr className="border-b border-line text-[10px] uppercase tracking-wider text-subtle">
              <th className="py-1 pr-3 font-medium">Variable</th>
              <th className="py-1 pr-3 font-medium">Distribution</th>
              <th className="py-1 font-medium">Set by</th>
            </tr>
          </thead>
          <tbody>
            {vars.map((v) => (
              <tr key={v.key} className="border-b border-line/60 align-top last:border-0">
                <td className="py-1 pr-3">
                  {variableName(v)}
                  {v.note && <span className="block text-[10px] text-subtle">{v.note}</span>}
                </td>
                <td className="num py-1 pr-3">
                  {printedDistribution(v.distribution, v.kind)} <span className="text-subtle">{v.unit}</span>
                </td>
                <td className="py-1">{v.overridden ? "Custom" : "Default"} · {provenanceLabel(v.source)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ))}
    </div>
  );
}

function round(x: number) {
  return Math.round(x * 100) / 100;
}

function DistributionFields({
  d,
  onChange,
  unit,
  bounds,
}: {
  d: Distribution;
  onChange: (d: Distribution) => void;
  unit: string;
  bounds: UncertainVariable["bounds"];
}) {
  // Values outside the variable's hard bounds (e.g. a rating above 10) are pulled back inside.
  const clamp = (v: number) => Math.min(bounds.max ?? Infinity, Math.max(bounds.min ?? -Infinity, v));
  const num = (label: string, value: number | null, set: (v: number) => void, free = false) => (
    <label className="grid grid-cols-1 gap-0.5">
      <span className="text-[10px] uppercase tracking-wider text-subtle">{label}</span>
      <NumberInput
        aria-label={label}
        value={value}
        step={0.1}
        min={free ? 0 : bounds.min ?? undefined}
        max={free ? undefined : bounds.max ?? undefined}
        onChange={(v) => v != null && set(free ? v : clamp(v))}
        className="h-7 w-24 text-xs"
      />
    </label>
  );
  return (
    <div className="flex flex-wrap items-end gap-2">
      {d.kind === "fixed" && num("Value", d.value, (v) => onChange({ ...d, value: v }))}
      {d.kind === "uniform" && (
        <>
          {num("Min", d.min, (v) => onChange({ ...d, min: v }))}
          {num("Max", d.max, (v) => onChange({ ...d, max: v }))}
        </>
      )}
      {d.kind === "triangular" && (
        <>
          {num("Pessimistic", d.min, (v) => onChange({ ...d, min: v }))}
          {num("Most likely", d.mode, (v) => onChange({ ...d, mode: v }))}
          {num("Optimistic", d.max, (v) => onChange({ ...d, max: v }))}
        </>
      )}
      {d.kind === "normal" && (
        <>
          {num("Mean", d.mean, (v) => onChange({ ...d, mean: v }))}
          {num("Std dev", d.sd, (v) => onChange({ ...d, sd: Math.max(0, v) }), true)}
        </>
      )}
      {d.kind === "quantiles" &&
        d.points.map((q, i) => (
          <span key={q.p}>{num(percentileLabel(q.p), q.value, (v) => onChange({ ...d, points: d.points.map((x, j) => (j === i ? { ...x, value: v } : x)) }))}</span>
        ))}
      <span className="pb-1.5 text-[11px] text-subtle">{unit}</span>
    </div>
  );
}

export function UncertaintyEditor({
  variables,
  scenarioNames,
  onOverride,
  onReset,
}: {
  variables: UncertainVariable[];
  scenarioNames: Record<string, string>;
  onOverride: (key: string, override: DistributionOverride | null) => void;
  onReset: () => void;
}) {
  const [group, setGroup] = useState<VariableKind | "all">("rating");
  const overriddenCount = variables.filter((v) => v.overridden).length;
  const shown = useMemo(() => variables.filter((v) => group === "all" || v.kind === group), [variables, group]);
  const groups = useMemo(() => groupVariables(shown, scenarioNames), [shown, scenarioNames]);

  return (
    <div className="grid grid-cols-1 gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Segmented<VariableKind | "all">
          size="sm"
          label="Variable group"
          value={group}
          onChange={setGroup}
          options={[
            { value: "rating", label: "Ratings" },
            { value: "weight", label: "Weights" },
            { value: "cost", label: "Cost" },
            { value: "time", label: "Duration" },
            { value: "all", label: "All" },
          ]}
        />
        <p className="text-xs text-muted">
          Shapes: <Term id="triangular">triangular</Term>, <Term id="uniform">uniform</Term>, <Term id="normal">normal</Term>, <Term id="percentiles">percentiles</Term> or a fixed value.
        </p>
        {overriddenCount > 0 && (
          <button type="button" onClick={onReset} className="inline-flex items-center gap-1.5 text-xs text-muted hover:text-fg">
            <RotateCcw className="size-3" /> Reset {overriddenCount} override{overriddenCount === 1 ? "" : "s"}
          </button>
        )}
      </div>

      {groups.length === 0 && <p className="text-[13px] text-subtle">No variables in this group. Add cost or duration estimates in the Scenarios tab to simulate them.</p>}

      {groups.map(([name, vars]) => (
        <div key={name}>
          <p className="eyebrow mb-1.5">{name}</p>
          <ul className="divide-y divide-line/60 rounded-md border border-line">
            {vars.map((v) => (
              <li key={v.key} className={cn("grid gap-2 px-3 py-2.5 lg:grid-cols-[minmax(0,200px)_120px_1fr_auto] lg:items-center", v.overridden && "bg-accent-soft/40")}>
                <div className="min-w-0">
                  <p className="truncate text-[13px] text-fg" title={v.label}>{v.kind === "weight" ? v.label.replace("Importance of ", "") : v.shortLabel.split(" · ")[1] ?? v.shortLabel}</p>
                  <div className="mt-0.5 flex items-center gap-1.5">
                    {v.overridden ? <Badge tone="accent">Custom</Badge> : <span className="text-[11px] text-subtle">Default</span>}
                    <ProvenanceBadge source={v.source} compact />
                  </div>
                </div>
                <Select
                  aria-label={`Distribution for ${v.label}`}
                  value={v.distribution.kind}
                  onChange={(e) => onOverride(v.key, { distribution: convertDistribution(v.distribution, e.target.value as DistributionKind, v.bounds), source: "user" })}
                  className="h-7 text-xs"
                >
                  {(Object.keys(KIND_LABEL) as DistributionKind[]).map((k) => (
                    <option key={k} value={k}>{KIND_LABEL[k]}</option>
                  ))}
                </Select>
                <div>
                  <DistributionFields d={v.distribution} unit={v.unit} bounds={v.bounds} onChange={(d) => onOverride(v.key, { distribution: d, source: "user", note: v.note })} />
                  {v.note && <p className="mt-1 text-[11px] text-prov-model">{v.note}</p>}
                </div>
                <div className="flex items-center gap-2 justify-self-end">
                  <span className="hidden text-[11px] text-subtle xl:inline">{describeDistribution(v.distribution)}</span>
                  <IconButton size="sm" label={`Reset ${v.label}`} disabled={!v.overridden} onClick={() => onOverride(v.key, null)}>
                    <RotateCcw className="size-3.5" />
                  </IconButton>
                </div>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}
