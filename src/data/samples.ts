/**
 * Illustrative sample simulations. All content is labeled `sample`: it shows
 * how the product works and is not advice or research. Figures are invented
 * planning placeholders for a fictional person.
 */
import type { Criterion, Level, Scenario, Simulation, DecisionInput } from "../types/domain";
import { uid, nowIso } from "../lib/id";
import { defaultCriteria } from "../engine/defaults";

type RatingSpec = [number | null, Level, string];

interface ScenarioSpec {
  name: string;
  optionIndex: number | null;
  summary: string;
  description: string;
  benefits: string[];
  drawbacks: string[];
  cost: [number | null, number | null, string];
  time: [number | null, number | null, number | null, string];
  assumptions: Array<[string, Level]>;
  risks: Array<[string, Level, Level, string]>;
  ratings: RatingSpec[];
  milestones: Array<[string, number, number]>;
  assessment: string;
  missing: string[];
}

function buildScenario(spec: ScenarioSpec, slot: number, input: DecisionInput): Scenario {
  const s = "sample" as const;
  return {
    id: uid(),
    slot,
    optionId: spec.optionIndex != null ? input.options[spec.optionIndex]?.id ?? null : null,
    name: spec.name,
    summary: spec.summary,
    description: spec.description,
    benefits: spec.benefits.map((text) => ({ id: uid(), text, source: s })),
    drawbacks: spec.drawbacks.map((text) => ({ id: uid(), text, source: s })),
    cost: { low: spec.cost[0], high: spec.cost[1], currency: input.constraints.currency, basis: spec.cost[2], source: s },
    time: { low: spec.time[0], high: spec.time[1], hoursPerWeek: spec.time[2], basis: spec.time[3], source: s },
    assumptions: spec.assumptions.map(([text, confidence]) => ({ id: uid(), text, confidence, source: s })),
    risks: spec.risks.map(([text, likelihood, impact, mitigation]) => ({ id: uid(), text, likelihood, impact, mitigation, source: s })),
    ratings: input.criteria.map((c: Criterion, i) => ({
      criterionId: c.id,
      value: spec.ratings[i]?.[0] ?? null,
      confidence: spec.ratings[i]?.[1] ?? "low",
      rationale: spec.ratings[i]?.[2] ?? "",
      source: s,
    })),
    milestones: spec.milestones.map(([label, startMonth, endMonth]) => ({ id: uid(), label, startMonth, endMonth })),
    assessment: spec.assessment,
    missingInformation: spec.missing,
    origin: s,
    userEdited: false,
    generatedAt: nowIso(),
  };
}

function buildSimulation(input: DecisionInput, specs: ScenarioSpec[], ageMinutes: number): Simulation {
  const ts = new Date(Date.now() - ageMinutes * 60_000).toISOString();
  return {
    id: uid(),
    schemaVersion: 1,
    title: input.title,
    createdAt: ts,
    updatedAt: ts,
    isSample: true,
    input,
    scenarios: specs.map((spec, i) => buildScenario(spec, i, input)),
    generation: {
      engine: "sample",
      model: null,
      generatedAt: ts,
      caveats: [
        "Sample data for a fictional person. Figures are illustrative placeholders, not research or advice.",
      ],
      missingInformation: [],
      warnings: [],
    },
  };
}

function withWeights(weights: number[]): Criterion[] {
  return defaultCriteria().map((c, i) => ({ ...c, weight: weights[i] ?? c.weight }));
}

