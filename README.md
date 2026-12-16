# WHAT IF?

A decision-simulation workspace. You describe a real decision, and WHAT IF? turns it into three distinct scenarios. It scores them against your priorities with a transparent weighted model, then stress-tests the result with Monte Carlo simulation and sensitivity analysis. An optional analytics service trains simple statistical models on historical data you import and can feed their prediction intervals into a scenario.

It shows tradeoffs. It does not tell you what to do, and nothing in it is a prediction of what will happen.

## Quick start

Requirements: Node 24 (pinned in `package.json` `engines`; Node 22+ also works locally). Python 3.11 or later is needed only for the optional analytics service (developed on 3.14).

```bash
npm install
npm run dev          # http://localhost:5173
```

That's all you need. With no configuration, the app:

- saves simulations in your browser (localStorage),
- builds scenarios with the offline template generator,
- opens with two clearly labeled sample decisions.

Everything below is optional. To put the app online (Vercel, Render, Gemini, Add to Home Screen), see **[DEPLOYMENT.md](DEPLOYMENT.md)**.

**Live:** <https://what-if-sim-beryl.vercel.app>, with Gemini scenario generation. Pushes to `audit/fixes` deploy it automatically. Model training is not hosted there, and simulations are saved in each visitor's browser.

## Optional features

### AI scenario generation (Gemini or Claude)

Scenarios can be written by **Google Gemini** (preferred; free tier available) or **Claude** (`claude-opus-5-5`) through a server-side endpoint, `/api/generate-scenarios`. The browser never sees a key. `server/ai/provider.ts` picks the provider from server-side variables: Gemini when `GEMINI_API_KEY` is set, otherwise Claude. Set `AI_PROVIDER` to force one or the other.

**Gemini locally:** put `GEMINI_API_KEY=...` (and optionally `GEMINI_MODEL`) in `.env`, then restart `npm run dev`. The sidebar shows "Gemini connected". Use a key from a Google Cloud project without billing to stay on the free tier, and read the data-use notes in DEPLOYMENT.md.

**Claude locally:** give the dev server credentials in either of these ways:

```bash
ant auth login                    # browser sign-in to a Claude Console account (no key to manage)
# or put ANTHROPIC_API_KEY=... in .env (never prefix it with VITE_)
```

Then restart `npm run dev`. The sidebar shows "Claude connected". Each generation is a paid API call on that account.

> **If you use Claude Code:** if it warns that its own `/login` is expiring or has expired, run `/login` there first. Otherwise Claude Code may switch to the `ant auth login` credentials above and bill your conversation to that Console organization.

**In production on Vercel**, `api/generate-scenarios.js` serves the same endpoint (see DEPLOYMENT.md). It is bundled from `server/vercel/generate-scenarios.ts` by `npm run build:api`; rerun that and commit after changing `server/` or the shared contract. CI checks the bundle is current.

**Alternatively, Supabase:** deploy the Claude-only Edge Function in `supabase/functions/generate-scenarios` (`supabase functions deploy generate-scenarios`, `supabase secrets set ANTHROPIC_API_KEY=... AI_ALLOWED_ORIGINS=https://your-app`). It serves signed-in users only, with a per-user and per-IP hourly limit. The browser calls it when `VITE_SUPABASE_URL` is set, unless `VITE_AI_ENDPOINT` overrides the URL.

How the AI is used:

- One shared contract (`supabase/functions/_shared/contract.ts`) defines the request and response schemas and the prompts. The browser, the dev proxy, the Vercel function and the Edge Function all validate against it. Gemini receives the response schema as JSON Schema (`responseJsonSchema`).
- The system prompt forbids citations and statistics. It asks for ranges, `null` instead of guesses, and hypothetical language.
- Output is validated twice, then normalized. Out-of-range ratings are clamped, missing criteria are marked missing, and your own assumptions are kept verbatim. Every repair is shown as a warning.
- Claude requests opt into the API's server-side refusal fallback (`fallbacks: "default"`). If generation still fails for any reason (refusal or safety block, rate limit or exhausted free quota, timeout or network), the app uses the template generator and says so.
- Every regenerate dialog also offers **Use template (offline)**, so you can rebuild without an API call.
- Set `VITE_AI_DISABLED=true` to turn AI off entirely.

