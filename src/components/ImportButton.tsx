import { useRef, useState } from "react";
import { Upload } from "lucide-react";
import { Button } from "./ui/Button";
import { useToast } from "./ui/Toast";
import { useSimulations } from "../state/SimulationsProvider";
import { parseImport } from "../services/exportImport";

/** Imports simulations from a WHAT IF? JSON export. Never overwrites: clashing ids get new ones. */
export function ImportButton({ size, variant }: { size?: "sm" | "md"; variant?: "ghost" | "secondary" }) {
  const { simulations, create } = useSimulations();
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);

  const onFile = async (file: File) => {
    setBusy(true);
    try {
      if (file.size > 5 * 1024 * 1024) throw new Error("The file is larger than 5 MB.");
      const { simulations: incoming, skipped } = parseImport(await file.text(), simulations.map((s) => s.id));
      for (const sim of incoming) await create(sim);
      if (incoming.length) {
        toast.push({
          title: `Imported ${incoming.length} simulation${incoming.length === 1 ? "" : "s"}`,
          description: skipped.length ? `Skipped ${skipped.length}: ${skipped[0]}` : undefined,
          tone: skipped.length ? "warn" : "success",
        });
      } else {
        toast.push({ title: "Nothing imported", description: skipped[0], tone: "error" });
      }
    } catch (e) {
      toast.push({ title: "Import failed", description: e instanceof Error ? e.message : undefined, tone: "error" });
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  };

  return (
    <>
      <input
        ref={input}
        type="file"
        accept="application/json,.json"
        className="hidden"
        aria-label="Import simulations from a JSON file"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void onFile(f);
        }}
      />
      <Button size={size} variant={variant} icon={<Upload className="size-3.5" />} loading={busy} onClick={() => input.current?.click()}>
        Import
      </Button>
    </>
  );
}
