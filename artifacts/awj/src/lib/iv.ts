import { supabase } from '@/lib/supabase';
import { SUBMISSIONS_BUCKET, type FileKind } from '@/lib/submissions';
import type { FeedbackResult, Grade, Verdict } from '@/lib/grading';
import type { Profile } from '@/lib/auth';

/**
 * Internal verification (migration 019). Verifier = approved teacher with is_verifier; the coordinator is
 * the lead internal verifier. Every rule (own work, distribution, sample) is enforced in the DB.
 */

export const canVerify = (p: Pick<Profile, 'role' | 'is_verifier'> | null | undefined) =>
  !!p && (p.role === 'coordinator' || (p.role === 'teacher' && !!p.is_verifier));

async function call<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase!.rpc(fn, args);
  if (error) throw error;
  return data as T;
}

export function ivErrorMessage(e: unknown) {
  const m = (e as Error)?.message ?? '';
  if (m.includes('AWJ_NOTE_REQUIRED')) return 'اكتب ملاحظة للأستاذ';
  if (m.includes('AWJ_REASON_REQUIRED')) return 'اكتب السبب والإجراء المطلوب';
  if (m.includes('AWJ_ALREADY_DECIDED')) return 'اتُّخذ قرار من قبل';
  if (m.includes('AWJ_NOT_PENDING')) return 'لم يعد بانتظار التحقق';
  if (m.includes('AWJ_DUE_PAST')) return 'موعد التسليم مضى، اطلب من الأستاذ تعديله';
  if (m.includes('AWJ_INVALID_VERIFIER')) return 'لا يمكن إسنادها لهذا الشخص (صاحب العمل أو ليس مقيّماً)';
  if (m.includes('AWJ_NOT_TEACHER')) return 'المقيّم الداخلي يجب أن يكون أستاذاً معتمداً';
  if (m.includes('AWJ_FORBIDDEN')) return 'ليست لديك صلاحية';
  return 'تعذّر الحفظ، حاول مرة أخرى';
}

/** Load errors: "no permission" for AWJ_FORBIDDEN, otherwise the default ErrorState text. */
export function ivLoadError(e: unknown) {
  return ((e as Error)?.message ?? '').includes('AWJ_FORBIDDEN') ? 'ليست لديك صلاحية لهذه الصفحة' : undefined;
}

// ---------------------------------------------------------------- role audit

export interface RoleAuditRow {
  id: string;
  user: string;
  actor: string | null;
  at: string;
  old: { role: string | null; approval: string; disabled: boolean; is_verifier: boolean };
  new: { role: string | null; approval: string; disabled: boolean; is_verifier: boolean };
}
export const roleAuditKey = (schoolId: string | undefined) => ['role-audit', schoolId] as const;
export const fetchRoleAudit = () => call<RoleAuditRow[]>('role_audit_list');

const ROLE_AR: Record<string, string> = { student: 'طالب', teacher: 'أستاذ', coordinator: 'مدير' };
const APPROVAL_AR: Record<string, string> = { pending: 'بانتظار', approved: 'معتمد', rejected: 'مرفوض' };

export function roleAuditText(r: RoleAuditRow): string {
  const parts: string[] = [];
  if (r.old.approval !== r.new.approval) parts.push(`${APPROVAL_AR[r.old.approval] ?? r.old.approval} ← ${APPROVAL_AR[r.new.approval] ?? r.new.approval}`);
  if (r.old.role !== r.new.role) parts.push(`${ROLE_AR[r.old.role ?? ''] ?? 'بلا دور'} ← ${ROLE_AR[r.new.role ?? ''] ?? 'بلا دور'}`);
  if (r.old.is_verifier !== r.new.is_verifier) parts.push(r.new.is_verifier ? 'أصبح مقيّماً داخلياً' : 'أُلغيت صلاحية التحقق');
  if (r.old.disabled !== r.new.disabled) parts.push(r.new.disabled ? 'عُطّل الحساب' : 'فُعّل الحساب');
  return parts.join(' · ');
}

// ---------------------------------------------------------------- policy

