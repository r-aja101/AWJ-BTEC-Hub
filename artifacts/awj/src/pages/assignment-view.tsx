import { Link, Redirect, useParams } from 'wouter';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight } from 'lucide-react';
import { AppHeader, PageShell } from '@/components/shared';
import { AssignmentView } from '@/components/assignment/AssignmentView';
import { useAuth } from '@/contexts/auth';
import { supabase } from '@/lib/supabase';
import { homePathFor, isActive } from '@/lib/auth';
import { ASSIGNMENT_FULL_SELECT, sortAssignment, type AssignmentFull } from '@/lib/assignments';

/** Read-only assignment page: /t/assignments/:id (teacher) and /s/assignments/:id (student). */
export default function AssignmentPage({ as }: { as: 'teacher' | 'student' }) {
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
  const home = as === 'teacher' ? '/t' : '/s/join';
  if (q.isSuccess && !q.data) return <Redirect to={home} replace />;
  if (as === 'teacher' && q.data?.status === 'draft') return <Redirect to={`/t/assignments/${id}/edit`} replace />;
  const a = q.data;

  return (
    <PageShell width="default">
      <AppHeader />
      <div className="mx-auto max-w-3xl pb-16">
        <div className="mt-10 animate-rise">
          <Link
            href={as === 'teacher' && a ? `/t/classes/${a.class_id}` : home}
            data-testid="link-back"
            className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"
          >
            <ArrowRight className="h-4 w-4" />
            {as === 'teacher' ? a?.classes?.name ?? 'رجوع' : 'واجباتي'}
          </Link>
          {a ? (
            <>
              <h1 data-testid="text-assignment-title" dir="auto" className="mt-3 font-display text-3xl font-bold">{a.title}</h1>
              {as === 'student' && a.classes && <p className="mt-1 text-muted-foreground">{a.classes.name}</p>}
            </>
          ) : (
            <div className="mt-3 h-9 w-64 animate-pulse rounded-lg bg-card" />
          )}
        </div>
        <div className="mt-8 animate-rise" style={{ animationDelay: '60ms' }}>
          {a ? <AssignmentView a={a} /> : <div className="h-72 animate-pulse rounded-2xl bg-card" />}
        </div>
      </div>
    </PageShell>
  );
}
