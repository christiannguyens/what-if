/**
 * Deterministic, offline scenario generator.
 *
 * It never invents facts. Text is assembled from the user's own inputs, and
 * no numbers are estimated: costs and durations are left blank (except the
 * stated "no new spending" of staying the course), and no scenario is rated.
 * Rating every scenario — including the generic archetypes such as "stay the
 * course" — is left to the user, so the comparison is symmetric and the app
 * never ranks its own suggestions above the user's options. Generic hints
 * about what an archetype usually implies are given as rationale text only.
 * All output is labeled `template`.
 */
import type {
  Assumption,
  Criterion,
  CriterionRating,
  DecisionInput,
  Level,
  ListItem,
  Milestone,
  Risk,
  Scenario,
} from "../types/domain";
import { uid, nowIso } from "../lib/id";
import { formatMoney } from "../lib/format";
import type { Archetype, ScenarioTarget } from "./targets";
import { isDerived } from "./derived";

type Dimension = "financial" | "time" | "risk" | "fulfillment" | "growth" | "reversibility";

const DIMENSION_PATTERNS: Array<[Dimension, RegExp]> = [
  ["financial", /financ|money|cost|income|salary|wealth|savings|price|afford/i],
  ["time", /time|effort|energy|workload|hours/i],
  ["risk", /risk|secur|safe|stabil|downside/i],
  ["fulfillment", /fulfil|happi|satisf|meaning|enjoy|wellbeing|well-being|joy|purpose/i],
  ["growth", /growth|learn|career|skill|develop|opportun/i],
  ["reversibility", /revers|flexib|undo|optional|exit/i],
];

const ARCHETYPE_RATIONALE: Record<Exclude<Archetype, "option">, Partial<Record<Dimension, string>>> = {
  status_quo: {
    time: "Continuing as you are typically requires the least new time.",
    risk: "Avoids new exposure, though inaction carries its own opportunity cost.",
    reversibility: "Nothing is locked in; other options generally remain open.",
    growth: "Little changes, so new learning depends on what you already do.",
  },
  phased: {
    risk: "Testing before committing limits how much is at stake early on.",
    reversibility: "Early phases can be stopped if signals are poor.",
  },
  hybrid: {
    time: "Combining paths usually means carrying two sets of demands.",
  },
  commit: {
    growth: "A full commitment tends to create the most change and learning.",
    risk: "More is at stake at once, so downside exposure is higher.",
    reversibility: "Harder to unwind once resources are committed.",
  },
};

function dimensionOf(criterion: Criterion): Dimension | null {
  for (const [dim, re] of DIMENSION_PATTERNS) if (re.test(criterion.name)) return dim;
  return null;
}

function item(text: string): ListItem {
  return { id: uid(), text, source: "template" };
}

function goalsList(input: DecisionInput): string[] {
  return input.goals.map((g) => g.trim()).filter(Boolean);
}

function buildRatings(target: ScenarioTarget, criteria: Criterion[]): CriterionRating[] {
  return criteria
    .filter((c) => !isDerived(c))
    .map((c) => {
      const dim = dimensionOf(c);
      const hint = target.archetype !== "option" && dim ? ARCHETYPE_RATIONALE[target.archetype][dim] : undefined;
      return {
        criterionId: c.id,
        value: null,
        rationale: hint
          ? `Not rated yet. A general pattern to weigh: ${hint}`
          : "Not rated yet. Add your own rating, or generate with AI.",
        confidence: "medium",
        source: "template",
      };
    });
}

