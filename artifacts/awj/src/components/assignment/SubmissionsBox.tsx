import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link } from 'wouter';
import { ClipboardCheck, FileImage, FileText, FileVideo, MonitorPlay, Presentation, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Tag, btn } from '@/components/shared/kit';
import { dueLabel, ownersLabel, rowTitle, SOURCE_LABEL, timeLabel, type Board, type BoardRow } from '@/lib/board';
import type { FileKind } from '@/lib/submissions';

const ICONS: Record<FileKind, typeof FileText> = { image: FileImage, pdf: FileText, word: FileText, powerpoint: Presentation, video: FileVideo };

/**
 * Live submissions box (teacher assignment page): dark header "class · N groups" + "سلّم X من Y" + nearest due,
 * a progress bar, one row per owner (latest version only, newest first, then dim "لم تسلّم بعد").
 * New rows (Realtime refetch) slide in with a fading purple tint. "وضع العرض" shows it fullscreen for the projector.
 */
export function SubmissionsBox({ assignmentId, board }: { assignmentId: string; board: Board }) {
  const [present, setPresent] = useState(false);
  const fresh = useFreshRows(board.rows);
  const rows = useMemo(() => {
    const done = board.rows.filter((r) => r.submission_id).sort((x, y) => y.submitted_at!.localeCompare(x.submitted_at!));
    return [...done, ...board.rows.filter((r) => !r.submission_id)];
  }, [board.rows]);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);

  const body = (big: boolean) => (
    <>
      <Header board={board} now={now} big={big} />
      <div className={cn('h-1.5 w-full bg-muted', big && 'h-3')} role="progressbar" aria-valuenow={board.stats.submitted} aria-valuemin={0} aria-valuemax={board.stats.total}>
        <div className="h-full bg-primary transition-[width] duration-700" style={{ width: `${board.stats.total ? (board.stats.submitted / board.stats.total) * 100 : 0}%` }} />
      </div>
      {rows.length === 0 ? (
        <p className="p-5 text-sm text-muted-foreground" data-testid="text-box-empty">
          {board.mode === 'group' ? 'لا توجد مجموعات في هذا الصف بعد.' : 'لا يوجد طلاب في هذا الصف بعد.'}
        </p>
      ) : (
        <ul className={cn('divide-y divide-border/60', big && 'text-lg')} data-testid="list-box-rows">
          {rows.map((r) => (
            <BoxRow key={r.owner_id} r={r} assignmentId={assignmentId} fresh={fresh.has(r.submission_id ?? '')} big={big} />
          ))}
        </ul>
      )}
    </>
  );

  return (
    <section data-testid="section-submissions-box">
      <div className="overflow-hidden rounded-2xl border border-card-border bg-card">{body(false)}</div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Link href={`/t/assignments/${assignmentId}/grade`} data-testid="link-start-grading" className={btn({ size: 'lg' })}>
          <ClipboardCheck />
          ابدأ التصحيح
        </Link>
        <button type="button" onClick={() => setPresent(true)} data-testid="button-present" className={btn({ variant: 'ghost', size: 'md' })}>
          <MonitorPlay />
          وضع العرض
        </button>
      </div>
      {present && (
        <PresentScreen onClose={() => setPresent(false)}>
          <div className="mx-auto w-full max-w-4xl overflow-hidden rounded-3xl border border-card-border bg-card">{body(true)}</div>
        </PresentScreen>
      )}
    </section>
  );
}

function Header({ board, now, big }: { board: Board; now: number; big: boolean }) {
  const { submitted, total } = board.stats;
  return (
    <div className={cn('flex flex-wrap items-center justify-between gap-x-4 gap-y-1 bg-neutral-950 px-4 py-3 text-white', big && 'px-8 py-6')}>
      <div dir="auto" className={cn('font-display font-semibold', big ? 'text-2xl' : 'text-base')} data-testid="text-box-title">
        {board.class_name} · {ownersLabel(total, board.mode === 'group')}
      </div>
      <div className="flex items-baseline gap-3">
        <span data-testid="text-box-count" className={cn('font-display font-bold', big ? 'text-6xl' : 'text-xl')}>
          سلّم <span className="num text-[#C266FF]">{submitted}</span> من <span className="num">{total}</span>
        </span>
        <span className={cn('text-white/70', big ? 'text-xl' : 'text-xs')} data-testid="text-box-due">{dueLabel(board.next_due, now)}</span>
      </div>
    </div>
  );
}

