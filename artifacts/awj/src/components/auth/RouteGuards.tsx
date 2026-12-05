import type { ReactNode } from 'react';
import { Redirect } from 'wouter';
import { useAuth } from '@/contexts/auth';
import { homePathFor, isActive, type UserRole } from '@/lib/auth';
import { FullPageSpinner, ProfileProblem } from './AuthStates';

/**
 * Renders `children` only for a signed-in user. With `roles`, the user must also be
 * active (approved, not disabled) with one of those roles; anyone else is sent to their home.
 * UI guard only — the database (RLS + RPC checks) is the real protection.
 */
export function RequireUser({ roles, children }: { roles?: UserRole[]; children: ReactNode }) {
  const { initializing, session, profile, profileLoading, profileError } = useAuth();

  if (initializing || profileLoading) return <FullPageSpinner />;
  if (!session) return <Redirect to="/login" replace />;
  if (profileError || !profile) return <ProfileProblem />;

  if (roles && !(isActive(profile) && profile.role && roles.includes(profile.role))) {
    return <Redirect to={homePathFor(profile)} replace />;
  }
  return <>{children}</>;
}

/** For landing/login/signup: a signed-in user is sent to their home instead. */
export function GuestOnly({ children }: { children: ReactNode }) {
  const { initializing, session, profile, profileLoading } = useAuth();
  if (initializing || (session && profileLoading)) return <FullPageSpinner />;
  if (session && profile) return <Redirect to={homePathFor(profile)} replace />;
  return <>{children}</>;
}
