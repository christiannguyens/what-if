import { useCallback, useEffect, useState } from "react";
import { aiProviderLabel, checkAiAvailability, type AiAvailability } from "../services/ai/scenarioService";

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

  useEffect(() => {
    let cancelled = false;
    checkAiAvailability().then((a) => {
      if (!cancelled) setStatus({ state: "ready", ...a });
    });
    return () => {
      cancelled = true;
    };
  }, []);

  return { status, refresh: () => run(true) };
}
