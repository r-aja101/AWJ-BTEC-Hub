import { supabase } from '@/lib/supabase';

/** What /q/:token shows (from the qr_open RPC). */
export interface QrInfo {
  assignment_id: string;
  title: string;
  /** 'activity' = class activity: one hidden task, optional note. */
  kind: 'official' | 'activity';
  description: string | null;
  class_name: string;
  mode: 'individual' | 'group';
  group_name: string | null;
  due_at: string;
  allow_late: boolean;
  late: boolean;
  /** Set when the QR belongs to one task. */
  task_id: string | null;
  blocked: 'no_group' | 'deadline' | null;
  latest_version: number | null;
  tasks: { id: string; letter: string; title: string | null; files: number }[];
}

export interface QrSubmitResult {
  id: string;
  version: number;
  is_late: boolean;
  task_letter: string;
  carried: number;
}

/** Absolute link printed in the QR code (the token is the only thing in it). */
export function qrLink(token: string) {
  return `${window.location.origin}${import.meta.env.BASE_URL.replace(/\/$/, '')}/q/${token}`;
}

export async function qrOpen(token: string): Promise<QrInfo> {
  const { data, error } = await supabase!.rpc('qr_open', { p_token: token });
  if (error) throw error;
  return data as QrInfo;
}

export async function submitByQr(token: string, task: string, files: { path: string; sha256: string; dhash?: string | null }[], note?: string): Promise<QrSubmitResult> {
  const { data, error } = await supabase!.rpc('submit_by_qr', { p_token: token, p_task: task, p_files: files, p_note: note?.trim() || null });
  if (error) throw error;
  return data as QrSubmitResult;
}

export function qrErrorMessage(message: string): string {
  if (message.includes('AWJ_QR_NOT_FOUND')) return 'هذا الرمز غير صالح أو الواجب لم يُنشر.';
  if (message.includes('AWJ_NOT_STUDENT')) return 'هذه الصفحة للطلاب فقط.';
  if (message.includes('AWJ_NOT_IN_CLASS') || message.includes('AWJ_FORBIDDEN')) return 'أنت لست في هذا الصف.';
  if (message.includes('AWJ_NO_GROUP')) return 'أنت لست في مجموعة، كلّم أستاذك.';
  if (message.includes('AWJ_DEADLINE_PASSED')) return 'انتهى موعد التسليم.';
  if (message.includes('AWJ_TOO_MANY_FILES')) return 'عدد الصور كبير، احذف بعضها.';
  if (message.includes('AWJ_INVALID_FILE') || message.includes('AWJ_FILE_TOO_LARGE')) return 'تعذّر قبول الصورة، صوّرها مرة أخرى.';
  if (message.includes('AWJ_INVALID_NOTE')) return 'التعليق طويل، اختصره.';
  if (message.includes('AWJ_INVALID_TASK')) return 'المهمة غير صحيحة، امسح الرمز مرة أخرى.';
  return 'تعذّر التسليم، تأكد من الإنترنت وحاول مرة أخرى.';
}
