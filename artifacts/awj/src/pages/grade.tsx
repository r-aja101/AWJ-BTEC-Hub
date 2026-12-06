import { useMemo, useState } from 'react';
import { Link, Redirect, useLocation, useParams, useSearch } from 'wouter';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, ArrowRight, CheckCircle2, PenLine, RotateCcw, Users } from 'lucide-react';
import { AppHeader, PageShell } from '@/components/shared';
import { IvReturnsBanner } from '@/components/grading/IvReturnsBanner';
import { WorkPanel } from '@/components/grading/WorkPanel';
import { CriteriaPanel, markKey, type MarkMap } from '@/components/grading/CriteriaPanel';
import { CommentBank } from '@/components/grading/CommentBank';
import { FeedbackDialog } from '@/components/grading/FeedbackDialog';
import { GradeLetter } from '@/components/grading/GradeLetter';
import { useAuth } from '@/contexts/auth';
import { useToast } from '@/hooks/use-toast';
import { supabase } from '@/lib/supabase';
import { homePathFor, isActive } from '@/lib/auth';
import { ASSIGNMENT_FULL_SELECT, sortAssignment, type AssignmentFull } from '@/lib/assignments';
import { fetchSubmissions, formatShort, type Submission } from '@/lib/submissions';
import {
  RESULT_LABEL,
  btecGrade,
  composeFeedback,
  composeOverride,
  fetchBank,
  fetchOverview,
  fetchSubmissionGrading,
  flattenCriteria,
  gradingErrorFrom,
  gradingErrorMessage,
  requestResubmission,
  resultOf,
  sendFeedback,
  setMark,
  setReviewComments,
  type BankComment,
  type GradedCriterion,
  type OverviewItem,
  type SubmissionGrading,
  type Verdict,
} from '@/lib/grading';
import { cn } from '@/lib/utils';
import { EmptyState, ErrorState, LoadingBlock, Tag, btn } from '@/components/shared/kit';
import { InfoTip } from '@/components/shared/InfoTip';

/** First unsent submission after the current one (wrapping), never the current one. */
function nextUnsent(items: OverviewItem[], current: string | undefined) {
  const i = items.findIndex((x) => x.submission_id === current);
  const ordered = [...items.slice(i + 1), ...items.slice(0, Math.max(i, 0))];
  return ordered.find((x) => !x.sent && x.submission_id !== current)?.submission_id ?? null;
}

/** Fast grading (/t/assignments/:id/grade?s=<submission>). */
export default function GradePage() {
  const { id } = useParams<{ id: string }>();
  const search = useSearch();
  const [, navigate] = useLocation();
  const { profile } = useAuth();

  const assignment = useQuery({
    queryKey: ['assignment', id],
    queryFn: async () => {
      const { data, error } = await supabase!.from('assignments').select(`${ASSIGNMENT_FULL_SELECT}, classes(name)`).eq('id', id).maybeSingle();
      if (error) throw error;
      return data ? (sortAssignment(data as unknown as AssignmentFull) as AssignmentFull & { classes: { name: string } | null }) : null;
    },
  });
  const overview = useQuery({ queryKey: ['grading-overview', id], queryFn: () => fetchOverview(id) });
  const subs = useQuery({ queryKey: ['submissions', id], queryFn: () => fetchSubmissions(id) });
  const bank = useQuery({ queryKey: ['comment-bank'], queryFn: fetchBank });

  if (profile && !(isActive(profile) && profile.role === 'teacher')) return <Redirect to={homePathFor(profile)} replace />;
  if (assignment.isSuccess && !assignment.data) return <Redirect to="/t" replace />;
  if (assignment.data?.kind === 'activity') return <Redirect to={`/t/activities/${id}`} replace />;

  const a = assignment.data;
  const items = overview.data ?? [];
  const wanted = new URLSearchParams(search).get('s');
  const current = items.find((x) => x.submission_id === wanted) ?? items.find((x) => !x.sent) ?? items[0];
  const sentCount = items.filter((x) => x.sent).length;
  const next = nextUnsent(items, current?.submission_id);
  const submission = subs.data?.find((s) => s.id === current?.submission_id);

  function go(to: string) {
    navigate(`/t/assignments/${id}/grade?s=${to}`, { replace: true });
    window.scrollTo({ top: 0 });
  }

  return (
    <PageShell width="wide" className="pb-32">
      <AppHeader />
      <div className="mt-8 flex flex-wrap items-end justify-between gap-3 animate-rise">
        <div className="min-w-0">
          <Link href={`/t/assignments/${id}`} data-testid="link-back" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
            <ArrowRight className="h-4 w-4" />
            صفحة الواجب
          </Link>
          <h1 data-testid="text-page-title" className="mt-2 font-display text-2xl font-bold sm:text-3xl">صحّح التسليمات</h1>
          {a ? (
            <p dir="auto" data-testid="text-assignment-title" className="mt-1 truncate text-muted-foreground">{a.title}</p>
          ) : (
            <div className="mt-1 h-6 w-56 animate-pulse rounded-lg bg-card" />
          )}
        </div>
        {overview.isSuccess && (
          <div data-testid="text-graded-count" className="rounded-xl border border-card-border bg-card px-4 py-2 font-display text-lg font-bold">
            صحّحت <span className="num text-primary">{sentCount}</span> من <span className="num">{items.length}</span>
          </div>
        )}
      </div>

      <IvReturnsBanner assignmentId={id} onOpen={go} />

      {assignment.isError || overview.isError || subs.isError || bank.isError ? (
        <ErrorState
          className="mt-8"
          onRetry={() => {
            void assignment.refetch();
            void overview.refetch();
            void subs.refetch();
            void bank.refetch();
          }}
        />
      ) : !a || !overview.isSuccess || !subs.isSuccess || !bank.isSuccess ? (
        <LoadingBlock className="mt-8" height="h-96" />
      ) : !current || !submission ? (
        <EmptyState className="mt-8" icon="📭" title="لا توجد تسليمات لهذا الواجب بعد." hint="يظهر هنا كل تسليم جديد جاهزاً للتصحيح." data-testid="empty-grading" />
      ) : (
        <Workspace
          key={current.submission_id}
          a={a}
          item={current}
          submission={submission}
          bank={bank.data}
          nextId={next}
          onNext={() => next && go(next)}
        />
      )}
    </PageShell>
  );
}

