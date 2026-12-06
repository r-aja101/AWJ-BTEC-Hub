import { Link } from 'wouter';
import { useQuery } from '@tanstack/react-query';
import { ChevronLeft } from 'lucide-react';
import { AppHeader, PageShell, StatusBadge } from '@/components/shared';
import { EmptyState, ErrorState, LoadingBlock, PageTitle } from '@/components/shared/kit';
import { GradeLetter } from '@/components/grading/GradeLetter';
import { useAuth } from '@/contexts/auth';
import { RESULT_LABEL, RESULT_TONE } from '@/lib/grading';
import { fetchLatestResults, fetchStudentWork, myResultsKey, studentWorkKey } from '@/lib/nav-data';
import { formatShort } from '@/lib/submissions';

/** Student "نتائجي": every sent result in one list; the details stay on each assignment page. */
export default function StudentResults() {
  const { profile } = useAuth();
  const results = useQuery({ queryKey: myResultsKey(profile?.id), enabled: !!profile?.id, refetchInterval: 30_000, queryFn: fetchLatestResults });
  const work = useQuery({ queryKey: studentWorkKey(profile?.id), enabled: !!profile?.id, refetchInterval: 30_000, queryFn: fetchStudentWork });

  const titles = new Map((work.data ?? []).map((w) => [w.id, w]));
  const list = [...(results.data?.values() ?? [])].sort((a, b) => b.sent_at.localeCompare(a.sent_at));

  return (
    <PageShell width="narrow">
      <AppHeader />
      <PageTitle className="mt-8 animate-rise" title="نتائجي" subtitle="تظهر نتيجة كل مهمة هنا بعد أن يرسل أستاذك التقييم." />
      <div className="mt-8 animate-rise" style={{ animationDelay: '60ms' }}>
        {results.isError || work.isError ? (
          <ErrorState onRetry={() => { void results.refetch(); void work.refetch(); }} />
        ) : !results.data || !work.data ? (
          <LoadingBlock rows={3} height="h-20" />
        ) : list.length === 0 ? (
          <EmptyState icon="🏅" title="لا نتائج بعد" hint="عندما يقيّم أستاذك مهمة سلّمتها، تظهر نتيجتها هنا ويصلك تنبيه." data-testid="empty-results" />
        ) : (
          <ul className="flex flex-col gap-2">
            {list.map((r) => {
              const w = titles.get(r.assignment_id);
              return (
                <li key={r.assignment_id}>
                  <Link
                    href={`/s/assignments/${r.assignment_id}`}
                    data-testid={`result-${r.assignment_id}`}
                    className="group flex items-center gap-3 rounded-2xl border border-card-border bg-card p-4 transition-colors hover:border-primary/50"
                  >
                    <GradeLetter grade={r.grade} size="sm" />
                    <div className="min-w-0 flex-1">
                      <div dir="auto" className="truncate font-display font-semibold">{w?.title ?? 'مهمة'}</div>
                      <div className="mt-0.5 truncate text-xs text-muted-foreground">
                        {w?.classes?.name ? `${w.classes.name} · ` : ''}وصل {formatShort(r.sent_at)}
                      </div>
                    </div>
                    <StatusBadge tone={RESULT_TONE[r.result]} label={RESULT_LABEL[r.result]} />
                    <ChevronLeft className="h-5 w-5 shrink-0 text-muted-foreground transition-transform group-hover:-translate-x-1" />
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </PageShell>
  );
}
