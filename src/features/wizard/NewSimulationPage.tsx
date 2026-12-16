import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowLeft, ArrowRight, Check, FileText, LayoutTemplate, Sparkles, Wand2 } from "lucide-react";
import type { DecisionInput, Simulation } from "../../types/domain";
import { emptyDecisionInput, defaultCriteria } from "../../engine/defaults";
import { planTargets } from "../../engine/targets";
import { generateAllScenarios, GenerationCancelledError } from "../../services/ai/scenarioService";
import { useSimulations } from "../../state/SimulationsProvider";
import { aiLabelOf, useAiStatus } from "../../state/useAiStatus";
import { useToast } from "../../components/ui/Toast";
import { Button } from "../../components/ui/Button";
import { Badge, Callout, InlineCode, Panel } from "../../components/ui/Display";
import { ConstraintsSection, DecisionSection, OptionsSection, PrioritiesSection, validateInput, type InputErrors } from "../shared/InputEditors";
import { uid, nowIso } from "../../lib/id";
import { formatMoney } from "../../lib/format";
import { cn } from "../../lib/cn";

const STEPS = [
  { key: "decision", label: "Decision", description: "What you're deciding and where you stand." },
  { key: "options", label: "Options", description: "The paths you're considering." },
  { key: "priorities", label: "Priorities", description: "Goals and how much each criterion matters." },
  { key: "constraints", label: "Constraints", description: "Money, time and other limits." },
  { key: "review", label: "Review", description: "Check everything and generate." },
] as const;
type StepKey = (typeof STEPS)[number]["key"];

const DRAFT_KEY = "whatif.wizard.draft";

function exampleInput(): DecisionInput {
  return {
    title: "Should I turn my side business into a full-time job?",
    category: "Business",
    situation:
      "I'm a marketing manager earning a stable salary. For two years I've run a small online shop selling handmade ceramics on weekends. It covers its own costs and brings in a modest profit. I have about eight months of expenses saved. I'm single with no dependents, and I rent.",
    options: [
      { id: uid(), label: "Go full-time on the business", description: "Quit within 3 months and focus on growing the shop." },
      { id: uid(), label: "Negotiate a 4-day week", description: "Keep the job part-time and give the business one extra day." },
    ],
    goals: ["Earn at least my current salary within two years", "Have more creative work in my week", "Keep a financial safety net"],
    constraints: { budget: 20000, currency: "USD", timeHorizonMonths: 24, hoursPerWeek: 30, riskTolerance: "medium", other: ["Health insurance is tied to my job"] },
    criteria: defaultCriteria(),
  };
}

function loadDraft(): DecisionInput {
  try {
    const raw = sessionStorage.getItem(DRAFT_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as DecisionInput;
      if (parsed && Array.isArray(parsed.options) && Array.isArray(parsed.criteria)) return parsed;
    }
  } catch {
    /* ignore corrupt draft */
  }
  return emptyDecisionInput();
}

