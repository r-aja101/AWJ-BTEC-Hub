import { useEffect, useState } from 'react';
import { Link, Redirect, useParams } from 'wouter';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import QRCode from 'qrcode';
import { ArrowRight, Check, Loader2, MessageCircle, Pencil, Printer, X } from 'lucide-react';
import { AppHeader, PageShell, ProgressBar } from '@/components/shared';
import { ActivityForm } from '@/components/activity/NewWorkDialog';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useAuth } from '@/contexts/auth';
import { useToast } from '@/hooks/use-toast';
import { homePathFor, isActive } from '@/lib/auth';
import { formatDue, timeLeft } from '@/lib/assignments';
import {
  activityErrorMessage,
  commentActivity,
  fetchActivityBoard,
  setActivityOk,
  type ActivityBoard,
  type ActivityCard,
} from '@/lib/activities';
import { useRealtimeInserts } from '@/lib/notifications';
import { qrLink } from '@/lib/qr';
import { formatShort, signedUrls } from '@/lib/submissions';
import { cn } from '@/lib/utils';

/** Teacher class-activity page (/t/activities/:id): live photo grid, quick ✅ / 💬, who has not submitted. */
export default function ActivityPage() {
  const { id } = useParams<{ id: string }>();
  const { profile } = useAuth();
  const key = ['activity', id];
  const board = useQuery({ queryKey: key, queryFn: () => fetchActivityBoard(id), refetchInterval: 20_000, retry: false });
  useRealtimeInserts('submissions', [key], !!board.data);
  const [screen, setScreen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [commenting, setCommenting] = useState<ActivityCard | null>(null);

  if (profile && !(isActive(profile) && profile.role === 'teacher')) return <Redirect to={homePathFor(profile)} replace />;
  if (board.isError) return <Redirect to="/t" replace />;
  const b = board.data;
  const left = b ? timeLeft(b.due_at) : null;

  return (
    <PageShell>
      <AppHeader />
      <div className="mt-10 animate-rise">
        <Link href={b ? `/t/classes/${b.class_id}` : '/t'} data-testid="link-back" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
          <ArrowRight className="h-4 w-4" />
          {b?.class_name ?? 'رجوع'}
        </Link>
        {b ? (
          <div className="mt-3 flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0">
              <span className="rounded-full border border-primary/40 bg-primary/10 px-2 py-0.5 text-xs text-primary">⚡ نشاط صفي</span>
              <h1 dir="auto" data-testid="text-activity-title" className="mt-2 font-display text-3xl font-bold">{b.title}</h1>
              {b.description && <p dir="auto" className="mt-1 text-muted-foreground">{b.description}</p>}
              <p className="mt-2 text-sm text-muted-foreground">
                ينتهي {formatDue(b.due_at)}
                {left && <span className={cn(left.past ? '' : left.soon ? 'text-status-red' : 'text-foreground/80')}> · {left.text}</span>}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setScreen(true)}
                data-testid="button-show-qr"
                className="inline-flex h-12 items-center gap-2 rounded-xl bg-primary px-5 font-semibold text-primary-foreground transition-opacity hover:opacity-90"
              >
                📺 اعرض QR على الشاشة
              </button>
              <Link
                href={`/t/assignments/${b.id}/qr`}
                data-testid="link-print-qr"
                className="inline-flex h-12 items-center gap-2 rounded-xl border border-border px-4 text-sm font-medium transition-colors hover:border-primary/60"
              >
                <Printer className="h-4 w-4" />
                اطبع
              </Link>
              <button
                type="button"
                onClick={() => setEditing(true)}
                data-testid="button-edit-activity"
                className="inline-flex h-12 items-center gap-2 rounded-xl border border-border px-4 text-sm font-medium transition-colors hover:border-primary/60"
              >
                <Pencil className="h-4 w-4" />
                تعديل
              </button>
            </div>
          </div>
        ) : (
          <div className="mt-3 h-9 w-64 animate-pulse rounded-lg bg-card" />
        )}
      </div>

      {b && (
        <>
          <div className="mt-6 max-w-md animate-rise">
            <ProgressBar value={b.submitted} max={Math.max(b.total, 1)} showValue={false} label={`سلّم ${b.submitted} من ${b.total}`} testId="progress-activity" />
          </div>

          <div className="mt-8 grid gap-6 lg:grid-cols-[1fr_260px]">
            <section>
              {b.cards.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-border p-10 text-center text-muted-foreground" data-testid="text-no-photos">
                  لا تسليمات بعد. اعرض الـQR على الشاشة.
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
                  {b.cards.map((c) => (
                    <PhotoCard key={c.submission_id} card={c} activityId={b.id} onComment={() => setCommenting(c)} />
                  ))}
                </div>
              )}
            </section>
            <aside className="h-fit rounded-2xl border border-card-border bg-card p-4">
              <h2 className="font-display font-semibold">
                لم يسلّموا بعد <span className="num text-muted-foreground">({b.missing.length})</span>
              </h2>
              {b.missing.length === 0 ? (
                <p className="mt-2 text-sm text-status-green">الكل سلّم 🎉</p>
              ) : (
                <ul className="mt-2 flex flex-col gap-1 text-sm text-muted-foreground" data-testid="list-missing">
                  {b.missing.map((m) => <li key={m.student_id}>{m.name}</li>)}
                </ul>
              )}
            </aside>
          </div>

          {screen && <QrScreen board={b} onClose={() => setScreen(false)} />}

          <Dialog open={editing} onOpenChange={setEditing}>
            <DialogContent className="max-w-md">
              <DialogHeader>
                <DialogTitle className="font-display text-xl">تعديل النشاط</DialogTitle>
                <DialogDescription className="sr-only">الاسم والوصف والموعد</DialogDescription>
              </DialogHeader>
              <ActivityForm classes={[]} classId={b.class_id} initial={b} onSaved={() => setEditing(false)} />
            </DialogContent>
          </Dialog>

          <CommentDialog card={commenting} activityId={b.id} onClose={() => setCommenting(null)} />
        </>
      )}
    </PageShell>
  );
}

