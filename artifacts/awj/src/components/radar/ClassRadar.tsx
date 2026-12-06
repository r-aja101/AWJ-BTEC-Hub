import { useEffect, useState } from 'react';
import { Link } from 'wouter';
import { useQuery } from '@tanstack/react-query';
import { Bell, CalendarClock, Columns2, HelpCircle, Users } from 'lucide-react';
import { BigStat, ProgressBar, STATUS_CLASSES, type StatusTone } from '@/components/shared';
import { useRealtimeInserts } from '@/lib/notifications';
import { fetchRadar, fetchRecent, reasonText, rowKey, worstPerOwner, type Radar, type RadarRow, type RecentSubmission } from '@/lib/radar';
import { formatShort } from '@/lib/submissions';
import { cn } from '@/lib/utils';
import { RadarDialogs, type RadarAction } from './RadarDialogs';
import { EmptyState, ErrorState, LoadingBlock, Panel, btn } from '@/components/shared/kit';
import { InfoTip } from '@/components/shared/InfoTip';
import { MoreToggle } from '@/components/shared/MoreToggle';

const LISTS: { tone: StatusTone; label: string }[] = [
  { tone: 'red', label: 'يحتاجونك' },
  { tone: 'yellow', label: 'راجعهم' },
  { tone: 'green', label: 'تمام' },
];
const PREVIEW = 6;

function isForbiddenRecent(error: unknown) {
  if (!error || typeof error !== 'object') return String(error ?? '').includes('AWJ_FORBIDDEN');
  const detail = error as { code?: unknown; details?: unknown; hint?: unknown; message?: unknown };
  return [detail.code, detail.details, detail.hint, detail.message].some((value) => String(value ?? '').includes('AWJ_FORBIDDEN'));
}

/** Class radar: who needs the teacher now (rules live in the DB function class_radar). */
export function ClassRadar({ classId }: { classId: string }) {
  const [recentForbidden, setRecentForbidden] = useState(false);
  const radar = useQuery({ queryKey: ['radar', classId], queryFn: () => fetchRadar(classId), refetchInterval: 30_000 });
  const recent = useQuery({
    queryKey: ['radar-recent', classId],
    queryFn: () => fetchRecent(classId),
    retry: false,
    retryOnMount: false,
    refetchOnMount: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    enabled: !recentForbidden,
  });
  useEffect(() => {
    if (isForbiddenRecent(recent.error)) {
      setRecentForbidden(true);
    } else if (recent.isSuccess) {
      setRecentForbidden(false);
    }
  }, [recent.error, recent.isSuccess]);
  useRealtimeInserts('submissions', [['radar-recent', classId], ['radar', classId]]);
  const [action, setAction] = useState<RadarAction>(null);

  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(t);
  }, []);

  if (radar.isError) {
    return <ErrorState className="mt-8" message="تعذّر تحميل الرادار." onRetry={() => void radar.refetch()} />;
  }
  if (!radar.data) {
    return (
      <LoadingBlock rows={3} className="mt-8 grid-cols-3" height="h-36" />
    );
  }

  return (
    <>
      <RadarView
        radar={radar.data}
        recent={recent.data ?? []}
        recentError={recent.error}
        recentLoading={recent.isLoading}
        onRetryRecent={() => void recent.refetch()}
        now={now}
        onAction={setAction}
      />
      <RadarDialogs action={action} onClose={() => setAction(null)} classId={classId} />
    </>
  );
}