export interface QualityPolicy { iv_required: boolean; sample_pct: number }
export const policyKey = (schoolId: string | undefined) => ['quality-policy', schoolId] as const;
export const fetchPolicy = () => call<QualityPolicy>('quality_policy');
export const savePolicy = (p: QualityPolicy) => call<void>('set_quality_policy', { p_iv_required: p.iv_required, p_sample_pct: p.sample_pct });

// ---------------------------------------------------------------- assignments waiting for approval

export type IvState = 'none' | 'pending' | 'changes' | 'approved';

export interface PendingAssignment {
  id: string;
  title: string;
  class_name: string;
  unit: string | null;
  teacher: string;
  due_at: string | null;
  iv_state: IvState;
  iv_note: string | null;
  requested_at: string | null;
  own: boolean;
}
export const pendingAssignmentsKey = (schoolId: string | undefined) => ['iv-pending', schoolId] as const;
export const fetchPendingAssignments = () => call<PendingAssignment[]>('iv_pending_assignments');

export interface IvCriterion { id: string; code: string; level: 'P' | 'M' | 'D'; verb: string | null; description: string }
export interface IvTask { id: string; letter: string; title: string | null; criteria: IvCriterion[] }

export interface IvAssignment {
  id: string;
  title: string;
  status: 'draft' | 'published';
  iv_state: IvState;
  iv_note: string | null;
  iv_at: string | null;
  iv_by: string | null;
  grades_approved_at: string | null;
  due_at: string | null;
  submission_mode: 'individual' | 'group';
  allow_late: boolean;
  file_path: string | null;
  file_name: string | null;
  class_name: string;
  unit: string | null;
  teacher: string;
  school: string;
  own: boolean;
  tasks: IvTask[];
  questions: string[];
  checklist: string[];
}
export const fetchIvAssignment = (id: string) => call<IvAssignment>('iv_assignment_view', { p_assignment: id });
export const decideAssignment = (id: string, ok: boolean, note: string | null) =>
  call<{ iv_state: IvState }>('iv_decide_assignment', { p_assignment: id, p_ok: ok, p_note: note });

export async function assignmentFileUrl(path: string) {
  const { data, error } = await supabase!.storage.from('assignment-files').createSignedUrl(path, 3600);
  if (error) throw error;
  return data.signedUrl;
}

// ---------------------------------------------------------------- sample

export type SampleStatus = 'open' | 'agreed' | 'disagreed';

export interface SampleItem {
  submission_id: string;
  assignment_id: string;
  assignment: string;
  class_name: string;
  teacher: string;
  teacher_id: string;
  owner: string;
  is_group: boolean;
  version: number;
  grade: Grade | null;
  is_resubmission: boolean;
  reasons: string[];
  status: SampleStatus;
  reason: string | null;
  action: string | null;
  verifier_id: string | null;
  verifier: string | null;
  assigned_at: string | null;
  decided_by: string | null;
  decided_at: string | null;
  closed?: boolean;
}

export const SAMPLE_STATUS: Record<SampleStatus, { tone: 'yellow' | 'green' | 'red'; label: string }> = {
  open: { tone: 'yellow', label: 'بانتظار التحقق' },
  agreed: { tone: 'green', label: 'موافق' },
  disagreed: { tone: 'red', label: 'غير موافق' },
};

/** "grade:D" → "تقدير D", "resubmission" → "إعادة تسليم", … */
export function reasonLabel(r: string) {
  if (r.startsWith('grade:')) return `تقدير ${r.slice(6)}`;
  return ({ resubmission: 'إعادة تسليم', teacher: 'عمل الأستاذ', random: 'عشوائي' } as Record<string, string>)[r] ?? r;
}

export const mySamplesKey = (userId: string | undefined) => ['iv-my-samples', userId] as const;
export const fetchMySamples = () => call<SampleItem[]>('iv_my_samples');