### Cloud sync with Supabase

1. Create a Supabase project. In the SQL editor, run the files in `supabase/migrations/` in order: `0001_simulations.sql` creates the `simulations` table with row-level security, so users only see their own rows; `0002_simulation_revision.sql` adds the `revision` column that stops two tabs or devices from silently overwriting each other. Saves fail until both have run.
2. Enable email (magic link) sign-in under Authentication.
3. In `.env`, set `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`.

Signed-in users' simulations are stored in Supabase. Settings → Storage can copy browser-saved simulations to your account.

### Predictive analytics service

A separate FastAPI service with scikit-learn and statsmodels. It handles CSV import with validation and provenance, then training, evaluation and prediction for regression, classification and forecasting models.

```bash
cd analytics
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
.venv/bin/uvicorn app.main:app --reload --port 8000     # API docs: http://localhost:8000/docs
```

Open **Predictive analytics** in the app. If the service isn't running, the page shows these instructions instead. See [analytics/README.md](analytics/README.md) for endpoints and details.

## Environment variables

All are optional. Copy `.env.example` to `.env`.

| Variable | Where it's used | Purpose |
|---|---|---|
| `GEMINI_API_KEY`, `GEMINI_MODEL` | Server only (dev proxy, Vercel function) | Gemini credentials and optional model |
| `AI_PROVIDER` | Server only | `gemini` or `anthropic`; unset picks Gemini when its key is set |
| `ANTHROPIC_API_KEY` | Server only | Claude credentials. Locally, leave it empty to use `ant auth login`. |
| `AI_ALLOWED_ORIGINS`, `AI_RATE_LIMIT_PER_HOUR` | Vercel function | Extra origins allowed to POST; per-IP hourly limit (default 20) |
| `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` | Browser | Turn on sign-in, cloud storage and the Edge Function endpoint |
| `VITE_AI_ENDPOINT` | Browser | Override the scenario-generation URL |
| `VITE_AI_DISABLED` | Browser | `true` forces the template generator |
| `VITE_ANALYTICS_URL` | Browser | Analytics service URL (`http://localhost:8000` in development; none in production builds unless set) |
| `ANALYTICS_DATA_DIR`, `ANALYTICS_CORS_ORIGINS` | Analytics service | Storage location and extra CORS origins |
| `ANALYTICS_CORS_ORIGIN_REGEX`, `ANALYTICS_CORS_INCLUDE_LOCALHOST`, `ANALYTICS_ENFORCE_ORIGIN`, `ANALYTICS_EPHEMERAL_STORAGE` | Analytics service | Production CORS and write protection; see DEPLOYMENT.md |

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Dev server with the AI proxy (Gemini or Claude) |
| `npm run build` | Type-check and build for production in `dist/` |
| `npm run build:api` | Bundle `server/vercel/*.ts` into `api/*.js` (the Vercel function) |
| `npm run check:api` | Fail if `api/*.js` is out of date |
| `npm run check:secrets` | Scan `dist/` and `api/` for anything that looks like a secret |
| `npm run preview` | Serve the production build on port 4173 |
| `npm run check` | Type-check, lint and run unit tests |
| `npm test` | Unit tests (Vitest): scoring, template generator, normalizer, Monte Carlo, sensitivity, regeneration |
| `npm run e2e` | Browser tests (Playwright). Start `npm run dev` and the analytics service first. |
| `npm run e2e:prod` | Production-build checks against `vite preview` on port 4173 (see `e2e/production.mjs` for how to build) |
| `cd analytics && .venv/bin/python -m pytest -q` | Analytics service tests |

The browser tests:

