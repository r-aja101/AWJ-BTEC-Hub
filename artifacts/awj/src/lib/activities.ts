import { supabase } from '@/lib/supabase';
import { ammanLocalToIso, isoToAmmanLocal } from '@/lib/assignments';

/** Work type: official BTEC assignment or quick class activity (assignments.kind). */
export type WorkKind = 'official' | 'activity';

export interface ActivityCard {
  submission_id: string;
  student_id: string;
  name: string;
  version: number;
  submitted_at: string;
  is_late: boolean;
  note: string | null;
  source: 'web' | 'qr';
  files: { path: string; kind: string; file_name: string }[];
  ok: boolean;
  comment: string | null;
}

/** activity_board RPC: everything the teacher's live activity page shows. */
export interface ActivityBoard {
  id: string;
  title: string;
  description: string | null;
  due_at: string;
  qr_token: string;
  class_id: string;
  class_name: string;
  total: number;
  submitted: number;
  cards: ActivityCard[];
  missing: { student_id: string; name: string }[];
}

/** Default activity deadline: today 11:59 pm Amman time. */
export function todayDueLocal(): string {
  return `${isoToAmmanLocal(new Date().toISOString()).slice(0, 10)}T23:59`;
}

export async function saveActivity(input: { id: string; classId: string; title: string; description: string; dueLocal: string }) {
  const due = ammanLocalToIso(input.dueLocal);
  const { data, error } = await supabase!.rpc('save_activity', {
    p_id: input.id,
    p_class: input.classId,
    p_title: input.title,
    p_description: input.description,
    p_due: due,
  });
  if (error) throw error;
  return data as string;
}

export async function fetchActivityBoard(id: string): Promise<ActivityBoard> {
  const { data, error } = await supabase!.rpc('activity_board', { p_assignment: id });
  if (error) throw error;
  return data as ActivityBoard;
}

export async function setActivityOk(submission: string, ok: boolean) {
  const { error } = await supabase!.rpc('activity_set_ok', { p_submission: submission, p_ok: ok });
  if (error) throw error;
}

export async function commentActivity(submission: string, comment: string) {
  const { error } = await supabase!.rpc('activity_comment', { p_submission: submission, p_comment: comment });
  if (error) throw error;
}

export function activityErrorMessage(message: string): string {
  if (message.includes('AWJ_INVALID_TITLE')) return 'اكتب اسماً للنشاط (حرفان على الأقل).';
  if (message.includes('AWJ_INVALID_DESCRIPTION')) return 'الوصف طويل، اختصره.';
  if (message.includes('AWJ_DUE_PAST')) return 'الموعد يجب أن يكون في المستقبل.';
  if (message.includes('AWJ_INVALID_DUE')) return 'اختر موعداً صحيحاً.';
  if (message.includes('AWJ_INVALID_COMMENT')) return 'اكتب التعليق (حتى 500 حرف).';
  if (message.includes('AWJ_FORBIDDEN')) return 'غير مسموح.';
  return 'حدث خطأ، حاول مرة أخرى.';
}