export default function NewSimulationPage() {
  const navigate = useNavigate();
  const { create } = useSimulations();
  const toast = useToast();
  const { status: ai } = useAiStatus();
  const [input, setInput] = useState<DecisionInput>(loadDraft);
  const [step, setStep] = useState<StepKey>("decision");
  const [errors, setErrors] = useState<InputErrors>({});
  const [engine, setEngine] = useState<"ai" | "template">("ai");
  const [generating, setGenerating] = useState(false);
  const [phase, setPhase] = useState(0);
  // Leaving the page cancels a running generation, so it cannot create a
  // simulation and pull you back here afterwards.
  const generation = useRef<AbortController | null>(null);
  useEffect(() => () => generation.current?.abort(), []);

  const aiAvailable = ai.state === "ready" && ai.available;
  useEffect(() => {
    if (ai.state === "ready" && !ai.available) setEngine("template");
  }, [ai]);

  useEffect(() => {
    sessionStorage.setItem(DRAFT_KEY, JSON.stringify(input));
  }, [input]);

  useEffect(() => {
    if (!generating) return;
    const t = window.setInterval(() => setPhase((p) => Math.min(p + 1, 3)), engine === "ai" ? 4000 : 250);
    return () => window.clearInterval(t);
  }, [generating, engine]);

  const index = STEPS.findIndex((s) => s.key === step);

  const update = (next: DecisionInput) => {
    setInput(next);
    if (Object.keys(errors).length) setErrors({});
  };

  const goNext = () => {
    if (step !== "review") {
      const e = validateInput(input, step);
      if (Object.keys(e).length) {
        setErrors(e);
        return;
      }
    }
    setErrors({});
    setStep(STEPS[Math.min(index + 1, STEPS.length - 1)].key);
  };

  const jump = (key: StepKey) => {
    const target = STEPS.findIndex((s) => s.key === key);
    if (target <= index) return setStep(key);
    // Only allow forward jumps across steps that validate.
    for (let i = index; i < target; i++) {
      const k = STEPS[i].key;
      if (k === "review") continue;
      const e = validateInput(input, k);
      if (Object.keys(e).length) {
        setStep(k);
        setErrors(e);
        return;
      }
    }
    setStep(key);
  };

  const generate = async () => {
    const e = validateInput(input);
    if (Object.keys(e).length) {
      setErrors(e);
      setStep(e.title || e.situation ? "decision" : e.options ? "options" : "priorities");
      return;
    }
    setGenerating(true);
    setPhase(0);
    const cleaned: DecisionInput = {
      ...input,
      title: input.title.trim(),
      situation: input.situation.trim(),
      options: input.options.filter((o) => o.label.trim()).map((o) => ({ ...o, label: o.label.trim(), description: o.description.trim() })),
      goals: input.goals.map((g) => g.trim()).filter(Boolean),
      constraints: { ...input.constraints, other: input.constraints.other.map((o) => o.trim()).filter(Boolean) },
      criteria: input.criteria.map((c) => ({ ...c, name: c.name.trim() })),
    };
    generation.current?.abort();
    const controller = new AbortController();
    generation.current = controller;
    try {
      const outcome = await generateAllScenarios(cleaned, { useAi: engine === "ai", signal: controller.signal });
      if (controller.signal.aborted) return;
      const sim: Simulation = {
        id: uid(),
        schemaVersion: 1,
        title: cleaned.title,
        createdAt: nowIso(),
        updatedAt: nowIso(),
        isSample: false,
        input: cleaned,
        scenarios: outcome.scenarios,
        generation: outcome.meta,
      };
      await create(sim);
      sessionStorage.removeItem(DRAFT_KEY);
      if (outcome.meta.warnings.length) {
        toast.push({ title: outcome.meta.engine === "template" && engine === "ai" ? "Generated with the template engine" : "Generated with notes", description: outcome.meta.warnings[0], tone: "warn" });
      } else {
        toast.push({ title: "Scenarios generated", description: outcome.meta.engine === "ai" ? `Using ${outcome.meta.model}` : "Template generator", tone: "success" });
      }
      navigate(`/app/sim/${sim.id}`);
    } catch (err) {
      if (err instanceof GenerationCancelledError || controller.signal.aborted) return;
      toast.push({ title: "Could not create the simulation", description: err instanceof Error ? err.message : "Unknown error", tone: "error" });
      setGenerating(false);
    }
  };

  const targets = planTargets(input);

  return (
    <div className="mx-auto max-w-5xl animate-fade-in">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="eyebrow">New simulation</p>
          <h1 className="mt-1 text-xl font-semibold">{STEPS[index].label}</h1>
          <p className="mt-1 text-[13px] text-muted">{STEPS[index].description}</p>
        </div>
        <Button
          size="sm"
          variant="ghost"
          icon={<FileText className="size-3.5" />}
          onClick={() => {
            setInput(exampleInput());
            setErrors({});
            toast.push({ title: "Example loaded", description: "A fictional side-business decision. Edit anything." });
          }}
        >
          Fill with an example
        </Button>
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-[200px_minmax(0,1fr)]">
        <ol className="flex gap-1 overflow-x-auto lg:flex-col" aria-label="Steps">
          {STEPS.map((s, i) => (
            <li key={s.key} className="shrink-0">
              <button
                type="button"
                onClick={() => jump(s.key)}
                aria-current={s.key === step ? "step" : undefined}
                className={cn(
                  "flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-[13px] transition-colors",
                  s.key === step ? "bg-surface-2 text-fg" : "text-muted hover:bg-surface-2/60 hover:text-fg",
                )}
              >
                <span
                  className={cn(
                    "num flex size-5 shrink-0 items-center justify-center rounded-full border text-[10px]",
                    i < index ? "border-accent bg-accent text-accent-fg" : s.key === step ? "border-fg text-fg" : "border-line-strong text-subtle",
                  )}
                >
                  {i < index ? <Check className="size-3" /> : i + 1}
                </span>
                <span className={cn(s.key !== step && "sr-only sm:not-sr-only")}>{s.label}</span>
              </button>
            </li>
          ))}
        </ol>

        <div className="min-w-0">
          <Panel bodyClassName="p-5 sm:p-6">
            <div key={step} className="animate-rise">
              {step === "decision" && <DecisionSection input={input} onChange={update} errors={errors} />}
              {step === "options" && <OptionsSection input={input} onChange={update} errors={errors} />}
              {step === "priorities" && <PrioritiesSection input={input} onChange={update} errors={errors} />}
              {step === "constraints" && <ConstraintsSection input={input} onChange={update} />}
              {step === "review" && (
                <Review input={input} targets={targets} engine={engine} setEngine={setEngine} aiAvailable={aiAvailable} aiLabel={aiLabelOf(ai)} aiChecking={ai.state === "checking"} aiReason={ai.state === "ready" && !ai.available ? ai.reason : null} />
              )}
            </div>
          </Panel>

          <div className="mt-4 flex items-center justify-between">
            <Button variant="ghost" icon={<ArrowLeft className="size-4" />} onClick={() => (index === 0 ? navigate("/app") : setStep(STEPS[index - 1].key))} disabled={generating}>
              {index === 0 ? "Cancel" : "Back"}
            </Button>
            {step === "review" ? (
              <Button variant="primary" size="lg" icon={<Wand2 className="size-4" />} loading={generating} onClick={() => void generate()}>
                {generating ? "Generating…" : "Generate scenarios"}
              </Button>
            ) : (
              <Button variant="primary" iconRight={<ArrowRight className="size-4" />} onClick={goNext}>
                Continue
              </Button>
            )}
          </div>

          {generating && (
            <div className="mt-4 animate-fade-in rounded-lg border border-line bg-surface p-4" role="status" aria-live="polite">
              <ul className="grid gap-2 text-[13px]">
                {[
                  "Validating your inputs",
                  engine === "ai" ? `Asking ${aiLabelOf(ai)} for three distinct scenarios` : "Assembling template scenarios",
                  "Checking the response against the schema",
                  "Scoring and saving",
                ].map((label, i) => (
                  <li key={label} className={cn("flex items-center gap-2", i < phase ? "text-muted" : i === phase ? "text-fg" : "text-subtle")}>
                    <span className={cn("flex size-4 items-center justify-center rounded-full border", i < phase ? "border-accent bg-accent text-accent-fg" : i === phase ? "border-accent" : "border-line-strong")}>
                      {i < phase && <Check className="size-2.5" />}
                      {i === phase && <span className="size-1.5 animate-pulse rounded-full bg-accent" />}
                    </span>
                    {label}
                  </li>
                ))}
              </ul>
              {engine === "ai" && <p className="mt-3 text-xs text-subtle">AI generation usually takes 20–60 seconds. If it fails, the template generator takes over automatically.</p>}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function Review({
  input,
  targets,
  engine,
  setEngine,
  aiAvailable,
  aiLabel,
  aiChecking,
  aiReason,
}: {
  input: DecisionInput;
  targets: ReturnType<typeof planTargets>;
  engine: "ai" | "template";
  setEngine: (e: "ai" | "template") => void;
  aiAvailable: boolean;
  aiLabel: string;
  aiChecking: boolean;
  aiReason: string | null;
}) {
  const c = input.constraints;
  const total = input.criteria.reduce((s, x) => s + Math.max(0, x.weight), 0);
  return (
    <div className="grid grid-cols-1 gap-6">
      <div>
        <h2 className="text-[15px] font-semibold">{input.title || "Untitled decision"}</h2>
        <p className="mt-1 line-clamp-3 text-[13px] text-muted">{input.situation || "No situation provided."}</p>
      </div>

      <div>
        <p className="eyebrow mb-2">Scenarios to model</p>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          {targets.map((t) => (
            <div key={t.slot} className="rounded-md border border-line bg-surface-2/50 p-3">
              <div className="flex items-center gap-2">
                <span className="size-2 rounded-full" style={{ background: `var(--color-s${t.slot + 1})` }} aria-hidden />
                <span className="text-xs text-subtle">Scenario {String.fromCharCode(65 + t.slot)}</span>
              </div>
              <p className="mt-1.5 text-[13px] font-medium">{t.name}</p>
              <p className="mt-0.5 text-xs text-subtle">{t.archetype === "option" ? "Your option" : "Generated alternative"}</p>
            </div>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <p className="eyebrow mb-2">Priorities</p>
          <ul className="grid grid-cols-1 gap-1.5">
            {[...input.criteria].sort((a, b) => b.weight - a.weight).map((cr) => (
              <li key={cr.id} className="flex items-center gap-2 text-[13px]">
                <span className="w-32 truncate text-muted">{cr.name}</span>
                <span className="h-1 flex-1 rounded-full bg-line">
                  <span className="block h-1 rounded-full bg-accent" style={{ width: `${total ? (cr.weight / total) * 100 * 2.5 : 0}%`, maxWidth: "100%" }} />
                </span>
                <span className="num w-9 text-right text-xs text-subtle">{total ? Math.round((cr.weight / total) * 100) : 0}%</span>
              </li>
            ))}
          </ul>
        </div>
        <div>
          <p className="eyebrow mb-2">Constraints</p>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-[13px]">
            <dt className="text-muted">Budget</dt>
            <dd className="num">{c.budget != null ? formatMoney(c.budget, c.currency) : "—"}</dd>
            <dt className="text-muted">Horizon</dt>
            <dd className="num">{c.timeHorizonMonths ? `${c.timeHorizonMonths} months` : "—"}</dd>
            <dt className="text-muted">Time available</dt>
            <dd className="num">{c.hoursPerWeek != null ? `${c.hoursPerWeek} h/week` : "—"}</dd>
            <dt className="text-muted">Risk tolerance</dt>
            <dd className="capitalize">{c.riskTolerance}</dd>
          </dl>
        </div>
      </div>

      <div>
        <p className="eyebrow mb-2">Generation engine</p>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2" role="radiogroup" aria-label="Generation engine">
          <EngineOption
            selected={engine === "ai"}
            disabled={!aiAvailable}
            onSelect={() => setEngine("ai")}
            icon={<Sparkles className="size-4 text-prov-ai" />}
            title={aiLabel === "AI" ? "AI" : `AI (${aiLabel})`}
            badge={aiChecking ? <Badge>Checking…</Badge> : aiAvailable ? <Badge tone="good">Available</Badge> : <Badge tone="warn">Unavailable</Badge>}
            body={aiAvailable || aiChecking ? "Writes richer scenarios with estimated costs, timelines and ratings, all labeled as AI estimates. No research or citations." : aiReason ?? "Not configured."}
          />
          <EngineOption
            selected={engine === "template"}
            onSelect={() => setEngine("template")}
            icon={<LayoutTemplate className="size-4 text-muted" />}
            title="Template (offline)"
            badge={<Badge>Always available</Badge>}
            body="Builds structured scenarios from your inputs only. It does not rate your own options; you add those ratings."
          />
        </div>
      </div>

      <Callout tone="info">
        Scenarios are hypothetical models for thinking through tradeoffs. They are not predictions, and no outcome is guaranteed.
      </Callout>
    </div>
  );
}

function EngineOption({
  selected,
  disabled,
  onSelect,
  icon,
  title,
  badge,
  body,
}: {
  selected: boolean;
  disabled?: boolean;
  onSelect: () => void;
  icon: React.ReactNode;
  title: string;
  badge: React.ReactNode;
  body: string;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      disabled={disabled}
      onClick={onSelect}
      className={cn(
        "rounded-md border p-3 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-60",
        selected ? "border-accent bg-accent-soft" : "border-line-strong bg-surface-2/50 hover:border-[#36475a]",
      )}
    >
      <div className="flex items-center gap-2">
        {icon}
        <span className="text-[13px] font-medium">{title}</span>
        <span className="ml-auto">{badge}</span>
      </div>
      <p className="mt-1.5 text-xs leading-relaxed text-muted"><InlineCode text={body} /></p>
    </button>
  );
}
