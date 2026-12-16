/**
 * Charts for the deterministic weighted scores.
 */
import { PolarAngleAxis, PolarGrid, PolarRadiusAxis, Radar, RadarChart, ResponsiveContainer, Tooltip } from "recharts";
import { Term } from "../ui/Term";
import type { Criterion, Scenario } from "../../types/domain";
import type { ScoreReport } from "../../engine/scoring";
import { ChartTooltip, DataTable, HoverTip, ScenarioChip, scenarioColor } from "./common";
import { cn } from "../../lib/cn";

/** Ranked horizontal bars with the confidence band drawn as a range. */
export function ScoreRanking({ report, scenarios }: { report: ScoreReport; scenarios: Scenario[] }) {
  const ranked = report.ranking.map((id) => report.scores.find((s) => s.scenarioId === id)!).filter(Boolean);
  return (
    <div className="grid grid-cols-1 gap-4">
      <div className="relative">
        <div className="grid grid-cols-1 gap-3">
          {ranked.map((s) => {
            const sc = scenarios.find((x) => x.id === s.scenarioId);
            return (
              <div key={s.scenarioId} className="grid grid-cols-[minmax(0,110px)_minmax(0,1fr)_40px] sm:grid-cols-[minmax(0,180px)_minmax(0,1fr)_48px] items-center gap-3">
                <ScenarioChip slot={s.slot} name={sc?.name ?? s.name} className="text-[13px] text-fg" />
                <HoverTip
                  content={
                    <div className="grid grid-cols-1 gap-0.5">
                      <span className="font-medium">{sc?.name}</span>
                      <span className="text-muted">Score <span className="num text-fg">{s.total.toFixed(1)}</span> / 100</span>
                      <span className="text-muted">Likely range (<Term id="percentile">P10–P90</Term>) <span className="num text-fg">{s.low.toFixed(0)}–{s.high.toFixed(0)}</span></span>
                      <span className="text-muted">Rated coverage <span className="num text-fg">{Math.round(s.coverage * 100)}%</span></span>
                    </div>
                  }
                >
                  <div className="relative h-6" aria-label={`${sc?.name}: ${s.total.toFixed(1)}, range ${s.low.toFixed(0)} to ${s.high.toFixed(0)}`}>
                    <div className="absolute inset-y-[11px] left-0 right-0 rounded-full bg-line/70" />
                    <div className="absolute inset-y-[9px] rounded-full opacity-25 transition-all duration-500" style={{ left: `${s.low}%`, width: `${Math.max(0.5, s.high - s.low)}%`, background: scenarioColor(s.slot) }} />
                    <div className="absolute inset-y-[9px] left-0 rounded-r-[4px] transition-all duration-500" style={{ width: `${s.total}%`, background: scenarioColor(s.slot) }} />
                    <div className="absolute inset-y-[5px] w-[2px] rounded-full bg-fg transition-all duration-500" style={{ left: `calc(${s.total}% - 1px)` }} />
                  </div>
                </HoverTip>
                <span className="num text-right text-[13px] font-medium text-fg">{s.total.toFixed(1)}</span>
              </div>
            );
          })}
        </div>
        <div className="mt-2 grid grid-cols-[minmax(0,110px)_minmax(0,1fr)_40px] sm:grid-cols-[minmax(0,180px)_minmax(0,1fr)_48px] gap-3 text-[10px] text-subtle">
          <span />
          <div className="num flex justify-between">
            {[0, 25, 50, 75, 100].map((t) => (
              <span key={t} className={t === 25 || t === 75 ? "hidden sm:inline" : undefined}>{t}</span>
            ))}
          </div>
          <span />
        </div>
      </div>
    </div>
  );
}

export function ScoreRankingTable({ report, scenarios }: { report: ScoreReport; scenarios: Scenario[] }) {
  return (
    <DataTable
      head={["Scenario", "Rank", "Score", "P10 (approx.)", "P90 (approx.)", "Coverage"]}
      rows={report.ranking.map((id) => {
        const s = report.scores.find((x) => x.scenarioId === id)!;
        const sc = scenarios.find((x) => x.id === id);
        return [<ScenarioChip key={id} slot={s.slot} name={sc?.name ?? ""} />, s.rank, s.total.toFixed(1), s.low.toFixed(1), s.high.toFixed(1), `${Math.round(s.coverage * 100)}%`];
      })}
    />
  );
}

