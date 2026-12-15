// Data-safety checks for browser storage (no network services involved):
//  1. Two tabs: an edit in one shows up in the other without a reload.
//  2. A tab whose copy is stale cannot silently overwrite a newer save;
//     the user chooses, and "Keep this tab's version" wins deliberately.
//  3. A simulation deleted elsewhere is not silently re-created.
//  4. A failed save stays visible until it succeeds, and closing the page
//     with unsaved edits asks first.
//  5. Corrupt and future-version entries are set aside, never deleted.
//  6. Export to JSON and import back round-trips without overwriting.
//
// Usage: node e2e/datasafety.mjs [baseUrl]
import { chromium } from "playwright";

const BASE = process.argv[2] ?? "http://localhost:5173";
const KEY = "whatif.simulations.v1";
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
const results = [];
const pageErrors = [];

async function check(name, fn) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const watch = (page) => {
    page.setDefaultTimeout(15000);
    page.on("pageerror", (e) => pageErrors.push(`${name}: ${e.message}`));
    return page;
  };
  try {
    await fn(context, async () => watch(await context.newPage()));
    results.push(["PASS", name]);
  } catch (e) {
    results.push(["FAIL", name, e.message.split("\n")[0]]);
  } finally {
    await context.close();
  }
}

const stored = (page) => page.evaluate((k) => JSON.parse(localStorage.getItem(k) ?? "[]"), KEY);

/** Opens the first sample simulation and returns its id. */
async function openFirst(page) {
  await page.goto(BASE + "/app", { waitUntil: "networkidle" });
  const list = await stored(page);
  if (!list.length) throw new Error("no seeded simulations");
  const id = list[0].id;
  await page.goto(`${BASE}/app/sim/${id}`, { waitUntil: "networkidle" });
  return id;
}

async function rename(page, title) {
  await page.locator('button[title="Rename"]').click();
  const input = page.getByLabel("Simulation title");
  await input.fill(title);
  await input.press("Enter");
}

/** Changes the stored copy behind this tab's back (no storage event fires in the writing tab). */
async function changeBehindBack(page, id, change) {
  await page.evaluate(
    ({ k, id, change }) => {
      const list = JSON.parse(localStorage.getItem(k) ?? "[]");
      const next =
        change === "delete"
          ? list.filter((s) => s.id !== id)
          : list.map((s) => (s.id === id ? { ...s, title: "Edited on another device", revision: (s.revision ?? 0) + 1 } : s));
      localStorage.setItem(k, JSON.stringify(next));
    },
    { k: KEY, id, change },
  );
}

const titleOf = async (page, id) => (await stored(page)).find((s) => s.id === id)?.title;

await check("an edit in one tab appears in another without reloading", async (_ctx, newPage) => {
  const a = await newPage();
  const id = await openFirst(a);
  const b = await newPage();
  await b.goto(`${BASE}/app/sim/${id}`, { waitUntil: "networkidle" });
  await rename(a, "Renamed in tab A");
  await b.getByRole("heading", { name: "Renamed in tab A" }).waitFor();
  await b.getByText("Renamed in tab A").first().waitFor();
});

await check("a stale tab cannot silently overwrite a newer save", async (_ctx, newPage) => {
  const page = await newPage();
  const id = await openFirst(page);
  await changeBehindBack(page, id, "change");
  await rename(page, "My edit in this tab");
  const banner = page.getByRole("alert", { name: "Unsaved changes" });
  await banner.getByText(/changed in another tab or on another device/).waitFor();
  if ((await titleOf(page, id)) !== "Edited on another device") throw new Error("the newer save was overwritten");
  await page.getByText(/changed elsewhere/).waitFor();
  await banner.getByRole("button", { name: "Keep this tab's version" }).click();
  await banner.waitFor({ state: "detached" });
  if ((await titleOf(page, id)) !== "My edit in this tab") throw new Error("keeping this tab's version did not save it");
});

await check("'Use the other version' discards this tab's edits", async (_ctx, newPage) => {
  const page = await newPage();
  const id = await openFirst(page);
  await changeBehindBack(page, id, "change");
  await rename(page, "Edit to discard");
  const banner = page.getByRole("alert", { name: "Unsaved changes" });
  await banner.getByRole("button", { name: "Use the other version" }).click();
  await banner.waitFor({ state: "detached" });
  await page.getByRole("heading", { name: "Edited on another device" }).waitFor();
  if ((await titleOf(page, id)) !== "Edited on another device") throw new Error("stored copy changed");
});

