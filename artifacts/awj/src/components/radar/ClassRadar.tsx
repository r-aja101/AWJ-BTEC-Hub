import { useEffect, useState } from 'react';
import { Link } from 'wouter';
import { useQuery } from '@tanstack/react-query';
import { Bell, CalendarClock, Columns2, HelpCircle, Users } from 'lucide-react';
import { BigStat, ProgressBar, STATUS_CLASSES, type StatusTone } from '@/components/shared';
import { useRealtimeInserts } from '@/lib/notifications';
import { fetchRadar, fetchRecent, reasonText, rowKey, type Radar, type RadarRow, type RecentSubmission } from '@/lib/radar';
import { formatShort } from '@/lib/submissions';
import { cn } from '@/lib/utils';
import { RadarDialogs, type RadarAction } from './RadarDialogs';

const LISTS: { tone: StatusTone; label: string }[] = [
  { tone: 'red', label: 'يحتاجونك' },
  { tone: 'yellow', label: 'راجعهم' },
  { tone: 'green', label: 'تمام' },
];
const PREVIEW = 6;

/** Class radar: who needs the teacher now (rules live in the DB function class_radar). */
export function ClassRadar({ classId }: { classId: string }) {
  const radar = useQuery({ queryKey: ['radar', classId], queryFn: () => fetchRadar(classId), refetchInterval: 30_000 });
  const recent = useQuery({ queryKey: ['radar-recent', classId], queryFn: () => fetchRecent(classId) });
  useRealtimeInserts('submissions', [['radar-recent', classId], ['radar', classId]]);
  const [action, setAction] = useState<RadarAction>(null);

  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(t);
  }, []);

  if (radar.isError) {
    return <div className="mt-8 rounded-2xl border border-status-red-border bg-status-red-soft p-5 text-sm">تعذّر تحميل الرادار، حاول تحديث الصفحة.</div>;
  }
  if (!radar.data) {
    return (
      <div className="mt-8 grid gap-3 sm:grid-cols-3">
        {[0, 1, 2].map((i) => <div key={i} className="h-36 animate-pulse rounded-2xl bg-card" />)}
      </div>
    );
  }

  return (
    <>
      <RadarView radar={radar.data} recent={recent.data ?? []} now={now} onAction={setAction} />
      <RadarDialogs action={action} onClose={() => setAction(null)} classId={classId} />
    </>
  );
}

/** Big numbers count each student (or group) once, with the worst colour they have. */
function worstPerOwner(rows: RadarRow[]): Record<'red' | 'yellow' | 'green', number> {
  const rank = { red: 3, yellow: 2, green: 1, none: 0 } as const;
  const worst = new Map<string, RadarRow['color']>();
  for (const r of rows) {
    const k = r.owner_student ?? `g:${r.owner_group}`;
    const prev = worst.get(k);
    if (!prev || rank[r.color] > rank[prev]) worst.set(k, r.color);
  }
  const out = { red: 0, yellow: 0, green: 0 };
  for (const c of worst.values()) if (c !== 'none') out[c]++;
  return out;
}

