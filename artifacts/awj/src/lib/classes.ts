export interface ClassRow {
  id: string;
  school_id: string;
  teacher_id: string;
  name: string;
  unit_name: string | null;
  code: string;
  created_at: string;
}

export interface GroupRow {
  id: string;
  name: string;
  position: number;
}

export interface MemberRow {
  student_id: string;
  group_id: string | null;
  joined_at: string;
  profiles: { full_name: string; username: string | null; email: string } | null;
}

/** Result of the join_class RPC. */
export interface JoinResult {
  class_id: string;
  class_name: string;
  unit_name: string | null;
  teacher_name: string;
  group_name: string | null;
  already_member: boolean;
}

/** Row of the my_classes RPC (student). */
export interface MyClass {
  class_id: string;
  class_name: string;
  unit_name: string | null;
  teacher_name: string;
  group_name: string | null;
  joined_at: string;
}

export const MAX_GROUPS = 20;

/** Our PL/pgSQL functions raise 'AWJ_*' codes; pull one out of a Supabase error. */
export function awjErrorCode(error: { message?: string } | null | undefined): string | null {
  return error?.message?.match(/AWJ_[A-Z_]+/)?.[0] ?? null;
}

/** Link a student can open to join a class (code prefilled). */
export function classJoinLink(code: string) {
  return `${window.location.origin}${import.meta.env.BASE_URL}s/join?code=${code}`;
}

export function whatsappShareUrl(text: string) {
  return `https://wa.me/?text=${encodeURIComponent(text)}`;
}

/** Sensible default number of groups (about 4 students per group). */
export function suggestedGroupCount(students: number) {
  return Math.min(MAX_GROUPS, Math.max(1, Math.round(students / 4)));
}
