import { useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ArrowRight, Copy, FolderOpen, MoreHorizontal, Plus, RotateCcw, Search, SlidersHorizontal, Sparkles, Trash2, X } from "lucide-react";
import { useSimulations } from "../../state/SimulationsProvider";
import { useToast } from "../../components/ui/Toast";
import { Badge, Callout, EmptyState, Skeleton } from "../../components/ui/Display";
import { Button } from "../../components/ui/Button";
import { Input, Select } from "../../components/ui/Form";
import { ConfirmDialog, Menu } from "../../components/ui/Overlay";
import { scoreSimulation } from "../../engine/scoring";
import { scenarioLetter } from "../../engine/defaults";
import { relativeTime } from "../../lib/format";
import type { Simulation } from "../../types/domain";
import { cn } from "../../lib/cn";
import { ImportButton } from "../../components/ImportButton";

const ONBOARDING_KEY = "whatif.onboarding.dismissed";
type SortKey = "updated" | "created" | "title";

export function DashboardPage() {
  const { status, error, simulations, reload, duplicate, remove, restoreSamples, storageIssues } = useSimulations();
  const toast = useToast();
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<SortKey>("updated");
  const [pendingDelete, setPendingDelete] = useState<Simulation | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [showOnboarding, setShowOnboarding] = useState(() => localStorage.getItem(ONBOARDING_KEY) !== "1");

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = q
      ? simulations.filter((s) => [s.title, s.input.category, s.input.situation, ...s.scenarios.map((x) => x.name)].join(" ").toLowerCase().includes(q))
      : simulations;
    return [...list].sort((a, b) =>
      sort === "title" ? a.title.localeCompare(b.title) : sort === "created" ? b.createdAt.localeCompare(a.createdAt) : b.updatedAt.localeCompare(a.updatedAt),
    );
  }, [simulations, query, sort]);

  const sample = simulations.find((s) => s.isSample);

  const dismissOnboarding = () => {
    localStorage.setItem(ONBOARDING_KEY, "1");
    setShowOnboarding(false);
  };

  const onDuplicate = async (id: string) => {
    try {
      const copy = await duplicate(id);
      if (copy) toast.push({ title: "Simulation duplicated", description: copy.title, tone: "success" });
    } catch (e) {
      toast.push({ title: "Could not duplicate", description: e instanceof Error ? e.message : undefined, tone: "error" });
    }
  };

  const onConfirmDelete = async () => {
    if (!pendingDelete) return;
    setDeleting(true);
    try {
      await remove(pendingDelete.id);
      toast.push({ title: "Simulation deleted", description: pendingDelete.title, tone: "success" });
      setPendingDelete(null);
    } catch (e) {
      toast.push({ title: "Could not delete", description: e instanceof Error ? e.message : undefined, tone: "error" });
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="animate-fade-in">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold">Simulations</h1>
          <p className="mt-1 text-[13px] text-muted">
            {status === "ready" ? `${simulations.length} decision${simulations.length === 1 ? "" : "s"} modeled` : "Your decisions, modeled as scenarios."}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <ImportButton />
          <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => navigate("/app/new")}>
            New simulation
          </Button>
        </div>
      </div>

      {status === "ready" && storageIssues.invalid + storageIssues.newer > 0 && (
        <Callout
          tone="warn"
          className="mt-4"
          title={`${storageIssues.invalid + storageIssues.newer} saved simulation${storageIssues.invalid + storageIssues.newer === 1 ? "" : "s"} could not be shown`}
          action={<Link to="/app/settings" className="text-[13px] font-medium text-fg underline-offset-2 hover:underline">Details</Link>}
        >
          Nothing was deleted. Settings explains what happened and lets you download the data.
        </Callout>
      )}

      {showOnboarding && status === "ready" && (
        <section className="relative mt-6 overflow-hidden rounded-lg border border-line bg-surface" aria-label="Getting started">
          <button type="button" onClick={dismissOnboarding} aria-label="Dismiss getting started" className="absolute right-3 top-3 inline-flex size-7 items-center justify-center rounded-md text-subtle hover:bg-surface-2 hover:text-fg">
            <X className="size-4" />
          </button>
          <div className="grid grid-cols-1 gap-px bg-line md:grid-cols-[minmax(0,1.2fr)_repeat(3,1fr)]">
            <div className="bg-surface p-5">
              <p className="eyebrow">Getting started</p>
              <h2 className="mt-2 text-[15px] font-semibold">Model a decision in about five minutes</h2>
              <p className="mt-1.5 text-[13px] leading-relaxed text-muted">
                WHAT IF? turns one decision into three scenarios you can stress-test. It shows tradeoffs. It doesn't tell you what to do.
              </p>
              <div className="mt-4 flex flex-wrap gap-2">
                <Button variant="primary" size="sm" onClick={() => navigate("/app/new")} iconRight={<ArrowRight className="size-3.5" />}>
                  Start a simulation
                </Button>
                {sample && (
                  <Button size="sm" onClick={() => navigate(`/app/sim/${sample.id}`)}>
                    Explore a sample
                  </Button>
                )}
              </div>
            </div>
            {[
              { n: "01", title: "Describe", body: "Your decision, situation, options, goals and constraints.", icon: <Plus className="size-4" /> },
              { n: "02", title: "Generate", body: "Three distinct scenarios with costs, timelines, assumptions and risks, each clearly labeled by source.", icon: <Sparkles className="size-4" /> },
              { n: "03", title: "Weigh & stress-test", body: "Adjust priorities, edit assumptions, and run Monte Carlo trials to see what really drives the result.", icon: <SlidersHorizontal className="size-4" /> },
            ].map((step) => (
              <div key={step.n} className="bg-surface p-5">
                <div className="flex items-center gap-2 text-subtle">
                  <span className="num text-xs">{step.n}</span>
                  {step.icon}
                </div>
                <h3 className="mt-3 text-[13px] font-semibold">{step.title}</h3>
                <p className="mt-1 text-[13px] leading-relaxed text-muted">{step.body}</p>
              </div>
            ))}
          </div>
        </section>
      )}

      {status === "ready" && simulations.length > 0 && (
        <div className="mt-6 flex flex-wrap items-center gap-2">
          <div className="relative min-w-56 flex-1 sm:max-w-sm">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-subtle" aria-hidden />
            <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search simulations" aria-label="Search simulations" className="pl-8" />
          </div>
          <Select value={sort} onChange={(e) => setSort(e.target.value as SortKey)} aria-label="Sort simulations" className="w-auto">
            <option value="updated">Recently updated</option>
            <option value="created">Recently created</option>
            <option value="title">Title A–Z</option>
          </Select>
        </div>
      )}

      <div className="mt-4">
        {status === "loading" && (
          <div className="overflow-hidden rounded-lg border border-line" aria-busy="true">
            {[0, 1, 2].map((i) => (
              <div key={i} className="flex items-center gap-4 border-b border-line bg-surface px-4 py-4 last:border-0">
                <Skeleton className="h-4 w-1/3" />
                <Skeleton className="ml-auto h-4 w-32" />
              </div>
            ))}
          </div>
        )}

        {status === "error" && (
          <Callout tone="bad" title="Your simulations could not be loaded" action={<Button size="sm" onClick={() => void reload()} icon={<RotateCcw className="size-3.5" />}>Retry</Button>}>
            {error}
          </Callout>
        )}

        {status === "ready" && simulations.length === 0 && (
          <EmptyState
            icon={<FolderOpen className="size-5" />}
            title="No simulations yet"
            description="Create your first simulation, or restore the two sample decisions to see how everything works."
            action={
              <div className="flex gap-2">
                <Button variant="primary" onClick={() => navigate("/app/new")} icon={<Plus className="size-4" />}>New simulation</Button>
                <Button onClick={() => void restoreSamples()}>Restore samples</Button>
              </div>
            }
          />
        )}

        {status === "ready" && simulations.length > 0 && filtered.length === 0 && (
          <EmptyState icon={<Search className="size-5" />} title="No matches" description={`Nothing matches "${query}".`} action={<Button size="sm" onClick={() => setQuery("")}>Clear search</Button>} />
        )}

        {status === "ready" && filtered.length > 0 && (
          <ul className="overflow-hidden rounded-lg border border-line bg-surface">
            <li className="hidden grid-cols-[minmax(0,1fr)_220px_110px_90px_36px] gap-4 border-b border-line px-4 py-2 text-[11px] font-medium uppercase tracking-wider text-subtle md:grid" aria-hidden>
              <span>Decision</span>
              <span>Weighted scores</span>
              <span>Source</span>
              <span>Updated</span>
              <span />
            </li>
            {filtered.map((s) => (
              <SimulationRow key={s.id} sim={s} onDuplicate={() => void onDuplicate(s.id)} onDelete={() => setPendingDelete(s)} />
            ))}
          </ul>
        )}
      </div>

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        onCancel={() => setPendingDelete(null)}
        onConfirm={() => void onConfirmDelete()}
        busy={deleting}
        title="Delete simulation?"
        description={
          <>
            <span className="font-medium text-fg">{pendingDelete?.title}</span> and all of its scenarios, edits and analysis settings will be permanently removed.
          </>
        }
        confirmLabel="Delete"
      />
    </div>
  );
}

