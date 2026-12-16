import type { ReactNode } from "react";
import {
  AlertTriangle,
  BadgeCheck,
  Calculator,
  CheckCircle2,
  FlaskConical,
  Info,
  LayoutTemplate,
  LineChart,
  Loader2,
  Sparkles,
  User,
  XCircle,
} from "lucide-react";
import { cn } from "../../lib/cn";
import type { Level, Provenance } from "../../types/domain";

export function Badge({
  children,
  className,
  tone = "neutral",
  title,
}: {
  children: ReactNode;
  className?: string;
  tone?: "neutral" | "accent" | "good" | "warn" | "bad" | "ai" | "model";
  title?: string;
}) {
  const tones = {
    neutral: "border-line-strong text-muted",
    accent: "border-accent/30 text-accent bg-accent-soft",
    good: "border-good/30 text-good bg-good/10",
    warn: "border-warn/30 text-warn bg-warn/10",
    bad: "border-bad/30 text-bad bg-bad/10",
    ai: "border-prov-ai/30 text-prov-ai bg-prov-ai/10",
    model: "border-prov-model/30 text-prov-model bg-prov-model/10",
  } as const;
  return (
    <span
      title={title}
      className={cn("inline-flex h-5 shrink-0 items-center gap-1 rounded-sm border px-1.5 text-[11px] font-medium leading-none", tones[tone], className)}
    >
      {children}
    </span>
  );
}

const PROVENANCE: Record<Provenance, { label: string; icon: typeof User; tone: Parameters<typeof Badge>[0]["tone"]; help: string }> = {
  user: { label: "You", icon: User, tone: "neutral", help: "Entered or edited by you." },
  ai: { label: "AI estimate", icon: Sparkles, tone: "ai", help: "Estimated by an AI model. Hypothetical and unverified." },
  template: { label: "Template", icon: LayoutTemplate, tone: "neutral", help: "Assembled by the built-in template generator from your inputs only." },
  calculated: { label: "Calculated", icon: Calculator, tone: "accent", help: "Derived by the scoring engine from the inputs shown." },
  verified: { label: "Verified", icon: BadgeCheck, tone: "good", help: "Confirmed by you against an external source you cited." },
  sample: { label: "Sample", icon: FlaskConical, tone: "warn", help: "Illustrative sample content for a fictional person." },
  model: { label: "Model", icon: LineChart, tone: "model", help: "Predicted by a trained model in the analytics service." },
};

export function provenanceLabel(p: Provenance): string {
  return PROVENANCE[p].label;
}

export function ProvenanceBadge({ source, compact, className }: { source: Provenance; compact?: boolean; className?: string }) {
  const p = PROVENANCE[source];
  const Icon = p.icon;
  return (
    <Badge tone={p.tone} title={p.help} className={className}>
      <Icon className="size-3" aria-hidden />
      {compact ? <span className="sr-only">{p.label}</span> : p.label}
    </Badge>
  );
}

export function ProvenanceLegend({ sources }: { sources: Provenance[] }) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
      {sources.map((s) => (
        <span key={s} className="inline-flex items-center gap-1.5 text-xs text-subtle">
          <ProvenanceBadge source={s} />
          <span className="hidden lg:inline">{PROVENANCE[s].help}</span>
        </span>
      ))}
    </div>
  );
}

export function LevelBadge({ level, kind }: { level: Level; kind: "confidence" | "likelihood" | "impact" }) {
  const tone = kind === "confidence" ? (level === "high" ? "good" : level === "medium" ? "neutral" : "warn") : level === "high" ? "bad" : level === "medium" ? "warn" : "neutral";
  return (
    <Badge tone={tone} title={`${kind}: ${level}`}>
      <span className="capitalize">{level}</span>
      <span className="text-subtle">{kind === "confidence" ? "conf." : kind}</span>
    </Badge>
  );
}

