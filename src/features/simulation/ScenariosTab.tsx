import { scenariosForDisplay } from "../../engine/scoring";
import { useLayoutEffect, useRef, useState, type ReactNode, type TextareaHTMLAttributes } from "react";
import { BadgeCheck, Check, LineChart, Pencil, Plus, RefreshCw, Trash2, Undo2 } from "lucide-react";
import { Link } from "react-router-dom";
import type { Assumption, Level, ListItem, Milestone, Risk, Scenario } from "../../types/domain";
import type { WorkspaceProps } from "./types";
import { Button, IconButton } from "../../components/ui/Button";
import { Input, NumberInput, Select, Textarea } from "../../components/ui/Form";
import { Badge, LevelBadge, Panel, ProvenanceBadge, ProvenanceLegend } from "../../components/ui/Display";
import { Dialog } from "../../components/ui/Overlay";
import { ScenarioChip, scenarioColor } from "../../components/charts/common";
import { formatMoneyRange, formatMonthRange } from "../../lib/format";
import { uid } from "../../lib/id";
import { cn } from "../../lib/cn";
import { CompareView } from "./CompareView";

export function ScenariosTab(props: WorkspaceProps) {
  const { sim, view, setView } = props;
  const [selected, setSelected] = useState(sim.scenarios[0]?.id ?? "");
  const scenario = sim.scenarios.find((s) => s.id === selected) ?? sim.scenarios[0];
  if (!scenario) return null;
  const comparing = view === "compare";

  return (
    <div className="grid grid-cols-1 gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div role="tablist" aria-label="Scenario" className="flex flex-wrap gap-2">
          {sim.scenarios.map((s) => {
            const active = !comparing && s.id === scenario.id;
            return (
              <button
                key={s.id}
                role="tab"
                type="button"
                aria-selected={active}
                onClick={() => {
                  setSelected(s.id);
                  setView(null);
                }}
                className={cn(
                  "flex max-w-xs items-center gap-2 rounded-md border px-3 py-2 text-left text-[13px] transition-colors",
                  active ? "border-line-strong bg-surface-2 text-fg" : "border-line text-muted hover:text-fg",
                )}
                style={active ? { boxShadow: `inset 0 -2px 0 ${scenarioColor(s.slot)}` } : undefined}
              >
                <ScenarioChip slot={s.slot} name={s.name} />
              </button>
            );
          })}
          <button
            role="tab"
            type="button"
            aria-selected={comparing}
            onClick={() => setView("compare")}
            className={cn(
              "rounded-md border px-3 py-2 text-[13px] transition-colors",
              comparing ? "border-line-strong bg-surface-2 text-fg" : "border-line text-muted hover:text-fg",
            )}
          >
            Compare all
          </button>
        </div>
        <ProvenanceLegend sources={["user", "ai", "template", "verified"]} />
      </div>
      {comparing ? <CompareView sim={sim} report={props.report} /> : <ScenarioDetail key={scenario.id} scenario={scenario} {...props} />}
    </div>
  );
}

