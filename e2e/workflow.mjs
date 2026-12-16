// End-to-end workflow through the real UI: create a simulation with the
// offline template engine, edit it, check persistence, run the analyses,
// duplicate and delete, then import a dataset, train a model, predict, push
// the prediction into a scenario and evaluate the model; then train a
// classifier and a forecast and use them as a rating and a duration.
//
// Usage: node e2e/workflow.mjs [baseUrl]
// Requires the dev server (npm run dev) and, for the analytics steps, the
// analytics service on :8000. No Claude calls are made (template engine only).
import { chromium } from "playwright";
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

const BASE = process.argv[2] ?? "http://localhost:5173";
const OUT = fileURLToPath(new URL("./artifacts/", import.meta.url));
const CSV = fileURLToPath(new URL("../analytics/sample_data/synthetic_relocation_costs.csv", import.meta.url));
const CLASS_CSV = fileURLToPath(new URL("../analytics/sample_data/synthetic_course_completion.csv", import.meta.url));
const SERIES_CSV = fileURLToPath(new URL("../analytics/sample_data/synthetic_monthly_savings.csv", import.meta.url));
mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await context.newPage();
page.setDefaultTimeout(15000);
const consoleErrors = [];
page.on("console", (m) => m.type() === "error" && consoleErrors.push(`${page.url()}: ${m.text().slice(0, 300)}`));
page.on("pageerror", (e) => consoleErrors.push(`pageerror ${page.url()}: ${e.message}`));

const results = [];
async function step(name, fn) {
  try {
    await fn();
    results.push(["PASS", name]);
  } catch (e) {
    results.push(["FAIL", name, e.message.split("\n")[0]]);
    await page.screenshot({ path: `${OUT}fail-${name.replace(/\W+/g, "-")}.png`, fullPage: true }).catch(() => {});
  }
}
const expect = (cond, msg) => {
  if (!cond) throw new Error(msg);
};
const simCount = () => page.evaluate(() => JSON.parse(localStorage.getItem("whatif.simulations.v1") ?? "[]").length);
const TITLE = "Open a second studio location?";
const DATASET = `E2E relocation copy ${Date.now()}`;

