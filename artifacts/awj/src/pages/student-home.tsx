import { ClipboardList } from 'lucide-react';
import { AppHeader, PageShell } from '@/components/shared';
import { useAuth } from '@/contexts/auth';

/** Student home. Assignments ("واجباتي") replace this in later milestones. */
export default function StudentHome() {
  const { profile } = useAuth();
  return (
    <PageShell>
      <AppHeader />
      <section className="mt-12 animate-rise">
        <h1 data-testid="text-welcome" className="font-display text-3xl font-bold">
          أهلاً، {profile?.full_name.split(' ')[0]}
        </h1>
        <p dir="ltr" data-testid="text-username" className="mt-2 text-start text-sm text-muted-foreground">
          @{profile?.username}
        </p>
      </section>
      <section className="mt-10 flex flex-col items-center rounded-2xl border border-dashed border-border px-6 py-16 text-center animate-rise" style={{ animationDelay: '80ms' }}>
        <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-accent text-accent-foreground">
          <ClipboardList className="h-6 w-6" />
        </span>
        <p data-testid="text-empty-assignments" className="mt-5 font-medium">واجباتك ستظهر هنا</p>
      </section>
    </PageShell>
  );
}
