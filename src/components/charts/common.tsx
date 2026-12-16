import { useState, type CSSProperties, type ReactNode } from "react";
import { BarChart3, Table2 } from "lucide-react";
import { Panel } from "../ui/Display";
import { Segmented } from "../ui/Form";
import { cn } from "../../lib/cn";
import { scenarioLetter } from "../../engine/defaults";

/** Scenario identity colors (validated: CVD ΔE ≥ 12.6 all-pairs, contrast ≥ 3:1 on #10161D). */
export const SCENARIO_COLORS = ["#26ae9e", "#6e8bff", "#d4843f"] as const;
export const scenarioColor = (slot: number) => SCENARIO_COLORS[slot % SCENARIO_COLORS.length];

export const AXIS = { stroke: "#2a3846", tick: { fill: "var(--color-muted)", fontSize: 11 } } as const;
export const GRID = "#1e2a36";

export function ScenarioDot({ slot, className }: { slot: number; className?: string }) {
  return <span className={cn("inline-block size-2 shrink-0 rounded-full", className)} style={{ background: scenarioColor(slot) }} aria-hidden />;
}

export function ScenarioChip({ slot, name, className }: { slot: number; name: string; className?: string }) {
  return (
    <span className={cn("inline-flex min-w-0 max-w-full items-center gap-1.5", className)}>
      <span className="num flex size-4 shrink-0 items-center justify-center rounded-[3px] text-[10px] font-semibold text-bg" style={{ background: scenarioColor(slot) }} aria-hidden>
        {scenarioLetter(slot)}
      </span>
      <span className="truncate" title={name}>{name}</span>
    </span>
  );
}

export function Legend({ items }: { items: Array<{ slot: number; name: string }> }) {
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-muted">
      {items.map((i) => (
        <ScenarioChip key={i.slot} slot={i.slot} name={i.name} className="max-w-[16rem]" />
      ))}
    </div>
  );
}

/** Panel with a Chart / Table toggle so every value is reachable without hover. */
export function ChartCard({
  title,
  description,
  chart,
  table,
  actions,
  footer,
  className,
}: {
  title: ReactNode;
  description?: ReactNode;
  chart: ReactNode;
  table?: ReactNode;
  actions?: ReactNode;
  footer?: ReactNode;
  className?: string;
}) {
  const [view, setView] = useState<"chart" | "table">("chart");
  return (
    <Panel
      title={title}
      description={description}
      className={className}
      actions={
        <>
          {actions}
          {table && (
            <Segmented
              className="print:hidden"
              size="sm"
              label="View"
              value={view}
              onChange={setView}
              options={[
                { value: "chart", label: <BarChart3 className="size-3.5" aria-label="Chart view" /> },
                { value: "table", label: <Table2 className="size-3.5" aria-label="Table view" /> },
              ]}
            />
          )}
        </>
      }
    >
      {view === "chart" || !table ? chart : <div className="overflow-x-auto">{table}</div>}
      {footer && <div className="mt-4 border-t border-line pt-3 text-xs leading-relaxed text-subtle">{footer}</div>}
    </Panel>
  );
}

/** Hover/focus tooltip for HTML-rendered charts. */
export function HoverTip({ children, content, className, style, side = "top" }: { children: ReactNode; content: ReactNode; className?: string; style?: CSSProperties; side?: "top" | "bottom" }) {
  return (
    <div className={cn("group/tip relative", className)} style={style} tabIndex={0}>
      {children}
      <div
        role="tooltip"
        className={cn(
          "pointer-events-none absolute left-1/2 z-20 w-max max-w-64 -translate-x-1/2 rounded-md border border-line-strong bg-elevated px-2.5 py-2 text-xs text-fg shadow-xl hidden group-hover/tip:block group-focus/tip:block",
          side === "top" ? "bottom-full mb-2" : "top-full mt-2",
        )}
      >
        {content}
      </div>
    </div>
  );
}

export function DataTable({ head, rows, className }: { head: ReactNode[]; rows: ReactNode[][]; className?: string }) {
  return (
    <table className={cn("w-full text-left text-[13px]", className)}>
      <thead>
        <tr className="border-b border-line text-[11px] uppercase tracking-wider text-subtle">
          {head.map((h, i) => (
            <th key={i} scope="col" className={cn("px-2 py-2 font-medium", i > 0 && "text-right")}>
              {h}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((r, i) => (
          <tr key={i} className="border-b border-line/60 last:border-0">
            {r.map((cell, j) => (
              <td key={j} className={cn("px-2 py-2", j > 0 ? "num text-right text-muted" : "text-fg")}>
                {cell}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Recharts tooltip content in the app's visual language. */
export function ChartTooltip({
  active,
  label,
  rows,
}: {
  active?: boolean;
  label?: ReactNode;
  rows: Array<{ color?: string; name: ReactNode; value: ReactNode }>;
}) {
  if (!active || rows.length === 0) return null;
  return (
    <div className="rounded-md border border-line-strong bg-elevated px-2.5 py-2 text-xs shadow-xl">
      {label != null && <p className="mb-1 font-medium text-fg">{label}</p>}
      <ul className="grid grid-cols-1 gap-0.5">
        {rows.map((r, i) => (
          <li key={i} className="flex items-center gap-2">
            {r.color && <span className="size-2 rounded-full" style={{ background: r.color }} aria-hidden />}
            <span className="text-muted">{r.name}</span>
            <span className="num ml-auto pl-3 text-fg">{r.value}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
