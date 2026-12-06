import { supabase } from '@/lib/supabase';
import { formatDue, timeLeft } from '@/lib/assignments';

export type RadarColor = 'red' | 'yellow' | 'green' | 'none';
export type RadarReason =
  | 'due'
  | 'no_answer'
  | 'not_opened'
  | 'similar'
  | 'late'
  | 'missing_task'
  | 'not_met'
  | 'partial'
  | 'awaiting_grade'
  | 'complete'
  | 'pending';

/** One owner (student or group) × one current assignment, coloured by class_radar() in the DB. */
export interface RadarRow {
  assignment_id: string;
  title: string;
  mode: 'individual' | 'group';
  owner_student: string | null;
  owner_group: string | null;
  name: string;
  members: string | null;
  color: RadarColor;
  reason: RadarReason;
  due_at: string;
  extended: boolean;
  submitted_at: string | null;
  version: number | null;
  missing_tasks: string[];
  last_opened: string | null;
  waiting_grade: boolean;
  /** Open similarity pair with the highest percentage (milestone 10; missing in older snapshots). */
  similar?: { pair: string; score: number; kind: 'identical' | 'text' | 'image'; with: string } | null;
}

export interface RadarAssignment {
  id: string;
  title: string;
  due_at: string;
  mode: 'individual' | 'group';
  total: number;
  submitted: number;
  waiting_grade: number;
}

/** Class activity: only a "سلّم X من Y" line, never colours (migration 013). */
export interface RadarActivity {
  id: string;
  title: string;
  due_at: string;
  today: boolean;
  total: number;
  submitted: number;
}

export interface Radar {
  now: string;
  rows: RadarRow[];
  assignments: RadarAssignment[];
  /** Missing in landing snapshots taken before migration 013. */
  activities?: RadarActivity[];
}

export interface RecentSubmission {
  id: string;
  assignment_id: string;
  title: string;
  version: number;
  is_late: boolean;
  submitted_at: string;
  submitter_name: string;
  group_name: string | null;
  source: 'web' | 'qr';
}

export async function fetchRadar(classId: string): Promise<Radar> {
  const { data, error } = await supabase!.rpc('class_radar', { p_class: classId });
  if (error) throw error;
  return data as Radar;
}

export async function fetchRecent(classId: string): Promise<RecentSubmission[]> {
  const { data, error } = await supabase!.rpc('class_recent_submissions', { p_class: classId, p_limit: 10 });
  if (error) throw error;
  return (data ?? []) as RecentSubmission[];
}

export const rowKey = (r: RadarRow) => `${r.assignment_id}:${r.owner_student ?? r.owner_group}`;

/** Target arguments for remind_owner / ask_owner / extend_deadline. */
export const rowTarget = (r: RadarRow) => (r.owner_group ? { p_group: r.owner_group } : { p_student: r.owner_student });

function daysAgo(iso: string, now: number) {
  return Math.max(1, Math.floor((now - new Date(iso).getTime()) / 86400e3));
}

/** Short Arabic reason for a radar row ("لم يسلّم — باقي يوم"). */
export function reasonText(r: RadarRow, now = Date.now()): string {
  switch (r.reason) {
    case 'due': {
      const left = timeLeft(r.due_at, now);
      return left.past ? 'لم يسلّم — انتهى الموعد' : `لم يسلّم — ${left.text}`;
    }
    case 'no_answer':
      return 'سلّم بدون جواب سؤال الفهم';
    case 'not_opened':
      return r.last_opened ? `لم يفتح الواجب منذ ${daysAgo(r.last_opened, now)} أيام` : 'لم يفتح الواجب أبداً';
    case 'similar':
      return r.similar ? `تشابه مع ${r.similar.with} — ${r.similar.score}%` : 'تشابه مع تسليم آخر';
    case 'late':
      return 'سلّم متأخراً';
    case 'missing_task':
      return `ناقص ملف المهمة ${r.missing_tasks.join(' و ')}`;
    case 'not_met':
      return 'التقييم يتضمن معياراً ❌';
    case 'partial':
      return 'التقييم يتضمن معياراً ⚠️';
    case 'awaiting_grade':
      return 'سلّم ولم يُقيَّم بعد';
    case 'complete':
      return 'قُيّم ✅';
    default:
      return `لم يسلّم بعد — ${timeLeft(r.due_at, now).text}`;
  }
}

export function studentLink(assignmentId: string) {
  return `${window.location.origin}${import.meta.env.BASE_URL}s/assignments/${assignmentId}`;
}

/** Ready WhatsApp text for a reminder. */
export function reminderText(r: RadarRow, message: string) {
  const left = timeLeft(r.due_at);
  return [
    message.trim() || `تذكير بواجب «${r.title}»`,
    `الموعد: ${formatDue(r.due_at)}${left.past ? '' : ` (${left.text})`}`,
    studentLink(r.assignment_id),
  ].join('\n');
}

/** Arabic message for radar action errors. */
export function radarErrorMessage(message: string | undefined): string {
  const code = message?.match(/AWJ_[A-Z_]+/)?.[0];
  switch (code) {
    case 'AWJ_INVALID_DUE':
      return 'الموعد الجديد يجب أن يكون في المستقبل وبعد الموعد الأصلي';
    case 'AWJ_INVALID_QUESTION':
      return 'اكتب سؤالاً (من 2 إلى 500 حرف)';
    case 'AWJ_EMPTY_GROUP':
      return 'المجموعة فارغة';
    case 'AWJ_INVALID_TARGET':
      return 'هذا الطالب لم يعد في الصف';
    default:
      return 'تعذّر الإرسال، حاول مرة أخرى';
  }
}

/** Big numbers count each student (or group) once, with the worst colour they have. */
export function worstPerOwner(rows: RadarRow[]): Record<'red' | 'yellow' | 'green', number> {
  const rank = { red: 3, yellow: 2, green: 1, none: 0 } as const;
  const worst = new Map<string, RadarRow['color']>();
  for (const r of rows) {
    const k = r.owner_student ?? `g:${r.owner_group}`;
    const prev = worst.get(k);
    if (!prev || rank[r.color] > rank[prev]) worst.set(k, r.color);
  }
  const out = { red: 0, yellow: 0, green: 0 };
  for (const c of worst.values()) if (c !== 'none') out[c]++;
  return out;
}
