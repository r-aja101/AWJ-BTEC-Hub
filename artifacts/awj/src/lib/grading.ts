import { supabase } from '@/lib/supabase';
import { inferVerb, type CriterionLevel, type CriterionVerb, type TaskRow } from '@/lib/assignments';
import type { StatusTone } from '@/components/shared';
import { cleanUserText } from '@/lib/text';

export type Verdict = 'met' | 'partial' | 'not_met';
export type Grade = 'U' | 'P' | 'M' | 'D';
export type FeedbackResult = 'graded' | 'needs_revision';

export const VERDICTS: { value: Verdict; label: string; icon: string; tone: StatusTone }[] = [
  { value: 'met', label: 'تحقق', icon: '✅', tone: 'green' },
  { value: 'partial', label: 'ناقص', icon: '⚠️', tone: 'yellow' },
  { value: 'not_met', label: 'لم يتحقق', icon: '❌', tone: 'red' },
];
export const VERDICT_TONE: Record<Verdict, StatusTone> = { met: 'green', partial: 'yellow', not_met: 'red' };
export const VERDICT_LABEL: Record<Verdict, string> = { met: 'تحقق', partial: 'ناقص', not_met: 'لم يتحقق' };
/** Pearson: after assessment the status is only "تم التقييم" (no "needs revision" wording). */
export const RESULT_LABEL: Record<FeedbackResult, string> = { graded: 'تم التقييم', needs_revision: 'تم التقييم' };
export const RESULT_TONE: Record<FeedbackResult, StatusTone> = { graded: 'green', needs_revision: 'green' };

// ---------------------------------------------------------------- RPC rows

export interface OverviewItem {
  submission_id: string;
  owner_student: string | null;
  owner_group: string | null;
  name: string;
  version: number;
  submitted_at: string;
  is_late: boolean;
  is_resubmission: boolean;
  marked: number;
  sent: boolean;
  sent_at: string | null;
  results: { student_id: string; grade: Grade; result: FeedbackResult }[];
}

export interface MarkRow {
  criterion_id: string;
  student_id: string | null;
  verdict: Verdict;
  note: string | null;
}

export interface SubmissionGrading {
  submission_id: string;
  recipients: { id: string; name: string }[];
  marks: MarkRow[];
  comments: string[];
  notes: string[];
  feedback: { student_id: string; grade: Grade; result: FeedbackResult; body: string; sent_at: string; teacher_declared_at: string | null }[];
  declared_at: string | null;
  is_resubmission: boolean;
  /** Verdicts of the last assessed version (only on a resubmission). */
  previous: { criterion_id: string; verdict: Verdict }[] | null;
  resubmission: Resubmission | null;
  /** Last moment a resubmission can be requested (15 working days after the result). */
  resubmit_deadline: string | null;
}

export interface Resubmission {
  status: 'pending' | 'approved' | 'rejected';
  due_at: string;
  requested_at: string;
  decided_by_name: string | null;
  decided_at: string | null;
}

export interface BankComment {
  id: string;
  text: string;
  uses: number;
}

/** Snapshot of one criterion inside sent feedback. */
export interface ResultMark {
  criterion_id: string;
  task: string;
  code: string;
  level: CriterionLevel;
  verb: CriterionVerb | null;
  description: string;
  verdict: Verdict | null;
  note: string | null;
}

export interface MyResult {
  assignment_id: string;
  submission_id: string;
  version: number;
  is_latest: boolean;
  grade: Grade;
  result: FeedbackResult;
  marks: ResultMark[];
  body: string;
  sent_at: string;
  /** Approved resubmission due date (null when none). */
  resubmit_until: string | null;
  resubmit_state: 'first' | 'open' | 'graded' | 'used' | 'expired';
}

async function call<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase!.rpc(fn, args);
  if (error) {
    console.error(`[AWJ] ${fn} failed`, {
      code: error.code ?? null,
      message: error.message ?? null,
      details: error.details ?? null,
    });
    throw error;
  }
  return data as T;
}

export const fetchOverview = (assignmentId: string) => call<OverviewItem[]>('grading_overview', { p_assignment: assignmentId });
export const fetchSubmissionGrading = (submissionId: string) => call<SubmissionGrading>('submission_grading', { p_submission: submissionId });
export const fetchBank = () => call<BankComment[]>('my_comment_bank');
export const fetchMyResults = (assignmentId?: string) =>
  call<MyResult[]>('my_results', assignmentId ? { p_assignment: assignmentId } : {});

function scheduleFeedbackEffects(submissions: string[]) {
  void call<number>('process_feedback_effects', { p_submissions: submissions })
    .catch(() => null)
    .then(() => call<number>('process_feedback_samples', { p_submissions: submissions }).catch(() => null));
}

