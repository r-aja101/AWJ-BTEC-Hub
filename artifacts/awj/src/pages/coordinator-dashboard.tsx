import { useMemo, useState } from 'react';
import { Link } from 'wouter';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, ChevronLeft, RefreshCw } from 'lucide-react';
import { AppHeader, PageShell, StatusBadge } from '@/components/shared';
import { EmptyState, ErrorState, LoadingBlock, PageTitle, Panel, btn } from '@/components/shared/kit';
import { GradeDistribution, HBars, StatCard, onTimeTone } from '@/components/shared/charts';
import { useAuth } from '@/contexts/auth';
import { cn } from '@/lib/utils';
import { buildAlerts, dashboardKey, durationLabel, fetchDashboard, hoursLabel, HEAVY_LOAD, type DashboardItem } from '@/lib/dashboard';

const selectClass = 'h-10 rounded-xl border border-input bg-background px-3 text-sm outline-none focus:border-primary';

/**
 * Coordinator home (/coordinator): numbers, teacher workload, grades, alerts, on-time per class, and the
 * late / waiting table — all from coordinator_dashboard() for the coordinator's own school.
 */
export default function CoordinatorDashboard() {
  const { school } = useAuth();
  const [unit, setUnit] = useState<string | null>(null);
  const q = useQuery({
    queryKey: dashboardKey(school?.id, unit),
    enabled: !!school?.id,
    queryFn: () => fetchDashboard(unit),
    refetchInterval: 60_000,
  });
  const d = q.data;
  const alerts = useMemo(() => (d ? buildAlerts(d) : []), [d]);

  return (
    <PageShell>
      <AppHeader />
      <div className="mt-10 animate-rise">
        <PageTitle
          title="لوحة المنسّق"
          subtitle={school?.name}
          actions={
            <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
              <select
                aria-label="الوحدة"
                value={unit ?? ''}
                onChange={(e) => setUnit(e.target.value || null)}
                data-testid="select-unit"
                className={cn(selectClass, 'min-w-0 flex-1 sm:max-w-64')}
              >
                <option value="">كل الوحدات</option>
                {(d?.units ?? []).map((u) => <option key={u} value={u}>{u}</option>)}
              </select>
              <button type="button" onClick={() => void q.refetch()} disabled={q.isFetching} data-testid="button-refresh" className={btn({ variant: 'outline', size: 'sm' })}>
                <RefreshCw className={cn(q.isFetching && 'animate-spin')} />
                <span className="text-xs text-muted-foreground" data-testid="text-updated-at">
                  آخر تحديث {d ? new Intl.DateTimeFormat('ar-JO-u-nu-latn', { timeZone: 'Asia/Amman', hour: 'numeric', minute: '2-digit' }).format(new Date(d.generated_at)) : '—'}
                </span>
              </button>
            </div>
          }
        />
      </div>

      {q.isError ? (
        <ErrorState className="mt-8" message="تعذّر تحميل اللوحة." onRetry={() => void q.refetch()} />
      ) : !d ? (
        <LoadingBlock rows={3} className="mt-8" height="h-32" />
      ) : (
        <div className="mt-8 flex flex-col gap-6 pb-16 animate-rise" style={{ animationDelay: '60ms' }}>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4" data-testid="dashboard-stats">
            <StatCard testId="stat-late" value={d.stats.late} label="متأخرون عن التسليم" tone={d.stats.late ? 'yellow' : undefined} />
            <StatCard
              testId="stat-waiting"
              value={d.stats.waiting}
              label="بانتظار التصحيح"
              tone={d.stats.waiting ? 'primary' : undefined}
              hint={d.stats.avg_wait_hours !== null ? `متوسط الانتظار ${hoursLabel(d.stats.avg_wait_hours)}` : undefined}
            />
            <StatCard testId="stat-waited-5d" value={d.stats.waited_5d} label="انتظرت 5 أيام أو أكثر" tone={d.stats.waited_5d ? 'red' : 'green'} hint="أولوية" />
            <StatCard
              testId="stat-on-time"
              value={d.stats.on_time_pct === null ? '—' : `${d.stats.on_time_pct}%`}
              label="الالتزام بالمواعيد"
              tone={onTimeTone(d.stats.on_time_pct)}
              hint="متوسط كل الصفوف"
            />
          </div>

          {alerts.length > 0 && (
            <Panel tone="yellow" data-testid="panel-alerts">
              <h2 className="mb-3 flex items-center gap-2 font-display font-semibold">
                <AlertTriangle className="h-4 w-4 text-status-yellow" />
                تنبيهات تحتاج انتباهك
              </h2>
              <ul className="flex flex-col gap-2 text-sm">
                {alerts.map((x) => (
                  <li key={x.key} data-testid={`alert-${x.key}`} className="flex items-start gap-2">
                    <span className={cn('mt-1.5 h-2 w-2 shrink-0 rounded-full', x.tone === 'red' ? 'bg-status-red' : 'bg-status-yellow')} />
                    {x.href ? <Link href={x.href} className="underline-offset-4 hover:underline">{x.text}</Link> : <span>{x.text}</span>}
                  </li>
                ))}
              </ul>
            </Panel>
          )}

          <div className="grid gap-6 lg:grid-cols-2">
            <Panel data-testid="panel-workload">
              <h2 className="mb-4 font-display font-semibold">عبء الأساتذة <span className="text-xs font-normal text-muted-foreground">بانتظار التصحيح</span></h2>
              <HBars
                testId="bars-workload"
                empty="لا يوجد أساتذة بعد"
                items={d.workload.map((w) => ({ key: w.teacher_id, label: w.name, value: w.waiting, tone: w.waiting >= HEAVY_LOAD ? 'red' : 'primary' }))}
              />
            </Panel>
            <Panel data-testid="panel-grades">
              <h2 className="mb-4 font-display font-semibold">توزيع الدرجات</h2>
              <GradeDistribution grades={d.grades} testId="dashboard-grades" />
            </Panel>
          </div>

          <Panel data-testid="panel-on-time">
            <h2 className="mb-4 font-display font-semibold">الالتزام بالمواعيد لكل صف</h2>
            <HBars
              testId="bars-on-time"
              empty="لا صفوف بعد"
              max={100}
              items={d.classes.map((c) => ({
                key: c.class_id,
                label: c.name,
                value: c.on_time_pct ?? 0,
                display: c.on_time_pct === null ? '—' : `${c.on_time_pct}%`,
                tone: onTimeTone(c.on_time_pct) ?? 'primary',
              }))}
            />
          </Panel>

          <ItemsTable items={d.items} />
        </div>
      )}
    </PageShell>
  );
}

