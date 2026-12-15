/**
 * Charts describing scenario content: timelines, cost and duration ranges, risks.
 */
import type { Level, Scenario } from "../../types/domain";
import { DataTable, HoverTip, ScenarioChip, scenarioColor } from "./common";
import { formatMoney, formatMoneyRange, formatMonthRange } from "../../lib/format";
import { cn } from "../../lib/cn";
import { scenarioLetter } from "../../engine/defaults";

function niceMax(v: number): number {
  if (v <= 0) return 1;
  const mag = 10 ** Math.floor(Math.log10(v));
  const n = v / mag;
  const step = n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10;
  return step * mag;
}

/** Gantt-style lanes, one per scenario, on a shared month axis. */
export function TimelineChart({ scenarios, horizon }: { scenarios: Scenario[]; horizon: number | null }) {
  const maxEnd = Math.max(horizon ?? 0, ...scenarios.flatMap((s) => s.milestones.map((m) => m.endMonth)), 1);
  const max = niceMax(maxEnd);
  const ticks = Array.from({ length: 5 }, (_, i) => (max / 4) * i);
  return (
    <div className="grid grid-cols-1 gap-5">
      {scenarios.map((s) => (
        <div key={s.id}>
          <ScenarioChip slot={s.slot} name={s.name} className="text-[13px] text-fg" />
          {s.milestones.length === 0 ? (
            <p className="mt-2 text-xs text-subtle">No phases defined. Add them in the Scenarios tab.</p>
          ) : (
            <div className="relative mt-2 grid gap-1">
              {s.milestones.map((m) => {
                const left = (m.startMonth / max) * 100;
                const width = Math.max(0.8, ((m.endMonth - m.startMonth) / max) * 100);
                return (
                  <div key={m.id} className="relative h-6">
                    <div className="absolute inset-0 rounded-sm bg-line/30" />
                    <HoverTip
                      className="absolute inset-y-0"
                      style={{ left: `${left}%`, width: `${width}%` }}
                      content={
                        <span>
                          <span className="font-medium">{m.label}</span>
                          <span className="num block text-muted">Month {m.startMonth} → {m.endMonth}</span>
                        </span>
                      }
                    >
                      <div className="flex h-6 items-center overflow-hidden rounded-[4px] px-2" style={{ background: `${scenarioColor(s.slot)}33`, boxShadow: `inset 2px 0 0 ${scenarioColor(s.slot)}` }}>
                        <span className="truncate text-[11px] text-fg">{m.label}</span>
                      </div>
                    </HoverTip>
                  </div>
                );
              })}
              {horizon != null && horizon <= max && (
                <div className="pointer-events-none absolute inset-y-0 w-px bg-warn/60" style={{ left: `${(horizon / max) * 100}%` }} title="Your planning horizon" />
              )}
            </div>
          )}
        </div>
      ))}
      <div className="num relative h-4 text-[10px] text-subtle">
        {ticks.map((t, i) => {
          const last = i === ticks.length - 1;
          return (
            <span key={t} className={cn("absolute whitespace-nowrap", i === 0 ? "" : last && t / max > 0.95 ? "-translate-x-full" : "-translate-x-1/2")} style={{ left: `${(t / max) * 100}%` }}>
              {Number.isInteger(t) ? t : t.toFixed(1)}
              {last && " mo"}
            </span>
          );
        })}
      </div>
      {horizon != null && (
        <p className="flex items-center gap-2 text-xs text-subtle">
          <span className="inline-block h-3 w-px bg-warn/60" aria-hidden /> Your planning horizon: {horizon} months
        </p>
      )}
    </div>
  );
}

export function TimelineTable({ scenarios }: { scenarios: Scenario[] }) {
  return (
    <DataTable
      head={["Phase", "Scenario", "Start (mo)", "End (mo)"]}
      rows={scenarios.flatMap((s) => s.milestones.map((m) => [m.label, scenarioLetter(s.slot), m.startMonth, m.endMonth]))}
    />
  );
}

