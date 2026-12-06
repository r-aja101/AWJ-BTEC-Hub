import { useEffect, useState, type FormEvent } from 'react';
import { Redirect, useSearch } from 'wouter';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2 } from 'lucide-react';
import { AppHeader, PageShell } from '@/components/shared';
import { FormAlert, SubmitButton } from '@/components/auth/AuthLayout';
import { useAuth } from '@/contexts/auth';
import { supabase } from '@/lib/supabase';
import { SCHOOL_CODE_PATTERN, homePathFor, isActive, normalizeSchoolCode } from '@/lib/auth';
import { awjErrorCode, type JoinResult, type MyClass } from '@/lib/classes';
import { cn } from '@/lib/utils';
import { EmptyState, ErrorState, LoadingBlock, Tag } from '@/components/shared/kit';
import { AssignmentCard } from '@/components/assignment/AssignmentCard';
import { studentStatus } from '@/lib/submissions';
import { fetchMyResults, RESULT_LABEL, RESULT_TONE } from '@/lib/grading';

/** Student home for now (/s/join): join a class by its code + "صفوفي". */
export default function StudentJoin() {
  const { profile, refreshProfile } = useAuth();
  const queryClient = useQueryClient();
  const initial = new URLSearchParams(useSearch()).get('code') ?? '';
  const [code, setCode] = useState(normalizeSchoolCode(initial).slice(0, 6));
  const [error, setError] = useState<string | null>(null);
  const [joined, setJoined] = useState<JoinResult | null>(null);

  // Keep following coordinator changes (role switch / disable) without re-login.
  useEffect(() => {
    const id = window.setInterval(() => void refreshProfile(), 30_000);
    return () => window.clearInterval(id);
  }, [refreshProfile]);

  const myClasses = useQuery({
    queryKey: ['my-classes-student', profile?.id],
    enabled: !!profile?.id,
    refetchInterval: 30_000,
    queryFn: async () => {
      const { data, error: e } = await supabase!.rpc('my_classes');
      if (e) throw e;
      return (data ?? []) as MyClass[];
    },
  });

  const assignments = useQuery({
    queryKey: ['student-assignments', profile?.id],
    enabled: !!profile?.id,
    refetchInterval: 30_000,
    queryFn: async () => {
      const { data, error: e } = await supabase!
        .from('assignments')
        .select('id,title,due_at,status,allow_late,kind,classes(name)')
        .eq('status', 'published')
        .order('due_at', { ascending: true });
      if (e) throw e;
      return (data ?? []) as unknown as { id: string; title: string; due_at: string; status: 'published'; allow_late: boolean; kind: 'official' | 'activity'; classes: { name: string } | null }[];
    },
  });

  // Deadline extensions for me / my group (RLS limits what we see).
  const extensions = useQuery({
    queryKey: ['my-extensions', profile?.id],
    enabled: !!profile?.id,
    refetchInterval: 30_000,
    queryFn: async () => {
      const { data, error: e } = await supabase!.from('deadline_extensions').select('assignment_id,due_at');
      if (e) throw e;
      return new Map((data ?? []).map((x) => [x.assignment_id as string, x.due_at as string]));
    },
  });

  // Latest version per assignment (own or own group's; RLS limits what we see).
  const latest = useQuery({
    queryKey: ['student-latest', profile?.id],
    enabled: !!profile?.id,
    refetchInterval: 30_000,
    queryFn: async () => {
      const { data, error: e } = await supabase!.from('submissions').select('assignment_id,version,is_late').eq('is_latest', true);
      if (e) throw e;
      return new Map((data ?? []).map((x) => [x.assignment_id as string, x as { version: number; is_late: boolean }]));
    },
  });

  // Sent feedback (nothing shows before the teacher sends it).
  const results = useQuery({
    queryKey: ['my-results', 'all', profile?.id],
    enabled: !!profile?.id,
    refetchInterval: 30_000,
    queryFn: async () => new Map((await fetchMyResults()).filter((r) => r.is_latest).map((r) => [r.assignment_id, r])),
  });

  const join = useMutation({
    mutationFn: async (c: string) => {
      const { data, error: e } = await supabase!.rpc('join_class', { p_code: c });
      if (e) throw e;
      return data as JoinResult;
    },
    onSuccess: (r) => {
      setJoined(r);
      setCode('');
      void queryClient.invalidateQueries({ queryKey: ['my-classes-student'] });
      void queryClient.invalidateQueries({ queryKey: ['student-assignments'] });
    },
    onError: (e: Error) => {
      setError(awjErrorCode(e) === 'AWJ_CLASS_NOT_FOUND' ? 'لا يوجد صف بهذا الكود في مدرستك' : 'تعذّر الانضمام، حاول مرة أخرى');
    },
  });

  if (profile && !(isActive(profile) && profile.role === 'student')) return <Redirect to={homePathFor(profile)} replace />;

  function submit(e: FormEvent) {
    e.preventDefault();
    const c = normalizeSchoolCode(code);
    if (!SCHOOL_CODE_PATTERN.test(c)) return setError('الكود 6 أحرف وأرقام');
    setError(null);
    setJoined(null);
    join.mutate(c);
  }

  const list = myClasses.data ?? [];

  return (
    <PageShell width="narrow">
      <AppHeader />
      <section className="mt-12 animate-rise">
        <h1 data-testid="text-welcome" className="font-display text-3xl font-bold">
          أهلاً، {profile?.full_name.split(' ')[0]}
        </h1>
      </section>

      {assignments.isLoading && <LoadingBlock rows={2} className="mt-8" height="h-20" />}
      {(assignments.isError || myClasses.isError) && (
        <ErrorState className="mt-8" message="تعذّر تحميل واجباتك." onRetry={() => { void assignments.refetch(); void myClasses.refetch(); }} />
      )}
      {assignments.isSuccess && assignments.data.length === 0 && list.length > 0 && (
        <section className="mt-8 animate-rise">
          <h2 className="mb-3 font-display text-xl font-semibold">واجباتي</h2>
          <EmptyState icon="📭" title="لا واجبات بعد" hint="سيظهر هنا كل واجب أو نشاط ينشره أستاذك، ويصلك تنبيه." data-testid="empty-assignments" />
        </section>
      )}
      {(assignments.data ?? []).length > 0 && (
        <section className="mt-8 animate-rise">
          <h2 className="mb-3 font-display text-xl font-semibold">واجباتي</h2>
          <div className="grid gap-2">
            {(() => {
              const now = Date.now();
              // Effective due date: my extension, else the assignment's.
              const list = assignments.data!.map((a) => ({ ...a, due_at: extensions.data?.get(a.id) ?? a.due_at }));
              // Open ones first (nearest deadline), then closed ones.
              const open = list.filter((a) => new Date(a.due_at).getTime() > now);
              const closed = list.filter((a) => new Date(a.due_at).getTime() <= now).reverse();
              return [...open, ...closed].map((a) => (
                <AssignmentCard
                  key={a.id}
                  a={{ ...a, subtitle: a.classes?.name }}
                  as="student"
                  href={`/s/assignments/${a.id}`}
                  badge={
                    results.data?.get(a.id)
                      ? { tone: RESULT_TONE[results.data.get(a.id)!.result], label: `${RESULT_LABEL[results.data.get(a.id)!.result]} · ${results.data.get(a.id)!.grade}` }
                      : latest.isSuccess
                        ? studentStatus(a.due_at, a.allow_late, latest.data.get(a.id), now)
                        : null
                  }
                />
              ));
            })()}
          </div>
        </section>
      )}

      {joined && (
        <section data-testid="card-join-success" className="mt-8 flex items-start gap-4 rounded-2xl border border-status-green-border bg-status-green-soft p-5 animate-rise">
          <CheckCircle2 className="mt-0.5 h-6 w-6 shrink-0 text-status-green" />
          <div>
            <h2 className="font-display text-lg font-semibold">
              {joined.already_member ? 'أنت في هذا الصف مسبقاً' : 'تم! انضممت إلى الصف'}
            </h2>
            <p data-testid="text-joined-class" className="mt-1 font-medium">
              {joined.class_name}
              {joined.unit_name && <span className="text-muted-foreground"> · {joined.unit_name}</span>}
            </p>
            <p data-testid="text-joined-teacher" className="mt-0.5 text-sm text-muted-foreground">الأستاذ: {joined.teacher_name}</p>
            {joined.group_name && <p data-testid="text-joined-group" className="mt-0.5 text-sm text-muted-foreground">مجموعتك: {joined.group_name}</p>}
          </div>
        </section>
      )}

      <section className="mt-8 rounded-2xl border border-card-border bg-card/60 p-5 sm:p-6 animate-rise" style={{ animationDelay: '60ms' }}>
        <h2 data-testid="text-join-title" className="font-display text-lg font-semibold">انضم لصف</h2>
        <form onSubmit={submit} noValidate className="mt-4 flex flex-col gap-3">
          <label htmlFor="class-code" className="sr-only">كود الصف</label>
          <input
            id="class-code"
            dir="ltr"
            value={code}
            maxLength={6}
            autoCapitalize="characters"
            autoComplete="off"
            placeholder="كود الصف"
            onChange={(e) => {
              setCode(e.target.value.toUpperCase());
              setError(null);
            }}
            data-testid="input-class-code"
            className={cn(
              'h-16 w-full rounded-xl border bg-card px-4 text-center font-display text-3xl uppercase tracking-[0.4em] outline-none placeholder:text-base placeholder:tracking-normal placeholder:text-muted-foreground/60 focus:border-primary focus:ring-2 focus:ring-primary/25',
              error ? 'border-status-red' : 'border-input',
            )}
          />
          <FormAlert message={error} />
          <SubmitButton loading={join.isPending} testId="button-join-class">
            انضم
          </SubmitButton>
        </form>
      </section>

      {list.length > 0 && (
        <section id="my-classes" className="mt-10 scroll-mt-6 animate-rise" style={{ animationDelay: '120ms' }}>
          <h2 className="mb-3 font-display text-xl font-semibold">صفوفي</h2>
          <ul className="grid gap-2">
            {list.map((c) => (
              <li key={c.class_id} data-testid={`row-my-class-${c.class_id}`} className="flex items-center justify-between gap-3 rounded-2xl border border-card-border bg-card p-4">
                <div className="min-w-0">
                  <div className="truncate font-medium">{c.class_name}</div>
                  <div className="truncate text-sm text-muted-foreground">
                    الأستاذ: {c.teacher_name}
                    {c.unit_name && ` · ${c.unit_name}`}
                  </div>
                </div>
                {c.group_name && (
                  <Tag tone="primary" className="shrink-0" data-testid={`text-my-group-${c.class_id}`}>
                    {c.group_name}
                  </Tag>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
    </PageShell>
  );
}