function relocationSample(): Simulation {
  const input: DecisionInput = {
    title: "Take the Denver offer or stay in Chicago?",
    category: "Career",
    situation:
      "Senior product designer, 6 years at a mid-size Chicago fintech. Received an offer for a lead role at a Denver health-tech startup with about 22% higher base salary but less equity certainty. Partner works remotely; we rent; no children. Current manager has hinted at a promotion but nothing is committed.",
    options: [
      { id: uid(), label: "Accept the Denver offer", description: "Relocate within ~3 months and start as design lead." },
      { id: uid(), label: "Stay and negotiate a promotion", description: "Use the offer as leverage for a lead title and raise in Chicago." },
      { id: uid(), label: "Ask Denver for a remote arrangement", description: "Accept only if the role can be done remotely from Chicago for the first year." },
    ],
    goals: ["Step into a design leadership role within a year", "Grow savings toward a home down payment", "Keep a healthy work-life balance"],
    constraints: { budget: 15000, currency: "USD", timeHorizonMonths: 18, hoursPerWeek: 45, riskTolerance: "medium", other: ["Lease ends in 5 months", "Partner's job is location-flexible"] },
    criteria: withWeights([70, 40, 55, 75, 80, 35]),
  };

  const a: ScenarioSpec = {
    name: "Accept the Denver offer",
    optionIndex: 0,
    summary: "Relocate and step into a lead role at an earlier-stage company with higher base pay.",
    description:
      "You accept the offer, move after the lease ends, and lead a small design team. Leadership experience arrives fastest, but it comes with relocation costs and the volatility of a startup.",
    benefits: ["Immediate lead title and scope", "Higher base salary than today", "Fresh network in a new market", "Lease timing makes the move logistically clean"],
    drawbacks: ["One-time relocation and setup costs", "Startup funding risk could affect role stability", "Rebuilding a social network takes time"],
    cost: [8000, 14000, "Illustrative: moving, deposit overlap and setup, bounded by the $15k budget."],
    time: [2, 4, 50, "Illustrative: 2–4 months to relocate and ramp. A new lead role often runs over 45 h/week early on."],
    assumptions: [["The startup remains funded for at least 18 months.", "low"], ["The salary difference is not offset by cost-of-living changes.", "medium"], ["Partner's remote work continues uninterrupted.", "medium"]],
    risks: [
      ["Startup runs short of runway and cuts roles.", "medium", "high", "Ask about runway and the last raise before signing. Keep 6 months of expenses saved."],
      ["Lead role turns out to be mostly individual contributor work.", "low", "medium", "Confirm team size and reporting lines in writing."],
      ["Relocation strains the household budget.", "low", "medium", "Negotiate a relocation stipend."],
    ],
    ratings: [
      [7, "medium", "Higher base pay, partly offset by moving costs and startup equity uncertainty."],
      [4, "medium", "Relocation plus a new lead role is demanding for the first months."],
      [4, "low", "Startup stability is the main unknown."],
      [8, "medium", "Directly matches the stated wish to lead."],
      [9, "medium", "Fastest route to leadership experience."],
      [3, "medium", "Moving back or switching soon after would be costly."],
    ],
    milestones: [["Negotiate & sign", 0, 1], ["Relocate", 1, 4], ["Ramp as lead", 4, 9], ["Review fit", 9, 18]],
    assessment:
      "Tends to make sense if leadership growth outweighs stability and the startup's funding checks out. A poor fit if savings goals are urgent or runway is short.",
    missing: ["Startup runway and funding stage", "Cost-of-living difference for your specific neighborhoods"],
  };

  const b: ScenarioSpec = {
    name: "Stay and negotiate a promotion",
    optionIndex: 1,
    summary: "Use the offer as leverage to secure a lead title and raise without moving.",
    description:
      "You disclose the offer and ask for a lead role and compensation adjustment in Chicago. Low disruption, but the outcome depends on your employer's response, and leverage expires with the offer.",
    benefits: ["No relocation cost or disruption", "Keeps established relationships and context", "Equity and tenure stay intact"],
    drawbacks: ["Employer may say no or offer only a partial raise", "Using an offer as leverage can change internal dynamics", "Leadership scope may grow slowly"],
    cost: [0, 500, "Illustrative: essentially no direct cost."],
    time: [0.5, 2, 45, "Illustrative: a few weeks of negotiation. Workload unchanged unless promoted."],
    assumptions: [["Your employer values retaining you enough to negotiate.", "medium"], ["A lead role can be created within 6 months.", "low"]],
    risks: [
      ["Negotiation fails and the Denver offer lapses.", "medium", "medium", "Agree on a decision deadline with Denver before negotiating."],
      ["Promotion is promised but delayed.", "medium", "medium", "Ask for the title change and timeline in writing."],
    ],
    ratings: [
      [6, "medium", "Possible raise with no moving costs. Upside is likely smaller."],
      [8, "high", "Minimal change to your weekly time."],
      [7, "medium", "Lowest disruption, though promotion is uncertain."],
      [5, "low", "Depends heavily on whether lead scope materializes."],
      [5, "low", "Growth stays incremental unless the role changes."],
      [8, "high", "You can still pursue other moves later."],
    ],
    milestones: [["Prepare case", 0, 0.5], ["Negotiate", 0.5, 1.5], ["Transition to new scope", 1.5, 6], ["Re-evaluate", 6, 18]],
    assessment:
      "Tends to make sense if stability and savings matter most and your employer has room to promote. Less attractive if leadership is the overriding goal and signals are weak.",
    missing: ["Your employer's budget cycle and promotion criteria"],
  };

  const c: ScenarioSpec = {
    name: "Ask Denver for a remote arrangement",
    optionIndex: 2,
    summary: "Take the lead role but stay in Chicago for the first year, deferring the move.",
    description:
      "You accept on condition of remote work for 12 months, then decide whether to relocate. This keeps optionality, but remote leadership at an early-stage startup can be harder, and the company may decline.",
    benefits: ["Lead role without immediate relocation", "Time to evaluate the company before moving", "Defers moving costs"],
    drawbacks: ["Company may decline or rescind", "Remote leadership can limit influence", "Occasional travel adds cost and time"],
    cost: [2000, 6000, "Illustrative: periodic travel to Denver."],
    time: [1, 2, 48, "Illustrative: quick start, plus travel days."],
    assumptions: [["The startup accepts a remote lead for 12 months.", "low"], ["Quarterly travel is enough to build trust with the team.", "low"]],
    risks: [
      ["Offer is withdrawn after the request.", "medium", "high", "Frame the request as a trial with a review date."],
      ["Remote leader is sidelined from decisions.", "medium", "medium", "Agree on in-person weeks and decision forums up front."],
    ],
    ratings: [
      [7, "low", "Higher salary without moving costs, minus travel."],
      [5, "medium", "Travel and remote coordination add overhead."],
      [5, "low", "Combines startup risk with the risk the arrangement is refused."],
      [7, "low", "Leadership role, though remote may dilute it."],
      [8, "low", "Leadership experience, somewhat slower to build remotely."],
      [7, "medium", "Relocation is deferred, not committed."],
    ],
    milestones: [["Propose terms", 0, 1], ["Remote start", 1, 3], ["Quarterly on-sites", 3, 12], ["Relocation decision", 12, 13]],
    assessment:
      "Tends to suit someone who wants leadership growth but is unsure about the company or city. Depends entirely on the startup's willingness.",
    missing: ["Startup's remote work policy"],
  };

  return buildSimulation(input, [a, b, c], 60 * 26);
}

