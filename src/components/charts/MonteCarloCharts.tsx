/**
 * Visualizations of Monte Carlo and sensitivity results.
 */
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { Comparison, MonteCarloResult, ScenarioOutcome, Stats } from "../../engine/montecarlo/monteCarlo";
import type { ImportanceEntry, TornadoEntry } from "../../engine/montecarlo/sensitivity";
import { AXIS, ChartTooltip, DataTable, HoverTip, ScenarioChip, scenarioColor } from "./common";
import { cn } from "../../lib/cn";

/** Overlaid score distributions (frequency polygons) for every scenario. */
export function ScoreDistributionChart({ result, height = 260 }: { result: MonteCarloResult; height?: number }) {
  const { bins, counts } = result.scoreHistogram;
  const data = bins.map((b, i) => {
    const row: Record<string, number> = { x: (b.x0 + b.x1) / 2 };
    for (const s of result.scenarios) row[s.scenarioId] = (counts[s.scenarioId]?.[i] ?? 0) / result.trials;
    return row;
  });
  return (
    <div style={{ height }} className="w-full">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: -12 }}>
          <CartesianGrid vertical={false} stroke="#1e2a36" />
          <XAxis dataKey="x" type="number" domain={["dataMin", "dataMax"]} tickFormatter={(v: number) => v.toFixed(0)} {...AXIS} tickLine={false} />
          <YAxis tickFormatter={(v: number) => `${Math.round(v * 100)}%`} {...AXIS} tickLine={false} axisLine={false} width={44} />
          {result.scenarios.map((s) => (
            <Area key={s.scenarioId} type="monotone" dataKey={s.scenarioId} name={s.name} stroke={scenarioColor(s.slot)} strokeWidth={2} fill={scenarioColor(s.slot)} fillOpacity={0.1} isAnimationActive animationDuration={450} />
          ))}
          {result.scenarios.map((s) => (
            <ReferenceLine key={`m-${s.scenarioId}`} x={s.score.p50} stroke={scenarioColor(s.slot)} strokeOpacity={0.7} />
          ))}
          <Tooltip
            content={({ active, payload, label }) => (
              <ChartTooltip
                active={active}
                label={`Score ≈ ${Number(label).toFixed(1)}`}
                rows={(payload ?? []).map((p) => {
                  const s = result.scenarios.find((x) => x.scenarioId === p.dataKey);
                  return { color: s ? scenarioColor(s.slot) : undefined, name: s?.name ?? "", value: `${((p.value as number) * 100).toFixed(1)}% of trials` };
                })}
              />
            )}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

/** P5–P95 whisker, P10–P90 band, P25–P75 box and median tick per scenario. */
export function PercentileStrip({
  items,
  domain,
  format = (v) => v.toFixed(1),
  label,
}: {
  items: Array<{ slot: number; name: string; stats: Stats }>;
  domain: [number, number];
  format?: (v: number) => string;
  label: string;
}) {
  const [lo, hi] = domain;
  const pos = (v: number) => `${((v - lo) / Math.max(1e-9, hi - lo)) * 100}%`;
  const w = (a: number, b: number) => `max(2px, ${((b - a) / Math.max(1e-9, hi - lo)) * 100}%)`;
  return (
    <div className="grid grid-cols-1 gap-3" aria-label={label}>
      {items.map(({ slot, name, stats }) => (
        <div key={slot} className="grid grid-cols-[minmax(0,96px)_minmax(0,1fr)] sm:grid-cols-[minmax(0,160px)_minmax(0,1fr)] items-center gap-3">
          <ScenarioChip slot={slot} name={name} className="text-[13px] text-fg" />
          <HoverTip
            content={
              <span className="grid grid-cols-[auto_auto] gap-x-3 gap-y-0.5">
                <span className="col-span-2 mb-0.5 font-medium">{name}</span>
                <span className="text-muted">Pessimistic (P10)</span><span className="num text-right">{format(stats.p10)}</span>
                <span className="text-muted">Median (P50)</span><span className="num text-right">{format(stats.p50)}</span>
                <span className="text-muted">Optimistic (P90)</span><span className="num text-right">{format(stats.p90)}</span>
                <span className="text-muted">Mean ± SD</span><span className="num text-right">{format(stats.mean)} ± {format(stats.sd)}</span>
              </span>
            }
          >
            <div className="relative h-7">
              <div className="absolute inset-x-0 top-1/2 h-px bg-line" />
              <div className="absolute top-1/2 h-px -translate-y-1/2" style={{ left: pos(stats.p5), width: w(stats.p5, stats.p95), background: scenarioColor(slot), opacity: 0.6 }} />
              <div className="absolute inset-y-[9px] rounded-[3px] opacity-30" style={{ left: pos(stats.p10), width: w(stats.p10, stats.p90), background: scenarioColor(slot) }} />
              <div className="absolute inset-y-[6px] rounded-[3px] opacity-80" style={{ left: pos(stats.p25), width: w(stats.p25, stats.p75), background: scenarioColor(slot) }} />
              <div className="absolute inset-y-[3px] w-[2px] -translate-x-1/2 rounded-full bg-fg" style={{ left: pos(stats.p50) }} />
            </div>
          </HoverTip>
        </div>
      ))}
      <div className="grid grid-cols-[minmax(0,96px)_minmax(0,1fr)] sm:grid-cols-[minmax(0,160px)_minmax(0,1fr)] gap-3 text-[10px] text-subtle">
        <span />
        <div className="num flex justify-between">
          {[0, 0.25, 0.5, 0.75, 1].map((f) => (
            <span key={f} className={f === 0.25 || f === 0.75 ? "hidden sm:inline" : undefined}>{format(lo + (hi - lo) * f)}</span>
          ))}
        </div>
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-subtle">
        <span className="inline-flex items-center gap-1.5"><span className="h-3 w-[2px] rounded bg-fg" />Median</span>
        <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-4 rounded-sm bg-muted/80" />P25–P75</span>
        <span className="inline-flex items-center gap-1.5"><span className="h-1.5 w-4 rounded-sm bg-muted/30" />P10–P90</span>
        <span className="inline-flex items-center gap-1.5"><span className="h-px w-4 bg-muted" />P5–P95</span>
      </div>
    </div>
  );
}

