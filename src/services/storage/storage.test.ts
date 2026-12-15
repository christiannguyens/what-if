import { beforeEach, describe, expect, it } from "vitest";
import { buildPreviewSimulation, buildSampleSimulations } from "../../data/samples";
import { CURRENT_SCHEMA_VERSION, parseStoredSimulation } from "./schema";
import {
  clearLocalSimulations,
  LOCAL_SIMULATIONS_KEY,
  LocalSimulationRepository,
  QUARANTINE_KEY,
  quarantinedEntries,
} from "./localRepository";
import { ConflictError } from "./repository";

/** Minimal in-memory Storage; `refuse` makes setItem throw for one key (simulates a full disk). */
class MemoryStorage {
  data = new Map<string, string>();
  refuse: string | null = null;
  getItem(k: string) {
    return this.data.has(k) ? this.data.get(k)! : null;
  }
  setItem(k: string, v: string) {
    if (k === this.refuse) throw new DOMException("full", "QuotaExceededError");
    this.data.set(k, String(v));
  }
  removeItem(k: string) {
    this.data.delete(k);
  }
  clear() {
    this.data.clear();
  }
  key(i: number) {
    return [...this.data.keys()][i] ?? null;
  }
  get length() {
    return this.data.size;
  }
}

let storage: MemoryStorage;
beforeEach(() => {
  storage = new MemoryStorage();
  (globalThis as { localStorage?: unknown }).localStorage = storage;
});

const stored = () => JSON.parse(storage.getItem(LOCAL_SIMULATIONS_KEY) ?? "[]") as Record<string, unknown>[];

describe("stored simulation schema", () => {
  it("accepts every simulation the app itself creates", () => {
    for (const sim of [...buildSampleSimulations(), buildPreviewSimulation()]) {
      const entry = parseStoredSimulation(JSON.parse(JSON.stringify(sim)));
      expect(entry.status, sim.title).toBe("ok");
    }
  });

  it("migrates entries written before schemaVersion and revision existed", () => {
    const legacy = JSON.parse(JSON.stringify(buildSampleSimulations()[0]));
    delete legacy.schemaVersion;
    delete legacy.analysis;
    const entry = parseStoredSimulation(legacy);
    expect(entry.status).toBe("ok");
    if (entry.status === "ok") {
      expect(entry.simulation.schemaVersion).toBe(1);
      expect(entry.simulation.revision).toBe(0);
      expect(entry.migrated).toBe(true);
    }
  });

  it("keeps unknown fields instead of stripping them", () => {
    const sim = { ...JSON.parse(JSON.stringify(buildSampleSimulations()[0])), futureField: { a: 1 } };
    const entry = parseStoredSimulation(sim);
    expect(entry.status === "ok" && (entry.simulation as unknown as { futureField: unknown }).futureField).toEqual({ a: 1 });
  });

  it("flags newer versions and invalid entries without throwing", () => {
    const sim = JSON.parse(JSON.stringify(buildSampleSimulations()[0]));
    expect(parseStoredSimulation({ ...sim, schemaVersion: CURRENT_SCHEMA_VERSION + 1 }).status).toBe("newer");
    const bad = parseStoredSimulation({ ...sim, scenarios: [{ id: 3 }] });
    expect(bad.status).toBe("invalid");
    if (bad.status === "invalid") expect(bad.reason).toMatch(/scenarios\.0/);
    expect(parseStoredSimulation(null).status).toBe("invalid");
    expect(parseStoredSimulation("text").status).toBe("invalid");
  });
});

describe("local repository", () => {
  const [a, b] = buildSampleSimulations();

  it("sets invalid entries aside and still loads the rest", async () => {
    storage.setItem(LOCAL_SIMULATIONS_KEY, JSON.stringify([a, { id: "broken", title: 5 }]));
    const repo = new LocalSimulationRepository();
    const list = await repo.list();
    expect(list.map((s) => s.id)).toEqual([a.id]);
    expect(repo.issues()).toEqual({ invalid: 1, newer: 0 });
    expect(quarantinedEntries()[0]).toMatchObject({ id: "broken", data: { id: "broken", title: 5 } });
    expect(stored().map((s) => s.id)).toEqual([a.id]);
  });

  it("never deletes invalid entries when there is no room to set them aside", async () => {
    storage.setItem(LOCAL_SIMULATIONS_KEY, JSON.stringify([a, { id: "broken" }]));
    storage.refuse = QUARANTINE_KEY;
    const repo = new LocalSimulationRepository();
    expect((await repo.list()).length).toBe(1);
    await repo.save({ ...a, title: "edited" }, "update");
    expect(stored().map((s) => s.id).sort()).toEqual(["broken", a.id].sort());
    expect(repo.issues().invalid).toBe(1);
  });

  it("keeps entries from a newer app version through saves", async () => {
    const future = { ...JSON.parse(JSON.stringify(b)), schemaVersion: 99 };
    storage.setItem(LOCAL_SIMULATIONS_KEY, JSON.stringify([a, future]));
    const repo = new LocalSimulationRepository();
    expect((await repo.list()).map((s) => s.id)).toEqual([a.id]);
    expect(repo.issues().newer).toBe(1);
    await repo.save({ ...a, title: "edited" }, "update");
    await repo.remove(a.id);
    expect(stored()).toEqual([future]);
  });

  it("sets an unreadable store aside, and Delete all works even then", async () => {
    storage.setItem(LOCAL_SIMULATIONS_KEY, "{not json");
    const repo = new LocalSimulationRepository();
    expect(await repo.list()).toEqual([]);
    expect(quarantinedEntries()[0].data).toBe("{not json");
    storage.setItem(LOCAL_SIMULATIONS_KEY, "{not json");
    clearLocalSimulations();
    expect(storage.getItem(LOCAL_SIMULATIONS_KEY)).toBeNull();
  });

  it("refuses to overwrite a copy another tab changed, and to re-create one it deleted", async () => {
    const tab1 = new LocalSimulationRepository();
    const tab2 = new LocalSimulationRepository();
    expect(await tab1.save(a, "create")).toBe(1);
    const seen = (await tab2.list())[0];
    expect(seen.revision).toBe(1);

    expect(await tab1.save({ ...a, title: "tab 1", revision: 1 }, "update")).toBe(2);
    await expect(tab2.save({ ...seen, title: "tab 2" }, "update")).rejects.toMatchObject({ reason: "changed" });
    expect((await tab1.list())[0].title).toBe("tab 1");

    // "Keep mine" overwrites deliberately and moves past the stored revision.
    expect(await tab2.save({ ...seen, title: "tab 2" }, "force")).toBe(3);

    await tab1.remove(a.id);
    await expect(tab2.save({ ...seen, title: "again", revision: 3 }, "update")).rejects.toBeInstanceOf(ConflictError);
    expect(await tab1.list()).toEqual([]);
    await expect(tab1.save(b, "create")).resolves.toBe(1);
    await expect(tab1.save(b, "create")).rejects.toMatchObject({ reason: "exists" });
  });

  it("upgrades legacy entries on their first save", async () => {
    const legacy = JSON.parse(JSON.stringify(a));
    delete legacy.schemaVersion;
    storage.setItem(LOCAL_SIMULATIONS_KEY, JSON.stringify([legacy]));
    const repo = new LocalSimulationRepository();
    const [loaded] = await repo.list();
    expect(await repo.save({ ...loaded, title: "x" }, "update")).toBe(1);
    expect(stored()[0]).toMatchObject({ schemaVersion: 1, revision: 1, title: "x" });
  });
});