await step("wizard creates a simulation with the template engine", async () => {
  await page.goto(BASE + "/app/new", { waitUntil: "networkidle" });
  await page.getByLabel("What are you deciding?").fill(TITLE);
  await page.getByLabel("Your current situation").fill("I run one pottery studio that is fully booked on weekends. A second space is available across town.");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByLabel("Option 1 name").fill("Lease the second space");
  await page.getByRole("button", { name: "Add option" }).click();
  await page.getByLabel("Option 2 name").fill("Extend hours at the current studio");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("radio", { name: /Template \(offline\)/ }).click();
  await page.getByRole("button", { name: "Generate scenarios" }).click();
  await page.waitForURL(/\/app\/sim\//, { timeout: 30000 });
  await page.getByRole("heading", { name: TITLE }).waitFor();
  for (const n of ["Lease the second space", "Extend hours at the current studio"]) {
    expect(await page.getByText(n).first().isVisible(), `scenario "${n}" not shown`);
  }
});
const simUrl = page.url().split("?")[0];

await step("user options are left unrated by the template engine", async () => {
  await page.goto(simUrl + "?tab=overview", { waitUntil: "networkidle" });
  const coverage = await page.getByText("Rated coverage", { exact: true }).locator("..").first().innerText();
  expect(!/100%/.test(coverage), `expected missing ratings for user options, got: ${coverage}`);
});

await step("rename persists across reload", async () => {
  await page.getByTitle("Rename").click();
  const input = page.getByLabel("Simulation title");
  await input.fill("Second studio: lease or extend hours?");
  await input.press("Enter");
  await page.waitForTimeout(900); // debounced save
  await page.reload({ waitUntil: "networkidle" });
  await page.getByRole("heading", { name: "Second studio: lease or extend hours?" }).waitFor();
});

await step("add an assumption and regenerate keeps it", async () => {
  await page.goto(simUrl + "?tab=scenarios", { waitUntil: "networkidle" });
  const assumption = "The landlord accepts a 12-month lease";
  await page.getByPlaceholder(/Add an assumption/).fill(assumption);
  await page.getByRole("button", { name: "Add", exact: true }).click();
  // Assumption rows are inline-editable fields, so match on their value.
  await page.waitForFunction((t) => [...document.querySelectorAll("input, textarea")].some((el) => el.value === t), assumption);
  await page.getByRole("button", { name: /Regenerate with my assumptions/ }).click();
  // Choose the offline engine so the test never calls Claude.
  await page.getByRole("dialog").getByRole("button", { name: /Use template \(offline\)|Rebuild with template/ }).click();
  await page.getByText(/Regenerated "/).first().waitFor();
  await page.waitForTimeout(900);
  // Assumption rows are inline inputs, so check the stored scenario.
  const kept = await page.evaluate((text) => {
    const sims = JSON.parse(localStorage.getItem("whatif.simulations.v1") ?? "[]");
    return sims.some((s) => s.scenarios.some((sc) => sc.assumptions.some((a) => a.text === text && a.source === "user")));
  }, assumption);
  expect(kept, "user assumption was not preserved after regeneration");
});

await step("Regenerate all can be undone", async () => {
  await page.goto(simUrl, { waitUntil: "networkidle" });
  const idsOf = () =>
    page.evaluate((id) => JSON.parse(localStorage.getItem("whatif.simulations.v1") ?? "[]").find((s) => s.id === id)?.scenarios.map((x) => x.id).join(","), simUrl.split("/").pop());
  const before = await idsOf();
  await page.getByRole("button", { name: "Regenerate all" }).click();
  await page.getByRole("dialog").getByRole("button", { name: /Use template \(offline\)|Rebuild with template/ }).click();
  await page.getByText("Scenarios rebuilt with the template engine").waitFor();
  await page.waitForTimeout(900);
  expect((await idsOf()) !== before, "regeneration did not replace the scenarios");
  await page.getByRole("button", { name: "Undo" }).click();
  await page.waitForTimeout(900);
  expect((await idsOf()) === before, "Undo did not restore the previous scenarios");
  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: /Earlier versions/ }).waitFor();
  await page.keyboard.press("Escape");
});

await step("guided rating step names a leader once options are rated", async () => {
  await page.goto(simUrl, { waitUntil: "networkidle" });
  await page.getByText("Step 1 · Rate your options").waitFor();
  expect(await page.getByText("Not yet").first().isVisible(), "a leader was shown before any rating");
  const inputs = page.getByRole("spinbutton", { name: / rating for / });
  const n = await inputs.count();
  expect(n > 0, "no rating inputs in the guided step");
  for (let i = 0; i < n; i++) await inputs.nth(i).fill(String((i * 3) % 11));
  await page.getByText(/Step 1 · Rate your options|Finish rating/).waitFor({ state: "detached" });
  await page.getByText("Highest weighted score").locator("xpath=..").getByText("Not yet").waitFor({ state: "detached" });
});

await step("changing a priority weight updates the score", async () => {
  await page.goto(simUrl + "?tab=scoring", { waitUntil: "networkidle" });
  const ranking = page.getByText("Live ranking").locator("xpath=ancestor::section[1]");
  const before = await ranking.innerText();
  const slider = page.getByRole("slider").first();
  await slider.focus();
  for (let i = 0; i < 10; i++) await slider.press("ArrowLeft");
  await page.waitForTimeout(300);
  expect((await ranking.innerText()) !== before, "ranking text did not change after moving a weight");
});

