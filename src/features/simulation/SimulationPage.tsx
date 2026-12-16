import { useMemo, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { AlertTriangle, Check, ChevronRight, CloudOff, Copy, Download, FileSpreadsheet, History, Loader2, MoreHorizontal, Printer, RefreshCw, Trash2 } from "lucide-react";
import { downloadText, exportJson, scoresCsv, slugify } from "../../services/exportImport";
import type { Simulation } from "../../types/domain";
import { useSimulations } from "../../state/SimulationsProvider";
import { useToast } from "../../components/ui/Toast";
import { aiLabelOf, useAiStatus } from "../../state/useAiStatus";
import { scoreSimulation } from "../../engine/scoring";
import { generateAllScenarios, regenerateScenario } from "../../services/ai/scenarioService";
import { Button } from "../../components/ui/Button";
import { Badge, Callout, EmptyState, InlineCode, Skeleton } from "../../components/ui/Display";
import { ConfirmDialog, Dialog, Menu } from "../../components/ui/Overlay";
import { restoreSnapshot, takeSnapshot } from "../../engine/history";
import { uid } from "../../lib/id";
import { cn } from "../../lib/cn";
import { relativeTime } from "../../lib/format";
import { OverviewTab } from "./OverviewTab";
import { ScenariosTab } from "./ScenariosTab";
import { ScoringTab } from "./ScoringTab";
import { UncertaintyTab } from "./UncertaintyTab";
import { InputsTab } from "./InputsTab";
import { LEGACY_TABS, type LegacyTab, type WorkspaceProps, type WorkspaceTab } from "./types";

const TABS: Array<{ key: WorkspaceTab; label: string }> = [
  { key: "overview", label: "Overview" },
  { key: "scenarios", label: "Scenarios" },
  { key: "scoring", label: "Scoring" },
  { key: "uncertainty", label: "Uncertainty" },
  { key: "inputs", label: "Inputs" },
];
type TabKey = WorkspaceTab;

export default function SimulationPage() {
  const { id } = useParams<{ id: string }>();
  const { get, status, update, duplicate, remove, saveStatusOf } = useSimulations();
  const navigate = useNavigate();
  const toast = useToast();
  const { status: ai } = useAiStatus();
  const [params, setParams] = useSearchParams();
  const rawTab = params.get("tab");
  const legacy = rawTab && rawTab in LEGACY_TABS ? LEGACY_TABS[rawTab as LegacyTab] : null;
  const tab: TabKey = legacy?.tab ?? TABS.find((t) => t.key === rawTab)?.key ?? "overview";
  const view = params.get("view") ?? legacy?.view ?? null;
  const sim = id ? get(id) : undefined;

  const [busy, setBusy] = useState<"all" | string | null>(null);
  const [confirmRegen, setConfirmRegen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [editingTitle, setEditingTitle] = useState(false);
  const [showHistory, setShowHistory] = useState(false);

  const report = useMemo(() => (sim ? scoreSimulation(sim) : null), [sim]);
  const aiAvailable = ai.state === "ready" && ai.available;
  const aiLabel = aiLabelOf(ai);

  if (status === "loading") {
    return (
      <div className="grid grid-cols-1 gap-4">
        <Skeleton className="h-6 w-1/3" />
        <Skeleton className="h-4 w-1/2" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }
  if (!sim || !report) {
    return (
      <EmptyState
        title="Simulation not found"
        description="It may have been deleted, or it was saved in a different browser or account."
        action={<Button variant="primary" onClick={() => navigate("/app")}>Back to simulations</Button>}
      />
    );
  }

  const mutate = (fn: (s: Simulation) => Simulation) => update(sim.id, fn);
  const setTab = (t: TabKey, v: string | null = null) => {
    const next: Record<string, string> = {};
    if (t !== "overview") next.tab = t;
    if (v) next.view = v;
    setParams(next, { replace: true });
  };
  const goTo = (t: WorkspaceTab | LegacyTab) => {
    const target = t in LEGACY_TABS ? LEGACY_TABS[t as LegacyTab] : { tab: t as WorkspaceTab, view: null };
    setTab(target.tab, target.view);
  };
  const setView = (v: string | null) => setTab(tab, v);

  const regenerateAll = async (useAi: boolean) => {
    setConfirmRegen(false);
    setBusy("all");
    try {
      const outcome = await generateAllScenarios(sim.input, { useAi }, sim.scenarios);
      const snapId = uid();
      mutate((s) => ({
        ...takeSnapshot(s, "Before Regenerate all", snapId),
        scenarios: outcome.scenarios,
        generation: outcome.meta,
        isSample: false,
        analysis: s.analysis ? { ...s.analysis, overrides: {}, baselineScenarioId: null } : undefined,
      }));
      toast.push({
        title: outcome.meta.engine === "ai" ? "Scenarios regenerated" : "Scenarios rebuilt with the template engine",
        description: outcome.meta.warnings[0] ?? (outcome.meta.engine === "ai" ? `Using ${outcome.meta.model}` : undefined),
        tone: outcome.meta.warnings.length ? "warn" : "success",
        action: { label: "Undo", onClick: () => mutate((s) => restoreSnapshot(s, snapId)) },
      });
    } catch (e) {
      toast.push({ title: "Regeneration failed", description: e instanceof Error ? e.message : undefined, tone: "error" });
    } finally {
      setBusy(null);
    }
  };

  const regenerateOne = async (scenarioId: string, useAi: boolean = aiAvailable) => {
    setBusy(scenarioId);
    try {
      const { scenario, engine, warnings } = await regenerateScenario(sim, scenarioId, { useAi });
      const snapId = uid();
      const before = sim.scenarios.find((x) => x.id === scenarioId)?.name ?? "scenario";
      mutate((s) => ({
        ...takeSnapshot(s, `Before regenerating "${before}"`, snapId),
        scenarios: s.scenarios.map((x) => (x.id === scenarioId ? scenario : x)),
        generation: s.generation ? { ...s.generation, warnings: [...s.generation.warnings, ...warnings].slice(-5) } : s.generation,
      }));
      toast.push({
        title: `Regenerated "${scenario.name}"`,
        description: warnings[0] ?? (engine === "ai" ? "AI estimate with your assumptions kept" : "Template engine"),
        tone: warnings.length ? "warn" : "success",
        action: { label: "Undo", onClick: () => mutate((s) => restoreSnapshot(s, snapId)) },
      });
    } catch (e) {
      toast.push({ title: "Regeneration failed", description: e instanceof Error ? e.message : undefined, tone: "error" });
    } finally {
      setBusy(null);
    }
  };

  const onDuplicate = async () => {
    const copy = await duplicate(sim.id);
    if (copy) {
      toast.push({ title: "Duplicated", description: copy.title, tone: "success" });
      navigate(`/app/sim/${copy.id}`);
    }
  };

  const onDelete = async () => {
    await remove(sim.id);
    toast.push({ title: "Simulation deleted", description: sim.title, tone: "success" });
    navigate("/app");
  };

  const props: WorkspaceProps = { sim, report, mutate, regenerateOne, busy, aiAvailable, aiLabel, goTo, view, setView };
  const engine = sim.generation?.engine;
  const warnings = sim.generation?.warnings ?? [];

  return (
    <div className="animate-fade-in">
      <nav className="flex items-center gap-1 text-xs text-subtle" aria-label="Breadcrumb">
        <Link to="/app" className="-my-2 inline-block py-2 hover:text-fg">Simulations</Link>
        <ChevronRight className="size-3" aria-hidden />
        <span className="truncate text-muted">{sim.title}</span>
      </nav>

      <header className="mt-3 flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 flex-1">
          {editingTitle ? (
            <input
              autoFocus
              aria-label="Simulation title"
              defaultValue={sim.title}
              maxLength={140}
              onBlur={(e) => {
                const v = e.target.value.trim();
                if (v && v !== sim.title) mutate((s) => ({ ...s, title: v, input: { ...s.input, title: v } }));
                setEditingTitle(false);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") (e.target as HTMLInputElement).blur();
                if (e.key === "Escape") setEditingTitle(false);
              }}
              className="w-full rounded-md border border-accent bg-surface-2 px-2 py-1 text-xl font-semibold focus:outline-none"
            />
          ) : (
            <h1>
              <button type="button" onClick={() => setEditingTitle(true)} className="rounded-md text-left text-xl font-semibold hover:text-accent-strong" title="Rename">
                {sim.title}
              </button>
            </h1>
          )}
          <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-subtle">
            <Badge>{sim.input.category}</Badge>
            {sim.isSample || engine === "sample" ? (
              <Badge tone="warn" title="Illustrative sample content">Sample data</Badge>
            ) : engine === "ai" ? (
              <Badge tone="ai" title={`Generated by ${sim.generation?.model}`}>AI estimate · {sim.generation?.model}</Badge>
            ) : (
              <Badge title="Built by the offline template generator">Template</Badge>
            )}
            <span>Updated {relativeTime(sim.updatedAt)}</span>
            {sim && <SaveIndicator {...saveStatusOf(sim.id)} />}
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Button
            icon={<RefreshCw className={cn("size-3.5", busy === "all" && "animate-spin")} />}
            onClick={() => setConfirmRegen(true)}
            disabled={busy !== null}
          >
            {busy === "all" ? "Regenerating…" : "Regenerate all"}
          </Button>
          <Menu
            label="More actions"
            trigger={<MoreHorizontal className="size-4" />}
            items={[
              { label: "Duplicate", icon: <Copy />, onSelect: () => void onDuplicate() },
              { label: "Export as JSON", icon: <Download />, onSelect: () => downloadText(`whatif-${slugify(sim.title)}.json`, exportJson([sim]), "application/json") },
              { label: "Export scores (CSV)", icon: <FileSpreadsheet />, onSelect: () => downloadText(`whatif-${slugify(sim.title)}-scores.csv`, scoresCsv(sim, report), "text/csv") },
              { label: "Print or save as PDF", icon: <Printer />, onSelect: () => window.print() },
              ...(sim.history?.length
                ? [{ label: `Earlier versions (${sim.history.length})`, icon: <History />, onSelect: () => setShowHistory(true) }]
                : []),
              { label: "Delete", icon: <Trash2 />, onSelect: () => setConfirmDelete(true), tone: "danger" },
            ]}
          />
        </div>
      </header>

      <div className="mt-4 flex items-center gap-2 rounded-md border border-line bg-surface px-3 py-2 text-xs text-muted">
        <AlertTriangle className="size-3.5 shrink-0 text-warn" aria-hidden />
        <span>
          These scenarios are <span className="text-fg">hypothetical models</span> for thinking through tradeoffs. They are not predictions. Scores reflect the ratings and priorities shown, nothing more.
        </span>
      </div>

      {warnings.length > 0 && (
        <Callout
          tone="warn"
          className="mt-3"
          title={warnings.length === 1 ? "Generation note" : `${warnings.length} generation notes`}
          action={
            <Button size="sm" variant="ghost" onClick={() => mutate((s) => (s.generation ? { ...s, generation: { ...s.generation, warnings: [] } } : s))}>
              Dismiss
            </Button>
          }
        >
          <ul className="list-disc pl-4">
            {warnings.slice(0, 4).map((w, i) => (
              <li key={i}><InlineCode text={w} /></li>
            ))}
          </ul>
        </Callout>
      )}

      <div className="sticky top-12 z-20 -mx-4 mt-5 border-b border-line bg-bg/95 px-4 backdrop-blur sm:-mx-6 sm:px-6 lg:top-0 lg:-mx-8 lg:px-8">
        <div role="tablist" aria-label="Simulation sections" className="-mb-px flex gap-0 overflow-x-auto sm:gap-1">
          {TABS.map((t) => (
            <button
              key={t.key}
              role="tab"
              type="button"
              aria-selected={tab === t.key}
              onClick={() => setTab(t.key)}
              className={cn(
                "relative h-10 shrink-0 px-[7px] text-[13px] font-medium transition-colors sm:px-3",
                tab === t.key ? "text-fg" : "text-muted hover:text-fg",
              )}
            >
              {t.label}
              {tab === t.key && <span className="absolute inset-x-1.5 bottom-0 h-0.5 rounded-full bg-accent sm:inset-x-2" />}
            </button>
          ))}
        </div>
      </div>

      {busy !== null && (
        <p className="mt-4 text-xs text-muted" role="status">
          Editing is paused while scenarios are regenerated, so nothing you type is overwritten.
        </p>
      )}
      <div className="mt-6" role="tabpanel" key={tab} inert={busy !== null} aria-busy={busy !== null}>
        <div className="animate-rise">
          {tab === "overview" && <OverviewTab {...props} />}
          {tab === "scenarios" && <ScenariosTab {...props} />}
          {tab === "scoring" && <ScoringTab {...props} />}
          {tab === "uncertainty" && <UncertaintyTab {...props} />}
          {tab === "inputs" && <InputsTab {...props} />}
        </div>
      </div>

      <ConfirmDialog
        open={confirmRegen}
        onCancel={() => setConfirmRegen(false)}
        onConfirm={() => void regenerateAll(aiAvailable)}
        tone="primary"
        title="Regenerate all three scenarios?"
        confirmLabel={aiAvailable ? `Regenerate with ${aiLabel}` : "Rebuild with template"}
        secondary={aiAvailable ? { label: "Use template (offline)", onClick: () => void regenerateAll(false) } : undefined}
        description={
          <>
            Scenario text, estimates and ratings will be replaced. Assumptions you wrote or verified are kept and passed to the generator. Monte Carlo overrides are reset. The current scenarios are kept, so you can undo this from the notification or the ⋯ menu (Earlier versions).
            {!aiAvailable && " AI is unavailable, so the template generator will be used."}
          </>
        }
      />
      <Dialog open={showHistory} onClose={() => setShowHistory(false)} title="Earlier versions" description="Scenario sets kept before they were replaced. Restoring one keeps the current set here too." size="md">
        <ul className="grid gap-2">
          {(sim.history ?? []).map((h) => (
            <li key={h.id} className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-line px-3 py-2 text-[13px]">
              <div className="min-w-0">
                <p className="font-medium text-fg">{h.reason}</p>
                <p className="text-xs text-muted">
                  {relativeTime(h.takenAt)} · {h.scenarios.map((x) => x.name).join(" · ")}
                </p>
              </div>
              <Button
                size="sm"
                onClick={() => {
                  mutate((s) => restoreSnapshot(s, h.id));
                  setShowHistory(false);
                  toast.push({ title: "Earlier version restored", description: h.reason, tone: "success" });
                }}
              >
                Restore
              </Button>
            </li>
          ))}
        </ul>
      </Dialog>
      <ConfirmDialog
        open={confirmDelete}
        onCancel={() => setConfirmDelete(false)}
        onConfirm={() => void onDelete()}
        title="Delete simulation?"
        description={<>“{sim.title}” will be permanently removed.</>}
        confirmLabel="Delete"
      />
      {busy === "all" && (
        <div className="fixed inset-x-0 bottom-6 z-40 flex justify-center px-4" role="status">
          <div className="flex items-center gap-2 rounded-full border border-line-strong bg-elevated px-4 py-2 text-[13px] shadow-2xl">
            <Loader2 className="size-4 animate-spin text-accent" />
            {aiAvailable ? `${aiLabel} is modeling three scenarios… this can take up to a minute.` : "Rebuilding scenarios…"}
          </div>
        </div>
      )}
    </div>
  );
}

function SaveIndicator({ state, message }: { state: string; message?: string }) {
  if (state === "saving") return <span className="inline-flex items-center gap-1"><Loader2 className="size-3 animate-spin" />Saving</span>;
  if (state === "error") return <span className="inline-flex items-center gap-1 text-bad" title={message}><CloudOff className="size-3" />Not saved</span>;
  if (state === "conflict") return <span className="inline-flex items-center gap-1 text-warn" title={message}><CloudOff className="size-3" />Not saved · changed elsewhere</span>;
  if (state === "saved") return <span className="inline-flex items-center gap-1"><Check className="size-3" />Saved</span>;
  return null;
}
