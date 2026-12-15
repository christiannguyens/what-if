// Checks against a production build served by `vite preview`: what Vercel
// would serve, without any backend. Run after:
//
//   VITE_ANALYTICS_URL=https://analytics.whatif.test npm run build
//   npx vite preview --port 4173 --strictPort
//   node e2e/production.mjs [baseUrl]
//
// The analytics host is fake: every request to it is intercepted, so the
// checks can simulate a sleeping free-tier server. No AI endpoint exists in a
// preview build, so the app must fall back to template mode on its own.
import { chromium } from "playwright";

const BASE = process.argv[2] ?? "http://localhost:4173";
const ANALYTICS = "https://analytics.whatif.test";
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
const results = [];
const pageErrors = [];

const IPHONE = {
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 3,
  isMobile: true,
  hasTouch: true,
  userAgent:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
};

async function check(name, fn, contextOptions = { viewport: { width: 1280, height: 900 } }) {
  const context = await browser.newContext(contextOptions);
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  page.on("pageerror", (e) => pageErrors.push(`${name}: ${e.message}`));
  try {
    await fn(page, context);
    results.push(["PASS", name]);
  } catch (e) {
    results.push(["FAIL", name, e.message.split("\n")[0]]);
  } finally {
    await context.close();
  }
}

async function noOverflow(page, where) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  if (overflow > 1) throw new Error(`horizontal overflow of ${overflow}px on ${where}`);
}

await check("manifest, icons and Home Screen tags are served", async (page) => {
  await page.goto(BASE + "/", { waitUntil: "networkidle" });
  const head = await page.evaluate(() => ({
    manifest: document.querySelector('link[rel="manifest"]')?.getAttribute("href"),
    touchIcon: document.querySelector('link[rel="apple-touch-icon"]')?.getAttribute("href"),
    capable: document.querySelector('meta[name="apple-mobile-web-app-capable"]')?.getAttribute("content"),
    title: document.querySelector('meta[name="apple-mobile-web-app-title"]')?.getAttribute("content"),
    theme: document.querySelector('meta[name="theme-color"]')?.getAttribute("content"),
  }));
  if (head.manifest !== "/manifest.webmanifest") throw new Error(`manifest link: ${head.manifest}`);
  if (head.capable !== "yes" || !head.title || !head.theme) throw new Error(`iOS meta tags: ${JSON.stringify(head)}`);

  const res = await page.request.get(BASE + head.manifest);
  if (!res.ok()) throw new Error(`manifest ${res.status()}`);
  const manifest = await res.json();
  for (const key of ["name", "short_name", "start_url", "display", "icons", "theme_color", "background_color"]) {
    if (!manifest[key]) throw new Error(`manifest is missing ${key}`);
  }
  if (manifest.display !== "standalone") throw new Error(`display is ${manifest.display}`);
  const sizes = new Set(manifest.icons.map((i) => i.sizes));
  if (!sizes.has("192x192") || !sizes.has("512x512")) throw new Error("manifest needs 192 and 512 icons");
  if (!manifest.icons.some((i) => i.purpose?.includes("maskable"))) throw new Error("no maskable icon");

  for (const src of [head.touchIcon, ...manifest.icons.map((i) => i.src)]) {
    const icon = await page.request.get(BASE + src);
    if (!icon.ok()) throw new Error(`${src}: ${icon.status()}`);
    const type = icon.headers()["content-type"] ?? "";
    if (!/image\/(png|svg\+xml)/.test(type)) throw new Error(`${src}: content-type ${type}`);
  }
  // start_url must load the app (SPA fallback).
  await page.goto(BASE + manifest.start_url, { waitUntil: "networkidle" });
  await page.getByRole("heading", { name: /simulations/i }).first().waitFor();
});