await step("an opt-in cost criterion is calculated from estimates", async () => {
  await page.goto(simUrl + "?tab=inputs", { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "Add cost from estimates" }).click();
  await page.getByRole("button", { name: "Apply changes" }).first().click();
  await page.goto(simUrl + "?tab=scoring", { waitUntil: "networkidle" });
  // Template scenarios carry no invented cost estimate, so the criterion asks for one.
  await page.getByText(/Calculated from each scenario's cost estimate|Calculated: /).first().waitFor();
  await page.getByText(/No cost estimate/).first().waitFor();
  expect((await page.getByRole("spinbutton", { name: /rating for Cost/ }).count()) === 0, "derived Cost ratings should not be editable");
});

await step("Monte Carlo runs and a new seed changes the run", async () => {
  await page.goto(simUrl + "?tab=uncertainty", { waitUntil: "networkidle" });
  await page.getByText(/5,000 trials/).first().waitFor();
  const seed = page.getByLabel("Random seed");
  const before = await seed.inputValue();
  await page.getByRole("button", { name: "New seed" }).click();
  await page.waitForTimeout(500);
  expect((await seed.inputValue()) !== before, "seed unchanged");
});

await step("'What drives it' explains the most influential input (old ?tab=sensitivity links still land there)", async () => {
  await page.goto(simUrl + "?tab=uncertainty", { waitUntil: "networkidle" });
  await page.getByRole("radio", { name: "What drives it" }).click();
  await page.getByText("Variable importance").waitFor();
  await page.getByText(/most influential input/).waitFor();
  await page.goto(simUrl + "?tab=sensitivity", { waitUntil: "networkidle" });
  await page.getByText("Variable importance").waitFor();
});

await step("duplicate then delete from the simulation menu", async () => {
  const start = await simCount();
  await page.goto(simUrl, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: /actions|more/i }).last().click();
  await page.getByRole("menuitem", { name: "Duplicate" }).click();
  await page.waitForTimeout(900);
  expect((await simCount()) === start + 1, `duplicate: expected ${start + 1}, got ${await simCount()}`);
  await page.getByRole("button", { name: /actions|more/i }).last().click();
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Delete" }).click();
  await page.waitForURL(/\/app\/?$/);
  await page.waitForTimeout(900);
  expect((await simCount()) === start, `delete: expected ${start}, got ${await simCount()}`);
});

await step("import a CSV declared as synthetic", async () => {
  await page.goto(BASE + "/app/analytics", { waitUntil: "networkidle" });
  await page.locator('input[type="file"]').setInputFiles(CSV);
  await page.getByLabel("Name").fill(DATASET);
  await page.locator("label", { hasText: "Generated or simulated" }).click();
  await page.getByLabel("Source").fill("Copy of the bundled synthetic sample, uploaded by the e2e test");
  await page.getByRole("button", { name: "Import & validate" }).click();
  await page.getByText(DATASET).first().waitFor();
});

await step("train a regression model", async () => {
  await page.getByRole("button", { name: "Train a model" }).first().click();
  const ds = page.getByLabel("Dataset");
  const value = await ds.locator("option", { hasText: DATASET }).getAttribute("value");
  await ds.selectOption(value);
  await page.getByRole("radio", { name: "Regression" }).or(page.getByRole("button", { name: "Regression" })).first().click();
  await page.getByLabel(/Target/).selectOption("total_cost_usd");
  await page.getByRole("button", { name: "Train & evaluate" }).click();
  await page.getByText(/baseline/i).first().waitFor({ timeout: 60000 });
  await page.getByRole("button", { name: "Predict" }).waitFor({ timeout: 30000 });
});

