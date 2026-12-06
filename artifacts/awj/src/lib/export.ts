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
  /** From the current verdicts; null when nothing is marked yet. */
  grade: Grade | null;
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
    r.grade ?? '',
    feedbackStatus(r),
    studentDeclaration(r),
    teacherDeclaration(r),
  ]);
  await writeBook('النتائج', [head, ...rows], [24, 16, 9, 18, 8, 10, ...crit.map(() => 13), 14, 22, 22, 22],
    `${safe(d.title)} - ${safe(d.class_name)} - ${today()}.xlsx`);
}

// ---------------------------------------------------------------- "📦 عينة للمقيّم"

const NEXT: Record<Grade, 'P' | 'M' | 'D' | null> = { U: 'P', P: 'M', M: 'D', D: null };

/** One criterion short of the next grade (e.g. P with exactly one Merit criterion not met). */
export function isBorderline(r: ExportRow): boolean {
  if (!r.grade) return false;
  const next = NEXT[r.grade];
  if (!next) return false;
  const missing = r.marks.filter((m) => m.level === next && m.verdict !== 'met').length;
  return missing === 1;
}

/** Auto sample: one student per grade (D, M, P, U) when present, then borderline students, up to 6. */
export function autoSample(rows: ExportRow[]): string[] {
  const graded = rows.filter((r) => r.grade);
  const picked: string[] = [];
  for (const g of ['D', 'M', 'P', 'U'] as Grade[]) {
    const r = graded.find((x) => x.grade === g && isBorderline(x) === false) ?? graded.find((x) => x.grade === g);
    if (r) picked.push(r.student_id);
  }
  for (const r of graded) {
    if (picked.length >= 6) break;
    if (isBorderline(r) && !picked.includes(r.student_id)) picked.push(r.student_id);
  }
  return picked.slice(0, 6);
}

export const SAMPLE_LINK_DAYS = 7;

export async function exportSample(d: ExportData, studentIds: string[]) {
  const rows = d.rows.filter((r) => studentIds.includes(r.student_id));
  const paths = [...new Set(rows.flatMap((r) => r.files.map((f) => f.path)))];
  const urls: Record<string, string> = {};
  if (paths.length) {
    const { data, error } = await supabase!.storage.from(SUBMISSIONS_BUCKET).createSignedUrls(paths, SAMPLE_LINK_DAYS * 86400);
    if (error) throw error;
    for (const x of data ?? []) if (x.path && x.signedUrl) urls[x.path] = x.signedUrl;
  }
  const maxFiles = Math.max(1, ...rows.map((r) => r.files.length));
  const crit = d.criteria.map((c) => c.code);
  const aoa: (string | number | null)[][] = [
    [`عينة للمقيّم — ${d.title} — ${d.class_name}`],
    [`روابط الملفات صالحة ${SAMPLE_LINK_DAYS} أيام فقط (حتى ${ammanTime(new Date(Date.now() + SAMPLE_LINK_DAYS * 86400e3).toISOString())})`],
    [],
    ['الطالب', 'التقدير', ...crit, 'التغذية الراجعة المرسلة', 'إقرار الطالب بالأصالة', 'تأكيد المعلم للأصالة', ...Array.from({ length: maxFiles }, (_, i) => `ملف ${i + 1}`)],
  ];
  const links: { r: number; c: number; url: string }[] = [];
  rows.forEach((r) => {
    const line: (string | number | null)[] = [
      r.name,
      r.grade ?? '',
      ...d.criteria.map((c) => verdictCell(r, c.id)),
      r.feedback?.body ?? 'لم تُرسل بعد',
      studentDeclaration(r),
      teacherDeclaration(r),
    ];
    r.files.forEach((f, i) => {
      const url = urls[f.path];
      line.push(`${f.task}: ${f.file_name}`);
      if (url) links.push({ r: aoa.length, c: 2 + crit.length + 3 + i, url });
    });
    aoa.push(line);
  });
  await writeBook('العينة', aoa, [24, 9, ...crit.map(() => 13), 60, 22, 22, ...Array.from({ length: maxFiles }, () => 28)],
    `عينة المقيم - ${safe(d.title)} - ${safe(d.class_name)} - ${today()}.xlsx`, links);
}