await check(
  "iPhone: create, save and reload a simulation with no backend",
  async (page) => {
    const aiPosts = [];
    page.on("request", (r) => {
      if (r.url().includes("/api/generate-scenarios") && r.method() === "POST") aiPosts.push(r.url());
    });
    await page.goto(BASE + "/app/new", { waitUntil: "networkidle" });
    await noOverflow(page, "wizard");

    // iOS zooms into fields under 16px.
    const sizes = await page.evaluate(() =>
      [...document.querySelectorAll("input:not([type=range]):not([type=checkbox]):not([type=radio]), textarea, select")]
        .filter((el) => el.offsetParent !== null)
        .map((el) => parseFloat(getComputedStyle(el).fontSize)),
    );
    if (!sizes.length) throw new Error("no visible fields found");
    if (sizes.some((s) => s < 16)) throw new Error(`fields under 16px: ${sizes.join(", ")}`);

    await page.getByRole("button", { name: "Fill with an example" }).click();
    for (let i = 0; i < 4; i++) {
      await page.getByRole("button", { name: "Continue" }).click();
      await noOverflow(page, `wizard step ${i + 2}`);
    }
    // No AI endpoint exists in this build: the AI option must be unavailable.
    await page.getByText("Unavailable").first().waitFor();
    await page.getByRole("radio", { name: /Template \(offline\)/ }).click();
    await page.getByRole("button", { name: "Generate scenarios" }).click();
    await page.waitForURL(/\/app\/sim\//, { timeout: 30000 });
    const url = page.url();
    // Wait until the simulation page (not the wizard) has rendered its title.
    await page.waitForFunction(() => {
      const h1 = document.querySelector("main h1, h1");
      return h1 && h1.textContent.trim() && h1.textContent.trim() !== "Review";
    });
    const title = (await page.locator("h1").first().innerText()).trim();
    await noOverflow(page, "simulation overview");

    await page.reload({ waitUntil: "networkidle" });
    if (page.url() !== url) throw new Error("deep link changed on reload");
    const after = (await page.locator("h1").first().innerText()).trim();
    if (after !== title) throw new Error(`title after reload: "${after}" (expected "${title}")`);

    await page.goto(BASE + "/app", { waitUntil: "networkidle" });
    await page.getByText(title).filter({ visible: true }).first().waitFor();
    await noOverflow(page, "dashboard");
    if (aiPosts.length) throw new Error(`unexpected AI requests: ${aiPosts.join(", ")}`);
  },
  IPHONE,
);

await check(
  "iPhone: a sleeping analytics server shows a wake-up message, then the temporary-storage warning",
  async (page) => {
    await page.route(`${ANALYTICS}/**`, async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === "/health") {
        await new Promise((r) => setTimeout(r, 4500));
        return route.fulfill({
          json: { status: "ok", version: "0.1.0", datasets: 0, models: 0, libraries: {}, storage: "ephemeral" },
        });
      }
      if (path === "/datasets") return route.fulfill({ json: { datasets: [] } });
      if (path === "/models") return route.fulfill({ json: { models: [] } });
      return route.fulfill({ status: 404, json: { error: { code: "not_found", message: "not found" } } });
    });
    await page.goto(BASE + "/app/analytics", { waitUntil: "domcontentloaded" });
    await page.getByText("Waking up the analytics service").waitFor({ timeout: 6000 });
    await page.getByText("Uploads on this server are temporary").waitFor({ timeout: 10000 });
    await noOverflow(page, "analytics");
  },
  IPHONE,
);

await check("an unreachable hosted analytics server does not show local setup steps", async (page) => {
  await page.route(`${ANALYTICS}/**`, (route) => route.abort("connectionrefused"));
  await page.goto(BASE + "/app/analytics", { waitUntil: "domcontentloaded" });
  await page.getByText("The analytics service can't be reached").waitFor();
  if (await page.getByText(/uvicorn/).count()) throw new Error("local uvicorn instructions shown for a hosted service");
});

await browser.close();
for (const r of results) console.log(r.join("  "));
if (pageErrors.length) console.log("\nUncaught page errors:\n" + pageErrors.join("\n"));
const failed = results.filter((r) => r[0] === "FAIL").length;
console.log(`\n${results.length - failed}/${results.length} checks passed`);
process.exitCode = failed || pageErrors.length ? 1 : 0;
