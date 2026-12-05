import { useQuery } from '@tanstack/react-query';
import { checkSupabaseConnection, type ConnectionStatus } from '@/lib/supabase';

/** Live Supabase connection status (re-checked every 30s). */
export function useSupabaseStatus() {
  return useQuery<ConnectionStatus>({
    queryKey: ['supabase-status'],
    queryFn: checkSupabaseConnection,
    refetchInterval: 30_000,
  });
}
