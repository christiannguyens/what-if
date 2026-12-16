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
| M1 | Project scaffold (Vite, React 19, TS, Tailwind 4, Recharts, Lucide, ESLint, Vitest) | P0 | — | `npm run dev`, `npm run build`, `npm run lint`, `npm test` all run | COMPLETE |
| M2 | Domain types with provenance on every content field | P0 | M1 | All major structures typed in `src/types`; provenance enum covers user/ai/template/calculated/verified/sample/model | COMPLETE |
| M3 | AI contract (Zod schema + prompts) shared by browser, dev proxy, Edge Function | P0 | M2 | Single source file; request validated client- and server-side; response validated twice | COMPLETE |
| M4 | Claude dev proxy (Vite middleware) + Supabase Edge Function | P0 | M3 | `GET` reports availability without spending tokens; `POST` returns typed envelope; refusal/truncation/rate-limit mapped to error codes | TESTING |
| M5 | Template generator (offline fallback, no fabricated facts) | P0 | M2 | Produces 3 scenarios from 0–3 options; user-defined options get *no* invented ratings; all output labeled `template` | COMPLETE |
| M6 | AI output normalizer (clamp, repair, warn) | P0 | M3 | Out-of-range ratings clamped with warning; missing criteria → null rating; user assumptions preserved verbatim | COMPLETE |
| M7 | Weighted scoring engine with uncertainty bands, flip-point sensitivity, pairwise tradeoffs, explanations | P0 | M2 | Unit tests: known weighted sums, missing-data handling, flip thresholds verified by recomputation | COMPLETE |
| M8 | Storage repositories (local + Supabase) behind one interface | P0 | M2 | CRUD works in local mode; Supabase SQL migration with RLS provided | TESTING |
| M9 | Sample simulations (clearly labeled) | P0 | M2 | Seeded on first run; badge "Sample"; caveat shown | COMPLETE |
| M10 | Design system primitives (buttons, inputs, badges, provenance badge, panels, tabs, dialogs, toasts, empty/loading/error states) | P0 | M1 | Consistent tokens; keyboard accessible; no placeholder buttons | COMPLETE |
| M11 | Landing page with interactive preview driven by the real scoring engine | P0 | M7, M10 | Sliders change live ranking; CTA starts a simulation | COMPLETE |
| M12 | Dashboard: list, search, open, duplicate, delete (with confirm), empty state, onboarding panel | P0 | M8, M10 | All actions persist across reload | COMPLETE |
| M13 | New-simulation wizard (decision, situation, options, goals & criteria, constraints, review & generate) | P0 | M5, M10 | Step validation; generation loading state; AI failure falls back with visible warning | COMPLETE |
| M14 | Simulation workspace: Overview / Scenarios / Scoring / Visualize / Inputs tabs | P0 | M7, M13 | Edit any scenario field; edit assumptions and regenerate one or all; autosave indicator | COMPLETE |
| M15 | Charts: score ranking with uncertainty, criterion profile, rating dot plot, contributions matrix, priority breakdown, timeline, cost ranges, risk matrix; table view for each | P0 | M7 | Hover tooltips; legends; table toggle; responsive | COMPLETE |
| M16 | Settings: storage mode, AI status, Supabase sign-in, local→cloud copy, data reset | P1 | M8 | Works with and without Supabase env | TESTING |

## Phase 2 — Predictive analytics expansion

