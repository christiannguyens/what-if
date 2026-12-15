import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { Session, SupabaseClient, User } from "@supabase/supabase-js";
import { loadSupabase } from "../services/supabase";
import { supabaseConfigured } from "../lib/env";

interface AuthState {
  configured: boolean;
  ready: boolean;
  /** Loaded on demand; null in local-only mode or until it has loaded. */
  client: SupabaseClient | null;
  user: User | null;
  session: Session | null;
  signInWithEmail: (email: string) => Promise<{ error: string | null }>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [client, setClient] = useState<SupabaseClient | null>(null);
  const [ready, setReady] = useState(!supabaseConfigured);

  useEffect(() => {
    if (!supabaseConfigured) return;
    let cancelled = false;
    let unsubscribe = () => {};
    loadSupabase()
      .then(async (c) => {
        if (cancelled || !c) return;
        setClient(c);
        const { data: sub } = c.auth.onAuthStateChange((_event, next) => setSession(next));
        unsubscribe = () => sub.subscription.unsubscribe();
        const { data } = await c.auth.getSession();
        if (!cancelled) setSession(data.session);
      })
      .catch(() => {
        /* the SDK failed to load: stay signed out, local storage keeps working */
      })
      .finally(() => {
        if (!cancelled) setReady(true);
      });
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, []);

  const value = useMemo<AuthState>(
    () => ({
      configured: supabaseConfigured,
      ready,
      client,
      session,
      user: session?.user ?? null,
      async signInWithEmail(email) {
        const c = await loadSupabase();
        if (!c) return { error: "Supabase is not configured." };
        const { error } = await c.auth.signInWithOtp({
          email,
          options: { emailRedirectTo: `${window.location.origin}/app` },
        });
        return { error: error?.message ?? null };
      },
      async signOut() {
        await (await loadSupabase())?.auth.signOut();
      },
    }),
    [ready, session, client],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}
