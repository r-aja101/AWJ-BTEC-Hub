import { useEffect, useMemo, useState } from 'react';
import { Link, Redirect, useParams } from 'wouter';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, CalendarClock, CheckCircle2, ChevronDown, Clock, HelpCircle, Lock, RefreshCw, RotateCcw, Users } from 'lucide-react';
import { AppHeader, PageShell, STATUS_CLASSES, StatusBadge } from '@/components/shared';
import { AssignmentView } from '@/components/assignment/AssignmentView';
import { PrecheckDialog } from '@/components/submission/PrecheckDialog';
import { precheck, type PrecheckResult } from '@/lib/precheck';
import { SubmittedFiles } from '@/components/submission/SubmittedFiles';
import { MyResultCard } from '@/components/grading/MyResultCard';
import { StudentActivity } from '@/components/activity/StudentActivity';
import { fetchMyResults, RESULT_LABEL, RESULT_TONE } from '@/lib/grading';
import { UploadZone } from '@/components/submission/UploadZone';
import { useUploads } from '@/components/submission/useUploads';
import { useAuth } from '@/contexts/auth';
import { useToast } from '@/hooks/use-toast';
import { supabase } from '@/lib/supabase';
import { homePathFor, isActive } from '@/lib/auth';
import { ASSIGNMENT_FULL_SELECT, formatDue, sortAssignment, type AssignmentFull } from '@/lib/assignments';
import { fetchMyNotifications, type AppNotification } from '@/lib/notifications';
import type { MyClass } from '@/lib/classes';
import { fetchSubmissions, formatShort, studentStatus, submitErrorMessage, type Submission } from '@/lib/submissions';
import { cn } from '@/lib/utils';
import { ErrorState, LoadingBlock, btn } from '@/components/shared/kit';
import { DeclarationCheck } from '@/components/shared/DeclarationCheck';
import { STUDENT_DECLARATION } from '@/lib/pearson';
import {
  markSubmissionSimilarityFailed,
  processSubmissionSimilarity,
  processSubmissionSimilarityFast,
} from '@/lib/similarity';

type Full = AssignmentFull & { classes: { name: string } | null };

