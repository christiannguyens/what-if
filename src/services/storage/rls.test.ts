import migration0001 from "../../../supabase/migrations/0001_simulations.sql?raw";
import migration0002 from "../../../supabase/migrations/0002_simulation_revision.sql?raw";
import { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";

/*
 * Row-level security of supabase/migrations against a real Postgres engine
 * (PGlite: Postgres compiled to WebAssembly, run in-process).
 *
 * Supabase's `auth` schema is stubbed the way Supabase defines it: auth.uid()
 * reads the `sub` claim that PostgREST sets per request, and requests run as
 * the `authenticated` role, which does not own the table, so RLS applies.
 * This checks the SQL policies; it is not a test of a hosted Supabase project.
 */

const ALICE = "00000000-0000-4000-8000-00000000000a";
const BOB = "00000000-0000-4000-8000-00000000000b";
const SIM_A = "10000000-0000-4000-8000-000000000001";
const SIM_B = "10000000-0000-4000-8000-000000000002";

let db: PGlite;

/** Run statements as a signed-in user (or anonymously with null), like a PostgREST request. */
async function as<T = Record<string, unknown>>(user: string | null, sql: string, params: unknown[] = []): Promise<T[]> {
  await db.exec("reset role");
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [user ?? ""]);
  await db.exec(user ? "set role authenticated" : "set role anon");
  try {
    return (await db.query<T>(sql, params)).rows;
  } finally {
    await db.exec("reset role");
  }
}

beforeAll(async () => {
  db = new PGlite();
  await db.exec(`
    create role anon nologin;
    create role authenticated nologin;
    create schema auth;
    create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql stable as
      $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    grant usage on schema auth to anon, authenticated;
    grant execute on function auth.uid() to anon, authenticated;
    insert into auth.users (id) values ('${ALICE}'), ('${BOB}');
  `);
  await db.exec(migration0001);
  await db.exec(migration0002);
  // Supabase grants table access to these roles; RLS then decides row by row.
  await db.exec("grant select, insert, update, delete on public.simulations to anon, authenticated;");
  await as(ALICE, "insert into public.simulations (id, title, data) values ($1, 'Alice', '{}'::jsonb)", [SIM_A]);
  await as(BOB, "insert into public.simulations (id, title, data) values ($1, 'Bob', '{}'::jsonb)", [SIM_B]);
}, 60_000);

describe("simulations row-level security (real Postgres via PGlite)", () => {
  it("fills user_id from the signed-in user and shows each user only their own rows", async () => {
    expect(await as(ALICE, "select id, user_id, revision from public.simulations")).toEqual([{ id: SIM_A, user_id: ALICE, revision: 0 }]);
    expect(await as(BOB, "select id from public.simulations")).toEqual([{ id: SIM_B }]);
  });

  it("shows nothing to an anonymous request and refuses its inserts", async () => {
    expect(await as(null, "select id from public.simulations")).toEqual([]);
    await expect(as(null, "insert into public.simulations (id, data) values (gen_random_uuid(), '{}'::jsonb)")).rejects.toThrow();
  });

  it("refuses an insert that claims another user's id", async () => {
    await expect(
      as(ALICE, "insert into public.simulations (id, user_id, data) values (gen_random_uuid(), $1, '{}'::jsonb)", [BOB]),
    ).rejects.toThrow(/row-level security/);
  });

  it("cannot update or delete another user's row (zero rows affected)", async () => {
    expect(await as(ALICE, "update public.simulations set title = 'hijacked' where id = $1 returning id", [SIM_B])).toEqual([]);
    expect(await as(ALICE, "delete from public.simulations where id = $1 returning id", [SIM_B])).toEqual([]);
    expect(await as(BOB, "select title from public.simulations where id = $1", [SIM_B])).toEqual([{ title: "Bob" }]);
  });

  it("cannot hand a row over to another user", async () => {
    await expect(as(ALICE, "update public.simulations set user_id = $1 where id = $2", [BOB, SIM_A])).rejects.toThrow(/row-level security/);
  });

  it("supports the app's revision check: a stale revision updates nothing", async () => {
    const bump = "update public.simulations set title = $1, revision = revision + 1 where id = $2 and revision = $3 returning revision";
    expect(await as(ALICE, bump, ["v1", SIM_A, 0])).toEqual([{ revision: 1 }]);
    expect(await as(ALICE, bump, ["stale", SIM_A, 0])).toEqual([]);
    expect(await as(ALICE, "select title from public.simulations where id = $1", [SIM_A])).toEqual([{ title: "v1" }]);
  });

  it("deletes a user's simulations when the account is deleted", async () => {
    await db.exec(`delete from auth.users where id = '${BOB}'`);
    expect((await db.query("select count(*)::int as n from public.simulations where user_id = $1", [BOB])).rows).toEqual([{ n: 0 }]);
  });
});
