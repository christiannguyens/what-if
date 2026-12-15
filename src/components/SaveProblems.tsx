import { Link } from "react-router-dom";
import { CloudOff } from "lucide-react";
import { useSimulations, type SaveProblem } from "../state/SimulationsProvider";
import { Button } from "./ui/Button";

function ProblemRow({ problem }: { problem: SaveProblem }) {
  const { retrySave, keepMine, takeStored } = useSimulations();
  const title = (
    <Link to={`/app/sim/${problem.id}`} className="font-medium text-fg underline-offset-2 hover:underline">
      {problem.title}
    </Link>
  );

  if (problem.state === "error") {
    return (
      <li className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <span className="min-w-0 flex-1">
          {title}: your latest edits are only in this tab. {problem.message}
        </span>
        <Button size="sm" onClick={() => retrySave(problem.id)}>Try again</Button>
      </li>
    );
  }

  const deleted = problem.conflict === "deleted";
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-2">
      <span className="min-w-0 flex-1">
        {title}: {deleted ? "it was deleted in another tab or on another device" : "it was changed in another tab or on another device"}, so this tab's edits were not saved.
      </span>
      <span className="flex gap-2">
        <Button size="sm" onClick={() => keepMine(problem.id)}>{deleted ? "Restore with my edits" : "Keep this tab's version"}</Button>
        <Button size="sm" variant="ghost" onClick={() => void takeStored(problem.id)}>
          {deleted ? "Discard" : "Use the other version"}
        </Button>
      </span>
    </li>
  );
}

/** Persistent list of simulations whose latest edits are not stored. Stays until each one is resolved. */
export function SaveProblems() {
  const { problems } = useSimulations();
  if (problems.length === 0) return null;
  return (
    <section role="alert" aria-label="Unsaved changes" className="mb-4 rounded-md border border-bad/30 bg-bad/[0.06] px-3 py-2.5 text-[13px] text-muted">
      <p className="flex items-center gap-2 font-medium text-fg">
        <CloudOff className="size-4 text-bad" aria-hidden />
        {problems.length === 1 ? "1 simulation has unsaved changes" : `${problems.length} simulations have unsaved changes`}
      </p>
      <ul className="mt-2 grid gap-2">
        {problems.map((p) => (
          <ProblemRow key={p.id} problem={p} />
        ))}
      </ul>
    </section>
  );
}
