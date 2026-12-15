# WHAT IF? — Build Plan

Living backlog. Statuses: `NOT STARTED` · `IN PROGRESS` · `BLOCKED` · `TESTING` · `COMPLETE`.
Priorities: **P0** = MVP-critical · **P1** = expansion core · **P2** = valuable follow-up · **P3** = nice to have.

Product decisions (from the initial interview):

| Topic | Decision |
|---|---|
| Persistence | Local-first (localStorage), automatic switch to Supabase (magic-link auth, RLS) when env keys are present |
| AI | Claude (`claude-opus-5-5`) via server-side proxy: Vite dev middleware locally, Supabase Edge Function in production; template generator fallback |
| Visual style | Slate + teal dark interface; Inter for UI, JetBrains Mono for tabular numbers |
| Criteria | Six defaults (Financial impact, Time demand, Risk, Fulfillment, Growth, Reversibility), fully editable/custom, ratings 0–10 where higher = better |

---

## Phase 1 — Core MVP

| ID | Task | Pri | Depends on | Acceptance criteria | Status |
|---|---|---|---|---|---|
| M1 | Project scaffold (Vite, React 19, TS, Tailwind 4, Recharts, Lucide, ESLint, Vitest) | P0 | — | `npm run dev`, `npm run build`, `npm run lint`, `npm test` all run | IN PROGRESS |
| M2 | Domain types with provenance on every content field | P0 | M1 | All major structures typed in `src/types`; provenance enum covers user/ai/template/calculated/verified/sample/model | IN PROGRESS |
| M3 | AI contract (Zod schema + prompts) shared by browser, dev proxy, Edge Function | P0 | M2 | Single source file; request validated client- and server-side; response validated twice | IN PROGRESS |
| M4 | Claude dev proxy (Vite middleware) + Supabase Edge Function | P0 | M3 | `GET` reports availability without spending tokens; `POST` returns typed envelope; refusal/truncation/rate-limit mapped to error codes | IN PROGRESS |
| M5 | Template generator (offline fallback, no fabricated facts) | P0 | M2 | Produces 3 scenarios from 0–3 options; user-defined options get *no* invented ratings; all output labeled `template` | IN PROGRESS |
| M6 | AI output normalizer (clamp, repair, warn) | P0 | M3 | Out-of-range ratings clamped with warning; missing criteria → null rating; user assumptions preserved verbatim | IN PROGRESS |
| M7 | Weighted scoring engine with uncertainty bands, flip-point sensitivity, pairwise tradeoffs, explanations | P0 | M2 | Unit tests: known weighted sums, missing-data handling, flip thresholds verified by recomputation | IN PROGRESS |
| M8 | Storage repositories (local + Supabase) behind one interface | P0 | M2 | CRUD works in local mode; Supabase SQL migration with RLS provided | IN PROGRESS |
| M9 | Sample simulations (clearly labeled) | P0 | M2 | Seeded on first run; badge "Sample"; caveat shown | IN PROGRESS |
| M10 | Design system primitives (buttons, inputs, badges, provenance badge, panels, tabs, dialogs, toasts, empty/loading/error states) | P0 | M1 | Consistent tokens; keyboard accessible; no placeholder buttons | NOT STARTED |
| M11 | Landing page with interactive preview driven by the real scoring engine | P0 | M7, M10 | Sliders change live ranking; CTA starts a simulation | NOT STARTED |
| M12 | Dashboard: list, search, open, duplicate, delete (with confirm), empty state, onboarding panel | P0 | M8, M10 | All actions persist across reload | NOT STARTED |
| M13 | New-simulation wizard (decision, situation, options, goals & criteria, constraints, review & generate) | P0 | M5, M10 | Step validation; generation loading state; AI failure falls back with visible warning | NOT STARTED |
| M14 | Simulation workspace: Overview / Scenarios / Scoring / Visualize / Inputs tabs | P0 | M7, M13 | Edit any scenario field; edit assumptions and regenerate one or all; autosave indicator | NOT STARTED |
| M15 | Charts: score ranking with uncertainty, criterion profile, rating dot plot, contributions matrix, priority breakdown, timeline, cost ranges, risk matrix; table view for each | P0 | M7 | Hover tooltips; legends; table toggle; responsive | NOT STARTED |
| M16 | Settings: storage mode, AI status, Supabase sign-in, local→cloud copy, data reset | P1 | M8 | Works with and without Supabase env | NOT STARTED |

