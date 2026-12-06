import { useState } from 'react';
import { Link } from 'wouter';
import { useQuery } from '@tanstack/react-query';
import { ChevronLeft } from 'lucide-react';
import { AppHeader, PageShell, StatusBadge } from '@/components/shared';
import { EmptyState, ErrorState, LoadingBlock, PageTitle, Panel, Tag } from '@/components/shared/kit';
import { GradeLetter } from '@/components/grading/GradeLetter';
import { useAuth } from '@/contexts/auth';
import { cn } from '@/lib/utils';
import { SAMPLE_STATUS, fetchMySamples, mySamplesKey, reasonLabel, type SampleItem, ivLoadError } from '@/lib/iv';

/** "عيناتي": sampled submissions assigned to me (the coordinator also sees unassigned ones). */
export default function IvSamples() {
  const { profile } = useAuth();
  const q = useQuery({ queryKey: mySamplesKey(profile?.id), enabled: !!profile?.id, queryFn: fetchMySamples, refetchInterval: 60_000 });
  const [showDone, setShowDone] = useState(false);
  const rows = q.data ?? [];
  const open = rows.filter((r) => r.status === 'open');
  const done = rows.filter((r) => r.status !== 'open');

  return (
    <PageShell>
      <AppHeader />
      <PageTitle className="mt-8 animate-rise" title="عيناتي" subtitle="افتح كل تسليم، راجع الملفات وأحكام الأستاذ، ثم قرّر." />
      <div className="mt-8 flex flex-col gap-6 animate-rise" style={{ animationDelay: '60ms' }}>
        {q.isError ? (
          <ErrorState message={ivLoadError(q.error)} onRetry={() => void q.refetch()} />
        ) : !q.data ? (
          <LoadingBlock rows={3} height="h-20" />
        ) : (
          <>
            {open.length === 0 ? (
              <EmptyState icon="✅" title="لا عينات بانتظارك" data-testid="empty-my-samples" />
            ) : (
              <SampleList items={open} />
            )}
            {done.length > 0 && (
              <div>
                <button type="button" onClick={() => setShowDone((v) => !v)} data-testid="toggle-done-samples" className="text-sm text-muted-foreground hover:text-foreground">
                  {showDone ? '▾' : '▸'} قرّرتها <span className="num">({done.length})</span>
                </button>
                {showDone && <SampleList items={done} className="mt-3" />}
              </div>
            )}
          </>
        )}
      </div>
    </PageShell>
  );
}

export function SampleList({ items, className, showVerifier = false }: { items: SampleItem[]; className?: string; showVerifier?: boolean }) {
  return (
    <ul className={cn('flex flex-col gap-2', className)}>
      {items.map((x) => (
        <li key={x.submission_id}>
          <Link href={`/quality/samples/${x.submission_id}`} data-testid={`row-sample-${x.submission_id}`}>
            <Panel as="div" className="flex items-center gap-3 transition-colors hover:border-primary/50">
              {x.grade ? <GradeLetter grade={x.grade} /> : <span className="w-8 text-center text-muted-foreground">—</span>}
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span dir="auto" className="truncate font-semibold">{x.owner}</span>
                  {x.reasons.map((r) => <Tag key={r} tone="muted">{reasonLabel(r)}</Tag>)}
                </div>
                <div className="mt-1 truncate text-sm text-muted-foreground">
                  <span dir="auto">{x.assignment}</span> · {x.class_name} · {x.teacher}
                  {showVerifier && ` · ${x.verifier ?? 'غير مُسندة'}`}
                </div>
              </div>
              <StatusBadge tone={SAMPLE_STATUS[x.status].tone} label={SAMPLE_STATUS[x.status].label} />
              <ChevronLeft className="h-4 w-4 shrink-0 text-muted-foreground" />
            </Panel>
          </Link>
        </li>
      ))}
    </ul>
  );
}