function ScenarioDetail({ scenario, mutate, regenerateOne, busy, aiAvailable, aiLabel, sim, report }: WorkspaceProps & { scenario: Scenario }) {
  const displayed = scenariosForDisplay([scenario], report)[0];
  const [editing, setEditing] = useState(false);
  const [confirmRegen, setConfirmRegen] = useState(false);
  const color = scenarioColor(scenario.slot);
  const userAssumptions = scenario.assumptions.filter((a) => a.source === "user" || a.source === "verified").length;

  const patch = (fn: (s: Scenario) => Scenario) =>
    mutate((sim) => ({ ...sim, scenarios: sim.scenarios.map((s) => (s.id === scenario.id ? { ...fn(s), userEdited: true } : s)) }));

  return (
    <div className="grid grid-cols-1 gap-5">
      <section className="rounded-lg border border-line bg-surface p-5" style={{ boxShadow: `inset 3px 0 0 ${color}` }}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            {editing ? (
              <Input aria-label="Scenario name" value={scenario.name} maxLength={120} onChange={(e) => patch((s) => ({ ...s, name: e.target.value }))} className="text-[15px] font-semibold" />
            ) : (
              <h2 className="text-[17px] font-semibold">{scenario.name}</h2>
            )}
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              <ProvenanceBadge source={scenario.origin} />
              {scenario.userEdited && <Badge>Edited by you</Badge>}
              {scenario.optionId ? <Badge>Your option</Badge> : <Badge>Generated alternative</Badge>}
            </div>
          </div>
          <div className="flex gap-2">
            <Button variant={editing ? "primary" : "secondary"} size="sm" icon={editing ? <Check className="size-3.5" /> : <Pencil className="size-3.5" />} onClick={() => setEditing((e) => !e)}>
              {editing ? "Done" : "Edit"}
            </Button>
            <Button size="sm" icon={<RefreshCw className={cn("size-3.5", busy === scenario.id && "animate-spin")} />} disabled={busy !== null} onClick={() => setConfirmRegen(true)}>
              {busy === scenario.id ? "Regenerating…" : "Regenerate"}
            </Button>
          </div>
        </div>

        <div className="mt-4 grid gap-3">
          {editing ? (
            <>
              <Textarea aria-label="Summary" rows={2} value={scenario.summary} onChange={(e) => patch((s) => ({ ...s, summary: e.target.value }))} />
              <Textarea aria-label="Description" rows={4} value={scenario.description} onChange={(e) => patch((s) => ({ ...s, description: e.target.value }))} />
            </>
          ) : (
            <>
              <p className="text-[14px] leading-relaxed text-fg">{scenario.summary}</p>
              {scenario.description && scenario.description !== scenario.summary && <p className="text-[13px] leading-relaxed text-muted">{scenario.description}</p>}
            </>
          )}
        </div>
      </section>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <ItemListPanel title="Potential benefits" items={scenario.benefits} editing={editing} onChange={(benefits) => patch((s) => ({ ...s, benefits }))} />
        <ItemListPanel title="Potential disadvantages" items={scenario.drawbacks} editing={editing} onChange={(drawbacks) => patch((s) => ({ ...s, drawbacks }))} />
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <Panel title="Estimated cost" actions={<ProvenanceBadge source={scenario.cost.source} />}>
          {editing ? (
            <div className="grid grid-cols-1 gap-3">
              <div className="grid grid-cols-2 gap-3">
                <NumberInput aria-label="Cost low" placeholder="Low" min={0} value={scenario.cost.low} onChange={(v) => patch((s) => ({ ...s, cost: { ...s.cost, low: v, source: "user" } }))} />
                <NumberInput aria-label="Cost high" placeholder="High" min={0} value={scenario.cost.high} onChange={(v) => patch((s) => ({ ...s, cost: { ...s.cost, high: v, source: "user" } }))} />
              </div>
              <Input aria-label="Cost basis" placeholder="How was this estimated?" value={scenario.cost.basis} onChange={(e) => patch((s) => ({ ...s, cost: { ...s.cost, basis: e.target.value, source: "user" } }))} />
            </div>
          ) : (
            <>
              <p className="num text-lg font-semibold">{formatMoneyRange(scenario.cost.low, scenario.cost.high, scenario.cost.currency)}</p>
              <p className="mt-1 text-xs leading-relaxed text-muted">{scenario.cost.basis}</p>
            </>
          )}
        </Panel>
        <Panel title="Time requirements" actions={<ProvenanceBadge source={scenario.time.source} />}>
          {editing ? (
            <div className="grid grid-cols-1 gap-3">
              <div className="grid grid-cols-3 gap-3">
                <NumberInput aria-label="Duration low (months)" placeholder="Low (mo)" min={0} value={scenario.time.low} onChange={(v) => patch((s) => ({ ...s, time: { ...s.time, low: v, source: "user" } }))} />
                <NumberInput aria-label="Duration high (months)" placeholder="High (mo)" min={0} value={scenario.time.high} onChange={(v) => patch((s) => ({ ...s, time: { ...s.time, high: v, source: "user" } }))} />
                <NumberInput aria-label="Hours per week" placeholder="h/week" min={0} value={scenario.time.hoursPerWeek} onChange={(v) => patch((s) => ({ ...s, time: { ...s.time, hoursPerWeek: v, source: "user" } }))} />
              </div>
              <Input aria-label="Time basis" placeholder="How was this estimated?" value={scenario.time.basis} onChange={(e) => patch((s) => ({ ...s, time: { ...s.time, basis: e.target.value, source: "user" } }))} />
            </div>
          ) : (
            <>
              <p className="num text-lg font-semibold">
                {formatMonthRange(scenario.time.low, scenario.time.high)}
                {scenario.time.hoursPerWeek != null && <span className="ml-2 text-[13px] font-normal text-muted">· {scenario.time.hoursPerWeek} h/week</span>}
              </p>
              <p className="mt-1 text-xs leading-relaxed text-muted">{scenario.time.basis}</p>
            </>
          )}
        </Panel>
      </div>

      <AssumptionsPanel
        scenario={scenario}
        onChange={(assumptions) => patch((s) => ({ ...s, assumptions }))}
        onRegenerate={() => setConfirmRegen(true)}
        busy={busy !== null}
        userCount={userAssumptions}
      />

      <RisksPanel risks={scenario.risks} editing={editing} onChange={(risks) => patch((s) => ({ ...s, risks }))} />

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <MilestonesPanel milestones={scenario.milestones} editing={editing} onChange={(milestones) => patch((s) => ({ ...s, milestones }))} />
        <Panel title="Overall assessment" actions={<ProvenanceBadge source={scenario.userEdited ? "user" : scenario.origin} />}>
          {editing ? (
            <Textarea aria-label="Assessment" rows={5} value={scenario.assessment} onChange={(e) => patch((s) => ({ ...s, assessment: e.target.value }))} />
          ) : (
            <p className="text-[13px] leading-relaxed text-muted">{scenario.assessment || "No assessment yet."}</p>
          )}
          {scenario.missingInformation.length > 0 && (
            <div className="mt-4 border-t border-line pt-3">
              <p className="eyebrow mb-1.5">Missing information</p>
              <ul className="grid list-disc gap-1 pl-4 text-xs text-muted">
                {scenario.missingInformation.map((m, i) => (
                  <li key={i}>{m}</li>
                ))}
              </ul>
            </div>
          )}
        </Panel>
      </div>

      <p className="-mt-1 flex items-start gap-1.5 text-xs text-subtle">
        <LineChart className="mt-px size-3.5 shrink-0" aria-hidden />
        <span>
          Have past data? A model trained in Analytics can set this scenario's cost or duration, or a rating.{" "}
          <Link to="/app/analytics?section=models" className="text-accent hover:underline">Open models</Link>
        </span>
      </p>

      <Panel title="Ratings" description="How this scenario performs on each criterion (0–10, higher is better). Edit all scenarios side by side in the Scoring tab.">
        <ul className="grid grid-cols-1 gap-3">
          {sim.input.criteria.map((c) => {
            const r = displayed?.ratings.find((x) => x.criterionId === c.id);
            return (
              <li key={c.id} className="grid grid-cols-1 gap-2 border-b border-line/60 pb-3 last:border-0 last:pb-0 sm:grid-cols-[160px_70px_minmax(0,1fr)] sm:items-start">
                <span className="text-[13px] font-medium">{c.name}</span>
                <span className="num text-[13px]">{r?.value != null ? `${r.value}/10` : <span className="text-warn">missing</span>}</span>
                <span className="flex flex-wrap items-start gap-2 text-xs text-muted">
                  {r?.value != null && <LevelBadge level={r.confidence} kind="confidence" />}
                  {r && <ProvenanceBadge source={r.source} />}
                  <span className="basis-full sm:basis-auto sm:flex-1">{r?.rationale}</span>
                </span>
              </li>
            );
          })}
        </ul>
      </Panel>

      <Dialog
        open={confirmRegen}
        onClose={() => setConfirmRegen(false)}
        title={`Regenerate "${scenario.name}"?`}
        description={
          aiAvailable
            ? `${aiLabel} will rebuild this scenario. Your assumptions are kept verbatim and the rest is made consistent with them. The other scenarios are unchanged.`
            : "AI is unavailable, so the template generator will rebuild this scenario. Your assumptions are kept."
        }
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirmRegen(false)}>Cancel</Button>
            {aiAvailable && (
              <Button
                onClick={() => {
                  setConfirmRegen(false);
                  setEditing(false);
                  void regenerateOne(scenario.id, false);
                }}
              >
                Use template (offline)
              </Button>
            )}
            <Button
              variant="primary"
              icon={<RefreshCw className="size-3.5" />}
              onClick={() => {
                setConfirmRegen(false);
                setEditing(false);
                void regenerateOne(scenario.id);
              }}
            >
              {aiAvailable ? `Regenerate with ${aiLabel}` : "Rebuild with template"}
            </Button>
          </>
        }
      >
        <p className="text-[13px] text-muted">
          {userAssumptions > 0 ? `${userAssumptions} assumption${userAssumptions === 1 ? "" : "s"} you wrote or verified will be preserved.` : "You haven't written or verified any assumptions for this scenario yet. Add some first to steer the result."}
        </p>
      </Dialog>
    </div>
  );
}

