const compactCache = new Map<string, Intl.NumberFormat>();

function currencyFormatter(currency: string): Intl.NumberFormat {
  const key = currency.toUpperCase();
  let f = compactCache.get(key);
  if (!f) {
    try {
      f = new Intl.NumberFormat(undefined, { style: "currency", currency: key, notation: "compact", maximumFractionDigits: 1 });
    } catch {
      f = new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 });
    }
    compactCache.set(key, f);
  }
  return f;
}

export function formatMoney(value: number | null, currency: string): string {
  if (value == null || !Number.isFinite(value)) return "—";
  return currencyFormatter(currency).format(value);
}

export function formatMoneyRange(low: number | null, high: number | null, currency: string): string {
  if (low == null && high == null) return "Not estimated";
  if (low != null && high != null && low !== high) return `${formatMoney(low, currency)} – ${formatMoney(high, currency)}`;
  return formatMoney(low ?? high, currency);
}

export function formatMonths(value: number | null): string {
  if (value == null) return "—";
  if (value < 1) return `${Math.round(value * 4)} wk`;
  return `${Number.isInteger(value) ? value : value.toFixed(1)} mo`;
}

export function formatMonthRange(low: number | null, high: number | null): string {
  if (low == null && high == null) return "Not estimated";
  if (low != null && high != null && low !== high) return `${formatMonths(low)} – ${formatMonths(high)}`;
  return formatMonths(low ?? high);
}

export function formatScore(value: number): string {
  return value.toFixed(1);
}

export function formatPercent(value: number): string {
  return `${Math.round(value * 100)}%`;
}

export function relativeTime(iso: string): string {
  const then = new Date(iso).getTime();
  const diff = Date.now() - then;
  const minute = 60_000;
  const hour = 60 * minute;
  const day = 24 * hour;
  if (diff < minute) return "just now";
  if (diff < hour) return `${Math.floor(diff / minute)}m ago`;
  if (diff < day) return `${Math.floor(diff / hour)}h ago`;
  if (diff < 7 * day) return `${Math.floor(diff / day)}d ago`;
  return new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
