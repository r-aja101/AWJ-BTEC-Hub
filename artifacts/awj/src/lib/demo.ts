import { supabase } from '@/lib/supabase';
import { usernameToEmail } from '@/lib/auth';
import type { Radar, RecentSubmission } from '@/lib/radar';

/** Public demo accounts (shown to every visitor). Must match scripts/src/reset-demo.ts.
 *  The database blocks password / email / name changes for them (migration 010). */
export const DEMO_PASSWORD = 'awj-demo-2026';
export const DEMO_USERS = { teacher: 'rana.demo', student: 'yazan.demo' } as const;

/** Signs in as a demo account; the auth listener + GuestOnly then redirect to its home. */
export async function signInDemo(role: keyof typeof DEMO_USERS) {
  const { error } = await supabase!.auth.signInWithPassword({ email: usernameToEmail(DEMO_USERS[role]), password: DEMO_PASSWORD });
  if (error) throw error;
}

export interface DemoShowcase {
  class_name: string;
  radar: Radar;
  recent: RecentSubmission[];
  taken_at: string;
}

/** Snapshot of the demo class radar taken at the last daily reset (public, read-only). */
export async function fetchDemoShowcase(): Promise<DemoShowcase | null> {
  const { data, error } = await supabase!.rpc('demo_showcase');
  if (error) throw error;
  return (data as DemoShowcase | null) ?? null;
}