function ItemListPanel({ title, items, editing, onChange }: { title: string; items: ListItem[]; editing: boolean; onChange: (items: ListItem[]) => void }) {
  return (
    <Panel title={title}>
      {items.length === 0 && !editing && <p className="text-xs text-subtle">None listed.</p>}
      <ul className="grid grid-cols-1 gap-2">
        {items.map((it) => (
          <li key={it.id} className="flex items-start gap-2">
            {editing ? (
              <>
                <Input aria-label={`${title} item`} value={it.text} onChange={(e) => onChange(items.map((x) => (x.id === it.id ? { ...x, text: e.target.value, source: "user" } : x)))} />
                <IconButton label="Remove" tone="danger" onClick={() => onChange(items.filter((x) => x.id !== it.id))}>
                  <Trash2 className="size-4" />
                </IconButton>
              </>
            ) : (
              <>
                <span className="mt-2 size-1 shrink-0 rounded-full bg-muted" aria-hidden />
                <span className="flex-1 text-[13px] leading-relaxed text-fg">{it.text}</span>
                <ProvenanceBadge source={it.source} compact />
              </>
            )}
          </li>
        ))}
      </ul>
      {editing && (
        <Button size="sm" variant="ghost" className="mt-2" icon={<Plus className="size-3.5" />} onClick={() => onChange([...items, { id: uid(), text: "", source: "user" }])}>
          Add
        </Button>
      )}
    </Panel>
  );
}

