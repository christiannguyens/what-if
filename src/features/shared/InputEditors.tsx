/**
 * Editors for DecisionInput sections. Shared by the creation wizard and the
 * workspace "Inputs" tab so both always behave identically.
 */
import { Calculator, Plus, RotateCcw, Trash2 } from "lucide-react";
import type { Constraints, Criterion, DecisionCategory, DecisionInput, DecisionOption, Level } from "../../types/domain";
import { Button, IconButton } from "../../components/ui/Button";
import { Field, Input, NumberInput, Segmented, Select, Slider, Textarea } from "../../components/ui/Form";
import { CATEGORIES, defaultCriteria } from "../../engine/defaults";
import { uid } from "../../lib/id";
import { criterionKind, DERIVED_CRITERIA, type DerivedKind } from "../../engine/derived";

export type InputErrors = Partial<Record<"title" | "situation" | "options" | "criteria" | "goals", string>>;

export function validateInput(input: DecisionInput, step?: "decision" | "options" | "priorities" | "constraints"): InputErrors {
  const e: InputErrors = {};
  if (!step || step === "decision") {
    if (input.title.trim().length < 4) e.title = "Describe the decision in at least a few words.";
    if (input.situation.trim().length < 20) e.situation = "Add a sentence or two about your current situation (20+ characters).";
  }
  if (!step || step === "options") {
    const named = input.options.filter((o) => o.label.trim());
    if (named.length === 0) e.options = "Add at least one option you are considering.";
    const labels = named.map((o) => o.label.trim().toLowerCase());
    if (new Set(labels).size !== labels.length) e.options = "Each option needs a distinct name.";
  }
  if (!step || step === "priorities") {
    if (input.criteria.length === 0) e.criteria = "Keep at least one criterion.";
    else if (input.criteria.some((c) => !c.name.trim())) e.criteria = "Every criterion needs a name.";
    else if (input.criteria.every((c) => c.weight <= 0)) e.criteria = "At least one criterion needs importance above zero.";
  }
  return e;
}

export const CURRENCIES = ["USD", "EUR", "GBP", "CAD", "AUD", "JPY", "INR", "CHF", "SGD"];

