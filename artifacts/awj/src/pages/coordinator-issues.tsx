import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AppHeader, PageShell } from '@/components/shared';
import { EmptyState, ErrorState, LoadingBlock, PageTitle, Panel, Tag, btn } from '@/components/shared/kit';
import { useAuth } from '@/contexts/auth';
import { useToast } from '@/hooks/use-toast';
import { formatShort } from '@/lib/submissions';
import { closeCopyCase, fetchIssues, issuesKey, ivErrorMessage, ivLoadError } from '@/lib/iv';
import { SampleList } from './iv-samples';

const KIND: Record<string, string> = { identical: 'ملف متطابق', text: 'نص متشابه', image: 'صورة متشابهة' };

/**
 * "القضايا": (1) grades the internal verifier did not agree with — open until the teacher re-grades and the
 * verifier agrees; (2) copying the teacher confirmed — open until the coordinator closes it.
 */
export default function CoordinatorIssues() {
  const { school } = useAuth();
  const { toast } = useToast();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: issuesKey(school?.id), enabled: !!school?.id, queryFn: fetchIssues, refetchInterval: 60_000 });
  const close = useMutation({
    mutationFn: closeCopyCase,
    onSuccess: () => { toast({ title: 'أُغلقت القضية' }); void qc.invalidateQueries({ queryKey: ['iv-issues'] }); },
    onError: (e) => toast({ title: ivErrorMessage(e), variant: 'destructive' }),
  });

  const grades = q.data?.grades ?? [];
  const copies = q.data?.copies ?? [];
  return (
    <PageShell>
      <AppHeader />
      <PageTitle className="mt-8 animate-rise" title="القضايا" subtitle="تقديرات لم يوافق عليها المقيّم الداخلي، وحالات نسخ أكّدها الأستاذ." />
      <div className="mt-8 flex flex-col gap-8 pb-16 animate-rise" style={{ animationDelay: '60ms' }}>
        {q.isError ? (
          <ErrorState message={ivLoadError(q.error)} onRetry={() => void q.refetch()} />
        ) : !q.data ? (
          <LoadingBlock rows={3} height="h-20" />
        ) : (
          <>
            <section data-testid="section-grade-issues">
              <h2 className="mb-3 font-display text-lg font-semibold">خلاف على التقييم <span className="num text-sm text-muted-foreground">({grades.filter((g) => !g.closed).length} مفتوحة)</span></h2>
              {grades.length === 0 ? (
                <EmptyState icon="✅" title="لا خلافات" data-testid="empty-grade-issues" />
              ) : (
                <SampleList items={grades} showVerifier />
              )}
            </section>
            <section data-testid="section-copy-issues">
              <h2 className="mb-3 font-display text-lg font-semibold">نسخ مؤكَّد <span className="num text-sm text-muted-foreground">({copies.filter((c) => !c.closed).length} مفتوحة)</span></h2>
              {copies.length === 0 ? (
                <EmptyState icon="✅" title="لا حالات نسخ مؤكدة" data-testid="empty-copy-issues" />
              ) : (
                <ul className="flex flex-col gap-2">
                  {copies.map((c) => (
                    <li key={c.id}>
                      <Panel as="div" className="flex flex-col gap-3 sm:flex-row sm:items-center" data-testid={`row-copy-${c.id}`}>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2 font-semibold">
                            <span dir="auto">{c.a}</span> ↔ <span dir="auto">{c.b}</span>
                            <Tag tone="red">{KIND[c.kind] ?? c.kind} · <span className="num">{c.score}%</span></Tag>
                            {c.closed && <Tag tone="green">مغلقة</Tag>}
                          </div>
                          <div className="mt-1 truncate text-sm text-muted-foreground">
                            <span dir="auto">{c.assignment}</span> · {c.class_name} · {c.teacher}{c.resolved_at ? ` · أُكّد ${formatShort(c.resolved_at)}` : ''}
                          </div>
                        </div>
                        {!c.closed && (
                          <button type="button" disabled={close.isPending} onClick={() => close.mutate(c.id)} data-testid={`button-close-copy-${c.id}`} className={btn({ variant: 'outline', size: 'sm' })}>
                            أغلق القضية
                          </button>
                        )}
                      </Panel>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </>
        )}
      </div>
    </PageShell>
  );
}
