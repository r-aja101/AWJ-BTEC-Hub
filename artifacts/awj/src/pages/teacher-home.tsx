import { useEffect, useState, type FormEvent } from 'react';
import { ClassRadar } from '@/components/radar/ClassRadar';
import { Tour, TEACHER_TOUR } from '@/components/shared/Tour';
import { fetchRadar } from '@/lib/radar';
import { Link, Redirect, useLocation } from 'wouter';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, Plus, Users, X } from 'lucide-react';
import { NewWorkButton } from '@/components/activity/NewWorkDialog';
import { AppHeader, PageShell } from '@/components/shared';
import { EmptyState, ErrorState, LoadingBlock, btn } from '@/components/shared/kit';
import { FormField } from '@/components/shared/FormField';
import { FormAlert, SubmitButton } from '@/components/auth/AuthLayout';
import { useAuth } from '@/contexts/auth';
import { supabase } from '@/lib/supabase';
import { homePathFor, isActive } from '@/lib/auth';
import type { ClassRow } from '@/lib/classes';
import { RADAR_CLASS_KEY, fetchTeacherClasses, setRadarClass, teacherClassesKey } from '@/lib/nav-data';

/** Teacher home (/t): "من يحتاجك الآن" (class radar) on top, then "صفوفي" + create a class. */
export default function TeacherHome() {
  const { profile, refreshProfile } = useAuth();
  const [creating, setCreating] = useState(false);

  // Keep following coordinator changes (role switch / disable) without re-login.
  useEffect(() => {
    const id = window.setInterval(() => void refreshProfile(), 30_000);
    return () => window.clearInterval(id);
  }, [refreshProfile]);

  const classes = useQuery({
    queryKey: teacherClassesKey(profile?.id),
    enabled: !!profile?.id,
    queryFn: () => fetchTeacherClasses(profile!.id),
  });

  const [picked, setPicked] = useState(() => localStorage.getItem(RADAR_CLASS_KEY));
  const list = classes.data ?? [];
  useEffect(() => {
    if (!classes.isSuccess || !profile || !(isActive(profile) && profile.role === 'teacher')) return;
    const saved = localStorage.getItem(RADAR_CLASS_KEY);
    const selected = list.find((c) => c.id === saved)?.id ?? list[0]?.id ?? null;
    setPicked(selected);
    if (selected !== saved && selected) setRadarClass(selected);
    else if (!selected) localStorage.removeItem(RADAR_CLASS_KEY);
  }, [classes.isSuccess, list, profile]);
  if (profile && !(isActive(profile) && profile.role === 'teacher')) return <Redirect to={homePathFor(profile)} replace />;

  const showForm = creating || (classes.isSuccess && list.length === 0);
  const radarClass = list.find((c) => c.id === picked)?.id ?? list[0]?.id ?? null;
  // same query as the radar: when work waits for grading, "ابدأ التصحيح" is the main action
  const radar = useQuery({ queryKey: ['radar', radarClass], enabled: !!radarClass, queryFn: () => fetchRadar(radarClass!), refetchInterval: 30_000 });
  const waiting = (radar.data?.assignments ?? []).some((a) => a.waiting_grade > 0);
  function pick(id: string) {
    setPicked(id);
    setRadarClass(id);
  }

  return (
    <PageShell>
      <AppHeader />
      <section className="mt-12 flex flex-wrap items-end justify-between gap-4 animate-rise">
        <div>
          <p data-testid="text-welcome" className="text-sm text-muted-foreground">
            أهلاً، {profile?.full_name.split(' ')[0]}
          </p>
          <h1 data-testid="text-page-title" className="mt-1 font-display text-3xl font-bold">من يحتاجك الآن</h1>
          {list.length > 1 ? (
            <label className="mt-2 inline-flex items-center gap-2 text-sm text-muted-foreground">
              الصف:
              <select
                value={radarClass ?? ''}
                onChange={(e) => pick(e.target.value)}
                data-testid="select-radar-class"
                className="h-11 rounded-xl border border-border bg-card px-3 text-sm font-medium text-foreground outline-none focus:border-primary"
              >
                {list.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </label>
          ) : (
            list[0] && <p className="mt-1 text-muted-foreground">الصف: {list[0].name}</p>
          )}
        </div>
        {list.length > 0 && <NewWorkButton classes={list} classId={radarClass} variant={waiting ? 'outline' : 'primary'} />}
      </section>

      {classes.isError && <ErrorState className="mt-8" onRetry={() => void classes.refetch()} />}
      {showForm && list.length === 0 && (
        <>
          <EmptyState className="mt-8" icon="🏫" title="لا صفوف بعد. أنشئ صفك الأول." hint="بعدها شارك كود الصف مع طلابك لينضموا، ثم أنشئ أول واجب." data-testid="empty-classes" />
          <NewClassForm canCancel={false} onCancel={() => setCreating(false)} />
        </>
      )}

      {radarClass && <ClassRadar key={radarClass} classId={radarClass} />}

      {classes.isLoading && <LoadingBlock rows={2} className="mt-8 sm:grid-cols-2" height="h-32" />}
      {list.length > 0 && (
        <div className="mt-12 flex flex-wrap items-center justify-between gap-3">
          <h2 id="my-classes" className="scroll-mt-6 font-display text-xl font-semibold">صفوفي</h2>
          {!creating && (
            <button type="button" onClick={() => setCreating(true)} data-testid="button-new-class" className={btn({ variant: 'outline', size: 'sm' })}>
              <Plus className="h-4 w-4" />
              أنشئ صفاً
            </button>
          )}
        </div>
      )}
      {creating && list.length > 0 && <NewClassForm canCancel onCancel={() => setCreating(false)} />}
      <section className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {list.map((c) => (
          <Link
            key={c.id}
            href={`/t/classes/${c.id}`}
            data-testid={`card-class-${c.id}`}
            className="group flex flex-col justify-between gap-6 rounded-2xl border border-card-border bg-card p-5 transition-colors hover:border-primary/50"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="truncate font-display text-lg font-semibold">{c.name}</div>
                {c.unit_name && <div className="mt-0.5 truncate text-sm text-muted-foreground">{c.unit_name}</div>}
              </div>
              <ChevronLeft className="mt-1 h-5 w-5 shrink-0 text-muted-foreground transition-transform group-hover:-translate-x-1" />
            </div>
            <div className="flex items-center justify-between text-sm">
              <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                <Users className="h-4 w-4" />
                <span className="num">{c.class_members[0]?.count ?? 0}</span> طالب
              </span>
              <span dir="ltr" className="font-display tracking-[0.2em] text-muted-foreground">{c.code}</span>
            </div>
          </Link>
        ))}
      </section>
      <Tour id="teacher" steps={TEACHER_TOUR} ready={classes.isSuccess} />
    </PageShell>
  );
}

function NewClassForm({ canCancel, onCancel }: { canCancel: boolean; onCancel: () => void }) {
  const [, navigate] = useLocation();
  const queryClient = useQueryClient();
  const [name, setName] = useState('');
  const [unit, setUnit] = useState('');
  const [errors, setErrors] = useState<{ name?: string; unit?: string }>({});

  const create = useMutation({
    mutationFn: async () => {
      const { data, error } = await supabase!.rpc('create_class', { p_name: name.trim(), p_unit: unit.trim() || null });
      if (error) throw error;
      return data as ClassRow;
    },
    onSuccess: (row) => {
      void queryClient.invalidateQueries({ queryKey: ['my-classes-teacher'] });
      navigate(`/t/classes/${row.id}`);
    },
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    const er: typeof errors = {};
    if (name.trim().length < 2 || name.trim().length > 80) er.name = 'اكتب اسم الصف';
    if (unit.trim() && (unit.trim().length < 2 || unit.trim().length > 120)) er.unit = 'من 2 إلى 120 حرفاً';
    setErrors(er);
    if (!Object.keys(er).length) create.mutate();
  }

  return (
    <section className="mt-8 rounded-2xl border border-primary/30 bg-card/60 p-5 sm:p-6 animate-rise">
      <div className="mb-4 flex items-center justify-between">
        <h2 className="font-display text-lg font-semibold">صف جديد</h2>
        {canCancel && (
          <button type="button" onClick={onCancel} data-testid="button-cancel-class" aria-label="إلغاء" className={btn({ variant: 'ghost', size: 'icon' })}>
            <X className="h-4 w-4" />
          </button>
        )}
      </div>
      <form onSubmit={submit} noValidate className="flex flex-col gap-4">
        <FormField label="اسم الصف" name="class-name" placeholder="مثال: الحادي عشر أ" value={name} onChange={(e) => { setName(e.target.value); setErrors((x) => ({ ...x, name: undefined })); }} error={errors.name} data-testid="input-class-name" autoFocus />
        <FormField label="اسم الوحدة (اختياري)" name="unit-name" placeholder="مثال: Unit 4" value={unit} onChange={(e) => { setUnit(e.target.value); setErrors((x) => ({ ...x, unit: undefined })); }} error={errors.unit} data-testid="input-unit-name" />
        <FormAlert message={create.isError ? 'تعذّر إنشاء الصف، حاول مرة أخرى' : null} />
        <SubmitButton loading={create.isPending} testId="button-create-class">
          أنشئ الصف
        </SubmitButton>
      </form>
    </section>
  );
}
