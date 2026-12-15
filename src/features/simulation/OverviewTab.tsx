import { ArrowRight, Scale, ShieldAlert } from "lucide-react";
import type { WorkspaceProps } from "./types";
import { Badge, Callout, Panel, ProvenanceBadge } from "../../components/ui/Display";
import { Button } from "../../components/ui/Button";
import { ChartCard, ScenarioChip, scenarioColor } from "../../components/charts/common";
import { CriteriaRadar, ScoreRanking, ScoreRankingTable } from "../../components/charts/ScoreCharts";
import { explainScore, scenariosForDisplay } from "../../engine/scoring";
import { formatMoneyRange, formatMonthRange } from "../../lib/format";
import { RatingsGrid } from "./RatingsGrid";

export function OverviewTab({ sim, report, goTo, mutate }: WorkspaceProps) {
  const verdict = report.verdict;
  const ranked = verdict.kind === "ranked";
  const leader = sim.scenarios.find((s) => s.id === report.leaderId);
  const runner = sim.scenarios.find((s) => s.id === report.runnerUpId);
  const leaderScore = report.scores.find((s) => s.scenarioId === report.leaderId);
  const flip = report.sensitivity[0];
  const tradeoff = report.tradeoffs.find((t) => t.bId === report.runnerUpId);
  const caveats = sim.generation?.caveats ?? [];
  const missing = [...(sim.generation?.missingInformation ?? []), ...sim.scenarios.flatMap((s) => s.missingInformation.map((m) => `${s.name}: ${m}`))];
  const avgCoverage = report.scores.reduce((s, x) => s + x.coverage, 0) / Math.max(1, report.scores.length);
  const prob = verdict.kind === "ranked" ? verdict.probLeaderAhead : null;

  return (
    <div className="grid grid-cols-1 gap-6">
      {(verdict.kind === "needs_ratings" || (ranked && report.missingRatings > 0)) && (
        <Panel
          title={verdict.kind === "needs_ratings" ? "Step 1 · Rate your options" : `Finish rating · ${report.missingRatings} missing`}
          description={
            verdict.kind === "needs_ratings"
              ? `Rate each scenario from 0 to 10 on what matters to you (10 = best for you). A leader is shown once every scenario is rated on at least ${Math.round(verdict.minCoverage * 100)}% of the total importance. Nothing has been rated for you.`
              : "Missing ratings are scored at the neutral midpoint (5/10) with maximum uncertainty. Fill them in to make the comparison meaningful."
          }
          actions={<Button size="sm" variant="ghost" onClick={() => goTo("scoring")} iconRight={<ArrowRight className="size-3.5" />}>Full scoring view</Button>}
        >
          {verdict.kind === "needs_ratings" && (
            <div className="mb-4">
              <div className="flex items-baseline justify-between text-xs text-muted">
                <span>
                  <span className="num text-fg">{verdict.ratedCells}</span> of <span className="num text-fg">{verdict.totalCells}</span> ratings entered
                </span>
                <span className="num">{Math.round(avgCoverage * 100)}% of importance covered</span>
              </div>
              <div className="mt-1.5 h-1.5 rounded-full bg-line" role="progressbar" aria-label="Ratings entered" aria-valuemin={0} aria-valuemax={verdict.totalCells} aria-valuenow={verdict.ratedCells}>
                <div className="h-1.5 rounded-full bg-accent transition-all duration-300" style={{ width: `${verdict.totalCells ? (verdict.ratedCells / verdict.totalCells) * 100 : 0}%` }} />
              </div>
            </div>
          )}
          <RatingsGrid sim={sim} report={report} mutate={mutate} />
        </Panel>
      )}

      {verdict.kind === "empty" && <Callout tone="warn">{verdict.reason}</Callout>}

      <section className="grid grid-cols-1 gap-px overflow-hidden rounded-lg border border-line bg-line sm:grid-cols-2 lg:grid-cols-4" aria-label="Summary">
        <div className="bg-surface p-4">
          <p className="eyebrow">Highest weighted score</p>
          {leader && leaderScore ? (
            <>
              <p className="mt-2 text-[15px] font-semibold"><ScenarioChip slot={leader.slot} name={leader.name} /></p>
              <p className="mt-1 text-xs text-muted">
                <span className="text-lg font-semibold tracking-tight text-fg">{leaderScore.total.toFixed(1)}</span> / 100 under your current priorities
              </p>
            </>
          ) : (
            <>
              <p className="mt-2 text-[13px] font-medium text-muted">Not yet</p>
              <p className="mt-1 text-xs text-muted">{verdict.kind === "needs_ratings" ? "Shown once your options are rated." : "Nothing to compare yet."}</p>
            </>
          )}
        </div>
        <div className="bg-surface p-4">
          <p className="eyebrow">Lead over next</p>
          {ranked && runner ? (
            <>
              <p className="mt-2 text-lg font-semibold tracking-tight">
                {report.margin.toFixed(1)} <span className="text-xs font-normal text-muted">points</span>
              </p>
              {report.tooCloseToCall ? (
                <Badge tone="warn" className="mt-1">Too close to call</Badge>
              ) : null}
              {prob != null && (
                <p className="mt-1 text-xs text-muted">
                  Ahead of {runner.name} in about <span className="num text-fg">{Math.round(prob * 100)}%</span> of plausible outcomes (approximate, given rating confidence)
                </p>
              )}
            </>
          ) : (
            <p className="mt-2 text-xs text-muted">—</p>
          )}
        </div>
        <div className="bg-surface p-4">
          <p className="eyebrow">Most sensitive priority</p>
          {!ranked ? (
            <p className="mt-2 text-xs text-muted">—</p>
          ) : flip ? (
            <>
              <p className="mt-2 text-[13px] font-medium">{flip.criterionName}</p>
              <p className="mt-1 text-xs text-muted">
                {flip.direction === "increase" ? "Raising" : "Lowering"} it from {Math.round(flip.currentWeight)} to {flip.flipWeight} puts {flip.challengerName} ahead.
              </p>
            </>
          ) : (
            <p className="mt-2 text-xs text-muted">No single weight change within 0–100 changes the leader. Changing several at once still could.</p>
          )}
        </div>
        <div className="bg-surface p-4">
          <p className="eyebrow">Rated coverage</p>
          <p className="mt-2 text-lg font-semibold tracking-tight">{Math.round(avgCoverage * 100)}%</p>
          <p className="mt-1 text-xs text-muted">Share of importance backed by a rating or estimate</p>
        </div>
      </section>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
        <ChartCard
          title="Weighted score"
          description={
            ranked
              ? "Bar = score under current priorities. Shaded band = likely range (10th–90th percentile) given each rating's confidence."
              : "Unrated criteria count as 5/10, so this order is not meaningful until your options are rated."
          }
          chart={<ScoreRanking report={report} scenarios={sim.scenarios} />}
          table={<ScoreRankingTable report={report} scenarios={sim.scenarios} />}
          footer={leaderScore && ranked ? <>How it's calculated: {explainScore(leaderScore)}</> : null}
          actions={<Button size="sm" variant="ghost" onClick={() => goTo("scoring")}>Adjust weights</Button>}
        />
        <ChartCard
          title="Criteria profile"
          description="Ratings per criterion (0–10, higher is better)."
          chart={<CriteriaRadar scenarios={scenariosForDisplay(sim.scenarios, report)} criteria={sim.input.criteria} height={280} />}
        />
      </div>

      {tradeoff && leader && runner && (
        <Panel title="Key tradeoff" description={`What you gain and give up choosing ${leader.name} over ${runner.name}.`}>
          <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
            <TradeoffList title={`Where ${leader.name} is stronger`} slot={leader.slot} edges={tradeoff.aAdvantages} />
            <TradeoffList title={`Where ${runner.name} is stronger`} slot={runner.slot} edges={tradeoff.bAdvantages.map((e) => ({ ...e, delta: -e.delta, weightedDelta: -e.weightedDelta }))} />
          </div>
        </Panel>
      )}

      <section>
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-[13px] font-semibold">Scenarios at a glance</h2>
          <Button size="sm" variant="ghost" iconRight={<ArrowRight className="size-3.5" />} onClick={() => goTo("scenarios")}>Details & editing</Button>
        </div>
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          {sim.scenarios.map((s) => {
            const score = report.scores.find((x) => x.scenarioId === s.id);
            const topRisk = [...s.risks].sort((a, b) => rank(b.impact) + rank(b.likelihood) - rank(a.impact) - rank(a.likelihood))[0];
            return (
              <article key={s.id} className="flex flex-col rounded-lg border border-line bg-surface p-4" style={{ boxShadow: `inset 0 2px 0 ${scenarioColor(s.slot)}` }}>
                <div className="flex items-start justify-between gap-2">
                  <ScenarioChip slot={s.slot} name={s.name} className="text-[13px] font-semibold text-fg" />
                  <span className="num text-[13px] text-fg">{score?.total.toFixed(1)}</span>
                </div>
                <p className="mt-2 line-clamp-3 text-[13px] leading-relaxed text-muted">{s.summary}</p>
                <dl className="mt-4 grid grid-cols-2 gap-3 text-xs">
                  <div>
                    <dt className="text-subtle">Est. cost</dt>
                    <dd className="num mt-0.5 text-fg">{formatMoneyRange(s.cost.low, s.cost.high, s.cost.currency)}</dd>
                  </div>
                  <div>
                    <dt className="text-subtle">Est. duration</dt>
                    <dd className="num mt-0.5 text-fg">{formatMonthRange(s.time.low, s.time.high)}</dd>
                  </div>
                </dl>
                {topRisk && (
                  <p className="mt-4 flex gap-2 border-t border-line pt-3 text-xs text-muted">
                    <ShieldAlert className="mt-0.5 size-3.5 shrink-0 text-warn" aria-hidden />
                    <span className="line-clamp-2">{topRisk.text}</span>
                  </p>
                )}
                <div className="mt-auto flex items-center gap-1.5 pt-3">
                  <ProvenanceBadge source={s.origin} />
                  {s.userEdited && <ProvenanceBadge source="user" />}
                </div>
              </article>
            );
          })}
        </div>
      </section>

      {(caveats.length > 0 || missing.length > 0) && (
        <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
          {caveats.length > 0 && (
            <Panel title="Caveats">
              <ul className="grid list-disc gap-1.5 pl-4 text-[13px] text-muted">
                {caveats.map((c, i) => (
                  <li key={i}>{c}</li>
                ))}
              </ul>
            </Panel>
          )}
          {missing.length > 0 && (
            <Panel title="Information that would sharpen this model" description="Gaps the generator flagged instead of guessing.">
              <ul className="grid list-disc gap-1.5 pl-4 text-[13px] text-muted">
                {missing.slice(0, 8).map((c, i) => (
                  <li key={i}>{c}</li>
                ))}
              </ul>
            </Panel>
          )}
        </div>
      )}
    </div>
  );
}

function rank(l: "low" | "medium" | "high") {
  return l === "high" ? 2 : l === "medium" ? 1 : 0;
}

function TradeoffList({ title, slot, edges }: { title: string; slot: number; edges: Array<{ criterionId: string; criterionName: string; delta: number; weightedDelta: number }> }) {
  return (
    <div>
      <h3 className="flex items-center gap-2 text-[13px] font-medium">
        <Scale className="size-3.5" style={{ color: scenarioColor(slot) }} aria-hidden />
        {title}
      </h3>
      {edges.length === 0 ? (
        <p className="mt-2 text-xs text-subtle">No criterion where it rates higher.</p>
      ) : (
        <ul className="mt-2 grid gap-1.5">
          {edges.map((e) => (
            <li key={e.criterionId} className="flex items-center justify-between gap-2 text-[13px]">
              <span className="text-muted">{e.criterionName}</span>
              <span className="num text-xs text-fg">
                +{e.delta.toFixed(1)} rating · +{e.weightedDelta.toFixed(1)} pts
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
