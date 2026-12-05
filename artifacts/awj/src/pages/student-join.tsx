import { useEffect } from 'react';
import { Redirect } from 'wouter';
import { KeyRound } from 'lucide-react';
import { AppHeader, PageShell } from '@/components/shared';
import { useAuth } from '@/contexts/auth';
import { homePathFor, isActive } from '@/lib/auth';

/** Approved student lands here. Joining a class by its code is built in milestone 2. */
export default function StudentJoin() {
  const { profile, refreshProfile } = useAuth();

  // Keep following coordinator changes (role switch / disable) without re-login.
  useEffect(() => {
    const id = window.setInterval(() => void refreshProfile(), 30_000);
    return () => window.clearInterval(id);
  }, [refreshProfile]);

  if (profile && !(isActive(profile) && profile.role === 'student')) return <Redirect to={homePathFor(profile)} replace />;

  return (
    <PageShell width="narrow">
      <AppHeader />
      <section className="mt-14 animate-rise">
        <h1 data-testid="text-welcome" className="font-display text-3xl font-bold">
          أهلاً، {profile?.full_name.split(' ')[0]}
        </h1>
      </section>
      <section className="mt-10 flex flex-col items-center rounded-2xl border border-dashed border-border px-6 py-14 text-center animate-rise" style={{ animationDelay: '80ms' }}>
        <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-accent text-accent-foreground">
          <KeyRound className="h-6 w-6" />
        </span>
        <h2 data-testid="text-join-title" className="mt-5 font-display text-xl font-semibold">انضم لصفك</h2>
        <p data-testid="text-join-soon" className="mt-2 text-sm text-muted-foreground">الانضمام بكود الصف يُفتح قريباً</p>
      </section>
    </PageShell>
  );
}
