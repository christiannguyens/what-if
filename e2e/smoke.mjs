// Visit every route and simulation tab at three viewport widths, collect
// console errors and uncaught exceptions, and save screenshots for review.
//
// Usage: node e2e/smoke.mjs [baseUrl]
// Requires the dev server (npm run dev). Set CHROMIUM_PATH to use a specific
// browser binary instead of Playwright's bundled one.
import { chromium } from "playwright";
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

const BASE = process.argv[2] ?? "http://localhost:5173";
const OUT = fileURLToPath(new URL("./artifacts/", import.meta.url));
mkdirSync(OUT, { recursive: true });

const WIDTHS = [
  ["mobile", 375, 812],
  ["tablet", 768, 1024],
  ["desktop", 1440, 900],
];
const TABS = ["overview", "scenarios", "scenarios&view=compare", "scoring", "uncertainty", "uncertainty&view=drivers", "inputs"];

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || undefined,
});
const problems = [];

for (const [label, width, height] of WIDTHS) {
  const context = await browser.newContext({ viewport: { width, height } });
  const page = await context.newPage();
  page.on("console", (msg) => {
    if (msg.type() === "error" || msg.type() === "warning") {
      problems.push(`[${label}] console.${msg.type()} @ ${page.url()}: ${msg.text()}`);
    }
  });
  page.on("pageerror", (err) => problems.push(`[${label}] pageerror @ ${page.url()}: ${err.message}`));

  const shot = async (name) => {
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${OUT}${label}-${name}.png`, fullPage: true });
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    if (overflow > 1) problems.push(`[${label}] horizontal overflow ${overflow}px on ${name}`);
  };

  await page.goto(BASE + "/", { waitUntil: "networkidle" });
  await shot("landing");
  await page.goto(BASE + "/app", { waitUntil: "networkidle" });
  await shot("dashboard");

  const ids = await page.evaluate(() =>
    JSON.parse(localStorage.getItem("whatif.simulations.v1") ?? "[]").map((s) => s.id),
  );
  if (ids.length === 0) problems.push(`[${label}] no sample simulations seeded`);

  if (ids[0]) {
    for (const tab of TABS) {
      await page.goto(`${BASE}/app/sim/${ids[0]}?tab=${tab}`, { waitUntil: "networkidle" });
      await page.waitForTimeout(tab.startsWith("uncertainty") ? 1500 : 300);
      await shot(`sim-${tab.replace("&view=", "-")}`);
    }
  }
  for (const [name, path] of [
    ["new", "/app/new"],
    ["analytics", "/app/analytics"],
    ["glossary", "/app/glossary"],
    ["settings", "/app/settings"],
    ["notfound", "/app/does-not-exist"],
  ]) {
    await page.goto(BASE + path, { waitUntil: "networkidle" });
    await shot(name);
  }
  await context.close();
}

await browser.close();
console.log(problems.length ? problems.join("\n") : "No console errors, page errors or overflow.");
process.exitCode = problems.length ? 1 : 0;
