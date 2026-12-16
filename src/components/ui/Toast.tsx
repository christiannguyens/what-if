import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from "react";
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from "lucide-react";
import { cn } from "../../lib/cn";
import { InlineCode } from "./Display";

type Tone = "info" | "success" | "warn" | "error";
interface ToastAction {
  label: string;
  onClick: () => void;
}

interface Toast {
  id: number;
  title: string;
  description?: string;
  tone: Tone;
  action?: ToastAction;
}

interface ToastApi {
  push: (t: { title: string; description?: string; tone?: Tone; durationMs?: number; action?: ToastAction }) => void;
}

const ToastContext = createContext<ToastApi | null>(null);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const nextId = useRef(1);

  const dismiss = useCallback((id: number) => setToasts((ts) => ts.filter((t) => t.id !== id)), []);
  const push = useCallback<ToastApi["push"]>(
    ({ title, description, tone = "info", durationMs, action }) => {
      const id = nextId.current++;
      setToasts((ts) => [...ts.slice(-3), { id, title, description, tone, action }]);
      // Toasts with an action stay longer so there is time to use it.
      window.setTimeout(() => dismiss(id), durationMs ?? (action ? 12000 : tone === "error" || tone === "warn" ? 8000 : 4000));
    },
    [dismiss],
  );
  const api = useMemo(() => ({ push }), [push]);

  return (
    <ToastContext.Provider value={api}>
      {children}
      {/* Primary actions sit on the right (header buttons) and at the bottom right (form submit buttons), so toasts
          stay clear of both: bottom-left beside the sidebar on desktop, top of the screen below the header on mobile. */}
      <div
        aria-live="polite"
        className="pointer-events-none fixed left-1/2 top-14 z-[60] flex w-[min(380px,calc(100vw-2rem))] -translate-x-1/2 flex-col gap-2 lg:bottom-4 lg:left-[calc(15rem+1rem)] lg:top-auto lg:translate-x-0"
      >
        {toasts.map((t) => {
          const Icon = { info: Info, success: CheckCircle2, warn: AlertTriangle, error: XCircle }[t.tone];
          const color = { info: "text-muted", success: "text-good", warn: "text-warn", error: "text-bad" }[t.tone];
          return (
            <div key={t.id} role={t.tone === "error" ? "alert" : "status"} className="pointer-events-auto flex animate-rise gap-3 rounded-lg border border-line-strong bg-elevated px-3.5 py-3 shadow-2xl">
              <Icon className={cn("mt-0.5 size-4 shrink-0", color)} aria-hidden />
              <div className="min-w-0 flex-1">
                <p className="text-[13px] font-medium">{t.title}</p>
                {t.description && <p className="mt-0.5 text-xs leading-relaxed text-muted"><InlineCode text={t.description} /></p>}
                {t.action && (
                  <button
                    type="button"
                    onClick={() => {
                      t.action!.onClick();
                      dismiss(t.id);
                    }}
                    className="mt-2 h-7 rounded-md border border-line-strong px-2.5 text-xs font-medium text-fg hover:bg-surface-2"
                  >
                    {t.action.label}
                  </button>
                )}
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