/** The radar itself. Without `onAction` it is read-only (landing-page preview of the demo class). */
export function RadarView({
  radar,
  recent,
  recentError,
  recentLoading,
  onRetryRecent,
  now,
  onAction,
}: {
  radar: Radar;
  recent: RecentSubmission[];
  recentError?: unknown;
  recentLoading?: boolean;
  onRetryRecent?: () => void;
  now: number;
  onAction?: (a: RadarAction) => void;
}) {
  const rows = radar.rows;
  const recentForbidden = isForbiddenRecent(recentError);
  const byTone = (t: StatusTone) => rows.filter((r) => r.color === t);
  const pending = rows.filter((r) => r.color === 'none').length;
  const assignments = radar.assignments;
  const owners = worstPerOwner(rows);
  // the page's main action: the assignment with the most submissions waiting for grading
  const top = [...assignments].sort((x, y) => y.waiting_grade - x.waiting_grade)[0];

  return (
    <>
      {onAction && top && top.waiting_grade > 0 && (
        <Panel as="div" tone="primary" className="mt-8 flex flex-col gap-3 sm:flex-row sm:items-center animate-rise" data-testid="card-next-grading">
          <div className="min-w-0 flex-1">
            <div className="font-display text-lg font-semibold">
              ينتظرون تصحيحك: <span className="num text-primary">{top.waiting_grade}</span>
            </div>
            <div dir="auto" className="truncate text-sm text-muted-foreground">{top.title}</div>
          </div>
          <Link href={`/t/assignments/${top.id}/grade`} data-tour="start-grading" data-testid="button-start-grading-top" className={btn({ size: 'lg' })}>
            ابدأ التصحيح
          </Link>
        </Panel>
      )}
      <section data-tour="radar" className="mt-8 grid grid-cols-3 gap-2 sm:gap-3 animate-rise">
        {LISTS.map((l) => (
          <BigStat key={l.tone} value={owners[l.tone]} label={l.label} tone={l.tone} testId={`radar-${l.tone}`} className="p-4 sm:p-7" />
        ))}
      </section>

      {assignments.length === 0 ? (
        <EmptyState
          className="mt-6"
          icon="📋"
          title="لا يوجد واجب حالي في هذا الصف."
          hint="عندما تنشر واجباً يرتّب الرادار طلابك هنا حسب من يحتاجك أولاً. ابدأ بزر «أنشئ واجباً» في الأعلى."
          data-testid="empty-radar"
        />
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
                          className={btn({ variant: 'soft', size: 'sm' })}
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
              {recentError ? (
                <div role="alert" className="mt-3 rounded-xl border border-status-red-border bg-status-red/5 p-3 text-sm text-status-red">
                  <p>
                    {recentForbidden
                      ? 'لا تملك صلاحية عرض تسليمات هذا الصف. اختر صفاً تدرّسه.'
                      : 'تعذّر تحميل آخر التسليمات.'}
                  </p>
                  {onRetryRecent && !recentForbidden && (
                    <button type="button" onClick={onRetryRecent} className="mt-2 underline">
                      أعد المحاولة
                    </button>
                  )}
                </div>
              ) : recentLoading ? (
                <p className="mt-3 text-sm text-muted-foreground">جارٍ تحميل التسليمات…</p>
              ) : recent.length === 0 ? (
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
        {(tone === 'red' || tone === 'yellow' || tone === 'green') && <InfoTip term={tone} label={label} />}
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
              {onAction && <div className="flex shrink-0 flex-wrap items-center justify-end gap-1.5">
                {tone !== 'green' ? (
                  <>
                    <ActionButton icon={<Bell className="h-4 w-4" />} label="ذكّره" testId={`button-remind-${rowKey(r)}`} onClick={() => onAction({ kind: 'remind', row: r })} />
                    <MoreToggle icon label="خيارات أخرى" testId={`button-more-${rowKey(r)}`} panelClassName="justify-end">
                      <ActionButton icon={<CalendarClock className="h-4 w-4" />} label="مدّد" testId={`button-extend-${rowKey(r)}`} onClick={() => onAction({ kind: 'extend', row: r })} />
                      <ActionButton icon={<HelpCircle className="h-4 w-4" />} label="اسأله" testId={`button-ask-${rowKey(r)}`} onClick={() => onAction({ kind: 'ask', row: r })} />
                    </MoreToggle>
                  </>
                ) : (
                  <ActionButton icon={<HelpCircle className="h-4 w-4" />} label="اسأله" testId={`button-ask-${rowKey(r)}`} onClick={() => onAction({ kind: 'ask', row: r })} />
                )}
                {r.reason === 'similar' && r.similar && (
                  <Link
                    href={`/t/assignments/${r.assignment_id}/similarity?pair=${r.similar.pair}`}
                    data-testid={`link-compare-${rowKey(r)}`}
                    className={cn(btn({ variant: 'danger', size: 'sm' }), 'flex-1 sm:flex-none')}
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
      className={cn(btn({ variant: 'outline', size: 'sm' }), 'flex-1 sm:flex-none')}
    >
      {icon}
      {label}
    </button>
  );
}