/** Student assignment page (/s/assignments/:id): open → upload → submit, with versions. */
export default function StudentAssignment() {
  const { id } = useParams<{ id: string }>();
  const { profile } = useAuth();

  const assignment = useQuery({
    queryKey: ['assignment', id],
    queryFn: async () => {
      const { data, error } = await supabase!.from('assignments').select(`${ASSIGNMENT_FULL_SELECT}, classes(name)`).eq('id', id).maybeSingle();
      if (error) throw error;
      return data ? (sortAssignment(data as unknown as AssignmentFull) as Full) : null;
    },
  });
  const subs = useQuery({ queryKey: ['submissions', id], queryFn: () => fetchSubmissions(id), refetchInterval: 30_000 });
  const myClasses = useQuery({
    queryKey: ['my-classes-student', profile?.id],
    enabled: !!profile?.id,
    queryFn: async () => {
      const { data, error } = await supabase!.rpc('my_classes');
      if (error) throw error;
      return (data ?? []) as MyClass[];
    },
  });

  // Own (or own group's) extension, if the teacher extended the deadline.
  const extension = useQuery({
    queryKey: ['my-extension', id],
    queryFn: async () => {
      const { data, error } = await supabase!.from('deadline_extensions').select('due_at').eq('assignment_id', id).maybeSingle();
      if (error) throw error;
      return (data?.due_at as string | undefined) ?? null;
    },
    refetchInterval: 30_000,
  });
  const questions = useQuery({
    queryKey: ['assignment-questions', id, profile?.id],
    enabled: !!profile?.id,
    queryFn: async () => (await fetchMyNotifications(profile!.id, id)).filter((n) => n.kind === 'question'),
  });

  // Radar "not opened" rule: record that the student opened this assignment.
  useEffect(() => {
    if (assignment.data?.status === 'published') void supabase!.rpc('mark_assignment_opened', { p_assignment: id });
  }, [assignment.data?.status, id]);

  if (profile && !(isActive(profile) && profile.role === 'student')) return <Redirect to={homePathFor(profile)} replace />;
  if (assignment.isSuccess && !assignment.data) return <Redirect to="/s/join" replace />;

  const a = assignment.data;
  const ready = a && subs.isSuccess && myClasses.isSuccess && extension.isSuccess && profile;

  return (
    <PageShell width="default">
      <AppHeader />
      <div className="mx-auto max-w-3xl pb-44">
        <div className="mt-10 animate-rise">
          <Link href="/s/join" data-testid="link-back" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
            <ArrowRight className="h-4 w-4" />
            واجباتي
          </Link>
          {a ? (
            <>
              <h1 data-testid="text-assignment-title" dir="auto" className="mt-3 break-words font-display text-2xl font-bold sm:text-3xl">{a.title}</h1>
              {a.classes && <p className="mt-1 text-muted-foreground">{a.classes.name}</p>}
            </>
          ) : (
            <div className="mt-3 h-9 w-64 animate-pulse rounded-lg bg-card" />
          )}
        </div>
        {assignment.isError || subs.isError ? (
          <ErrorState className="mt-8" message="تعذّر تحميل الواجب." onRetry={() => { void assignment.refetch(); void subs.refetch(); }} />
        ) : ready && a.kind === 'activity' ? (
          <StudentActivity
            a={extension.data ? { ...a, due_at: extension.data } : a}
            taskId={a.tasks[0]?.id ?? null}
            userId={profile!.id}
            submissions={subs.data}
          />
        ) : ready ? (
          <Workspace
            key={a.id}
            a={extension.data ? { ...a, due_at: extension.data } : a}
            extended={!!extension.data}
            teacherQuestions={questions.data ?? []}
            userId={profile.id}
            submissions={subs.data}
            groupName={myClasses.data.find((c) => c.class_id === a.class_id)?.group_name ?? null}
          />
        ) : (
          <LoadingBlock className="mt-8" height="h-72" />
        )}
      </div>
    </PageShell>
  );
}

