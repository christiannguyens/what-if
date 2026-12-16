import type { Level, Simulation } from "../../types/domain";
import type { ScoreReport } from "../../engine/scoring";
import { Select } from "../../components/ui/Form";
import { ProvenanceBadge } from "../../components/ui/Display";
import { ScenarioChip } from "../../components/charts/common";
import { criterionKind, derivedScale, describeScale } from "../../engine/derived";
import { cn } from "../../lib/cn";

type Mutate = (fn: (s: Simulation) => Simulation) => void;

/** Set one rating (value and/or confidence) as the user's own. */
export function setRatingIn(mutate: Mutate, scenarioId: string, criterionId: string, patch: { value?: number | null; confidence?: Level }) {
  mutate((s) => ({
    ...s,
    scenarios: s.scenarios.map((sc) => {
      if (sc.id !== scenarioId) return sc;
      const existing = sc.ratings.find((r) => r.criterionId === criterionId);
      const base = existing ?? { criterionId, value: null, rationale: "", confidence: "medium" as Level, source: "user" as const };
      const next = {
        ...base,
        ...patch,
        source: "user" as const,
        rationale: base.source === "user" ? base.rationale : base.value == null ? "" : `Set by you (was: ${base.value}). ${base.rationale}`.trim(),
      };
      return {
        ...sc,
        userEdited: true,
        ratings: existing ? sc.ratings.map((r) => (r.criterionId === criterionId ? next : r)) : [...sc.ratings, next],
      };
    }),
  }));
}

/**
 * Rating table: one row per criterion, one column per scenario. Ratings for
 * the cost and duration criteria are calculated from each scenario's estimate
 * and shown read-only.
 */
export function RatingsGrid({ sim, report, mutate, onlyMissing = false }: { sim: Simulation; report: ScoreReport; mutate: Mutate; onlyMissing?: boolean }) {
  const criteria = sim.input.criteria.filter((c) => {
    if (!onlyMissing) return true;
    return report.scores.some((s) => s.contributions.some((x) => x.criterionId === c.id && x.imputed && !x.derivedFrom));
  });
  const currency = sim.input.constraints.currency || sim.scenarios[0]?.cost.currency || "USD";

  return (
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
          {criteria.map((c) => {
            const kind = criterionKind(c);
            const scale = kind === "rated" ? null : derivedScale(kind, sim.scenarios, sim.input.constraints);
            return (
              <tr key={c.id} className="border-b border-line/60 last:border-0">
                <td className="px-2 py-2 align-top">
                  <span className="font-medium">{c.name}</span>
                  {kind !== "rated" && (
                    <p className="mt-0.5 max-w-[14rem] text-[11px] leading-snug text-subtle">
                      {scale ? `Calculated: ${describeScale(scale, currency)}` : `Calculated from each scenario's ${kind === "cost" ? "cost" : "duration"} estimate.`}
                    </p>
                  )}
                </td>
                {sim.scenarios.map((s) => {
                  if (kind !== "rated") {
                    const contribution = report.scores.find((x) => x.scenarioId === s.id)?.contributions.find((x) => x.criterionId === c.id);
                    const missing = !contribution || contribution.imputed;
                    return (
                      <td key={s.id} className="px-2 py-2 align-top">
                        {missing ? (
                          <span className="text-xs text-warn">No {kind === "cost" ? "cost" : "duration"} estimate — add a low and high in Scenarios</span>
                        ) : (
                          <span className="text-xs text-muted">
                            <span className="num text-[13px] text-fg">{contribution.rating.toFixed(1)}</span> / 10 · from {kind === "cost" ? "cost" : "duration"} estimate
                          </span>
                        )}
                      </td>
                    );
                  }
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
                            if (v === null || Number.isFinite(v)) setRatingIn(mutate, s.id, c.id, { value: v });
                          }}
                          className={cn(
                            "num h-7 w-16 rounded-md border bg-surface-2 px-2 text-[13px] focus:border-accent focus:outline-none",
                            missing ? "border-warn/50" : "border-line-strong",
                          )}
                        />
                        <Select
                          aria-label={`${s.name} confidence for ${c.name}`}
                          value={r?.confidence ?? "medium"}
                          onChange={(e) => setRatingIn(mutate, s.id, c.id, { confidence: e.target.value as Level })}
                          className="h-7 w-[132px] text-xs sm:w-[108px]"
                          disabled={missing}
                        >
                          <option value="low">Low conf.</option>
                          <option value="medium">Med conf.</option>
                          <option value="high">High conf.</option>
                        </Select>
                      </div>
                      {r?.source === "model" && <ProvenanceBadge source="model" className="mt-1" />}
                      {r?.rationale && (
                        <p className="mt-1 line-clamp-2 max-w-[16rem] text-[11px] text-subtle" title={r.rationale}>
                          {r.rationale}
                        </p>
                      )}
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