| ID | Task | Pri | Depends on | Acceptance criteria | Status |
|---|---|---|---|---|---|
| A1 | Seeded PRNG + distributions (normal, uniform, triangular) | P1 | M2 | Same seed ⇒ identical draws; sample moments match analytic mean/variance within tolerance (unit tests) | COMPLETE |
| A2 | Monte Carlo engine over scenario variables (criterion ratings, weights optional, cost, duration) | P1 | A1, M7 | 1k–50k trials; per-scenario P10/P50/P90, mean, SD, histogram; P(rank 1); baseline vs alternative difference distribution; reproducible | COMPLETE |
| A3 | Sensitivity analysis: one-at-a-time tornado swings + rank-correlation importance from MC trials | P1 | A2 | Known-case tests (variable with zero spread has zero importance; dominant variable ranks first) | COMPLETE |
| A4 | Uncertainty editor: per-variable distribution type & parameters, reset to defaults | P1 | A2 | Edits persist on the simulation; rerun reflects edits | COMPLETE |
| A5 | Monte Carlo + Sensitivity tabs in the workspace (distribution histograms, fan of percentiles, win probability, tornado, importance bars, explanations) | P1 | A2–A4 | Interactive charts with tooltips and table views | COMPLETE |
| A6 | FastAPI analytics service: dataset import/validation, provenance tracking | P1 | — | pytest green; malformed rows/missing values reported; provenance required | COMPLETE |
| A7 | Models: regression, classification, forecasting; leakage-safe splits; versioning | P1 | A6 | pytest known cases (exact linear fit, separable classes, naive forecast on constant series) | COMPLETE |
| A8 | Evaluation: MAE/RMSE/R², accuracy/F1, baselines, conformal intervals, evaluation against observed outcomes | P1 | A7 | Synthetic-data disclaimer always present when applicable | COMPLETE |
| A9 | Predictive Analytics section in the app (service status, datasets, import, train, compare models, predict, evaluate) | P1 | A6–A8 | Graceful offline state when the service isn't running | COMPLETE |
| A10 | Link models into scenarios: a regression prediction or forecast period as a scenario's cost/duration distribution; a class probability as a criterion rating (provenance `model`) | P2 | A2, A9 | Value carries model name, version and data provenance | COMPLETE |

## Phase 3 — Quality

| ID | Task | Pri | Depends on | Acceptance criteria | Status |
|---|---|---|---|---|---|
| Q1 | Unit tests (engine, normalizer, template generator, Monte Carlo, sensitivity) | P0 | M5–M7, A1–A3 | `npm test` green | COMPLETE |
| Q2 | Browser end-to-end smoke (Playwright, headless Chromium): every page, main workflow, console errors | P0 | Phase 1 | Script passes; zero console errors | COMPLETE |
| Q3 | Responsive review (mobile, tablet, desktop screenshots) | P1 | Q2 | No overflow or clipped content at 375px, 768px, 1440px | COMPLETE |
| Q4 | README, `.env.example`, Supabase migration docs, limitations | P0 | all | Fresh clone can follow it | COMPLETE |
| Q5 | Failure-mode checks: analytics offline, AI endpoint error, corrupt local storage | P1 | Q2 | Each shows a clear message; no crash | COMPLETE |
| Q6 | Production build: vendor chunk splitting; charts library not loaded on landing/dashboard | P2 | M1 | `vite build` has no size warning; smoke test passes on `vite preview` | COMPLETE |

## Phase 4 — Deployment preparation (branch `deploy/prep`, not deployed)

| ID | Task | Pri | Depends on | Acceptance criteria | Status |
|---|---|---|---|---|---|
| D1 | Gemini provider with template fallback; Claude still selectable | P0 | M4 | Unit tests with a fake client cover success, blocks, truncation, bad JSON, wrong count, 429/403/404 | TESTING |
| D2 | Vercel function `api/generate-scenarios.js` with origin, JSON, size and per-IP checks | P0 | D1 | Handler tests pass; built bundle loads in Node; CI checks the bundle is current | TESTING |
| D3 | Production endpoints: AI on same origin, no localhost analytics default | P0 | — | Unit tests for production env; `e2e/production.mjs` passes on `vite preview` | COMPLETE |
| D4 | Analytics for Render: `render.yaml`, CORS regex, origin enforcement, ephemeral-storage flag | P0 | — | pytest green (44); UI shows waking and temporary-storage states | TESTING |
| D5 | `vercel.json`: SPA fallback, headers, function duration | P0 | — | Valid JSON; deep links work on `vite preview` | TESTING |
| D6 | PWA: manifest, icons, Home Screen meta tags | P1 | — | Manifest and icons served with correct types | COMPLETE |
| D7 | Mobile: 16px fields, larger sliders on touch screens | P1 | — | No field under 16px and no overflow on an iPhone viewport | COMPLETE |
| D8 | Secret scan of `dist/` and `api/` in CI | P0 | — | Clean build passes; a planted key fails | COMPLETE |
| D9 | DEPLOYMENT.md | P0 | D1–D8 | Exact steps, env vars, costs, privacy notes | COMPLETE |

