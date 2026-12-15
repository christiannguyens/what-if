import type { WorkspaceProps } from "./types";
import { ChartCard, DataTable, Legend } from "../../components/charts/common";
import { CriteriaRadar, PriorityBreakdown, RatingDotPlot } from "../../components/charts/ScoreCharts";
import { CostTable, RangeChart, RiskMatrix, RiskTable, TimelineChart, TimelineTable, costFormatter } from "../../components/charts/ScenarioCharts";
import { formatMonths } from "../../lib/format";
import { scenariosForDisplay } from "../../engine/scoring";

export function VisualizeTab({ sim, report }: WorkspaceProps) {
  const currencies = new Set(sim.scenarios.map((s) => s.cost.currency));
  const currency = sim.scenarios[0]?.cost.currency ?? sim.input.constraints.currency;
  const rated = scenariosForDisplay(sim.scenarios, report);
  const legend = <Legend items={sim.scenarios.map((s) => ({ slot: s.slot, name: s.name }))} />;

  return (
    <div className="grid grid-cols-1 gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-line bg-surface px-4 py-3">
        {legend}
        <span className="text-xs text-subtle">Hover or focus any mark for details. Each card has a table view.</span>
      </div>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <ChartCard
          title="Tradeoffs by criterion"
          description="Each dot is a scenario's rating. Wide gaps on heavily weighted criteria drive the result."
          chart={<RatingDotPlot scenarios={rated} criteria={sim.input.criteria} report={report} />}
          table={
            <DataTable
              head={["Criterion", ...sim.scenarios.map((s) => s.name)]}
              rows={sim.input.criteria.map((c) => [c.name, ...rated.map((s) => s.ratings.find((r) => r.criterionId === c.id)?.value ?? "—")])}
            />
          }
        />
        <ChartCard
          title="Rating profile"
          description="The overall shape of each scenario across criteria."
          chart={<CriteriaRadar scenarios={rated} criteria={sim.input.criteria} height={300} />}
        />
      </div>

      <ChartCard
        title="Timeline comparison"
        description="Phases of each scenario on a shared month axis."
        chart={<TimelineChart scenarios={sim.scenarios} horizon={sim.input.constraints.timeHorizonMonths} />}
        table={<TimelineTable scenarios={sim.scenarios} />}
      />

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <ChartCard
          title="Estimated cost"
          description={currencies.size > 1 ? "Scenarios use different currencies, so the axis is not comparable." : "Low–high estimate range. Hover to see the basis."}
          chart={<RangeChart scenarios={sim.scenarios} pick={(s) => s.cost} format={costFormatter(currency)} unitLabel={currency} />}
          table={<CostTable scenarios={sim.scenarios} />}
        />
        <ChartCard
          title="Estimated duration"
          description="Low–high estimate in months."
          chart={<RangeChart scenarios={sim.scenarios} pick={(s) => s.time} format={formatMonths} unitLabel="months" />}
          table={<CostTable scenarios={sim.scenarios} />}
        />
      </div>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <ChartCard
          title="Risk matrix"
          description="Each marker is one risk, placed by likelihood and impact."
          chart={<RiskMatrix scenarios={sim.scenarios} />}
          table={<RiskTable scenarios={sim.scenarios} />}
        />
        <ChartCard
          title="Priority breakdown"
          description="Normalized share of importance used in scoring."
          chart={<PriorityBreakdown report={report} />}
          table={<DataTable head={["Criterion", "Importance", "Share"]} rows={report.shares.map((s) => [s.name, s.weight, `${Math.round(s.share * 100)}%`])} />}
        />
      </div>
    </div>
  );
}