export function OutcomeTable({ scenarios, pick, format = (v) => v.toFixed(1) }: { scenarios: ScenarioOutcome[]; pick: (s: ScenarioOutcome) => Stats | null; format?: (v: number) => string }) {
  return (
    <DataTable
      head={["Scenario", "P10", "P50", "P90", "Mean", "SD"]}
      rows={scenarios.map((s) => {
        const st = pick(s);
        return [<ScenarioChip key={s.scenarioId} slot={s.slot} name={s.name} />, ...(st ? [format(st.p10), format(st.p50), format(st.p90), format(st.mean), format(st.sd)] : ["—", "—", "—", "—", "—"])];
      })}
    />
  );
}

/** Win probability as a single segmented bar (part-to-whole, ≤ 3 segments). */
export function WinProbabilityBar({ scenarios }: { scenarios: ScenarioOutcome[] }) {
  return (
    <div>
      <div className="flex h-8 w-full gap-[2px] overflow-hidden rounded-[4px]">
        {scenarios.map((s) =>
          s.winProbability > 0 ? (
            <HoverTip key={s.scenarioId} className="h-full" style={{ width: `${s.winProbability * 100}%` }} content={`${s.name}: highest score in ${Math.round(s.winProbability * 100)}% of trials`}>
              <div className="flex h-full items-center justify-center text-[11px] font-semibold text-bg transition-all duration-500" style={{ background: scenarioColor(s.slot) }}>
                {s.winProbability >= 0.08 ? `${Math.round(s.winProbability * 100)}%` : ""}
              </div>
            </HoverTip>
          ) : null,
        )}
      </div>
      <ul className="mt-3 grid gap-1.5 sm:grid-cols-3">
        {scenarios.map((s) => (
          <li key={s.scenarioId} className="flex items-center justify-between gap-2 text-[13px]">
            <ScenarioChip slot={s.slot} name={s.name} className="text-muted" />
            <span className="num shrink-0 text-fg">{Math.round(s.winProbability * 100)}%</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Histogram of (alternative − baseline). Bars below zero are neutral; above zero take the alternative's color. */
export function DifferenceHistogram({ comparison, altSlot, height = 180 }: { comparison: Comparison; altSlot: number; height?: number }) {
  const data = comparison.histogram.map((b) => ({ x: (b.x0 + b.x1) / 2, x0: b.x0, x1: b.x1, count: b.count }));
  const total = data.reduce((s, d) => s + d.count, 0) || 1;
  return (
    <div style={{ height }} className="w-full">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: -12 }} barCategoryGap={1}>
          <CartesianGrid vertical={false} stroke="#1e2a36" />
          <XAxis dataKey="x" tickFormatter={(v: number) => (v > 0 ? `+${v.toFixed(0)}` : v.toFixed(0))} {...AXIS} tickLine={false} minTickGap={24} />
          <YAxis tickFormatter={(v: number) => `${Math.round((v / total) * 100)}%`} {...AXIS} tickLine={false} axisLine={false} width={44} />
          <ReferenceLine x={data.reduce((best, d) => (Math.abs(d.x) < Math.abs(best) ? d.x : best), Infinity)} className="ref-neutral" stroke="#e6edf3" strokeOpacity={0.5} />
          <Bar dataKey="count" radius={[3, 3, 0, 0]} isAnimationActive animationDuration={400}>
            {data.map((d, i) => (
              <Cell key={i} fill={d.x1 <= 0 ? "#4a5a6a" : d.x0 >= 0 ? scenarioColor(altSlot) : "#7d8b99"} />
            ))}
          </Bar>
          <Tooltip
            cursor={{ fill: "rgb(255 255 255 / 0.04)" }}
            content={({ active, payload }) => {
              const p = payload?.[0]?.payload as (typeof data)[number] | undefined;
              return (
                <ChartTooltip
                  active={active}
                  label={p ? `Difference ${p.x0.toFixed(1)} to ${p.x1.toFixed(1)}` : ""}
                  rows={p ? [{ name: "Share of trials", value: `${((p.count / total) * 100).toFixed(1)}%` }] : []}
                />
              );
            }}
          />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

/** One-at-a-time swings around the outcome with every input at its median. */
export function TornadoChart({ entries, base, max = 10 }: { entries: TornadoEntry[]; base: number; max?: number }) {
  const shown = entries.slice(0, max);
  const extent = Math.max(1e-6, ...shown.flatMap((e) => [Math.abs(e.atLow - base), Math.abs(e.atHigh - base)]));
  const pos = (v: number) => 50 + ((v - base) / extent) * 48;
  return (
    <div className="grid grid-cols-1 gap-2">
      {shown.map((e) => {
        const a = pos(Math.min(e.atLow, e.atHigh));
        const b = pos(Math.max(e.atLow, e.atHigh));
        const color = e.variable.scenarioId ? undefined : "#93a1af";
        return (
          <div key={e.variable.key} className="grid grid-cols-[minmax(0,104px)_minmax(0,1fr)_48px] sm:grid-cols-[minmax(0,170px)_minmax(0,1fr)_56px] items-center gap-3">
            <span className="truncate text-[13px] text-muted" title={e.variable.label}>{e.variable.shortLabel}</span>
            <HoverTip
              content={
                <span className="grid grid-cols-1 gap-0.5">
                  <span className="font-medium">{e.variable.label}</span>
                  <span className="text-muted">At P10 ({e.lowValue.toFixed(1)}): <span className="num text-fg">{e.atLow.toFixed(1)}</span></span>
                  <span className="text-muted">At P90 ({e.highValue.toFixed(1)}): <span className="num text-fg">{e.atHigh.toFixed(1)}</span></span>
                  <span className="text-muted">Swing <span className="num text-fg">{e.swing.toFixed(2)}</span> points</span>
                </span>
              }
            >
              <div className="relative h-5">
                <div className="absolute inset-y-0 left-1/2 w-px bg-line-strong" />
                <div
                  className="absolute inset-y-[4px] rounded-[3px] transition-all duration-500"
                  style={{ left: `${a}%`, width: `max(2px, ${b - a}%)`, background: color ?? "var(--color-accent)", opacity: 0.85 }}
                />
              </div>
            </HoverTip>
            <span className="num text-right text-xs text-fg">±{(e.swing / 2).toFixed(1)}</span>
          </div>
        );
      })}
      <div className="grid grid-cols-[minmax(0,104px)_minmax(0,1fr)_48px] sm:grid-cols-[minmax(0,170px)_minmax(0,1fr)_56px] gap-3 text-[10px] text-subtle">
        <span />
        <div className="num flex justify-between">
          <span>{(base - extent).toFixed(1)}</span>
          <span title="Outcome with every input at its median (not the median outcome)"><span className="hidden sm:inline">all inputs at median: </span>{base.toFixed(1)}</span>
          <span>{(base + extent).toFixed(1)}</span>
        </div>
        <span />
        <span className="col-start-2 justify-self-center whitespace-nowrap sm:hidden">Centre line: all inputs at median</span>
      </div>
    </div>
  );
}

export function ImportanceBars({ entries, max = 10 }: { entries: ImportanceEntry[]; max?: number }) {
  const shown = entries.slice(0, max);
  const top = Math.max(1e-6, ...shown.map((e) => e.share));
  return (
    <ul className="grid grid-cols-1 gap-2">
      {shown.map((e) => (
        <li key={e.variable.key} className="grid grid-cols-[minmax(0,104px)_minmax(0,1fr)_80px] sm:grid-cols-[minmax(0,170px)_minmax(0,1fr)_88px] items-center gap-3 text-[13px]">
          <span className="truncate text-muted" title={e.variable.label}>{e.variable.shortLabel}</span>
          <HoverTip content={<span>{e.variable.label}<span className="num block text-muted">ρ = {e.rho.toFixed(2)} · ρ² ≈ {Math.round(e.share * 100)}% of the variation</span></span>}>
            <span className="block h-2.5 rounded-full bg-line/70">
              <span className={cn("block h-2.5 rounded-r-[4px] transition-all duration-500", e.rho >= 0 ? "bg-accent" : "bg-[#7d8b99]")} style={{ width: `${(e.share / top) * 100}%` }} />
            </span>
          </HoverTip>
          <span className="num text-right text-xs">
            <span className="text-fg">{Math.round(e.share * 100)}%</span>
            <span className={cn("ml-1.5", e.rho >= 0 ? "text-accent" : "text-muted")}>{e.rho >= 0 ? "▲" : "▼"} {Math.abs(e.rho).toFixed(2)}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}
