import { isDerived } from "../../engine/derived";
import { useState } from "react";
import { RefreshCw, Save, Undo2 } from "lucide-react";
import type { DecisionInput, Scenario } from "../../types/domain";
import type { WorkspaceProps } from "./types";
import { Button } from "../../components/ui/Button";
import { Callout, Panel } from "../../components/ui/Display";
import { ConstraintsSection, DecisionSection, OptionsSection, PrioritiesSection, validateInput, type InputErrors } from "../shared/InputEditors";

/**
 * Carries option edits into the scenarios: a scenario still named after its
 * option follows a rename, and a scenario whose option was removed is
 * unlinked (kept, not deleted). Returns notes describing what changed.
 */
export function propagateOptionEdits(before: DecisionInput, after: DecisionInput, scenarios: Scenario[]): { scenarios: Scenario[]; notes: string[] } {
  const prev = new Map(before.options.map((o) => [o.id, o]));
  const next = new Map(after.options.map((o) => [o.id, o]));
  let renamed = 0;
  const unlinked: string[] = [];
  const out = scenarios.map((sc) => {
    if (!sc.optionId) return sc;
    const old = prev.get(sc.optionId);
    const now = next.get(sc.optionId);
    if (!now) {
      unlinked.push(sc.name);
      return { ...sc, optionId: null };
    }
    if (old && old.label.trim() !== now.label.trim() && sc.name.trim() === old.label.trim()) {
      renamed += 1;
      return { ...sc, name: now.label.trim() };
    }
    return sc;
  });
  const notes: string[] = [];
  if (renamed) notes.push(`Renamed ${renamed} scenario${renamed === 1 ? "" : "s"} to match the edited option${renamed === 1 ? "" : "s"}.`);
  if (unlinked.length) {
    notes.push(`${unlinked.map((n) => `"${n}"`).join(", ")} no longer match${unlinked.length === 1 ? "es" : ""} an option. ${unlinked.length === 1 ? "It is" : "They are"} kept as written; use Regenerate all to rebuild from your current options.`);
  }
  const renamedElsewhere = after.options.filter((o) => {
    const old = prev.get(o.id);
    return old && old.label.trim() !== o.label.trim() && scenarios.some((sc) => sc.optionId === o.id && sc.name.trim() !== old.label.trim());
  });
  if (renamedElsewhere.length) notes.push("Scenarios with their own names keep them. Rename them in Scenarios, or regenerate.");
  return { scenarios: out, notes };
}

/**
 * Edit the decision itself. Changes are staged and applied together, because
 * option and criterion changes ripple into scenarios and scoring.
 */
export function InputsTab({ sim, mutate, aiAvailable, aiLabel }: WorkspaceProps) {
  const [draft, setDraft] = useState<DecisionInput>(() => structuredClone(sim.input));
  const [errors, setErrors] = useState<InputErrors>({});
  const [notes, setNotes] = useState<string[]>([]);
  const dirty = JSON.stringify(draft) !== JSON.stringify(sim.input);

  const apply = () => {
    const e = validateInput(draft);
    if (Object.keys(e).length) {
      setErrors(e);
      return;
    }
    setErrors({});
    const newRated = draft.criteria.filter((c) => !isDerived(c) && !sim.input.criteria.some((x) => x.id === c.id)).length;
    const preview = propagateOptionEdits(sim.input, draft, sim.scenarios).notes;
    setNotes([
      ...preview,
      ...(newRated ? [`${newRated} new criteri${newRated === 1 ? "on is" : "a are"} unrated. Rate ${newRated === 1 ? "it" : "them"} on the Overview tab; until then the comparison says it needs ratings.`] : []),
    ]);
    mutate((s) => {
      const ratedIds = new Set(draft.criteria.filter((c) => !isDerived(c)).map((c) => c.id));
      const { scenarios } = propagateOptionEdits(s.input, draft, s.scenarios);
      return {
        ...s,
        title: draft.title.trim() || s.title,
        input: draft,
        // Keep ratings in sync with the criterion list: drop removed, add missing as null.
        scenarios: scenarios.map((sc) => ({
          ...sc,
          ratings: [
            ...sc.ratings.filter((r) => ratedIds.has(r.criterionId)),
            ...draft.criteria
              .filter((c) => !isDerived(c) && !sc.ratings.some((r) => r.criterionId === c.id))
              .map((c) => ({ criterionId: c.id, value: null, rationale: "New criterion. Not yet rated.", confidence: "low" as const, source: "user" as const })),
          ],
        })),
      };
    });
  };

  return (
    <div className="grid grid-cols-1 gap-6">
      <div className="sticky top-24 z-10 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-line bg-surface/95 px-4 py-3 backdrop-blur lg:top-12">
        <p className="text-[13px] text-muted">
          {dirty ? "You have unapplied changes." : "Edit the decision, options, priorities and constraints."}
          {!dirty && <span className="text-subtle"> Weights also update live in the Scoring tab.</span>}
        </p>
        <div className="flex gap-2">
          <Button size="sm" variant="ghost" icon={<Undo2 className="size-3.5" />} disabled={!dirty} onClick={() => setDraft(structuredClone(sim.input))}>
            Discard
          </Button>
          <Button size="sm" variant="primary" icon={<Save className="size-3.5" />} disabled={!dirty} onClick={apply}>
            Apply changes
          </Button>
        </div>
      </div>

      {notes.length > 0 && !dirty && (
        <Callout tone="good" title="Changes applied">
          <ul className="list-disc pl-4">
            {notes.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        </Callout>
      )}

      <Callout tone="info">
        <span className="inline-flex items-center gap-1.5">
          <RefreshCw className="size-3.5" aria-hidden />
          Changing options or the situation doesn't rewrite existing scenarios. Use <strong className="text-fg">Regenerate all</strong> afterwards{aiAvailable ? ` to have ${aiLabel} rebuild them` : ""}. New criteria start unrated.
        </span>
      </Callout>

      <Panel title="Decision"><DecisionSection input={draft} onChange={setDraft} errors={errors} /></Panel>
      <Panel title="Options"><OptionsSection input={draft} onChange={setDraft} errors={errors} /></Panel>
      <Panel title="Goals & priorities"><PrioritiesSection input={draft} onChange={setDraft} errors={errors} /></Panel>
      <Panel title="Constraints"><ConstraintsSection input={draft} onChange={setDraft} /></Panel>
    </div>
  );
}