/** Low–high range bars on one shared axis (cost or duration). */
export function RangeChart({
  scenarios,
  pick,
  format,
  unitLabel,
}: {
  scenarios: Scenario[];
  pick: (s: Scenario) => { low: number | null; high: number | null; basis: string };
  format: (v: number) => string;
  unitLabel: string;
}) {
  const values = scenarios.flatMap((s) => {
    const r = pick(s);
    return [r.low, r.high].filter((x): x is number => x != null);
  });
  const max = niceMax(Math.max(1, ...values));
  return (
    <div className="grid grid-cols-1 gap-3">
      {scenarios.map((s) => {
        const r = pick(s);
        const lo = r.low ?? r.high;
        const hi = r.high ?? r.low;
        return (
          <div key={s.id} className="grid grid-cols-[minmax(0,96px)_minmax(0,1fr)] sm:grid-cols-[minmax(0,160px)_minmax(0,1fr)] items-center gap-3">
            <ScenarioChip slot={s.slot} name={s.name} className="text-[13px] text-fg" />
            <div className="relative h-6">
              <div className="absolute inset-x-0 top-1/2 h-px bg-line-strong" />
              {lo == null || hi == null ? (
                <span className="absolute left-0 top-1/2 -translate-y-1/2 text-xs text-subtle">Not estimated</span>
              ) : (
                <HoverTip
                  className="absolute inset-y-[6px]"
                  style={{ left: `${(lo / max) * 100}%`, width: `max(10px, ${((hi - lo) / max) * 100}%)` }}
                  content={
                    <span className="grid grid-cols-1 gap-0.5">
                      <span className="font-medium">{s.name}</span>
                      <span className="num">{format(lo)}{hi !== lo ? ` – ${format(hi)}` : ""}</span>
                      <span className="text-muted">{r.basis}</span>
                    </span>
                  }
                >
                  <div className="h-3 rounded-[4px]" style={{ background: scenarioColor(s.slot) }} />
                </HoverTip>
              )}
            </div>
          </div>
        );
      })}
      <div className="grid grid-cols-[minmax(0,96px)_minmax(0,1fr)] sm:grid-cols-[minmax(0,160px)_minmax(0,1fr)] gap-3 text-[10px] text-subtle">
        <span className="text-right">{unitLabel}</span>
        <div className="num flex justify-between">
          {[0, 0.25, 0.5, 0.75, 1].map((f) => (
            <span key={f} className={f === 0.25 || f === 0.75 ? "hidden sm:inline" : undefined}>{format(max * f)}</span>
          ))}
        </div>
      </div>
    </div>
  );
}

export function CostTable({ scenarios }: { scenarios: Scenario[] }) {
  return (
    <DataTable
      head={["Scenario", "Cost", "Duration", "Hours/week", "Source"]}
      rows={scenarios.map((s) => [
        <ScenarioChip key={s.id} slot={s.slot} name={s.name} />,
        formatMoneyRange(s.cost.low, s.cost.high, s.cost.currency),
        formatMonthRange(s.time.low, s.time.high),
        s.time.hoursPerWeek ?? "—",
        s.cost.source,
      ])}
    />
  );
}

export function costFormatter(currency: string) {
  return (v: number) => formatMoney(v, currency);
}

const LEVELS: Level[] = ["high", "medium", "low"];

/** 3×3 likelihood × impact grid with each risk as a scenario-colored marker. */
export function RiskMatrix({ scenarios }: { scenarios: Scenario[] }) {
  const cells = (likelihood: Level, impact: Level) =>
    scenarios.flatMap((s) => s.risks.filter((r) => r.likelihood === likelihood && r.impact === impact).map((r) => ({ s, r })));
  const severity = (l: Level, i: Level) => {
    const v = { low: 0, medium: 1, high: 2 };
    return v[l] + v[i];
  };
  return (
    <div className="grid grid-cols-[auto_1fr] gap-2">
      <div className="flex items-center">
        <span className="eyebrow -rotate-180 [writing-mode:vertical-rl]">Likelihood →</span>
      </div>
      <div>
        <div className="grid grid-cols-[52px_repeat(3,minmax(0,1fr))] gap-[2px]">
          {LEVELS.map((l) => (
            <div key={l} className="contents">
              <div className="flex items-center justify-end pr-2 text-[11px] capitalize text-subtle">{l}</div>
              {(["low", "medium", "high"] as Level[]).map((i) => {
                const items = cells(l, i);
                const sev = severity(l, i);
                return (
                  <div
                    key={i}
                    className={cn("min-h-[72px] rounded-[3px] p-2", sev >= 4 ? "bg-bad/[0.10]" : sev === 3 ? "bg-warn/[0.07]" : "bg-surface-2")}
                    aria-label={`${l} likelihood, ${i} impact: ${items.length} risk${items.length === 1 ? "" : "s"}`}
                  >
                    <div className="flex flex-wrap gap-1.5">
                      {items.map(({ s, r }) => (
                        <HoverTip
                          key={r.id}
                          content={
                            <span className="grid grid-cols-1 gap-1">
                              <span className="font-medium">{r.text}</span>
                              <span className="text-muted">{s.name}</span>
                              {r.mitigation && <span className="text-muted">Mitigation: {r.mitigation}</span>}
                            </span>
                          }
                        >
                          <span className="num flex size-5 items-center justify-center rounded-full text-[10px] font-semibold text-bg ring-2 ring-surface" style={{ background: scenarioColor(s.slot) }}>
                            {scenarioLetter(s.slot)}
                          </span>
                        </HoverTip>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          ))}
          <div />
          {(["low", "medium", "high"] as Level[]).map((i) => (
            <div key={i} className="pt-1 text-center text-[11px] capitalize text-subtle">{i}</div>
          ))}
        </div>
        <p className="eyebrow mt-1 text-center">Impact →</p>
      </div>
    </div>
  );
}

export function RiskTable({ scenarios }: { scenarios: Scenario[] }) {
  return (
    <DataTable
      head={["Risk", "Scenario", "Likelihood", "Impact"]}
      rows={scenarios.flatMap((s) => s.risks.map((r) => [r.text, scenarioLetter(s.slot), r.likelihood, r.impact]))}
    />
  );
}
