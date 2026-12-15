import { createContext, createElement, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { aiProviderLabel, checkAiAvailability, type AiAvailability } from "../services/ai/scenarioService";
import { useAuth } from "./AuthProvider";

export type AiStatus = { state: "checking" } | ({ state: "ready" } & AiAvailability);

/** "Gemini", "Claude", or "AI" when the provider is unknown or unavailable. */
export function aiLabelOf(status: AiStatus): string {
  return status.state === "ready" && status.available ? aiProviderLabel(status.provider) : "AI";
}

interface AiStatusApi {
  status: AiStatus;
  refresh: () => void;
}

const AiStatusContext = createContext<AiStatusApi | null>(null);

/** One AI status for the whole app, so "Recheck" in Settings also updates the sidebar and the wizard. */
export function AiStatusProvider({ children }: { children: ReactNode }) {
  const api = useAiStatusState();
  return createElement(AiStatusContext.Provider, { value: api }, children);
}

export function useAiStatus(): AiStatusApi {
  const ctx = useContext(AiStatusContext);
  if (!ctx) throw new Error("useAiStatus must be used inside AiStatusProvider");
  return ctx;
}

function useAiStatusState(): AiStatusApi {
  const [status, setStatus] = useState<AiStatus>({ state: "checking" });

  const run = useCallback((force: boolean) => {
    setStatus({ state: "checking" });
    checkAiAvailability(force).then((a) => setStatus({ state: "ready", ...a }));
  }, []);

  // Signing in or out can change availability (the Supabase endpoint needs a session).
  const { user } = useAuth();
  const userId = user?.id ?? null;
  const [seenUser, setSeenUser] = useState(userId);

  useEffect(() => {
    let cancelled = false;
    const force = userId !== seenUser;
    if (force) setSeenUser(userId);
    checkAiAvailability(force).then((a) => {
      if (!cancelled) setStatus({ state: "ready", ...a });
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId]);

  const refresh = useCallback(() => run(true), [run]);
  return useMemo(() => ({ status, refresh }), [status, refresh]);
}
