import { useDeferredValue, useMemo, useState } from "react";
import { ArrowRight, Lightbulb } from "lucide-react";
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { WorkspaceProps } from "./types";
import { runMonteCarlo } from "../../engine/montecarlo/monteCarlo";
import { analyzeSensitivity, type SensitivityTarget } from "../../engine/montecarlo/sensitivity";
import { analysisSettings } from "../../engine/montecarlo/variables";
import { scoreSimulation } from "../../engine/scoring";
import { Button } from "../../components/ui/Button";
import { Panel } from "../../components/ui/Display";
import { Select } from "../../components/ui/Form";
import { AXIS, ChartCard, ChartTooltip, DataTable, Legend, scenarioColor } from "../../components/charts/common";
import { ImportanceBars, TornadoChart } from "../../components/charts/MonteCarloCharts";
import { Term } from "../../components/ui/Term";

export function SensitivityTab({ sim, goTo }: WorkspaceProps) {
  const deferred = useDeferredValue(sim);
  const result = useMemo(() => runMonteCarlo(deferred), [deferred]);
  const settings = analysisSettings(sim);
  const baseline = settings.baselineScenarioId;

  const targets = useMemo(() => {
    const list: Array<{ id: string; label: string; target: SensitivityTarget }> = [];
    for (const s of sim.scenarios) {
      if (baseline && s.id !== baseline) {
        const b = sim.scenarios.find((x) => x.id === baseline);
        list.push({ id: `diff:${s.id}`, label: `Gap: ${s.name} vs ${b?.name}`, target: { kind: "diff", baselineId: baseline, alternativeId: s.id } });
      }
    }
    for (const s of sim.scenarios) list.push({ id: `score:${s.id}`, label: `Score of ${s.name}`, target: { kind: "score", scenarioId: s.id } });
    return list;
  }, [sim.scenarios, baseline]);

  const [targetId, setTargetId] = useState(targets[0]?.id ?? "");
  const target = (targets.find((t) => t.id === targetId) ?? targets[0])?.target;
  const report = useMemo(() => (target ? analyzeSensitivity(result, target) : null), [result, target]);

  if (!target || !report) return null;

  return (
    <div className="grid grid-cols-1 gap-6">
      <Panel bodyClassName="p-4">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <label className="grid grid-cols-1 gap-1">
            <span className="text-xs text-muted">Outcome to explain</span>
            <Select value={targetId || targets[0].id} onChange={(e) => setTargetId(e.target.value)} className="w-80 max-w-full">
              {targets.map((t) => (
                <option key={t.id} value={t.id}>{t.label}</option>
              ))}
            </Select>
          </label>
          <Button size="sm" variant="ghost" iconRight={<ArrowRight className="size-3.5" />} onClick={() => goTo("simulate")}>
            Edit distributions & assumptions
          </Button>
        </div>
      </Panel>

      <section className="rounded-lg border border-line bg-surface p-5" aria-label="Explanation">
        <div className="flex gap-3">
          <Lightbulb className="mt-0.5 size-4 shrink-0 text-accent" aria-hidden />
          <div className="grid gap-2 text-[13px] leading-relaxed text-muted">
            {report.explanation.map((line, i) => (
              <p key={i} className={i === 0 ? "text-fg" : undefined}>{line}</p>
            ))}
          </div>
        </div>
      </section>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <ChartCard
          title="Variable importance"
          description={<>Share of outcome variation associated with each input (<Term id="rho2">ρ²</Term>), from <Term id="rho">rank correlation</Term> across all trials. ▲ = outcome rises with the input.</>}
          chart={report.importance.length ? <ImportanceBars entries={report.importance} /> : <p className="text-[13px] text-subtle">No variable has a measurable effect.</p>}
          table={<DataTable head={["Variable", "Spearman ρ", "ρ² (share of variation, approx.)"]} rows={report.importance.map((e) => [e.variable.label, e.rho.toFixed(2), `${Math.round(e.share * 100)}%`])} />}
          footer={`Each ρ² is the share of variation linked to that input alone; together the listed inputs cover about ${Math.round(report.explained * 100)}%. Correlations smaller than ${report.noiseFloor.toFixed(3)} (sampling noise at this trial count) are hidden. Rank correlation captures monotonic effects of independently drawn inputs. It is a screening measure, not a causal estimate.`}
        />
        <ChartCard
          title={<><Term id="tornado">Tornado</Term>: one-at-a-time swings</>}
          description="Each input moved from its 10th to 90th percentile while everything else stays at its median."
          chart={report.tornado.length ? <TornadoChart entries={report.tornado} base={report.base} /> : <p className="text-[13px] text-subtle">Nothing to show.</p>}
          table={<DataTable head={["Variable", "At P10", "At P90", "Swing"]} rows={report.tornado.map((e) => [e.variable.label, e.atLow.toFixed(2), e.atHigh.toFixed(2), e.swing.toFixed(2)])} />}
        />
      </div>

      <WeightSweep sim={sim} />
    </div>
  );
}

