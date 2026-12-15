import { RotateCcw, Scale } from "lucide-react";
import type { Criterion } from "../../types/domain";
import type { WorkspaceProps } from "./types";
import { Button } from "../../components/ui/Button";
import { Panel, Callout } from "../../components/ui/Display";
import { Slider } from "../../components/ui/Form";
import { RatingsGrid } from "./RatingsGrid";
import { ChartCard, ScenarioChip, scenarioColor } from "../../components/charts/common";
import { ContributionMatrix, ScoreRanking, ScoreRankingTable } from "../../components/charts/ScoreCharts";
import { explainScore } from "../../engine/scoring";

export function ScoringTab({ sim, report, mutate }: WorkspaceProps) {
  const criteria = sim.input.criteria;
  const setCriteria = (next: Criterion[]) => mutate((s) => ({ ...s, input: { ...s.input, criteria: next } }));
  const setWeight = (id: string, weight: number) => setCriteria(criteria.map((c) => (c.id === id ? { ...c, weight } : c)));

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
            description="Weighted score = Σ (criterion share × rating × 10). Band = likely range (10th–90th percentile) given rating confidence."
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
              {report.verdict.kind !== "ranked" ? (
                <p className="text-[13px] text-muted">Rate the scenarios first. Until most of each scenario is rated, there is no leader to overturn.</p>
              ) : report.sensitivity.length === 0 ? (
                <p className="text-[13px] text-muted">No single importance change within 0–100 flips the leader. The ranking is robust to individual priority changes, though changing several at once still could.</p>
              ) : (
                <ul className="grid grid-cols-1 gap-2.5">
                  {report.sensitivity.slice(0, 6).map((f) => (
                    <li key={`${f.criterionId}-${f.challengerId}`} className="text-[13px] leading-relaxed text-muted">
                      <Scale className="mr-1.5 inline size-3.5 text-subtle" aria-hidden />
                      {f.direction === "increase" ? "Raise" : "Lower"} <span className="text-fg">{f.criterionName}</span> from{" "}
                      <span className="num text-fg">{Math.round(f.currentWeight)}</span> to{" "}
                      <span className="num text-fg">{f.flipWeight}</span> and{" "}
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
        <RatingsGrid sim={sim} report={report} mutate={mutate} />
      </Panel>
    </div>
  );
}
