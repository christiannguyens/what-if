import { useCallback, useEffect, useState } from "react";
import { aiProviderLabel, checkAiAvailability, type AiAvailability } from "../services/ai/scenarioService";
import { useAuth } from "./AuthProvider";

export type AiStatus = { state: "checking" } | ({ state: "ready" } & AiAvailability);

/** "Gemini", "Claude", or "AI" when the provider is unknown or unavailable. */
export function aiLabelOf(status: AiStatus): string {
  return status.state === "ready" && status.available ? aiProviderLabel(status.provider) : "AI";
}

export function useAiStatus(): { status: AiStatus; refresh: () => void } {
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

  return { status, refresh: () => run(true) };
}