export interface SamplesOverview {
  policy: QualityPolicy;
  items: SampleItem[];
  assignments: { id: string; title: string; class_name: string; teacher_id: string; grades_approved_at: string | null }[];
  unsampled: { id: string; title: string; class_name: string; graded: number }[];
  verifiers: { id: string; name: string; role: 'teacher' | 'coordinator'; open: number }[];
}
export const samplesOverviewKey = (schoolId: string | undefined) => ['iv-overview', schoolId] as const;
export const fetchSamplesOverview = () => call<SamplesOverview>('iv_samples_overview');
export const buildSample = (assignmentId: string) => call<number>('iv_build_sample', { p_assignment: assignmentId });
export const assignSample = (submissionId: string, verifierId: string | null) =>
  call<void>('iv_assign', { p_submission: submissionId, p_verifier: verifierId });
export const autoAssign = (assignmentId: string) => call<number>('iv_auto_assign', { p_assignment: assignmentId });

export interface SampleMark {
  criterion_id: string;
  task: string;
  code: string;
  level: 'P' | 'M' | 'D';
  verb: string | null;
  description: string;
  verdict: Verdict | null;
  note: string | null;
}

export interface SampleView {
  item: SampleItem;
  can_decide: boolean;
  assignment: Pick<IvAssignment, 'id' | 'title' | 'due_at' | 'submission_mode' | 'grades_approved_at' | 'file_path' | 'file_name' | 'class_name' | 'unit' | 'teacher' | 'school' | 'tasks'>;
  submitted_at: string;
  is_late: boolean;
  declared_at: string | null;
  comprehensive_file_confirmed: boolean;
  source: 'web' | 'qr';
  submitter: string | null;
  answers: { question?: string; answer?: string; position?: number }[] | null;
  files: { id: string; path: string; file_name: string; mime: string; kind: FileKind; size_bytes: number; task: string; covers_all_tasks: boolean }[];
  students: {
    student_id: string;
    name: string;
    marks: SampleMark[];
    feedback: { grade: Grade; result: FeedbackResult; body: string; sent_at: string; teacher_declared_at: string | null; sent_by: string | null } | null;
  }[];
  log: { action: string; note: string | null; at: string; actor: string | null }[];
}
export const sampleViewKey = (submissionId: string) => ['iv-sample', submissionId] as const;
export const fetchSampleView = (submissionId: string) => call<SampleView>('iv_sample_view', { p_submission: submissionId });
export const decideSample = (submissionId: string, agree: boolean, reason: string | null, action: string | null) =>
  call<{ status: SampleStatus; grades_approved: boolean }>('iv_decide_sample', {
    p_submission: submissionId, p_agree: agree, p_reason: reason, p_action: action,
  });

export const LOG_LABEL: Record<string, string> = {
  assigned: 'أُسندت للمقيّم',
  agreed: 'أوافق على التقييم',
  disagreed: 'لا أوافق',
  regraded: 'أعاد الأستاذ التقييم',
  sample_built: 'اختيرت العينة',
  grades_approved: 'اعتُمدت التقديرات',
};

// ---------------------------------------------------------------- teacher: what came back

export interface TeacherReturns {
  assignments: { id: string; title: string; class_name: string; iv_state: IvState; iv_note: string | null; iv_at: string | null; iv_by: string | null }[];
  samples: SampleItem[];
}
export const teacherReturnsKey = (userId: string | undefined) => ['iv-returns', userId] as const;
export const fetchTeacherReturns = () => call<TeacherReturns>('iv_teacher_returns');

// ---------------------------------------------------------------- issues

export interface CopyIssue {
  id: string;
  assignment_id: string;
  assignment: string;
  class_name: string;
  teacher: string;
  kind: 'identical' | 'text' | 'image';
  score: number;
  resolved_at: string | null;
  a: string;
  b: string;
  closed: boolean;
  closed_at: string | null;
}
export const issuesKey = (schoolId: string | undefined) => ['iv-issues', schoolId] as const;
export const fetchIssues = () => call<{ grades: SampleItem[]; copies: CopyIssue[] }>('iv_issues');
export const closeCopyCase = (pairId: string) => call<void>('close_copy_case', { p_pair: pairId });

// ---------------------------------------------------------------- "نزّل العينة" (coordinator only)

