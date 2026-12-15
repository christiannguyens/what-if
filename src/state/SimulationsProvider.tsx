/**
 * Simulation store: in-memory state with debounced persistence through the
 * active repository (local or Supabase). Components read and update through
 * this context only.
 *
 * Data-safety rules:
 *  - saves for one simulation run one at a time, each against the revision
 *    the previous one produced;
 *  - a save is refused if another tab or device changed or deleted the
 *    simulation meanwhile; the user then chooses which version to keep;
 *  - other tabs' saves are picked up live (storage event / BroadcastChannel)
 *    for simulations with no unsaved edits here;
 *  - save problems are kept per simulation until resolved, and closing the
 *    page with unsaved edits asks for confirmation.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Simulation } from "../types/domain";
import {
  ConflictError,
  NO_ISSUES,
  type ConflictReason,
  type SaveMode,
  type SimulationRepository,
  type StorageIssues,
} from "../services/storage/repository";
import {
  clearLocalSimulations,
  hasSeededSamples,
  LOCAL_SIMULATIONS_KEY,
  LocalSimulationRepository,
  markSamplesSeeded,
} from "../services/storage/localRepository";
import { SupabaseSimulationRepository } from "../services/storage/supabaseRepository";
import { supabase } from "../services/supabase";
import { buildSampleSimulations } from "../data/samples";
import { uid, nowIso } from "../lib/id";
import { useAuth } from "./AuthProvider";

export type SaveState = "idle" | "saving" | "saved" | "error" | "conflict";

export interface SaveStatus {
  state: SaveState;
  message?: string;
  conflict?: ConflictReason;
}

export interface SaveProblem {
  id: string;
  title: string;
  state: "error" | "conflict";
  conflict?: ConflictReason;
  message: string;
}

interface SimulationsState {
  status: "loading" | "ready" | "error";
  error: string | null;
  simulations: Simulation[];
  storage: "local" | "supabase";
  /** Save status of one simulation. */
  saveStatusOf: (id: string) => SaveStatus;
  /** Every simulation whose latest edits are not stored. */
  problems: SaveProblem[];
  /** Stored entries that could not be shown (invalid or from a newer app version). */
  storageIssues: StorageIssues;
  get: (id: string) => Simulation | undefined;
  create: (sim: Simulation) => Promise<void>;
  update: (id: string, updater: (s: Simulation) => Simulation) => void;
  duplicate: (id: string) => Promise<Simulation | null>;
  remove: (id: string) => Promise<void>;
  reload: () => Promise<void>;
  retrySave: (id: string) => void;
  /** Conflict resolution: overwrite the stored copy with this tab's version. */
  keepMine: (id: string) => void;
  /** Conflict resolution: discard this tab's edits and show the stored copy (or drop it if deleted). */
  takeStored: (id: string) => Promise<void>;
  restoreSamples: () => Promise<number>;
  copyLocalToCloud: () => Promise<number>;
  clearLocal: () => Promise<void>;
}

const Ctx = createContext<SimulationsState | null>(null);
const SAVE_DEBOUNCE_MS = 500;
const SYNC_CHANNEL = "whatif.sync";
const IDLE: SaveStatus = { state: "idle" };

function messageOf(e: unknown, fallback: string): string {
  return e instanceof Error && e.message ? e.message : fallback;
}