function buildMilestones(target: ScenarioTarget, horizon: number): Milestone[] {
  const h = Math.max(3, Math.min(horizon, 60));
  const m = (label: string, a: number, b: number): Milestone => ({
    id: uid(),
    label,
    startMonth: Math.round(a * 10) / 10,
    endMonth: Math.round(b * 10) / 10,
  });
  switch (target.archetype) {
    case "status_quo":
      return [m("Continue current path", 0, h * 0.5), m("Scheduled check-in", h * 0.5, h * 0.55), m("Re-evaluate options", h * 0.55, h)];
    case "phased":
      return [m("Small, low-cost test", 0, h * 0.25), m("Review results", h * 0.25, h * 0.33), m("Scale up or stop", h * 0.33, h)];
    case "hybrid":
      return [m("Set up both tracks", 0, h * 0.2), m("Run in parallel", h * 0.2, h * 0.7), m("Consolidate", h * 0.7, h)];
    default:
      return [m("Prepare & decide details", 0, h * 0.15), m("Transition", h * 0.15, h * 0.45), m("Settle in & review", h * 0.45, h)];
  }
}

function buildAssumptions(target: ScenarioTarget, input: DecisionInput): Assumption[] {
  const horizon = input.constraints.timeHorizonMonths ?? 12;
  const list: Assumption[] = target.userAssumptions.map((text) => ({
    id: uid(),
    text,
    confidence: "medium" as Level,
    source: "user",
  }));
  const add = (text: string, confidence: Level = "low") => {
    if (!list.some((a) => a.text === text)) list.push({ id: uid(), text, confidence, source: "template" });
  };
  add(`Your circumstances stay broadly as described for the next ${horizon} months.`, "medium");
  if (target.archetype === "option") add(`"${target.optionLabel}" is available on the terms you described.`);
  if (target.archetype === "phased") add("A small first step can be taken without committing to the full path.");
  if (target.archetype === "hybrid") add("You can sustain two commitments in parallel for a period.");
  if (target.archetype === "status_quo") add("The current situation remains available if you do not act.");
  if (input.constraints.budget != null) add(`Spending can stay within the stated budget of ${formatMoney(input.constraints.budget, input.constraints.currency)}.`, "medium");
  return list;
}

function buildRisks(target: ScenarioTarget, input: DecisionInput): Risk[] {
  const r = (text: string, likelihood: Level, impact: Level, mitigation: string): Risk => ({
    id: uid(),
    text,
    likelihood,
    impact,
    mitigation,
    source: "template",
  });
  switch (target.archetype) {
    case "status_quo":
      return [
        r("Opportunity cost: the alternatives may not stay available.", "medium", "medium", "Set a date to revisit the decision with fresh information."),
        r("Dissatisfaction that prompted this decision may persist or grow.", "medium", "medium", "Name one concrete change you can make within the current path."),
      ];
    case "phased":
      return [
        r("A small test may not be representative of the full commitment.", "medium", "low", "Define in advance what result would justify scaling up."),
        r("Moving slowly could mean missing a time-limited window.", "low", "medium", "Check for deadlines before starting the first phase."),
      ];
    case "hybrid":
      return [
        r("Splitting attention could weaken both tracks.", "medium", "medium", "Agree on a firm end date for the parallel period."),
        r("Workload may exceed the time you have available.", input.constraints.hoursPerWeek ? "medium" : "low", "medium", "Track weekly hours and drop one track if it is consistently over."),
      ];
    default:
      return [
        r(`Real costs or effort for "${target.optionLabel ?? target.name}" may differ from expectations.`, "medium", "medium", "Gather quotes or talk to someone who has taken this path before committing."),
        r("Circumstances outside your control could change after you commit.", "low", "high", "Identify the earliest point at which you could still change course."),
      ];
  }
}

