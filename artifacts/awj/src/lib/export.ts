import { supabase } from '@/lib/supabase';
import { SUBMISSIONS_BUCKET } from '@/lib/submissions';
import { RESULT_LABEL, type FeedbackResult, type Grade, type Verdict } from '@/lib/grading';

// ---------------------------------------------------------------- data (assignment_export RPC, official work only)

export interface ExportMark {
  criterion_id: string;
  task: string;
  code: string;
  level: 'P' | 'M' | 'D';
  verdict: Verdict | null;
  note: string | null;
}

export interface ExportRow {
  student_id: string;
  name: string;
  group: string | null;
  submission_id: string | null;
  version: number | null;
  submitted_at: string | null;
  is_late: boolean | null;
  is_resubmission: boolean;
  /** Student's authenticity declaration (null: none, e.g. older work). */
  declared_at: string | null;
  marks: ExportMark[];
  /** From the current verdicts; null when nothing is marked yet, or not yet approved by internal verification. */
  grade: Grade | null;
  /** 019: a grade exists but internal verification has not approved it yet (hidden until then). */
  grade_pending?: boolean;
  feedback: { grade: Grade; result: FeedbackResult; body: string; sent_at: string; teacher_declared_at: string | null } | null;
  files: { path: string; file_name: string; task: string; kind: string }[];
}

export interface ExportData {
  title: string;
  class_name: string;
  mode: 'individual' | 'group';
  due_at: string;
  criteria: { id: string; task: string; code: string; level: 'P' | 'M' | 'D' }[];
  rows: ExportRow[];
  /** 019: when internal verification approved the grades (null: not yet). */
  grades_approved_at: string | null;
  /** 019: school policy; off = grades exported without approval. */
  iv_required: boolean;
}

export async function fetchExport(assignmentId: string): Promise<ExportData> {
  const { data, error } = await supabase!.rpc('assignment_export', { p_assignment: assignmentId });
  if (error) throw error;
  return data as ExportData;
}

// ---------------------------------------------------------------- helpers

const VERDICT_CELL: Record<Verdict, string> = { met: '✅ تحقق', partial: '⚠️ ناقص', not_met: '❌ لم يتحقق' };
const verdictCell = (r: ExportRow, criterionId: string) => {
  const v = r.marks.find((m) => m.criterion_id === criterionId)?.verdict;
  return v ? VERDICT_CELL[v] : '';
};

const ammanTime = (iso: string) =>
  new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Amman', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
  }).format(new Date(iso)).replace(',', '');

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Amman' }).format(new Date());

const safe = (s: string) => s.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);

export function feedbackStatus(r: ExportRow): string {
  if (!r.submission_id) return 'لم يسلّم';
  if (r.feedback) return `أُرسلت — ${RESULT_LABEL[r.feedback.result]}`;
  return 'لم تُرسل بعد';
}

/** Authenticity declarations (Pearson): when each one was given. */
export const studentDeclaration = (r: ExportRow) => (!r.submission_id ? '' : r.declared_at ? `أقرّ ${ammanTime(r.declared_at)}` : 'لا يوجد');
export const teacherDeclaration = (r: ExportRow) =>
  !r.feedback ? '' : r.feedback.teacher_declared_at ? `أكّد ${ammanTime(r.feedback.teacher_declared_at)}` : 'لا يوجد';

async function writeBook(sheetName: string, aoa: (string | number | null)[][], widths: number[], file: string,
                         links: { r: number; c: number; url: string }[] = []) {
  const XLSX = await import('xlsx');
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws['!cols'] = widths.map((wch) => ({ wch }));
  for (const l of links) {
    const ref = XLSX.utils.encode_cell({ r: l.r, c: l.c });
    if (ws[ref]) ws[ref].l = { Target: l.url, Tooltip: 'فتح الملف' };
  }
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, sheetName);
  wb.Workbook = { Views: [{ RTL: true }] };
  XLSX.writeFile(wb, file, { compression: true });
}

// ---------------------------------------------------------------- "📥 تصدير Excel": one row per student

export async function exportAssignment(d: ExportData) {
  const crit = d.criteria.map((c) => c.code);
  const head = ['الطالب', 'المجموعة', 'آخر نسخة', 'وقت التسليم', 'متأخر', 'إعادة تسليم', ...crit, 'التقدير النهائي', 'حالة التغذية الراجعة',
    'إقرار الطالب بالأصالة', 'تأكيد المعلم للأصالة'];
  const rows = d.rows.map((r) => [
    r.name,
    r.group ?? '',
    r.version ?? '',
    r.submitted_at ? ammanTime(r.submitted_at) : 'لم يسلّم',
    r.submission_id ? (r.is_late ? 'نعم' : 'لا') : '',
    r.submission_id ? (r.is_resubmission ? 'نعم' : 'لا') : '',
    ...d.criteria.map((c) => verdictCell(r, c.id)),
    r.grade ?? (r.grade_pending ? 'بانتظار الاعتماد' : ''),
    feedbackStatus(r),
    studentDeclaration(r),
    teacherDeclaration(r),
  ]);
  await writeBook('النتائج', [head, ...rows], [24, 16, 9, 18, 8, 10, ...crit.map(() => 13), 14, 22, 22, 22],
    `${safe(d.title)} - ${safe(d.class_name)} - ${today()}.xlsx`);
}