export const setMark = (submission: string, criterion: string, verdict: Verdict | null, note: string | null, student: string | null = null) =>
  call<void>('set_mark', { p_submission: submission, p_criterion: criterion, p_verdict: verdict, p_note: note === null ? null : cleanUserText(note).trim() || null, p_student: student });
export const setReviewComments = (submission: string, comments: string[]) =>
  call<void>('set_review_comments', { p_submission: submission, p_comments: comments.map((text) => cleanUserText(text).trim()).filter(Boolean) });
export const deleteBankComment = (id: string) => call<void>('delete_bank_comment', { p_id: id });
export const sendFeedback = (submission: string, body: string, extra: Record<string, string>) =>
  call<{ student_id: string; grade: Grade; result: FeedbackResult }[]>('send_feedback', {
    p_submission: submission,
    p_body: cleanUserText(body).trim(),
    p_extra: Object.fromEntries(Object.entries(extra).map(([id, text]) => [id, cleanUserText(text).trim()])),
    p_declared: true,
  }).then((result) => {
    scheduleFeedbackEffects([submission]);
    return result;
  });
export const requestResubmission = (submission: string) => call<{ id: string; status: 'pending'; due_at: string }>('request_resubmission', { p_submission: submission });
export const addNoteToMany = (submissions: string[], note: string) =>
  call<number>('add_note_to_many', { p_submissions: submissions, p_note: cleanUserText(note).trim() }).then((count) => {
    scheduleFeedbackEffects(submissions);
    return count;
  });

/** Arabic message for grading RPC errors. */
export function gradingErrorMessage(message: string, code?: string): string {
  if (code === 'PGRST202' || code === 'PGRST203' || /could not find the function|schema cache/i.test(message)) {
    return 'واجهة قاعدة البيانات غير متزامنة مع الصفحة. أعد تحميلها؛ إذا استمر الخطأ فأبلغ الدعم.';
  }
  if (code === '57014') return 'انتهت مهلة الحفظ. حُفظت المحاولة مرة واحدة فقط؛ أعد الإرسال عند جاهزيتك.';
  if (code === '22021' || /invalid byte sequence|unsupported Unicode|UTF-8/i.test(message)) {
    return 'احتوى النص على محارف مخفية غير صالحة. أزلها ثم أعد الإرسال.';
  }
  const awjCode = message.match(/AWJ_[A-Z_]+/)?.[0];
  switch (awjCode) {
    case 'AWJ_NOT_LATEST':
      return 'سلّم الطالب نسخة أحدث، افتحها لتصحيحها';
    case 'AWJ_UNMARKED':
      return 'احكم على معيار واحد على الأقل';
    case 'AWJ_INVALID_FEEDBACK':
      return 'الفيدباك فارغ أو طويل جداً';
    case 'AWJ_INVALID_NOTE':
      return 'الملاحظة فارغة أو طويلة جداً';
    case 'AWJ_EMPTY_GROUP':
      return 'لا يوجد طلاب في هذه المجموعة الآن';
    case 'AWJ_FORBIDDEN':
      return 'لا تملك صلاحية تصحيح هذا التسليم';
    case 'AWJ_DECLARATION_REQUIRED':
      return 'أكّد أصالة العمل قبل الإرسال';
    case 'AWJ_RESUBMIT_EXISTS':
      return 'طُلبت إعادة التسليم لهذا الطالب من قبل';
    case 'AWJ_RESUBMIT_USED':
      return 'هذه إعادة تسليم، ولا تُسمح إعادة ثانية';
    case 'AWJ_RESUBMIT_EXPIRED':
      return 'مرّت 15 يوم عمل على النتيجة';
    case 'AWJ_NOT_GRADED':
      return 'أرسل النتيجة أولاً';
    default:
      return 'تعذّر الحفظ بسبب خطأ في الخادم. راجع الرسالة في سجل المتصفح قبل إعادة المحاولة.';
  }
}

export function gradingErrorFrom(error: unknown): string {
  const e = error as { message?: string; code?: string } | null;
  return gradingErrorMessage(e?.message ?? String(error ?? ''), e?.code);
}

// ---------------------------------------------------------------- BTEC rule (same as btec_grade() in the DB)

export interface GradedCriterion {
  id: string;
  task: string;
  code: string;
  level: CriterionLevel;
  verb: CriterionVerb | null;
  verdict: Verdict | null;
  note: string | null;
}

