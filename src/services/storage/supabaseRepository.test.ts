/**
 * SupabaseSimulationRepository against an in-memory stand-in for the
 * PostgREST query builder. The fake applies row-level security the way the
 * migrations do (each user sees only their own rows) and reports a duplicate
 * primary key as Postgres error 23505, whoever owns the existing row.
 */
import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { buildSampleSimulations } from "../../data/samples";
import { SupabaseSimulationRepository } from "./supabaseRepository";
import { ConflictError } from "./repository";

type Row = Record<string, unknown> & { id: string; user_id: string; revision: number };

class FakeDb {
  rows: Row[] = [];
  /** Simulates a delete policy that silently matches nothing. */
  denyDelete = false;
  client(userId: string): SupabaseClient {
    return { from: () => new Table(this, userId) } as unknown as SupabaseClient;
  }
}

class Table {
  constructor(private db: FakeDb, private userId: string) {}
  select(cols: string) {
    return new Query(this.db, this.userId, "select", null, cols);
  }
  insert(row: Record<string, unknown>) {
    return new Query(this.db, this.userId, "insert", row);
  }
  upsert(row: Record<string, unknown>) {
    return new Query(this.db, this.userId, "upsert", row);
  }
  update(row: Record<string, unknown>) {
    return new Query(this.db, this.userId, "update", row);
  }
  delete() {
    return new Query(this.db, this.userId, "delete", null);
  }
}

type Result = { data: unknown; error: { code?: string; message: string } | null };

class Query implements PromiseLike<Result> {
  private filters: [string, unknown][] = [];
  private returning: string | null = null;
  private single = false;
  constructor(
    private db: FakeDb,
    private userId: string,
    private op: "select" | "insert" | "upsert" | "update" | "delete",
    private payload: Record<string, unknown> | null,
    cols?: string,
  ) {
    if (cols) this.returning = cols;
  }
  eq(col: string, value: unknown) {
    this.filters.push([col, value]);
    return this;
  }
  order() {
    return this;
  }
  select(cols: string) {
    this.returning = cols;
    return this;
  }
  maybeSingle() {
    this.single = true;
    return this;
  }
  private visible() {
    return this.db.rows.filter((r) => r.user_id === this.userId && this.filters.every(([c, v]) => r[c] === v));
  }
  private project(rows: Row[]) {
    const cols = (this.returning ?? "*").split(",").map((c) => c.trim());
    const out = rows.map((r) => (cols[0] === "*" ? { ...r } : Object.fromEntries(cols.map((c) => [c, r[c]]))));
    return this.single ? out[0] ?? null : out;
  }
  private exec(): Result {
    const p = this.payload ?? {};
    switch (this.op) {
      case "select":
        return { data: this.project(this.visible()), error: null };
      case "insert": {
        if (this.db.rows.some((r) => r.id === p.id)) return { data: null, error: { code: "23505", message: "duplicate key" } };
        this.db.rows.push({ revision: 0, ...p } as Row);
        return { data: null, error: null };
      }
      case "upsert": {
        const existing = this.db.rows.find((r) => r.id === p.id);
        if (existing && existing.user_id !== this.userId) return { data: null, error: { code: "42501", message: "row-level security" } };
        if (existing) Object.assign(existing, p);
        else this.db.rows.push({ revision: 0, ...p } as Row);
        return { data: null, error: null };
      }
      case "update": {
        const hit = this.visible();
        for (const r of hit) Object.assign(r, p);
        return { data: this.returning ? this.project(hit) : null, error: null };
      }
      case "delete": {
        const hit = this.db.denyDelete ? [] : this.visible();
        this.db.rows = this.db.rows.filter((r) => !hit.includes(r));
        return { data: this.returning ? this.project(hit) : null, error: null };
      }
    }
  }
  then<A = Result, B = never>(
    ok?: ((v: Result) => A | PromiseLike<A>) | null,
    bad?: ((e: unknown) => B | PromiseLike<B>) | null,
  ): PromiseLike<A | B> {
    return Promise.resolve(this.exec()).then(ok, bad);
  }
}

describe("Supabase repository", () => {
  const [a, b] = buildSampleSimulations();

  it("creates, lists and updates with a revision guard", async () => {
    const db = new FakeDb();
    const tab1 = new SupabaseSimulationRepository(db.client("u1"), "u1");
    const tab2 = new SupabaseSimulationRepository(db.client("u1"), "u1");
    expect(await tab1.save(a, "create")).toBe(1);
    const [seen] = await tab2.list();
    expect(seen.revision).toBe(1);

    expect(await tab1.save({ ...a, title: "tab 1", revision: 1 }, "update")).toBe(2);
    await expect(tab2.save({ ...seen, title: "tab 2" }, "update")).rejects.toMatchObject({ reason: "changed" });
    expect((await tab1.list())[0].title).toBe("tab 1");
    expect(await tab2.save({ ...seen, title: "tab 2" }, "force")).toBe(3);
    expect(db.rows[0]).toMatchObject({ revision: 3, title: "tab 2" });
    expect((db.rows[0].data as { revision: number }).revision).toBe(3);
  });

  it("reports a deletion elsewhere as a conflict instead of re-creating the row", async () => {
    const db = new FakeDb();
    const repo = new SupabaseSimulationRepository(db.client("u1"), "u1");
    await repo.save(a, "create");
    await repo.remove(a.id);
    await expect(repo.save({ ...a, revision: 1 }, "update")).rejects.toMatchObject({ reason: "deleted" });
    expect(db.rows).toEqual([]);
  });

  it("does not report success when a delete is refused", async () => {
    const db = new FakeDb();
    const repo = new SupabaseSimulationRepository(db.client("u1"), "u1");
    await repo.save(a, "create");
    db.denyDelete = true;
    await expect(repo.remove(a.id)).rejects.toThrow(/refused/);
    db.denyDelete = false;
    await expect(repo.remove("not-there")).resolves.toBeUndefined();
  });

  it("treats an id owned by another account as taken, without exposing it", async () => {
    const db = new FakeDb();
    await new SupabaseSimulationRepository(db.client("u1"), "u1").save(a, "create");
    const other = new SupabaseSimulationRepository(db.client("u2"), "u2");
    expect(await other.list()).toEqual([]);
    const err = await other.save(a, "create").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ConflictError);
    expect((err as ConflictError).reason).toBe("exists");
  });

  it("hides invalid and newer rows without touching them", async () => {
    const db = new FakeDb();
    const repo = new SupabaseSimulationRepository(db.client("u1"), "u1");
    await repo.save(b, "create");
    db.rows.push({ id: "x", user_id: "u1", revision: 0, data: { id: "x", title: 3 } });
    db.rows.push({ id: "y", user_id: "u1", revision: 0, data: { ...JSON.parse(JSON.stringify(b)), id: "y", schemaVersion: 2 } });
    expect((await repo.list()).map((s) => s.id)).toEqual([b.id]);
    expect(repo.issues()).toEqual({ invalid: 1, newer: 1 });
    expect(db.rows.length).toBe(3);
  });
});
