import { twMerge } from "tailwind-merge";

/**
 * Join class names, skipping falsy values. Conflicting Tailwind utilities are
 * resolved so the later one wins (`cn("w-full", "w-28")` → `w-28`); plain
 * concatenation would leave the result to stylesheet order.
 */
export function cn(...parts: unknown[]): string {
  return twMerge(parts.filter((p): p is string => typeof p === "string" && p.length > 0));
}
