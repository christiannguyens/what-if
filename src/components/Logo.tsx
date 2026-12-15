import { cn } from "../lib/cn";

/** Brand mark: one path branching into three scenarios. */
export function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={cn("size-5", className)} aria-hidden fill="none">
      <path d="M3 12h6" stroke="#e6edf3" strokeWidth="2" strokeLinecap="round" />
      <path d="M9 12c3 0 4-6 8-6h3" stroke="#26ae9e" strokeWidth="2" strokeLinecap="round" />
      <path d="M9 12h11" stroke="#6e8bff" strokeWidth="2" strokeLinecap="round" />
      <path d="M9 12c3 0 4 6 8 6h3" stroke="#d4843f" strokeWidth="2" strokeLinecap="round" />
      <circle cx="9" cy="12" r="2" fill="#0b0f14" stroke="#e6edf3" strokeWidth="1.6" />
    </svg>
  );
}

export function Wordmark({ className }: { className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-2", className)}>
      <LogoMark />
      <span className="text-[14px] font-semibold tracking-[-0.01em]">
        WHAT IF<span className="text-accent">?</span>
      </span>
    </span>
  );
}