/** Sweep one criterion's importance from 0 to 100 and watch the deterministic scores respond. */
function WeightSweep({ sim }: { sim: WorkspaceProps["sim"] }) {
  const [criterionId, setCriterionId] = useState(sim.input.criteria[0]?.id ?? "");
  const criterion = sim.input.criteria.find((c) => c.id === criterionId) ?? sim.input.criteria[0];
  const data = useMemo(() => {
    if (!criterion) return [];
    return Array.from({ length: 21 }, (_, i) => {
      const w = i * 5;
      const criteria = sim.input.criteria.map((c) => (c.id === criterion.id ? { ...c, weight: w } : c));
      const r = scoreSimulation(sim, criteria);
      const row: Record<string, number> = { w };
      for (const s of r.scores) row[s.scenarioId] = s.total;
      return row;
    });
  }, [sim, criterion]);

  if (!criterion) return null;
  return (
    <ChartCard
      title="Priority sweep"
      description="Weighted score of each scenario as one criterion's importance moves from 0 to 100, all others held fixed. Where lines cross, the leader changes."
      actions={
        <Select aria-label="Criterion to sweep" value={criterion.id} onChange={(e) => setCriterionId(e.target.value)} className="h-7 w-48 text-xs">
          {sim.input.criteria.map((c) => (
            <option key={c.id} value={c.id}>{c.name}</option>
          ))}
        </Select>
      }
      chart={
        <>
          <Legend items={sim.scenarios.map((s) => ({ slot: s.slot, name: s.name }))} />
          <div className="mt-3 h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={data} margin={{ top: 22, right: 12, bottom: 8, left: -12 }}>
                <CartesianGrid vertical={false} stroke="#1e2a36" />
                <XAxis dataKey="w" type="number" domain={[0, 100]} ticks={[0, 25, 50, 75, 100]} {...AXIS} tickLine={false} label={{ value: `${criterion.name} importance`, position: "insideBottom", offset: 0, fill: "#6b7885", fontSize: 11 }} height={40} />
                <YAxis domain={[(lo: number) => Math.max(0, Math.floor(lo - 2)), (hi: number) => Math.min(100, Math.ceil(hi + 2))]} allowDecimals={false} {...AXIS} tickLine={false} axisLine={false} width={44} />
                <ReferenceLine x={criterion.weight} className="ref-neutral" stroke="#e6edf3" strokeOpacity={0.5} label={{ value: "current", position: "top", fill: "var(--color-muted)", fontSize: 10 }} />
                {sim.scenarios.map((s) => (
                  <Line key={s.id} dataKey={s.id} name={s.name} stroke={scenarioColor(s.slot)} strokeWidth={2} dot={false} activeDot={{ r: 4, strokeWidth: 2, stroke: "#10161d" }} isAnimationActive animationDuration={400} />
                ))}
                <Tooltip
                  content={({ active, payload, label }) => (
                    <ChartTooltip
                      active={active}
                      label={`${criterion.name} importance = ${label}`}
                      rows={(payload ?? []).map((p) => {
                        const s = sim.scenarios.find((x) => x.id === p.dataKey);
                        return { color: s ? scenarioColor(s.slot) : undefined, name: s?.name ?? "", value: Number(p.value).toFixed(1) };
                      })}
                    />
                  )}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </>
      }
      table={<DataTable head={["Importance", ...sim.scenarios.map((s) => s.name)]} rows={data.filter((_, i) => i % 2 === 0).map((d) => [d.w, ...sim.scenarios.map((s) => d[s.id].toFixed(1))])} />}
    />
  );
}