await check("a simulation deleted elsewhere is not silently re-created", async (_ctx, newPage) => {
  const page = await newPage();
  const id = await openFirst(page);
  await changeBehindBack(page, id, "delete");
  await rename(page, "Edit after deletion");
  const banner = page.getByRole("alert", { name: "Unsaved changes" });
  await banner.getByText(/deleted in another tab or on another device/).waitFor();
  await page.waitForTimeout(800);
  if ((await stored(page)).some((s) => s.id === id)) throw new Error("the deleted simulation came back on its own");
  await banner.getByRole("button", { name: "Restore with my edits" }).click();
  await banner.waitFor({ state: "detached" });
  if ((await titleOf(page, id)) !== "Edit after deletion") throw new Error("restore did not save");
});

await check("a failed save stays visible, warns on close, and can be retried", async (_ctx, newPage) => {
  const page = await newPage();
  const id = await openFirst(page);
  await page.evaluate(() => {
    const real = Storage.prototype.setItem;
    window.__restoreSetItem = () => (Storage.prototype.setItem = real);
    Storage.prototype.setItem = function () {
      throw new DOMException("Quota exceeded", "QuotaExceededError");
    };
  });
  await rename(page, "Edit while storage is full");
  const banner = page.getByRole("alert", { name: "Unsaved changes" });
  await banner.getByText(/only in this tab/).waitFor();
  // Navigating inside the app keeps the banner.
  await page.getByRole("link", { name: "Settings" }).first().click();
  await banner.waitFor();

  let warned = false;
  page.on("dialog", async (d) => {
    if (d.type() === "beforeunload") warned = true;
    await d.dismiss();
  });
  await page.close({ runBeforeUnload: true }).catch(() => {});
  await new Promise((r) => setTimeout(r, 500));
  if (!warned) throw new Error("closing with unsaved edits did not warn");
  if (page.isClosed()) throw new Error("page closed despite the warning being dismissed");

  await page.evaluate(() => window.__restoreSetItem());
  await banner.getByRole("button", { name: "Try again" }).click();
  await banner.waitFor({ state: "detached" });
  if ((await titleOf(page, id)) !== "Edit while storage is full") throw new Error("retry did not save");
});

await check("corrupt and future-version entries are set aside, never deleted", async (context, newPage) => {
  await context.addInitScript((k) => {
    if (sessionStorage.getItem("seeded-test")) return;
    sessionStorage.setItem("seeded-test", "1");
    localStorage.setItem("whatif.seeded.v1", "1");
    localStorage.setItem(k, JSON.stringify([{ id: "broken", title: 7 }, { id: "future", schemaVersion: 99, title: "From the future" }]));
  }, KEY);
  const page = await newPage();
  await page.goto(BASE + "/app", { waitUntil: "networkidle" });
  await page.getByText("2 saved simulations could not be shown").waitFor();
  const quarantine = await page.evaluate(() => JSON.parse(localStorage.getItem("whatif.quarantine.v1") ?? "[]"));
  if (quarantine.length !== 1 || quarantine[0].data.id !== "broken") throw new Error("invalid entry not set aside");
  const list = await stored(page);
  if (!list.some((s) => s.id === "future")) throw new Error("future-version entry was removed");
  await page.goto(BASE + "/app/settings", { waitUntil: "networkidle" });
  await page.getByText("1 saved simulation could not be read").waitFor();
  await page.getByText(/saved by a newer version/).waitFor();
});

await check("export to JSON and import it back without overwriting", async (_ctx, newPage) => {
  const page = await newPage();
  const id = await openFirst(page);
  const title = await titleOf(page, id);
  await page.getByRole("button", { name: "More actions" }).click();
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("menuitem", { name: "Export as JSON" }).click()]);
  const file = await download.path();
  const before = (await stored(page)).length;
  await page.goto(BASE + "/app", { waitUntil: "networkidle" });
  await page.locator('input[type="file"][aria-label^="Import"]').setInputFiles(file);
  await page.getByText("Imported 1 simulation").waitFor();
  const after = await stored(page);
  if (after.length !== before + 1) throw new Error(`expected ${before + 1} simulations, found ${after.length}`);
  if (!after.some((s) => s.id === id && s.title === title)) throw new Error("the original was changed");
  if (!after.some((s) => s.id !== id && s.title === `${title} (imported)`)) throw new Error("the imported copy is missing");
});

await browser.close();
for (const r of results) console.log(r.join("  "));
if (pageErrors.length) console.log("\nUncaught page errors:\n" + pageErrors.join("\n"));
const failed = results.filter((r) => r[0] === "FAIL").length;
console.log(`\n${results.length - failed}/${results.length} checks passed`);
process.exitCode = failed || pageErrors.length ? 1 : 0;
