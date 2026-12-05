import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import type { Session } from '@supabase/supabase-js';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import type { Profile, School } from '@/lib/auth';

interface AuthState {
  /** True until the stored session has been read. */
  initializing: boolean;
  session: Session | null;
  profile: Profile | null;
  school: School | null;
  profileLoading: boolean;
  profileError: Error | null;
  refreshProfile: () => Promise<void>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthState | null>(null);

async function fetchProfile(userId: string): Promise<{ profile: Profile | null; school: School | null }> {
  if (!supabase) throw new Error('Supabase is not configured');
  const { data: profile, error } = await supabase.from('profiles').select('*').eq('id', userId).maybeSingle<Profile>();
  if (error) throw error;
  if (!profile) return { profile: null, school: null };
  const { data: school, error: schoolError } = await supabase
    .from('schools')
    .select('id,name,code,is_demo')
    .eq('id', profile.school_id)
    .maybeSingle<School>();
  if (schoolError) throw schoolError;
  return { profile, school };
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [session, setSession] = useState<Session | null>(null);
  const [initializing, setInitializing] = useState(true);

  useEffect(() => {
    if (!supabase) {
      setInitializing(false);
      return;
    }
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setInitializing(false);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((_event, next) => {
      setSession(next);
    });
    return () => sub.subscription.unsubscribe();
  }, []);

  const userId = session?.user.id;
  const profileQuery = useQuery({
    queryKey: ['profile', userId],
    queryFn: () => fetchProfile(userId!),
    enabled: !!userId,
    staleTime: 30_000,
  });

  const refreshProfile = useCallback(async () => {
    await queryClient.invalidateQueries({ queryKey: ['profile', userId] });
  }, [queryClient, userId]);

  const value: AuthState = {
    initializing,
    session,
    profile: profileQuery.data?.profile ?? null,
    school: profileQuery.data?.school ?? null,
    profileLoading: !!userId && profileQuery.isLoading,
    profileError: profileQuery.error,
    refreshProfile,
    signOut: async () => {
      await supabase?.auth.signOut();
      queryClient.clear();
    },
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
