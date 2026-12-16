import { useState } from "react";
import { Cloud, Database, Download, HardDrive, LogOut, RefreshCw, Sparkles, Trash2 } from "lucide-react";
import { downloadText, exportJson } from "../../services/exportImport";
import { ImportButton } from "../../components/ImportButton";
import { useAuth } from "../../state/AuthProvider";
import { useSimulations } from "../../state/SimulationsProvider";
import { useAiStatus } from "../../state/useAiStatus";
import { useToast } from "../../components/ui/Toast";
import { Button } from "../../components/ui/Button";
import { Badge, Callout, InlineCode, Panel } from "../../components/ui/Display";
import { Field, Input } from "../../components/ui/Form";
import { ConfirmDialog } from "../../components/ui/Overlay";
import { resolveEndpoint } from "../../services/ai/scenarioService";
import { analyticsBaseUrl } from "../../services/analytics/analyticsClient";
import { discardQuarantine, quarantinedEntries } from "../../services/storage/localRepository";

export default function SettingsPage() {
  const auth = useAuth();
  const sims = useSimulations();
  const { status: ai, refresh } = useAiStatus();
  const toast = useToast();
  const [email, setEmail] = useState("");
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [copying, setCopying] = useState(false);

  const sendLink = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!/^\S+@\S+\.\S+$/.test(email)) {
      toast.push({ title: "Enter a valid email address", tone: "warn" });
      return;
    }
    setSending(true);
    const { error } = await auth.signInWithEmail(email);
    setSending(false);
    if (error) toast.push({ title: "Could not send the sign-in link", description: error, tone: "error" });
    else setSent(true);
  };

  return (
    <div className="mx-auto max-w-3xl animate-fade-in">
      <h1 className="text-xl font-semibold">Settings</h1>
      <p className="mt-1 text-[13px] text-muted">Storage, account and integrations.</p>

      <div className="mt-6 grid gap-6">
        <Panel title="Storage" description="Where your simulations are saved." actions={sims.storage === "supabase" ? <Badge tone="good"><Cloud className="size-3" />Cloud</Badge> : <Badge><HardDrive className="size-3" />This browser</Badge>}>
          {sims.storage === "local" ? (
            <p className="text-[13px] text-muted">
              Simulations are stored in this browser's local storage ({sims.simulations.length} saved). They stay on this device and are lost if you clear site data.
              {auth.configured ? " Sign in below to sync them to your account." : ""}
            </p>
          ) : (
            <div className="grid grid-cols-1 gap-3">
              <p className="text-[13px] text-muted">Synced to your account in Supabase ({sims.simulations.length} saved). Row-level security restricts access to you.</p>
              <div>
                <Button
                  size="sm"
                  icon={<Database className="size-3.5" />}
                  loading={copying}
                  onClick={async () => {
                    setCopying(true);
                    try {
                      const n = await sims.copyLocalToCloud();
                      toast.push({ title: n ? `Copied ${n} simulation${n === 1 ? "" : "s"} to your account` : "Nothing new to copy", tone: "success" });
                    } catch (e) {
                      toast.push({ title: "Copy failed", description: e instanceof Error ? e.message : undefined, tone: "error" });
                    } finally {
                      setCopying(false);
                    }
                  }}
                >
                  Copy simulations from this browser
                </Button>
              </div>
            </div>
          )}
          <StorageIssuesNote />
        </Panel>

        <Panel title="Account">
          {!auth.configured ? (
            <Callout tone="info" title="Cloud sync is not configured">
              Set <code className="text-fg">VITE_SUPABASE_URL</code> and <code className="text-fg">VITE_SUPABASE_ANON_KEY</code> and run the SQL migrations in <code className="text-fg">supabase/migrations</code> to enable magic-link sign-in. See the README.
            </Callout>
          ) : auth.user ? (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-[13px] text-muted">Signed in as <span className="text-fg">{auth.user.email}</span></p>
              <Button size="sm" icon={<LogOut className="size-3.5" />} onClick={() => void auth.signOut()}>Sign out</Button>
            </div>
          ) : sent ? (
            <Callout tone="good" title="Check your inbox">We sent a sign-in link to {email}. Open it on this device.</Callout>
          ) : (
            <form onSubmit={sendLink} className="flex flex-wrap items-end gap-2">
              <Field label="Email" className="min-w-64 flex-1">
                {(p) => <Input {...p} type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" />}
              </Field>
              <Button type="submit" variant="primary" loading={sending}>Send magic link</Button>
            </form>
          )}
        </Panel>

        <Panel
          title="AI generation"
          actions={
            <Button size="sm" variant="ghost" icon={<RefreshCw className="size-3.5" />} onClick={refresh}>
              Recheck
            </Button>
          }
        >
          <div className="flex items-start gap-3">
            <Sparkles className="mt-0.5 size-4 text-prov-ai" aria-hidden />
            <div className="text-[13px]">
              {ai.state === "checking" ? (
                <p className="text-muted">Checking…</p>
              ) : ai.available ? (
                <p className="text-muted">Connected. Scenarios are generated by <span className="text-fg">{ai.model}</span> through a server-side proxy. Your API key never reaches the browser.</p>
              ) : (
                <p className="text-muted">Unavailable: <InlineCode text={ai.reason} /> The template generator is used instead.</p>
              )}
              <p className="num mt-1 text-xs text-subtle">Endpoint: {resolveEndpoint() ?? "none"}</p>
            </div>
          </div>
        </Panel>

        <Panel title="Analytics service">
          <p className="text-[13px] text-muted">
            The optional FastAPI service powers dataset import, model training and evaluation in Predictive analytics.
          </p>
          <p className="num mt-1 text-xs text-subtle">Base URL: {analyticsBaseUrl() ?? "not configured (set VITE_ANALYTICS_URL)"}</p>
        </Panel>

        <Panel title="Data" description="Back up or move simulations between browsers and accounts with a JSON file.">
          <div className="mb-3 flex flex-wrap gap-2">
            <Button
              size="sm"
              icon={<Download className="size-3.5" />}
              disabled={sims.simulations.length === 0}
              onClick={() => downloadText(`whatif-backup-${new Date().toISOString().slice(0, 10)}.json`, exportJson(sims.simulations), "application/json")}
            >
              Export all ({sims.simulations.length})
            </Button>
            <ImportButton size="sm" />
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              onClick={() =>
                void sims.restoreSamples().then((n) =>
                  toast.push({ title: n ? `Restored ${n} sample simulation${n === 1 ? "" : "s"}` : "All sample simulations are already here", tone: "success" }),
                )
              }
            >
              Restore sample simulations
            </Button>
            <Button size="sm" variant="danger" icon={<Trash2 className="size-3.5" />} onClick={() => setConfirmClear(true)}>
              Delete all local simulations
            </Button>
          </div>
        </Panel>
      </div>

      <ConfirmDialog
        open={confirmClear}
        onCancel={() => setConfirmClear(false)}
        onConfirm={async () => {
          await sims.clearLocal();
          setConfirmClear(false);
          toast.push({ title: "Local simulations deleted", tone: "success" });
        }}
        title="Delete all simulations stored in this browser?"
        description="This cannot be undone. Simulations synced to a cloud account are not affected."
        confirmLabel="Delete all"
      />
    </div>
  );
}