export function SimulationsProvider({ children }: { children: ReactNode }) {
  const { user, ready: authReady } = useAuth();
  const userId = user?.id ?? null;
  // Keyed on the user id, not the user object: token refreshes replace the
  // object hourly and must not reload everything while saves are pending.
  const repo: SimulationRepository = useMemo(
    () => (supabase && userId ? new SupabaseSimulationRepository(supabase, userId) : new LocalSimulationRepository()),
    [userId],
  );

  const [status, setStatus] = useState<SimulationsState["status"]>("loading");
  const [error, setError] = useState<string | null>(null);
  const [simulations, setSimulations] = useState<Simulation[]>([]);
  const [saveStatus, setSaveStatus] = useState<Record<string, SaveStatus>>({});
  const [storageIssues, setStorageIssues] = useState<StorageIssues>(NO_ISSUES);

  /** Latest in-memory version of each edited simulation. */
  const latest = useRef(new Map<string, Simulation>());
  const timers = useRef(new Map<string, number>());
  /** Revision of the stored copy this tab last read or wrote. */
  const revisions = useRef(new Map<string, number>());
  const inflight = useRef(new Map<string, Promise<void>>());
  /** Edits not yet confirmed as stored. */
  const dirty = useRef(new Set<string>());
  /** Simulations in conflict: autosave pauses until the user decides. */
  const blocked = useRef(new Set<string>());
  const statusRef = useRef(new Map<string, SaveStatus>());
  const simsRef = useRef<Simulation[]>([]);
  const channel = useRef<BroadcastChannel | null>(null);
  useEffect(() => {
    simsRef.current = simulations;
  }, [simulations]);

  const setStatusFor = useCallback((id: string, next: SaveStatus | null) => {
    if (next) statusRef.current.set(id, next);
    else statusRef.current.delete(id);
    setSaveStatus((prev) => {
      const copy = { ...prev };
      if (next) copy[id] = next;
      else delete copy[id];
      return copy;
    });
  }, []);

  const resetTracking = useCallback(() => {
    for (const t of timers.current.values()) window.clearTimeout(t);
    timers.current.clear();
    latest.current.clear();
    revisions.current.clear();
    dirty.current.clear();
    blocked.current.clear();
    statusRef.current.clear();
    setSaveStatus({});
  }, []);

  const announce = useCallback(() => {
    try {
      channel.current?.postMessage({ type: "changed", userId });
    } catch {
      /* channel closed */
    }
  }, [userId]);

  const persist = useCallback(
    (id: string, mode: SaveMode = "update") => {
      const run = async () => {
        const sim = latest.current.get(id) ?? simsRef.current.find((s) => s.id === id);
        if (!sim) return;
        if (blocked.current.has(id) && mode !== "force") return;
        setStatusFor(id, { state: "saving" });
        try {
          const revision = await repo.save({ ...sim, revision: revisions.current.get(id) ?? sim.revision ?? 0 }, mode);
          revisions.current.set(id, revision);
          blocked.current.delete(id);
          // Newer edits may have arrived while this save ran; they keep the item dirty.
          const pending = timers.current.has(id) || latest.current.get(id) !== sim;
          if (!pending) {
            dirty.current.delete(id);
            latest.current.delete(id);
          }
          setSimulations((list) => list.map((s) => (s.id === id ? { ...s, revision } : s)));
          setStatusFor(id, { state: pending ? "saving" : "saved" });
          announce();
        } catch (e) {
          if (e instanceof ConflictError) {
            blocked.current.add(id);
            setStatusFor(id, { state: "conflict", conflict: e.reason, message: e.message });
          } else {
            setStatusFor(id, { state: "error", message: messageOf(e, "Save failed.") });
          }
        }
      };
      const prev = inflight.current.get(id);
      const p = prev ? prev.then(run) : run();
      inflight.current.set(id, p);
      void p.finally(() => {
        if (inflight.current.get(id) === p) inflight.current.delete(id);
      });
      return p;
    },
    [repo, setStatusFor, announce],
  );

  const flush = useCallback(() => {
    for (const [id, t] of timers.current) {
      window.clearTimeout(t);
      timers.current.delete(id);
      void persist(id);
    }
  }, [persist]);

  /** Replaces the in-memory list with stored copies, except where this tab holds unsaved edits. */
  const mergeStored = useCallback((stored: Simulation[]) => {
    const byId = new Map(stored.map((s) => [s.id, s]));
    const busy = (id: string) => dirty.current.has(id) || inflight.current.has(id) || blocked.current.has(id);
    for (const s of stored) if (!busy(s.id)) revisions.current.set(s.id, s.revision ?? 0);
    setSimulations((list) => {
      const known = new Set(list.map((s) => s.id));
      const next: Simulation[] = stored.filter((s) => !known.has(s.id));
      for (const s of list) {
        const st = byId.get(s.id);
        if (busy(s.id)) next.push(s);
        else if (st) next.push((st.revision ?? 0) === (s.revision ?? 0) ? s : st);
        // else: deleted elsewhere, and nothing unsaved here: drop it.
      }
      return next;
    });
  }, []);

  const load = useCallback(async () => {
    setStatus("loading");
    setError(null);
    try {
      let list = await repo.list();
      if (repo.kind === "local" && list.length === 0 && !hasSeededSamples()) {
        // Mark before the first await: StrictMode (and fast remounts) can run two
        // loads concurrently, and both would otherwise seed the samples.
        markSamplesSeeded();
        for (const s of buildSampleSimulations()) await repo.save(s, "create");
        list = await repo.list();
      }
      setStorageIssues(repo.issues());
      mergeStored(list);
      setStatus("ready");
    } catch (e) {
      setError(messageOf(e, "Could not load simulations."));
      setStatus("error");
    }
  }, [repo, mergeStored]);

  // A different repository (sign-in or sign-out) starts from a clean slate.
  const loadedRepo = useRef<SimulationRepository | null>(null);
  useEffect(() => {
    if (!authReady) return;
    if (loadedRepo.current !== repo) {
      loadedRepo.current = repo;
      resetTracking();
      setSimulations([]);
    }
    void load();
  }, [authReady, repo, load, resetTracking]);

  /** Picks up changes saved by other tabs. */
  const syncFromStore = useCallback(async () => {
    try {
      const stored = await repo.list();
      setStorageIssues(repo.issues());
      mergeStored(stored);
    } catch {
      /* the next save or reload reports storage problems */
    }
  }, [repo, mergeStored]);

  useEffect(() => {
    let timer = 0;
    const later = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void syncFromStore(), 150);
    };
    const onStorage = (e: StorageEvent) => {
      if (repo.kind === "local" && (e.key === LOCAL_SIMULATIONS_KEY || e.key === null)) later();
    };
    window.addEventListener("storage", onStorage);
    if (typeof BroadcastChannel !== "undefined") {
      channel.current = new BroadcastChannel(SYNC_CHANNEL);
      channel.current.onmessage = (e: MessageEvent<{ type?: string; userId?: string | null }>) => {
        if (repo.kind === "supabase" && e.data?.userId === userId) later();
      };
    }
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("storage", onStorage);
      channel.current?.close();
      channel.current = null;
    };
  }, [repo, userId, syncFromStore]);

  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === "hidden") flush();
    };
    const onPageHide = () => flush();
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (repo instanceof LocalSimulationRepository) {
        // Local saves can complete synchronously, before the page goes away.
        for (const [id, t] of timers.current) {
          window.clearTimeout(t);
          timers.current.delete(id);
          const sim = latest.current.get(id);
          if (!sim || blocked.current.has(id)) continue;
          try {
            const revision = repo.saveNow({ ...sim, revision: revisions.current.get(id) ?? sim.revision ?? 0 }, "update");
            revisions.current.set(id, revision);
            dirty.current.delete(id);
            latest.current.delete(id);
            setStatusFor(id, { state: "saved" });
          } catch (err) {
            if (err instanceof ConflictError) blocked.current.add(id);
            else setStatusFor(id, { state: "error", message: messageOf(err, "Save failed.") });
          }
        }
      } else {
        flush(); // cloud saves may not finish before the page closes
      }
      const unsaved = [...dirty.current].some(
        (id) => repo.kind === "supabase" || blocked.current.has(id) || statusRef.current.get(id)?.state === "error",
      );
      if (unsaved) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("beforeunload", onBeforeUnload);
      flush();
    };
  }, [flush, repo, setStatusFor]);

  const update = useCallback<SimulationsState["update"]>(
    (id, updater) => {
      // Ignore updates for simulations that no longer exist (deleted meanwhile).
      if (!simsRef.current.some((s) => s.id === id)) return;
      setSimulations((list) =>
        list.map((s) => {
          if (s.id !== id) return s;
          const next = { ...updater(s), updatedAt: nowIso() };
          latest.current.set(id, next);
          return next;
        }),
      );
      dirty.current.add(id);
      if (blocked.current.has(id)) return; // keep the conflict visible until resolved
      setStatusFor(id, { state: "saving" });
      const existing = timers.current.get(id);
      if (existing) window.clearTimeout(existing);
      timers.current.set(
        id,
        window.setTimeout(() => {
          timers.current.delete(id);
          void persist(id);
        }, SAVE_DEBOUNCE_MS),
      );
    },
    [persist, setStatusFor],
  );

  const create = useCallback<SimulationsState["create"]>(
    async (sim) => {
      const revision = await repo.save(sim, "create");
      revisions.current.set(sim.id, revision);
      const saved = { ...sim, revision };
      simsRef.current = [saved, ...simsRef.current.filter((s) => s.id !== sim.id)];
      setSimulations((list) => [saved, ...list.filter((s) => s.id !== sim.id)]);
      announce();
    },
    [repo, announce],
  );

  const duplicate = useCallback<SimulationsState["duplicate"]>(
    async (id) => {
      const src = latest.current.get(id) ?? simsRef.current.find((s) => s.id === id);
      if (!src) return null;
      const copy: Simulation = structuredClone(src);
      copy.id = uid();
      copy.title = `${src.title} (copy)`;
      copy.createdAt = copy.updatedAt = nowIso();
      copy.isSample = false;
      delete copy.revision;
      delete copy.history; // snapshots refer to the original's scenario ids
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
      const revision = await repo.save(copy, "create");
      revisions.current.set(copy.id, revision);
      const saved = { ...copy, revision };
      simsRef.current = [saved, ...simsRef.current];
      setSimulations((list) => [saved, ...list]);
      announce();
      return saved;
    },
    [repo, announce],
  );

  const forget = useCallback(
    (id: string) => {
      const t = timers.current.get(id);
      if (t) window.clearTimeout(t);
      timers.current.delete(id);
      latest.current.delete(id);
      dirty.current.delete(id);
      blocked.current.delete(id);
      revisions.current.delete(id);
      setStatusFor(id, null);
    },
    [setStatusFor],
  );

  const remove = useCallback<SimulationsState["remove"]>(
    async (id) => {
      forget(id);
      await inflight.current.get(id); // let a running save finish first so it cannot re-create the entry
      await repo.remove(id);
      simsRef.current = simsRef.current.filter((s) => s.id !== id);
      setSimulations((list) => list.filter((s) => s.id !== id));
      announce();
    },
    [repo, forget, announce],
  );

  const retrySave = useCallback((id: string) => void persist(id), [persist]);

  const keepMine = useCallback(
    (id: string) => {
      blocked.current.delete(id);
      void persist(id, "force");
    },
    [persist],
  );

  const takeStored = useCallback(
    async (id: string) => {
      forget(id);
      try {
        const stored = (await repo.list()).find((s) => s.id === id);
        if (stored) {
          revisions.current.set(id, stored.revision ?? 0);
          setSimulations((list) => list.map((s) => (s.id === id ? stored : s)));
        } else {
          setSimulations((list) => list.filter((s) => s.id !== id));
        }
      } catch (e) {
        setStatusFor(id, { state: "error", message: messageOf(e, "Could not load the saved copy.") });
      }
    },
    [repo, forget, setStatusFor],
  );

  const reload = useCallback(async () => {
    flush();
    await load();
  }, [flush, load]);

  const restoreSamples = useCallback(async () => {
    // Only add samples that are not already present (by title), so repeated clicks do not duplicate them.
    const present = new Set(simsRef.current.filter((s) => s.isSample).map((s) => s.title));
    const missing = buildSampleSimulations().filter((s) => !present.has(s.title));
    const added: Simulation[] = [];
    for (const s of missing) {
      const revision = await repo.save(s, "create");
      revisions.current.set(s.id, revision);
      added.push({ ...s, revision });
    }
    if (added.length) {
      simsRef.current = [...added, ...simsRef.current];
      setSimulations((list) => [...added, ...list]);
      announce();
    }
    return added.length;
  }, [repo, announce]);

  const copyLocalToCloud = useCallback(async () => {
    if (repo.kind !== "supabase") return 0;
    const local = await new LocalSimulationRepository().list();
    const existing = new Set(simsRef.current.map((s) => s.id));
    let copied = 0;
    for (const s of local) {
      if (existing.has(s.id)) continue;
      const fresh = { ...s, revision: undefined };
      try {
        await repo.save(fresh, "create");
      } catch (e) {
        // The id is taken by a row this account cannot see (e.g. another
        // person signed in on this browser copied it first): copy under a new id.
        if (!(e instanceof ConflictError)) throw e;
        await repo.save({ ...fresh, id: uid() }, "create");
      }
      copied += 1;
    }
    await load();
    announce();
    return copied;
  }, [repo, load, announce]);

  const clearLocal = useCallback(async () => {
    // removeItem works even when the stored data is unreadable.
    clearLocalSimulations();
    if (repo.kind === "local") {
      resetTracking();
      simsRef.current = [];
      setSimulations([]);
      await repo.list();
      setStorageIssues(repo.issues());
    }
  }, [repo, resetTracking]);

  const problems = useMemo<SaveProblem[]>(
    () =>
      Object.entries(saveStatus)
        .filter(([, s]) => s.state === "error" || s.state === "conflict")
        .map(([id, s]) => ({
          id,
          title: simulations.find((x) => x.id === id)?.title || "Untitled decision",
          state: s.state as "error" | "conflict",
          conflict: s.conflict,
          message: s.message ?? "Save failed.",
        })),
    [saveStatus, simulations],
  );

  const value = useMemo<SimulationsState>(
    () => ({
      status,
      error,
      simulations,
      storage: repo.kind,
      saveStatusOf: (id) => saveStatus[id] ?? IDLE,
      problems,
      storageIssues,
      get: (id) => simulations.find((s) => s.id === id),
      create,
      update,
      duplicate,
      remove,
      reload,
      retrySave,
      keepMine,
      takeStored,
      restoreSamples,
      copyLocalToCloud,
      clearLocal,
    }),
    [status, error, simulations, repo.kind, saveStatus, problems, storageIssues, create, update, duplicate, remove, reload, retrySave, keepMine, takeStored, restoreSamples, copyLocalToCloud, clearLocal],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSimulations(): SimulationsState {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useSimulations must be used inside SimulationsProvider");
  return ctx;
}
