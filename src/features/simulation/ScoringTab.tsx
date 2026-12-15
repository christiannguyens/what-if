import { RotateCcw, Scale } from "lucide-react";
import type { Criterion, Level } from "../../types/domain";
import type { WorkspaceProps } from "./types";
import { Button } from "../../components/ui/Button";
import { Panel, Callout } from "../../components/ui/Display";
import { Slider, Select } from "../../components/ui/Form";
import { ChartCard, ScenarioChip, scenarioColor } from "../../components/charts/common";
import { ContributionMatrix, ScoreRanking, ScoreRankingTable } from "../../components/charts/ScoreCharts";
import { explainScore } from "../../engine/scoring";
import { cn } from "../../lib/cn";

export function ScoringTab({ sim, report, mutate }: WorkspaceProps) {
  const criteria = sim.input.criteria;
  const setCriteria = (next: Criterion[]) => mutate((s) => ({ ...s, input: { ...s.input, criteria: next } }));
  const setWeight = (id: string, weight: number) => setCriteria(criteria.map((c) => (c.id === id ? { ...c, weight } : c)));

  const setRating = (scenarioId: string, criterionId: string, patch: { value?: number | null; confidence?: Level }) =>
    mutate((s) => ({
      ...s,
      scenarios: s.scenarios.map((sc) => {
        if (sc.id !== scenarioId) return sc;
        const existing = sc.ratings.find((r) => r.criterionId === criterionId);
        const base = existing ?? { criterionId, value: null, rationale: "", confidence: "medium" as Level, source: "user" as const };
        const next = { ...base, ...patch, source: "user" as const, rationale: base.source === "user" ? base.rationale : `Set by you (was: ${base.value ?? "missing"}). ${base.rationale}`.trim() };
        return {
          ...sc,
          userEdited: true,
          ratings: existing ? sc.ratings.map((r) => (r.criterionId === criterionId ? next : r)) : [...sc.ratings, next],
        };
      }),
    }));

  return (
    <div className="grid grid-cols-1 gap-6">
      {report.warnings.map((w) => (
        <Callout key={w} tone="warn">{w}</Callout>
      ))}

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[380px_minmax(0,1fr)]">
        <Panel
          title="Priorities"
          description="Drag to change how much each criterion matters. Scores update instantly."
          actions={
            <Button size="xs" variant="ghost" icon={<RotateCcw className="size-3" />} onClick={() => setCriteria(criteria.map((c) => ({ ...c, weight: 50 })))}>
              Equal
            </Button>
          }
          className="xl:sticky xl:top-14 xl:self-start"
        >
          <ul className="grid grid-cols-1 gap-4">
            {criteria.map((c) => {
              const share = report.shares.find((x) => x.criterionId === c.id)?.share ?? 0;
              return (
                <li key={c.id}>
                  <div className="flex items-baseline justify-between text-[13px]">
                    <span className="font-medium">{c.name}</span>
                    <span className="num text-xs text-muted">
                      {c.weight} <span className="text-subtle">· {Math.round(share * 100)}%</span>
                    </span>
                  </div>
                  <Slider className="mt-1" label={`Importance of ${c.name}`} value={c.weight} onChange={(v) => setWeight(c.id, v)} />
                  <p className="text-[11px] text-subtle">{c.description}</p>
                </li>
              );
            })}
          </ul>
          <p className="mt-4 border-t border-line pt-3 text-xs text-subtle">Rename, add or remove criteria in the Inputs tab.</p>
        </Panel>

        <div className="grid min-w-0 gap-6">
          <ChartCard
            title="Live ranking"
            description="Weighted score = Σ (criterion share × rating × 10). Band = range given rating confidence."
            chart={<ScoreRanking report={report} scenarios={sim.scenarios} />}
            table={<ScoreRankingTable report={report} scenarios={sim.scenarios} />}
          />

          <Panel title="How each score was calculated" description="Every cell is share × rating × 10. Dashed outline = missing rating scored at the midpoint.">
            <ContributionMatrix report={report} scenarios={sim.scenarios} />
            <ul className="mt-4 grid gap-2 border-t border-line pt-3">
              {report.scores.map((s) => (
                <li key={s.scenarioId} className="flex gap-2 text-xs leading-relaxed text-muted">
                  <span className="mt-1.5 size-1.5 shrink-0 rounded-full" style={{ background: scenarioColor(s.slot) }} aria-hidden />
                  <span><span className="text-fg">{s.name}:</span> {explainScore(s)}</span>
                </li>
              ))}
            </ul>
          </Panel>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <Panel title="What would change the ranking" description="Single-weight changes that would let another scenario overtake the leader.">
              {report.sensitivity.length === 0 ? (
                <p className="text-[13px] text-muted">No single importance change within 0–100 flips the leader. The ranking is robust to individual priority changes, though changing several at once still could.</p>
              ) : (
                <ul className="grid grid-cols-1 gap-2.5">
                  {report.sensitivity.slice(0, 6).map((f) => (
                    <li key={`${f.criterionId}-${f.challengerId}`} className="text-[13px] leading-relaxed text-muted">
                      <Scale className="mr-1.5 inline size-3.5 text-subtle" aria-hidden />
                      {f.direction === "increase" ? "Raise" : "Lower"} <span className="text-fg">{f.criterionName}</span> from{" "}
                      <span className="num text-fg">{Math.round(f.currentWeight)}</span> to {f.direction === "increase" ? "above" : "below"}{" "}
                      <span className="num text-fg">{f.direction === "increase" ? Math.ceil(f.thresholdWeight) : Math.floor(f.thresholdWeight)}</span> and{" "}
                      <span className="text-fg">{f.challengerName}</span> takes the lead.
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
            <Panel title="Head-to-head" description="Weighted points the leader gains or loses against each alternative.">
              <ul className="grid grid-cols-1 gap-4">
                {report.tradeoffs.map((t) => {
                  const b = sim.scenarios.find((x) => x.id === t.bId);
                  const a = sim.scenarios.find((x) => x.id === t.aId);
                  if (!a || !b) return null;
                  const edges = [...t.aAdvantages, ...t.bAdvantages].sort((x, y) => Math.abs(y.weightedDelta) - Math.abs(x.weightedDelta)).slice(0, 5);
                  const max = Math.max(0.1, ...edges.map((e) => Math.abs(e.weightedDelta)));
                  return (
                    <li key={t.bId}>
                      <p className="mb-2 flex flex-wrap items-center gap-1.5 text-xs text-muted">
                        <ScenarioChip slot={a.slot} name={a.name} className="text-fg" /> vs <ScenarioChip slot={b.slot} name={b.name} className="text-fg" />
                        <span className="num ml-auto text-fg">{t.netPoints >= 0 ? "+" : ""}{t.netPoints.toFixed(1)} net</span>
                      </p>
                      <ul className="grid grid-cols-1 gap-1">
                        {edges.map((e) => (
                          <li key={e.criterionId} className="grid grid-cols-[110px_1fr_48px] items-center gap-2 text-xs">
                            <span className="truncate text-muted">{e.criterionName}</span>
                            <span className="relative h-2">
                              <span className="absolute inset-y-0 left-1/2 w-px bg-line-strong" />
                              <span
                                className="absolute inset-y-0 rounded-[3px]"
                                style={{
                                  left: e.weightedDelta >= 0 ? "50%" : `${50 - (Math.abs(e.weightedDelta) / max) * 50}%`,
                                  width: `${(Math.abs(e.weightedDelta) / max) * 50}%`,
                                  background: scenarioColor(e.weightedDelta >= 0 ? a.slot : b.slot),
                                }}
                              />
                            </span>
                            <span className="num text-right text-fg">{e.weightedDelta >= 0 ? "+" : ""}{e.weightedDelta.toFixed(1)}</span>
                          </li>
                        ))}
                      </ul>
                    </li>
                  );
                })}
              </ul>
            </Panel>
          </div>
        </div>
      </div>

      <Panel title="Ratings" description="Rate each scenario 0–10 on each criterion (10 = most favorable to you). Changing a rating marks it as yours.">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-[13px]">
            <thead>
              <tr className="border-b border-line">
                <th className="px-2 py-2 text-left text-[11px] font-medium uppercase tracking-wider text-subtle">Criterion</th>
                {sim.scenarios.map((s) => (
                  <th key={s.id} className="px-2 py-2 text-left font-medium">
                    <ScenarioChip slot={s.slot} name={s.name} className="max-w-[14rem] text-muted" />
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {criteria.map((c) => (
                <tr key={c.id} className="border-b border-line/60 last:border-0">
                  <td className="px-2 py-2 align-top">
                    <span className="font-medium">{c.name}</span>
                  </td>
                  {sim.scenarios.map((s) => {
                    const r = s.ratings.find((x) => x.criterionId === c.id);
                    const missing = r?.value == null;
                    return (
                      <td key={s.id} className="px-2 py-2 align-top">
                        <div className="flex items-center gap-1.5">
                          <input
                            type="number"
                            min={0}
                            max={10}
                            step={0.5}
                            aria-label={`${s.name} rating for ${c.name}`}
                            value={r?.value ?? ""}
                            placeholder="—"
                            onChange={(e) => {
                              const raw = e.target.value;
                              const v = raw === "" ? null : Math.min(10, Math.max(0, Number(raw)));
                              if (v === null || Number.isFinite(v)) setRating(s.id, c.id, { value: v });
                            }}
                            className={cn(
                              "num h-7 w-16 rounded-md border bg-surface-2 px-2 text-[13px] focus:border-accent focus:outline-none",
                              missing ? "border-warn/50" : "border-line-strong",
                            )}
                          />
                          <Select aria-label={`${s.name} confidence for ${c.name}`} value={r?.confidence ?? "medium"} onChange={(e) => setRating(s.id, c.id, { confidence: e.target.value as Level })} className="h-7 w-[108px] text-xs" disabled={missing}>
                            <option value="low">Low conf.</option>
                            <option value="medium">Med conf.</option>
                            <option value="high">High conf.</option>
                          </Select>
                        </div>
                        {r?.rationale && <p className="mt-1 line-clamp-2 max-w-[16rem] text-[11px] text-subtle" title={r.rationale}>{r.rationale}</p>}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
    </div>
  );
}