/** The radar itself. Without `onAction` it is read-only (landing-page preview of the demo class). */
export function RadarView({ radar, recent, now, onAction }: { radar: Radar; recent: RecentSubmission[]; now: number; onAction?: (a: RadarAction) => void }) {
  const rows = radar.rows;
  const byTone = (t: StatusTone) => rows.filter((r) => r.color === t);
  const pending = rows.filter((r) => r.color === 'none').length;
  const assignments = radar.assignments;
  const owners = worstPerOwner(rows);

  return (
    <>
      <section className="mt-8 grid grid-cols-3 gap-2 sm:gap-3 animate-rise">
        {LISTS.map((l) => (
          <BigStat key={l.tone} value={owners[l.tone]} label={l.label} tone={l.tone} testId={`radar-${l.tone}`} className="p-4 sm:p-7" />
        ))}
      </section>

      {assignments.length === 0 ? (
        <section className="mt-6 rounded-2xl border border-dashed border-border p-6 text-center text-muted-foreground">
          لا يوجد واجب حالي في هذا الصف.
        </section>
      ) : (
        <div className="mt-6 grid gap-6 lg:grid-cols-3">
          <div className="flex flex-col gap-5 lg:col-span-2">
            {LISTS.map((l) => (
              <RadarList key={l.tone} tone={l.tone} label={l.label} rows={byTone(l.tone)} now={now} onAction={onAction} />
            ))}
            {pending > 0 && (
              <p data-testid="text-radar-pending" className="text-sm text-muted-foreground">
                <span className="num">{pending}</span> لم يسلّموا بعد وما زال أمامهم وقت.
              </p>
            )}
          </div>

          <aside className="flex flex-col gap-5">
            <section className="rounded-2xl border border-card-border bg-card p-4 sm:p-5">
              <h2 className="font-display font-semibold">الواجبات الحالية</h2>
              {(radar.activities ?? []).map((x) => {
                const line = (
                  <>
                    <span className="font-semibold">⚡ {x.today ? 'نشاط اليوم' : 'نشاط'}: سلّم <span className="num">{x.submitted}</span> من <span className="num">{x.total}</span></span>
                    <span dir="auto" className="block truncate text-xs text-muted-foreground">{x.title}</span>
                  </>
                );
                return onAction ? (
                  <Link key={x.id} href={`/t/activities/${x.id}`} data-testid={`radar-activity-${x.id}`} className="mt-3 block rounded-xl border border-primary/30 bg-primary/5 px-3 py-2 text-sm transition-colors hover:border-primary/60">
                    {line}
                  </Link>
                ) : (
                  <div key={x.id} data-testid={`radar-activity-${x.id}`} className="mt-3 rounded-xl border border-primary/30 bg-primary/5 px-3 py-2 text-sm">{line}</div>
                );
              })}
              <ul className="mt-4 flex flex-col gap-5">
                {assignments.map((a) => (
                  <li key={a.id} data-testid={`radar-assignment-${a.id}`}>
                    {onAction ? (
                      <Link href={`/t/assignments/${a.id}`} dir="auto" className="block truncate text-sm font-semibold hover:text-primary">{a.title}</Link>
                    ) : (
                      <div dir="auto" className="truncate text-sm font-semibold">{a.title}</div>
                    )}
                    <ProgressBar
                      value={a.submitted}
                      max={Math.max(a.total, 1)}
                      showValue={false}
                      label={`سلّم ${a.submitted} من ${a.total}`}
                      className="mt-2"
                      testId={`progress-${a.id}`}
                    />
                    <div className="mt-1.5 flex items-center justify-between gap-2 text-xs text-muted-foreground">
                      <span>ينتظرون تصحيحك: <span className="num text-foreground">{a.waiting_grade}</span></span>
                      {onAction && a.submitted > 0 && (
                        <Link
                          href={`/t/assignments/${a.id}/grade`}
                          data-testid={`link-start-grading-${a.id}`}
                          className="inline-flex h-8 items-center rounded-lg border border-primary/50 px-3 text-xs font-semibold text-primary transition-colors hover:bg-primary/10"
                        >
                          ابدأ التصحيح
                        </Link>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            </section>

            <section className="rounded-2xl border border-card-border bg-card p-4 sm:p-5">
              <h2 className="flex items-center gap-2 font-display font-semibold">
                <span className="relative flex h-2 w-2">
                  <span className="absolute inset-0 rounded-full bg-status-green animate-ping-soft" />
                  <span className="relative h-2 w-2 rounded-full bg-status-green" />
                </span>
                آخر التسليمات
              </h2>
              {recent.length === 0 ? (
                <p className="mt-3 text-sm text-muted-foreground">لا تسليمات بعد.</p>
              ) : (
                <ul className="mt-3 flex flex-col divide-y divide-border/60">
                  {recent.map((s) => (
                    <li key={s.id} data-testid={`recent-${s.id}`} className="py-2.5 text-sm">
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate font-medium">
                          {s.source === 'qr' && <span title="من المشغل" aria-label="من المشغل" data-testid={`icon-qr-${s.id}`}>📱 </span>}
                          {s.group_name ? `${s.group_name} · ${s.submitter_name}` : s.submitter_name}
                        </span>
                        <span dir="ltr" className="shrink-0 font-display text-xs font-bold text-primary">v{s.version}</span>
                      </div>
                      <div className="mt-0.5 flex items-center justify-between gap-2 text-xs text-muted-foreground">
                        <span dir="auto" className="truncate">{s.title}</span>
                        <span className="shrink-0">
                          {s.is_late && <span className="text-status-yellow">متأخر · </span>}
                          {formatShort(s.submitted_at)}
                        </span>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </aside>
        </div>
      )}
    </>
  );
}

function RadarList({ tone, label, rows, now, onAction }: { tone: StatusTone; label: string; rows: RadarRow[]; now: number; onAction?: (a: RadarAction) => void }) {
  const [all, setAll] = useState(false);
  const c = STATUS_CLASSES[tone];
  const shown = all ? rows : rows.slice(0, PREVIEW);
  return (
    <section data-testid={`radar-list-${tone}`}>
      <h2 className="mb-2 flex items-center gap-2 font-display font-semibold">
        <span className={cn('h-2.5 w-2.5 rounded-full', c.bg)} />
        {label}
        <span className="num text-sm font-normal text-muted-foreground">({rows.length})</span>
      </h2>
      {rows.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-border px-4 py-3 text-sm text-muted-foreground">لا أحد هنا.</p>
      ) : (
        <ul className={cn('overflow-hidden rounded-2xl border bg-card', c.border)}>
          {shown.map((r) => (
            <li key={rowKey(r)} data-testid={`radar-row-${rowKey(r)}`} className="flex flex-col gap-3 border-b border-border/60 p-3 last:border-b-0 sm:flex-row sm:items-center sm:p-4">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 font-medium">
                  {r.owner_group && <Users className="h-4 w-4 shrink-0 text-muted-foreground" />}
                  <span className="truncate">{r.name}</span>
                </div>
                {r.members && <div className="truncate text-xs text-muted-foreground">{r.members}</div>}
                <div className={cn('mt-1 text-sm', c.text)}>
                  {reasonText(r, now)}
                  {r.extended && <span className="text-xs text-muted-foreground"> · ممدّد</span>}
                </div>
                <div dir="auto" className="truncate text-xs text-muted-foreground">{r.title}</div>
              </div>
              {onAction && <div className="flex shrink-0 gap-1.5">
                {tone !== 'green' && (
                  <>
                    <ActionButton icon={<Bell className="h-4 w-4" />} label="ذكّره" testId={`button-remind-${rowKey(r)}`} onClick={() => onAction({ kind: 'remind', row: r })} />
                    <ActionButton icon={<CalendarClock className="h-4 w-4" />} label="مدّد" testId={`button-extend-${rowKey(r)}`} onClick={() => onAction({ kind: 'extend', row: r })} />
                  </>
                )}
                <ActionButton icon={<HelpCircle className="h-4 w-4" />} label="اسأله" testId={`button-ask-${rowKey(r)}`} onClick={() => onAction({ kind: 'ask', row: r })} />
                {r.reason === 'similar' && r.similar && (
                  <Link
                    href={`/t/assignments/${r.assignment_id}/similarity?pair=${r.similar.pair}`}
                    data-testid={`link-compare-${rowKey(r)}`}
                    className="inline-flex h-10 flex-1 items-center justify-center gap-1.5 rounded-xl border border-status-red-border px-3 text-sm font-medium text-status-red transition-colors hover:bg-status-red-soft sm:flex-none"
                  >
                    <Columns2 className="h-4 w-4" />
                    قارن
                  </Link>
                )}
              </div>}
            </li>
          ))}
        </ul>
      )}
      {rows.length > PREVIEW && (
        <button type="button" onClick={() => setAll(!all)} data-testid={`button-radar-all-${tone}`} className="mt-2 text-sm text-primary hover:underline">
          {all ? 'أقل' : `عرض الكل (${rows.length})`}
        </button>
      )}
    </section>
  );
}

function ActionButton({ icon, label, onClick, testId }: { icon: React.ReactNode; label: string; onClick: () => void; testId: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      data-testid={testId}
      className="inline-flex h-10 flex-1 items-center justify-center gap-1.5 rounded-xl border border-border px-3 text-sm font-medium transition-colors hover:border-primary/60 hover:text-primary sm:flex-none"
    >
      {icon}
      {label}
    </button>
  );
}
