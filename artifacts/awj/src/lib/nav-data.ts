import { useQueries } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { fetchMyResults, fetchOverview } from '@/lib/grading';
import { fetchSimilarity } from '@/lib/similarity';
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

export type SchoolMember = Pick<Profile, 'id' | 'role' | 'full_name' | 'username' | 'email' | 'approval' | 'disabled' | 'is_verifier' | 'created_at'>;

export const schoolMembersKey = (schoolId: string | undefined) => ['school-members', schoolId] as const;

export async function fetchSchoolMembers(schoolId: string) {
  const { data, error } = await supabase!
    .from('profiles')
    .select('id,role,full_name,username,email,approval,disabled,is_verifier,created_at')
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

// ---------------------------------------------------------------- teacher: all work across classes

export interface TeacherWork {
  id: string;
  title: string;
  due_at: string | null;
  status: 'draft' | 'published';
  kind: 'official' | 'activity';
  allow_late: boolean;
  class_id: string;
  qr_token: string;
  classes: { name: string } | null;
}

/** RLS returns only the assignments of the teacher's own classes. */
export const teacherWorkKey = (teacherId: string | undefined) => ['teacher-work', teacherId] as const;

export async function fetchTeacherWork() {
  const { data, error } = await supabase!
    .from('assignments')
    .select('id,title,due_at,status,kind,allow_late,class_id,qr_token,classes(name)')
    .is('archived_at', null)
    .order('created_at', { ascending: false });
  if (error) throw error;
  return (data ?? []) as unknown as TeacherWork[];
}

export const isOfficialPublished = (w: TeacherWork) => w.kind === 'official' && w.status === 'published';

/** Still accepting submissions (due in the future, or late work allowed). */
export const isOpenWork = (w: TeacherWork, now = Date.now()) =>
  w.status === 'published' && (w.allow_late || (!!w.due_at && new Date(w.due_at).getTime() > now));

/**
 * Per-assignment "waiting for grading" and "open similarity pairs", shared with the grading and
 * similarity pages (same query keys). One cached request per official assignment.
 */
export function useWorkCounts(ids: string[], enabled = true) {
  const overview = useQueries({
    queries: ids.map((id) => ({ queryKey: ['grading-overview', id], queryFn: () => fetchOverview(id), enabled, staleTime: 60_000 })),
  });
  const similarity = useQueries({
    queries: ids.map((id) => ({ queryKey: ['similarity', id], queryFn: () => fetchSimilarity(id), enabled, staleTime: 60_000 })),
  });
  const waiting = new Map<string, number>();
  const openPairs = new Map<string, number>();
  ids.forEach((id, i) => {
    const o = overview[i]?.data;
    if (o) waiting.set(id, o.filter((x) => !x.sent).length);
    const s = similarity[i]?.data;
    if (s) openPairs.set(id, s.pairs.filter((p) => p.status === 'open').length);
  });
  const sum = (m: Map<string, number>) => (m.size ? [...m.values()].reduce((a, b) => a + b, 0) : undefined);
  return { waiting, openPairs, waitingTotal: sum(waiting), openPairsTotal: sum(openPairs) };
}

// ---------------------------------------------------------------- student

export interface StudentWork {
  id: string;
  title: string;
  due_at: string;
  status: 'published';
  allow_late: boolean;
  kind: 'official' | 'activity';
  classes: { name: string } | null;
}

export const studentWorkKey = (studentId: string | undefined) => ['student-assignments', studentId] as const;

export async function fetchStudentWork() {
  const { data, error } = await supabase!
    .from('assignments')
    .select('id,title,due_at,status,allow_late,kind,classes(name)')
    .eq('status', 'published')
    .order('due_at', { ascending: true });
  if (error) throw error;
  return (data ?? []) as unknown as StudentWork[];
}

/** The student's latest sent result per assignment (Map by assignment id). */
export const myResultsKey = (studentId: string | undefined) => ['my-results', 'all', studentId] as const;
export const fetchLatestResults = async () =>
  new Map((await fetchMyResults()).filter((r) => r.is_latest).map((r) => [r.assignment_id, r]));
