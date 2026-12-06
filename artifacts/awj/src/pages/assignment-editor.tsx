import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, Redirect, useLocation, useParams, useSearch } from 'wouter';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, Plus } from 'lucide-react';
import { AppHeader, PageShell } from '@/components/shared';
import { FormAlert } from '@/components/auth/AuthLayout';
import { TaskEditor } from '@/components/assignment/TaskEditor';
import { ExtraOptions } from '@/components/assignment/ExtraOptions';
import {
  emptyState,
  fromAssignment,
  newTask,
  relabel,
  serverError,
  validate,
  type EditorState,
  type Errors,
  type Payload,
} from '@/components/assignment/editor-state';
import { useAuth } from '@/contexts/auth';
import { useToast } from '@/hooks/use-toast';
import { supabase } from '@/lib/supabase';
import { homePathFor, isActive } from '@/lib/auth';
import { ASSIGNMENT_FULL_SELECT, FILES_BUCKET, TASK_LETTERS, sortAssignment, type AssignmentFull } from '@/lib/assignments';
import { cn } from '@/lib/utils';
import { EmptyState, LoadingBlock, btn } from '@/components/shared/kit';
import { WorkLifecycleMore } from '@/components/work/WorkLifecycleMore';

type TeacherClass = { id: string; name: string; groups: { count: number }[] };

const inputCls =
  'h-12 w-full rounded-xl border bg-card px-4 text-base outline-none transition-colors placeholder:text-muted-foreground/60 focus:border-primary focus:ring-2 focus:ring-primary/25';

function sameJson(a: unknown, b: unknown) {
  return JSON.stringify(a) === JSON.stringify(b);
}

function matchesSavedPayload(saved: AssignmentFull, payload: Payload, classId: string, file: EditorState['file']) {
  const actual = sortAssignment(saved);
  const expectedTasks = payload.tasks.map((task) => ({
    letter: task.letter,
    title: task.title,
    criteria: task.criteria.map(({ level, code, description, verb }) => ({ level, code, description, verb })),
  }));
  const savedTasks = actual.tasks.map((task) => ({
    letter: task.letter,
    title: task.title,
    criteria: task.criteria.map(({ level, code, description, verb }) => ({ level, code, description, verb })),
  }));
  const expectedChecklist = payload.checklist.map(({ kind, value, text }) => ({ kind, value, ...(kind === 'confirm' ? { text } : {}) }));
  const savedChecklist = actual.checklist_items.map(({ kind, value, text }) => ({ kind, value, ...(kind === 'confirm' ? { text } : {}) }));
  const sameDue = payload.due_at === null
    ? actual.due_at === null
    : actual.due_at !== null && Date.parse(actual.due_at) === Date.parse(payload.due_at);

  return actual.class_id === classId
    && actual.title === payload.title
    && sameDue
    && actual.allow_late === payload.allow_late
    && actual.submission_mode === payload.submission_mode
    && actual.file_path === (file?.path ?? null)
    && actual.file_name === (file?.name ?? null)
    && sameJson(savedTasks, expectedTasks)
    && sameJson(actual.understanding_questions.map((question) => question.question), payload.questions)
    && sameJson(savedChecklist, expectedChecklist);
}