function Workspace({
  a,
  extended,
  teacherQuestions,
  userId,
  submissions,
  groupName,
}: {
  a: Full;
  extended: boolean;
  teacherQuestions: AppNotification[];
  userId: string;
  submissions: Submission[];
  groupName: string | null;
}) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const uploads = useUploads(userId, a.id);
  const latest = submissions.find((s) => s.is_latest) ?? submissions[0];
  const older = submissions.filter((s) => s.id !== latest?.id);

  const results = useQuery({
    queryKey: ['my-results', a.id, userId],
    queryFn: () => fetchMyResults(a.id),
    refetchInterval: 30_000,
  });
  const myResult = results.data?.[0];

  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(t);
  }, []);
  const pastDue = !!a.due_at && new Date(a.due_at).getTime() <= now;
  const isGroup = a.submission_mode === 'group';
  // Pearson: once a result is sent, only an approved resubmission (until its date) can be submitted.
  const resubUntil = myResult?.resubmit_state === 'open' ? myResult.resubmit_until : null;
  const resubOpen = !!resubUntil && new Date(resubUntil).getTime() > now;
  const canSubmit = results.isSuccess && (myResult ? resubOpen : !pastDue || a.allow_late) && (!isGroup || !!groupName);

  const [composing, setComposing] = useState(() => !latest);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [justSubmitted, setJustSubmitted] = useState<number | null>(null);
  const [report, setReport] = useState<PrecheckResult | null>(null);
  const [precheckUnavailable, setPrecheckUnavailable] = useState(false);
  const [confirmed, setConfirmed] = useState<number[]>([]);
  const [declared, setDeclared] = useState(false);
  const [uploadMode, setUploadMode] = useState<'per-task' | 'all-tasks'>('per-task');
  const [comprehensiveConfirmed, setComprehensiveConfirmed] = useState(false);

  const status =
    myResult?.is_latest
      ? { tone: RESULT_TONE[myResult.result], label: RESULT_LABEL[myResult.result] }
      : a.due_at
        ? studentStatus(a.due_at, a.allow_late, latest, now)
        : null;
  const byTask = useMemo(() => {
    const m = new Map<string, typeof uploads.items>();
    for (const it of uploads.items) m.set(it.taskId, [...(m.get(it.taskId) ?? []), it]);
    return m;
  }, [uploads.items]);

  function startNewVersion() {
    uploads.reset(latest?.files ?? []);
    setAnswers(Object.fromEntries((latest?.answers ?? []).map((x) => [x.question_id, x.answer])));
    setErrors({});
    setJustSubmitted(null);
    setUploadMode(latest?.comprehensive_file_confirmed ? 'all-tasks' : 'per-task');
    setComprehensiveConfirmed(false);
    setComposing(true);
  }

  const readyFiles = () => uploads.items.filter((x) => x.status === 'done' && x.path && x.sha);
  const answerList = () => a.understanding_questions.map((q) => ({ question_id: q.id, answer: (answers[q.id] ?? '').trim() }));
  function chooseUploadMode(mode: 'per-task' | 'all-tasks') {
    if (mode === uploadMode) return;
    if (uploads.items.length > 0) {
      setErrors({ form: 'احذف الملفات الحالية قبل تغيير طريقة التسليم.' });
      return;
    }
    setErrors({});
    setUploadMode(mode);
    setComprehensiveConfirmed(false);
  }

  /** "سلّم": first the pre-submit check (nothing is saved), then the dialog decides. */
  async function check() {
    const errs: Record<string, string> = {};
    if (uploads.items.some((x) => x.status === 'working')) errs.form = 'انتظر حتى يكتمل رفع الملفات';
    const done = readyFiles();
    if (!errs.form && done.length === 0) errs.form = 'ارفع ملفاً واحداً على الأقل';
    if (!errs.form && uploadMode === 'all-tasks' && !comprehensiveConfirmed) errs.form = 'أكّد أن الملف يحتوي على جميع المهام كاملة';
    if (!errs.form && uploadMode === 'all-tasks' && done.length !== 1) errs.form = 'ارفع ملفاً واحداً فقط للمهام كلها';
    setErrors(errs);
    if (Object.keys(errs).length) {
      document.querySelector('[data-error="true"]')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    setBusy(true);
    setReport(null);
    setPrecheckUnavailable(false);
    try {
        const fingerprints = await uploads.similarityData(done);
        const fingerprintsByPath = new Map(fingerprints.map((file) => [file.path, file]));
        const files = done.flatMap((x) => {
          const fingerprint = fingerprintsByPath.get(x.path!);
          const file = {
            path: x.path!,
            file_name: x.name.slice(0, 200),
            extracted_text: fingerprint?.extracted_text ?? x.text ?? null,
            unreadable: fingerprint?.unreadable ?? x.unreadable,
          };
          return uploadMode === 'all-tasks'
            ? a.tasks.map((task, index) => ({ ...file, task_id: task.id, shared_reference: index > 0 }))
            : [{ ...file, task_id: x.taskId }];
        });
      setReport(
        await precheck(
          a.id,
            files,
          answerList(),
        ),
      );
    } catch (e) {
      const failure = e as { code?: string; details?: string; hint?: string; status?: number; message?: string };
      console.error('[AWJ] pre-submit check failed', {
        assignmentId: a.id,
        code: failure.code,
        status: failure.status,
        message: failure.message ?? String(e),
        details: failure.details,
        hint: failure.hint,
      });
      setErrors({});
      setPrecheckUnavailable(true);
    } finally {
      setBusy(false);
    }
  }

  async function submit() {
    const done = readyFiles();
    if (uploadMode === 'all-tasks' && (!comprehensiveConfirmed || done.length !== 1)) {
      setErrors({ form: !comprehensiveConfirmed ? 'أكّد أن الملف يحتوي على جميع المهام كاملة' : 'ارفع ملفاً واحداً فقط للمهام كلها' });
      return;
    }
    setBusy(true);
    try {
      const similarityFiles = await uploads.similarityData(done);
      const fingerprintsByPath = new Map(similarityFiles.map((file) => [file.path, file]));
      const { data, error } = await supabase!.rpc('submit_assignment', {
        p_assignment: a.id,
        p_files: done.map((x) => ({
          task_id: uploadMode === 'all-tasks' ? a.tasks[0].id : x.taskId,
          path: x.path,
          file_name: x.name.slice(0, 200),
          sha256: x.sha,
          extracted_text: fingerprintsByPath.get(x.path!)?.extracted_text ?? x.text ?? null,
          unreadable: fingerprintsByPath.get(x.path!)?.unreadable ?? x.unreadable ?? null,
          dhash: x.dhash ?? null,
        })),
        p_answers: answerList(),
        p_confirmed: confirmed,
        p_declared: declared,
        p_comprehensive_file: uploadMode === 'all-tasks' && comprehensiveConfirmed,
      });
      setReport(null);
      setPrecheckUnavailable(false);
      if (error) {
        console.error('[AWJ] submit_assignment failed', {
          assignmentId: a.id,
          code: error.code,
          message: error.message,
          details: error.details,
        });
        const m = submitErrorMessage(error.message);
        setErrors(m.field ? { [m.field]: m.text } : { form: m.text });
        return;
      }
      const submissionId = (data as { id: string }).id;
      const version = (data as { version: number }).version;
      uploads.clearSimilarityData(done);
      void processSubmissionSimilarityFast(submissionId)
        .catch((cause) => {
          console.warn('[AWJ] fast similarity pass failed; continuing with file fingerprints', {
            submissionId,
            message: cause instanceof Error ? cause.message : String(cause),
          });
          return false;
        })
        .then(async () => {
          await processSubmissionSimilarity(submissionId, similarityFiles);
        })
        .catch(async (cause) => {
          console.error('[AWJ] deferred similarity processing failed; submission is safe', {
            submissionId,
            message: cause instanceof Error ? cause.message : String(cause),
          });
          try {
            await markSubmissionSimilarityFailed(submissionId);
          } catch (markError) {
            console.error('[AWJ] could not save similarity failure status', {
              submissionId,
              message: markError instanceof Error ? markError.message : String(markError),
            });
          }
          toast({
            title: 'تعذّر الفحص',
            description: 'تم التسليم بنجاح، لكن تعذّر فحص التشابه.',
            variant: 'destructive',
          });
        });
      setJustSubmitted(version);
      setConfirmed([]);
      setDeclared(false);
      setComposing(false);
      uploads.reset();
      toast({ title: '✓ وصل للأستاذ' });
      await queryClient.invalidateQueries({ queryKey: ['submissions', a.id] });
      void queryClient.invalidateQueries({ queryKey: ['student-latest'] });
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (cause) {
      console.error('[AWJ] submit_assignment request failed', {
        assignmentId: a.id,
        message: cause instanceof Error ? cause.message : String(cause),
      });
      setReport(null);
      setPrecheckUnavailable(false);
      const m = submitErrorMessage(cause instanceof Error ? cause.message : String(cause));
      setErrors(m.field ? { [m.field]: m.text } : { form: m.text });
    } finally {
      setBusy(false);
    }
  }

  const shownAnswers = latest?.answers ?? [];

  return (
    <div className="mt-6 flex flex-col gap-5">
      {justSubmitted && (
        <section data-testid="card-submit-success" className="flex items-center gap-3 rounded-2xl border border-status-green-border bg-status-green-soft p-4 animate-rise">
          <CheckCircle2 className="h-6 w-6 shrink-0 text-status-green" />
          <span className="font-display text-lg font-semibold" data-version={justSubmitted}>✓ وصل للأستاذ</span>
        </section>
      )}

      <div className="flex flex-wrap items-center gap-2">
        {status && <StatusBadge tone={status.tone} label={status.label} data-testid="badge-my-status" />}
        {isGroup && (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-border px-3 py-1 text-xs text-muted-foreground">
            <Users className="h-3.5 w-3.5" />
            تسليم بالمجموعة{groupName ? ` · ${groupName}` : ''}
          </span>
        )}
      </div>

      {isGroup && !groupName && (
        <Notice tone="yellow" icon={<Users className="h-5 w-5" />}>أنت لست في مجموعة بعد. تواصل مع أستاذك.</Notice>
      )}
      {extended && a.due_at && (
        <Notice tone="green" icon={<CalendarClock className="h-5 w-5" />}>
          مدّد أستاذك موعدك إلى <span className="font-semibold">{formatDue(a.due_at)}</span>
        </Notice>
      )}
      {teacherQuestions.length > 0 && (
        <section data-testid="section-teacher-questions" className="rounded-2xl border border-primary/40 bg-primary/5 p-4 sm:p-5">
          <h3 className="flex items-center gap-2 font-display font-semibold">
            <HelpCircle className="h-5 w-5 text-primary" />
            {teacherQuestions.length > 1 ? 'أسئلة من أستاذك' : 'سؤال من أستاذك'}
          </h3>
          <ul className="mt-3 flex flex-col gap-3">
            {teacherQuestions.map((q) => (
              <li key={q.id} data-testid={`teacher-question-${q.id}`}>
                <p dir="auto" className="whitespace-pre-wrap text-sm">{q.body}</p>
                <span className="text-xs text-muted-foreground">{formatShort(q.created_at)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {resubOpen && (
        <Notice tone="green" icon={<RotateCcw className="h-5 w-5" />}>
          <span data-testid="text-resubmit-allowed">
            مسموح لك بإعادة التسليم حتى <span className="font-semibold">{formatDue(resubUntil!)}</span>
          </span>
        </Notice>
      )}
      {!myResult && pastDue && a.allow_late && (!latest || composing) && (
        <Notice tone="yellow" icon={<Clock className="h-5 w-5" />}>انتهى الموعد، وتسليمك سيُعلَّم متأخراً.</Notice>
      )}
      {!myResult && pastDue && !a.allow_late && (
        <Notice tone="red" icon={<Lock className="h-5 w-5" />}>انتهى موعد التسليم.</Notice>
      )}

      {myResult && !composing && <MyResultCard r={myResult} />}

      {latest && !composing && (
        <section data-testid="card-latest" className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-card-border bg-card p-4">
          <div className="text-sm">
            <div className="font-display text-base font-semibold">
              ما سلّمته
              {latest.is_late && <span className="ms-2 text-xs font-medium text-status-yellow">متأخر</span>}
            </div>
            <div className="mt-0.5 text-muted-foreground">
              {formatShort(latest.submitted_at)}
              {isGroup && ` · سلّمها ${latest.submitter_name}`}
            </div>
          </div>
          {canSubmit && (
            <button
              type="button"
              onClick={startNewVersion}
              data-testid="button-new-version"
              className={btn({ variant: 'soft' })}
            >
              <RefreshCw className="h-4 w-4" />
              سلّم نسخة جديدة
            </button>
          )}
        </section>
      )}

      {composing && canSubmit && a.tasks.length > 1 && (
        <section className="rounded-2xl border border-card-border bg-card p-4 sm:p-5" data-testid="section-upload-mode">
          <h2 className="font-display font-semibold">طريقة رفع الملفات</h2>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" onClick={() => chooseUploadMode('per-task')} className={btn({ variant: uploadMode === 'per-task' ? 'primary' : 'outline' })}>
              ملف لكل مهمة
            </button>
            <button type="button" onClick={() => chooseUploadMode('all-tasks')} className={btn({ variant: uploadMode === 'all-tasks' ? 'primary' : 'outline' })}>
              ملف واحد لكل المهام
            </button>
          </div>
          {uploadMode === 'all-tasks' && (
            <div className="mt-4">
              <p className="mb-2 text-sm text-muted-foreground">ارفع ملفاً واحداً يحتوي على جميع المهام.</p>
              <UploadZone
                taskLetter="all"
                items={uploads.items}
                onAdd={(files) => uploads.add(a.tasks[0].id, files)}
                onRemove={uploads.remove}
                singleFile
              />
              <label className="mt-3 flex items-start gap-2 rounded-xl border border-border bg-background p-3 text-sm">
                <input
                  type="checkbox"
                  checked={comprehensiveConfirmed}
                  onChange={(event) => setComprehensiveConfirmed(event.target.checked)}
                  data-testid="check-comprehensive-file"
                  className="mt-1 h-4 w-4 accent-primary"
                />
                <span>أؤكد أن هذا الملف يحتوي على جميع المهام كاملة (المهمة 1 إلى المهمة {a.tasks.length})</span>
              </label>
            </div>
          )}
        </section>
      )}

      <AssignmentView
        a={a}
        showQuestions={false}
        renderTaskFooter={(t) =>
          composing && canSubmit && uploadMode === 'per-task' ? (
            <UploadZone taskLetter={t.letter} items={byTask.get(t.id) ?? []} onAdd={(files) => uploads.add(t.id, files)} onRemove={uploads.remove} />
          ) : composing && canSubmit ? null : latest ? (
            <div className="mt-4">
              <div className="mb-2 text-xs font-medium text-muted-foreground">ملفاتك</div>
              <SubmittedFiles files={latest.files.filter((f) => f.task_id === t.id || f.covers_all_tasks)} />
            </div>
          ) : null
        }
      />

      {a.understanding_questions.length > 0 && (composing ? canSubmit : !!latest) && (
        <section data-testid="section-questions" className="rounded-2xl border border-card-border bg-card p-4 sm:p-5">
          <h3 className="font-display font-semibold">أسئلة الفهم</h3>
          <div className="mt-4 flex flex-col gap-5">
            {composing
              ? a.understanding_questions.map((q) => {
                  const qid = q.id;
                  const err = errors[`q:${q.position}`];
                  return (
                    <div key={q.position} data-error={err ? 'true' : undefined}>
                      <label htmlFor={`answer-${q.position}`} dir="auto" className="block text-sm font-medium">
                        {q.position}. {q.question}
                      </label>
                      <textarea
                        id={`answer-${q.position}`}
                        value={answers[qid] ?? ''}
                        onChange={(e) => {
                          setAnswers((x) => ({ ...x, [qid]: e.target.value }));
                          setErrors((x) => {
                            const n = { ...x };
                            delete n[`q:${q.position}`];
                            return n;
                          });
                        }}
                        rows={3}
                        maxLength={3000}
                        dir="auto"
                        aria-invalid={!!err}
                        data-testid={`input-answer-${q.position}`}
                        className={cn(
                          'mt-2 w-full resize-y rounded-xl border bg-background p-3 text-sm outline-none focus:border-primary focus:ring-2 focus:ring-primary/25',
                          err ? 'border-status-red' : 'border-input',
                        )}
                      />
                      {err && <p className="mt-1 text-xs text-status-red">{err}</p>}
                    </div>
                  );
                })
              : shownAnswers.map((x) => (
                  <div key={x.question_id}>
                    <div dir="auto" className="text-sm font-medium">{x.position}. {x.question}</div>
                    {x.answer ? (
                      <p dir="auto" className="mt-1 whitespace-pre-wrap text-sm text-muted-foreground">{x.answer}</p>
                    ) : (
                      <p className="mt-1 text-sm text-status-red">لم تُجب</p>
                    )}
                  </div>
                ))}
          </div>
        </section>
      )}

      {older.length > 0 && <PreviousVersions versions={older} showSubmitter={isGroup} />}

      <PrecheckDialog
        report={report}
        unavailable={precheckUnavailable}
        confirmed={confirmed}
        onToggle={(p) => setConfirmed((c) => (c.includes(p) ? c.filter((x) => x !== p) : [...c, p]))}
        onBack={() => { setReport(null); setPrecheckUnavailable(false); setConfirmed([]); }}
        onSubmit={() => void submit()}
        busy={busy}
      />

      {composing && canSubmit && (
        <div className="fixed inset-x-0 bottom-0 z-20 border-t border-border bg-background/90 backdrop-blur">
          <div className="mx-auto max-w-3xl px-4 py-3 sm:px-6">
            {errors.form && (
              <p data-error="true" data-testid="error-submit" className="mb-2 text-center text-sm text-status-red">{errors.form}</p>
            )}
            <DeclarationCheck compact text={STUDENT_DECLARATION} checked={declared} onChange={setDeclared} className="mb-2 py-2" testId="check-student-declaration" />
            {uploadMode === 'all-tasks' && !comprehensiveConfirmed && (
              <p className="mb-2 text-center text-sm text-status-red">أكّد أن الملف يحتوي على جميع المهام قبل التسليم.</p>
            )}
            <div className="flex gap-3">
              {latest && (
                <button
                  type="button"
                  onClick={() => {
                    setComposing(false);
                    setErrors({});
                  }}
                  data-testid="button-cancel-version"
                  className={btn({ variant: 'outline', size: 'xl' })}
                >
                  إلغاء
                </button>
              )}
              <button
                type="button"
                onClick={() => void check()}
                disabled={busy || !declared || (uploadMode === 'all-tasks' && !comprehensiveConfirmed)}
                data-testid="button-submit"
                className={cn(btn({ size: 'xl' }), 'flex-1 font-bold')}
              >
                {busy && <span className="h-5 w-5 animate-spin rounded-full border-2 border-current/40 border-t-current" />}
                سلّم الواجب
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function Notice({ tone, icon, children }: { tone: 'red' | 'yellow' | 'green'; icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className={cn('flex items-center gap-3 rounded-2xl border p-4 text-sm', STATUS_CLASSES[tone].border, STATUS_CLASSES[tone].soft)}>
      <span className={STATUS_CLASSES[tone].text}>{icon}</span>
      {children}
    </div>
  );
}

function PreviousVersions({ versions, showSubmitter }: { versions: Submission[]; showSubmitter: boolean }) {
  const [open, setOpen] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);
  return (
    <section className="rounded-2xl border border-card-border bg-card">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        data-testid="button-toggle-versions"
        className="flex w-full items-center justify-between p-4 text-start"
      >
        <span className="font-display font-semibold">النسخ السابقة <span className="text-sm text-muted-foreground">({versions.length})</span></span>
        <ChevronDown className={cn('h-5 w-5 text-muted-foreground transition-transform', open && 'rotate-180')} />
      </button>
      {open && (
        <ul className="border-t border-border">
          {versions.map((v) => (
            <li key={v.id} className="border-b border-border/60 last:border-b-0">
              <button
                type="button"
                onClick={() => setExpanded(expanded === v.id ? null : v.id)}
                data-testid={`row-version-${v.version}`}
                className="flex w-full items-center gap-3 px-4 py-3 text-start text-sm hover:bg-background/40"
              >
                <span dir="ltr" className="font-display font-bold text-primary">v{v.version}</span>
                <span className="flex-1 text-muted-foreground">
                  {formatShort(v.submitted_at)}
                  {showSubmitter && ` · ${v.submitter_name}`}
                </span>
                {v.is_late && <span className="text-xs text-status-yellow">متأخر</span>}
                <span className="text-xs text-muted-foreground">{v.files.length} ملف</span>
              </button>
              {expanded === v.id && (
                <div className="px-4 pb-4">
                  <SubmittedFiles files={v.files} />
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
