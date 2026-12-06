import { Link, Redirect, useParams } from 'wouter';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, ClipboardCheck, Pencil, QrCode } from 'lucide-react';
import { AppHeader, PageShell } from '@/components/shared';
import { AssignmentView } from '@/components/assignment/AssignmentView';
import { SubmissionsTable } from '@/components/submission/SubmissionsTable';
import { ExportTools } from '@/components/assignment/ExportTools';
import { SimilarityCard } from '@/components/assignment/SimilarityCard';
import { useAuth } from '@/contexts/auth';
import { supabase } from '@/lib/supabase';
import { homePathFor, isActive } from '@/lib/auth';
import { ASSIGNMENT_FULL_SELECT, sortAssignment, type AssignmentFull } from '@/lib/assignments';

/** Teacher assignment page (/t/assignments/:id): the assignment + who submitted. */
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
                <h1 data-testid="text-assignment-title" dir="auto" className="font-display text-3xl font-bold">{a.title}</h1>
                <div className="flex flex-wrap gap-2">
                <Link
                  href={`/t/assignments/${a.id}/grade`}
                  data-testid="link-start-grading"
                  className="inline-flex h-10 items-center gap-2 rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground transition-opacity hover:opacity-90"
                >
                  <ClipboardCheck className="h-4 w-4" />
                  ابدأ التصحيح
                </Link>
                <Link
                  href={`/t/assignments/${a.id}/qr`}
                  data-testid="link-qr-print"
                  className="inline-flex h-10 items-center gap-2 rounded-xl border border-border px-4 text-sm font-medium transition-colors hover:border-primary/60"
                >
                  <QrCode className="h-4 w-4" />
                  🖨️ QR للمشغل
                </Link>
                <Link
                  href={`/t/assignments/${a.id}/edit`}
                  data-testid="link-edit-assignment"
                  className="inline-flex h-10 items-center gap-2 rounded-xl border border-border px-4 text-sm font-medium transition-colors hover:border-primary/60"
                >
                  <Pencil className="h-4 w-4" />
                  تعديل
                </Link>
                <ExportTools assignmentId={a.id} />
                </div>
              </div>
            </>
          ) : (
            <div className="mt-3 h-9 w-64 animate-pulse rounded-lg bg-card" />
          )}
        </div>
        <div className="mt-8 flex flex-col gap-6 animate-rise" style={{ animationDelay: '60ms' }}>
          {a && <SimilarityCard assignmentId={a.id} />}
          {a && <SubmissionsTable a={a} />}
          {a ? <AssignmentView a={a} /> : <div className="h-72 animate-pulse rounded-2xl bg-card" />}
        </div>
      </div>
    </PageShell>
  );
}