/** Rating profile across criteria. */
export function CriteriaRadar({ scenarios, criteria, height = 300 }: { scenarios: Scenario[]; criteria: Criterion[]; height?: number }) {
  const data = criteria.map((c) => {
    const row: Record<string, string | number | null> = { criterion: c.name };
    for (const s of scenarios) row[s.id] = s.ratings.find((r) => r.criterionId === c.id)?.value ?? null;
    return row;
  });
  return (
    <div style={{ height }} className="w-full">
      <ResponsiveContainer width="100%" height="100%">
        <RadarChart data={data} outerRadius="72%" margin={{ top: 8, right: 36, bottom: 8, left: 36 }}>
          <PolarGrid stroke="#1e2a36" />
          <PolarAngleAxis dataKey="criterion" tick={{ fill: "var(--color-muted)", fontSize: 11 }} />
          {/* Ticks sit between the first two spokes so they never collide with a criterion label. */}
          <PolarRadiusAxis domain={[0, 10]} tickCount={6} tick={{ fill: "var(--color-subtle)", fontSize: 9 }} axisLine={false} angle={90 - 180 / Math.max(3, criteria.length)} />
          {scenarios.map((s) => (
            <Radar key={s.id} dataKey={s.id} name={s.name} stroke={scenarioColor(s.slot)} fill={scenarioColor(s.slot)} fillOpacity={0.08} strokeWidth={2} dot={{ r: 2.5, fill: scenarioColor(s.slot), strokeWidth: 0 }} isAnimationActive animationDuration={500} />
          ))}
          <Tooltip
            content={({ active, payload, label }) => (
              <ChartTooltip
                active={active}
                label={label}
                rows={(payload ?? []).map((p) => {
                  const s = scenarios.find((x) => x.id === p.dataKey);
                  return { color: s ? scenarioColor(s.slot) : undefined, name: s?.name ?? "", value: p.value == null ? "—" : `${p.value}/10` };
                })}
              />
            )}
          />
        </RadarChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Dot plot: one row per criterion, one dot per scenario on a 0–10 scale. Precise where radar is not. */
export function RatingDotPlot({ scenarios, criteria, report }: { scenarios: Scenario[]; criteria: Criterion[]; report: ScoreReport }) {
  return (
    <div className="grid grid-cols-1 gap-1">
      {criteria.map((c) => {
        const share = report.shares.find((x) => x.criterionId === c.id)?.share ?? 0;
        return (
          <div key={c.id} className="grid grid-cols-[minmax(0,150px)_1fr] items-center gap-3 py-1.5 sm:grid-cols-[minmax(0,180px)_minmax(0,1fr)_44px]">
            <div className="min-w-0">
              <p className="truncate text-[13px] text-fg">{c.name}</p>
            </div>
            <div className="relative h-6">
              <div className="absolute inset-x-0 top-1/2 h-px bg-line-strong" />
              {[0, 5, 10].map((t) => (
                <div key={t} className="absolute top-1/2 h-2 w-px -translate-y-1/2 bg-line-strong" style={{ left: `${t * 10}%` }} />
              ))}
              {scenarios.map((s) => {
                const r = s.ratings.find((x) => x.criterionId === c.id);
                if (!r || r.value == null) return null;
                // Tied ratings would hide each other: spread them vertically.
                const tied = scenarios.filter((o) => o.ratings.find((x) => x.criterionId === c.id)?.value === r.value);
                const offset = (tied.indexOf(s) - (tied.length - 1) / 2) * 8;
                return (
                  <HoverTip
                    key={s.id}
                    className="absolute -translate-x-1/2 -translate-y-1/2 hover:z-10 focus:z-10"
                    style={{ left: `${r.value * 10}%`, top: `calc(50% + ${offset}px)` }}
                    content={
                      <div className="grid grid-cols-1 gap-0.5">
                        <span className="font-medium">{s.name}</span>
                        <span className="text-muted">{c.name}: <span className="num text-fg">{r.value}/10</span> · {r.confidence} confidence</span>
                        {r.rationale && <span className="text-muted">{r.rationale}</span>}
                      </div>
                    }
                  >
                    <span
                      className="block size-3 rounded-full ring-2 ring-surface transition-[left] duration-300"
                      style={{ background: scenarioColor(s.slot) }}
                      aria-label={`${s.name}: ${r.value}`}
                    />
                  </HoverTip>
                );
              })}
              {scenarios.some((s) => s.ratings.find((x) => x.criterionId === c.id)?.value == null) && (
                <span className="absolute right-0 top-1/2 -translate-y-1/2 text-[10px] text-subtle">some missing</span>
              )}
            </div>
            <span className="num hidden text-right text-xs text-subtle sm:block" title="Share of importance">{Math.round(share * 100)}%</span>
          </div>
        );
      })}
      <div className="grid grid-cols-[minmax(0,150px)_1fr] gap-3 text-[10px] text-subtle sm:grid-cols-[minmax(0,180px)_minmax(0,1fr)_44px]">
        <span />
        <div className="num flex justify-between">
          <span>0 · worse</span>
          <span>5</span>
          <span>10 · better</span>
        </div>
      </div>
    </div>
  );
}

/** Heat-table of weighted points (share × rating × 10). Sequential single hue. */
export function ContributionMatrix({ report, scenarios }: { report: ScoreReport; scenarios: Scenario[] }) {
  const max = Math.max(1, ...report.scores.flatMap((s) => s.contributions.map((c) => c.points)));
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[480px] border-separate border-spacing-[2px] text-[13px]">
        <thead>
          <tr>
            <th className="px-2 py-1.5 text-left text-[11px] font-medium uppercase tracking-wider text-subtle">Criterion</th>
            <th className="px-2 py-1.5 text-right text-[11px] font-medium uppercase tracking-wider text-subtle">Weight</th>
            {scenarios.map((s) => (
              <th key={s.id} className="px-2 py-1.5 text-right text-[11px] font-medium text-muted">
                <ScenarioChip slot={s.slot} name={s.name} className="max-w-[10rem] justify-end" />
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {report.shares.map((sh) => (
            <tr key={sh.criterionId}>
              <td className="px-2 py-1.5 text-fg">{sh.name}</td>
              <td className="num px-2 py-1.5 text-right text-subtle">{Math.round(sh.share * 100)}%</td>
              {scenarios.map((s) => {
                const c = report.scores.find((x) => x.scenarioId === s.id)?.contributions.find((x) => x.criterionId === sh.criterionId);
                if (!c) return <td key={s.id} />;
                const intensity = c.points / max;
                return (
                  <td key={s.id} className="p-0">
                    <HoverTip
                      content={
                        <span className="text-muted">
                          {c.rating.toFixed(1)}/10 × {Math.round(c.share * 100)}% × 10 = <span className="num text-fg">{c.points.toFixed(1)} pts</span>
                          {c.imputed && <span className="block text-warn">Missing rating, scored at the midpoint</span>}
                        </span>
                      }
                    >
                      <div
                        className={cn("num rounded-[3px] px-2 py-1.5 text-right", c.imputed && "outline outline-1 outline-dashed outline-warn/50")}
                        style={{ background: `rgb(44 194 176 / ${0.06 + intensity * 0.5})`, color: intensity > 0.6 ? "var(--color-fg)" : "var(--color-muted)" }}
                      >
                        {c.points.toFixed(1)}
                      </div>
                    </HoverTip>
                  </td>
                );
              })}
            </tr>
          ))}
          <tr>
            <td className="px-2 pt-2.5 text-[13px] font-medium">Total</td>
            <td className="num px-2 pt-2.5 text-right text-subtle">100%</td>
            {scenarios.map((s) => (
              <td key={s.id} className="num px-2 pt-2.5 text-right font-medium text-fg">
                {report.scores.find((x) => x.scenarioId === s.id)?.total.toFixed(1)}
              </td>
            ))}
          </tr>
        </tbody>
      </table>
    </div>
  );
}

/** Normalized importance of each criterion. */
export function PriorityBreakdown({ report }: { report: ScoreReport }) {
  const sorted = [...report.shares].sort((a, b) => b.share - a.share);
  const max = Math.max(0.0001, ...sorted.map((s) => s.share));
  return (
    <ul className="grid grid-cols-1 gap-2.5">
      {sorted.map((s) => (
        <li key={s.criterionId} className="grid grid-cols-[minmax(0,140px)_1fr_40px] items-center gap-3 text-[13px]">
          <span className="truncate text-muted">{s.name}</span>
          <span className="h-2 rounded-full bg-line/70">
            <span className="block h-2 rounded-r-[4px] bg-accent transition-all duration-500" style={{ width: `${(s.share / max) * 100}%` }} />
          </span>
          <span className="num text-right text-fg">{Math.round(s.share * 100)}%</span>
        </li>
      ))}
    </ul>
  );
}