function educationSample(): Simulation {
  const input: DecisionInput = {
    title: "Pursue a master's in data science?",
    category: "Education",
    situation:
      "Operations analyst, 4 years of experience, comfortable with SQL and spreadsheets but limited programming. Wants to move into a data science role. Has some savings and could take on limited debt. Employer offers modest tuition support for part-time study.",
    options: [
      { id: uid(), label: "Full-time master's program", description: "Leave work for a 16–24 month on-campus program." },
      { id: uid(), label: "Part-time online master's while working", description: "Keep the job and study evenings and weekends over ~3 years." },
      { id: uid(), label: "Self-directed learning + portfolio", description: "Skip the degree. Use courses, projects and an internal transfer." },
    ],
    goals: ["Land a data science role within 2–3 years", "Avoid more than moderate debt", "Keep evenings reasonably free"],
    constraints: { budget: 40000, currency: "USD", timeHorizonMonths: 36, hoursPerWeek: 15, riskTolerance: "low", other: ["Employer tuition support applies only to part-time study"] },
    criteria: withWeights([65, 60, 70, 55, 75, 45]),
  };

  const a: ScenarioSpec = {
    name: "Full-time master's program",
    optionIndex: 0,
    summary: "Pause work and complete an intensive on-campus degree.",
    description: "Fastest credential with structured recruiting, but you lose salary for the program's duration and likely exceed the budget without loans.",
    benefits: ["Structured curriculum and peer network", "Access to campus recruiting", "Fastest path to the credential"],
    drawbacks: ["Lost income during study", "Tuition likely exceeds the $40k budget", "Hard to reverse once enrolled"],
    cost: [45000, 110000, "Illustrative: tuition plus lost income. Varies widely by program and location."],
    time: [16, 24, 50, "Illustrative: a full-time program length."],
    assumptions: [["Admission to a program that fits the career goal.", "medium"], ["The job market for entry-level data roles stays comparable.", "low"]],
    risks: [
      ["Debt load exceeds comfort level.", "high", "high", "Compare funded programs and assistantships before applying."],
      ["Graduating into a weak hiring market.", "medium", "high", "Build a portfolio during the program, not just after it."],
    ],
    ratings: [
      [3, "medium", "High cost and lost income against an uncertain salary gain."],
      [2, "high", "Full-time commitment for over a year."],
      [3, "medium", "Large upfront commitment conflicts with low risk tolerance."],
      [7, "low", "Immersive learning may be energizing."],
      [9, "medium", "Most comprehensive skill-building."],
      [2, "high", "Hard to undo after leaving the job and paying tuition."],
    ],
    milestones: [["Apply", 0, 6], ["Program", 8, 28], ["Job search", 24, 32]],
    assessment: "Tends to fit someone with high risk tolerance and funding secured. A poor fit for the stated low risk tolerance and budget.",
    missing: ["Specific programs and funding offers"],
  };

  const b: ScenarioSpec = {
    name: "Part-time online master's while working",
    optionIndex: 1,
    summary: "Keep your salary and study part-time with employer support.",
    description: "Spreads cost and keeps income, but stretches over about 3 years and consumes most evenings, which conflicts with the goal of keeping evenings free.",
    benefits: ["Income continues throughout", "Employer tuition support reduces cost", "Can apply skills at work immediately"],
    drawbacks: ["Most evenings and weekends committed", "Slower timeline to credential", "Burnout risk over 3 years"],
    cost: [15000, 30000, "Illustrative: net tuition after employer support, within budget."],
    time: [30, 40, 15, "Illustrative: ~15 h/week, matching the stated availability."],
    assumptions: [["Employer tuition support continues for the full program.", "medium"], ["15 hours/week is sustainable alongside work.", "low"]],
    risks: [
      ["Burnout leads to dropping out midway.", "medium", "medium", "Plan one lighter semester per year."],
      ["Tuition support has a clawback if you leave.", "medium", "low", "Read the repayment terms before enrolling."],
    ],
    ratings: [
      [7, "medium", "Keeps income and uses employer support."],
      [3, "high", "Consumes the available evening hours for years."],
      [7, "medium", "Gradual, low-debt path."],
      [5, "low", "Rewarding but tiring."],
      [7, "medium", "Solid credential, slower pace."],
      [6, "medium", "You can pause or stop with limited loss."],
    ],
    milestones: [["Enroll", 0, 3], ["Coursework", 3, 33], ["Capstone + internal move", 30, 36]],
    assessment: "Tends to suit someone who values financial safety and can sustain a long effort. A weaker fit if free evenings are non-negotiable.",
    missing: ["Exact tuition support amount and clawback terms"],
  };

  const c: ScenarioSpec = {
    name: "Self-directed learning + portfolio",
    optionIndex: 2,
    summary: "Build skills through courses and projects, aiming for an internal transfer.",
    description: "Lowest cost and most flexible, but relies on self-discipline, and some employers screen for degrees.",
    benefits: ["Very low cost", "Flexible pacing", "Portfolio shows applied skills directly"],
    drawbacks: ["No formal credential", "Requires sustained self-motivation", "Some roles filter on degrees"],
    cost: [500, 3000, "Illustrative: course subscriptions and certificates."],
    time: [12, 24, 8, "Illustrative: ~8 h/week of structured study and projects."],
    assumptions: [["An internal transfer path to data science exists.", "low"], ["A portfolio is weighed alongside credentials.", "low"]],
    risks: [
      ["Progress stalls without external structure.", "medium", "medium", "Join a study group or find a mentor."],
      ["Credential filters block applications.", "medium", "medium", "Target employers known for skills-based hiring."],
    ],
    ratings: [
      [9, "high", "Minimal spend, income preserved."],
      [7, "medium", "Moderate, flexible time commitment."],
      [6, "low", "Low financial risk but uncertain career payoff."],
      [6, "low", "Autonomy is motivating for some people."],
      [6, "low", "Depends heavily on project depth."],
      [9, "high", "Easy to adjust or switch to a degree later."],
    ],
    milestones: [["Learning plan", 0, 1], ["Courses + projects", 1, 15], ["Portfolio + transfer attempt", 12, 24]],
    assessment: "Tends to suit self-motivated learners at employers that hire on skills. Weaker if target roles strictly require a degree.",
    missing: ["Whether target employers require a master's"],
  };

  return buildSimulation(input, [a, b, c], 60 * 72);
}

export function buildSampleSimulations(): Simulation[] {
  return [relocationSample(), educationSample()];
}

/** A small fixed dataset for the landing page's interactive preview. */
export function buildPreviewSimulation(): Simulation {
  return relocationSample();
}
