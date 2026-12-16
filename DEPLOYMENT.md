# Deploying WHAT IF?

This guide puts WHAT IF? on the public internet so you can share it with friends and add it to your iPhone's Home Screen. It uses only free plans.

| Part | Host | Required? | What it does |
|---|---|---|---|
| Web app (React/Vite) | **Vercel** (Hobby, free) | Yes | Serves the app and stores each visitor's simulations in their own browser. |
| AI scenario generation | **Vercel Function** `/api/generate-scenarios` calling **Google Gemini** (free tier) | Optional | Writes the three scenarios. Without it the app uses its offline template engine. |
| Predictive analytics (FastAPI) | **Render** (free web service) | Optional | Dataset import and model training. Everything else works without it. |
| Accounts and cloud sync | Supabase | Not now | Can be added later (see [Adding Supabase later](#adding-supabase-later)). |

**Current deployment (2026-12-15):** the web app and the AI function are live on Vercel as project `what-if-sim`, at <https://what-if-sim-beryl.vercel.app>. The project is connected to the GitHub repository `christiannguyens/what-if` with `audit/fixes` as its production branch, so every push to that branch deploys production. `GEMINI_API_KEY` is set for Production only, so preview deployments of other branches use the template engine. `.vercelignore` keeps `analytics/`, `e2e/` and local files out of the upload. The analytics service (Render) and Supabase are **not** deployed, so model training shows "not set up" and simulations are saved in each visitor's browser. See [What has and hasn't been verified](#what-has-and-hasnt-been-verified).

---

## Contents

1. [Before you start](#1-before-you-start)
2. [Get a Gemini API key (free tier)](#2-get-a-gemini-api-key-free-tier)
3. [Deploy the web app to Vercel](#3-deploy-the-web-app-to-vercel)
4. [Deploy the analytics service to Render (optional)](#4-deploy-the-analytics-service-to-render-optional)
5. [Connect the app to the analytics service](#5-connect-the-app-to-the-analytics-service)
6. [Check the deployment](#6-check-the-deployment)
7. [Install it on your iPhone](#7-install-it-on-your-iphone)
- [Environment variable reference](#environment-variable-reference)
- [Where data is saved](#where-data-is-saved)
- [Costs and how to stay at $0](#costs-and-how-to-stay-at-0)
- [Privacy and security: read before sharing](#privacy-and-security-read-before-sharing)
- [Updating, previews and rollback](#updating-previews-and-rollback)
- [Adding Supabase later](#adding-supabase-later)
- [Troubleshooting](#troubleshooting)
- [What has and hasn't been verified](#what-has-and-hasnt-been-verified)

---

## 1. Before you start

You need:
- a **GitHub** account;
- a **Vercel** account (sign up with GitHub);
- a **Google** account, for the Gemini API key;
- a **Render** account, only if you want predictive analytics.

**Put the code on GitHub.** The repository has no remote yet.

1. Create an empty **private** repository on GitHub (no README or license), for example `what-if`.
2. From the project folder, push the branches:

   ```bash
   git remote add origin https://github.com/<you>/what-if.git
   git push -u origin build/mvp deploy/prep
   ```

The deployment configuration lives on the `deploy/prep` branch. It has **not been merged** into `build/mvp` or `main`. You can either:
- deploy `deploy/prep` directly (the steps below explain how); or
- review it, merge it yourself, and deploy `main`.

**Check it builds on your machine first** (optional, takes about a minute):

```bash
npm ci
npm run check            # type-check, lint, unit tests
npm run build            # production build into dist/
npm run check:secrets    # no secrets in dist/ or api/
```

---

## 2. Get a Gemini API key (free tier)

Skip this section if you only want the offline template engine. The app works without a key.

1. Go to **Google AI Studio** (<https://aistudio.google.com>) and sign in.
2. Open **Get API key**, then **Create API key**. AI Studio creates the key inside a Google Cloud project.
3. **Keep that project on the free tier: do not link a billing account to it.**
   - Per Google's terms, usage counts as paid only when the project has an active billing account. Without one, requests beyond the free limits are refused with `429`, not charged.
   - If AI Studio offers to "upgrade" or "set up billing", decline.
4. Copy the key and store it in a password manager.
   - Never commit it.
   - Never put it in a variable whose name starts with `VITE_`, because those are copied into the public JavaScript bundle.
5. Check which model to use. The app defaults to `gemini-4-hydrogen`, which Google's documentation listed as a free general text model when this guide was written. Model names and free-tier availability change often. On AI Studio's models or rate-limits page, confirm the model is available to your key on the free tier. If it isn't, pick another free text model and set `GEMINI_MODEL` (step 3).

Read [Privacy and security](#privacy-and-security-read-before-sharing) before giving friends the link: on the free tier Google may use what people type.

---

## 3. Deploy the web app to Vercel

1. In Vercel, choose **Add New… → Project**, then **Import** your GitHub repository.
2. **Framework and build settings.** Leave them as detected. `vercel.json` in the repository sets:

   | Setting | Value |
   |---|---|
   | Framework | Vite |
   | Install command | `npm ci` |
   | Build command | `npm run build` |
   | Output directory | `dist` |
   | Node.js | 24.x (from `engines` in `package.json`) |

   Leave **Root Directory** as the repository root.
3. **Environment variables.** Add these before the first deploy:

   | Name | Value | Environments |
   |---|---|---|
   | `GEMINI_API_KEY` | the key from step 2 | Production, Preview |
   | `GEMINI_MODEL` | only if you are not using the default model | Production, Preview |

   Add nothing else yet. `VITE_ANALYTICS_URL` comes in step 5.
4. **Deploy.**
   - If you pushed only `deploy/prep`, or your default branch is something else: after the project is created, change the project's **production branch** to `deploy/prep` (or to `main` after you merge), and redeploy. The setting is in the project settings, under Git or Environments → Production, depending on Vercel's current layout.
   - Otherwise, Vercel builds the default branch.
5. Note your production URL, for example `https://what-if-<something>.vercel.app`. You can rename the project under **Settings → General** to get a nicer `<project>.vercel.app` address.

**What Vercel deploys:**
- **`dist/`** is the static app. All page routes (`/app`, `/app/sim/<id>`, …) fall back to `index.html`, so deep links and reloads work. A missing file under `/assets/` returns 404 rather than the page, so a tab left open across a deploy shows "Update available" and nothing wrong gets cached under the assets' one-year cache header.
- **`api/generate-scenarios.js`** is the AI function. Its maximum duration is 300 s, set in `vercel.json`. It is a committed bundle generated from `server/` by `npm run build:api`. CI fails if the bundle is out of date. If you change anything in `server/` or in `supabase/functions/_shared/`, run `npm run build:api` and commit the result.

Vercel reads environment variables when it builds. After you add or change one, **redeploy**: **Deployments → … → Redeploy**.

---

## 4. Deploy the analytics service to Render (optional)

Skip this step if you don't need dataset import and model training. The app's **Predictive analytics** page then says "isn't set up here", and everything else works.

1. In Render, choose **New → Blueprint**. Connect your GitHub repository and pick the branch `audit/fixes` (the one Vercel deploys). Render reads `render.yaml` from the repository root. It describes one service:

   | Setting | Value |
   |---|---|
   | Name | `what-if-analytics` |
   | Plan | `free` |
   | Root directory | `analytics` |
   | Build | `pip install -r requirements.lock` (the exact tested versions) |
   | Start | `uvicorn app.main:app --host 0.0.0.0 --port $PORT` |
   | Health check | `/health` |
   | Python | `3.14.7` |

2. In this repository `render.yaml` already sets `ANALYTICS_CORS_ORIGINS` to the live Vercel URLs, so Render asks for nothing. If you deploy your own copy, change it to your Vercel URL. The variables are:

   | Name | Value |
   |---|---|
   | `ANALYTICS_CORS_ORIGINS` | your Vercel production URL from step 3, e.g. `https://what-if.vercel.app`. No trailing slash. Separate several URLs with commas. |
   | `ANALYTICS_CORS_ORIGIN_REGEX` | Leave empty, unless you want Vercel preview deployments to use analytics too (see [Previews](#updating-previews-and-rollback)). |

   These values are already set in `render.yaml`:
   - `ANALYTICS_CORS_INCLUDE_LOCALHOST=false`
   - `ANALYTICS_ENFORCE_ORIGIN=true`
   - `ANALYTICS_EPHEMERAL_STORAGE=true`

3. **Before you click Apply, check that the instance type shows Free.** If Render asks for a payment method to verify your account, the free instance still costs $0. Do not choose a paid instance type or add a disk.
4. Wait for the first build to finish (several minutes: it installs pandas, scikit-learn and statsmodels). Then note the service URL, for example `https://what-if-analytics.onrender.com`.

**Free-plan behaviour that users will notice:**
- **It sleeps.**
  - After 15 minutes without requests, the service spins down. The next visit takes about a minute to wake it.
  - The app shows "Waking up the analytics service…" during that time, and waits up to 75 s.
- **Its storage is temporary.**
  - The free plan has no persistent disk. Uploaded datasets and trained models are deleted on every restart, redeploy or spin-down.
  - The synthetic sample datasets are recreated automatically.
  - The app shows a warning on the Predictive analytics page.
  - A value already applied to a scenario is kept, because it is saved with the simulation in the browser.
- **It is small:** 0.1 CPU and 512 MB of memory.
  - Training on large uploads (the limit is 10 MB / 200,000 rows) can be slow or run out of memory. Running out of memory restarts the service, which also deletes its data.
- **Monthly hours are capped:** 750 free instance hours a month, shared across your free services. Past that, Render suspends them until the next month. It does not bill you for them.

---

## 5. Connect the app to the analytics service

Skip this step if you skipped step 4.

1. In Vercel, under **Settings → Environment Variables**, add:

   | Name | Value | Environments |
   |---|---|---|
   | `VITE_ANALYTICS_URL` | your Render URL from step 4, e.g. `https://what-if-analytics.onrender.com` | Production (and Preview, if you set the preview regex) |

   This URL is public by design: it is compiled into the browser bundle.
2. **Redeploy** the latest production deployment, so the new value is built in.
3. If your Vercel URL changes (for example after a rename or adding a custom domain), update `ANALYTICS_CORS_ORIGINS` on Render. If the service doesn't restart on its own after you save, use **Manual Deploy**.

---

## 6. Check the deployment

Replace the example URLs with yours.

**1. The AI function is configured:**

```bash
curl -s https://what-if.vercel.app/api/generate-scenarios
```

The expected result is:

```json
{"available":true,"model":"gemini-4-hydrogen","provider":"gemini"}
```

This check makes one metadata request to Gemini (`models.get`). It generates nothing and is cached for 10 minutes. If it says `available: false`, the `reason` field explains why: no key, key rejected, or model not found.

**2. The analytics service is up**, if you deployed it. Wait about a minute if it was asleep.

```bash
curl -s https://what-if-analytics.onrender.com/health
```

Expect `"status":"ok"` and `"storage":"ephemeral"`.

**3. CORS allows your app and refuses others**, if you deployed analytics:

```bash
curl -s -o /dev/null -w "%{http_code}\n" -X OPTIONS https://what-if-analytics.onrender.com/health \
  -H "Origin: https://what-if.vercel.app" -H "Access-Control-Request-Method: GET"
# expect 200
curl -s -X POST https://what-if-analytics.onrender.com/datasets -H "Origin: https://evil.example"
# expect {"error":{"code":"forbidden",...}}
```

**4. In the browser**, open your Vercel URL:
- [ ] The sidebar shows **Gemini connected**. "Template mode" means the AI function isn't available; see Troubleshooting.
- [ ] **New simulation → Fill with an example → Continue ×4.** "AI (Gemini)" is selectable. **Generate scenarios** produces three scenarios marked as AI estimates. This uses one Gemini request from your free quota.
- [ ] Reload the simulation page. It is still there, so the deep link and local saving work.
- [ ] **Settings** shows the AI endpoint `/api/generate-scenarios` and, if configured, the analytics base URL.
- [ ] If you deployed analytics: on **Predictive analytics**, the service shows as online, possibly after a wake-up message, along with the temporary-storage warning.

**5. Security spot check:** in the browser's developer tools, search the loaded JavaScript for your key. It must not be there. `npm run check:secrets` checks the same thing in CI.

---

## 7. Install it on your iPhone

1. Open your Vercel URL in **Safari**.
2. Tap **Share** (the square with an arrow), then **Add to Home Screen**. The name defaults to "WHAT IF?". Tap **Add**.
3. Open it from the Home Screen. It runs full screen, without Safari's address bar, with the WHAT IF? icon.

**Things to know on iPhone:**
- **The Home Screen app has its own storage, separate from Safari's.**
  - Simulations you made in Safari don't appear in the Home Screen app, and the reverse is also true.
  - Pick one place to use it.
  - To move simulations between them, use **Settings → Export all** in one, then **Import** (Dashboard or Settings) in the other. Imports never overwrite: a clashing simulation gets a new id and " (imported)" in its title.
- **iOS may delete website data that hasn't been used for a while.** Home Screen apps are exempt from Safari's 7-day script-storage deletion, so the Home Screen app is the safer place to keep simulations.
- **Clearing Safari's website data**, or deleting the Home Screen icon, deletes that copy's simulations.
- **It needs a network connection to open.** There is no offline mode (no service worker). Simulations themselves are stored on the phone.
- **Text fields are 16 px on phones**, so iOS doesn't zoom in when you tap them. Sliders have larger touch targets.

On Android/Chrome, use **⋮ → Add to Home screen** (or **Install app**). The manifest includes 192 px, 512 px and maskable icons.

---

## Environment variable reference

### Vercel: server-side

These are read by the function at runtime. They are never sent to the browser.

| Name | Required | Default | Purpose |
|---|---|---|---|
| `GEMINI_API_KEY` | for AI | — | Gemini key, from a project **without billing**. |
| `GEMINI_MODEL` | no | `gemini-4-hydrogen` | Model ID. Change it if the default isn't free or available for your key. |
| `AI_PROVIDER` | no | auto | `gemini` or `anthropic`. Auto picks Gemini when `GEMINI_API_KEY` is set. |
| `ANTHROPIC_API_KEY` | only with `AI_PROVIDER=anthropic` | — | Claude instead of Gemini. Claude has no free tier, so every request is billed. |
| `AI_ALLOWED_ORIGINS` | no | — | Extra origins allowed to POST, comma-separated (e.g. a custom domain). The function's own domain is always allowed. |
| `AI_RATE_LIMIT_PER_HOUR` | no | `20` | Maximum generation requests per IP per hour, counted by each function instance. `0` disables the limit. |
| `AI_DISABLED` | no | — | `true` turns AI off on the server. |

### Vercel: build-time

These are compiled into the public bundle. Never put secrets in them.

| Name | Required | Default | Purpose |
|---|---|---|---|
| `VITE_ANALYTICS_URL` | for analytics | none in production | Render service URL. If it's missing, the analytics page says "isn't set up here". |
| `VITE_AI_DISABLED` | no | — | `true` hides AI and always uses the template engine. |
| `VITE_AI_ENDPOINT` | no | `/api/generate-scenarios` | Overrides the AI endpoint. |
| `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` | no | — | Leave unset for now. See [Adding Supabase later](#adding-supabase-later). |

### Render: analytics service

| Name | Set in | Value | Purpose |
|---|---|---|---|
| `PYTHON_VERSION` | `render.yaml` | `3.14.10` | Python runtime. |
| `ANALYTICS_CORS_ORIGINS` | dashboard | your Vercel URL | Origins allowed to call the API, comma-separated. |
| `ANALYTICS_CORS_ORIGIN_REGEX` | dashboard | optional | A regex the whole origin must match, for preview URLs. |
| `ANALYTICS_CORS_INCLUDE_LOCALHOST` | `render.yaml` | `false` | Drops the `localhost:5173/4173` development origins. |
| `ANALYTICS_ENFORCE_ORIGIN` | `render.yaml` | `true` | POST, PUT, PATCH and DELETE requests without an allowed `Origin` get 403. This blocks other websites from uploading, training or deleting through a visitor's browser. |
| `ANALYTICS_EPHEMERAL_STORAGE` | `render.yaml` | `true` | `/health` reports `"storage":"ephemeral"`, and the UI warns users. |
| `ANALYTICS_DATA_DIR` | — | `analytics/storage` | Where datasets and models are written. On the free plan, this location is wiped on restart. |
| `PORT` | Render | provided | Port the service listens on. |

### Local development

Copy `.env.example` to `.env`. With `GEMINI_API_KEY` set there, `npm run dev` uses Gemini through the same provider code as the Vercel function. Without it, it uses Claude credentials if you have them, and otherwise the template engine.

---

## Where data is saved

**Without Supabase, which is the setup in this guide:**
- Every visitor's simulations are saved **only in their own browser**, in `localStorage`, under `whatif.simulations.v1`. Nothing about a simulation is stored on Vercel.
- Friends can't see each other's simulations.
- A simulation does not follow you between devices or browsers.

**What leaves the browser:**
- **Generating with AI** sends the decision text to the Vercel function, which forwards it to Google Gemini. The function doesn't store it.
- **Using Predictive analytics** sends uploaded CSV files and model requests to the Render service. Everything there is visible to anyone who uses the same deployment (see below), and it is deleted whenever the free instance restarts.

---

## Costs and how to stay at $0

| Service | Plan | How it stays free | What happens at the limit |
|---|---|---|---|
| Vercel | Hobby | No paid add-ons. | Function invocations, compute and bandwidth have monthly Hobby allowances. A small app among friends uses a tiny fraction. Exceeding them can pause the project; Hobby doesn't charge. |
| Gemini API | Free tier | **No billing account on the key's Google Cloud project.** | Requests are refused with `429` until the quota resets. The app then falls back to the template engine with a visible warning. |
| Render | Free web service | `plan: free`, no disk, no paid instance. | The service is suspended until the next month after 750 instance hours. |

**Do not:**
- link a billing account to the Gemini project;
- set `AI_PROVIDER=anthropic` with a funded Anthropic key;
- upgrade the Render instance or add a disk;
- switch Vercel to Pro.

Any of these can turn usage into charges.

---

## Privacy and security: read before sharing

1. **Gemini free tier: Google may use the inputs.** Google's terms for unpaid Gemini API use say that Google uses submitted content and responses to provide, improve and develop its products, and that human reviewers may read them. The terms ask you not to submit sensitive, confidential or personal information.
   - Decisions people model here are often personal.
   - Tell friends, or have them use the **Template (offline)** engine for anything private. The template engine sends nothing anywhere.
2. **EEA, Switzerland and the UK.** Google's terms say that only **paid** Gemini services may be used when making an API client available to users in the EEA, Switzerland or the UK. If friends there will use AI generation, the free tier doesn't permit it.
   - Either set `VITE_AI_DISABLED=true` (template only), or move to a paid setup knowingly. A paid setup has costs.
3. **Gemini terms of use.** Google's terms describe the Gemini API as for developers building for professional or business purposes, not for consumer use. Decide for yourself whether sharing with friends fits. This guide is not legal advice.
4. **The AI endpoint is public.** Anyone who finds `/api/generate-scenarios` can try to use it. It has the following protections:
   - It only accepts POSTs whose `Origin` is the app's own domain, or one listed in `AI_ALLOWED_ORIGINS`. This stops other websites from using it through visitors' browsers.
   - It only accepts JSON, with bodies up to 200 kB, validated against a strict schema.
   - It allows 20 requests per IP per hour. Each function instance keeps its own count, so this is best effort.

   **None of this is authentication.** A script can fake the `Origin` header. With a no-billing key, the worst case is that someone uses up your free Gemini quota, and the app falls back to templates. For real per-user limits, add sign-in (Supabase), or a shared store such as Vercel KV/Upstash for the rate limit.
5. **The analytics service has no accounts.** Everyone using your deployment shares one store.
   - Anyone with the app can see, use and delete datasets and models that others uploaded.
   - `ANALYTICS_ENFORCE_ORIGIN` blocks other websites from doing this through a browser, but not a determined person with `curl`.
   - Don't upload private data. Treat the analytics service as a shared demo. Its storage is wiped regularly anyway.
6. **Secrets.**
   - Keys exist only in Vercel's and Render's environment settings and in your local `.env`, which is git-ignored.
   - CI runs `npm run check:secrets` on every build. It fails on key-shaped strings, on any secret variable's value, and on server-only variable names found in the browser bundle.
   - The git history was checked and contains no keys.
7. **Content-Security-Policy.** `vercel.json` sends a strict policy: scripts, styles, fonts and images only from the app itself (fonts are bundled, so nothing loads from Google Fonts), and network requests only to the app, `*.onrender.com` (analytics) and `*.supabase.co` (sign-in and sync). If you move the analytics service or the AI endpoint to another domain, add it to `connect-src` in `vercel.json`, or the browser will block those requests.
8. **Known product issues** are listed in `PRODUCT_AUDIT.md`, with the status of each fix (see its "Fix status" section).

---

## Updating, previews and rollback

- **Updating.**
  - Pushing to the production branch redeploys Vercel.
  - Render redeploys on each push to its branch (`autoDeployTrigger: commit`). This also wipes analytics storage on the free plan.
- **Previews.** Vercel builds a preview URL for every other branch and pull request.
  - AI works there if `GEMINI_API_KEY` is set for **Preview**.
  - For analytics on previews:
    1. Set `VITE_ANALYTICS_URL` for Preview.
    2. Set `ANALYTICS_CORS_ORIGIN_REGEX` on Render, for example `https://what-if-[a-z0-9-]+-<your-vercel-scope>\.vercel\.app`.
  - Include your scope (team or username slug) in that regex. A looser pattern such as `what-if.*\.vercel\.app` would also match other people's projects.
- **Rollback.**
  - Vercel: **Deployments → pick an earlier one → Promote to Production**.
  - Render: roll back to, or redeploy, an earlier deploy from the service's deploy history.

---

## Adding Supabase later

The app already supports Supabase sign-in and cloud sync (`supabase/migrations/0001_simulations.sql` and `0002_simulation_revision.sql`, run in order; see the README). When you add it:

1. **Keep AI on Vercel.** Setting `VITE_SUPABASE_URL` switches the AI endpoint to the Supabase Edge Function by default. To keep using Gemini through Vercel, also set `VITE_AI_ENDPOINT=/api/generate-scenarios`.
   If you do use the Edge Function (Claude, billed per request), it:
   - serves **signed-in users only**: the public anon key is rejected, so signed-out visitors see "Sign in to use AI generation";
   - answers CORS only for origins in `AI_ALLOWED_ORIGINS` (`supabase secrets set AI_ALLOWED_ORIGINS=https://<your-app>`);
   - limits each user and IP to `AI_RATE_LIMIT_PER_HOUR` requests (default 20, per function instance, best effort);
   - caps output at 16,000 tokens (8,000 when regenerating one scenario).
   Also set a monthly spend limit in the Anthropic Console.
2. **Configure the redirect URLs.** In Supabase **Authentication → URL Configuration**:
   - set the Site URL to your Vercel URL;
   - add `https://<your-app>/app` to the redirect allow-list. The magic link returns to `/app`.
3. **Run migration 0002 and test sync on your project first.** The reload and save-ordering issues (PRODUCT_AUDIT.md T6, T11) are fixed on branch `audit/fixes`, and saves are checked against a `revision` column (`supabase/migrations/0002_simulation_revision.sql`). This was tested against an in-memory fake with row-level security, not a real Supabase project. Before relying on cloud sync, open the same simulation in two browsers and check that a stale save shows the "changed elsewhere" banner.

---

## Troubleshooting

| Symptom | Likely cause | Fix |
|---|---|---|
| Sidebar says **Template mode** on the deployed site | `GEMINI_API_KEY` missing, or added without a redeploy | Open `/api/generate-scenarios` and read `reason`. Add the key and redeploy. |
| `reason`: model "…" was not found | The default model isn't available to your key | Set `GEMINI_MODEL` to a model listed in AI Studio, then redeploy. |
| `reason`: key was rejected | Wrong key, or the Gemini API isn't enabled for the key's project | Create a new key in AI Studio. |
| Generation falls back with "rate limit or free-tier quota" | Gemini free quota used up, or more than 20 requests/hour from one IP | Wait, or raise `AI_RATE_LIMIT_PER_HOUR`. Don't enable billing just for this. |
| Generation falls back with "took too long" | Slow model response (the limit is 170 s) | Retry, or choose a faster free model. |
| Generation falls back with "Requests to this endpoint must come from the WHAT IF? app" | Using a custom domain that isn't the function's own host | Add the domain to `AI_ALLOWED_ORIGINS`. |
| Analytics page: "isn't set up here" | `VITE_ANALYTICS_URL` not set at build time | Set it and redeploy Vercel. |
| Analytics page: "can't be reached", and the browser console shows a CORS error | `ANALYTICS_CORS_ORIGINS` doesn't match the app's exact origin | Match the scheme and host exactly, with no trailing slash. |
| Uploads fail with "This origin may not modify data" | Same as above, with origin enforcement on | Fix `ANALYTICS_CORS_ORIGINS`. |
| Datasets or models disappeared | Free Render instance restarted or slept | Expected on the free plan. Re-upload. |
| Render deploy fails its health check | Build still installing, or the app crashed on start | Check the Render logs. `/health` must answer within 5 s. |
| Deep link or reload shows Vercel's 404 page | `vercel.json` not deployed | Make sure the deployed branch contains `vercel.json`. |
| Home Screen app shows none of my simulations | iOS keeps Home Screen and Safari storage separate | See [Install it on your iPhone](#7-install-it-on-your-iphone). |

---

## What has and hasn't been verified

**Verified locally on `deploy/prep`:**

| Check | Result |
|---|---|
| `npm run check` | Type-check and lint clean. 66 unit tests pass, including the Gemini provider, the function handler, and production URL resolution. |
| `npm run build` | Succeeds. |
| `npm run check:secrets` | Clean. A planted fake key is caught. |
| `npm run check:api` | The committed function bundle is up to date. |
| The built function file | Loads in Node and answers `GET` correctly with no key. It refuses cross-origin `POST`s. |
| Analytics service | 44 pytest tests pass, including CORS regex, origin enforcement and the storage flag. |
| Browser suites against the dev server | Smoke, workflow (14 steps) and failure modes all pass. |
| Browser suites against `vite preview` production builds (`e2e/production.mjs`) | <ul><li>Manifest, icons and iOS tags are served.</li><li>A simulation can be created, saved and reloaded on an iPhone-sized touch viewport with no backend at all.</li><li>Fields render at 16 px.</li><li>No horizontal overflow.</li><li>The analytics wake-up and temporary-storage messages appear.</li><li>Every page passes the smoke test at three widths.</li></ul> |

**Not verified, because doing so would mean deploying, or using a real key:**
- an actual Vercel or Render deployment, including Vercel's handling of `api/generate-scenarios.js` and the `functions`/`rewrites` config;
- a real Gemini request. The provider is tested against a fake client that follows the SDK's types. The default model name comes from Google's documentation and is not confirmed for your key;
- Add to Home Screen on a physical iPhone. The tags and manifest follow Apple's and Chrome's documented requirements, and an iPhone-sized viewport was tested in Chromium, not Safari.

Run the checks in [step 6](#6-check-the-deployment) after your first deploy.
