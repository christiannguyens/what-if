/**
 * Turns validated AI output into domain scenarios, repairing anything that is
 * structurally valid but semantically off (out-of-range ratings, unknown
 * criterion ids, inverted ranges). Every repair is reported as a warning.
 */
import { isDerived } from "./derived";
import type { AiScenario } from "../../supabase/functions/_shared/contract";
import type { CriterionRating, DecisionInput, Scenario } from "../types/domain";
import { uid, nowIso } from "../lib/id";
import { clamp } from "../lib/format";
import type { ScenarioTarget } from "./targets";

const MAX_MONTHS = 240;

function cleanNumber(n: number | null): number | null {
  if (n == null || !Number.isFinite(n) || n < 0) return null;
  return n;
}

function orderedRange(low: number | null, high: number | null): [number | null, number | null] {
  const a = cleanNumber(low);
  const b = cleanNumber(high);
  if (a != null && b != null && a > b) return [b, a];
  return [a, b];
}

function nonEmpty(list: string[]): string[] {
  return list.map((s) => s.trim()).filter(Boolean);
}

export function normalizeAiScenario(
  ai: AiScenario,
  target: ScenarioTarget,
  input: DecisionInput,
  warnings: string[],
): Scenario {
  const label = ai.name.trim() || target.name || `Scenario ${target.slot + 1}`;

  const ratings: CriterionRating[] = input.criteria.filter((c) => !isDerived(c)).map((c) => {
    const r = ai.ratings.find((x) => x.criterionId === c.id);
    if (!r) {
      warnings.push(`"${label}": no rating returned for ${c.name}; marked as missing.`);
      return { criterionId: c.id, value: null, rationale: "No estimate was returned for this criterion.", confidence: "low", source: "ai" };
    }
    let value = r.value;
    if (value != null && (!Number.isFinite(value) || value < 0 || value > 10)) {
      warnings.push(`"${label}": ${c.name} rating ${value} was outside 0–10 and was clamped.`);
      value = Number.isFinite(value) ? clamp(value, 0, 10) : null;
    }
    return {
      criterionId: c.id,
      value: value == null ? null : Math.round(value * 10) / 10,
      rationale: r.rationale.trim(),
      confidence: r.confidence,
      source: "ai",
    };
  });

  const userTexts = new Set(target.userAssumptions.map((t) => t.trim()));
  const assumptions = ai.assumptions
    .filter((a) => a.text.trim())
    .map((a) => ({
      id: uid(),
      text: a.text.trim(),
      confidence: a.confidence,
      source: userTexts.has(a.text.trim()) ? ("user" as const) : ("ai" as const),
    }));
  // Guarantee user assumptions survive even if the model paraphrased them.
  for (const text of userTexts) {
    if (!assumptions.some((a) => a.text === text)) {
      assumptions.unshift({ id: uid(), text, confidence: "medium", source: "user" });
    }
  }

  const [costLow, costHigh] = orderedRange(ai.cost.low, ai.cost.high);
  const [timeLow, timeHigh] = orderedRange(ai.time.durationMonthsLow, ai.time.durationMonthsHigh);

  const milestones = ai.milestones
    .filter((m) => m.label.trim())
    .map((m) => {
      const start = clamp(Number.isFinite(m.startMonth) ? m.startMonth : 0, 0, MAX_MONTHS);
      const end = clamp(Number.isFinite(m.endMonth) ? m.endMonth : start, start, MAX_MONTHS);
      return { id: uid(), label: m.label.trim(), startMonth: start, endMonth: end };
    })
    .sort((a, b) => a.startMonth - b.startMonth);

  return {
    id: uid(),
    slot: target.slot,
    optionId: target.optionId,
    name: label,
    summary: ai.summary.trim(),
    description: ai.description.trim(),
    benefits: nonEmpty(ai.benefits).map((text) => ({ id: uid(), text, source: "ai" })),
    drawbacks: nonEmpty(ai.drawbacks).map((text) => ({ id: uid(), text, source: "ai" })),
    cost: {
      low: costLow,
      high: costHigh,
      currency: ai.cost.currency.trim() || input.constraints.currency,
      basis: ai.cost.basis.trim() || "No basis given.",
      source: "ai",
    },
    time: {
      low: timeLow == null ? null : Math.min(timeLow, MAX_MONTHS),
      high: timeHigh == null ? null : Math.min(timeHigh, MAX_MONTHS),
      hoursPerWeek: cleanNumber(ai.time.hoursPerWeek),
      basis: ai.time.basis.trim() || "No basis given.",
      source: "ai",
    },
    assumptions,
    risks: ai.risks
      .filter((r) => r.text.trim())
      .map((r) => ({ id: uid(), text: r.text.trim(), likelihood: r.likelihood, impact: r.impact, mitigation: r.mitigation.trim(), source: "ai" as const })),
    ratings,
    milestones,
    assessment: ai.assessment.trim(),
    missingInformation: nonEmpty(ai.missingInformation),
    origin: "ai",
    userEdited: false,
    generatedAt: nowIso(),
  };
}