export function generateTemplateScenario(target: ScenarioTarget, input: DecisionInput): Scenario {
  const goals = goalsList(input);
  const horizon = input.constraints.timeHorizonMonths ?? 12;
  const option = target.optionId ? input.options.find((o) => o.id === target.optionId) : undefined;
  const { budget, currency, hoursPerWeek } = input.constraints;

  const name = target.name ?? option?.label ?? "Scenario";
  const archetypeLine: Record<Archetype, string> = {
    option: option?.description?.trim()
      ? `You pursue "${option.label}": ${option.description.trim()}`
      : `You pursue "${option?.label ?? name}".`,
    status_quo: "You keep your current path for now and revisit the decision later with more information.",
    phased: "You take a small, reversible first step, review the results, and only then decide whether to scale up.",
    hybrid: `You combine elements of ${input.options.filter((o) => o.label.trim()).map((o) => `"${o.label.trim()}"`).join(" and ") || "your options"} for a period before consolidating.`,
    commit: "You commit fully to the change you are considering.",
  };

  const benefits: ListItem[] = goals.slice(0, 3).map((g) => item(`May advance your goal: ${g}. How directly depends on details not yet captured.`));
  if (target.archetype === "status_quo") benefits.unshift(item("Keeps your current stability and options intact."));
  if (target.archetype === "phased") benefits.unshift(item("Limits early commitment while you learn more."));
  if (benefits.length === 0) benefits.push(item("Benefits depend on goals you have not yet listed. Add goals to make this specific."));

  const drawbacks: ListItem[] = [];
  if (budget != null && target.archetype !== "status_quo") drawbacks.push(item(`Draws on your ${formatMoney(budget, currency)} budget. The exact cost is not estimated.`));
  if (hoursPerWeek != null && target.archetype !== "status_quo") drawbacks.push(item(`Must fit within the ${hoursPerWeek} hours/week you have available.`));
  for (const other of input.constraints.other.filter((o) => o.trim()).slice(0, 2)) drawbacks.push(item(`Constrained by: ${other.trim()}`));
  if (target.archetype === "status_quo") drawbacks.push(item("The goals that prompted this decision may remain unaddressed."));
  if (drawbacks.length === 0) drawbacks.push(item("Drawbacks depend on constraints you have not yet listed."));

  const missing: string[] = [];
  missing.push("Ratings for each criterion (only you, or an AI estimate, can judge these).");
  if (target.archetype !== "status_quo") missing.push("A cost estimate (low and high) for this specific path.");
  missing.push("A duration estimate (low and high), if this path has a defined length.");

  return {
    id: uid(),
    slot: target.slot,
    optionId: target.optionId,
    name,
    summary: archetypeLine[target.archetype],
    description: `${archetypeLine[target.archetype]} This scenario was assembled by the template generator from your inputs only. It is a structured starting point, not an analysis. Edit any part of it, or generate with AI for a fuller model.`,
    benefits,
    drawbacks,
    cost: {
      low: target.archetype === "status_quo" ? 0 : null,
      high: target.archetype === "status_quo" ? 0 : null,
      currency,
      basis:
        target.archetype === "status_quo"
          ? "Assumes no new spending beyond your current situation."
          : budget != null
            ? `Not estimated. Your stated budget is ${formatMoney(budget, currency)}; enter this path's own low and high figures.`
            : "Not estimated. Enter your own low and high figures.",
      source: "template",
    },
    time: {
      low: null,
      high: null,
      hoursPerWeek: target.archetype === "status_quo" ? 0 : hoursPerWeek,
      basis: `Not estimated. Your time horizon is ${horizon} months; enter this path's own duration if it has one.`,
      source: "template",
    },
    assumptions: buildAssumptions(target, input),
    risks: buildRisks(target, input),
    ratings: buildRatings(target, input.criteria),
    milestones: buildMilestones(target, horizon),
    assessment:
      target.archetype === "option"
        ? "Rate this scenario against your criteria to see how it compares. The template generator does not judge your options."
        : "This is a generic pattern, included as a point of comparison. Rate it against your criteria the same way as your own options.",
    missingInformation: missing,
    origin: "template",
    userEdited: false,
    generatedAt: nowIso(),
  };
}

export function generateTemplateScenarios(targets: ScenarioTarget[], input: DecisionInput): Scenario[] {
  return targets.map((t) => generateTemplateScenario(t, input));
}
