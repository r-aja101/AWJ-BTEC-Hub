import { supabase } from '@/lib/supabase';
import { timeLeft } from '@/lib/assignments';

/** Kinds of teacher conditions ("شروط الفحص"). */
export type CheckKind = 'confirm' | 'min_files' | 'file_type' | 'min_words';
export type CheckFileType = 'pdf' | 'word' | 'image' | 'powerpoint' | 'video';

export const CHECK_KIND_LABELS: Record<CheckKind, string> = {
  confirm: 'بند تأكيد',
  min_files: 'عدد ملفات',
  file_type: 'نوع ملف',
  min_words: 'حد كلمات',
};

export const FILE_TYPE_LABELS: Record<CheckFileType, string> = {
  pdf: 'ملف PDF',
  word: 'ملف Word',
  image: 'صورة',
  powerpoint: 'ملف PowerPoint',
  video: 'فيديو',
};

/** One line of the report (computed in the DB: check_report()). */
export type CheckItem =
  | { k: 'task'; ok: boolean; letter: string; files: number }
  | { k: 'answer'; ok: boolean; position: number; words: number }
  | { k: 'files'; ok: boolean; broken: string[] }
  | { k: 'rule'; ok: boolean; position: number; type: CheckKind; value: string | null; text: string; actual: number }
  | { k: 'due'; ok: boolean };

export interface CheckReport {
  ok: boolean;
  items: CheckItem[];
  confirmed: number[];
}

export interface PrecheckResult extends CheckReport {
  due_at: string;
  late: boolean;
  allow_late: boolean;
}

export interface PrecheckFile {
  task_id: string;
  path: string;
  file_name: string;
  extracted_text?: string | null;
  unreadable?: boolean;
  shared_reference?: boolean;
}

export async function precheck(assignmentId: string, files: PrecheckFile[], answers: { question_id: string; answer: string }[]): Promise<PrecheckResult> {
  const { data, error } = await supabase!.rpc('precheck_submission', { p_assignment: assignmentId, p_files: files, p_answers: answers });
  if (error) throw error;
  return data as PrecheckResult;
}

export interface CheckLine {
  key: string;
  ok: boolean;
  text: string;
  /** Set for "بند تأكيد": the student ticks it. */
  confirm?: number;
}

/**
 * Human lines for a report. `dueAt` (dialog only) turns the deadline line into "باقي …";
 * a stored report without it says "سُلّم بعد الموعد".
 */
export function checkLines(items: CheckItem[], dueAt?: string, now = Date.now()): CheckLine[] {
  const out: CheckLine[] = [];
  for (const it of items) {
    switch (it.k) {
      case 'task':
        out.push({ key: `task:${it.letter}`, ok: it.ok, text: it.ok ? `Task ${it.letter}: ${it.files} ${it.files === 1 ? 'ملف' : 'ملفات'}` : `Task ${it.letter}: لم ترفع أي ملف` });
        break;
      case 'answer':
        out.push({
          key: `answer:${it.position}`,
          ok: it.ok,
          text: it.ok ? `سؤال الفهم ${it.position}: مُجاب` : it.words === 0 ? `سؤال الفهم ${it.position}: لم تُجب` : `سؤال الفهم ${it.position}: جوابك قصير جداً`,
        });
        break;
      case 'files':
        if (it.ok) out.push({ key: 'files', ok: true, text: 'كل الملفات تُفتح' });
        else it.broken.forEach((name, i) => out.push({ key: `files:${i}`, ok: false, text: `«${name}»: هذا الملف لا يُفتح، تأكد منه` }));
        break;
      case 'rule':
        if (it.type === 'confirm') out.push({ key: `rule:${it.position}`, ok: it.ok, text: it.text, confirm: it.position });
        else if (it.type === 'min_files') out.push({ key: `rule:${it.position}`, ok: it.ok, text: `عدد الملفات: ${it.actual} من ${it.value} على الأقل` });
        else if (it.type === 'file_type') {
          const label = FILE_TYPE_LABELS[it.value as CheckFileType] ?? it.value;
          out.push({ key: `rule:${it.position}`, ok: it.ok, text: it.ok ? `${label}: موجود` : `مطلوب ${label} واحد على الأقل` });
        } else out.push({ key: `rule:${it.position}`, ok: it.ok, text: `عدد الكلمات في ملفات PDF/Word: ${it.actual} من ${it.value}` });
        break;
      case 'due':
        out.push({
          key: 'due',
          ok: it.ok,
          text: it.ok ? (dueAt ? timeLeft(dueAt, now).text : 'سُلّم في الموعد') : dueAt ? 'الموعد انتهى، تسليمك سيُعلَّم متأخراً' : 'سُلّم بعد الموعد',
        });
        break;
    }
  }
  return out;
}

/** The ⚠️ lines of a saved report (teacher hover). Empty when the report is clean or missing. */
export function reportWarnings(report: CheckReport | null | undefined): string[] {
  if (!report || report.ok) return [];
  return checkLines(report.items).filter((l) => !l.ok).map((l) => l.text);
}
