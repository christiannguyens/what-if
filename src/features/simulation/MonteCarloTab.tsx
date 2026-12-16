import { useDeferredValue, useMemo } from "react";
import { ChevronRight, Dices, Play } from "lucide-react";
import { Term } from "../../components/ui/Term";
import type { AnalysisSettings, DistributionOverride, Simulation } from "../../types/domain";
import type { WorkspaceProps } from "./types";
import { runMonteCarlo } from "../../engine/montecarlo/monteCarlo";
import { analysisSettings } from "../../engine/montecarlo/variables";
import { Button } from "../../components/ui/Button";
import { Callout, Panel } from "../../components/ui/Display";
import { NumberInput, Select, Slider } from "../../components/ui/Form";
import { ChartCard, DataTable, Legend, ScenarioChip, scenarioColor } from "../../components/charts/common";
import { DifferenceHistogram, OutcomeTable, PercentileStrip, ScoreDistributionChart, WinProbabilityBar } from "../../components/charts/MonteCarloCharts";
import { UncertainVariablesTable, UncertaintyEditor } from "./UncertaintyEditor";
import { formatMoney, formatMonths } from "../../lib/format";

const TRIAL_OPTIONS = [1000, 5000, 10000, 25000, 50000];

export function useAnalysis(sim: Simulation, mutate: WorkspaceProps["mutate"]) {
  const settings = analysisSettings(sim);
  const setSettings = (patch: Partial<AnalysisSettings>) => mutate((s) => ({ ...s, analysis: { ...analysisSettings(s), ...patch } }));
  const setOverride = (key: string, override: DistributionOverride | null) =>
    mutate((s) => {
      const current = analysisSettings(s);
      const overrides = { ...current.overrides };
      if (override) overrides[key] = override;
      else delete overrides[key];
      return { ...s, analysis: { ...current, overrides } };
    });
  return { settings, setSettings, setOverride };
}

