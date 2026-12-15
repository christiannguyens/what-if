# WHAT IF?

A decision-simulation workspace. You describe a real decision, and WHAT IF? turns it into three distinct scenarios. It scores them against your priorities with a transparent weighted model, then stress-tests the result with Monte Carlo simulation and sensitivity analysis. An optional analytics service trains simple statistical models on historical data you import and can feed their prediction intervals into a scenario.

It shows tradeoffs. It does not tell you what to do, and nothing in it is a prediction of what will happen.

## Quick start

Requirements: Node 20.19+ or 22.12+ (developed on Node 24). Python 3.11 or later is needed only for the optional analytics service (developed on 3.14).

```bash
npm install
npm run dev          # http://localhost:5173
```

That's all you need. With no configuration, the app:

- saves simulations in your browser (localStorage),
- builds scenarios with the offline template generator,
- opens with two clearly labeled sample decisions.

Everything below is optional.

## Optional features

### Claude scenario generation

Scenarios can be written by Claude (`claude-opus-5-5`) through a server-side proxy. The browser never sees a key.

**Locally**, the Vite dev server serves `/api/generate-scenarios`. Give it credentials in either of these ways:

```bash
ant auth login                    # browser sign-in to a Claude Console account (no key to manage)
# or put ANTHROPIC_API_KEY=... in .env (never prefix it with VITE_)
```

Then restart `npm run dev`. The sidebar shows "Claude connected" when credentials are found. Each generation is a paid API call on that account.

> **If you use Claude Code:** if it warns that its own `/login` is expiring or has expired, run `/login` there first. Otherwise Claude Code may switch to the `ant auth login` credentials above and bill your conversation to that Console organization.

**In production**, deploy the Supabase Edge Function in `supabase/functions/generate-scenarios`:

```bash
supabase functions deploy generate-scenarios
supabase secrets set ANTHROPIC_API_KEY=...
```

The browser calls it automatically when `VITE_SUPABASE_URL` is set. Set `VITE_AI_ENDPOINT` to use a different URL.

How the AI is used:

- One shared contract (`supabase/functions/_shared/contract.ts`) defines the request and response schemas and the prompts. The browser, the dev proxy and the Edge Function all validate against it.
- The system prompt forbids citations and statistics. It asks for ranges, `null` instead of guesses, and hypothetical language.
- Output is validated twice, then normalized. Out-of-range ratings are clamped, missing criteria are marked missing, and your own assumptions are kept verbatim. Every repair is shown as a warning.
- Requests opt into the API's server-side refusal fallback (`fallbacks: "default"`). If generation still fails for any reason (refusal, rate limit, timeout or network), the app uses the template generator and says so.
- Every regenerate dialog also offers **Use template (offline)**, so you can rebuild without an API call.
- Set `VITE_AI_DISABLED=true` to turn AI off entirely.

### Cloud sync with Supabase

1. Create a Supabase project. In the SQL editor, run `supabase/migrations/0001_simulations.sql`. It creates the `simulations` table with row-level security, so users only see their own rows.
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
| `ANTHROPIC_API_KEY` | Dev server only | Claude credentials for the local proxy. Leave it empty to use `ant auth login`. |
| `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` | Browser | Turn on sign-in, cloud storage and the Edge Function endpoint |
| `VITE_AI_ENDPOINT` | Browser | Override the scenario-generation URL |
| `VITE_AI_DISABLED` | Browser | `true` forces the template generator |
| `VITE_ANALYTICS_URL` | Browser | Analytics service URL (default `http://localhost:8000`) |
| `ANALYTICS_DATA_DIR`, `ANALYTICS_CORS_ORIGINS` | Analytics service | Storage location and extra CORS origins |

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Dev server with the Claude proxy |
| `npm run build` | Type-check and build for production in `dist/` |
| `npm run preview` | Serve the production build on port 4173 |
| `npm run check` | Type-check, lint and run unit tests |
| `npm test` | Unit tests (Vitest): scoring, template generator, normalizer, Monte Carlo, sensitivity, regeneration |
| `npm run e2e` | Browser tests (Playwright). Start `npm run dev` and the analytics service first. |
| `cd analytics && .venv/bin/python -m pytest -q` | Analytics service tests |

The browser tests:

- `e2e/smoke.mjs` visits every page and simulation tab at 375, 768 and 1440 px. It fails on console errors, uncaught exceptions or horizontal overflow, and saves screenshots to `e2e/artifacts/`.
- `e2e/workflow.mjs` runs the main workflow:
  - create a simulation, rename it and reload;
  - add an assumption and regenerate;
  - change weights, run Monte Carlo and sensitivity;
  - duplicate and delete;
  - import a CSV, train a model, predict, link the prediction to a scenario, and evaluate the model.
  It uses only the template engine and cleans up the dataset it uploads.
- `e2e/failures.mjs` checks three failures: the analytics service offline, the AI endpoint returning errors, and corrupt local storage.

To use an already-installed Chromium instead of Playwright's download, set `CHROMIUM_PATH=/path/to/chrome`.

### Continuous integration

`.github/workflows/ci.yml` runs on pushes to `main` and `build/**`, and on pull requests. It has three jobs:

- **frontend:** type-check, lint, unit tests and production build.
- **analytics:** the pytest suite.
- **e2e:** starts the analytics service and the dev server, then runs the smoke, workflow and failure-mode suites in headless Chromium. Screenshots and server logs are uploaded as the `e2e-artifacts` artifact.

CI is given no Anthropic credentials, and the tests never call Claude.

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
- **Linking to scenarios.** A regression prediction can set a scenario's cost or duration. In Monte Carlo it becomes Normal(prediction, σ derived from the 80% interval), labeled with the model name, version and data provenance.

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
server/             Vite dev-server proxy for Claude
analytics/          FastAPI service, sample data and pytest suite
e2e/                Playwright smoke, workflow and failure tests
```

## Known limitations

- **Untested against live services.** Live Claude generation, the deployed Edge Function, and Supabase sign-in and sync were implemented but never exercised against real services during development. See BUILD_PLAN.md.
- **Scores are only as good as their inputs.** They reflect the ratings and priorities shown, nothing more. Monte Carlo percentages describe the uncertainty you specified, not real-world odds.
- **Sensitivity is a screening tool.** Rank correlation captures monotonic effects of independently drawn inputs. It is not a causal estimate.
- **Simple modeling.** The analytics service uses a small hyperparameter grid without cross-validation. Forecasting is univariate. Conformal intervals have a fixed width. Classification probabilities are not calibrated.
- **Local, single-instance storage.** The analytics service stores data on local disk. Never load model files from an untrusted source, because they are joblib pickles.
- **No sync between browsers.** Browser storage is per browser and per device. Use Supabase to sync.

See [BUILD_PLAN.md](BUILD_PLAN.md) for the task list, statuses, QA log and decisions.
