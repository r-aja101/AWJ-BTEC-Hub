import { supabase } from '@/lib/supabase';

export interface WorkActionState {
  id: string;
  title: string;
  kind: 'official' | 'activity';
  class_id: string;
  class_name: string;
  archived_at: string | null;
  submission_count: number;
  has_submissions: boolean;
}

export interface ArchivedWork {
  id: string;
  title: string;
  kind: 'official' | 'activity';
  status: 'draft' | 'published';
  class_id: string;
  class_name: string;
  archived_at: string;
  submission_count: number;
}

export interface WorkAuditEntry {
  id: string;
  entity_type: 'assignment' | 'announcement';
  entity_id: string;
  title: string;
  class_name: string;
  action: 'delete' | 'archive' | 'restore';
  actor_name: string;
  at: string;
}

export interface ClassAnnouncement {
  id: string;
  class_id: string;
  class_name: string;
  title: string;
  body: string;
  author_name: string;
  created_at: string;
}

async function rpc<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase!.rpc(name, args);
  if (error) throw error;
  return data as T;
}

export const fetchWorkActionState = (id: string) =>
  rpc<WorkActionState>('assignment_action_state', { p_assignment: id });

export const deleteAssignment = (id: string) =>
  rpc<string | null>('delete_assignment', { p_id: id });

export const archiveAssignment = (id: string) =>
  rpc<void>('archive_assignment', { p_id: id });

export const restoreAssignment = (id: string) =>
  rpc<void>('restore_assignment', { p_id: id });

export const fetchArchivedWork = () =>
  rpc<ArchivedWork[]>('archived_work_list');

export const fetchWorkAudit = () =>
  rpc<WorkAuditEntry[]>('work_audit_list');

export const fetchTeacherAnnouncements = (classId: string | null = null) =>
  rpc<ClassAnnouncement[]>('teacher_class_announcements', { p_class: classId });

export const fetchStudentAnnouncements = () =>
  rpc<ClassAnnouncement[]>('student_class_announcements');

export const fetchClassAnnouncement = (id: string) =>
  rpc<ClassAnnouncement[]>('class_announcement', { p_id: id });

export const createClassAnnouncement = (classId: string, title: string, body: string) =>
  rpc<string>('create_class_announcement', { p_class: classId, p_title: title, p_body: body });

export const postAnnouncementAllClasses = (title: string, body: string) =>
  rpc<number>('post_announcement_all_classes', { p_title: title, p_body: body });

export const deleteClassAnnouncement = (id: string) =>
  rpc<void>('delete_class_announcement', { p_id: id });