- `e2e/smoke.mjs` visits every page and simulation tab at 375, 768 and 1440 px. It fails on console errors, uncaught exceptions or horizontal overflow, and saves screenshots to `e2e/artifacts/`.
- `e2e/workflow.mjs` runs the main workflow:
  - create a simulation, rename it and reload;
  - add an assumption and regenerate;
  - change weights, run Monte Carlo and sensitivity;
  - duplicate and delete;
  - import a CSV, train a model, predict, link the prediction to a scenario, and evaluate the model;
  - train a classifier and use its probability as a rating, and train a forecast and use one period as a duration.
  It uses only the template engine and cleans up the datasets it uploads.
- `e2e/failures.mjs` checks three failures: the analytics service offline, the AI endpoint returning errors, and corrupt local storage.
- `e2e/production.mjs` runs against a production build with no backend: PWA manifest and icons, creating and reloading a simulation on an iPhone-sized touch viewport (16 px fields, no overflow), and the analytics "waking up" and temporary-storage states.

To use an already-installed Chromium instead of Playwright's download, set `CHROMIUM_PATH=/path/to/chrome`.

### Continuous integration

`.github/workflows/ci.yml` runs on pushes to `main`, `build/**` and `deploy/**`, and on pull requests. It has three jobs:

- **frontend:** type-check, lint, unit tests, function-bundle freshness, production build and secret scan.
- **analytics:** the pytest suite.
- **e2e:** starts the analytics service and the dev server, then runs the smoke, workflow and failure-mode suites in headless Chromium. It then builds two production bundles, serves them with `vite preview`, and runs the smoke suite and `e2e/production.mjs` against them. Screenshots and server logs are uploaded as the `e2e-artifacts` artifact.

CI is given no AI credentials, and the tests never call a model.

## How it works

### Scoring

Each scenario is rated 0–10 on each criterion, and higher is always better for you. For example, a low-risk path scores high on Risk. Criterion importances are normalized into shares:

```
score = Σ share_c × rating_c × 10        (0–100)
```

- **Uncertainty bands** come from each rating's stated confidence (±1, ±2 or ±3).
- **A missing rating** counts as 5 ± 5, so missing data widens the range instead of silently disappearing.
- **The Scoring tab** shows every cell of the calculation. It also lists the exact weight at which the leader would change, and head-to-head point differences.

### Monte Carlo

- **Uncertain variables.** Each rating is drawn from Triangular(r − δ, r, r + δ), clipped to 0–10. A missing rating is drawn from Uniform(0, 10). Cost and duration ranges are Triangular. Weights can also vary by ±p%.
- **Editing.** You can change any variable's distribution (normal, uniform, triangular or fixed) and its parameters.
- **Engine.** A seeded PRNG (mulberry32) makes runs reproducible. The same seed and settings always give the same results.
- **Outputs.** P10, median and P90 per scenario, score histograms, the probability of ranking first, and baseline-versus-alternative difference distributions.

### Sensitivity

- **Variable importance.** Spearman rank correlation between each input and the outcome, across all trials.
- **Tornado chart.** One-at-a-time swings from P10 to P90, with everything else held at its median.
- **Weight sweep.** Shows where scenario lines cross as one criterion's importance moves from 0 to 100.

### Predictive models

- **Leakage-safe preparation.** Preprocessing is fit on training rows only. With a time column, the split is chronological.
- **Honest evaluation.** Settings are chosen on a validation set. The test set is scored once and compared with a naive baseline.
- **Prediction intervals.** 80% and 95% intervals use split-conformal residuals.
- **Versioning.** Each training run of the same name creates a new version.
- **Linking to decisions.** Every value a model sets is labeled with the model's name, version, verdict and data provenance. Each scenario's page links to the models page.
  - A **regression prediction**, or **one period of a forecast**, can set a scenario's cost or duration. The range shows the model's 95% interval (or its 80% interval). In Monte Carlo it draws from the model's own percentiles: P10 and P90 from the 80% interval, P2.5 and P97.5 from the 95% interval, and the point value as the median. The points are joined by straight lines and kept at 0 or above, so a skewed or heavy-tailed interval keeps its shape instead of being replaced by a fitted Normal. The unit must match or be confirmed.
  - A **classification** can set one scenario's rating on one criterion, from the probability of a class you choose: 10 × p when that class is a good outcome, 10 × (1 − p) when it is a bad one. Confidence is low, or medium if the model beat its baseline on real data. It is never high, because the probabilities have no interval and may be miscalibrated. Cost and duration criteria can't be set this way, because they are calculated from the estimates.