## Phase 2 — Predictive analytics expansion

| ID | Task | Pri | Depends on | Acceptance criteria | Status |
|---|---|---|---|---|---|
| A1 | Seeded PRNG + distributions (normal, uniform, triangular) | P1 | M2 | Same seed ⇒ identical draws; sample moments match analytic mean/variance within tolerance (unit tests) | NOT STARTED |
| A2 | Monte Carlo engine over scenario variables (criterion ratings, weights optional, cost, duration) | P1 | A1, M7 | 1k–50k trials; per-scenario P10/P50/P90, mean, SD, histogram; P(rank 1); baseline vs alternative difference distribution; reproducible | NOT STARTED |
| A3 | Sensitivity analysis: one-at-a-time tornado swings + rank-correlation importance from MC trials | P1 | A2 | Known-case tests (variable with zero spread has zero importance; dominant variable ranks first) | NOT STARTED |
| A4 | Uncertainty editor: per-variable distribution type & parameters, reset to defaults | P1 | A2 | Edits persist on the simulation; rerun reflects edits | NOT STARTED |
| A5 | Monte Carlo + Sensitivity tabs in the workspace (distribution histograms, fan of percentiles, win probability, tornado, importance bars, explanations) | P1 | A2–A4 | Interactive charts with tooltips and table views | NOT STARTED |
| A6 | FastAPI analytics service: dataset import/validation, provenance tracking | P1 | — | pytest green; malformed rows/missing values reported; provenance required | IN PROGRESS |
| A7 | Models: regression, classification, forecasting; leakage-safe splits; versioning | P1 | A6 | pytest known cases (exact linear fit, separable classes, naive forecast on constant series) | IN PROGRESS |
| A8 | Evaluation: MAE/RMSE/R², accuracy/F1, baselines, conformal intervals, evaluation against observed outcomes | P1 | A7 | Synthetic-data disclaimer always present when applicable | IN PROGRESS |
| A9 | Predictive Analytics section in the app (service status, datasets, import, train, compare models, predict, evaluate) | P1 | A6–A8 | Graceful offline state when the service isn't running | NOT STARTED |
| A10 | Link models into scenarios: use a model prediction interval as a scenario's cost/duration distribution (provenance `model`) | P2 | A2, A9 | Value carries model name, version and data provenance | NOT STARTED |

## Phase 3 — Quality

| ID | Task | Pri | Depends on | Acceptance criteria | Status |
|---|---|---|---|---|---|
| Q1 | Unit tests (engine, normalizer, template generator, Monte Carlo, sensitivity) | P0 | M5–M7, A1–A3 | `npm test` green | NOT STARTED |
| Q2 | Browser end-to-end smoke (Playwright, headless Chromium): every page, main workflow, console errors | P0 | Phase 1 | Script passes; zero console errors | NOT STARTED |
| Q3 | Responsive review (mobile, tablet, desktop screenshots) | P1 | Q2 | No overflow or clipped content at 375px, 768px, 1440px | NOT STARTED |
| Q4 | README, `.env.example`, Supabase migration docs, limitations | P0 | all | Fresh clone can follow it | NOT STARTED |

---

## Technical decisions log

- **Ratings are always "higher is better" (0–10).** This keeps weighted sums and charts readable. Risk-type criteria are phrased so that lower risk earns a higher score.
- **Missing ratings count as 5/10 with ±5 uncertainty** instead of being dropped, so missing data widens the band rather than silently changing weights.
- **The template generator never rates user-defined options.** It only applies generic, labeled heuristics to archetypes such as "stay the course".
- **The AI contract lives in `supabase/functions/_shared/contract.ts`** and imports only `zod`, so Node, Deno and the browser share one schema.
- **Server-side refusal fallback** (`fallbacks: "default"`) is enabled on Claude calls. If the API still refuses, the app falls back to the template generator.
- **TypeScript is pinned to 6.0.** `typescript-eslint` does not support TypeScript 7 yet.
- **The analytics service is a separate FastAPI process** (`analytics/`), called from the React app over HTTP. Monte Carlo and sensitivity run in the browser, so they work without the service.
