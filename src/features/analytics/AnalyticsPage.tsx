import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Activity, Database, FlaskConical, PlugZap, RefreshCw, Sigma } from "lucide-react";
import { analytics, analyticsBaseUrl, analyticsIsLocal, type DatasetSummary, type Health, type ModelRecord } from "../../services/analytics/analyticsClient";
import { Button } from "../../components/ui/Button";
import { Badge, Callout, Skeleton } from "../../components/ui/Display";
import { cn } from "../../lib/cn";
import { DatasetsPanel } from "./DatasetsPanel";
import { TrainPanel } from "./TrainPanel";
import { ModelsPanel } from "./ModelsPanel";

type Section = "datasets" | "train" | "models";

export default function AnalyticsPage() {
  const [health, setHealth] = useState<Health | null>(null);
  const baseUrl = analyticsBaseUrl();
  const isLocal = analyticsIsLocal();
  const [state, setState] = useState<"checking" | "waking" | "online" | "offline" | "unconfigured">(baseUrl ? "checking" : "unconfigured");
  const [datasets, setDatasets] = useState<DatasetSummary[]>([]);
  const [models, setModels] = useState<ModelRecord[]>([]);
  // ?section=models opens a tab directly (linked from a scenario).
  const [params] = useSearchParams();
  const [section, setSection] = useState<Section>(() => {
    const q = params.get("section");
    return q === "train" || q === "models" ? q : "datasets";
  });
  const [focusModel, setFocusModel] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    if (!baseUrl) return;
    setState("checking");
    // A hosted service on a free plan sleeps when idle. If it hasn't answered
    // within a few seconds, say so instead of showing a bare spinner.
    const waking = isLocal ? null : setTimeout(() => setState((s) => (s === "checking" ? "waking" : s)), 3000);
    try {
      const h = await analytics.health();
      const [d, m] = await Promise.all([analytics.listDatasets(), analytics.listModels()]);
      setHealth(h);
      setDatasets(d);
      setModels(m);
      setState("online");
    } catch {
      setState("offline");
    } finally {
      if (waking) clearTimeout(waking);
    }
  }, [baseUrl, isLocal]);

  useEffect(() => {
    // Initial connection check; state updates happen after the awaited requests.
    void refresh();
  }, [refresh]);

  const reloadData = useCallback(async () => {
    const [d, m] = await Promise.all([analytics.listDatasets(), analytics.listModels()]);
    setDatasets(d);
    setModels(m);
  }, []);

  return (
    <div className="animate-fade-in">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold">Predictive analytics</h1>
          <p className="mt-1 max-w-2xl text-[13px] text-muted">
            Import historical datasets, train simple regression, classification and forecasting models, and evaluate them honestly against baselines. A model's prediction interval can feed a scenario's Monte Carlo inputs.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {state === "online" && health && (
            <Badge tone="good" title={Object.entries(health.libraries).map(([k, v]) => `${k} ${v}`).join(" · ")}>
              <Activity className="size-3" /> Service online · v{health.version}
            </Badge>
          )}
          {state === "offline" && <Badge tone="warn"><PlugZap className="size-3" /> Service offline</Badge>}
          {baseUrl && (
            <Button size="sm" variant="ghost" icon={<RefreshCw className={cn("size-3.5", (state === "checking" || state === "waking") && "animate-spin")} />} onClick={() => void refresh()}>
              Refresh
            </Button>
          )}
        </div>
      </div>

      <Callout tone="info" className="mt-5" title="How to read model results">
        Synthetic datasets are generated for development and are always labeled. Metrics on synthetic data describe fit to generated data, <strong className="text-fg">not real-world accuracy</strong>. Every model is compared with a naive baseline on a held-out test set that is used only once. Real-world predictive value requires real historical data and evaluation against observed outcomes.
      </Callout>

      {state === "online" && !isLocal && (
        <Callout tone="warn" className="mt-3" title="Everyone using this site shares this analytics server">
          There are no accounts here: any dataset you upload and any model you train can be seen, used and deleted by anyone else who opens this site. <strong className="text-fg">Upload only data you are happy to make public</strong>, or use the synthetic sample datasets. Simulations themselves stay in your own browser.
        </Callout>
      )}

      {state === "online" && health?.storage === "ephemeral" && (
        <Callout tone="warn" className="mt-3" title="Uploads on this server are temporary">
          This analytics server runs on a free hosting plan that deletes uploaded datasets and trained models when it restarts or sleeps after about 15 minutes without use. The synthetic sample datasets are recreated automatically. Values you already applied to a scenario are saved with the simulation and are not affected.
        </Callout>
      )}

      {state === "waking" && (
        <div className="mt-6 rounded-lg border border-line bg-surface p-6" role="status" aria-live="polite">
          <div className="flex items-start gap-3">
            <RefreshCw className="mt-0.5 size-5 animate-spin text-muted" aria-hidden />
            <div className="min-w-0">
              <h2 className="text-[15px] font-semibold">Waking up the analytics service…</h2>
              <p className="mt-1 text-[13px] text-muted">
                It sleeps when nobody has used it for a while, and starting it again can take up to a minute. Monte Carlo and sensitivity analysis in your simulations work without it.
              </p>
            </div>
          </div>
        </div>
      )}

      {state === "unconfigured" && (
        <div className="mt-6 rounded-lg border border-line bg-surface p-6">
          <div className="flex items-start gap-3">
            <PlugZap className="mt-0.5 size-5 text-muted" aria-hidden />
            <div className="min-w-0">
              <h2 className="text-[15px] font-semibold">Predictive analytics isn't set up here</h2>
              <p className="mt-1 text-[13px] text-muted">
                This deployment has no analytics service, so dataset import and model training are unavailable. Everything else works, including Monte Carlo and sensitivity analysis in each simulation. The site owner can enable it by deploying the service and setting <span className="num text-fg">VITE_ANALYTICS_URL</span> (see DEPLOYMENT.md).
              </p>
            </div>
          </div>
        </div>
      )}

      {state === "checking" && (
        <div className="mt-6 grid gap-3" aria-busy="true">
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-48 w-full" />
        </div>
      )}

      {state === "offline" && (
        <div className="mt-6 rounded-lg border border-line bg-surface p-6">
          <div className="flex items-start gap-3">
            <PlugZap className="mt-0.5 size-5 text-warn" aria-hidden />
            <div className="min-w-0">
              <h2 className="text-[15px] font-semibold">{isLocal ? "The analytics service isn't running" : "The analytics service can't be reached"}</h2>
              <p className="mt-1 text-[13px] text-muted">
                Expected at <span className="num text-fg">{baseUrl}</span>. Monte Carlo and sensitivity analysis in each simulation work without it.{" "}
                {isLocal ? "Start it to import data and train models:" : "It may be restarting or over its free-plan limits. Try again in a minute."}
              </p>
              {isLocal && (
                <pre className="mt-3 overflow-x-auto rounded-md border border-line bg-bg p-3 font-mono text-xs leading-relaxed text-muted">
{`cd analytics
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
.venv/bin/uvicorn app.main:app --reload --port 8000`}
                </pre>
              )}
              <Button className="mt-4" size="sm" icon={<RefreshCw className="size-3.5" />} onClick={() => void refresh()}>
                Try again
              </Button>
            </div>
          </div>
        </div>
      )}

      {state === "online" && (
        <>
          <div className="mt-6 grid gap-px overflow-hidden rounded-lg border border-line bg-line sm:grid-cols-3">
            {[
              { key: "datasets" as const, icon: Database, label: "Datasets", value: datasets.length, sub: `${datasets.filter((d) => d.provenance === "real").length} real · ${datasets.filter((d) => d.provenance === "synthetic").length} synthetic` },
              { key: "train" as const, icon: FlaskConical, label: "Train a model", value: null, sub: "Regression, classification, forecasting" },
              { key: "models" as const, icon: Sigma, label: "Models", value: models.length, sub: `${new Set(models.map((m) => m.name)).size} model families, versioned` },
            ].map((t) => (
              <button
                key={t.key}
                type="button"
                onClick={() => setSection(t.key)}
                aria-pressed={section === t.key}
                className={cn("flex items-start gap-3 bg-surface p-4 text-left transition-colors hover:bg-surface-2", section === t.key && "bg-surface-2 shadow-[inset_0_-2px_0_var(--color-accent)]")}
              >
                <t.icon className="mt-0.5 size-4 text-muted" aria-hidden />
                <span>
                  <span className="flex items-baseline gap-2 text-[13px] font-medium">
                    {t.label}
                    {t.value != null && <span className="num text-muted">{t.value}</span>}
                  </span>
                  <span className="mt-0.5 block text-xs text-subtle">{t.sub}</span>
                </span>
              </button>
            ))}
          </div>

          <div className="mt-6">
            {section === "datasets" && <DatasetsPanel datasets={datasets} onChanged={reloadData} onTrain={() => setSection("train")} />}
            {section === "train" && (
              <TrainPanel
                datasets={datasets}
                onTrained={async (m) => {
                  await reloadData();
                  setFocusModel(m.id);
                  setSection("models");
                }}
              />
            )}
            {section === "models" && <ModelsPanel models={models} datasets={datasets} focusId={focusModel} onChanged={reloadData} onTrain={() => setSection("train")} />}
          </div>
        </>
      )}
    </div>
  );
}