## Data integrity

Every value carries a provenance label:

| Label | Meaning |
|---|---|
| You | Entered or edited by you |
| AI estimate | Generated by Claude. Hypothetical and unverified. |
| Template | Assembled offline from your inputs only |
| Calculated | Output of the scoring or simulation engines |
| Verified | An assumption you confirmed against a source you cite |
| Sample | Illustrative content in the bundled examples |
| Model | A prediction from a model you trained, with its data provenance |

Further safeguards:

- **The template generator never rates your own options.** It doesn't know how good they are, so those ratings stay "missing" until you or Claude fill them in.
- **Synthetic data is always labeled.** The bundled datasets are generated, not historical. Metrics on them describe fit to generated data, not real-world accuracy, and the UI says so wherever they appear. A synthetic sample cannot be re-uploaded as "real".
- **Real-world accuracy has one source.** Only "Evaluate against observed outcomes", run on a real dataset, provides evidence of it.

Your saved work is protected too:

- **No silent overwrites.** Every save carries a revision number. If another tab or device changed or deleted a simulation since this tab loaded it, the save is refused and a banner asks which version to keep. Tabs that have no unsaved edits pick up each other's changes live.
- **Save failures stay visible.** A failed save (for example, browser storage is full) keeps a banner on every page until it succeeds, and closing the page with unsaved edits asks for confirmation first.
- **Nothing unreadable is deleted.** Stored simulations are validated when loaded. Entries that fail validation are moved aside (Settings lets you download or discard them), and entries saved by a newer version of the app are kept untouched.

## Project layout

```
src/
  engine/           scoring, template generator, normalizer, Monte Carlo, sensitivity (pure TS, unit-tested)
  features/         pages: landing, dashboard, wizard, simulation workspace tabs, analytics, settings
  components/       UI primitives and charts (Recharts and HTML/SVG)
  services/         storage (local and Supabase), AI client, analytics client
  state/            providers for simulations, auth and AI status
supabase/
  functions/        Edge Function and the shared AI contract
  migrations/       SQL for the simulations table and RLS
server/             AI providers (Gemini, Claude), the dev-server proxy, and the Vercel function source
api/                Generated Vercel function bundle (npm run build:api)
public/             Favicon, PWA manifest and Home Screen icons
scripts/            Function bundler, secret scan, icon renderer
analytics/          FastAPI service, sample data and pytest suite
e2e/                Playwright smoke, workflow and failure tests
```

## Known limitations

- **Partly tested against live services.** The Vercel deployment and Gemini generation are live and were checked end to end on 2026-12-15 (see DEPLOYMENT.md). Live Claude generation, the Render analytics deployment, the Edge Function, and Supabase sign-in and sync were implemented but have not been exercised against real services.
- **Scores are only as good as their inputs.** They reflect the ratings and priorities shown, nothing more. Monte Carlo percentages describe the uncertainty you specified, not real-world odds.
- **Sensitivity is a screening tool.** Rank correlation captures monotonic effects of independently drawn inputs. It is not a causal estimate.
- **Simple modeling.** The analytics service uses a small hyperparameter grid without cross-validation. Forecasting is univariate. Conformal intervals have a fixed width. Classification probabilities are not calibrated.
- **Local, single-instance storage.** The analytics service stores data on local disk. Never load model files from an untrusted source, because they are joblib pickles.
- **No sync between browsers.** Browser storage is per browser and per device (on iPhone, the Home Screen app and Safari are separate). Use Supabase to sync.
- **Known issues.** See [PRODUCT_AUDIT.md](PRODUCT_AUDIT.md) for the audit findings and their priorities.

See [BUILD_PLAN.md](BUILD_PLAN.md) for the task list, statuses, QA log and decisions.