const STATE = {
  late: { tone: 'yellow', label: 'متأخر' },
  waiting: { tone: 'red', label: 'بانتظار التصحيح' },
} as const;

/** "تسليمات متأخرة أو بانتظار التصحيح": oldest first, filter by status / class / teacher. */
function ItemsTable({ items }: { items: DashboardItem[] }) {
  const [state, setState] = useState<'' | 'late' | 'waiting'>('');
  const [cls, setCls] = useState('');
  const [teacher, setTeacher] = useState('');
  const classes = useMemo(() => uniq(items.map((x) => [x.class_id, x.class])), [items]);
  const teachers = useMemo(() => uniq(items.map((x) => [x.teacher_id, x.teacher])), [items]);
  const rows = items.filter((x) => (!state || x.state === state) && (!cls || x.class_id === cls) && (!teacher || x.teacher_id === teacher));
  const now = Date.now();

  return (
    <section data-testid="section-items" className="rounded-2xl border border-card-border bg-card">
      <div className="flex flex-wrap items-center justify-between gap-3 p-4 sm:p-5">
        <h2 className="font-display text-lg font-semibold">تسليمات متأخرة أو بانتظار التصحيح</h2>
        <div className="flex w-full flex-wrap gap-2 sm:w-auto">
          <select aria-label="الحالة" value={state} onChange={(e) => setState(e.target.value as typeof state)} data-testid="filter-state" className={selectClass}>
            <option value="">كل الحالات</option>
            <option value="late">متأخر</option>
            <option value="waiting">بانتظار التصحيح</option>
          </select>
          <select aria-label="الصف" value={cls} onChange={(e) => setCls(e.target.value)} data-testid="filter-class" className={selectClass}>
            <option value="">كل الصفوف</option>
            {classes.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select>
          <select aria-label="الأستاذ" value={teacher} onChange={(e) => setTeacher(e.target.value)} data-testid="filter-teacher" className={selectClass}>
            <option value="">كل الأساتذة</option>
            {teachers.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select>
        </div>
      </div>
      {rows.length === 0 ? (
        <div className="border-t border-border p-4">
          <EmptyState icon="✅" title={items.length ? 'لا شيء يطابق الفلتر' : 'لا تسليمات متأخرة أو منتظرة'} data-testid="empty-items" />
        </div>
      ) : (
        <>
          <ul className="flex flex-col divide-y divide-border/60 border-t border-border sm:hidden" data-testid="list-items-mobile">
            {rows.map((x) => (
              <li key={x.key} className="flex flex-col gap-1.5 p-4">
                <div className="flex items-center justify-between gap-2">
                  <span dir="auto" className="truncate font-medium">{x.owner}</span>
                  <StatusBadge tone={STATE[x.state].tone} label={STATE[x.state].label} />
                </div>
                <div dir="auto" className="truncate text-sm text-muted-foreground">{x.assignment} · {x.class}</div>
                <div className="text-xs text-muted-foreground">{x.teacher} · منذ {durationLabel(x.since, now)}</div>
              </li>
            ))}
          </ul>
          <div className="hidden overflow-x-auto border-t border-border sm:block">
            <table className="w-full text-sm" data-testid="table-items">
              <thead>
                <tr className="text-xs text-muted-foreground">
                  <th className="px-4 py-2 text-start font-medium">الطالب</th>
                  <th className="px-4 py-2 text-start font-medium">الصف</th>
                  <th className="px-4 py-2 text-start font-medium">الواجب</th>
                  <th className="px-4 py-2 text-start font-medium">الأستاذ</th>
                  <th className="px-4 py-2 text-start font-medium">الحالة</th>
                  <th className="px-4 py-2 text-start font-medium">المدة</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((x) => (
                  <tr key={x.key} className="border-t border-border/60" data-testid={`row-item-${x.key}`}>
                    <td className="px-4 py-3"><span dir="auto" className="font-medium">{x.owner}</span>{x.is_group && <span className="ms-1 text-xs text-muted-foreground">(مجموعة)</span>}</td>
                    <td className="px-4 py-3 text-muted-foreground" dir="auto">{x.class}</td>
                    <td className="px-4 py-3" dir="auto">{x.assignment}</td>
                    <td className="px-4 py-3 text-muted-foreground">{x.teacher}</td>
                    <td className="px-4 py-3"><StatusBadge tone={STATE[x.state].tone} label={STATE[x.state].label} /></td>
                    <td className={cn('whitespace-nowrap px-4 py-3', now - new Date(x.since).getTime() >= 5 * 86_400_000 ? 'font-semibold text-status-red' : 'text-muted-foreground')}>
                      {durationLabel(x.since, now)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      {items.length >= 300 && (
        <p className="flex items-center gap-1 border-t border-border p-3 text-xs text-muted-foreground"><ChevronLeft className="h-3 w-3" />يظهر أقدم 300 فقط</p>
      )}
    </section>
  );
}

function uniq(pairs: string[][]): [string, string][] {
  const m = new Map<string, string>();
  for (const [id, name] of pairs) m.set(id!, name!);
  return [...m].sort((a, b) => a[1].localeCompare(b[1], 'ar'));
}
