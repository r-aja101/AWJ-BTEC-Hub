import { Link } from 'wouter';
import { useQuery } from '@tanstack/react-query';
import { ChevronLeft } from 'lucide-react';
import { AppHeader, PageShell } from '@/components/shared';
import { EmptyState, ErrorState, LoadingBlock, PageTitle, Panel, Tag } from '@/components/shared/kit';
import { useAuth } from '@/contexts/auth';
import { formatShort } from '@/lib/submissions';
import { fetchPendingAssignments, pendingAssignmentsKey, ivLoadError } from '@/lib/iv';

/** "التحقق من الواجبات" (verifier + coordinator): official assignments waiting for approval before publishing. */
export default function IvAssignments() {
  const { school } = useAuth();
  const q = useQuery({ queryKey: pendingAssignmentsKey(school?.id), enabled: !!school?.id, queryFn: fetchPendingAssignments, refetchInterval: 60_000 });
  const rows = q.data ?? [];

  return (
    <PageShell>
      <AppHeader />
      <PageTitle className="mt-8 animate-rise" title="التحقق من الواجبات" subtitle="راجع نص الواجب ومعاييره قبل أن يُنشر للطلاب." />
      <div className="mt-8 animate-rise" style={{ animationDelay: '60ms' }}>
        {q.isError ? (
          <ErrorState message={ivLoadError(q.error)} onRetry={() => void q.refetch()} />
        ) : !q.data ? (
          <LoadingBlock rows={3} height="h-20" />
        ) : rows.length === 0 ? (
          <EmptyState icon="✅" title="لا واجبات بانتظار التحقق" data-testid="empty-iv-assignments" />
        ) : (
          <ul className="flex flex-col gap-2">
            {rows.map((a) => (
              <li key={a.id}>
                <Link href={`/quality/assignments/${a.id}`} data-testid={`row-iv-assignment-${a.id}`}>
                  <Panel as="div" className="flex items-center gap-3 transition-colors hover:border-primary/50">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span dir="auto" className="truncate font-semibold">{a.title}</span>
                        {a.own && <Tag tone="muted">عملك — لا يمكنك التحقق منه</Tag>}
                      </div>
                      <div className="mt-1 truncate text-sm text-muted-foreground">
                        {a.class_name} · {a.teacher}{a.requested_at ? ` · أُرسل ${formatShort(a.requested_at)}` : ''}
                      </div>
                    </div>
                    <ChevronLeft className="h-4 w-4 shrink-0 text-muted-foreground" />
                  </Panel>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </PageShell>
  );
}