TESTING for D1, D2, D4 and D5 means the live services (Vercel, Render, a real Gemini key) have not been used: nothing has been deployed and no Gemini request has been made.

### What TESTING means here

These items are implemented and type-checked, but parts of them need credentials this build did not use:

- **M4.** The dev proxy's availability check (`GET`) was verified. No live generation request was sent, because the brief rules out spending money. The browser's fallback path was verified by intercepting the request and returning a 500 (`e2e/failures.mjs`). The Supabase Edge Function has not been deployed.
- **M8, M16.** The local repository is covered end to end. The Supabase repository, magic-link sign-in and local-to-cloud copy have not been run against a real Supabase project. The migrations (`supabase/migrations/0001_simulations.sql`, `0002_simulation_revision.sql`) have not been applied anywhere. The repository's revision checks and delete confirmation are unit-tested against an in-memory stand-in that applies the same row-level security.

## QA log (browser testing with Playwright and headless Chromium)

Bugs found and fixed:

| Bug | Cause | Fix |
|---|---|---|
| Every app page crashed on navigation ("destroy is not a function") | An effect written as `() => window.scrollTo(0, 0)` returned the Promise that current Chromium's `scrollTo` returns, and React treated it as a cleanup function | Gave the effects block bodies |
| Sample simulations appeared twice | StrictMode ran two `load()` calls that both passed the "not seeded" check | Mark the seed before the first `await` |
| Width and position overrides were ignored (for example a select at full width, dot-plot dots stacked) | `cn()` concatenated conflicting Tailwind classes, so stylesheet order decided which won | `cn()` now uses `tailwind-merge` |
| Mini score bars and scenario dots had no color | Tailwind 4 drops theme variables that no class uses, and `var(--color-s1)` in inline styles isn't detected | `@theme static` |
| Horizontal scrolling on mobile (Scoring, Visualize, Monte Carlo) | Grid items default to `min-width: auto`; hidden tooltips still took up layout space | Every `.grid` defaults to `minmax(0, 1fr)`; tooltips use `display: none` until hover |
| Title column crushed in dashboard rows on mobile | Row menu had `row-start-1` with no column, so it took column 1 | Pinned it to column 2 |
| Timeline axis printed "m18"; radar ticks overlapped a label; sweep chart labels clipped; tied ratings hid each other | Layout details | Fixed individually |
| Regenerating always used Claude when it was available | No engine choice in the regenerate dialogs | Added "Use template (offline)" |
| The analytics service rejected the production preview origin | CORS allowlist covered only the dev server | Added `localhost:4173` |


---

## Technical decisions log

- **Ratings are always "higher is better" (0–10).** This keeps weighted sums and charts readable. Risk-type criteria are phrased so that lower risk earns a higher score.
- **Missing ratings count as 5/10 with ±5 uncertainty** instead of being dropped, so missing data widens the band rather than silently changing weights.
- **The template generator never rates user-defined options.** It only applies generic, labeled heuristics to archetypes such as "stay the course".
- **The AI contract lives in `supabase/functions/_shared/contract.ts`** and imports only `zod`, so Node, Deno and the browser share one schema.
- **Server-side refusal fallback** (`fallbacks: "default"`) is enabled on Claude calls. If the API still refuses, the app falls back to the template generator.
- **TypeScript is pinned to 6.0.** `typescript-eslint` does not support TypeScript 7 yet.
- **Effects always have block bodies.** See the QA log: an expression body can return a value that React treats as a cleanup function.
- **`cn()` merges Tailwind classes** so that component overrides are deterministic.
- **E2E tests use the template engine only** and intercept the AI endpoint for failure tests. They never spend API credit.
- **The analytics service is a separate FastAPI process** (`analytics/`), called from the React app over HTTP. Monte Carlo and sensitivity run in the browser, so they work without the service.
- **Gemini is the preferred production provider** (free tier, no required payment). The provider is chosen on the server from env vars; the browser only sees `provider` in the health response, for labels.
- **The Vercel function is a committed bundle** (`api/generate-scenarios.js`, built by `scripts/build-api.mjs` with npm packages external). This avoids depending on how Vercel compiles cross-directory TypeScript imports; CI fails if it is stale.
- **Abuse protection without auth:** same-origin POST only, JSON only, 200 kB cap, best-effort per-IP limit. A no-billing Gemini key bounds the worst case to free quota.