function AssumptionsPanel({
  scenario,
  onChange,
  onRegenerate,
  busy,
  userCount,
}: {
  scenario: Scenario;
  onChange: (a: Assumption[]) => void;
  onRegenerate: () => void;
  busy: boolean;
  userCount: number;
}) {
  const [draft, setDraft] = useState("");
  const [verifying, setVerifying] = useState<Assumption | null>(null);
  const [note, setNote] = useState("");
  const items = scenario.assumptions;
  const set = (id: string, patch: Partial<Assumption>) => onChange(items.map((a) => (a.id === id ? { ...a, ...patch } : a)));

  return (
    <Panel
      title="Assumptions"
      description="The conditions that must hold for this scenario to play out as described. Edit them, then regenerate to see how the scenario changes."
      actions={
        <Button size="sm" variant="primary" icon={<RefreshCw className="size-3.5" />} onClick={onRegenerate} disabled={busy}>
          Regenerate with my assumptions{userCount > 0 ? ` (${userCount})` : ""}
        </Button>
      }
    >
      <ul className="grid grid-cols-1 gap-2">
        {items.map((a) => (
          <li key={a.id} className="grid grid-cols-1 gap-2 rounded-md border border-line bg-surface-2/40 p-2.5 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
            <GrowingLine
              aria-label="Assumption"
              value={a.text}
              onChange={(e) => set(a.id, { text: e.target.value.replace(/\s*\n\s*/g, " "), source: a.source === "verified" ? "verified" : "user" })}
              className="block w-full resize-none overflow-hidden rounded bg-transparent px-1.5 py-1 text-[13px] leading-snug text-fg hover:bg-surface-2 focus:bg-surface-2 focus:outline-none focus:ring-1 focus:ring-accent/40"
            />
            <div className="flex flex-wrap items-center gap-1.5">
              <ProvenanceBadge source={a.source} />
              {a.source === "verified" && a.verificationNote && (
                <span className="max-w-48 truncate text-[11px] text-subtle" title={a.verificationNote}>{a.verificationNote}</span>
              )}
              <Select aria-label="Confidence" value={a.confidence} onChange={(e) => set(a.id, { confidence: e.target.value as Level })} className="h-8 w-[152px] text-xs sm:h-6 sm:w-[124px]">
                <option value="low">Low conf.</option>
                <option value="medium">Medium conf.</option>
                <option value="high">High conf.</option>
              </Select>
              {a.source === "verified" ? (
                <IconButton size="sm" label="Remove verification" onClick={() => set(a.id, { source: "user", verificationNote: undefined })}>
                  <Undo2 className="size-3.5" />
                </IconButton>
              ) : (
                <IconButton
                  size="sm"
                  label="Mark as verified"
                  onClick={() => {
                    setVerifying(a);
                    setNote("");
                  }}
                >
                  <BadgeCheck className="size-3.5" />
                </IconButton>
              )}
              <IconButton size="sm" label="Delete assumption" tone="danger" onClick={() => onChange(items.filter((x) => x.id !== a.id))}>
                <Trash2 className="size-3.5" />
              </IconButton>
            </div>
          </li>
        ))}
      </ul>
      <form
        className="mt-3 flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (!draft.trim()) return;
          onChange([...items, { id: uid(), text: draft.trim(), confidence: "medium", source: "user" }]);
          setDraft("");
        }}
      >
        <Input aria-label="New assumption" value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Add an assumption, e.g. “My partner can work remotely from the new city”" />
        <Button type="submit" icon={<Plus className="size-3.5" />} disabled={!draft.trim()}>Add</Button>
      </form>

      <Dialog
        open={Boolean(verifying)}
        onClose={() => setVerifying(null)}
        title="Mark assumption as verified"
        description="Only verify what you have confirmed against a real source. The source note is shown alongside the assumption."
        footer={
          <>
            <Button variant="ghost" onClick={() => setVerifying(null)}>Cancel</Button>
            <Button
              variant="primary"
              disabled={note.trim().length < 3}
              onClick={() => {
                if (verifying) set(verifying.id, { source: "verified", verificationNote: note.trim(), confidence: "high" });
                setVerifying(null);
              }}
            >
              Mark verified
            </Button>
          </>
        }
      >
        <p className="mb-3 text-[13px] text-fg">“{verifying?.text}”</p>
        <Input aria-label="Source" autoFocus value={note} onChange={(e) => setNote(e.target.value)} placeholder="Source, e.g. offer letter dated 3 March, or a URL" />
      </Dialog>
    </Panel>
  );
}