/** Stored entries the app could not show: invalid ones (set aside, never deleted) and ones from a newer version. */
function StorageIssuesNote() {
  const { storageIssues, storage, reload } = useSimulations();
  const toast = useToast();
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const { invalid, newer } = storageIssues;
  if (!invalid && !newer) return null;

  const download = () => {
    const blob = new Blob([JSON.stringify(quarantinedEntries(), null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "whatif-unreadable-simulations.json";
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="mt-3 grid gap-2">
      {invalid > 0 && (
        <Callout tone="warn" title={`${invalid} saved simulation${invalid === 1 ? "" : "s"} could not be read`}>
          {storage === "local" ? (
            <>
              They were set aside, not deleted, so the rest of your simulations still load. You can download them to inspect or recover by hand.
              <span className="mt-2 flex flex-wrap gap-2">
                <Button size="sm" onClick={download}>Download unreadable data</Button>
                <Button size="sm" variant="ghost" onClick={() => setConfirmDiscard(true)}>Discard it</Button>
              </span>
            </>
          ) : (
            "They are left untouched in your account and hidden here."
          )}
        </Callout>
      )}
      {newer > 0 && (
        <Callout tone="info" title={`${newer} simulation${newer === 1 ? " was" : "s were"} saved by a newer version of WHAT IF?`}>
          {newer === 1 ? "It is" : "They are"} kept as-is and hidden here. Reload the page to get the latest version of the app.
        </Callout>
      )}
      <ConfirmDialog
        open={confirmDiscard}
        onCancel={() => setConfirmDiscard(false)}
        onConfirm={async () => {
          discardQuarantine();
          setConfirmDiscard(false);
          await reload();
          toast.push({ title: "Unreadable data discarded", tone: "success" });
        }}
        title="Discard the unreadable data?"
        description="This permanently deletes the entries that could not be read. Download them first if you might want them."
        confirmLabel="Discard"
        tone="danger"
      />
    </div>
  );
}