const safe = (s: string) => s.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
const VERDICT_TXT: Record<Verdict, string> = { met: 'تحقق', partial: 'ناقص', not_met: 'لم يتحقق' };

/** Assessment record of one sampled submission as plain text (inside the ZIP). */
function recordText(v: SampleView): string {
  const lines = [
    `سجل التقييم — ${v.assignment.title}`,
    `المدرسة: ${v.assignment.school} · الصف: ${v.assignment.class_name}${v.assignment.unit ? ` · ${v.assignment.unit}` : ''}`,
    `الأستاذ: ${v.assignment.teacher}`,
    `${v.item.is_group ? 'المجموعة' : 'الطالب'}: ${v.item.owner} · النسخة ${v.item.version}${v.item.is_resubmission ? ' (إعادة تسليم)' : ''}`,
    `وقت التسليم: ${v.submitted_at}${v.is_late ? ' (متأخر)' : ''} · إقرار الأصالة: ${v.declared_at ?? 'لا يوجد'}`,
    `تأكيد الملف الشامل: ${v.comprehensive_file_confirmed ? 'نعم' : 'لا'}`,
    '',
  ];
  for (const s of v.students) {
    lines.push(`— ${s.name}: التقدير ${s.feedback?.grade ?? '—'}`);
    for (const m of s.marks) lines.push(`   ${m.code} (${m.level}): ${m.verdict ? VERDICT_TXT[m.verdict] : '—'}${m.note ? ` — ${m.note}` : ''}`);
    if (s.feedback) {
      lines.push(`   الفيدباك: ${s.feedback.body}`);
      lines.push(`   تأكيد الأستاذ للأصالة: ${s.feedback.teacher_declared_at ?? 'لا يوجد'}`);
    }
    lines.push('');
  }
  lines.push(`قرار التحقق: ${SAMPLE_STATUS[v.item.status].label}${v.item.decided_by ? ` — ${v.item.decided_by}` : ''}${v.item.decided_at ? ` (${v.item.decided_at})` : ''}`);
  if (v.item.reason) lines.push(`السبب: ${v.item.reason}`);
  if (v.item.action) lines.push(`الإجراء المطلوب: ${v.item.action}`);
  lines.push('', 'السجل:');
  for (const l of v.log) lines.push(`   ${l.at} · ${LOG_LABEL[l.action] ?? l.action}${l.actor ? ` · ${l.actor}` : ''}${l.note ? ` · ${l.note}` : ''}`);
  return lines.join('\r\n');
}

/** ZIP of the sample of one assignment: original files as handed in + an assessment record per item. */
export async function downloadSampleZip(assignmentTitle: string, items: SampleItem[], onProgress?: (done: number, total: number) => void) {
  const { default: JSZip } = await import('jszip');
  const zip = new JSZip();
  let done = 0;
  for (const it of items) {
    const v = await fetchSampleView(it.submission_id);
    const dir = zip.folder(safe(`${v.item.owner} - ${v.item.grade ?? 'بدون تقدير'}`))!;
    dir.file('سجل التقييم.txt', '\ufeff' + recordText(v));
    const paths = v.files.map((f) => f.path);
    if (paths.length) {
      const { data, error } = await supabase!.storage.from(SUBMISSIONS_BUCKET).createSignedUrls(paths, 600);
      if (error) throw error;
      const urls = new Map((data ?? []).map((d) => [d.path, d.signedUrl]));
      const used = new Set<string>();
      for (const f of v.files) {
        const url = urls.get(f.path);
        if (!url) continue;
        const res = await fetch(url);
        if (!res.ok) throw new Error(`download ${res.status}`);
        let name = `Task ${f.task} - ${safe(f.file_name)}`;
        for (let i = 2; used.has(name); i++) name = `Task ${f.task} - ${i} - ${safe(f.file_name)}`;
        used.add(name);
        dir.file(name, await res.arrayBuffer());
      }
    }
    onProgress?.(++done, items.length);
  }
  const blob = await zip.generateAsync({ type: 'blob', compression: 'STORE' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `عينة التحقق - ${safe(assignmentTitle)}.zip`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}