await step("predict and link the interval to a scenario", async () => {
  const predictPanel = page.getByText("Enter feature values for one case").locator("xpath=ancestor::section[1]");
  const fields = predictPanel.locator("label");
  const values = { distance_km: "1500", household_size: "3", home_size_sqft: "1800", has_pets: "true", season: "summer" };
  for (let i = 0; i < (await fields.count()); i++) {
    const name = (await fields.nth(i).locator("span").first().innerText()).split("·")[0].trim();
    if (!values[name]) continue;
    const select = fields.nth(i).locator("select");
    if (await select.count()) await select.selectOption(values[name]);
    else await fields.nth(i).locator("input").fill(values[name]);
  }
  await page.getByRole("button", { name: "Predict" }).click();
  await page.getByText("80% interval").first().waitFor();
  await page.getByRole("button", { name: "Use in a scenario" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByText(/trained on synthetic data/i).first().waitFor();
  const apply = dialog.getByRole("button", { name: "Apply" });
  expect(await apply.isDisabled(), "Apply enabled before the prediction's unit was confirmed");
  await dialog.getByRole("checkbox").check();
  await apply.click();
  await page.getByText("Linked to scenario").waitFor();
});

await step("evaluate against another dataset", async () => {
  await page.getByRole("button", { name: "Evaluate" }).click();
  await page.getByText(/rows evaluated/).waitFor({ timeout: 30000 });
});

await step("linked scenario shows the model-sourced cost", async () => {
  await page.waitForTimeout(900);
  const sims = await page.evaluate(() => JSON.parse(localStorage.getItem("whatif.simulations.v1") ?? "[]"));
  const linked = sims.find((s) => s.scenarios.some((sc) => sc.cost?.source === "model"));
  expect(linked, "no scenario has a model-sourced cost");
  const override = Object.values(linked.analysis?.overrides ?? {}).find((o) => o.source === "model");
  const pts = override?.distribution?.points ?? [];
  expect(override?.distribution?.kind === "quantiles", "Monte Carlo override missing or not the model's percentiles");
  expect(pts.length >= 3 && pts.every((q, i) => i === 0 || (q.p > pts[i - 1].p && q.value >= pts[i - 1].value)), "model percentiles are not ordered");
  await page.goto(`${BASE}/app/sim/${linked.id}?tab=simulate`, { waitUntil: "networkidle" });
  await page.getByRole("radio", { name: "Cost" }).or(page.getByRole("button", { name: "Cost", exact: true })).first().click();
  await page.getByText(/trained on SYNTHETIC data/).first().waitFor();
  // The editor shows the percentile fields for the linked cost.
  await page.getByRole("spinbutton", { name: "P10" }).first().waitFor();
});


async function importSynthetic(file, name) {
  await page.goto(BASE + "/app/analytics", { waitUntil: "networkidle" });
  await page.locator('input[type="file"]').setInputFiles(file);
  await page.getByLabel("Name").fill(name);
  await page.locator("label", { hasText: "Generated or simulated" }).click();
  await page.getByLabel("Source").fill("Copy of a bundled synthetic sample, uploaded by the e2e test");
  await page.getByRole("button", { name: "Import & validate" }).click();
  await page.getByText(name).first().waitFor();
}

async function train(datasetName, task, target, timeColumn) {
  await page.getByRole("button", { name: "Train a model" }).first().click();
  const ds = page.getByLabel("Dataset");
  await ds.selectOption(await ds.locator("option", { hasText: datasetName }).getAttribute("value"));
  await page.getByRole("radio", { name: task, exact: true }).or(page.getByRole("button", { name: task, exact: true })).first().click();
  await page.getByLabel(/Target/).selectOption(target);
  if (timeColumn) await page.getByLabel(/Time column/).selectOption(timeColumn);
  await page.getByRole("button", { name: "Train & evaluate" }).click();
  await page.getByText(/baseline/i).first().waitFor({ timeout: 60000 });
}

const storedSims = () => page.evaluate(() => JSON.parse(localStorage.getItem("whatif.simulations.v1") ?? "[]"));

await step("a classifier's probability becomes a labeled rating", async () => {
  await importSynthetic(CLASS_CSV, `${DATASET} completion`);
  await train(`${DATASET} completion`, "Classification", "completed");
  await page.getByText(/Use as a rating/).first().waitFor();
  await page.getByRole("button", { name: "Predict" }).click();
  await page.getByRole("button", { name: "Use as a rating" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByText(/synthetic data/i).first().waitFor();
  // "1" is picked as the outcome; mark it a bad outcome to check the inversion.
  const preview = dialog.getByText(/P\(1\) = \d+% → rating/);
  const [, pct, rating] = (await preview.innerText()).match(/P\(1\) = (\d+)% → rating ([\d.]+)/) ?? [];
  expect(pct != null, "no probability preview");
  await dialog.getByLabel("Is this class a good outcome?").selectOption("bad");
  const after = (await preview.innerText()).match(/rating ([\d.]+)/)?.[1];
  expect(Math.abs(Number(rating) + Number(after) - 10) < 0.11, `ratings ${rating} and ${after} should sum to 10`);
  const scenario = await dialog.getByLabel("Scenario").locator("option:checked").innerText();
  const criterion = await dialog.getByLabel("Criterion").locator("option:checked").innerText();
  await dialog.getByRole("button", { name: "Apply" }).click();
  await page.getByText("Rating set from the model").waitFor();
  await page.waitForTimeout(900);
  const sims = await storedSims();
  const r = sims.flatMap((s) => s.scenarios.filter((sc) => sc.name === scenario).flatMap((sc) => sc.ratings.map((x) => ({ ...x, crit: s.input.criteria.find((c) => c.id === x.criterionId)?.name })))).find((x) => x.source === "model" && x.crit === criterion);
  expect(r, "no model-sourced rating stored");
  expect(Math.abs(r.value - Number(after)) < 1e-9 && r.confidence === "low", `stored ${r?.value}/${r?.confidence}, expected ${after}/low`);
  expect(/10 × \(1 − p\)/.test(r.rationale) && /SYNTHETIC/.test(r.rationale), "rationale lacks the mapping or provenance");
});

await step("a forecast period becomes a scenario's duration", async () => {
  await importSynthetic(SERIES_CSV, `${DATASET} savings`);
  await train(`${DATASET} savings`, "Forecast", "savings_balance", "month");
  // The forecast says how its intervals were checked (rolling origins, before the test period).
  await page.getByText(/Intervals were checked against (forecasts from \d+ earlier starting points|the validation period)/).waitFor();
  await page.getByLabel("Forecast period").selectOption({ index: 2 });
  const period = await page.getByLabel("Forecast period").locator("option:checked").innerText();
  await page.getByRole("button", { name: "Use in a scenario" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByText(`Use forecast for ${period} in a scenario`).waitFor();
  await dialog.getByRole("combobox").nth(2).selectOption("time");
  await dialog.getByLabel("Prediction unit").selectOption("days");
  const scenario = await dialog.getByRole("combobox").nth(1).locator("option:checked").innerText();
  await dialog.getByRole("button", { name: "Apply" }).click();
  await page.getByText("Linked to scenario").waitFor();
  await page.waitForTimeout(900);
  const sc = (await storedSims()).flatMap((s) => s.scenarios).find((x) => x.name === scenario && x.time?.source === "model");
  expect(sc, "no model-sourced duration stored");
  expect(sc.time.basis.includes(`forecast for ${period}`) && /3 periods ahead/.test(sc.time.basis), `basis: ${sc?.time.basis}`);
});

await step("a scenario links to the models page", async () => {
  const sim = (await storedSims())[0];
  await page.goto(`${BASE}/app/sim/${sim.id}?tab=scenarios`, { waitUntil: "networkidle" });
  await page.getByRole("link", { name: "Open models" }).click();
  await page.waitForURL(/\/app\/analytics\?section=models/);
  await page.getByText(/Use in a decision/).first().waitFor();
});

await page.screenshot({ path: `${OUT}workflow-final.png`, fullPage: true });

// Remove what this run created in the analytics service.
await step("clean up test dataset and models", async () => {
  const api = "http://localhost:8000";
  const models = await (await fetch(`${api}/models`)).json();
  const datasets = await (await fetch(`${api}/datasets`)).json();
  const mine = (datasets.datasets ?? datasets).filter((d) => d.name.startsWith(DATASET));
  expect(mine.length === 3, `expected 3 test datasets, found ${mine.length}`);
  for (const ds of mine) {
    for (const m of (models.models ?? models).filter((m) => m.dataset_id === ds.id)) await fetch(`${api}/models/${m.id}`, { method: "DELETE" });
    expect((await fetch(`${api}/datasets/${ds.id}`, { method: "DELETE" })).ok, `dataset delete failed: ${ds.name}`);
  }
});
await browser.close();

for (const r of results) console.log(r.join("  "));
if (consoleErrors.length) console.log("\nConsole errors:\n" + [...new Set(consoleErrors)].join("\n"));
const failed = results.filter((r) => r[0] === "FAIL").length;
console.log(`\n${results.length - failed}/${results.length} steps passed`);
process.exitCode = failed || consoleErrors.length ? 1 : 0;
