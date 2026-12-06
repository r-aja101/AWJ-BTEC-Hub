import { supabase } from '@/lib/supabase';
import type { Profile } from '@/lib/auth';
import type { ClassRow } from '@/lib/classes';

/**
 * Queries shared by a page and the sidebar counters. Same query key + same fetcher,
 * so the sidebar reuses the page's cache instead of asking the database twice.
 */

export type ClassWithCount = ClassRow & { class_members: { count: number }[] };

export const teacherClassesKey = (teacherId: string | undefined) => ['my-classes-teacher', teacherId] as const;

export async function fetchTeacherClasses(teacherId: string) {
  const { data, error } = await supabase!
    .from('classes')
    .select('*, class_members(count)')
    .eq('teacher_id', teacherId)
    .order('created_at', { ascending: false });
  if (error) throw error;
  return data as ClassWithCount[];
}

export type SchoolMember = Pick<Profile, 'id' | 'role' | 'full_name' | 'username' | 'email' | 'approval' | 'disabled' | 'created_at'>;

export const schoolMembersKey = (schoolId: string | undefined) => ['school-members', schoolId] as const;

export async function fetchSchoolMembers(schoolId: string) {
  const { data, error } = await supabase!
    .from('profiles')
    .select('id,role,full_name,username,email,approval,disabled,created_at')
    .eq('school_id', schoolId)
    .order('created_at', { ascending: false });
  if (error) throw error;
  return data as SchoolMember[];
}

export const isPendingMember = (m: SchoolMember) => m.approval === 'pending' && m.role !== 'coordinator';

/** The class shown on the teacher's radar (remembered per browser). */
export const RADAR_CLASS_KEY = 'awj.radarClass';
const RADAR_CLASS_EVENT = 'awj:radar-class';

export function setRadarClass(id: string) {
  localStorage.setItem(RADAR_CLASS_KEY, id);
  window.dispatchEvent(new Event(RADAR_CLASS_EVENT));
}

export function onRadarClassChange(fn: () => void) {
  window.addEventListener(RADAR_CLASS_EVENT, fn);
  return () => window.removeEventListener(RADAR_CLASS_EVENT, fn);
}
