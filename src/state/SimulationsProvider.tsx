/**
 * Simulation store: in-memory state with debounced persistence through the
 * active repository (local or Supabase). Components read and update through
 * this context only.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Simulation } from "../types/domain";
import type { SimulationRepository } from "../services/storage/repository";
import { LocalSimulationRepository, hasSeededSamples, markSamplesSeeded } from "../services/storage/localRepository";
import { SupabaseSimulationRepository } from "../services/storage/supabaseRepository";
import { supabase } from "../services/supabase";
import { buildSampleSimulations } from "../data/samples";
import { uid, nowIso } from "../lib/id";
import { useAuth } from "./AuthProvider";

export type SaveState = "idle" | "saving" | "saved" | "error";

interface SimulationsState {
  status: "loading" | "ready" | "error";
  error: string | null;
  simulations: Simulation[];
  storage: "local" | "supabase";
  saveState: SaveState;
  saveError: string | null;
  get: (id: string) => Simulation | undefined;
  create: (sim: Simulation) => Promise<void>;
  update: (id: string, updater: (s: Simulation) => Simulation) => void;
  duplicate: (id: string) => Promise<Simulation | null>;
  remove: (id: string) => Promise<void>;
  reload: () => Promise<void>;
  restoreSamples: () => Promise<void>;
  copyLocalToCloud: () => Promise<number>;
  clearLocal: () => Promise<void>;
}

const Ctx = createContext<SimulationsState | null>(null);
const SAVE_DEBOUNCE_MS = 500;

export function SimulationsProvider({ children }: { children: ReactNode }) {
  const { user, ready: authReady } = useAuth();
  const repo: SimulationRepository = useMemo(
    () => (supabase && user ? new SupabaseSimulationRepository(supabase, user.id) : new LocalSimulationRepository()),
    [user],
  );

  const [status, setStatus] = useState<SimulationsState["status"]>("loading");
  const [error, setError] = useState<string | null>(null);
  const [simulations, setSimulations] = useState<Simulation[]>([]);
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [saveError, setSaveError] = useState<string | null>(null);

  const latest = useRef(new Map<string, Simulation>());
  const timers = useRef(new Map<string, number>());

  const load = useCallback(async () => {
    setStatus("loading");
    setError(null);
    try {
      let list = await repo.list();
      if (repo.kind === "local" && list.length === 0 && !hasSeededSamples()) {
        // Mark before the first await: StrictMode (and fast remounts) can run two
        // loads concurrently, and both would otherwise seed the samples.
        markSamplesSeeded();
        const samples = buildSampleSimulations();
        for (const s of samples) await repo.save(s);
        list = await repo.list();
      }
      setSimulations(list);
      setStatus("ready");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load simulations.");
      setStatus("error");
    }
  }, [repo]);

  useEffect(() => {
    if (authReady) void load();
  }, [authReady, load]);

  const persist = useCallback(
    async (sim: Simulation) => {
      setSaveState("saving");
      try {
        await repo.save(sim);
        setSaveState("saved");
        setSaveError(null);
      } catch (e) {
        setSaveState("error");
        setSaveError(e instanceof Error ? e.message : "Save failed.");
      }
    },
    [repo],
  );

  const flush = useCallback(() => {
    for (const [id, t] of timers.current) {
      window.clearTimeout(t);
      const sim = latest.current.get(id);
      if (sim) void persist(sim);
    }
    timers.current.clear();
  }, [persist]);

  useEffect(() => {
    const onHide = () => flush();
    window.addEventListener("beforeunload", onHide);
    return () => {
      window.removeEventListener("beforeunload", onHide);
      flush();
    };
  }, [flush]);

  const update = useCallback<SimulationsState["update"]>(
    (id, updater) => {
      setSimulations((list) =>
        list.map((s) => {
          if (s.id !== id) return s;
          const next = { ...updater(s), updatedAt: nowIso() };
          latest.current.set(id, next);
          return next;
        }),
      );
      setSaveState("saving");
      const existing = timers.current.get(id);
      if (existing) window.clearTimeout(existing);
      timers.current.set(
        id,
        window.setTimeout(() => {
          timers.current.delete(id);
          const sim = latest.current.get(id);
          if (sim) void persist(sim);
        }, SAVE_DEBOUNCE_MS),
      );
    },
    [persist],
  );

  const create = useCallback<SimulationsState["create"]>(
    async (sim) => {
      await repo.save(sim);
      setSimulations((list) => [sim, ...list.filter((s) => s.id !== sim.id)]);
    },
    [repo],
  );

  const duplicate = useCallback<SimulationsState["duplicate"]>(
    async (id) => {
      const src = latest.current.get(id) ?? simulations.find((s) => s.id === id);
      if (!src) return null;
      const copy: Simulation = structuredClone(src);
      copy.id = uid();
      copy.title = `${src.title} (copy)`;
      copy.createdAt = copy.updatedAt = nowIso();
      copy.isSample = false;
      // Scenario ids must be unique per simulation; remap analysis overrides too.
      const idMap = new Map<string, string>();
      copy.scenarios = copy.scenarios.map((s) => {
        const nid = uid();
        idMap.set(s.id, nid);
        return { ...s, id: nid };
      });
      if (copy.analysis) {
        const overrides: typeof copy.analysis.overrides = {};
        for (const [key, value] of Object.entries(copy.analysis.overrides)) {
          let k = key;
          for (const [from, to] of idMap) k = k.replace(from, to);
          overrides[k] = value;
        }
        copy.analysis = {
          ...copy.analysis,
          overrides,
          baselineScenarioId: copy.analysis.baselineScenarioId ? idMap.get(copy.analysis.baselineScenarioId) ?? null : null,
        };
      }
      await repo.save(copy);
      setSimulations((list) => [copy, ...list]);
      return copy;
    },
    [repo, simulations],
  );

  const remove = useCallback<SimulationsState["remove"]>(
    async (id) => {
      const t = timers.current.get(id);
      if (t) window.clearTimeout(t);
      timers.current.delete(id);
      latest.current.delete(id);
      await repo.remove(id);
      setSimulations((list) => list.filter((s) => s.id !== id));
    },
    [repo],
  );

  const restoreSamples = useCallback(async () => {
    const samples = buildSampleSimulations();
    for (const s of samples) await repo.save(s);
    setSimulations((list) => [...samples, ...list]);
  }, [repo]);

  const copyLocalToCloud = useCallback(async () => {
    if (repo.kind !== "supabase") return 0;
    const local = await new LocalSimulationRepository().list();
    const existing = new Set(simulations.map((s) => s.id));
    const toCopy = local.filter((s) => !existing.has(s.id));
    for (const s of toCopy) await repo.save(s);
    await load();
    return toCopy.length;
  }, [repo, simulations, load]);

  const clearLocal = useCallback(async () => {
    const local = new LocalSimulationRepository();
    for (const s of await local.list()) await local.remove(s.id);
    if (repo.kind === "local") setSimulations([]);
  }, [repo]);

  const value = useMemo<SimulationsState>(
    () => ({
      status,
      error,
      simulations,
      storage: repo.kind,
      saveState,
      saveError,
      get: (id) => simulations.find((s) => s.id === id),
      create,
      update,
      duplicate,
      remove,
      reload: load,
      restoreSamples,
      copyLocalToCloud,
      clearLocal,
    }),
    [status, error, simulations, repo.kind, saveState, saveError, create, update, duplicate, remove, load, restoreSamples, copyLocalToCloud, clearLocal],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSimulations(): SimulationsState {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useSimulations must be used inside SimulationsProvider");
  return ctx;
}