function SimulationRow({ sim, onDuplicate, onDelete }: { sim: Simulation; onDuplicate: () => void; onDelete: () => void }) {
  const navigate = useNavigate();
  const report = useMemo(() => scoreSimulation(sim), [sim]);
  const leader = sim.scenarios.find((x) => x.id === report.leaderId);
  const engine = sim.generation?.engine;

  return (
    <li className="group relative grid grid-cols-[minmax(0,1fr)_36px] items-center gap-x-4 gap-y-2 border-b border-line px-4 py-3.5 transition-colors last:border-0 hover:bg-surface-2/60 md:grid-cols-[minmax(0,1fr)_220px_110px_90px_36px]">
      <div className="min-w-0">
        <Link to={`/app/sim/${sim.id}`} className="block truncate text-[13px] font-medium text-fg after:absolute after:inset-0 focus:outline-none">
          {sim.title || "Untitled decision"}
        </Link>
        <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-subtle">
          <span>{sim.input.category}</span>
          <span aria-hidden>·</span>
          <span className="truncate">
            {leader ? `Leads now: ${leader.name}` : report.verdict.kind === "needs_ratings" ? "Not ranked yet" : "No scenarios yet"}
          </span>
          {report.verdict.kind === "needs_ratings" && <Badge tone="warn">Needs ratings</Badge>}
          {report.tooCloseToCall && leader && <Badge tone="warn">Too close to call</Badge>}
        </div>
      </div>

      <div className="col-span-2 flex items-center gap-2 md:col-span-1" aria-label="Weighted scores">
        {sim.scenarios.map((sc) => {
          const score = report.scores.find((x) => x.scenarioId === sc.id);
          return (
            <div key={sc.id} className="min-w-0 flex-1" title={`${sc.name}: ${score?.total.toFixed(1) ?? "—"}`}>
              <div className="flex items-baseline justify-between text-[11px]">
                <span className="text-subtle">{scenarioLetter(sc.slot)}</span>
                <span className="num text-muted">{score ? Math.round(score.total) : "—"}</span>
              </div>
              <div className="mt-1 h-1 rounded-full bg-line">
                <div className="h-1 rounded-full" style={{ width: `${score?.total ?? 0}%`, background: `var(--color-s${sc.slot + 1})` }} />
              </div>
            </div>
          );
        })}
      </div>

      <div className="hidden md:block">
        {sim.isSample || engine === "sample" ? (
          <Badge tone="warn">Sample</Badge>
        ) : engine === "ai" ? (
          <Badge tone="ai">AI estimate</Badge>
        ) : engine === "template" ? (
          <Badge>Template</Badge>
        ) : (
          <Badge>Draft</Badge>
        )}
      </div>
      <div className={cn("hidden text-xs text-subtle md:block")}>{relativeTime(sim.updatedAt)}</div>
      <div className="relative z-10 col-start-2 row-start-1 justify-self-end md:col-auto md:row-auto">
        <Menu
          label={`Actions for ${sim.title}`}
          trigger={<MoreHorizontal className="size-4" />}
          items={[
            { label: "Open", icon: <FolderOpen />, onSelect: () => navigate(`/app/sim/${sim.id}`) },
            { label: "Duplicate", icon: <Copy />, onSelect: onDuplicate },
            { label: "Delete", icon: <Trash2 />, onSelect: onDelete, tone: "danger" },
          ]}
        />
      </div>
    </li>
  );
}