export function btecGrade(list: { level: CriterionLevel; verdict: Verdict | null }[]): Grade {
  const notMet = (l: CriterionLevel) => list.some((c) => c.level === l && c.verdict !== 'met');
  const has = (l: CriterionLevel) => list.some((c) => c.level === l);
  if (notMet('P')) return 'U';
  if (!has('M') || notMet('M')) return 'P';
  if (!has('D') || notMet('D')) return 'M';
  return 'D';
}

export function resultOf(list: { verdict: Verdict | null }[]): FeedbackResult {
  return list.some((c) => c.verdict === 'partial' || c.verdict === 'not_met') ? 'needs_revision' : 'graded';
}

/** Criteria of an assignment, in order, with the verb (stored, else guessed from the text). */
export function flattenCriteria(tasks: TaskRow[]) {
  return tasks.flatMap((t) =>
    t.criteria.map((c) => ({ id: c.id, task: t.letter, code: c.code, level: c.level, verb: c.verb ?? inferVerb(c.description), description: c.description })),
  );
}

// ---------------------------------------------------------------- auto feedback (templates)
// Pearson: after assessment, feedback only states what was achieved and why, and what was not
// achieved and why. No imperatives and no advice on how to improve.

type VerbKey = CriterionVerb | 'none';

/** "حققت B.P3 لأنك …" */
const ACHIEVED: Record<VerbKey, string> = {
  describe: 'وصفت المطلوب بوضوح',
  explain: 'شرحت الأسباب والعلاقات بوضوح',
  analyse: 'حلّلت الموضوع وربطت الأسباب بالنتائج',
  justify: 'برّرت اختياراتك بأسباب مقنعة',
  evaluate: 'قيّمت العمل بتوازن ووصلت إلى حكم واضح',
  none: 'أنجزت المطلوب في هذا المعيار',
};

/** "لم يتحقق B.M2 لأن …" */
const NOT_ACHIEVED: Record<VerbKey, string> = {
  describe: 'الوصف لم يغطِّ كل العناصر المطلوبة',
  explain: 'الأسباب لم تُشرح',
  analyse: 'الأسباب لم تُربط بالنتائج',
  justify: 'الاختيار لم يُبرَّر',
  evaluate: 'العمل لم يصل إلى حكم واضح',
  none: 'المطلوب في هذا المعيار غير مكتمل',
};

const sentence = (s: string) => {
  const t = s.trim();
  return t ? (/[.!؟?]$/.test(t) ? t : `${t}.`) : '';
};

function joinCodes(codes: string[]) {
  if (codes.length <= 1) return codes.join('');
  return `${codes.slice(0, -1).join(' و')} و${codes[codes.length - 1]}`;
}

/**
 * Arabic feedback paragraph from the verdicts: achieved (✅) and why, then not achieved (⚠️/❌, P first)
 * and why, then the teacher's notes and bank comments. A criterion's note is the reason. Unmarked
 * criteria are skipped.
 */
export function composeFeedback(list: GradedCriterion[], comments: string[] = [], notes: string[] = []): string {
  const parts: string[] = [];
  const key = (c: GradedCriterion): VerbKey => c.verb ?? 'none';

  // ✅ achieved: criteria with the same verb and no note share one sentence
  const plain = new Map<VerbKey, string[]>();
  for (const c of list.filter((x) => x.verdict === 'met')) {
    if (c.note) parts.push(sentence(`حققت ${c.code}: ${c.note}`));
    else plain.set(key(c), [...(plain.get(key(c)) ?? []), c.code]);
  }
  for (const [verb, codes] of plain) parts.push(sentence(`حققت ${joinCodes(codes)} لأنك ${ACHIEVED[verb]}`));

  // ⚠️ / ❌ not achieved (P first: those decide the grade)
  const order: Record<CriterionLevel, number> = { P: 0, M: 1, D: 2 };
  const missed = list.filter((x) => x.verdict === 'partial' || x.verdict === 'not_met').sort((x, y) => order[x.level] - order[y.level]);
  for (const c of missed) parts.push(sentence(c.note ? `لم يتحقق ${c.code}: ${c.note}` : `لم يتحقق ${c.code} لأن ${NOT_ACHIEVED[key(c)]}`));

  for (const t of [...comments, ...notes]) parts.push(sentence(t));
  return parts.join(' ');
}

/** Extra paragraph for a group member whose verdicts were changed (only the changed criteria). */
export function composeOverride(list: GradedCriterion[]): string {
  if (list.length === 0) return '';
  return `ملاحظة خاصة بك: ${composeFeedback(list)}`;
}

export const GRADE_LABEL: Record<Grade, string> = { U: 'لم ينجح', P: 'Pass', M: 'Merit', D: 'Distinction' };