function PhotoCard({ card, activityId, onComment }: { card: ActivityCard; activityId: string; onComment: () => void }) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const first = card.files.find((f) => f.kind === 'image') ?? card.files[0];
  const url = useQuery({
    queryKey: ['signed-urls', first?.path],
    enabled: !!first,
    staleTime: 30 * 60 * 1000,
    queryFn: () => signedUrls([first!.path]),
  });
  const src = first ? url.data?.[first.path] : undefined;
  const ok = useMutation({
    mutationFn: () => setActivityOk(card.submission_id, !card.ok),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['activity', activityId] }),
    onError: () => toast({ title: 'تعذّر الحفظ', variant: 'destructive' }),
  });

  return (
    <div
      data-testid={`card-photo-${card.student_id}`}
      className={cn('flex flex-col overflow-hidden rounded-2xl border bg-card', card.ok ? 'border-status-green-border' : 'border-card-border')}
    >
      <a href={src} target="_blank" rel="noreferrer" className="relative block aspect-[3/4] bg-background/40">
        {src && first?.kind === 'image' ? (
          <img src={src} alt={card.name} loading="lazy" className="h-full w-full object-cover" />
        ) : (
          <div className="flex h-full items-center justify-center text-xs text-muted-foreground">{first?.file_name ?? ''}</div>
        )}
        {card.files.length > 1 && (
          <span className="num absolute start-2 top-2 rounded-full bg-background/80 px-2 py-0.5 text-xs">{card.files.length} صور</span>
        )}
        {card.ok && <span className="absolute end-2 top-2 rounded-full bg-status-green px-2 py-0.5 text-xs font-semibold text-background">✅ تمام</span>}
      </a>
      <div className="flex flex-1 flex-col gap-1 p-2.5">
        <div className="truncate text-sm font-semibold">{card.name}</div>
        <div className="text-xs text-muted-foreground">
          {formatShort(card.submitted_at)}
          {card.version > 1 && <span> · نسخة <span className="num">{card.version}</span></span>}
        </div>
        {card.note && <p dir="auto" className="line-clamp-2 text-xs text-foreground/80">“{card.note}”</p>}
        {card.comment && <p dir="auto" className="line-clamp-2 text-xs text-primary">💬 {card.comment}</p>}
        <div className="mt-auto grid grid-cols-2 gap-1.5 pt-1.5">
          <button
            type="button"
            onClick={() => ok.mutate()}
            disabled={ok.isPending}
            data-testid={`button-ok-${card.student_id}`}
            aria-pressed={card.ok}
            className={cn(
              'inline-flex h-9 items-center justify-center gap-1 rounded-lg border text-xs font-semibold transition-colors',
              card.ok ? 'border-status-green-border bg-status-green-soft text-status-green' : 'border-border hover:border-status-green-border',
            )}
          >
            <Check className="h-3.5 w-3.5" />
            تمام
          </button>
          <button
            type="button"
            onClick={onComment}
            data-testid={`button-comment-${card.student_id}`}
            className="inline-flex h-9 items-center justify-center gap-1 rounded-lg border border-border text-xs font-semibold transition-colors hover:border-primary/60"
          >
            <MessageCircle className="h-3.5 w-3.5" />
            تعليق
          </button>
        </div>
      </div>
    </div>
  );
}

