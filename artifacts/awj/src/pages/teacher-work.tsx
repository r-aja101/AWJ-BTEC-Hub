import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Link } from 'wouter';
import { useQuery } from '@tanstack/react-query';
import QRCode from 'qrcode';
import { ClipboardCheck, Columns2, Monitor, Printer } from 'lucide-react';
import { AppHeader, PageShell } from '@/components/shared';
import { EmptyState, ErrorState, LoadingBlock, PageTitle, Panel, Tag, btn } from '@/components/shared/kit';
import { QrScreen } from '@/components/shared/QrScreen';
import { AssignmentCard } from '@/components/assignment/AssignmentCard';
import { ExportTools } from '@/components/assignment/ExportTools';
import { NewWorkButton } from '@/components/activity/NewWorkDialog';
import { useAuth } from '@/contexts/auth';
import { formatDue } from '@/lib/assignments';
import { qrLink } from '@/lib/qr';
import {
  fetchTeacherClasses,
  fetchTeacherWork,
  isOfficialPublished,
  isOpenWork,
  teacherClassesKey,
  teacherWorkKey,
  useWorkCounts,
  type TeacherWork,
} from '@/lib/nav-data';
import { cn } from '@/lib/utils';
import { Archive } from 'lucide-react';
import { WorkLifecycleMore } from '@/components/work/WorkLifecycleMore';

/**
 * Sidebar destinations for features that live on each assignment's page: pick the assignment here,
 * then the SAME page/component does the work (grading, QR, similarity, export). No duplicated logic.
 */
export type WorkMode = 'all' | 'activities' | 'grade' | 'scan' | 'similarity' | 'export';

const MODES: Record<WorkMode, { title: string; subtitle: string; filter: (w: TeacherWork) => boolean; empty: { icon: string; title: string; hint: string } }> = {
  all: {
    title: 'كل الواجبات',
    subtitle: 'المهام الرسمية والأنشطة والمسودات في كل صفوفك.',
    filter: () => true,
    empty: { icon: '📋', title: 'لا واجبات بعد', hint: 'اضغط «+ جديد» لإنشاء مهمة رسمية أو نشاط صفي.' },
  },
  activities: {
    title: 'الأنشطة الصفية',
    subtitle: 'أنشطة سريعة في الحصة: الطلاب يصوّرون ويسلّمون.',
    filter: (w) => w.kind === 'activity',
    empty: { icon: '⚡', title: 'لا أنشطة صفية بعد', hint: 'اضغط «+ جديد» ثم «نشاط صفي».' },
  },
  grade: {
    title: 'التصحيح السريع',
    subtitle: 'اختر الواجب لتصحّح تسليماته واحداً تلو الآخر.',
    filter: isOfficialPublished,
    empty: { icon: '✅', title: 'لا مهام منشورة للتصحيح', hint: 'التصحيح للمهام الرسمية المنشورة.' },
  },
  scan: {
    title: 'امسح وسلّم',
    subtitle: 'رموز الواجبات المفتوحة: اعرضها على الشاشة أو اطبعها للمشغل. الطالب يمسح، يصوّر، ويسلّم.',
    filter: (w) => isOpenWork(w),
    empty: { icon: '📱', title: 'لا واجبات مفتوحة الآن', hint: 'تظهر هنا رموز الواجبات المنشورة التي لم ينتهِ موعدها.' },
  },
  similarity: {
    title: 'التشابه',
    subtitle: 'تسليمات متطابقة أو متشابهة بين الطلاب في كل مهمة.',
    filter: isOfficialPublished,
    empty: { icon: '🔍', title: 'لا مهام منشورة بعد', hint: 'الفحص يعمل تلقائياً عند كل تسليم.' },
  },
  export: {
    title: 'تصدير العلامات',
    subtitle: 'ملف Excel لكل مهمة: الأحكام والتقدير والفيدباك والملفات.',
    filter: isOfficialPublished,
    empty: { icon: '📥', title: 'لا مهام منشورة للتصدير', hint: '' },
  },
};

