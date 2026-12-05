import { useEffect } from 'react';
import { Redirect } from 'wouter';
import { RefreshCw } from 'lucide-react';
import { AppHeader, PageShell, StatusBadge } from '@/components/shared';
import { useAuth } from '@/contexts/auth';

/** Teacher waiting for (or rejected by) the coordinator. Re-checks every 15 seconds. */
export default function Pending() {
  const { profile, school, refreshProfile } = useAuth();

  useEffect(() => {
    const id = window.setInterval(() => void refreshProfile(), 15_000);
    return () => window.clearInterval(id);
  }, [refreshProfile]);

  if (profile?.approval === 'approved') return <Redirect to="/teacher" replace />;
  const rejected = profile?.approval === 'rejected';

  return (
    <PageShell width="narrow">
      <AppHeader />
      <section className="mt-20 animate-rise">
        <StatusBadge
          tone={rejected ? 'red' : 'yellow'}
          label={rejected ? 'تم رفض الطلب' : 'بانتظار الموافقة'}
          pulse={!rejected}
          data-testid="badge-approval"
        />
        <h1 className="mt-6 font-display text-3xl font-bold leading-snug">
          {rejected ? 'لم يوافق المنسّق على حسابك' : 'طلبك عند المنسّق'}
        </h1>
        <p className="mt-3 text-muted-foreground">
          {rejected ? 'تواصل مع منسّق BTEC في ' : 'ستدخل تلقائياً بعد موافقة منسّق '}
          <span className="text-foreground">{school?.name}</span>
        </p>
        <button
          type="button"
          onClick={() => refreshProfile()}
          data-testid="button-refresh-approval"
          className="mt-10 inline-flex h-11 items-center gap-2 rounded-xl border border-border px-5 text-sm transition-colors hover:border-primary/60"
        >
          <RefreshCw className="h-4 w-4" />
          تحقق الآن
        </button>
      </section>
    </PageShell>
  );
}
