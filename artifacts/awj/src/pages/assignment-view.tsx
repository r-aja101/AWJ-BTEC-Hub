import { useState } from 'react';
import { Link, Redirect, useParams } from 'wouter';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, ChevronDown, ClipboardCheck, Pencil, QrCode } from 'lucide-react';
import { MoreToggle } from '@/components/shared/MoreToggle';
import { fetchOverview } from '@/lib/grading';
import { cn } from '@/lib/utils';
import { AppHeader, PageShell } from '@/components/shared';
import { ErrorState, LoadingBlock, btn } from '@/components/shared/kit';
import { AssignmentView } from '@/components/assignment/AssignmentView';
import { SubmissionsTable } from '@/components/submission/SubmissionsTable';
import { ExportTools } from '@/components/assignment/ExportTools';
import { SimilarityCard } from '@/components/assignment/SimilarityCard';
import { useAuth } from '@/contexts/auth';
import { supabase } from '@/lib/supabase';
import { homePathFor, isActive } from '@/lib/auth';
import { ASSIGNMENT_FULL_SELECT, sortAssignment, type AssignmentFull } from '@/lib/assignments';

/**
 * Teacher assignment page (/t/assignments/:id): one main action ("ابدأ التصحيح"), the rest under
 * "المزيد"; then who submitted, similarity (when any), and the assignment text folded.
 */
export default function AssignmentPage() {
  const as = 'teacher' as const;
  const { id } = useParams<{ id: string }>();
  const { profile } = useAuth();

  const q = useQuery({
    queryKey: ['assignment', id],
    queryFn: async () => {
      const { data, error } = await supabase!
        .from('assignments')
        .select(`${ASSIGNMENT_FULL_SELECT}, classes(name)`)
        .eq('id', id)
        .maybeSingle();
      if (error) throw error;
      return data ? (sortAssignment(data as unknown as AssignmentFull) as AssignmentFull & { classes: { name: string } | null }) : null;
    },
  });

  const overview = useQuery({ queryKey: ['grading-overview', id], enabled: q.data?.kind === 'official' && q.data.status === 'published', queryFn: () => fetchOverview(id) });
  const waiting = overview.data?.filter((x) => !x.sent).length;
  if (profile && !(isActive(profile) && profile.role === as)) return <Redirect to={homePathFor(profile)} replace />;
  const home = '/t';
  if (q.isSuccess && !q.data) return <Redirect to={home} replace />;
  if (q.data?.kind === 'activity') return <Redirect to={`/t/activities/${id}`} replace />;
  if (q.data?.status === 'draft') return <Redirect to={`/t/assignments/${id}/edit`} replace />;
  const a = q.data;

  return (
    <PageShell width="default">
      <AppHeader />
      <div className="mx-auto max-w-3xl pb-16">
        <div className="mt-10 animate-rise">
          <Link
            href={a ? `/t/classes/${a.class_id}` : home}
            data-testid="link-back"
            className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"
          >
            <ArrowRight className="h-4 w-4" />
            {a?.classes?.name ?? 'رجوع'}
          </Link>
          {a ? (
            <>
              <div className="mt-3 flex flex-wrap items-start justify-between gap-3">
                <h1 data-testid="text-assignment-title" dir="auto" className="min-w-0 break-words font-display text-2xl font-bold sm:text-3xl">{a.title}</h1>
                <div className="flex flex-wrap items-center gap-2">
                  <Link href={`/t/assignments/${a.id}/grade`} data-testid="link-start-grading" className={btn({ size: 'md' })}>
                    <ClipboardCheck className="h-4 w-4" />
                    ابدأ التصحيح
                  </Link>
                  <MoreToggle testId="button-assignment-more" panelClassName="justify-end">
                    <Link href={`/t/assignments/${a.id}/qr`} data-testid="link-qr-print" className={btn({ variant: 'outline', size: 'sm' })}>
                      <QrCode className="h-4 w-4" />
                      اطبع رمز التسليم
                    </Link>
                    <Link href={`/t/assignments/${a.id}/edit`} data-testid="link-edit-assignment" className={btn({ variant: 'outline', size: 'sm' })}>
                      <Pencil className="h-4 w-4" />
                      عدّل الواجب
                    </Link>
                    <ExportTools assignmentId={a.id} />
                  </MoreToggle>
                </div>
              </div>
              {waiting !== undefined && (
                <p data-testid="text-waiting-grade" className="mt-2 text-sm text-muted-foreground">
                  {waiting > 0 ? (
                    <>
                      ينتظرون تصحيحك: <span className="num font-semibold text-foreground">{waiting}</span>
                    </>
                  ) : overview.data!.length > 0 ? (
                    'صحّحت كل التسليمات ✓'
                  ) : (
                    'لم يسلّم أحد بعد.'
                  )}
                </p>
              )}
            </>
          ) : (
            <div className="mt-3 h-9 w-64 animate-pulse rounded-lg bg-card" />
          )}
        </div>
        <div className="mt-8 flex flex-col gap-6 animate-rise" style={{ animationDelay: '60ms' }}>
          {a && <SubmissionsTable a={a} />}
          {a && <SimilarityCard assignmentId={a.id} />}
          {q.isError ? <ErrorState message="تعذّر تحميل الواجب." onRetry={() => void q.refetch()} /> : a ? <FoldedAssignment a={a} /> : <LoadingBlock height="h-72" />}
        </div>
      </div>
    </PageShell>
  );
}

/** The assignment text (tasks, criteria, questions) is reference material here: folded by default. */
function FoldedAssignment({ a }: { a: AssignmentFull }) {
  const [open, setOpen] = useState(false);
  return (
    <section>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        data-testid="button-toggle-assignment-text"
        className="flex w-full items-center justify-between rounded-2xl border border-card-border bg-card px-4 py-3 text-start font-display font-semibold"
      >
        نص الواجب: المهام والمعايير
        <ChevronDown className={cn('h-5 w-5 text-muted-foreground transition-transform', open && 'rotate-180')} />
      </button>
      {open && (
        <div className="mt-4">
          <AssignmentView a={a} />
        </div>
      )}
    </section>
  );
}
