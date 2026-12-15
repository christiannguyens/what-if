/** Typed access to build-time configuration. All values are optional. */
const raw = import.meta.env;

export const env = {
  supabaseUrl: (raw.VITE_SUPABASE_URL as string | undefined)?.trim() || null,
  supabaseAnonKey: (raw.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim() || null,
  aiEndpoint: (raw.VITE_AI_ENDPOINT as string | undefined)?.trim() || null,
  aiDisabled: raw.VITE_AI_DISABLED === "true",
  isDev: raw.DEV,
};

export const supabaseConfigured = Boolean(env.supabaseUrl && env.supabaseAnonKey);
