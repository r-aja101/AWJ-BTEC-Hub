import { supabase } from '@/lib/supabase';
import type { Grade } from '@/lib/grading';
import { KIND_LABELS, type FileKind } from '@/lib/submissions';

/** One owner (student, or group in group mode) on the teacher's assignment page; latest version only. */
export interface BoardRow {
  owner_id: string;
  name: string;
  is_group: boolean;
  members: number;
  due_at: string;
  submission_id: string | null;
  version: number | null;
  submitted_at: string | null;
  is_late: boolean | null;
  source: 'web' | 'qr' | null;
  is_resubmission: boolean;
  sent: boolean;
  files: number;
  file: { file_name: string; kind: FileKind; task: string; task_title: string | null } | null;
}

export interface Board {
  class_name: string;
  mode: 'individual' | 'group';
  due_at: string;
  next_due: string | null;
  stats: {
    total: number;
    submitted: number;
    late: number;
    missing_overdue: number;
    waiting: number;
    graded: number;
    on_time_pct: number | null;
    grades: Record<Grade, number>;
  };
  rows: BoardRow[];
}

export const boardKey = (assignmentId: string) => ['assignment-board', assignmentId];

export async function fetchBoard(assignmentId: string): Promise<Board> {
  const { data, error } = await supabase!.rpc('assignment_board', { p_assignment: assignmentId });
  if (error) throw error;
  return data as Board;
}

/** Clear name for the submission box: "المجموعة 3 — Task A — صورة الطبق" (+N when more files). */
export function rowTitle(r: BoardRow): string {
  if (!r.file) return r.name;
  const what = r.file.task_title || KIND_LABELS[r.file.kind] || r.file.file_name;
  return `${r.name} — Task ${r.file.task} — ${what}`;
}

export const SOURCE_LABEL = { web: 'المنصة', qr: '📱 امسح وسلّم' } as const;

const rtf = new Intl.RelativeTimeFormat('ar', { numeric: 'auto' });

/** "الموعد بعد 10 دقائق" / "بعد يومين" — the nearest due date still ahead; "انتهى الموعد" otherwise. */
export function dueLabel(nextDue: string | null, now = Date.now()): string {
  if (!nextDue) return 'انتهى الموعد';
  const min = Math.max(1, Math.round((new Date(nextDue).getTime() - now) / 60_000));
  if (min < 60) return `الموعد ${rtf.format(min, 'minute')}`;
  const h = Math.round(min / 60);
  if (h < 24) return `الموعد ${rtf.format(h, 'hour')}`;
  return `الموعد ${rtf.format(Math.round(h / 24), 'day')}`;
}

/** Arabic count of owners: "6 مجموعات" / "24 طالباً". */
export function ownersLabel(n: number, group: boolean): string {
  if (group) return n === 1 ? 'مجموعة واحدة' : n === 2 ? 'مجموعتان' : n <= 10 ? `${n} مجموعات` : `${n} مجموعة`;
  return n === 1 ? 'طالب واحد' : n === 2 ? 'طالبان' : n <= 10 ? `${n} طلاب` : `${n} طالباً`;
}

/** Only the time ("10:42 ص") for today, else a short date. */
export function timeLabel(iso: string, now = new Date()): string {
  const d = new Date(iso);
  const day = (x: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Amman' }).format(x);
  const same = day(d) === day(now);
  return new Intl.DateTimeFormat('ar-JO-u-nu-latn', {
    timeZone: 'Asia/Amman',
    ...(same ? {} : { day: 'numeric', month: 'short' }),
    hour: 'numeric',
    minute: '2-digit',
  }).format(d);
}
