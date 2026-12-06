import { supabase } from '@/lib/supabase';
import { inferVerb, type CriterionLevel, type CriterionVerb, type TaskRow } from '@/lib/assignments';
import type { StatusTone } from '@/components/shared';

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
export const RESULT_LABEL: Record<FeedbackResult, string> = { graded: 'تم التقييم', needs_revision: 'مطلوب تعديل' };
export const RESULT_TONE: Record<FeedbackResult, StatusTone> = { graded: 'green', needs_revision: 'yellow' };

// ---------------------------------------------------------------- RPC rows

export interface OverviewItem {
  submission_id: string;
  owner_student: string | null;
  owner_group: string | null;
  name: string;
  version: number;
  submitted_at: string;
  is_late: boolean;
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
  feedback: { student_id: string; grade: Grade; result: FeedbackResult; body: string; sent_at: string }[];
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
}

async function call<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase!.rpc(fn, args);
  if (error) throw error;
  return data as T;
}

export const fetchOverview = (assignmentId: string) => call<OverviewItem[]>('grading_overview', { p_assignment: assignmentId });
export const fetchSubmissionGrading = (submissionId: string) => call<SubmissionGrading>('submission_grading', { p_submission: submissionId });
export const fetchBank = () => call<BankComment[]>('my_comment_bank');
export const fetchMyResults = (assignmentId?: string) =>
  call<MyResult[]>('my_results', assignmentId ? { p_assignment: assignmentId } : {});

export const setMark = (submission: string, criterion: string, verdict: Verdict | null, note: string | null, student: string | null = null) =>
  call<void>('set_mark', { p_submission: submission, p_criterion: criterion, p_verdict: verdict, p_note: note, p_student: student });
export const setReviewComments = (submission: string, comments: string[]) =>
  call<void>('set_review_comments', { p_submission: submission, p_comments: comments });
export const deleteBankComment = (id: string) => call<void>('delete_bank_comment', { p_id: id });
export const sendFeedback = (submission: string, body: string, extra: Record<string, string>) =>
  call<{ student_id: string; grade: Grade; result: FeedbackResult }[]>('send_feedback', { p_submission: submission, p_body: body, p_extra: extra });
export const addNoteToMany = (submissions: string[], note: string) => call<number>('add_note_to_many', { p_submissions: submissions, p_note: note });

/** Arabic message for grading RPC errors. */
export function gradingErrorMessage(message: string): string {
  const code = message.match(/AWJ_[A-Z_]+/)?.[0];
  switch (code) {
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
    default:
      return 'تعذّر الحفظ، حاول مرة أخرى';
  }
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

type VerbKey = CriterionVerb | 'none';

const PRAISE: Record<VerbKey, string> = {
  describe: 'وصفت المطلوب بوضوح',
  explain: 'شرحت الأسباب والعلاقات بوضوح',
  analyse: 'حلّلت الموضوع بعمق وربطت الأسباب بالنتائج',
  justify: 'برّرت اختياراتك بأسباب مقنعة',
  evaluate: 'قيّمت العمل بتوازن ووصلت لحكم واضح',
  none: 'أنجزت المطلوب كاملاً',
};

const STARTED: Record<VerbKey, string> = {
  describe: 'وصفت جزءاً من المطلوب',
  explain: 'بدأت الشرح',
  analyse: 'بدأت التحليل',
  justify: 'ذكرت اختيارك',
  evaluate: 'بدأت التقييم',
  none: 'أنجزت جزءاً من المطلوب',
};

const MISSING: Record<VerbKey, string> = {
  describe: 'بعض التفاصيل',
  explain: 'شرح الأسباب',
  analyse: 'الربط بين الأسباب والنتائج',
  justify: 'تبرير اختيارك',
  evaluate: 'حكم واضح في النهاية',
  none: 'إكمال المطلوب',
};

const ACTION: Record<VerbKey, string> = {
  describe: 'صِف كل العناصر المطلوبة بالتفصيل وبالترتيب',
  explain: 'اشرح لماذا وكيف، وليس ماذا فقط، مع مثال',
  analyse: 'حلّل الأسباب والنتائج واربط بينها بأمثلة من عملك',
  justify: 'برّر اختيارك بأسباب واضحة مقارنة بالبدائل',
  evaluate: 'قيّم نقاط القوة والضعف ثم اكتب حكماً واضحاً واقترح تحسينات',
  none: 'أكمل المطلوب في هذا المعيار كاملاً',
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
 * Arabic feedback paragraph from the verdicts: praise (✅) → what is missing (⚠️) → how to
 * reach the rest (❌), then the teacher's notes and bank comments. Unmarked criteria are skipped.
 */
export function composeFeedback(list: GradedCriterion[], comments: string[] = [], notes: string[] = []): string {
  const parts: string[] = [];
  const key = (c: GradedCriterion): VerbKey => c.verb ?? 'none';

  // ✅ met: criteria with the same verb and no note share one sentence
  const met = list.filter((c) => c.verdict === 'met');
  const plain = new Map<VerbKey, string[]>();
  for (const c of met) {
    if (c.note) parts.push(sentence(`أحسنت في ${c.code}، ${PRAISE[key(c)]}: ${c.note}`));
    else plain.set(key(c), [...(plain.get(key(c)) ?? []), c.code]);
  }
  for (const [verb, codes] of plain) parts.push(sentence(`أحسنت في ${joinCodes(codes)}، ${PRAISE[verb]}`));

  // ⚠️ partial
  for (const c of list.filter((x) => x.verdict === 'partial')) {
    const why = c.note ?? MISSING[key(c)];
    parts.push(sentence(`في ${c.code} ${STARTED[key(c)]} لكن ينقصك ${why}`), sentence(ACTION[key(c)]));
  }

  // ❌ not met (P first: those block the grade)
  const notMet = list.filter((x) => x.verdict === 'not_met');
  const order: Record<CriterionLevel, number> = { P: 0, M: 1, D: 2 };
  for (const c of [...notMet].sort((x, y) => order[x.level] - order[y.level])) {
    const note = c.note ? ` (${c.note})` : '';
    parts.push(
      c.level === 'P'
        ? sentence(`${c.code} لم يتحقق بعد${note}: ${ACTION[key(c)]}`)
        : sentence(`لتحقيق ${c.code}${note} ${ACTION[key(c)]}`),
    );
  }

  for (const t of [...comments, ...notes]) parts.push(sentence(t));
  return parts.join(' ');
}

/** Extra paragraph for a group member whose verdicts were changed (only the changed criteria). */
export function composeOverride(list: GradedCriterion[]): string {
  if (list.length === 0) return '';
  return `ملاحظة خاصة بك: ${composeFeedback(list)}`;
}

export const GRADE_LABEL: Record<Grade, string> = { U: 'لم ينجح', P: 'Pass', M: 'Merit', D: 'Distinction' };
