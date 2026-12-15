import type { ReactNode } from "react";
import { GLOSSARY, type GlossaryKey } from "../../lib/glossary";
import { cn } from "../../lib/cn";

/** Inline technical term with its definition on hover or keyboard focus. */
export function Term({ id, children, className }: { id: GlossaryKey; children?: ReactNode; className?: string }) {
  const entry = GLOSSARY[id];
  return (
    <span className={cn("group/term relative inline", className)}>
      <span tabIndex={0} className="cursor-help underline decoration-dotted decoration-subtle underline-offset-2 focus:outline-none focus-visible:rounded-sm focus-visible:ring-2 focus-visible:ring-accent">
        {children ?? entry.term}
      </span>
      <span
        role="tooltip"
        className="pointer-events-none absolute bottom-full left-1/2 z-30 mb-2 hidden w-64 -translate-x-1/2 rounded-md border border-line-strong bg-elevated px-2.5 py-2 text-left text-xs font-normal normal-case leading-relaxed tracking-normal text-fg shadow-xl group-hover/term:block group-focus-within/term:block"
      >
        <span className="block font-medium">{entry.term}</span>
        <span className="mt-0.5 block text-muted">{entry.short}</span>
      </span>
    </span>
  );
}
