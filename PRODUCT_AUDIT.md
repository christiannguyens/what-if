# WHAT IF? — Product audit

- **Audited:** commit `66f21b2` on branch `build/mvp`, 2026-12-15.
- **Scope:** product functionality, the maths behind scoring and simulation, predictive analytics, UX, and architecture, reliability and security.
- **Changes:** none. The audit was read-only. Experiments ran in scratch directories, against copies of the app and its data.
- **Fixes:** made afterwards on branch `audit/fixes` (not merged). See [section 8, Fix status](#8-fix-status).

**Severity scale**

| Severity | Meaning |
|---|---|
| **Critical** | Gives users a wrong or misleading answer on the main path, or can cost the owner money once deployed. Fix before anyone else uses the app. |
| **High** | Wrong or misleading in common cases, loses data, or blocks deployment. |
| **Medium** | Wrong in edge cases, a hidden assumption, or a reliability or security gap with limited impact. |
| **Low** | Polish, minor inaccuracy, or hardening. |

Every finding has an ID, used in the recommendations:

| Prefix | Area |
|---|---|
| M | Maths |
| A | Analytics |
| T | Technical / reliability |
| U | UX |
| S | Security |

Each finding is marked **verified** (reproduced by running code) or **code** (found by reading the code, not reproduced).

---

## 1. Overall assessment

WHAT IF? is a working, well-tested MVP with an honest tone. You can:
- describe a decision;
- generate three scenarios, with Claude or with the offline template;
- weight criteria;
- run Monte Carlo and sensitivity analysis;
- train simple predictive models on CSV data.

The app labels where each number comes from and states its limitations. 30 unit tests, 41 analytics tests and three browser suites pass. No secrets are in the repository or the client bundle.

**The engines are correct.** We checked:
- the score formula;
- the probability distributions;
- the random number generator;
- the Spearman correlation;
- the conformal prediction intervals;
- the metric definitions.

The flip-point formula was exact in 36,471 tests.

**What the app concludes from those engines is less reliable.** Five problems mislead users:

1. **The offline template ranks its own generic alternatives above the user's real options.** A scenario with no ratings scores 50 by default.
2. **"Too close to call" fires almost every time.** It fired on 299 of 300 test cases, even where Monte Carlo gives one option a 97.9% chance of winning.
3. **Cost and duration do not affect the score.** They are simulated and displayed, but they never enter the score.
4. **Analytics says "Beats baseline" on pure noise 20–40% of the time.** With duplicate rows in the data, noise gets a held-out R² of 0.76.
5. **The app is not ready to deploy.** It has:
   - no SPA fallback;
   - a hard-coded `localhost` default for the analytics service;
   - no AI endpoint in production builds;
   - an AI endpoint that, once deployed, anyone can call at the owner's expense.

None of these needs a rewrite. Most are fixed by changing one function, plus a test.

---

## 2. Features that work

All of the following were verified in the browser at 375, 768 and 1440 px wide, unless marked otherwise.

| Area | What works |
|---|---|
| **Decision wizard** | <ul><li>Title, category, situation, up to 3 options, goals, constraints, and default plus custom criteria.</li><li>Validation, and a choice between the AI and template engines.</li></ul> |
| **Scenario generation (Claude)** | <ul><li>Structured output validated on the server and again in the browser.</li><li>Ratings clamped to the 0–10 scale, and missing criteria marked.</li><li>Server-side refusal fallback.</li><li>Every failure falls back to the template with a visible warning (failure test suite).</li><li>User-written assumptions are kept when a scenario is regenerated (unit tests).</li></ul> |
| **Template engine** | Works offline. Clearly labelled as generic. |
| **Scoring** | <ul><li>Weighted sum of share × rating × 10.</li><li>Weights renormalised; ties split.</li><li>Flip points exact.</li></ul> |
| **Monte Carlo** | <ul><li>Seeded and reproducible, using the mulberry32 generator.</li><li>Triangular, uniform and normal distributions.</li><li>Type-7 quantiles; Acklam's inverse normal CDF, accurate to 1.6e-9.</li><li>Choose a new seed, or override any variable.</li></ul> |
| **Sensitivity** | <ul><li>Spearman correlations, matching scipy, including ties.</li><li>Tornado chart.</li><li>Weight sweep.</li><li>Flip points.</li></ul> |
| **Persistence** | <ul><li>localStorage with a 500 ms debounce, flushed on reload (verified).</li><li>Duplicating a simulation remaps all its IDs.</li><li>Sample simulations are seeded once.</li><li>A Supabase schema with correct row-level security policies (code).</li></ul> |
| **Analytics service** | <ul><li>Regression, classification and forecasting with 11 algorithms.</li><li>Preprocessing fitted on the training split only.</li><li>Chronological and stratified splits.</li><li>Test set scored once.</li><li>Split-conformal intervals with nominal average coverage (0.805 / 0.956 against targets of 0.80 / 0.95).</li><li>Leakage check for exact copies of the target.</li><li>Path-traversal-safe IDs.</li><li>Upload limits.</li><li>Versioned models.</li></ul> |
| **Provenance and honesty** | <ul><li>Every number carries a source badge: AI, template, user, model, or synthetic.</li><li>Synthetic data is labelled.</li><li>Caveats are stated, and "hypothetical, not a prediction" is repeated throughout.</li></ul> |
| **Error and empty states** | <ul><li>Analytics offline, AI failure and corrupt storage each show a clear message instead of crashing (failure test suite).</li><li>Empty states guide the user.</li></ul> |
| **Responsive layout** | No horizontal overflow and no console errors on any route or tab at 375, 768 or 1440 px (smoke test suite). |
| **CI** | GitHub Actions runs type checking, lint, unit tests, the build, pytest and all three browser suites. It has not run on GitHub yet, because the repo has no remote. |

---

## 3. Features that are incomplete

| ID | Feature | State | Severity |
|---|---|---|---|
| T1 | **Production AI endpoint** | <ul><li>A production build without Supabase has no AI endpoint: `resolveEndpoint` returns `null` outside dev.</li><li>The Supabase Edge Function has never been deployed, or compiled under Deno.</li></ul> | High |
| T2 | **Deployment configuration** | <ul><li>No SPA fallback, so deep links and the magic-link landing page return 404 on static hosts.</li><li>No PWA manifest.</li><li>No hosting config for the analytics service.</li><li>The analytics URL defaults to `http://localhost:8000` in production.</li></ul> | High |
| T3 | **Supabase sync** | <ul><li>Code complete, but never run against a real project.</li><li>Its race conditions (T9, T11) are unverified.</li><li>Redirect and site URL setup is not documented.</li></ul> | Medium |
| U1 | **Export and share** | You cannot export a simulation as PDF, CSV or JSON, or share a link. | Medium |
| U2 | **Undo or version history** | "Regenerate all" replaces every scenario and resets Monte Carlo overrides, with no way back. | Medium |
| U3 | **Inputs → scenarios propagation** | After you edit the inputs:<ul><li>new criteria silently become "missing", which scores 5 ± 5;</li><li>renamed options leave stale names in the scenarios.</li></ul>Only a full regeneration fixes this. | Medium |
| A1 | **Analytics ↔ decisions** | <ul><li>Only a regression model's prediction can be pushed into a scenario, and only into cost or duration.</li><li>Classification and forecast results cannot be used in a decision.</li><li>The link is hidden inside the Predict panel.</li></ul> | Low |
| T4 | **Tests for persistence and auth** | No tests for:<ul><li>the repositories;</li><li>the provider's debounce, flush and multi-tab behaviour;</li><li>`AuthProvider`;</li><li>the AI handlers with a mocked client;</li><li>the row-level security policies.</li></ul>End-to-end tests only run against the dev server. | Medium |

---

## 4. Mathematical or technical problems

### 4a. Scoring and simulation maths

| ID | Severity | Problem | Evidence | Fix |
|---|---|---|---|---|
| M1 | **Critical** | **The template ranks its own archetypes above the user's options.** The generated archetypes get heuristic ratings, while the user's own options get `null`, which is imputed as 50. If every rating is missing, the leader is simply slot A. | **verified**<ul><li>"Stay the course" scored 61.0 and "Hybrid" 55.2; the user's real option scored 50.</li><li>`templateGenerator.ts:80-90`</li></ul> | <ul><li>Don't name a leader, a win probability or flip points while rating coverage is low.</li><li>Rate every scenario symmetrically, or none.</li><li>Show "rate these to compare" instead.</li></ul> |
| M2 | **High** | **"Too close to call" fires almost always.** The band treats the two options' rating errors as perfectly correlated. | **verified**<ul><li>Fired in 299 of 300 random cases.</li><li>The built-in sample is flagged even though Monte Carlo gives it a 97.9% chance of winning.</li></ul> | Base the flag on the Monte Carlo win probability, or use a quadrature (root-sum-square) band. |
| M3 | **High** | **The "plausible range" band is not an interval, and it contradicts Monte Carlo.** | **verified** The deterministic upper end, 99, is above the Monte Carlo P90 of 93.2. | Replace it with Monte Carlo quantiles, or relabel it as "best/worst case if every rating is at its extreme". |
| M4 | **High** | **Cost and duration never affect the score.** They are simulated, but `scoresAt` uses only weights and ratings. Yet the text in the variable editor and the toast after linking a model both imply that they matter. | **code**, `scoring.ts`, editor text | <ul><li>Either map cost and time into the score through an explicit, user-visible criterion,</li><li>or say plainly that they are shown alongside the score, not inside it.</li></ul> |
| M5 | **High** | **The flip and "most sensitive" messages can be wrong.** | **verified**<ul><li>Flip messages name the wrong new leader in 18% of cases, because only pairs of options are compared.</li><li>"Most sensitive" is not globally sorted (861 cases).</li><li>A single-criterion "finding" is produced that isn't real.</li><li>Flips within 0.5 points are suppressed.</li></ul> | <ul><li>Recompute the full ranking at each flip point.</li><li>Sort across all criteria.</li><li>Drop findings that compare an option with itself.</li></ul> |
| M6 | Medium | **The bounded Normal distribution is clipped, not truncated.** `mean()` and `variance()` ignore the bounds. | **verified**<ul><li>30.8% of the probability lands exactly on the bound of 10.</li><li>19.6% of simulated costs are exactly 0.</li></ul> | Truncate by resampling or by inverse CDF. Report the moments of the truncated distribution. |
| M7 | Medium | **Ratings near 0 or 10 are pulled toward the middle.** A rating of 10 with medium confidence becomes Triangular(8, 10, 10), whose mean is 9.33. | **verified** | Shift the range so its mode or mean stays at the stated rating, or document the bias. |
| M8 | Medium | **All rating errors are treated as independent.** This overstates the uncertainty in the difference between options, and the assumption is not disclosed. | **code** | Disclose it. Optionally, add a shared "my ratings are optimistic" factor. |
| M9 | Medium | **Missing information is replaced by invented spreads.** | **code**<ul><li>A one-sided cost or time range becomes a fixed value.</li><li>A template duration becomes a made-up distribution over 12 months.</li><li>The status quo gets Triangular(0, 6, 12).</li></ul> | Leave unknown values unknown and exclude them from the simulation. Label any default range as a default. |
| M10 | Medium | **The tornado chart ignores variable bounds, and the editor accepts overrides outside the valid range.** | **verified** | Clamp the swings to the bounds, and validate overrides in the editor. |
| M11 | Medium | **The sensitivity ranking overstates how complete it is.** The "% of variation explained" figure is normalised to 100%. The \|ρ\| ≥ 0.02 filter is below the noise floor, so unrelated variables are listed. | **verified** | Show raw ρ² values. Use a noise threshold of about 2/√n. |
| M12 | Medium | **Linking a model can distort its interval.** The link dialog overwrites low/high with the 80% interval. After a reset, the Triangular distribution treats those values as hard limits. `round2` can round σ down to 0. | **code** | Store the model's distribution separately from the user's range. Round only for display. |
| M13 | Low | **Small presentation issues.** | **code**<ul><li>"Better in" counts ties as 0%, while win rates count them as 50/50.</li><li>Shares are shown to 0.1%, more precision than the data supports.</li><li>"Probability of ranking first" is a confusing name.</li></ul> | Handle ties the same way everywhere, round shares, and rename the label. |
| M14 | Low | **Changing one input reshuffles every random draw.** This makes before/after comparisons noisy. | **code** | Use a separate random stream for each variable. |
| M15 | Low | **Minor issues.** | **code**<ul><li>Weight perturbation near 100 is lopsided.</li><li>Seeds can collide.</li><li>The tornado's "median" label is wrong.</li><li>Flip text is off by one.</li><li>The default spreads are not documented.</li></ul> | Fix each one individually. |

### 4b. Predictive analytics

| ID | Severity | Problem | Evidence | Fix |
|---|---|---|---|---|
| A2 | **Critical** | **Duplicate rows leak between the training and test sets.** The model record gives no warning. | **verified** On pure noise with each row repeated 3 times:<ul><li>random forest scored a test R² of 0.763, and gradient boosting 0.739;</li><li>both were labelled "Beats baseline".</li></ul>`splits.py:78-86` | Deduplicate the (features, target) rows before splitting, or split by group. Report the duplicate count in the model's warnings. |
| A3 | **High** | **The "Beats baseline" badge has no uncertainty.** It is a point comparison on as few as 5 test rows. | **verified** Labelled "beats baseline" on pure noise:<ul><li>regression: 20–40% of the time;</li><li>classification: 20–33% of the time.</li></ul> | Use a paired bootstrap confidence interval with three outcomes: better, inconclusive or worse. |
| A4 | **High** | **"Use in a scenario" ignores units and currency.** The currency label comes from scenario 0, not the selected scenario. The target is assumed to be in months. | **code** `ModelsPanel.tsx:365-368, 407` | <ul><li>Record the target's unit when the model is trained.</li><li>Require units to match.</li><li>Carry warnings into the scenario note.</li></ul> |
| A5 | **High** | **The check that stops synthetic data being uploaded as "real" only matches exact bytes.** | **verified** Each of these was accepted as "real":<ul><li>a trailing newline;</li><li>CRLF line endings;</li><li>one row removed;</li><li>a renamed column.</li></ul> | Fingerprint each row by its values and flag high overlap. |
| A6 | **High** | **In-sample evaluation is detected only by an exact SHA-256 match.** | **verified** The training data with CRLF line endings scored R² 0.806 and was presented as real-world evidence. | Compare row hashes and exclude overlapping rows. |
| A7 | **High** | **Unseen category values at prediction time are ignored without a warning.** Category codes that look numeric are sent as numbers. | **verified** "sumer" and "Summer" gave the same prediction, with no warning. | Store each feature's known categories. Warn on, or reject, unseen values. Use the feature types in the form. |
| A8 | Medium | **"Evaluate" gives scores even when a feature is unusable or the target is on a different scale.** | **verified** R² of 0.409 with one feature 100% imputed. | Refuse, or flag, when a feature is more than 20% imputed. Add schema checks and checks for distribution shift. |
| A9 | Medium | **Conformal intervals are presented as if they apply to each case. They only hold on average.** The Normal distribution fitted from the 80% interval also understates the tails. | **verified**<ul><li>Coverage was 1.00 at low x but 0.57 at high x.</li><li>The fitted Normal's 95% half-width is 1289, against 1440 from the actual interval.</li></ul> | Pass the empirical quantiles to Monte Carlo. Say "on average" in the UI. |
| A10 | Medium | **The classification verdict uses accuracy.** On imbalanced data, a real improvement reads as a failure. | **verified** Log loss improved from 0.189 to 0.102, yet the badge said "Does not beat". | Base the verdict on log loss or the Brier score. |
| A11 | Medium | **ETS and ARIMA ignore seasonality unless you enter a period.** | **verified** MAE was 14.0 with no period, against 4.3 with a period of 12. | Infer the default period from the data's frequency. |
| A12 | Medium | **Forecast intervals undercover after model selection.** | **verified** 0.71–0.74 actual coverage against a nominal 0.80. | Evaluate from rolling origins, and calibrate the intervals on those results. |
| A13 | Medium | **Ambiguous day/month dates are parsed row by row.** | **verified** 01/02 was read as 2 January and 13/02 as 13 February, in the same column. | Infer one date format per column, and warn when it is ambiguous. |
| A14 | Medium | **Models scored on different test splits are ranked side by side.** The metrics have no confidence intervals. | **code** | Store the split for each dataset. Only compare models that used the same split. |
| A15 | Low | **The leakage check misses some cases.** | **verified** It does not catch a multiclass target that has been re-encoded, or a rank transform. | Add a check that trains a model on a single feature. |
| A16 | Low | **Numbers in local formats silently become categories.** | **verified** "1,5", "1,200" and "$1200" are all treated as categorical. | Detect the decimal separator and currency symbols, or warn. |
| A17 | Low | **Version numbers are reused after a deletion, and model families mix tasks.** | **verified** | Use a persistent counter for each family. |
| A18 | Low | **UI gaps in the analytics panels.** | **code**<ul><li>The seasonal-naïve baseline is hidden, yet the badge uses it.</li><li>Coverage is shown without the level it should reach.</li><li>MAPE silently drops rows where the actual value is zero.</li><li>Probabilities are shown without any calibration caveat.</li></ul> | Show the missing context next to each value. |
| A19 | Low | **The training form has awkward defaults.** | **verified**<ul><li>Continuous features where every value is unique are dropped.</li><li>Boolean columns are offered as regression targets.</li><li>An integer year can't be picked as the time column.</li></ul> | Fix the column filters. |

### 4c. Architecture and reliability

| ID | Severity | Problem | Evidence | Fix |
|---|---|---|---|---|
| T5 | **High** | **Two tabs on the same simulation silently overwrite each other, and a deleted simulation can come back.** | **verified** with Playwright. | <ul><li>Listen for the `storage` event.</li><li>Check a revision number before saving.</li><li>Treat a simulation missing from storage as deleted.</li></ul> |
| T6 | **High** | **In Supabase mode, every auth event (including the hourly token refresh) reloads all simulations while saves are still pending.** | **code** `useMemo(..., [user])` | Key the reload on `user?.id`. |
| T7 | Medium | **The AI health check reports "available" with no credentials.** As a result:<ul><li>the sidebar says "Claude connected";</li><li>the wizard defaults to AI;</li><li>every request then falls back to the template.</li></ul> | **verified** | Make one cached, free `models.retrieve` call, and report its result. |
| T8 | Medium | **Stored data is never validated or migrated.** A malformed entry crashes the app on every load. A future `schemaVersion` entry is deleted silently. "Delete all" fails when the stored data is corrupt. | **verified** | <ul><li>Validate each entry with Zod.</li><li>Quarantine invalid entries.</li><li>Add a migration step.</li><li>Make "Delete all" call `removeItem` directly.</li></ul> |
| T9 | Medium | **Race conditions during generation.** | **code**<ul><li>Edits made while a regeneration is running are discarded.</li><li>Leaving the wizard does not abort generation, and it then navigates you back.</li><li>`saveState` sticks at "saving" if the simulation was deleted meanwhile.</li></ul> | <ul><li>Lock editing during generation.</li><li>Use an `AbortController`.</li><li>Ignore updates for unknown IDs.</li></ul> |
| T10 | Medium | **Save errors are easy to miss and lose edits.** "Not saved" appears only on the simulation page, and a later successful save clears it. | **verified** with localStorage full. | <ul><li>Keep the error state per simulation.</li><li>Show a persistent banner.</li><li>Warn on `beforeunload`.</li></ul> |
| T11 | Medium | **Supabase saves can arrive out of order.** The flush on unload is fire-and-forget, and it is skipped on iOS because there is no `visibilitychange` or `pagehide` listener. | **code** | <ul><li>Serialize saves.</li><li>Add a revision column.</li><li>Flush with `keepalive` on `visibilitychange`.</li></ul> |
| T12 | Medium | **The Edge Function has never been compiled under Deno.** The SDK versions in the Deno and Node configs can drift apart. | **code** | Add `deno check` to CI. Pin both to the same version. |
| T13 | Medium | **Python dependencies are not pinned, and saved model pickles depend on the scikit-learn version.** | **code** | Add a lock file. Check library versions when loading a model. |
| T14 | Medium | **Training resources are unbounded.** | **verified** A random forest on 50k rows took 11.5 s and produced a 74 MB file. The server keeps training after the client times out. | Add a job queue, a time limit per job, and storage quotas. |
| T15 | Low | **Persistence edge cases.** | **code**<ul><li>"Restore samples" adds duplicates.</li><li>"Delete all" doesn't cancel pending saves.</li><li>A Supabase delete blocked by RLS still reports success.</li><li>The "copy local to cloud" step fails when the same browser is shared by two users.</li></ul> | Fix each one individually. |
| T16 | Low | **Error recovery is coarse.** | **code**<ul><li>There is only one error boundary, at the root, so a chunk that 404s after a redeploy blocks the whole app.</li><li>Each component keeps its own AI status, so "Recheck" doesn't update the sidebar.</li></ul> | Add an error boundary per route, and share the AI status. |

---

## 5. UX problems

| ID | Severity | Problem | Fix |
|---|---|---|---|
| U4 | **High** | **The offline path makes you rate up to 18 cells before the comparison means anything.** Template scenarios are skeletal, and nothing explains that the ranking is meaningless until you've rated them. This is also the cause of M1. | <ul><li>Add a guided "rate your options" step, with progress shown.</li><li>Hide the verdicts until enough cells are rated.</li></ul> |
| U5 | Medium | **Seven tabs that overlap.** The radar chart appears in both Overview and Visualize. Flip points and the weight sweep answer the same question. | Merge them into about four tabs: Overview, Scenarios, Uncertainty, Data. |
| U6 | Medium | **Unexplained jargon:** P10, ρ, tornado, triangular, conformal. | Add inline definitions through the existing `HoverTip`, plus a glossary page. |
| U7 | Medium | **Toasts in the bottom-right corner cover the main buttons ("Generate scenarios", "Evaluate") for 4–8 s.** | Move toasts to the top-right on desktop and to the top on mobile. |
| U8 | Medium | **The Predict form uses raw column names, and free text for categorical and yes/no fields.** | Use dropdowns, based on the feature types. |
| U9 | Medium | **The Monte Carlo page is about 8,700 px tall on mobile.** The list of uncertain variables is overwhelming. | Collapse the variables by scenario. Show the summary first. |
| U10 | Low | **Category defaults to "Career".** | Default to an empty choice, or "Other". |
| U11 | Low | **Criteria editing is cramped.** Criterion descriptions are truncated, and both the raw weight and the percentage are shown. | Show only the percentage, with the description in a tooltip. |
| U12 | Low | **Text inputs are 13 px.** iOS Safari zooms in when you focus an input smaller than 16 px. | Use 16 px inputs on small screens. |

**Strengths to keep:**
- honest caveats;
- provenance badges;
- good empty and error states;
- a layout that works on every screen size tested;
- user assumptions that survive regeneration.

---

## 6. Security concerns

| ID | Severity | Concern | Fix |
|---|---|---|---|
| S1 | **Critical** (once deployed) | **Once deployed, anyone can spend the owner's AI credits through the AI endpoint.** In the Supabase Edge Function:<ul><li>callers are not authenticated;</li><li>there is no rate limit;</li><li>CORS is `*`;</li><li>the public anon key passes the gateway.</li></ul>Each call can cost up to about $0.40. Several output fields accept free text, so the endpoint works as a general-purpose LLM proxy. | <ul><li>Authenticate callers.</li><li>Add a quota per user and per IP.</li><li>Restrict CORS to the app's origin.</li><li>Lower `max_tokens` for regenerating a single scenario.</li><li>Set a spend limit with the provider.</li></ul> |
| S2 | **High** (once deployed) | **The analytics service has no authentication, and all users share one store.** Anyone can list, read, delete or upload datasets and models, and start CPU-heavy training. | <ul><li>Before any multi-user deployment, add a token, or Supabase JWT authentication with per-user storage.</li><li>At minimum, check the Origin header on write requests and set quotas.</li></ul> |
| S3 | Medium | **Writes are open to CSRF.**<ul><li>The dev proxy accepts `text/plain` POST requests from any origin, which could spend the developer's credits.</li><li>Analytics uploads from a foreign origin succeed: **verified**, the server returned 201.</li></ul> | Require `Content-Type: application/json` and an allowed `Origin` header on write requests. |
| S4 | Medium | **Uploads are size-checked only after the whole body is on disk.** | Check `Content-Length` before reading the body. |
| S5 | Low | **Raw upstream error text is passed to the client. User text is placed inside XML-like tags without escaping.** | Map errors to fixed messages. Escape the tags. |
| S6 | Low | **Missing hardening:**<ul><li>no Content Security Policy;</li><li>Supabase tokens are stored in localStorage;</li><li>fonts load from Google;</li><li>the Supabase chunk is preloaded even when Supabase is unused;</li><li>GitHub Actions are pinned by tag, not by SHA;</li><li>CI does not run `npm audit` or `pip-audit`.</li></ul> | Address each item. |

**What is already right:**
- no secrets in git history or in the bundle;
- no XSS sinks;
- request size limits and schema checks on both sides of the AI call;
- correct row-level security;
- path-safe IDs;
- CORS restricted to an allowlist;
- `npm audit` reports 0 vulnerabilities.

---

## 7. Prioritized recommendations

### The five most important improvements

1. **Make the decision summary trustworthy.** Fixes M1, M2, M3 and M5 (Critical/High), and U4.
   - Don't name a leader, a win rate or a flip point until enough ratings exist. Rate scenarios symmetrically.
   - Base "too close to call" on the Monte Carlo win probability.
   - Replace the "plausible range" with Monte Carlo quantiles.
   - Recompute the full ranking at each flip point.

   This is the app's core output, and today it can point the user at a generic alternative the app invented.

2. **Secure the AI endpoint and make its status honest before anyone else uses the app.** Fixes S1 (Critical), T7 and S3.
   - Allow only the app's origin.
   - Add a rate limit per IP and per user, and lower the token caps.
   - Set a spend limit with the provider.
   - Make the health check verify the credentials, so the UI stops saying "connected" when it isn't.

3. **Stop the analytics service declaring wins on noise.** Fixes A2 (Critical), A3, A5, A6 and A10 (High/Medium).
   - Deduplicate rows before splitting.
   - Give "beats baseline" a bootstrap confidence interval, with an "inconclusive" result.
   - Fingerprint rows so that relabelled synthetic data and in-sample evaluation are caught.
   - Base the classification verdict on log loss.

4. **Make cost and time count consistently, and link models safely.** Fixes M4 (High), A4, A7 and M12.
   - Either add cost and time to the score through explicit, visible criteria, or stop implying that they are part of it.
   - Make "Use in a scenario" enforce units and currency, and use the selected scenario's currency.
   - Reject unseen category values.

5. **Protect the user's data.** Fixes T5, T6 (High), T8 and T10.
   - Sync between tabs with the `storage` event and a revision check.
   - Validate and migrate stored data with Zod, and quarantine bad entries.
   - Show save errors persistently, for each simulation.
   - Key Supabase reloads on `user.id`.

### After that

| Priority | Item | Findings | Severity |
|---|---|---|---|
| 6 | **Deployment readiness:**<ul><li>SPA fallback;</li><li>production endpoints;</li><li>PWA manifest;</li><li>analytics origin checks;</li><li>16 px inputs.</li></ul>Being handled by the separate deployment-preparation task. | T1, T2, S2 (partly), U12 | High |
| 7 | **Simulation fidelity:**<ul><li>truncated Normal;</li><li>unbiased extreme ratings;</li><li>no invented spreads;</li><li>bounded tornado;</li><li>disclose independence.</li></ul> | M6–M10 | Medium |
| 8 | **Analytics robustness:**<ul><li>conformal intervals that hold per case;</li><li>pass quantiles to Monte Carlo;</li><li>seasonal defaults;</li><li>rolling-origin forecasts;</li><li>date and locale parsing;</li><li>fixed splits.</li></ul> | A8, A9, A11–A14 | Medium |
| 9 | **UX simplification:**<ul><li>about four tabs;</li><li>glossary;</li><li>toast position;</li><li>typed Predict form;</li><li>shorter Monte Carlo page;</li><li>undo for "Regenerate all";</li><li>export.</li></ul> | U1, U2, U5–U9 | Medium |
| 10 | **Generation and save reliability:**<ul><li>abort generation, and lock editing while it runs;</li><li>ordered Supabase saves with a revision column;</li><li>`deno check` in CI;</li><li>pinned Python dependencies;</li><li>training job limits.</li></ul> | T9, T11–T14 | Medium |
| 11 | **Test gaps:**<ul><li>persistence tests;</li><li>AI handler tests with a mocked client;</li><li>RLS tests;</li><li>end-to-end tests against `vite preview`;</li><li>`npm audit` and `pip-audit` in CI.</li></ul> | T4 | Medium |
| 12 | **Low-severity items:** everything else marked Low. | — | Low |

---

## 8. Fix status

Fixes were made on branch `audit/fixes`, which starts from `deploy/prep`. **Nothing is merged.** Commits, oldest first:

| Commit | Covers |
|---|---|
| `36a4d16` | Recommendation 1: honest verdicts |
| `98465d4` | Recommendation 4: cost and duration criteria, safer model linking |
| `571acb5` | Recommendation 2: AI endpoint lockdown |
| `7c18b96` | Recommendation 3: analytics verdicts, splits and provenance |
| `d71778f` | Recommendation 5: data protection |
| `40373fd` | Simulation fidelity |
| `af0fb19` | Safe generation and undo |
| `e7c08c2` | UX: tabs, glossary, export and import |
| `350beb1` | Reliability and hardening |
| `65fc6c7` | Claude generator tests |
| “Use classification and forecasts in decisions” (after `e73d8f0`) | A1: model linking |

Items marked `deploy/prep` were fixed by the earlier deployment-preparation branch, which `audit/fixes` includes.

**Status key**
- **Fixed**: changed in code, and covered by a unit or end-to-end test, or checked by hand where stated.
- **Partly**: the main problem is fixed, and the remaining gap is stated.
- **Documented**: the behaviour is kept on purpose, and the app or code says so.
- **Open**: not done.

### Maths

| ID | Status | What changed |
|---|---|---|
| M1 | Fixed | The template rates nothing. No leader, win rate or flip point is shown until each scenario is rated on at least 70% of total importance. The Overview shows a ratings grid with progress. |
| M2 | Fixed | "Too close to call" means P(leader ahead) < 0.8, using the same distributions as Monte Carlo. Checked against simulation on every bundled sample. |
| M3 | Fixed | Score bands are approximate 10th–90th percentiles, not extremes. |
| M4 | Fixed | Cost and duration can be added as explicit criteria. Otherwise the app says plainly that they are not in the score. |
| M5 | Fixed | Each flip point re-ranks every scenario. "Most sensitive" is sorted globally. Self-comparisons are dropped. |
| M6 | Fixed | The bounded Normal is truncated, not clipped. |
| M7 | Documented | A rating's most likely value stays at the stated rating. Near 0 and 10 the window is one-sided, so the average draw sits slightly inside the scale. `variables.ts` documents this. |
| M8 | Documented | The Monte Carlo page says rating errors are drawn independently, and what that means for gaps between options. |
| M9 | Fixed | One-sided cost and time ranges are not simulated. The template invents no estimates. Default spreads are documented in the variable editor. |
| M10 | Fixed | The tornado stays within each variable's bounds. Overrides are clamped, both in the engine and in the editor. |
| M11 | Fixed | Raw ρ² values, with a 2/√n noise floor. |
| M12 | Fixed | A linked model sets the range to its 95% interval when it has one. σ is stored unrounded. |
| M13 | Fixed | Ties count as half everywhere. Shares are whole percentages. The label is now "How often each scenario scored highest". |
| M14 | Fixed | Each variable has its own random stream. |
| M15 | Fixed | Seeds are hashed as text. Weight perturbation is symmetric. Default spreads are documented. The flip text and median label are corrected. |

### Analytics

| ID | Status | What changed |
|---|---|---|
| A1 | Fixed | A class probability can set a criterion rating: 10 × p, or 10 × (1 − p) for a bad outcome. Confidence is low or medium, never high. A forecast period can set a cost or duration, with its intervals. Each scenario links to the models page, and each model says how it can be used. (`src/engine/modelLink.ts`) |
| A2 | Fixed | Duplicate rows stay in one split (group split), and the duplicate count is reported. |
| A3 | Fixed | Verdicts come from a paired bootstrap interval: better, inconclusive or worse. |
| A4 | Fixed | The target's unit is recorded at training and must be confirmed when linking. The currency comes from the selected scenario. |
| A5 | Fixed | Normalized row fingerprints catch re-uploaded synthetic data, whatever the file encoding. |
| A6 | Fixed | Training rows are excluded from evaluation by row fingerprint. |
| A7 | Fixed | Known categories are stored. Matching is case-insensitive, and unseen values are warned about. |
| A8 | Fixed | Evaluation flags features more than 20% imputed, out-of-range inputs, and a target on a different scale. |
| A9 | Fixed | The UI says "on average". Monte Carlo draws from the model's own percentiles (P2.5, P10, P50, P90 and P97.5, joined by straight lines and kept at 0 or above), not a fitted Normal. Intervals that hold for each case (A9's first half) remain out of scope: they would need conditional conformal methods. |
| A10 | Fixed | The classification verdict uses log loss. |
| A11 | Fixed | ETS and ARIMA try the period implied by the data's frequency. |
| A12 | Fixed | Intervals are now calibrated on up to 8 rolling origins over train + validation, never narrowed. In simulation, 80% coverage on drifting, broken-trend and short series rose from 0.66–0.77 to 0.74–0.80 (analytics/README.md has the table); well-behaved series now over-cover (0.84–0.89). Choosing the model on 4 rolling origins was also tried and **rejected**. It lowered test error on steady series (ARIMA on AR(1) data went from 0.71 to 0.66 of the naive baseline's error), but on drifting or broken trends it chose worse models and cut 80% coverage to 0.62–0.73, because older origins mislead when a series changes. Selection therefore stays on the most recent window (the validation window). |
| A13 | Fixed | One day/month order per date column. Ambiguous columns are flagged. |
| A14 | Fixed | Test metrics have 95% intervals. `split_id` marks the models that were scored on the same rows. |
| A15 | Fixed | Rank-correlation and single-feature leakage checks. |
| A16 | Fixed | Numbers in local formats are flagged. |
| A17 | Fixed | Persistent version counter for each name and task. |
| A18 | Fixed | Seasonal-naïve column, coverage targets, MAPE note and probability caveat. |
| A19 | Fixed | The training form's column filters. |

### Architecture and reliability

| ID | Status | What changed |
|---|---|---|
| T1 | Fixed (`deploy/prep`) | Production builds call a Vercel Function, with Gemini or Claude, and fall back to the template. The Edge Function compile is covered under T12. |
| T2 | Fixed (`deploy/prep`) | SPA fallback, PWA manifest, Render config. No localhost default in production. |
| T3 | Partly | The code is fixed (T6, T11) and redirect setup is documented in DEPLOYMENT.md. It has still **not been run against a real Supabase project**. |
| T4 | Fixed | Added:<ul><li>storage and schema tests;</li><li>Supabase repository tests against a fake with row-level security;</li><li>Claude generator tests with a mocked client;</li><li>two-tab and failed-save end-to-end tests;</li><li>end-to-end tests against `vite preview`;</li><li>`AuthProvider` tests in a DOM environment (happy-dom, Supabase mocked);</li><li>row-level security tests that run the real migrations on Postgres (PGlite, in-process), with Supabase's `auth.uid()` and roles stubbed. Disabling RLS makes 5 of the 7 fail.</li></ul>A hosted Supabase project is still untested (T3). |
| T5 | Fixed | Revision checks with a conflict banner. Live sync between tabs. Deletions are respected. |
| T6 | Fixed | The repository is keyed on the user id. |
| T7 | Fixed | The health check makes one cached, free `models.retrieve` call. |
| T8 | Fixed | Zod validation and migration. Invalid entries are quarantined, and newer-version entries are kept untouched. "Delete all" uses `removeItem`. |
| T9 | Fixed | Generation can be aborted. Tabs are locked while it runs. Updates to unknown ids are ignored. |
| T10 | Fixed | Save status is tracked per simulation, with a persistent banner and a `beforeunload` warning. |
| T11 | Fixed | Saves are serialized per simulation, with a revision column (migration 0002). Saves flush on `visibilitychange` and `pagehide`. |
| T12 | Fixed | CI runs `deno check` on the Edge Function and compares SDK pins. `npm run check:deno` runs the same check locally through npx (Deno 2.9.9: passes). The CI job itself has not run, because the repository has no remote. |
| T13 | Fixed | `requirements.lock`. Loading a model warns if it was saved with other library versions. |
| T14 | Fixed | One training job at a time, a time budget, bounded forests, and size and storage quotas. |
| T15 | Fixed | All four edge cases. |
| T16 | Fixed | An error boundary for each page, a message for chunks that fail to load, and a shared AI status. |

### UX

| ID | Status | What changed |
|---|---|---|
| U1 | Fixed | Export to JSON, CSV or print/PDF; Export all; Import. Share links are **not** added. |
| U2 | Fixed | The 3 most recent snapshots, an Undo toast, and "Earlier versions". |
| U3 | Fixed | Renames follow edited options. Removed options are unlinked, never deleted. New criteria needing ratings are listed. |
| U4 | Fixed | A guided ratings grid with progress. Verdicts are hidden until enough cells are rated. |
| U5 | Fixed | Five tabs. Old `?tab=` links still work. |
| U6 | Fixed | A glossary page and inline definitions. |
| U7 | Fixed | Toasts sit at the bottom-left beside the sidebar on desktop, and at the top on mobile. The top-right position the audit suggested covered the header menu. |
| U8 | Fixed | A typed Predict form, with dropdowns. |
| U9 | Fixed | The variable list is collapsed until needed. |
| U10 | Fixed | The default category is "Other". |
| U11 | Fixed | Criteria show only the percentage, and descriptions wrap. |
| U12 | Fixed (`deploy/prep`) | 16 px fields on touch screens. |

### Security

| ID | Status | What changed |
|---|---|---|
| S1 | Fixed in code | Callers must be signed in. CORS is limited to an allowlist. Rate limits per user and per IP. Lower token caps. **Owner action:** set a monthly spend limit with the AI provider. |
| S2 | Partly | Write requests need an allowed origin (see S3). One training job at a time, with storage quotas. **There is still no per-user authentication, so the analytics service must not be offered to several users.** |
| S3 | Fixed | The dev proxy refuses cross-origin and non-JSON POST requests. The analytics service refuses writes from origins that aren't allowed when `ANALYTICS_ENFORCE_ORIGIN=true`, which `render.yaml` sets. It is off by default, for local use. |
| S4 | Fixed | Upload size is checked from `Content-Length` before the body is read. |
| S5 | Fixed | Errors map to fixed messages, and tag-like user text is neutralized. |
| S6 | Partly | Done:<ul><li>a Content Security Policy;</li><li>self-hosted fonts;</li><li>Supabase loaded only when it is used;</li><li>Actions pinned by SHA;</li><li>`npm audit` and `pip-audit` in CI.</li></ul>Supabase tokens are still kept in localStorage, which is the SDK's default. |