function Workspace(props: { a: AssignmentFull; item: OverviewItem; submission: Submission; bank: BankComment[]; nextId: string | null; onNext: () => void }) {
  const g = useQuery({ queryKey: ['grading', props.item.submission_id], queryFn: () => fetchSubmissionGrading(props.item.submission_id) });
  if (g.isError) return <ErrorState className="mt-8" message={gradingErrorMessage(g.error.message)} onRetry={() => void g.refetch()} />;
  if (!g.data) return <LoadingBlock className="mt-8" height="h-96" />;
  return <Grader {...props} data={g.data} />;
}

function Grader({ a, item, submission, bank, nextId, onNext, data }: { a: AssignmentFull; item: OverviewItem; submission: Submission; bank: BankComment[]; nextId: string | null; onNext: () => void; data: SubmissionGrading }) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const sub = item.submission_id;
  const isGroup = !!item.owner_group;
  const criteria = useMemo(() => flattenCriteria(a.tasks), [a.tasks]);
  // resubmission: criteria not achieved last time go on top ("راجع هذه")
  const review = useMemo(() => {
    if (!data.is_resubmission) return null;
    const met = new Set((data.previous ?? []).filter((m) => m.verdict === 'met').map((m) => m.criterion_id));
    return new Set(criteria.filter((c) => !met.has(c.id)).map((c) => c.id));
  }, [data.is_resubmission, data.previous, criteria]);

  const [marks, setMarks] = useState<MarkMap>(() =>
    Object.fromEntries(data.marks.map((m) => [markKey(m.criterion_id, m.student_id), { verdict: m.verdict, note: m.note }])),
  );
  const [comments, setComments] = useState<string[]>(data.comments);
  const [composing, setComposing] = useState(false);
  const [sentNow, setSentNow] = useState<string | null>(null);

  const listFor = (student: string | null): GradedCriterion[] =>
    criteria.map((c) => {
      const b = marks[markKey(c.id)];
      const o = student ? marks[markKey(c.id, student)] : undefined;
      return { ...c, verdict: (o ?? b)?.verdict ?? null, note: o ? (o.note ?? b?.note ?? null) : (b?.note ?? null) };
    });
  const base = listFor(null);
  const grade = btecGrade(base);
  const result = resultOf(base);
  const markedCount = base.filter((c) => c.verdict).length;
  const withOverrides = data.recipients.filter((r) => criteria.some((c) => marks[markKey(c.id, r.id)]));

  function fail(e: unknown) {
    toast({ title: gradingErrorFrom(e), variant: 'destructive' });
    void queryClient.invalidateQueries({ queryKey: ['grading-overview', a.id] });
    void queryClient.invalidateQueries({ queryKey: ['assignment-board', a.id] });
  }

  async function onMark(criterion: string, verdict: Verdict | null, student: string | null = null) {
    const k = markKey(criterion, student);
    const prev = marks[k];
    const note = verdict ? (prev?.note ?? null) : null;
    setMarks((m) => {
      const n = { ...m };
      if (verdict) n[k] = { verdict, note };
      else delete n[k];
      return n;
    });
    try {
      await setMark(sub, criterion, verdict, note, student);
      await queryClient.invalidateQueries({ queryKey: ['radar'] });
    } catch (e) {
      setMarks((m) => {
        const n = { ...m };
        if (prev) n[k] = prev;
        else delete n[k];
        return n;
      });
      fail(e);
    }
  }

  async function onNote(criterion: string, raw: string) {
    const k = markKey(criterion);
    const m = marks[k];
    if (!m) return;
    const note = raw.trim() || null;
    setMarks((x) => ({ ...x, [k]: { ...m, note } }));
    try {
      await setMark(sub, criterion, m.verdict, note);
      await queryClient.invalidateQueries({ queryKey: ['radar'] });
    } catch (e) {
      setMarks((x) => ({ ...x, [k]: m }));
      fail(e);
    }
  }

  async function onComments(next: string[]) {
    const prev = comments;
    setComments(next);
    try {
      await setReviewComments(sub, next);
      void queryClient.invalidateQueries({ queryKey: ['comment-bank'] });
    } catch (e) {
      setComments(prev);
      fail(e);
    }
  }

  const extras = withOverrides.map((r) => {
    const own = listFor(r.id).filter((c) => marks[markKey(c.id, r.id)]);
    return { id: r.id, name: r.name, text: composeOverride(own) };
  });

  async function send(body: string) {
    try {
      const out = await sendFeedback(sub, body, Object.fromEntries(extras.map((x) => [x.id, x.text])));
      setComposing(false);
      setSentNow(RESULT_LABEL[out[0]?.result ?? result]);
      const names = data.recipients.map((r) => r.name);
      toast({ title: `حُفظ الفيدباك لـ ${names.length > 2 ? `${names.length} طلاب` : names.join(' و') || item.name}` });
      void queryClient.invalidateQueries({ queryKey: ['grading-overview', a.id] });
      void queryClient.invalidateQueries({ queryKey: ['assignment-board', a.id] });
      void queryClient.invalidateQueries({ queryKey: ['grading', sub] });
      await queryClient.invalidateQueries({ queryKey: ['radar'] });
      return true;
    } catch (e) {
      fail(e);
      return false;
    }
  }

  const sent = sentNow !== null || data.feedback.length > 0;

  return (
    <>
      <div className="mt-6 flex flex-wrap items-center gap-4 rounded-2xl border border-card-border bg-card p-4 animate-rise">
        <div className="flex items-center gap-1">
          <GradeLetter grade={grade} />
          <InfoTip term="grades" label="التقدير" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <div data-testid="text-owner-name" dir="auto" className="truncate font-display text-xl font-bold">{item.name}</div>
            {data.is_resubmission && <Tag tone="primary" data-testid="badge-resubmission">إعادة تسليم</Tag>}
          </div>
          {isGroup && (
            <div className="mt-0.5 flex items-center gap-1 truncate text-xs text-muted-foreground">
              <Users className="h-3.5 w-3.5 shrink-0" />
              {data.recipients.map((r) => r.name).join('، ')}
            </div>
          )}
          <div className="mt-1 text-xs text-muted-foreground">
            حكمت على <span className="num text-foreground">{markedCount}</span> من <span className="num">{criteria.length}</span> معايير
            {withOverrides.length > 0 && <> · معدّل لـ {withOverrides.map((r) => `${r.name} (${btecGrade(listFor(r.id))})`).join('، ')}</>}
          </div>
        </div>
        {sent && (
          <span data-testid="badge-sent" className="inline-flex items-center gap-1.5 rounded-full border border-status-green-border bg-status-green-soft px-3 py-1 text-xs font-medium text-status-green">
            <CheckCircle2 className="h-3.5 w-3.5" />
            {sentNow ? `أُرسل · ${sentNow}` : 'أُرسل من قبل'}
          </span>
        )}
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
        <section aria-label="شغل الطالب" className="rounded-2xl border border-card-border bg-card p-4 sm:p-5 lg:sticky lg:top-4 lg:max-h-[calc(100dvh-2rem)] lg:overflow-y-auto">
          <WorkPanel a={a} s={submission} isGroup={isGroup} />
        </section>
        <section aria-label="المعايير" className="flex flex-col gap-6 rounded-2xl border border-card-border bg-card p-4 sm:p-5">
          <p className="-mb-3 flex items-center gap-1 text-sm text-muted-foreground">
            احكم على كل معيار: ✅ تحقق · ⚠️ ناقص · ❌ لم يتحقق
            <InfoTip term="verdicts" label="الأحكام" />
          </p>
          <CriteriaPanel tasks={a.tasks} marks={marks} recipients={data.recipients} isGroup={isGroup} onMark={onMark} onNote={onNote} review={review} />
          <CommentBank bank={bank} selected={comments} onChange={(n) => void onComments(n)} />
          {sent && <ResubmitBox data={data} onRequest={() => requestResubmission(sub)} onDone={() => void queryClient.invalidateQueries({ queryKey: ['grading', sub] })} onError={fail} />}
          {data.notes.length > 0 && (
            <div className="text-xs text-muted-foreground">
              ملاحظات مشتركة: <span dir="auto" className="text-foreground">{data.notes.join(' · ')}</span>
            </div>
          )}
        </section>
      </div>

      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-background/90 backdrop-blur">
        <div className="mx-auto flex max-w-7xl items-center gap-3 px-5 py-3 sm:px-8">
          <button
            type="button"
            onClick={() => setComposing(true)}
            disabled={markedCount === 0}
            data-testid="button-write-feedback"
            className={cn(btn({ variant: sent ? 'outline' : 'primary', size: 'lg' }), 'flex-1 sm:flex-none')}
          >
            <PenLine className="h-4 w-4" />
            اكتب الفيدباك
          </button>
          {markedCount === 0 && <span className="hidden text-xs text-muted-foreground sm:inline" data-testid="text-mark-first">احكم على معيار واحد على الأقل</span>}
          <button
            type="button"
            onClick={onNext}
            disabled={!nextId}
            data-testid="button-next"
            className={cn(btn({ variant: sent ? 'primary' : 'outline', size: 'lg' }), 'flex-1 sm:flex-none')}
          >
            {nextId ? 'التالي' : 'لا يوجد غير مصحّح'}
            {nextId && <ArrowLeft className="h-4 w-4" />}
          </button>
        </div>
      </div>

      <FeedbackDialog
        open={composing}
        onOpenChange={setComposing}
        initialBody={composing ? composeFeedback(base, comments, data.notes) : ''}
        extras={extras}
        grade={grade}
        result={result}
        alreadySent={sent}
        unmarked={base.filter((c) => !c.verdict).map((c) => c.code)}
        onSend={send}
      />
    </>
  );
}

