import { supabase } from '@/lib/supabase';
import type { Grade } from '@/lib/grading';

/** Pearson resubmission requests of the school (coordinator; later the lead internal verifier). */
export interface ResubmissionRequest {
  id: string;
  status: 'pending' | 'approved' | 'rejected';
  due_at: string;
  requested_at: string;
  decided_at: string | null;
  decided_by_name: string | null;
  used: boolean;
  assignment_id: string;
  title: string;
  class_name: string;
  owner_name: string;
  is_group: boolean;
  teacher_name: string | null;
  grade: Grade | null;
}

export const resubmissionsKey = (schoolId: string | undefined) => ['resubmission-requests', schoolId] as const;

export async function fetchResubmissionRequests() {
  const { data, error } = await supabase!.rpc('resubmission_requests');
  if (error) throw error;
  return (data ?? []) as ResubmissionRequest[];
}

export async function decideResubmission(id: string, approve: boolean) {
  const { error } = await supabase!.rpc('decide_resubmission', { p_id: id, p_approve: approve });
  if (error) throw error;
}

export function resubmissionErrorMessage(message: string) {
  if (message.includes('AWJ_RESUBMIT_EXPIRED')) return 'مرّت 15 يوم عمل على النتيجة، ولا يمكن الموافقة الآن';
  if (message.includes('AWJ_ALREADY_DECIDED')) return 'اتُّخذ قرار في هذا الطلب من قبل';
  return 'تعذّر الحفظ، حاول مرة أخرى';
}
