import { useEffect, useState, type FormEvent } from 'react';
import { Link, Redirect, useSearch } from 'wouter';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Plus } from 'lucide-react';
import { AppHeader, PageShell } from '@/components/shared';
import { FormAlert, SubmitButton } from '@/components/auth/AuthLayout';
import { useAuth } from '@/contexts/auth';
import { supabase } from '@/lib/supabase';
import { SCHOOL_CODE_PATTERN, homePathFor, isActive, normalizeSchoolCode } from '@/lib/auth';
import { awjErrorCode, type JoinResult, type MyClass } from '@/lib/classes';
import { cn } from '@/lib/utils';
import { fetchLatestResults, fetchStudentWork, myResultsKey, studentWorkKey } from '@/lib/nav-data';
import { EmptyState, ErrorState, LoadingBlock, Panel, Tag, btn } from '@/components/shared/kit';
import { InfoTip } from '@/components/shared/InfoTip';
import { Tour, STUDENT_TOUR } from '@/components/shared/Tour';
import { formatDue } from '@/lib/assignments';
import { AssignmentCard } from '@/components/assignment/AssignmentCard';
import { studentStatus } from '@/lib/submissions';
import { GRADE_LABEL, RESULT_LABEL, RESULT_TONE } from '@/lib/grading';

/** Student home (/s/join): "واجباتي" (nearest due first), join a class by its code, "صفوفي". */
export default function StudentJoin() {
  const { profile, refreshProfile } = useAuth();
  const queryClient = useQueryClient();
  const initial = new URLSearchParams(useSearch()).get('code') ?? '';
  const [code, setCode] = useState(normalizeSchoolCode(initial).slice(0, 6));
  const [error, setError] = useState<string | null>(null);
  const [joined, setJoined] = useState<JoinResult | null>(null);
  const [showJoin, setShowJoin] = useState(false);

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
    queryKey: studentWorkKey(profile?.id),
    enabled: !!profile?.id,
    refetchInterval: 30_000,
    queryFn: fetchStudentWork,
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
    queryKey: myResultsKey(profile?.id),
    enabled: !!profile?.id,
    refetchInterval: 30_000,
    queryFn: fetchLatestResults,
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
  const now = Date.now();
  // Effective due date: my extension, else the assignment's. Open ones first (nearest deadline), then closed.
  const work = (assignments.data ?? []).map((a) => ({ ...a, due_at: extensions.data?.get(a.id) ?? a.due_at }));
  const open = work.filter((a) => new Date(a.due_at).getTime() > now).sort((x, y) => x.due_at.localeCompare(y.due_at));
  const closed = work.filter((a) => new Date(a.due_at).getTime() <= now).reverse();
  // "أقرب موعد": the nearest open work not submitted yet
  const next = latest.isSuccess && results.isSuccess ? open.find((a) => !latest.data.get(a.id) && !results.data.get(a.id)) : undefined;
  const joinOpen = showJoin || list.length === 0 || !!initial;

  return (
    <PageShell width="narrow">
      <AppHeader />
      <section className="mt-12 animate-rise">
        <p data-testid="text-welcome" className="text-sm text-muted-foreground">
          أهلاً، {profile?.full_name.split(' ')[0]}
        </p>
        <h1 data-testid="text-page-title" className="mt-1 font-display text-3xl font-bold">واجباتي</h1>
      </section>

      {assignments.isLoading && <LoadingBlock rows={2} className="mt-8" height="h-20" />}
      {(assignments.isError || myClasses.isError) && (
        <ErrorState className="mt-8" message="تعذّر تحميل واجباتك." onRetry={() => { void assignments.refetch(); void myClasses.refetch(); }} />
      )}

      {next && (
        <Panel tone="primary" className="mt-8 animate-rise" data-testid="card-next-due">
          <div data-tour="next-due">
            <div className="text-sm font-medium text-primary">أقرب موعد</div>
            <div dir="auto" className="mt-1 font-display text-xl font-bold">{next.title}</div>
            <div className="mt-0.5 text-sm text-muted-foreground">
              {next.classes?.name ? `${next.classes.name} · ` : ''}
              {formatDue(next.due_at)}
            </div>
          </div>
          <Link href={`/s/assignments/${next.id}`} data-tour="open-submit" data-testid="button-open-next" className={cn(btn({ size: 'lg', block: true }), 'mt-4')}>
            افتح وسلّم
          </Link>
        </Panel>
      )}

      {myClasses.isSuccess && list.length === 0 && (
        <EmptyState className="mt-8" icon="🎒" title="لست في أي صف بعد." hint="اطلب كود الصف من أستاذك واكتبه في الأسفل، فتظهر واجباتك هنا." data-testid="empty-no-class" />
      )}
      {assignments.isSuccess && assignments.data.length === 0 && list.length > 0 && (
        <EmptyState className="mt-8" icon="📭" title="لا واجبات بعد." hint="عندما ينشر أستاذك واجباً يظهر هنا ويصلك تنبيه." data-testid="empty-assignments" />
      )}
      {work.length > 0 && (
        <section data-tour="assignments" className="mt-8 animate-rise">
          <h2 className="mb-3 flex items-center gap-1 font-display text-lg font-semibold">
            كل الواجبات
            <InfoTip term="grades" label="التقديرات" />
          </h2>
          <div className="grid gap-2">
            {[...open, ...closed].map((a) => {
              const r = results.data?.get(a.id);
              return (
                <AssignmentCard
                  key={a.id}
                  a={{ ...a, subtitle: a.classes?.name }}
                  as="student"
                  href={`/s/assignments/${a.id}`}
                  badge={
                    r
                      ? { tone: RESULT_TONE[r.result], label: `${RESULT_LABEL[r.result]}: ${GRADE_LABEL[r.grade]}` }
                      : latest.isSuccess
                        ? studentStatus(a.due_at, a.allow_late, latest.data.get(a.id), now)
                        : null
                  }
                />
              );
            })}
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

      {!joinOpen ? (
        <div id="join-class" className="mt-8 scroll-mt-6">
          <button type="button" onClick={() => setShowJoin(true)} data-testid="button-show-join" className={btn({ variant: 'ghost', size: 'sm' })}>
            <Plus />
            انضم لصف آخر
          </button>
        </div>
      ) : (
      <section id="join-class" className="mt-8 scroll-mt-6 rounded-2xl border border-card-border bg-card/60 p-5 sm:p-6 animate-rise" style={{ animationDelay: '60ms' }}>
        <h2 data-testid="text-join-title" className="font-display text-lg font-semibold">انضم لصف</h2>
        <p className="mt-1 text-sm text-muted-foreground">اكتب الكود الذي أعطاك إياه أستاذك.</p>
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
            انضم للصف
          </SubmitButton>
        </form>
      </section>
      )}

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
      <Tour id="student" steps={STUDENT_TOUR} ready={assignments.isSuccess && latest.isSuccess && results.isSuccess} />
    </PageShell>
  );
}