/** Create (/t/assignments/new?class=) or edit a draft (/t/assignments/:id/edit). */
export default function AssignmentEditor() {
  const params = useParams<{ id?: string }>();
  const editingId = params.id ?? null;
  const presetClass = new URLSearchParams(useSearch()).get('class');
  const { profile } = useAuth();

  const classes = useQuery({
    queryKey: ['teacher-classes-groups', profile?.id],
    enabled: !!profile?.id,
    queryFn: async () => {
      const { data, error } = await supabase!
        .from('classes')
        .select('id,name,groups(count)')
        .eq('teacher_id', profile!.id)
        .order('created_at', { ascending: false });
      if (error) throw error;
      return data as TeacherClass[];
    },
  });

  const submissionCount = useQuery({
    queryKey: ['assignment-submission-count', editingId],
    enabled: !!editingId,
    queryFn: async () => {
      const { count, error } = await supabase!
        .from('submissions')
        .select('id', { count: 'exact', head: true })
        .eq('assignment_id', editingId!);
      if (error) throw error;
      return count ?? 0;
    },
  });

  const existing = useQuery({
    queryKey: ['assignment', editingId],
    enabled: !!editingId,
    queryFn: async () => {
      const { data, error } = await supabase!.from('assignments').select(ASSIGNMENT_FULL_SELECT).eq('id', editingId!).maybeSingle();
      if (error) throw error;
      return data ? sortAssignment(data as unknown as AssignmentFull) : null;
    },
  });

  if (profile && !(isActive(profile) && profile.role === 'teacher')) return <Redirect to={homePathFor(profile)} replace />;
  if (editingId && existing.isSuccess && !existing.data) return <Redirect to="/t" replace />;
  if (existing.data?.kind === 'activity') return <Redirect to={`/t/activities/${editingId}`} replace />;

  const ready = classes.isSuccess && (!editingId || (existing.isSuccess && submissionCount.isSuccess));
  if (!ready || !profile) {
    return (
      <PageShell width="default">
        <AppHeader />
        <LoadingBlock className="mt-12" height="h-96" />
      </PageShell>
    );
  }

  if (classes.data.length === 0) {
    return (
      <PageShell width="default">
        <AppHeader />
        <EmptyState
          className="mt-12"
          icon="🏫"
          title="أنشئ صفاً أولاً، ثم أضف له واجباً."
          action={<Link href="/t" data-testid="link-create-class-first" className={btn()}>صفوفي</Link>}
        />
      </PageShell>
    );
  }

  const initialClass =
    (presetClass && classes.data.find((c) => c.id === presetClass)?.id) || (classes.data.length === 1 ? classes.data[0].id : '');
  return (
    <EditorForm
      key={editingId ?? 'new'}
      userId={profile.id}
      classes={classes.data}
      existing={existing.data ?? null}
      hasSubmissions={(submissionCount.data ?? 0) > 0}
      initialClass={initialClass}
    />
  );
}

