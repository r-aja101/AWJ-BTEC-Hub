import { supabase } from '@/lib/supabase';
import { uploadErrorMessage } from '@/lib/submissions';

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
  /** graded: the result was sent and no resubmission is open (Pearson). */
  blocked: 'no_group' | 'deadline' | 'graded' | null;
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

export async function submitByQr(token: string, task: string, files: { path: string; sha256: string; dhash?: string | null }[], note: string | undefined, declared: boolean): Promise<QrSubmitResult> {
  const { data, error } = await supabase!.rpc('submit_by_qr', { p_token: token, p_task: task, p_files: files, p_note: note?.trim() || null, p_declared: declared });
  if (error) throw error;
  return data as QrSubmitResult;
}

export function qrErrorMessage(message: string): string {
  if (message.includes('STORAGE_UPLOAD_')) return uploadErrorMessage(new Error(message));
  if (/network|failed to fetch|timeout/i.test(message)) return 'انقطع الاتصال أثناء التسليم. تحقق من الإنترنت ثم أعد المحاولة.';
  if (message.includes('AWJ_QR_NOT_FOUND')) return 'هذا الرمز غير صالح أو الواجب لم يُنشر.';
  if (message.includes('AWJ_NOT_STUDENT')) return 'هذه الصفحة للطلاب فقط.';
  if (message.includes('AWJ_NOT_IN_CLASS') || message.includes('AWJ_FORBIDDEN')) return 'أنت لست في هذا الصف.';
  if (message.includes('AWJ_NO_GROUP')) return 'أنت لست في مجموعة، كلّم أستاذك.';
  if (message.includes('AWJ_DEADLINE_PASSED')) return 'انتهى موعد التسليم.';
  if (message.includes('AWJ_RESUBMIT_NOT_ALLOWED')) return 'تم تقييم عملك، ولا يمكن التسليم مرة أخرى إلا بموافقة على إعادة التسليم.';
  if (message.includes('AWJ_DECLARATION_REQUIRED')) return 'أقرّ بأن العمل من إنتاجك قبل التسليم.';
  if (message.includes('AWJ_TOO_MANY_FILES')) return 'عدد الصور كبير، احذف بعضها.';
  if (message.includes('AWJ_INVALID_FILE') || message.includes('AWJ_FILE_TOO_LARGE')) return 'تعذّر قبول الصورة، صوّرها مرة أخرى.';
  if (message.includes('AWJ_INVALID_NOTE')) return 'التعليق طويل، اختصره.';
  if (message.includes('AWJ_INVALID_TASK')) return 'المهمة غير صحيحة، امسح الرمز مرة أخرى.';
  const code = message.match(/AWJ_[A-Z_]+/)?.[0];
  return code
    ? `رفض الخادم التسليم (${code}). تحقّق من الشرط المذكور أو أرسل الرمز للأستاذ.`
    : 'حدث خطأ من الخادم أثناء التسليم. سُجّل السبب التقني في وحدة تحكم المتصفح.';
}