function CommentDialog({ card, activityId, onClose }: { card: ActivityCard | null; activityId: string; onClose: () => void }) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setText(card?.comment ?? '');
    setError(null);
  }, [card]);
  const send = useMutation({
    mutationFn: () => commentActivity(card!.submission_id, text.trim()),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['activity', activityId] });
      toast({ title: `وصل التعليق إلى ${card!.name}` });
      onClose();
    },
    onError: (e) => setError(activityErrorMessage(e instanceof Error ? e.message : String((e as { message?: string })?.message ?? ''))),
  });

  return (
    <Dialog open={!!card} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="font-display text-xl">💬 تعليق لـ {card?.name}</DialogTitle>
          <DialogDescription>يصل للطالب كإشعار.</DialogDescription>
        </DialogHeader>
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          maxLength={500}
          rows={3}
          autoFocus
          data-testid="input-activity-comment"
          className="w-full rounded-xl border border-input bg-card px-4 py-3 text-base outline-none focus:border-primary focus:ring-2 focus:ring-primary/25"
        />
        {error && <p className="rounded-xl border border-status-red-border bg-status-red-soft px-3 py-2 text-sm">{error}</p>}
        <button
          type="button"
          onClick={() => send.mutate()}
          disabled={send.isPending || !text.trim()}
          data-testid="button-send-comment"
          className="inline-flex h-12 items-center justify-center gap-2 rounded-xl bg-primary font-semibold text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-50"
        >
          {send.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
          أرسل
        </button>
      </DialogContent>
    </Dialog>
  );
}

/** Fullscreen QR for the projector, with a live "سلّم X من Y" counter. */
function QrScreen({ board, onClose }: { board: ActivityBoard; onClose: () => void }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    void QRCode.toDataURL(qrLink(board.qr_token), { width: 1024, margin: 1, errorCorrectionLevel: 'M' }).then((u) => alive && setSrc(u));
    return () => {
      alive = false;
    };
  }, [board.qr_token]);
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
    <div className="fixed inset-0 z-[100] flex flex-col items-center justify-center gap-[3vh] bg-white p-6 text-center text-black" data-testid="qr-screen" role="dialog" aria-label="رمز QR">
      <button type="button" onClick={onClose} aria-label="إغلاق" data-testid="button-close-qr" className="absolute end-4 top-4 flex h-12 w-12 items-center justify-center rounded-full bg-neutral-100 hover:bg-neutral-200">
        <X className="h-6 w-6" />
      </button>
      <h1 dir="auto" className="font-display text-[min(6vw,5vh)] font-bold leading-tight">{board.title}</h1>
      {src ? <img src={src} alt="رمز QR للتسليم" className="aspect-square h-[62vh] max-w-[90vw] object-contain" /> : <div className="aspect-square h-[62vh] bg-neutral-100" />}
      <div className="font-display text-[min(5vw,4.5vh)] font-bold" data-testid="text-qr-counter">
        سلّم <span className="num text-[#9D00FF]">{board.submitted}</span> من <span className="num">{board.total}</span>
      </div>
      <div className="text-[min(3vw,2.5vh)] text-neutral-600">امسح بكاميرا جوالك، صوّر، وسلّم</div>
    </div>
  );
}