/**
 * Pearson resubmission, after the result was sent: the teacher asks, the coordinator (later: lead
 * internal verifier) approves. Once per student per assignment, within 15 working days.
 */
function ResubmitBox({ data, onRequest, onDone, onError }: { data: SubmissionGrading; onRequest: () => Promise<unknown>; onDone: () => void; onError: (e: unknown) => void }) {
  const [busy, setBusy] = useState(false);
  const r = data.resubmission;
  const open = !data.is_resubmission && !r && !!data.resubmit_deadline && new Date(data.resubmit_deadline).getTime() > Date.now();
  if (data.is_resubmission && !r) return null;
  return (
    <section data-testid="section-resubmission" className="rounded-xl border border-border bg-background p-3 text-sm">
      <div className="flex items-center gap-2 font-display font-semibold">
        <RotateCcw className="h-4 w-4 text-primary" />
        إعادة التسليم
      </div>
      {data.is_resubmission ? (
        <p className="mt-1 text-muted-foreground">هذا التسليم هو إعادة التسليم الوحيدة المسموحة.</p>
      ) : r?.status === 'pending' ? (
        <p className="mt-1 text-status-yellow" data-testid="text-resubmit-status">بانتظار موافقة المنسّق · طُلبت {formatShort(r.requested_at)}</p>
      ) : r?.status === 'approved' ? (
        <p className="mt-1 text-status-green" data-testid="text-resubmit-status">
          مسموح حتى {formatShort(r.due_at)} · وافق {r.decided_by_name ?? '—'} {r.decided_at && formatShort(r.decided_at)}
        </p>
      ) : r?.status === 'rejected' ? (
        <p className="mt-1 text-status-red" data-testid="text-resubmit-status">رُفض الطلب · {r.decided_by_name ?? '—'} {r.decided_at && formatShort(r.decided_at)}</p>
      ) : open ? (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await onRequest();
                onDone();
              } catch (e) {
                onError(e);
              } finally {
                setBusy(false);
              }
            }}
            data-testid="button-request-resubmission"
            className={btn({ variant: 'outline', size: 'sm' })}
          >
            السماح بإعادة التسليم
          </button>
          <span className="text-xs text-muted-foreground">مرة واحدة، يوافق عليها المنسّق. آخر موعد للطلب {formatShort(data.resubmit_deadline!)}</span>
        </div>
      ) : (
        <p className="mt-1 text-muted-foreground">انتهت مدة طلب إعادة التسليم (15 يوم عمل).</p>
      )}
    </section>
  );
}
