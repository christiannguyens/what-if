import type { SupabaseClient } from "@supabase/supabase-js";
import { env, supabaseConfigured } from "../lib/env";

let pending: Promise<SupabaseClient | null> | null = null;

/**
 * The Supabase client, or null in local-only mode. The SDK is imported on
 * first use, so builds without Supabase never download it.
 */
export function loadSupabase(): Promise<SupabaseClient | null> {
  if (!supabaseConfigured) return Promise.resolve(null);
  pending ??= import("@supabase/supabase-js").then(({ createClient }) =>
    createClient(env.supabaseUrl!, env.supabaseAnonKey!, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
    }),
  );
  return pending;
}

export async function currentAccessToken(): Promise<string | null> {
  const client = await loadSupabase();
  if (!client) return null;
  const { data } = await client.auth.getSession();
  return data.session?.access_token ?? null;
}
