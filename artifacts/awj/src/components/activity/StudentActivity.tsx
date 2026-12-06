import { useEffect, useState } from 'react';
import { Link } from 'wouter';
import { Camera, Clock } from 'lucide-react';
import { SubmittedFiles } from '@/components/submission/SubmittedFiles';
import { formatDue, timeLeft } from '@/lib/assignments';
import { formatShort, type Submission } from '@/lib/submissions';
import { cn } from '@/lib/utils';

/** Student view of a class activity: what to do, "📷 صوّر وسلّم" (the QR flow), my latest photos + teacher reaction. */
export function StudentActivity({
  a,
  submissions,
}: {
  a: { id: string; description: string | null; due_at: string | null; qr_token: string };
  submissions: Submission[];
}) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(t);
  }, []);
  const latest = submissions.find((s) => s.is_latest);
  const left = a.due_at ? timeLeft(a.due_at, now) : null;
  const open = !!left && !left.past;

  return (
    <div className="mt-6 flex flex-col gap-5 animate-rise">
      <span className="w-fit rounded-full border border-primary/40 bg-primary/10 px-2 py-0.5 text-xs text-primary">⚡ نشاط صفي</span>
      {a.description && <p dir="auto" className="text-foreground/90">{a.description}</p>}
      {a.due_at && (
        <p className={cn('inline-flex items-center gap-1.5 text-sm', left?.past ? 'text-muted-foreground' : left?.soon ? 'text-status-red' : 'text-muted-foreground')}>
          <Clock className="h-4 w-4" />
          ينتهي {formatDue(a.due_at)}{left && ` · ${left.past ? 'انتهى' : left.text}`}
        </p>
      )}

      {open && (
        <Link
          href={`/q/${a.qr_token}`}
          data-testid="link-activity-submit"
          className="inline-flex h-16 items-center justify-center gap-2 rounded-2xl bg-primary font-display text-xl font-bold text-primary-foreground transition-opacity hover:opacity-90"
        >
          <Camera className="h-6 w-6" />
          {latest ? 'صوّر وسلّم مرة أخرى' : '📷 صوّر وسلّم'}
        </Link>
      )}

      {latest ? (
        <section className="rounded-2xl border border-card-border bg-card p-4" data-testid="activity-my-latest">
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <span className="font-semibold">✅ سلّمت · نسخة <span className="num">{latest.version}</span></span>
            <span className="text-muted-foreground">{formatShort(latest.submitted_at)}</span>
          </div>
          {latest.review?.ok && <p className="mt-2 text-sm font-semibold text-status-green">✅ الأستاذ: تمام</p>}
          {latest.review?.comment && <p dir="auto" className="mt-2 rounded-xl bg-primary/10 px-3 py-2 text-sm">💬 {latest.review.comment}</p>}
          {latest.note && <p dir="auto" className="mt-2 text-sm text-muted-foreground">تعليقك: {latest.note}</p>}
          <div className="mt-3">
            <SubmittedFiles files={latest.files} inline />
          </div>
        </section>
      ) : (
        !open && <p className="text-sm text-muted-foreground">لم تسلّم هذا النشاط.</p>
      )}
    </div>
  );
}
