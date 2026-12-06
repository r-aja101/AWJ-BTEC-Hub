import { useState, type FormEvent } from 'react';
import { Link, Redirect } from 'wouter';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Users } from 'lucide-react';
import { AppHeader, PageShell } from '@/components/shared';
import { FormAlert, SubmitButton } from '@/components/auth/AuthLayout';
import { useAuth } from '@/contexts/auth';
import { supabase } from '@/lib/supabase';
import { homePathFor, isActive, normalizeSchoolCode, SCHOOL_CODE_PATTERN } from '@/lib/auth';
import { awjErrorCode, type JoinResult, type MyClass } from '@/lib/classes';
import { EmptyState, ErrorState, LoadingBlock, PageTitle, Panel, Tag, btn } from '@/components/shared/kit';
import { cn } from '@/lib/utils';

export default function StudentClasses() {
  const { profile } = useAuth();
  const queryClient = useQueryClient();
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [joined, setJoined] = useState<JoinResult | null>(null);
  const classes = useQuery({
    queryKey: ['my-classes-student', profile?.id],
    enabled: !!profile?.id,
    refetchInterval: 30_000,
    queryFn: async () => {
      const { data, error: queryError } = await supabase!.rpc('my_classes');
      if (queryError) throw queryError;
      return (data ?? []) as MyClass[];
    },
  });
  const join = useMutation({
    mutationFn: async (classCode: string) => {
      const { data, error: mutationError } = await supabase!.rpc('join_class', { p_code: classCode });
      if (mutationError) throw mutationError;
      return data as JoinResult;
    },
    onSuccess: (result) => {
      setJoined(result);
      setCode('');
      void queryClient.invalidateQueries({ queryKey: ['my-classes-student'] });
      void queryClient.invalidateQueries({ queryKey: ['student-assignments'] });
    },
    onError: (cause: Error) => {
      setError(awjErrorCode(cause) === 'AWJ_CLASS_NOT_FOUND'
        ? 'لا يوجد صف بهذا الكود في مدرستك'
        : 'تعذّر الانضمام، حاول مرة أخرى');
    },
  });

  if (profile && !(isActive(profile) && profile.role === 'student')) return <Redirect to={homePathFor(profile)} replace />;

  function submit(e: FormEvent) {
    e.preventDefault();
    const normalized = normalizeSchoolCode(code);
    if (!SCHOOL_CODE_PATTERN.test(normalized)) {
      setError('الكود 6 أحرف وأرقام');
      return;
    }
    setError(null);
    setJoined(null);
    join.mutate(normalized);
  }

  const list = classes.data ?? [];

  return (
    <PageShell width="narrow">
      <AppHeader />
      <PageTitle className="mt-10" title="صفوفي" subtitle="صفوفك الحالية وأستاذك ومجموعتك." />

      {classes.isLoading && <LoadingBlock rows={2} className="mt-6" height="h-20" />}
      {classes.isError && <ErrorState className="mt-6" message="تعذّر تحميل صفوفك." onRetry={() => void classes.refetch()} />}
      {classes.isSuccess && list.length === 0 ? (
        <EmptyState
          className="mt-6"
          icon={<Users className="h-8 w-8" />}
          title="لست في أي صف بعد."
          hint="اكتب كود الصف الذي أعطاك إياه أستاذك للانضمام."
          data-testid="empty-student-classes"
        />
      ) : list.length > 0 ? (
        <ul className="mt-6 grid gap-2" data-testid="list-student-classes">
          {list.map((item) => (
            <li key={item.class_id} data-testid={`row-my-class-${item.class_id}`} className="flex items-center justify-between gap-3 rounded-2xl border border-card-border bg-card p-4">
              <div className="min-w-0">
                <div className="truncate font-medium">{item.class_name}</div>
                <div className="truncate text-sm text-muted-foreground">
                  الأستاذ: {item.teacher_name}
                  {item.unit_name && ` · ${item.unit_name}`}
                </div>
              </div>
              {item.group_name
                ? <Tag tone="primary" className="shrink-0" data-testid={`text-my-group-${item.class_id}`}>{item.group_name}</Tag>
                : <span className="shrink-0 text-xs text-muted-foreground">لم تُحدّد مجموعة بعد</span>}
            </li>
          ))}
        </ul>
      ) : null}

      {joined && (
        <Panel tone="green" className="mt-6 flex items-start gap-3" data-testid="card-join-success">
          <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-status-green" />
          <div>
            <h2 className="font-semibold">{joined.already_member ? 'أنت في هذا الصف مسبقاً' : 'تم! انضممت إلى الصف'}</h2>
            <p data-testid="text-joined-class" className="mt-1">{joined.class_name}{joined.unit_name && ` · ${joined.unit_name}`}</p>
            <p data-testid="text-joined-teacher" className="text-sm text-muted-foreground">الأستاذ: {joined.teacher_name}</p>
            {joined.group_name && <p data-testid="text-joined-group" className="text-sm text-muted-foreground">مجموعتك: {joined.group_name}</p>}
          </div>
        </Panel>
      )}

      <section className="mt-8 rounded-2xl border border-card-border bg-card/60 p-5 sm:p-6">
        <h2 data-testid="text-join-title" className="font-display text-lg font-semibold">انضم لصف جديد</h2>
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
            onChange={(e) => { setCode(e.target.value.toUpperCase()); setError(null); }}
            data-testid="input-class-code"
            className={cn(
              'h-14 w-full rounded-xl border bg-card px-4 text-center font-display text-2xl uppercase tracking-[0.4em] outline-none placeholder:text-base placeholder:tracking-normal placeholder:text-muted-foreground/60 focus:border-primary focus:ring-2 focus:ring-primary/25',
              error ? 'border-status-red' : 'border-input',
            )}
          />
          <FormAlert message={error} />
          <SubmitButton loading={join.isPending} testId="button-join-class">انضم للصف</SubmitButton>
        </form>
      </section>
      <div className="mt-4 text-center">
        <Link href="/s/join" className={btn({ variant: 'ghost', size: 'sm' })}>عودة إلى واجباتي</Link>
      </div>
    </PageShell>
  );
}
