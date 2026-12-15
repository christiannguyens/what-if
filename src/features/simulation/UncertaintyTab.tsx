import type { WorkspaceProps } from "./types";
import { Segmented } from "../../components/ui/Form";
import { MonteCarloTab } from "./MonteCarloTab";
import { SensitivityTab } from "./SensitivityTab";

/**
 * Monte Carlo and sensitivity in one place: "Simulation" shows the range of
 * outcomes, "What drives it" shows which inputs move them.
 */
export function UncertaintyTab(props: WorkspaceProps) {
  const view = props.view === "drivers" ? "drivers" : "simulation";
  return (
    <div className="grid grid-cols-1 gap-5">
      <Segmented<"simulation" | "drivers">
        label="Uncertainty view"
        value={view}
        onChange={(v) => props.setView(v === "simulation" ? null : v)}
        options={[
          { value: "simulation", label: "Range of outcomes" },
          { value: "drivers", label: "What drives it" },
        ]}
      />
      {view === "simulation" ? <MonteCarloTab {...props} /> : <SensitivityTab {...props} />}
    </div>
  );
}
