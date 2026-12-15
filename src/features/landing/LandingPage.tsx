import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, BadgeCheck, Calculator, Dices, GitBranch, LayoutTemplate, LineChart, ShieldCheck, SlidersHorizontal, Sparkles, User } from "lucide-react";
import { Wordmark } from "../../components/Logo";
import { Slider } from "../../components/ui/Form";
import { ScenarioChip, scenarioColor } from "../../components/charts/common";
import { buildPreviewSimulation } from "../../data/samples";
import { computeScoreReport } from "../../engine/scoring";
import { runMonteCarlo } from "../../engine/montecarlo/monteCarlo";
import { cn } from "../../lib/cn";

export function LandingPage() {
  return (
    <div className="min-h-screen bg-bg text-fg">
      <header className="sticky top-0 z-30 border-b border-line/60 bg-bg/80 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between px-5">
          <Wordmark />
          <nav className="hidden items-center gap-6 text-[13px] text-muted md:flex" aria-label="Sections">
            <a href="#how" className="hover:text-fg">How it works</a>
            <a href="#method" className="hover:text-fg">Method</a>
            <a href="#integrity" className="hover:text-fg">Data integrity</a>
          </nav>
          <Link to="/app" className="inline-flex h-8 items-center gap-1.5 rounded-md border border-line-strong px-3 text-[13px] font-medium hover:bg-surface-2">
            Open app <ArrowRight className="size-3.5" />
          </Link>
        </div>
      </header>

      <section className="relative overflow-hidden">
        <div className="grid-bg pointer-events-none absolute inset-0 [mask-image:radial-gradient(ellipse_at_top,black_30%,transparent_75%)]" aria-hidden />
        <div className="relative mx-auto grid max-w-6xl gap-12 px-5 pb-20 pt-16 lg:grid-cols-[1fr_1.05fr] lg:items-center lg:pt-24">
          <div className="animate-rise">
            <p className="inline-flex items-center gap-2 rounded-full border border-line-strong bg-surface px-3 py-1 text-xs text-muted">
              <span className="size-1.5 rounded-full bg-accent" aria-hidden /> Decision simulation for real choices
            </p>
            <h1 className="mt-5 text-[40px] font-semibold leading-[1.05] tracking-[-0.03em] sm:text-[52px]">
              See the tradeoffs
              <br />
              before you commit.
            </h1>
            <p className="mt-5 max-w-lg text-[15px] leading-relaxed text-muted">
              WHAT IF? models a real decision as three distinct scenarios, scores them against your priorities, and stress-tests the result with thousands of simulated outcomes. It shows you the tradeoffs. It doesn't tell you what to do.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <Link to="/app/new" className="inline-flex h-10 items-center gap-2 rounded-md bg-accent px-4 text-sm font-semibold text-accent-fg transition-colors hover:bg-accent-strong">
                Start a simulation <ArrowRight className="size-4" />
              </Link>
              <Link to="/app" className="inline-flex h-10 items-center rounded-md border border-line-strong px-4 text-sm font-medium hover:bg-surface-2">
                Explore the samples
              </Link>
            </div>
            <p className="mt-4 text-xs text-subtle">No account needed. Simulations are saved in your browser.</p>
          </div>
          <InteractivePreview />
        </div>
      </section>

      <section id="how" className="border-t border-line">
        <div className="mx-auto max-w-6xl px-5 py-20">
          <p className="eyebrow">How it works</p>
          <h2 className="mt-2 max-w-xl text-2xl font-semibold tracking-tight">From a vague dilemma to a structured comparison</h2>
          <div className="mt-10 grid gap-px overflow-hidden rounded-lg border border-line bg-line md:grid-cols-4">
            {[
              { icon: User, title: "Describe", body: "Your situation, the options on the table, your goals, and real constraints such as budget, time and risk tolerance." },
              { icon: GitBranch, title: "Generate", body: "Three distinct scenarios with costs, timelines, assumptions, risks and ratings. Every field is labeled by where it came from." },
              { icon: SlidersHorizontal, title: "Weigh", body: "Set how much each criterion matters. Scores update live, with every point traceable to a rating × weight." },
              { icon: Dices, title: "Stress-test", body: "Give uncertain inputs probability distributions, run thousands of trials, and see which assumptions actually move the result." },
            ].map((s, i) => (
              <div key={s.title} className="bg-surface p-6">
                <div className="flex items-center justify-between">
                  <s.icon className="size-4 text-accent" aria-hidden />
                  <span className="num text-xs text-subtle">0{i + 1}</span>
                </div>
                <h3 className="mt-6 text-[14px] font-semibold">{s.title}</h3>
                <p className="mt-1.5 text-[13px] leading-relaxed text-muted">{s.body}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section id="method" className="border-t border-line bg-[#0d1218]">
        <div className="mx-auto grid max-w-6xl gap-12 px-5 py-20 lg:grid-cols-2">
          <div>
            <p className="eyebrow">Method</p>
            <h2 className="mt-2 text-2xl font-semibold tracking-tight">Transparent by construction</h2>
            <p className="mt-3 text-[14px] leading-relaxed text-muted">
              No black-box verdicts. The score is a weighted average you can audit cell by cell. Uncertainty is modeled explicitly, and missing data widens the range instead of silently disappearing.
            </p>
            <ul className="mt-8 grid gap-5">
              {[
                { icon: Calculator, title: "Weighted scoring", body: "Each criterion's share of importance × the scenario's 0–10 rating. A confidence band comes from how sure each rating is." },
                { icon: Dices, title: "Monte Carlo simulation", body: "Normal, uniform and triangular distributions, a seeded generator for reproducible runs, and P10 / median / P90 outcomes." },
                { icon: LineChart, title: "Sensitivity analysis", body: "Rank-correlation importance, tornado swings, and exact weight thresholds at which the leader changes." },
              ].map((m) => (
                <li key={m.title} className="flex gap-4">
                  <span className="flex size-8 shrink-0 items-center justify-center rounded-md border border-line-strong bg-surface text-muted">
                    <m.icon className="size-4" aria-hidden />
                  </span>
                  <div>
                    <h3 className="text-[14px] font-medium">{m.title}</h3>
                    <p className="mt-1 text-[13px] leading-relaxed text-muted">{m.body}</p>
                  </div>
                </li>
              ))}
            </ul>
          </div>
          <div className="self-center rounded-lg border border-line bg-surface p-6 font-mono text-[13px] leading-7 text-muted">
            <p className="text-subtle">{"// weighted score, 0–100"}</p>
            <p>
              <span className="text-fg">score</span><sub>s</sub> = <span className="text-accent">Σ</span> w<sub>c</sub> · r<sub>s,c</sub> / <span className="text-accent">Σ</span> w<sub>c</sub> × 10
            </p>
            <p className="mt-4 text-subtle">{"// rating uncertainty from stated confidence"}</p>
            <p>r ~ Triangular(r − δ, r, r + δ)&nbsp;&nbsp;δ ∈ {"{1, 2, 3}"}</p>
            <p className="mt-4 text-subtle">{"// missing data is never invented"}</p>
            <p>r<sub>missing</sub> ~ Uniform(0, 10)</p>
            <p className="mt-4 text-subtle">{"// leader flips when"}</p>
            <p>w<sub>c</sub>* = −Σ<sub>i≠c</sub> w<sub>i</sub>Δ<sub>i</sub> / Δ<sub>c</sub></p>
          </div>
        </div>
      </section>

      <section id="integrity" className="border-t border-line">
        <div className="mx-auto max-w-6xl px-5 py-20">
          <div className="grid grid-cols-1 gap-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
            <div>
              <p className="eyebrow">Data integrity</p>
              <h2 className="mt-2 text-2xl font-semibold tracking-tight">Every number says where it came from</h2>
              <p className="mt-3 text-[14px] leading-relaxed text-muted">
                Hypothetical outcomes are never presented as predictions. The AI is instructed not to cite research it hasn't seen. When it can't estimate something, it says so instead of guessing, and every response is validated against a strict schema before you see it.
              </p>
              <p className="mt-4 flex items-center gap-2 text-[13px] text-muted">
                <ShieldCheck className="size-4 text-good" aria-hidden /> Works fully offline with the template engine. AI is optional.
              </p>
            </div>
            <ul className="grid grid-cols-1 gap-px overflow-hidden rounded-lg border border-line bg-line sm:grid-cols-2">
              {[
                { icon: User, label: "You", tone: "text-fg", body: "Anything you entered or edited. Always wins over generated content." },
                { icon: Sparkles, label: "AI estimate", tone: "text-prov-ai", body: "Hypothetical estimates from an AI model, with ranges, a stated basis and confidence." },
                { icon: Calculator, label: "Calculated", tone: "text-accent", body: "Deterministic results from the scoring and simulation engines." },
                { icon: BadgeCheck, label: "Verified", tone: "text-good", body: "Assumptions you've confirmed against a source you cite." },
                { icon: LayoutTemplate, label: "Template", tone: "text-muted", body: "Structure assembled offline from your inputs only, with no outside knowledge." },
                { icon: LineChart, label: "Model", tone: "text-prov-model", body: "Predictions from models you trained, labeled with data provenance and evaluation." },
              ].map((p) => (
                <li key={p.label} className="bg-surface p-5">
                  <p className={cn("flex items-center gap-2 text-[13px] font-medium", p.tone)}>
                    <p.icon className="size-4" aria-hidden /> {p.label}
                  </p>
                  <p className="mt-1.5 text-[13px] leading-relaxed text-muted">{p.body}</p>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>

      <section className="border-t border-line">
        <div className="mx-auto flex max-w-6xl flex-col items-start justify-between gap-6 px-5 py-16 md:flex-row md:items-center">
          <div>
            <h2 className="text-2xl font-semibold tracking-tight">What are you deciding?</h2>
            <p className="mt-2 text-[14px] text-muted">Model it in about five minutes. Change your mind as often as you like.</p>
          </div>
          <Link to="/app/new" className="inline-flex h-10 items-center gap-2 rounded-md bg-accent px-4 text-sm font-semibold text-accent-fg hover:bg-accent-strong">
            Start a simulation <ArrowRight className="size-4" />
          </Link>
        </div>
      </section>

      <footer className="border-t border-line">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-5 py-6 text-xs text-subtle">
          <Wordmark className="opacity-70" />
          <p>Scenarios are hypothetical models for reflection, not financial, legal or medical advice.</p>
        </div>
      </footer>
    </div>
  );
}

/** A live, working miniature of the product, driven by the real scoring and Monte Carlo engines. */
function InteractivePreview() {
  const base = useMemo(() => buildPreviewSimulation(), []);
  const adjustable = useMemo(() => base.input.criteria.filter((c) => ["Financial impact", "Risk", "Growth"].includes(c.name)), [base]);
  const [weights, setWeights] = useState<Record<string, number>>(() => Object.fromEntries(adjustable.map((c) => [c.id, c.weight])));

  const criteria = useMemo(() => base.input.criteria.map((c) => (weights[c.id] != null ? { ...c, weight: weights[c.id] } : c)), [base, weights]);
  const report = useMemo(() => computeScoreReport(base.scenarios, criteria, { constraints: base.input.constraints }), [base, criteria]);
  const mc = useMemo(() => runMonteCarlo({ ...base, input: { ...base.input, criteria } }, { trials: 1500, seed: 7 }), [base, criteria]);
  const leader = base.scenarios.find((s) => s.id === report.leaderId);

  return (
    <div className="animate-rise rounded-xl border border-line-strong bg-surface shadow-[0_30px_80px_-20px_rgb(0_0_0/0.6)] [animation-delay:120ms]" aria-label="Interactive preview">
      <div className="flex items-center justify-between border-b border-line px-4 py-3">
        <div className="min-w-0">
          <p className="truncate text-[13px] font-medium">{base.title}</p>
          <p className="text-[11px] text-subtle">Sample decision · fictional person · try the sliders</p>
        </div>
        <span className="rounded-sm border border-warn/30 bg-warn/10 px-1.5 py-0.5 text-[10px] font-medium text-warn">Sample</span>
      </div>
      <div className="grid grid-cols-1 gap-5 p-4 sm:grid-cols-[180px_minmax(0,1fr)]">
        <div className="grid content-start gap-4">
          <p className="eyebrow">What matters to you</p>
          {adjustable.map((c) => (
            <div key={c.id}>
              <div className="flex justify-between text-xs">
                <span className="text-muted">{c.name}</span>
                <span className="num text-fg">{weights[c.id]}</span>
              </div>
              <Slider label={`${c.name} importance`} value={weights[c.id]} onChange={(v) => setWeights((w) => ({ ...w, [c.id]: v }))} />
            </div>
          ))}
        </div>
        <div className="grid content-start gap-3">
          <p className="eyebrow">Weighted score · median & P10–P90</p>
          {report.ranking.map((id) => {
            const s = report.scores.find((x) => x.scenarioId === id)!;
            const sc = base.scenarios.find((x) => x.id === id)!;
            const m = mc.scenarios.find((x) => x.scenarioId === id)!;
            return (
              <div key={id} className="transition-all duration-300">
                <div className="flex items-center justify-between text-xs">
                  <ScenarioChip slot={sc.slot} name={sc.name} className="text-fg" />
                  <span className="num text-fg">{s.total.toFixed(1)}</span>
                </div>
                <div className="relative mt-1.5 h-2.5 rounded-full bg-line/70">
                  <div className="absolute inset-y-0 rounded-full opacity-30 transition-all duration-300" style={{ left: `${m.score.p10}%`, width: `${m.score.p90 - m.score.p10}%`, background: scenarioColor(sc.slot) }} />
                  <div className="absolute inset-y-0 left-0 rounded-r-[4px] transition-all duration-300" style={{ width: `${s.total}%`, background: scenarioColor(sc.slot) }} />
                </div>
              </div>
            );
          })}
          <div className="mt-2 rounded-md border border-line bg-surface-2/60 p-3 text-xs leading-relaxed text-muted">
            {leader && (
              <>
                Under these priorities <span className="text-fg">{leader.name}</span> scores highest and ranks first in{" "}
                <span className="num text-fg">{Math.round((mc.scenarios.find((x) => x.scenarioId === leader.id)?.winProbability ?? 0) * 100)}%</span> of 1,500 simulated trials.
                {report.tooCloseToCall && <span className="text-warn"> Its lead is small next to the rating uncertainty, so this is too close to call.</span>}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