function BoxRow({ r, assignmentId, fresh, big }: { r: BoardRow; assignmentId: string; fresh: boolean; big: boolean }) {
  if (!r.submission_id) {
    return (
      <li data-testid={`box-row-${r.owner_id}`} className={cn('flex items-center gap-3 px-4 py-3 opacity-50', big && 'px-8 py-4')}>
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-dashed border-border" />
        <span dir="auto" className="min-w-0 flex-1 truncate">{r.name}</span>
        <span className="text-xs text-muted-foreground">لم تسلّم بعد</span>
      </li>
    );
  }
  const Icon = ICONS[r.file?.kind ?? 'pdf'];
  return (
    <li data-testid={`box-row-${r.owner_id}`} className={cn(fresh && 'animate-arrive')}>
      <Link
        href={`/t/assignments/${assignmentId}/grade?s=${r.submission_id}`}
        className={cn('flex items-center gap-3 px-4 py-3 hover:bg-background/40', big && 'px-8 py-4')}
      >
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary/15 text-primary">
          <Icon className="h-5 w-5" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2">
            <span dir="auto" className="truncate font-medium" data-testid={`text-row-title-${r.owner_id}`}>{rowTitle(r)}</span>
            {r.files > 1 && <span className="num shrink-0 text-xs text-muted-foreground">+{r.files - 1}</span>}
          </span>
          <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
            <span>{SOURCE_LABEL[r.source ?? 'web']}</span>
            <Tag tone="primary" className="px-1.5 py-0 text-[10px]">الأخيرة <span dir="ltr" className="num">v{r.version}</span></Tag>
            {r.is_late && <Tag tone="yellow" className="px-1.5 py-0 text-[10px]">متأخر</Tag>}
            {r.is_resubmission && <Tag tone="primary" className="px-1.5 py-0 text-[10px]">إعادة تسليم</Tag>}
            {r.sent && <Tag tone="green" className="px-1.5 py-0 text-[10px]">صُحّح</Tag>}
          </span>
        </span>
        <span className="num shrink-0 text-xs text-muted-foreground">{timeLabel(r.submitted_at!)}</span>
      </Link>
    </li>
  );
}

/** Submission ids that appeared after the first load (Realtime refetch) — highlighted for a few seconds. */
function useFreshRows(rows: BoardRow[]): Set<string> {
  const seen = useRef<Set<string> | null>(null);
  const [fresh, setFresh] = useState<Set<string>>(new Set());
  useEffect(() => {
    const ids = rows.map((r) => r.submission_id).filter((x): x is string => !!x);
    if (seen.current === null) {
      seen.current = new Set(ids);
      return;
    }
    const added = ids.filter((id) => !seen.current!.has(id));
    for (const id of added) seen.current.add(id);
    if (added.length === 0) return;
    setFresh((f) => new Set([...f, ...added]));
    const t = setTimeout(() => setFresh((f) => new Set([...f].filter((x) => !added.includes(x)))), 6000);
    return () => clearTimeout(t);
  }, [rows]);
  return fresh;
}

/** Fullscreen for the projector; Esc or ✕ closes it. */
function PresentScreen({ children, onClose }: { children: ReactNode; onClose: () => void }) {
  useEffect(() => {
    const el = document.documentElement;
    if (el.requestFullscreen && !document.fullscreenElement) void el.requestFullscreen().catch(() => undefined);
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    };
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-[100] overflow-y-auto bg-background p-4 sm:p-10" role="dialog" aria-label="وضع العرض" data-testid="present-screen">
      <button type="button" onClick={onClose} aria-label="إغلاق" data-testid="button-close-present" className="absolute end-4 top-4 z-10 flex h-12 w-12 items-center justify-center rounded-full bg-card hover:bg-muted">
        <X className="h-6 w-6" />
      </button>
      {children}
    </div>
  );
}
