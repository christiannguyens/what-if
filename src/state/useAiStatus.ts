import { useCallback, useEffect, useState } from "react";
import { checkAiAvailability, type AiAvailability } from "../services/ai/scenarioService";

export type AiStatus = { state: "checking" } | ({ state: "ready" } & AiAvailability);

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