function RisksPanel({ risks, editing, onChange }: { risks: Risk[]; editing: boolean; onChange: (r: Risk[]) => void }) {
  const set = (id: string, patch: Partial<Risk>) => onChange(risks.map((r) => (r.id === id ? { ...r, ...patch, source: "user" } : r)));
  return (
    <Panel title="Potential risks">
      {risks.length === 0 && !editing && <p className="text-xs text-subtle">No risks listed.</p>}
      <ul className="grid grid-cols-1 gap-3">
        {risks.map((r) => (
          <li key={r.id} className="rounded-md border border-line bg-surface-2/40 p-3">
            {editing ? (
              <div className="grid grid-cols-1 gap-2">
                <div className="flex gap-2">
                  <Input aria-label="Risk" value={r.text} onChange={(e) => set(r.id, { text: e.target.value })} />
                  <IconButton label="Remove risk" tone="danger" onClick={() => onChange(risks.filter((x) => x.id !== r.id))}>
                    <Trash2 className="size-4" />
                  </IconButton>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <Select aria-label="Likelihood" value={r.likelihood} onChange={(e) => set(r.id, { likelihood: e.target.value as Level })}>
                    <option value="low">Likelihood: low</option>
                    <option value="medium">Likelihood: medium</option>
                    <option value="high">Likelihood: high</option>
                  </Select>
                  <Select aria-label="Impact" value={r.impact} onChange={(e) => set(r.id, { impact: e.target.value as Level })}>
                    <option value="low">Impact: low</option>
                    <option value="medium">Impact: medium</option>
                    <option value="high">Impact: high</option>
                  </Select>
                </div>
                <Input aria-label="Mitigation" placeholder="Mitigation" value={r.mitigation} onChange={(e) => set(r.id, { mitigation: e.target.value })} />
              </div>
            ) : (
              <>
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <p className="text-[13px] text-fg">{r.text}</p>
                  <div className="flex gap-1.5">
                    <LevelBadge level={r.likelihood} kind="likelihood" />
                    <LevelBadge level={r.impact} kind="impact" />
                    <ProvenanceBadge source={r.source} compact />
                  </div>
                </div>
                {r.mitigation && <p className="mt-1.5 text-xs text-muted"><span className="text-subtle">Mitigation: </span>{r.mitigation}</p>}
              </>
            )}
          </li>
        ))}
      </ul>
      {editing && (
        <Button size="sm" variant="ghost" className="mt-2" icon={<Plus className="size-3.5" />} onClick={() => onChange([...risks, { id: uid(), text: "", likelihood: "medium", impact: "medium", mitigation: "", source: "user" }])}>
          Add risk
        </Button>
      )}
    </Panel>
  );
}