export function Panel({
  title,
  description,
  actions,
  children,
  className,
  bodyClassName,
  id,
}: {
  title?: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
  id?: string;
}) {
  return (
    <section id={id} className={cn("rounded-lg border border-line bg-surface", className)}>
      {(title || actions) && (
        <header className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-4 py-3">
          <div className="min-w-0 flex-[1_1_16rem]">
            {title && <h3 className="text-[13px] font-semibold text-fg">{title}</h3>}
            {description && <p className="mt-0.5 text-xs text-muted">{description}</p>}
          </div>
          {actions && <div className="ml-auto flex max-w-full flex-wrap items-center justify-end gap-2">{actions}</div>}
        </header>
      )}
      <div className={cn("p-4", bodyClassName)}>{children}</div>
    </section>
  );
}

export function Callout({
  tone = "info",
  title,
  children,
  className,
  action,
}: {
  tone?: "info" | "warn" | "bad" | "good";
  title?: ReactNode;
  children?: ReactNode;
  className?: string;
  action?: ReactNode;
}) {
  const map = {
    info: { icon: Info, cls: "border-line-strong bg-surface-2 text-muted", iconCls: "text-muted" },
    warn: { icon: AlertTriangle, cls: "border-warn/25 bg-warn/[0.06] text-muted", iconCls: "text-warn" },
    bad: { icon: XCircle, cls: "border-bad/30 bg-bad/[0.06] text-muted", iconCls: "text-bad" },
    good: { icon: CheckCircle2, cls: "border-good/25 bg-good/[0.06] text-muted", iconCls: "text-good" },
  }[tone];
  const Icon = map.icon;
  return (
    <div role={tone === "bad" ? "alert" : "status"} className={cn("flex gap-3 rounded-md border px-3 py-2.5 text-[13px]", map.cls, className)}>
      <Icon className={cn("mt-0.5 size-4 shrink-0", map.iconCls)} aria-hidden />
      <div className="min-w-0 flex-1">
        {title && <p className="font-medium text-fg">{title}</p>}
        {children && <div className={cn(title && "mt-0.5", "leading-relaxed")}>{children}</div>}
      </div>
      {action && <div className="shrink-0 self-center">{action}</div>}
    </div>
  );
}

export function EmptyState({
  icon,
  title,
  description,
  action,
  className,
}: {
  icon?: ReactNode;
  title: string;
  description?: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-col items-center justify-center rounded-lg border border-dashed border-line-strong px-6 py-14 text-center", className)}>
      {icon && <div className="mb-3 flex size-10 items-center justify-center rounded-lg border border-line-strong bg-surface-2 text-muted">{icon}</div>}
      <h3 className="text-sm font-semibold">{title}</h3>
      {description && <p className="mt-1 max-w-sm text-[13px] text-muted">{description}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function Spinner({ label, className }: { label?: string; className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-2 text-[13px] text-muted", className)} role="status">
      <Loader2 className="size-4 animate-spin" aria-hidden />
      {label ?? <span className="sr-only">Loading</span>}
    </span>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cn("skeleton rounded-md", className)} aria-hidden />;
}

export function Stat({ label, value, sub, className }: { label: ReactNode; value: ReactNode; sub?: ReactNode; className?: string }) {
  return (
    <div className={cn("min-w-0", className)}>
      <div className="eyebrow">{label}</div>
      <div className="mt-1 text-xl font-semibold tracking-tight text-fg">{value}</div>
      {sub && <div className="mt-0.5 text-xs text-muted">{sub}</div>}
    </div>
  );
}

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="rounded border border-line-strong bg-surface-2 px-1 font-mono text-[10px] text-muted">{children}</kbd>;
}

/** Show `backticked` spans of a server message as code instead of raw backticks. */
export function InlineCode({ text }: { text: string }) {
  return (
    <>
      {text.split(/`([^`]+)`/).map((part, i) =>
        i % 2 ? (
          <code key={i} className="rounded bg-surface-2 px-1 py-px font-mono text-[0.92em] text-fg">
            {part}
          </code>
        ) : (
          part
        ),
      )}
    </>
  );
}