function EditorForm({
  userId,
  classes,
  existing,
  hasSubmissions,
  initialClass,
}: {
  userId: string;
  classes: TeacherClass[];
  existing: AssignmentFull | null;
  hasSubmissions: boolean;
  initialClass: string;
}) {
  const published = existing?.status === 'published';
  const locked = published && hasSubmissions;
  const [, navigate] = useLocation();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const id = useMemo(() => existing?.id ?? crypto.randomUUID(), [existing]);
  const [state, setState] = useState<EditorState>(() => (existing ? fromAssignment(existing) : emptyState(initialClass)));
  const [errors, setErrors] = useState<Errors>({});
  const [busy, setBusy] = useState<'draft' | 'publish' | 'delete' | null>(null);
  const [extrasOpen, setExtrasOpen] = useState(() => !!existing && (existing.understanding_questions.length > 0 || existing.checklist_items.length > 0 || !!existing.file_path || existing.allow_late || existing.submission_mode === 'group'));
  const savedFile = useRef(existing?.file_path ?? null);
  const savedDueLocal = useMemo(() => (published && existing?.due_at ? fromAssignment(existing).dueLocal : null), [existing, published]);

  const groupsInClass = classes.find((c) => c.id === state.classId)?.groups[0]?.count ?? 0;
  const backHref = published ? `/t/assignments/${id}` : state.classId ? `/t/classes/${state.classId}` : '/t';

  const patch = (p: Partial<EditorState>) => {
    setState((s) => ({ ...s, ...p }));
    setErrors((e) => {
      const next = { ...e };
      delete next.form;
      for (const k of Object.keys(p)) {
        if (k === 'classId') delete next.class;
        if (k === 'title') delete next.title;
        if (k === 'dueLocal') delete next.due;
        if (k === 'mode') delete next.mode;
        if (k === 'file' || k === 'newFile') delete next.file;
      }
      return next;
    });
  };

  // Jump to the first field with an error.
  useEffect(() => {
    if (Object.keys(errors).length === 0) return;
    const el = document.querySelector<HTMLElement>('[aria-invalid="true"], [data-error-anchor="true"]');
    el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    if (el instanceof HTMLInputElement || el instanceof HTMLSelectElement) el.focus({ preventScroll: true });
  }, [errors]);

  async function save(publish: boolean) {
    const { errors: errs, payload } = validate(state, publish, groupsInClass, savedDueLocal);
    if (Object.keys(errs).some((k) => k.startsWith('q:') || k.startsWith('c:') || k === 'mode')) setExtrasOpen(true);
    setErrors(errs);
    if (Object.keys(errs).length) return;

    setBusy(publish ? 'publish' : 'draft');
    try {
      let file = state.file;
      if (state.newFile) {
        const ext = state.newFile.name.split('.').pop() ?? '';
        const path = `${userId}/${id}/${Date.now()}${/^[a-z0-9]{1,8}$/i.test(ext) ? `.${ext.toLowerCase()}` : ''}`;
        const up = await supabase!.storage.from(FILES_BUCKET).upload(path, state.newFile, { contentType: state.newFile.type || undefined });
        if (up.error) {
          setExtrasOpen(true);
          setErrors({ file: 'تعذّر رفع الملف، حاول مرة أخرى' });
          return;
        }
        file = { path, name: state.newFile.name.slice(0, 200) };
      }

      const { data: saveResult, error } = await supabase!.rpc('save_assignment_checked', {
        p_id: id,
        p_class: state.classId,
        p_data: { ...payload, file_path: file?.path ?? null, file_name: file?.name ?? null },
        p_publish: publish,
      });
      if (error) {
        console.error('[AWJ] assignment save failed', { code: error.code, message: error.message, details: error.details });
        if (error.message.includes('AWJ_SAVE_ZERO_ROWS')) {
          setErrors({ form: 'لم يتم الحفظ: التحديث لم يطابق أي صف. تأكد أن الواجب ما زال ضمن صفوفك.' });
          if (file && file !== state.file) setState((s) => ({ ...s, file, newFile: null }));
          return;
        }
        if (error.message.includes('AWJ_SAVE_ROW_NOT_FOUND')) {
          setErrors({ form: 'لم يتم الحفظ: لم يظهر الواجب بعد التحديث. تحقق من صلاحية الصف.' });
          if (file && file !== state.file) setState((s) => ({ ...s, file, newFile: null }));
          return;
        }
        const errs2 = serverError(error.message, state);
        if (errs2.mode || errs2.file) setExtrasOpen(true);
        setErrors(errs2);
        if (file && file !== state.file) setState((s) => ({ ...s, file, newFile: null }));
        return;
      }
      if (saveResult?.id !== id) {
        setErrors({ form: 'لم يتم الحفظ: لم تؤكد قاعدة البيانات حفظ هذا الواجب.' });
        if (file && file !== state.file) setState((s) => ({ ...s, file, newFile: null }));
        return;
      }

      const { data: saved, error: readbackError } = await supabase!
        .from('assignments')
        .select(`${ASSIGNMENT_FULL_SELECT}, classes(name)`)
        .eq('id', id)
        .maybeSingle();
      if (readbackError) {
        console.error('[AWJ] assignment save readback failed', {
          code: readbackError.code,
          message: readbackError.message,
          details: readbackError.details,
        });
        setErrors({ form: `تعذّر تأكيد الحفظ: ${readbackError.message}` });
        if (file && file !== state.file) setState((s) => ({ ...s, file, newFile: null }));
        return;
      }
      if (!saved) {
        setErrors({ form: 'لم يتم الحفظ: لم تُرجع قاعدة البيانات صف الواجب بعد التحديث.' });
        if (file && file !== state.file) setState((s) => ({ ...s, file, newFile: null }));
        return;
      }
      const persisted = sortAssignment(saved as unknown as AssignmentFull & { classes: { name: string } | null });
      if (!matchesSavedPayload(persisted, payload, state.classId, file)) {
        setErrors({ form: 'تعذّر تأكيد الحفظ: البيانات المحفوظة لا تطابق التعديلات المرسلة.' });
        if (file && file !== state.file) setState((s) => ({ ...s, file, newFile: null }));
        return;
      }

      // Remove a replaced / removed file (best effort).
      if (savedFile.current && savedFile.current !== file?.path) {
        void supabase!.storage.from(FILES_BUCKET).remove([savedFile.current]);
      }
      savedFile.current = file?.path ?? null;
      setState((s) => ({ ...s, file, newFile: null }));

      queryClient.setQueryData(['assignment', id], persisted);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['class-assignments'] }),
        queryClient.invalidateQueries({ queryKey: ['teacher-work'] }),
        queryClient.invalidateQueries({ queryKey: ['assignment', id] }),
      ]);
      if (published) {
        toast({ title: 'تم حفظ التعديلات' });
        navigate(`/t/assignments/${id}`);
      } else if (publish) {
        // 019: with the school's verification policy on, "نشر" waits for an internal verifier.
        const { data: after } = await supabase!.from('assignments').select('status').eq('id', id).maybeSingle<{ status: string }>();
        toast(after?.status === 'published'
          ? { title: 'تم نشر الواجب' }
          : { title: 'أُرسل للتحقق الداخلي', description: 'يُنشر للطلاب بعد موافقة المقيّم.' });
        navigate(`/t/classes/${state.classId}`);
      } else {
        toast({ title: 'تم الحفظ كمسودة' });
        if (!existing) navigate(`/t/assignments/${id}/edit`, { replace: true });
      }
    } finally {
      setBusy(null);
    }
  }

  return (
    <PageShell width="default">
      <AppHeader />
      <div className="mx-auto max-w-3xl pb-32">
        <div className="mt-10 animate-rise">
          <Link href={backHref} data-testid="link-back" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
            <ArrowRight className="h-4 w-4" />
            رجوع
          </Link>
          <h1 data-testid="text-editor-title" className="mt-3 font-display text-3xl font-bold">
            {published ? 'تعديل الواجب' : existing ? 'تعديل المسودة' : 'واجب جديد'}
          </h1>
          {!published && existing?.iv_state === 'pending' && (
            <p data-testid="text-iv-pending" className="mt-3 rounded-xl border border-status-yellow-border bg-status-yellow-soft p-3 text-sm">
              ⏳ بانتظار التحقق الداخلي. يُنشر للطلاب بعد موافقة المقيّم.
            </p>
          )}
          {!published && existing?.iv_state === 'changes' && (
            <div data-testid="text-iv-changes" className="mt-3 rounded-xl border border-status-red-border bg-status-red-soft p-3 text-sm">
              <div className="font-semibold">أعاده المقيّم للتعديل</div>
              {existing.iv_note && <p dir="auto" className="mt-1 whitespace-pre-line">{existing.iv_note}</p>}
              <p className="mt-1 text-xs text-muted-foreground">عدّل ثم اضغط «نشر» ليعود للتحقق.</p>
            </div>
          )}
          {published && (
            <p data-testid="text-edit-note" className={cn('mt-3 rounded-xl border p-3 text-sm', locked ? 'border-status-yellow-border bg-status-yellow-soft' : 'border-border bg-card')}>
              {locked
                ? 'عليه تسليمات من الطلاب: يمكنك تعديل النصوص والعناوين والموعد والأسئلة وإضافة معايير ومهام، لكن لا يمكن حذف مهمة أو معيار موجود ولا تغيير مستواه.'
                : 'الواجب منشور، والتعديلات تظهر للطلاب فوراً.'}
            </p>
          )}
        </div>

        <form onSubmit={(e) => { e.preventDefault(); void save(true); }} noValidate className="mt-8 flex flex-col gap-5">
          {/* Basics */}
          <section className="flex flex-col gap-4 rounded-2xl border border-card-border bg-card/60 p-4 sm:p-5">
            <Field label="الصف" htmlFor="assignment-class" error={errors.class}>
              <select
                id="assignment-class"
                value={state.classId}
                onChange={(e) => patch({ classId: e.target.value })}
                disabled={locked}
                aria-invalid={!!errors.class}
                data-testid="select-class"
                className={cn(inputCls, 'cursor-pointer', errors.class ? 'border-status-red' : 'border-input', !state.classId && 'text-muted-foreground')}
              >
                <option value="" disabled>اختر الصف</option>
                {classes.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </Field>
            <Field label="اسم الواجب" htmlFor="assignment-title" error={errors.title}>
              <input
                id="assignment-title"
                value={state.title}
                onChange={(e) => patch({ title: e.target.value })}
                placeholder="مثال: واجب الوحدة الرابعة"
                aria-invalid={!!errors.title}
                maxLength={120}
                dir="auto"
                autoFocus={!existing}
                data-testid="input-assignment-title"
                className={cn(inputCls, errors.title ? 'border-status-red' : 'border-input')}
              />
            </Field>
            <Field label="موعد التسليم" htmlFor="assignment-due" error={errors.due} hint="بتوقيت عمّان">
              <input
                id="assignment-due"
                type="datetime-local"
                value={state.dueLocal}
                onChange={(e) => patch({ dueLocal: e.target.value })}
                aria-invalid={!!errors.due}
                dir="ltr"
                data-testid="input-due"
                className={cn(inputCls, 'text-right [color-scheme:dark]', errors.due ? 'border-status-red' : 'border-input')}
              />
            </Field>
          </section>

          {/* Tasks */}
          {errors.criteria && (
            <p data-error-anchor="true" data-testid="error-criteria" className="text-sm text-status-red">{errors.criteria}</p>
          )}
          {state.tasks.map((t, i) => (
            <TaskEditor
              key={t.key}
              task={t}
              errors={errors}
              canRemove={state.tasks.length > 1}
              locked={locked}
              onBlocked={(message) => toast({ title: message, variant: 'destructive' })}
              onChange={(next) => {
                setState((s) => ({ ...s, tasks: s.tasks.map((x) => (x.key === t.key ? next : x)) }));
                setErrors((e) => {
                  const n = { ...e };
                  delete n[`task:${t.key}`];
                  delete n.criteria;
                  delete n.form;
                  for (const c of t.criteria) {
                    delete n[`code:${c.key}`];
                    delete n[`text:${c.key}`];
                  }
                  return n;
                });
              }}
              onRemove={() => setState((s) => ({ ...s, tasks: relabel(s.tasks.filter((_, j) => j !== i)) }))}
            />
          ))}
          {state.tasks.length < TASK_LETTERS.length && (
            <button
              type="button"
              onClick={() => setState((s) => ({ ...s, tasks: [...s.tasks, newTask(s.tasks.length)] }))}
              data-testid="button-add-task"
              className="inline-flex h-12 items-center justify-center gap-2 rounded-2xl border border-dashed border-border text-sm font-medium text-muted-foreground transition-colors hover:border-primary/60 hover:text-foreground"
            >
              <Plus className="h-4 w-4" />
              أضف مهمة <span dir="ltr" className="font-display">Task {TASK_LETTERS[state.tasks.length]}</span>
            </button>
          )}

          <ExtraOptions state={state} errors={errors} open={extrasOpen} onOpenChange={setExtrasOpen} onChange={patch} modeLocked={locked} />

          <FormAlert message={errors.form ?? null} />

          {existing && !published && (
            <WorkLifecycleMore
              id={id}
              title={state.title || 'المسودة'}
              testId="button-delete-draft-more"
              onChanged={() => navigate(backHref)}
            />
          )}

          {/* Sticky actions */}
          <div className="fixed inset-x-0 bottom-0 z-20 border-t border-border bg-background/90 backdrop-blur">
            <div className="mx-auto flex max-w-3xl gap-3 px-4 py-3 sm:px-6">
              {!published && <button
                type="button"
                onClick={() => void save(false)}
                disabled={!!busy}
                data-testid="button-save-draft"
                className={cn(btn({ variant: 'outline', size: 'lg' }), 'flex-1 sm:flex-none sm:px-6')}
              >
                {busy === 'draft' && <Spinner />}
                حفظ كمسودة
              </button>}
              <button
                type="submit"
                disabled={!!busy}
                data-testid="button-publish"
                className={cn(btn({ size: 'lg' }), 'flex-1')}
              >
                {busy === 'publish' && <Spinner />}
                {published ? 'حفظ التعديلات' : 'نشر'}
              </button>
            </div>
          </div>
        </form>
      </div>

    </PageShell>
  );
}

function Field({ label, htmlFor, error, hint, children }: { label: string; htmlFor: string; error?: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-2">
      <label htmlFor={htmlFor} className="text-sm font-medium text-foreground/90">{label}</label>
      {children}
      {(error || hint) && (
        <p data-testid={error ? `error-${htmlFor}` : undefined} className={cn('text-xs', error ? 'text-status-red' : 'text-muted-foreground')}>
          {error || hint}
        </p>
      )}
    </div>
  );
}

function Spinner() {
  return <span className="h-4 w-4 animate-spin rounded-full border-2 border-current/40 border-t-current" />;
}
