import { Component, type ErrorInfo, type ReactNode } from "react";

interface Props {
  children: ReactNode;
  /** Changing it (e.g. the path) clears the error, so navigating away recovers. */
  resetKey: string;
}
interface State {
  error: Error | null;
  key: string;
}

/** A failed code chunk, usually because a new version was deployed while this tab was open. */
export function isChunkLoadError(error: Error): boolean {
  return /dynamically imported module|Importing a module script failed|Loading chunk|ChunkLoadError|error loading dynamically/i.test(
    `${error.name} ${error.message}`,
  );
}

/**
 * Per-page boundary: a crash in one page keeps the sidebar and the rest of
 * the app usable. The root ErrorBoundary remains the last resort.
 */
export class RouteErrorBoundary extends Component<Props, State> {
  state: State = { error: null, key: this.props.resetKey };

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error };
  }

  static getDerivedStateFromProps(props: Props, state: State): Partial<State> | null {
    return props.resetKey !== state.key ? { error: null, key: props.resetKey } : null;
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("Page error", error, info.componentStack);
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    const chunk = isChunkLoadError(error);
    return (
      <div role="alert" className="mx-auto mt-10 max-w-md rounded-lg border border-line-strong bg-surface p-6">
        <p className="eyebrow">{chunk ? "Update available" : "This page hit an error"}</p>
        <h1 className="mt-2 text-lg font-semibold">
          {chunk ? "A newer version of WHAT IF? was released." : "Something went wrong while showing this page."}
        </h1>
        <p className="mt-2 text-[13px] text-muted">
          {chunk
            ? "Part of the app could not be loaded because it changed since this tab was opened. Reload to get the new version."
            : "Your saved simulations are not affected. Other pages still work."}
        </p>
        {!chunk && <pre className="mt-4 max-h-32 overflow-auto rounded-md bg-surface-2 p-3 text-xs text-subtle">{error.message}</pre>}
        <div className="mt-5 flex gap-2">
          <button type="button" onClick={() => window.location.reload()} className="h-8 rounded-md bg-accent px-3 text-[13px] font-semibold text-accent-fg">
            Reload
          </button>
          <a href="/app" className="inline-flex h-8 items-center rounded-md border border-line-strong px-3 text-[13px]">
            Back to dashboard
          </a>
        </div>
      </div>
    );
  }
}
