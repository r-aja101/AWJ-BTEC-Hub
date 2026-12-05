import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string;
const url = supabaseUrl;
export const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string;
const anonKey = supabaseAnonKey;

/** True when both public Supabase values were provided at build/dev time. */
export const isSupabaseConfigured = Boolean(url && anonKey);

/**
 * The single Supabase client for the whole app. Uses only the public anon key;
 * all access control is enforced by RLS in the database.
 */
export const supabase: SupabaseClient | null = isSupabaseConfigured
  ? createClient(url, anonKey, {
      auth: { persistSession: true, autoRefreshToken: true },
    })
  : null;

export type ConnectionStatus =
  | { state: 'ok'; latencyMs: number }
  | { state: 'not_configured' }
  | { state: 'error'; message: string };

/**
 * Verifies the app can reach Supabase by calling the public `awj_ping` RPC
 * (created in migration 001). Returns a typed status instead of throwing.
 */
export async function checkSupabaseConnection(): Promise<ConnectionStatus> {
  if (!supabase) return { state: 'not_configured' };
  const started = performance.now();
  const { data, error } = await supabase.rpc('awj_ping');
  if (error) return { state: 'error', message: error.message };
  if (data !== 'pong') return { state: 'error', message: 'رد غير متوقع من الخادم' };
  return { state: 'ok', latencyMs: Math.round(performance.now() - started) };
}