export default function TeacherWorkPage({ mode }: { mode: WorkMode }) {
  const { profile } = useAuth();
  const m = MODES[mode];
  const work = useQuery({ queryKey: teacherWorkKey(profile?.id), enabled: !!profile?.id, queryFn: fetchTeacherWork, refetchInterval: 60_000 });
  const classes = useQuery({ queryKey: teacherClassesKey(profile?.id), enabled: !!profile?.id, queryFn: () => fetchTeacherClasses(profile!.id) });
  const list = (work.data ?? []).filter(m.filter);
  const counts = useWorkCounts(
    list.map((w) => w.id),
    mode === 'grade' || mode === 'similarity',
  );
  const [screen, setScreen] = useState<TeacherWork | null>(null);
  const closeScreen = useCallback(() => setScreen(null), []);

  const canCreate = (mode === 'all' || mode === 'activities') && (classes.data?.length ?? 0) > 0;

  return (
    <PageShell>
      <AppHeader />
      <PageTitle
        className="mt-8 animate-rise"
        title={m.title}
        subtitle={m.subtitle}
        actions={mode === 'all' ? <><Link href="/t/archived" data-testid="link-archived-work" className={cn(btn({ variant: 'outline', size: 'md' }))}><Archive /> الأرشيف</Link>{canCreate && <NewWorkButton classes={classes.data!} classId={null} size="md" />}</> : canCreate ? <NewWorkButton classes={classes.data!} classId={null} size="md" /> : undefined}
      />

      <div className="mt-8 animate-rise" style={{ animationDelay: '60ms' }}>
        {work.isError ? (
          <ErrorState onRetry={() => void work.refetch()} />
        ) : !work.data ? (
          <LoadingBlock rows={3} height="h-20" />
        ) : list.length === 0 ? (
          <EmptyState icon={m.empty.icon} title={m.empty.title} hint={m.empty.hint || undefined} data-testid={`empty-${mode}`} />
        ) : mode === 'all' || mode === 'activities' ? (
          <div className="grid gap-2 md:grid-cols-2">
            {list.map((a) => (
              <AssignmentCard
                key={a.id}
                a={{ ...a, subtitle: a.classes?.name }}
                as="teacher"
                href={a.kind === 'activity' ? `/t/activities/${a.id}` : a.status === 'draft' ? `/t/assignments/${a.id}/edit` : `/t/assignments/${a.id}`}
                editHref={a.status === 'published' && a.kind !== 'activity' ? `/t/assignments/${a.id}/edit` : undefined}
              />
            ))}
          </div>
        ) : (
          <ul className="flex flex-col gap-2">
            {list.map((w) => (
              <li key={w.id}>
                <WorkRow w={w} lead={mode === 'scan' ? <QrThumb token={w.qr_token} /> : undefined}>
                  {mode === 'grade' && (
                    <>
                      <CountTag value={counts.waiting.get(w.id)} tone="yellow" label="ينتظرون تصحيحك" zero="لا ينتظر أحد" />
                      <Link href={`/t/assignments/${w.id}/grade`} data-testid={`link-grade-${w.id}`} className={btn({ size: 'sm' })}>
                        <ClipboardCheck />
                        صحّح
                      </Link>
                    </>
                  )}
                  {mode === 'similarity' && (
                    <>
                      <CountTag value={counts.openPairs.get(w.id)} tone="red" label="تحتاج مراجعة" zero="لا تشابه مفتوح" />
                      <Link href={`/t/assignments/${w.id}/similarity`} data-testid={`link-similarity-${w.id}`} className={btn({ variant: 'outline', size: 'sm' })}>
                        <Columns2 />
                        افتح المقارنة
                      </Link>
                    </>
                  )}
                  {mode === 'scan' && (
                    <>
                      <button type="button" onClick={() => setScreen(w)} data-testid={`button-screen-${w.id}`} className={btn({ size: 'sm' })}>
                        <Monitor />
                        اعرض على الشاشة
                      </button>
                      <Link href={`/t/assignments/${w.id}/qr`} data-testid={`link-print-${w.id}`} className={btn({ variant: 'outline', size: 'sm' })}>
                        <Printer />
                        طباعة
                      </Link>
                    </>
                  )}
                  {mode === 'export' && <ExportTools assignmentId={w.id} />}
                </WorkRow>
              </li>
            ))}
          </ul>
        )}
      </div>

      {screen && <QrScreen token={screen.qr_token} title={screen.title} onClose={closeScreen} />}
    </PageShell>
  );
}

function WorkRow({ w, lead, children }: { w: TeacherWork; lead?: ReactNode; children: ReactNode }) {
  return (
    <Panel as="div" className="flex flex-col gap-3 sm:flex-row sm:items-center" data-testid={`row-work-${w.id}`}>
      <div className="flex min-w-0 flex-1 items-center gap-3">
        {lead}
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span dir="auto" className="truncate font-display font-semibold">{w.title}</span>
            {w.kind === 'activity' && <Tag tone="primary">⚡ نشاط صفي</Tag>}
          </div>
          <div className="mt-0.5 truncate text-sm text-muted-foreground">
            {w.classes?.name}
            {w.due_at && ` · ${formatDue(w.due_at)}`}
          </div>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {children}
        <WorkLifecycleMore id={w.id} title={w.title} testId={`button-more-work-${w.id}`} />
      </div>
    </Panel>
  );
}

function CountTag({ value, tone, label, zero }: { value: number | undefined; tone: 'red' | 'yellow'; label: string; zero: string }) {
  if (value === undefined) return <span className="h-5 w-16 animate-pulse rounded-full bg-muted" />;
  return value > 0 ? (
    <Tag tone={tone}>
      <span className="num">{value}</span> {label}
    </Tag>
  ) : (
    <Tag tone="muted">{zero}</Tag>
  );
}

/** Small QR preview (the projector view has the big one). */
function QrThumb({ token }: { token: string }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    void QRCode.toDataURL(qrLink(token), { width: 160, margin: 1 }).then((u) => alive && setSrc(u));
    return () => {
      alive = false;
    };
  }, [token]);
  return (
    <div className={cn('h-16 w-16 shrink-0 overflow-hidden rounded-lg bg-white p-1', !src && 'animate-pulse')}>
      {src && <img src={src} alt="رمز QR" className="h-full w-full" />}
    </div>
  );
}
