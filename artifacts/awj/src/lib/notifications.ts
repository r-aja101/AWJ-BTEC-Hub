import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';

export type NotificationKind = 'reminder' | 'question' | 'extension' | 'feedback' | 'activity_comment' | 'announcement';

export interface AppNotification {
  id: string;
  kind: NotificationKind;
  assignment_id: string | null;
  body: string | null;
  due_at: string | null;
  created_at: string;
  read_at: string | null;
  assignments: { title: string } | null;
}

export const NOTIFICATIONS_SELECT = 'id,kind,assignment_id,body,due_at,created_at,read_at,assignments(title)';

/** Latest notifications of the signed-in user (RLS: own only). */
export async function fetchMyNotifications(userId: string, assignmentId?: string): Promise<AppNotification[]> {
  let q = supabase!.from('notifications').select(NOTIFICATIONS_SELECT).eq('recipient_id', userId).order('created_at', { ascending: false }).limit(30);
  if (assignmentId) q = q.eq('assignment_id', assignmentId);
  const { data, error } = await q;
  if (error) throw error;
  return (data ?? []) as unknown as AppNotification[];
}

/**
 * Realtime: refetch the given queries whenever a row is inserted into `table`.
 * No filter on the channel — RLS decides which rows this user receives.
 */
export function useRealtimeInserts(table: 'notifications' | 'submissions', queryKeys: unknown[][], enabled = true) {
  const queryClient = useQueryClient();
  const keyStr = JSON.stringify(queryKeys);
  useEffect(() => {
    if (!enabled || !supabase) return;
    const keys = JSON.parse(keyStr) as unknown[][];
    const channel = supabase
      .channel(`${table}-${Math.random().toString(36).slice(2)}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table }, () => {
        for (const k of keys) void queryClient.invalidateQueries({ queryKey: k });
      })
      .subscribe();
    return () => {
      void supabase!.removeChannel(channel);
    };
  }, [table, keyStr, enabled, queryClient]);
}
