import { Component, type ErrorInfo, type ReactNode } from "react";

interface State {
  error: Error | null;
}

/** Last-resort boundary so a rendering bug never leaves a blank screen. */
export class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("Unhandled UI error", error, info.componentStack);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="flex min-h-screen items-center justify-center bg-bg p-6 text-fg">
        <div className="max-w-md rounded-lg border border-line-strong bg-surface p-6">
          <p className="eyebrow">Unexpected error</p>
          <h1 className="mt-2 text-lg font-semibold">Something went wrong while rendering this page.</h1>
          <p className="mt-2 text-[13px] text-muted">Your saved simulations are not affected. Reload to continue.</p>
          <pre className="mt-4 max-h-32 overflow-auto rounded-md bg-surface-2 p-3 text-xs text-subtle">{this.state.error.message}</pre>
          <div className="mt-5 flex gap-2">
            <button type="button" onClick={() => window.location.reload()} className="h-8 rounded-md bg-accent px-3 text-[13px] font-semibold text-accent-fg">
              Reload
            </button>
            <a href="/app" className="inline-flex h-8 items-center rounded-md border border-line-strong px-3 text-[13px]">
              Back to dashboard
            </a>
          </div>
        </div>
      </div>
    );
  }
}
