/**
 * Export and import of simulations as files.
 *
 * JSON exports carry the full simulation (so nothing is lost) in a small
 * envelope; imports go through the same validation and migration as stored
 * data, so a hand-edited or older file cannot crash the app. The CSV export
 * is a flat table of the scoring, for spreadsheets.
 */
import type { Simulation } from "../types/domain";
import type { ScoreReport } from "../engine/scoring";
import { parseStoredSimulation } from "./storage/schema";
import { uid } from "../lib/id";

export const EXPORT_FORMAT = "whatif.simulations";
export const EXPORT_VERSION = 1;

export interface ExportFile {
  format: typeof EXPORT_FORMAT;
  version: number;
  exportedAt: string;
  simulations: Simulation[];
}

/** Storage bookkeeping is not part of an export. */
function portable(sim: Simulation): Simulation {
  const copy = structuredClone(sim);
  delete copy.revision;
  return copy;
}

export function exportJson(sims: Simulation[]): string {
  const file: ExportFile = { format: EXPORT_FORMAT, version: EXPORT_VERSION, exportedAt: new Date().toISOString(), simulations: sims.map(portable) };
  return JSON.stringify(file, null, 2);
}

export interface ImportResult {
  simulations: Simulation[];
  /** One line per entry that could not be imported. */
  skipped: string[];
}

/**
 * Reads an export file (or a bare simulation, or an array of them). Entries
 * whose id already exists get a new id, so an import never overwrites.
 */
export function parseImport(text: string, existingIds: Iterable<string> = []): ImportResult {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { simulations: [], skipped: ["The file is not valid JSON."] };
  }
  let entries: unknown[];
  if (Array.isArray(data)) entries = data;
  else if (data && typeof data === "object" && (data as { format?: unknown }).format === EXPORT_FORMAT) {
    const list = (data as { simulations?: unknown }).simulations;
    entries = Array.isArray(list) ? list : [];
  } else entries = [data];

  const taken = new Set(existingIds);
  const simulations: Simulation[] = [];
  const skipped: string[] = [];
  entries.forEach((raw, i) => {
    const entry = parseStoredSimulation(raw);
    const label = entry.status === "ok" ? entry.simulation.title : `Entry ${i + 1}`;
    if (entry.status === "newer") {
      skipped.push(`${label}: saved by a newer version of WHAT IF? (format ${entry.version}).`);
      return;
    }
    if (entry.status === "invalid") {
      skipped.push(`${label}: not a valid simulation (${entry.reason}).`);
      return;
    }
    const sim = portable(entry.simulation);
    if (taken.has(sim.id)) {
      sim.id = uid();
      sim.title = `${sim.title} (imported)`;
      sim.input = { ...sim.input, title: sim.title };
    }
    taken.add(sim.id);
    simulations.push(sim);
  });
  if (entries.length === 0) skipped.push("The file contains no simulations.");
  return { simulations, skipped };
}

function csvCell(value: unknown): string {
  const s = value == null ? "" : String(value);
  // Quote when needed, and defuse spreadsheet formulas in text cells.
  const safe = /^[=+\-@]/.test(s) && !/^-?\d/.test(s) ? `'${s}` : s;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/** Ratings, shares and weighted scores as CSV. Missing ratings are left blank, not imputed. */
export function scoresCsv(sim: Simulation, report: ScoreReport): string {
  const scores = sim.scenarios.map((s) => report.scores.find((x) => x.scenarioId === s.id));
  const rows: unknown[][] = [
    ["Criterion", "Importance (0-100)", "Share of importance", ...sim.scenarios.map((s) => `${s.name} rating (0-10)`)],
    ...report.shares.map((sh) => [
      sh.name,
      sh.weight,
      (Math.round(sh.share * 1000) / 1000).toString(),
      ...scores.map((sc) => {
        const c = sc?.contributions.find((x) => x.criterionId === sh.criterionId);
        return c?.rawRating ?? "";
      }),
    ]),
    [],
    ["Weighted score (0-100)", "", "", ...scores.map((sc) => (sc ? sc.total.toFixed(1) : ""))],
    ["Likely range P10", "", "", ...scores.map((sc) => (sc ? sc.low.toFixed(1) : ""))],
    ["Likely range P90", "", "", ...scores.map((sc) => (sc ? sc.high.toFixed(1) : ""))],
    ["Rated coverage", "", "", ...scores.map((sc) => (sc ? `${Math.round(sc.coverage * 100)}%` : ""))],
    [],
    ["Note", "Hypothetical model for thinking through tradeoffs. Not a prediction."],
  ];
  return rows.map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
}

export function slugify(title: string): string {
  return (
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 50) || "simulation"
  );
}

/** Starts a browser download of text content. */
export function downloadText(filename: string, text: string, type: string): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
}
