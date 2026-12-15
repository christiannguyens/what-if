import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from "react";
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from "lucide-react";
import { cn } from "../../lib/cn";

type Tone = "info" | "success" | "warn" | "error";
interface Toast {
  id: number;
  title: string;
  description?: string;
  tone: Tone;
}

interface ToastApi {
  push: (t: { title: string; description?: string; tone?: Tone; durationMs?: number }) => void;
}

const ToastContext = createContext<ToastApi | null>(null);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const nextId = useRef(1);

  const dismiss = useCallback((id: number) => setToasts((ts) => ts.filter((t) => t.id !== id)), []);
  const push = useCallback<ToastApi["push"]>(
    ({ title, description, tone = "info", durationMs }) => {
      const id = nextId.current++;
      setToasts((ts) => [...ts.slice(-3), { id, title, description, tone }]);
      window.setTimeout(() => dismiss(id), durationMs ?? (tone === "error" || tone === "warn" ? 8000 : 4000));
    },
    [dismiss],
  );
  const api = useMemo(() => ({ push }), [push]);

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div aria-live="polite" className="pointer-events-none fixed bottom-4 right-4 z-[60] flex w-[min(380px,calc(100vw-2rem))] flex-col gap-2">
        {toasts.map((t) => {
          const Icon = { info: Info, success: CheckCircle2, warn: AlertTriangle, error: XCircle }[t.tone];
          const color = { info: "text-muted", success: "text-good", warn: "text-warn", error: "text-bad" }[t.tone];
          return (
            <div key={t.id} role={t.tone === "error" ? "alert" : "status"} className="pointer-events-auto flex animate-rise gap-3 rounded-lg border border-line-strong bg-elevated px-3.5 py-3 shadow-2xl">
              <Icon className={cn("mt-0.5 size-4 shrink-0", color)} aria-hidden />
              <div className="min-w-0 flex-1">
                <p className="text-[13px] font-medium">{t.title}</p>
                {t.description && <p className="mt-0.5 text-xs leading-relaxed text-muted">{t.description}</p>}
              </div>
              <button type="button" onClick={() => dismiss(t.id)} aria-label="Dismiss notification" className="self-start text-subtle hover:text-fg">
                <X className="size-3.5" />
              </button>
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastApi {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error("useToast must be used inside ToastProvider");
  return ctx;
}