export function MonteCarloTab({ sim, mutate, report, goTo }: WorkspaceProps) {
  const { settings, setSettings, setOverride } = useAnalysis(sim, mutate);
  // Defer heavy recomputation so typing in inputs stays responsive.
  const deferred = useDeferredValue(sim);
  const result = useMemo(() => runMonteCarlo(deferred), [deferred]);
  const overrideCount = result.layout.variables.filter((v) => v.overridden).length;
  const stale = deferred !== sim;
  const names = Object.fromEntries(sim.scenarios.map((s) => [s.id, s.name]));
  const baseline = sim.scenarios.find((s) => s.id === settings.baselineScenarioId);
  const currency = sim.scenarios[0]?.cost.currency ?? "USD";
  const costItems = result.scenarios.filter((s) => s.cost).map((s) => ({ slot: s.slot, name: s.name, stats: s.cost! }));
  const timeItems = result.scenarios.filter((s) => s.time).map((s) => ({ slot: s.slot, name: s.name, stats: s.time! }));
  const costMax = Math.max(1, ...costItems.map((c) => c.stats.p95));
  const timeMax = Math.max(1, ...timeItems.map((c) => c.stats.p95));

  return (
    <div className="grid grid-cols-1 gap-6">
      <Panel bodyClassName="p-4">
        <div className="flex flex-wrap items-end gap-x-6 gap-y-4">
          <label className="grid grid-cols-1 gap-1">
            <span className="text-xs text-muted"><Term id="trials">Trials</Term></span>
            <Select value={settings.trials} onChange={(e) => setSettings({ trials: Number(e.target.value) })} className="w-28">
              {TRIAL_OPTIONS.map((t) => (
                <option key={t} value={t}>{t.toLocaleString()}</option>
              ))}
            </Select>
          </label>
          <label className="grid grid-cols-1 gap-1">
            <span className="text-xs text-muted"><Term id="seed">Random seed</Term></span>
            <div className="flex gap-1.5">
              <NumberInput aria-label="Random seed" value={settings.seed} onChange={(v) => v != null && setSettings({ seed: Math.abs(Math.round(v)) })} className="w-32" />
              <Button icon={<Dices className="size-3.5" />} onClick={() => setSettings({ seed: Math.floor(Math.random() * 1e9) })} title="Draw a new seed">
                New seed
              </Button>
            </div>
          </label>
          <label className="grid grid-cols-1 gap-1">
            <span className="text-xs text-muted">Baseline for comparison</span>
            <Select value={settings.baselineScenarioId ?? ""} onChange={(e) => setSettings({ baselineScenarioId: e.target.value })} className="w-56">
              {sim.scenarios.map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </Select>
          </label>
          <div className="grid min-w-52 flex-1 gap-1">
            <span className="flex justify-between text-xs text-muted">
              Priority uncertainty <span className="num text-fg">±{settings.weightUncertaintyPct}%</span>
            </span>
            <Slider label="Weight uncertainty" min={0} max={50} step={5} value={settings.weightUncertaintyPct} onChange={(v) => setSettings({ weightUncertaintyPct: v })} />
          </div>
          <div className="ml-auto flex items-center gap-2 text-xs text-subtle">
            <Play className="size-3.5" />
            <span className="num">{result.trials.toLocaleString()} trials · {result.elapsedMs.toFixed(0)} ms{stale ? " · updating…" : ""}</span>
          </div>
        </div>
      </Panel>

      {report.verdict.kind === "needs_ratings" && (
        <Callout
          tone="warn"
          title="Most ratings are still missing"
          action={<Button size="sm" onClick={() => goTo("overview")}>Rate options</Button>}
        >
          Unrated criteria are drawn uniformly from 0–10, so these win probabilities mostly reflect missing information rather than real differences between the options.
        </Callout>
      )}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        {result.scenarios.map((s) => (
          <div key={s.scenarioId} className="rounded-lg border border-line bg-surface p-4" style={{ boxShadow: `inset 0 2px 0 ${scenarioColor(s.slot)}` }}>
            <ScenarioChip slot={s.slot} name={s.name} className="text-[13px] font-medium text-fg" />
            <div className="mt-3 grid grid-cols-3 gap-2">
              <div>
                <p className="text-[10px] uppercase tracking-wider text-subtle">Pessimistic</p>
                <p className="mt-0.5 text-lg font-semibold tracking-tight text-muted">{s.score.p10.toFixed(0)}</p>
              </div>
              <div>
                <p className="text-[10px] uppercase tracking-wider text-subtle">Median</p>
                <p className="mt-0.5 text-lg font-semibold tracking-tight">{s.score.p50.toFixed(0)}</p>
              </div>
              <div>
                <p className="text-[10px] uppercase tracking-wider text-subtle">Optimistic</p>
                <p className="mt-0.5 text-lg font-semibold tracking-tight text-muted">{s.score.p90.toFixed(0)}</p>
              </div>
            </div>
            <p className="mt-3 text-xs text-muted">Highest score in <span className="num text-fg">{Math.round(s.winProbability * 100)}%</span> of trials</p>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <ChartCard
          title="Score distribution"
          description="How often each weighted score occurred across trials. Vertical lines mark medians."
          chart={
            <div className="grid gap-3">
              <Legend items={sim.scenarios.map((s) => ({ slot: s.slot, name: s.name }))} />
              <ScoreDistributionChart result={result} />
            </div>
          }
          table={<OutcomeTable scenarios={result.scenarios} pick={(s) => s.score} />}
        />
        <ChartCard
          title="How often each scenario scored highest"
          description="Share of trials in which each scenario had the highest score. Exact ties are split evenly."
          chart={<WinProbabilityBar scenarios={result.scenarios} />}
          table={<DataTable head={["Scenario", "Highest score in"]} rows={result.scenarios.map((s) => [s.name, `${Math.round(s.winProbability * 100)}%`])} />}
        />
      </div>

      <ChartCard
        title="Outcome ranges"
        description={<>Pessimistic (<Term id="percentile">P10</Term>), median and optimistic (P90) weighted score per scenario.</>}
        chart={<PercentileStrip items={result.scenarios.map((s) => ({ slot: s.slot, name: s.name, stats: s.score }))} domain={[0, 100]} label="Score percentiles" />}
        table={<OutcomeTable scenarios={result.scenarios} pick={(s) => s.score} />}
      />

      {baseline && result.comparisons.length > 0 && (
        <section>
          <h2 className="mb-3 text-[13px] font-semibold">
            Alternatives vs baseline: <span className="text-muted">{baseline.name}</span>
          </h2>
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            {result.comparisons.map((c) => {
              const alt = sim.scenarios.find((s) => s.id === c.alternativeId)!;
              return (
                <ChartCard
                  key={c.alternativeId}
                  title={<ScenarioChip slot={alt.slot} name={`${alt.name} − ${baseline.name}`} />}
                  description="Distribution of the score difference. Right of zero means the alternative scored higher."
                  chart={
                    <>
                      <div className="mb-3 grid grid-cols-3 gap-3">
                        <div>
                          <p className="eyebrow">Better in</p>
                          <p className="mt-1 text-lg font-semibold tracking-tight">{(c.probAlternativeBetter * 100).toFixed(0)}%</p>
                        </div>
                        <div>
                          <p className="eyebrow">Median gap</p>
                          <p className="mt-1 text-lg font-semibold tracking-tight">{c.diff.p50 >= 0 ? "+" : ""}{c.diff.p50.toFixed(1)}</p>
                        </div>
                        <div>
                          <p className="eyebrow">P10 to P90</p>
                          <p className="num mt-1.5 text-[13px] text-fg">{c.diff.p10.toFixed(1)} to {c.diff.p90.toFixed(1)}</p>
                        </div>
                      </div>
                      <DifferenceHistogram comparison={c} altSlot={alt.slot} />
                    </>
                  }
                  table={<DataTable head={["Statistic", "Value"]} rows={[["P(alternative better; ties count half)", `${Math.round(c.probAlternativeBetter * 100)}%`], ["P10", c.diff.p10.toFixed(2)], ["Median", c.diff.p50.toFixed(2)], ["P90", c.diff.p90.toFixed(2)], ["Mean", c.diff.mean.toFixed(2)], ["SD", c.diff.sd.toFixed(2)]]} />}
                />
              );
            })}
          </div>
        </section>
      )}

      {(costItems.length > 0 || timeItems.length > 0) && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          {costItems.length > 0 && (
            <ChartCard
              title="Cost outcomes"
              description={sim.input.criteria.some((c) => c.kind === "cost") ? "Simulated from each scenario's cost distribution. Feeds the Cost criterion in the score." : "Simulated from each scenario's cost distribution. Shown alongside the score, not inside it: add a cost criterion in Inputs to make it count."}
              chart={<PercentileStrip items={costItems} domain={[0, costMax]} format={(v) => formatMoney(v, currency)} label="Cost percentiles" />}
              table={<OutcomeTable scenarios={result.scenarios} pick={(s) => s.cost} format={(v) => formatMoney(v, currency)} />}
            />
          )}
          {timeItems.length > 0 && (
            <ChartCard
              title="Duration outcomes"
              description={sim.input.criteria.some((c) => c.kind === "time") ? "Simulated from each scenario's duration distribution. Feeds the Duration criterion in the score." : "Simulated from each scenario's duration distribution. Shown alongside the score, not inside it: add a duration criterion in Inputs to make it count."}
              chart={<PercentileStrip items={timeItems} domain={[0, timeMax]} format={formatMonths} label="Duration percentiles" />}
              table={<OutcomeTable scenarios={result.scenarios} pick={(s) => s.time} format={formatMonths} />}
            />
          )}
        </div>
      )}

      <Panel
        title="Uncertain variables"
        description="Every rating, weight, cost and duration can carry a probability distribution. Defaults: a rating spreads ±1 (high confidence), ±2 (medium) or ±3 (low) around its value as a triangular distribution, cut at 0 and 10; a missing rating is anywhere from 0 to 10; a cost or duration range is triangular between its low and high ends, peaking in the middle. Cost and duration change the score only through a cost or duration criterion. Edit any of them and the simulation reruns instantly."
      >
        {/* Collapsed by default: the full list is long, and most people only need the summary above. */}
        <details className="group print:hidden" open={overrideCount > 0}>
          <summary className="flex cursor-pointer list-none items-center gap-2 text-[13px] font-medium text-fg [&::-webkit-details-marker]:hidden">
            <ChevronRight className="size-4 text-muted transition-transform group-open:rotate-90" aria-hidden />
            Show and edit {result.layout.variables.length} variables
            {overrideCount > 0 && <span className="text-xs font-normal text-muted">· {overrideCount} edited</span>}
          </summary>
          <div className="mt-4">
            <UncertaintyEditor variables={result.layout.variables} scenarioNames={names} onOverride={setOverride} onReset={() => setSettings({ overrides: {} })} />
          </div>
        </details>
        {/* On paper: every variable, read-only, instead of the collapsed editor. */}
        <div className="hidden print:block">
          <UncertainVariablesTable variables={result.layout.variables} scenarioNames={names} />
        </div>
      </Panel>

      <Callout tone="info" title="How to read this">
        <span>
          Each <Term id="trials">trial</Term> draws every variable from its distribution and recomputes the weighted scores. Percentages show how often outcomes occurred <em>within this model</em>, given the uncertainty you specified. They are not real-world probabilities. Every variable is drawn independently. If your ratings share a bias (for example, you rated every option a little optimistically), the real gap between options is likely <em>less</em> uncertain than shown here. The same seed and settings always reproduce the same results, and each variable has its own random stream, so changing one input leaves the other inputs' draws unchanged.
        </span>
      </Callout>
    </div>
  );
}
