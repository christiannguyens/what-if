// Failure-mode checks with network interception (no services are stopped and
// Claude is never actually called):
//  1. Analytics service unreachable -> the page explains how to start it.
//  2. AI endpoint errors mid-generation -> the wizard falls back to the
//     template engine and says so.
//  3. Corrupt local storage -> the app sets it aside and says so instead of crashing.
//
// Usage: node e2e/failures.mjs [baseUrl]
import { chromium } from "playwright";

const BASE = process.argv[2] ?? "http://localhost:5173";
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
const results = [];
const pageErrors = [];

async function check(name, fn) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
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

await check("analytics service offline shows start instructions", async (page) => {
  await page.route(/localhost:8000/, (route) => route.abort("connectionrefused"));
  await page.goto(BASE + "/app/analytics", { waitUntil: "domcontentloaded" });
  await page.getByText("Service offline").waitFor();
  await page.getByText(/uvicorn app\.main:app/).waitFor();
});

await check("AI failure falls back to the template engine with a warning", async (page) => {
  let posts = 0;
  await page.route("**/api/generate-scenarios", (route) => {
    if (route.request().method() === "GET") {
      return route.fulfill({ json: { available: true, model: "gemini-test", provider: "gemini" } });
    }
    posts++;
    return route.fulfill({ status: 500, json: { ok: false, error: { code: "upstream_error", message: "Simulated failure" } } });
  });
  await page.goto(BASE + "/app/new", { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "Fill with an example" }).click();
  for (let i = 0; i < 4; i++) await page.getByRole("button", { name: "Continue" }).click();
  await page.getByText("Gemini connected").first().waitFor();
  await page.getByRole("radio", { name: /AI \(Gemini\)/ }).click();
  await page.getByRole("button", { name: "Generate scenarios" }).click();
  await page.waitForURL(/\/app\/sim\//, { timeout: 30000 });
  await page.getByText(/Template scenarios are shown instead/).first().waitFor();
  if (posts === 0) throw new Error("the AI endpoint was never called");
});

await check("corrupt local storage is set aside with a notice, not a crash", async (page, context) => {
  await context.addInitScript(() => {
    localStorage.setItem("whatif.simulations.v1", "{not json");
    localStorage.setItem("whatif.seeded.v1", "1");
  });
  await page.goto(BASE + "/app", { waitUntil: "networkidle" });
  const text = await page.locator("main").innerText();
  if (/Something went wrong/i.test(text)) throw new Error("fell through to the error boundary");
  if (!/could not be shown/i.test(text)) throw new Error(`no notice shown: ${text.slice(0, 200)}`);
  const kept = await page.evaluate(() => JSON.parse(localStorage.getItem("whatif.quarantine.v1") ?? "[]"));
  if (kept[0]?.data !== "{not json") throw new Error("the unreadable data was not kept");
});

await browser.close();
for (const r of results) console.log(r.join("  "));
if (pageErrors.length) console.log("\nUncaught page errors:\n" + pageErrors.join("\n"));
const failed = results.filter((r) => r[0] === "FAIL").length;
console.log(`\n${results.length - failed}/${results.length} checks passed`);
process.exitCode = failed || pageErrors.length ? 1 : 0;