export function DecisionSection({ input, onChange, errors }: { input: DecisionInput; onChange: (i: DecisionInput) => void; errors?: InputErrors }) {
  return (
    <div className="grid grid-cols-1 gap-5">
      <Field label="What are you deciding?" error={errors?.title} hint="Phrase it as the choice in front of you.">
        {(p) => (
          <Input {...p} value={input.title} maxLength={140} onChange={(e) => onChange({ ...input, title: e.target.value })} placeholder="e.g. Should I accept the job offer in Denver?" />
        )}
      </Field>
      <Field label="Category">
        {(p) => (
          <Select {...p} value={input.category} onChange={(e) => onChange({ ...input, category: e.target.value as DecisionCategory })} className="sm:w-60">
            {CATEGORIES.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </Select>
        )}
      </Field>
      <Field
        label="Your current situation"
        error={errors?.situation}
        hint="What is true today? Role, finances, commitments, what prompted this. More context makes the scenarios more specific."
      >
        {(p) => (
          <Textarea {...p} rows={6} maxLength={6000} value={input.situation} onChange={(e) => onChange({ ...input, situation: e.target.value })} placeholder="e.g. I've been a product designer in Chicago for six years…" />
        )}
      </Field>
    </div>
  );
}

export function OptionsSection({ input, onChange, errors }: { input: DecisionInput; onChange: (i: DecisionInput) => void; errors?: InputErrors }) {
  const set = (options: DecisionOption[]) => onChange({ ...input, options });
  const named = input.options.filter((o) => o.label.trim()).length;
  return (
    <div className="grid grid-cols-1 gap-4">
      <p className="text-[13px] text-muted">
        List up to three options you're considering. WHAT IF? always models three scenarios. If you list fewer, the remaining slots become distinct alternatives such as "stay the course" or a phased or hybrid path.
      </p>
      {input.options.map((o, i) => (
        <div key={o.id} className="grid grid-cols-1 gap-3 rounded-md border border-line bg-surface-2/50 p-3 sm:grid-cols-[28px_minmax(0,1fr)_minmax(0,1.4fr)_32px] sm:items-start">
          <span className="num mt-1.5 hidden size-5 items-center justify-center rounded-sm text-[11px] font-semibold text-bg sm:flex" style={{ background: `var(--color-s${i + 1})` }} aria-hidden>
            {String.fromCharCode(65 + i)}
          </span>
          <Input aria-label={`Option ${i + 1} name`} placeholder={`Option ${i + 1}`} maxLength={120} value={o.label} onChange={(e) => set(input.options.map((x) => (x.id === o.id ? { ...x, label: e.target.value } : x)))} />
          <Input aria-label={`Option ${i + 1} details`} placeholder="Short description (optional)" maxLength={400} value={o.description} onChange={(e) => set(input.options.map((x) => (x.id === o.id ? { ...x, description: e.target.value } : x)))} />
          <IconButton label={`Remove option ${i + 1}`} tone="danger" onClick={() => set(input.options.filter((x) => x.id !== o.id))} disabled={input.options.length <= 1}>
            <Trash2 className="size-4" />
          </IconButton>
        </div>
      ))}
      {errors?.options && <p className="text-xs text-bad">{errors.options}</p>}
      <div className="flex items-center justify-between">
        <Button size="sm" icon={<Plus className="size-3.5" />} onClick={() => set([...input.options, { id: uid(), label: "", description: "" }])} disabled={input.options.length >= 3}>
          Add option
        </Button>
        <span className="text-xs text-subtle">
          {named} of 3 · {3 - Math.min(3, named)} generated alternative{3 - Math.min(3, named) === 1 ? "" : "s"}
        </span>
      </div>
    </div>
  );
}

export function StringListEditor({
  items,
  onChange,
  placeholder,
  addLabel,
  max = 10,
  label,
}: {
  items: string[];
  onChange: (items: string[]) => void;
  placeholder: string;
  addLabel: string;
  max?: number;
  label: string;
}) {
  return (
    <div className="grid grid-cols-1 gap-2">
      {items.map((g, i) => (
        <div key={i} className="flex gap-2">
          <Input aria-label={`${label} ${i + 1}`} value={g} maxLength={300} placeholder={placeholder} onChange={(e) => onChange(items.map((x, j) => (j === i ? e.target.value : x)))} />
          <IconButton label={`Remove ${label.toLowerCase()} ${i + 1}`} tone="danger" onClick={() => onChange(items.filter((_, j) => j !== i))}>
            <Trash2 className="size-4" />
          </IconButton>
        </div>
      ))}
      <div>
        <Button size="sm" variant="ghost" icon={<Plus className="size-3.5" />} onClick={() => onChange([...items, ""])} disabled={items.length >= max}>
          {addLabel}
        </Button>
      </div>
    </div>
  );
}

export function CriteriaEditor({
  criteria,
  onChange,
  error,
  compact,
}: {
  criteria: Criterion[];
  onChange: (c: Criterion[]) => void;
  error?: string;
  compact?: boolean;
}) {
  const total = criteria.reduce((s, c) => s + Math.max(0, c.weight), 0);
  const set = (id: string, patch: Partial<Criterion>) => onChange(criteria.map((c) => (c.id === id ? { ...c, ...patch } : c)));
  return (
    <div className="grid grid-cols-1 gap-2">
      {criteria.map((c) => {
        const share = total > 0 ? Math.max(0, c.weight) / total : 0;
        return (
          <div key={c.id} className="grid grid-cols-1 gap-2 rounded-md border border-line bg-surface-2/50 p-3 md:grid-cols-[minmax(0,1fr)_minmax(180px,1.2fr)_88px_32px] md:items-center">
            <div className="min-w-0">
              <Input aria-label="Criterion name" value={c.name} maxLength={60} onChange={(e) => set(c.id, { name: e.target.value })} className="font-medium" />
              {criterionKind(c) !== "rated" ? (
                <p className="mt-1 flex items-start gap-1.5 px-2.5 text-xs text-subtle">
                  <Calculator className="mt-0.5 size-3 shrink-0" aria-hidden />
                  <span>
                    {DERIVED_CRITERIA[criterionKind(c) as DerivedKind].description} Rated against your {criterionKind(c) === "cost" ? "budget" : "time horizon"} if set, otherwise the largest estimate.
                  </span>
                </p>
              ) : !compact && (
                <textarea
                  aria-label={`${c.name || "Criterion"} meaning`}
                  value={c.description}
                  maxLength={200}
                  rows={2}
                  onChange={(e) => set(c.id, { description: e.target.value })}
                  placeholder="Higher = …"
                  className="mt-1 w-full resize-none bg-transparent px-2.5 text-xs leading-snug text-subtle placeholder:text-subtle/60 focus:text-muted focus:outline-none"
                />
              )}
            </div>
            <Slider label={`Importance of ${c.name || "criterion"}`} value={c.weight} onChange={(v) => set(c.id, { weight: v })} />
            <div className="text-right" title={`Importance ${c.weight} of 100`}>
              <span className="num text-[13px] text-fg">{Math.round(share * 100)}%</span>
              <span className="block text-[10px] text-subtle">of total</span>
            </div>
            <IconButton label={`Remove ${c.name || "criterion"}`} tone="danger" onClick={() => onChange(criteria.filter((x) => x.id !== c.id))} disabled={criteria.length <= 1}>
              <Trash2 className="size-4" />
            </IconButton>
          </div>
        );
      })}
      {error && <p className="text-xs text-bad">{error}</p>}
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" icon={<Plus className="size-3.5" />} onClick={() => onChange([...criteria, { id: uid(), name: "", description: "Higher = more favorable to you.", weight: 50 }])} disabled={criteria.length >= 10}>
          Add criterion
        </Button>
        {(["cost", "time"] as const).map((kind) => (
          <Button
            key={kind}
            size="sm"
            variant="ghost"
            icon={<Calculator className="size-3.5" />}
            title={`Score each scenario on its ${kind === "cost" ? "cost" : "duration"} estimate`}
            onClick={() => onChange([...criteria, { id: uid(), name: DERIVED_CRITERIA[kind].name, description: DERIVED_CRITERIA[kind].description, weight: 50, kind }])}
            disabled={criteria.length >= 10 || criteria.some((c) => criterionKind(c) === kind)}
          >
            Add {kind === "cost" ? "cost" : "duration"} from estimates
          </Button>
        ))}
        <Button size="sm" variant="ghost" icon={<RotateCcw className="size-3.5" />} onClick={() => onChange(defaultCriteria())}>
          Reset to defaults
        </Button>
        <span className="ml-auto text-xs text-subtle">Ratings are 0–10, where higher always means better for you.</span>
      </div>
    </div>
  );
}

export function PrioritiesSection({ input, onChange, errors }: { input: DecisionInput; onChange: (i: DecisionInput) => void; errors?: InputErrors }) {
  return (
    <div className="grid grid-cols-1 gap-6">
      <div>
        <h3 className="text-[13px] font-medium">Goals</h3>
        <p className="mb-3 mt-0.5 text-xs text-subtle">What would a good outcome achieve? Scenarios are written against these.</p>
        <StringListEditor label="Goal" items={input.goals} onChange={(goals) => onChange({ ...input, goals })} placeholder="e.g. Step into a leadership role within a year" addLabel="Add goal" max={8} />
      </div>
      <div>
        <h3 className="text-[13px] font-medium">Criteria & importance</h3>
        <p className="mb-3 mt-0.5 text-xs text-subtle">Each scenario is rated on these. Importance is normalized into the percentages used for scoring.</p>
        <CriteriaEditor criteria={input.criteria} onChange={(criteria) => onChange({ ...input, criteria })} error={errors?.criteria} />
      </div>
    </div>
  );
}

export function ConstraintsSection({ input, onChange }: { input: DecisionInput; onChange: (i: DecisionInput) => void }) {
  const c = input.constraints;
  const set = (patch: Partial<Constraints>) => onChange({ ...input, constraints: { ...c, ...patch } });
  return (
    <div className="grid grid-cols-1 gap-5">
      <div className="grid grid-cols-1 gap-5 sm:grid-cols-3">
        <Field label="Budget" optional hint="The most you could spend on this.">
          {(p) => (
            <div className="flex gap-2">
              <NumberInput {...p} min={0} step={100} value={c.budget} onChange={(v) => set({ budget: v == null ? null : Math.max(0, v) })} placeholder="—" />
              <Select aria-label="Currency" value={c.currency} onChange={(e) => set({ currency: e.target.value })} className="w-24">
                {CURRENCIES.map((x) => (
                  <option key={x}>{x}</option>
                ))}
              </Select>
            </div>
          )}
        </Field>
        <Field label="Time horizon" hint="Months you're planning over.">
          {(p) => <NumberInput {...p} min={1} max={240} value={c.timeHorizonMonths} onChange={(v) => set({ timeHorizonMonths: v == null ? null : Math.min(240, Math.max(1, Math.round(v))) })} placeholder="12" />}
        </Field>
        <Field label="Available time" optional hint="Hours per week you can give it.">
          {(p) => <NumberInput {...p} min={0} max={100} value={c.hoursPerWeek} onChange={(v) => set({ hoursPerWeek: v == null ? null : Math.min(100, Math.max(0, v)) })} placeholder="—" />}
        </Field>
      </div>
      <div>
        <p className="mb-2 text-[13px] font-medium">Risk tolerance</p>
        <Segmented<Level>
          label="Risk tolerance"
          value={c.riskTolerance}
          onChange={(riskTolerance) => set({ riskTolerance })}
          options={[
            { value: "low", label: "Low" },
            { value: "medium", label: "Medium" },
            { value: "high", label: "High" },
          ]}
        />
      </div>
      <div>
        <h3 className="text-[13px] font-medium">Other constraints</h3>
        <p className="mb-3 mt-0.5 text-xs text-subtle">Deadlines, obligations, dependencies, anything that limits your options.</p>
        <StringListEditor label="Constraint" items={c.other} onChange={(other) => set({ other })} placeholder="e.g. Lease ends in 5 months" addLabel="Add constraint" />
      </div>
    </div>
  );
}
