import { supabase } from '@/lib/supabase';
import type { Grade } from '@/lib/grading';

/** coordinator_dashboard (migration 018): every number of the coordinator home, one school only. */
export interface Dashboard {
  generated_at: string;
  unit: string | null;
  units: string[];
  pending_users: number;
  stats: { late: number; waiting: number; avg_wait_hours: number | null; waited_5d: number; on_time_pct: number | null };
  workload: { teacher_id: string; name: string; waiting: number }[];
  grades: Record<Grade, number>;
  classes: { class_id: string; name: string; unit: string | null; on_time_pct: number | null }[];
  items: DashboardItem[];
}

export interface DashboardItem {
  key: string;
  assignment_id: string;
  assignment: string;
  owner: string;
  is_group: boolean;
  class_id: string;
  class: string;
  teacher_id: string;
  teacher: string;
  state: 'late' | 'waiting';
  since: string;
  is_late: boolean;
}

export const dashboardKey = (schoolId: string | undefined, unit: string | null) => ['coordinator-dashboard', schoolId, unit];

export async function fetchDashboard(unit: string | null): Promise<Dashboard> {
  const { data, error } = await supabase!.rpc('coordinator_dashboard', { p_unit: unit });
  if (error) throw error;
  return data as Dashboard;
}

/** "3 ساعات" / "يومان" / "12 يوماً" — how long since an ISO time. */
export function durationLabel(fromIso: string, now = Date.now()): string {
  const h = Math.max(0, Math.floor((now - new Date(fromIso).getTime()) / 3_600_000));
  return hoursLabel(h);
}

export function hoursLabel(h: number): string {
  if (h < 1) return 'أقل من ساعة';
  if (h < 24) return h === 1 ? 'ساعة' : h === 2 ? 'ساعتان' : h <= 10 ? `${h} ساعات` : `${h} ساعة`;
  const d = Math.floor(h / 24);
  return d === 1 ? 'يوم' : d === 2 ? 'يومان' : d <= 10 ? `${d} أيام` : `${d} يوماً`;
}

export interface Alert {
  key: string;
  tone: 'red' | 'yellow';
  text: string;
  href?: string;
}

/** Thresholds for the automatic sentences. */
export const HEAVY_LOAD = 10;
export const LOW_ON_TIME = 70;

/** "تنبيهات تحتاج انتباهك": sentences written from the dashboard numbers. */
export function buildAlerts(d: Dashboard): Alert[] {
  const out: Alert[] = [];
  if (d.pending_users > 0) out.push({ key: 'pending', tone: 'yellow', text: `${d.pending_users} ${d.pending_users === 1 ? 'طلب تسجيل ينتظر' : 'طلبات تسجيل تنتظر'} اعتمادك`, href: '/coordinator/users' });
  if (d.stats.waited_5d > 0) out.push({ key: 'old', tone: 'red', text: `${d.stats.waited_5d} ${d.stats.waited_5d === 1 ? 'تسليم انتظر' : 'تسليمات انتظرت'} أكثر من 5 أيام بدون تصحيح` });
  for (const w of d.workload) {
    if (w.waiting >= HEAVY_LOAD) out.push({ key: `t-${w.teacher_id}`, tone: 'yellow', text: `${w.name} عنده ${w.waiting} تسليماً بانتظار التصحيح، فكّر بإعادة التوزيع` });
  }
  for (const c of d.classes) {
    if (c.on_time_pct !== null && c.on_time_pct < LOW_ON_TIME) out.push({ key: `c-${c.class_id}`, tone: 'red', text: `التزام صف ${c.name} بالمواعيد ${c.on_time_pct}% فقط` });
  }
  if (d.stats.late > 0) out.push({ key: 'late', tone: 'yellow', text: `${d.stats.late} ${d.stats.late === 1 ? 'تسليم متأخر' : 'تسليمات متأخرة'} لم تصل بعد الموعد` });
  return out;
}
