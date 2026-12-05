import type { ReactNode } from 'react';
import { Redirect } from 'wouter';
import { useAuth } from '@/contexts/auth';
import { homePathFor, type UserRole } from '@/lib/auth';
import { FullPageSpinner, ProfileProblem } from './AuthStates';

/**
 * Only renders `children` for a signed-in user whose role is allowed.
 * `requireApproved` additionally sends pending/rejected teachers to /pending.
 * UI guard only — the database (RLS) is the real protection.
 */
export function RequireRole({
  roles,
  requireApproved = true,
  children,
}: {
  roles: UserRole[];
  requireApproved?: boolean;
  children: ReactNode;
}) {
  const { initializing, session, profile, profileLoading, profileError } = useAuth();

  if (initializing || profileLoading) return <FullPageSpinner />;
  if (!session) return <Redirect to="/login" replace />;
  if (profileError || !profile) return <ProfileProblem />;

  const home = homePathFor(profile);
  if (!roles.includes(profile.role)) return <Redirect to={home} replace />;
  if (requireApproved && profile.approval !== 'approved') return <Redirect to={home} replace />;
  return <>{children}</>;
}

/** For login/signup/landing: a signed-in user is sent to their home instead. */
export function GuestOnly({ children }: { children: ReactNode }) {
  const { initializing, session, profile, profileLoading } = useAuth();
  if (initializing || (session && profileLoading)) return <FullPageSpinner />;
  if (session && profile) return <Redirect to={homePathFor(profile)} replace />;
  return <>{children}</>;
}