function MilestonesPanel({ milestones, editing, onChange }: { milestones: Milestone[]; editing: boolean; onChange: (m: Milestone[]) => void }) {
  const set = (id: string, patch: Partial<Milestone>) => onChange(milestones.map((m) => (m.id === id ? { ...m, ...patch } : m)));
  return (
    <Panel title="Timeline phases" description="Months from the start of the decision.">
      <ul className="grid grid-cols-1 gap-2">
        {milestones.map((m) => (
          <li key={m.id}>
            {editing ? (
              <div className="grid grid-cols-[1fr_70px_70px_32px] gap-2">
                <Input aria-label="Phase" value={m.label} onChange={(e) => set(m.id, { label: e.target.value })} />
                <NumberInput aria-label="Start month" min={0} value={m.startMonth} onChange={(v) => set(m.id, { startMonth: Math.max(0, v ?? 0), endMonth: Math.max(m.endMonth, v ?? 0) })} />
                <NumberInput aria-label="End month" min={0} value={m.endMonth} onChange={(v) => set(m.id, { endMonth: Math.max(m.startMonth, v ?? m.startMonth) })} />
                <IconButton label="Remove phase" tone="danger" onClick={() => onChange(milestones.filter((x) => x.id !== m.id))}>
                  <Trash2 className="size-4" />
                </IconButton>
              </div>
            ) : (
              <Row label={m.label} value={`mo ${m.startMonth} → ${m.endMonth}`} />
            )}
          </li>
        ))}
      </ul>
      {milestones.length === 0 && !editing && <p className="text-xs text-subtle">No phases.</p>}
      {editing && (
        <Button
          size="sm"
          variant="ghost"
          className="mt-2"
          icon={<Plus className="size-3.5" />}
          onClick={() => {
            const last = milestones[milestones.length - 1];
            onChange([...milestones, { id: uid(), label: "", startMonth: last?.endMonth ?? 0, endMonth: (last?.endMonth ?? 0) + 3 }]);
          }}
        >
          Add phase
        </Button>
      )}
    </Panel>
  );
}

function Row({ label, value }: { label: ReactNode; value: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 text-[13px]">
      <span className="text-fg">{label}</span>
      <span className="num text-xs text-muted">{value}</span>
    </div>
  );
}

/**
 * A one-line text field that wraps instead of scrolling sideways, so a long
 * assumption stays readable on a phone. Enter does not add a line break.
 */
function GrowingLine(props: TextareaHTMLAttributes<HTMLTextAreaElement> & { value: string }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = () => {
      el.style.height = "auto";
      el.style.height = `${el.scrollHeight}px`;
    };
    fit();
    let width = el.clientWidth;
    const ro = new ResizeObserver(() => {
      if (el.clientWidth === width) return;
      width = el.clientWidth;
      fit();
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [props.value]);
  return (
    <textarea
      {...props}
      ref={ref}
      rows={1}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.preventDefault();
        props.onKeyDown?.(e);
      }}
    />
  );
}
