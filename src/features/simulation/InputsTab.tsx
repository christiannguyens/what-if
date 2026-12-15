import { isDerived } from "../../engine/derived";
import { useState } from "react";
import { RefreshCw, Save, Undo2 } from "lucide-react";
import type { DecisionInput } from "../../types/domain";
import type { WorkspaceProps } from "./types";
import { Button } from "../../components/ui/Button";
import { Callout, Panel } from "../../components/ui/Display";
import { ConstraintsSection, DecisionSection, OptionsSection, PrioritiesSection, validateInput, type InputErrors } from "../shared/InputEditors";

/**
 * Edit the decision itself. Changes are staged and applied together, because
 * option and criterion changes ripple into scenarios and scoring.
 */
export function InputsTab({ sim, mutate, aiAvailable, aiLabel }: WorkspaceProps) {
  const [draft, setDraft] = useState<DecisionInput>(() => structuredClone(sim.input));
  const [errors, setErrors] = useState<InputErrors>({});
  const dirty = JSON.stringify(draft) !== JSON.stringify(sim.input);

  const apply = () => {
    const e = validateInput(draft);
    if (Object.keys(e).length) {
      setErrors(e);
      return;
    }
    setErrors({});
    mutate((s) => {
      const ratedIds = new Set(draft.criteria.filter((c) => !isDerived(c)).map((c) => c.id));
      return {
        ...s,
        title: draft.title.trim() || s.title,
        input: draft,
        // Keep ratings in sync with the criterion list: drop removed, add missing as null.
        scenarios: s.scenarios.map((sc) => ({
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
