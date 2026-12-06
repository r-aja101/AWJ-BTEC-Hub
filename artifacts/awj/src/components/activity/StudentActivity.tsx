import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Link } from 'wouter';
import { Camera, Clock } from 'lucide-react';
import { SubmittedFiles } from '@/components/submission/SubmittedFiles';
import { UploadZone } from '@/components/submission/UploadZone';
import { useUploads } from '@/components/submission/useUploads';
import { formatDue, timeLeft } from '@/lib/assignments';
import { precheck } from '@/lib/precheck';
import { supabase } from '@/lib/supabase';
import { formatShort, submitErrorMessage, type Submission } from '@/lib/submissions';
import { cn } from '@/lib/utils';
import { btn } from '@/components/shared/kit';

/** Student activity: keep the QR photo flow and also allow normal document uploads. */
export function StudentActivity({
  a,
  taskId,
  userId,
  submissions,
}: {
  a: { id: string; description: string | null; due_at: string | null; qr_token: string };
  taskId: string | null;
  userId: string;
  submissions: Submission[];
}) {
  const queryClient = useQueryClient();
  const uploads = useUploads(userId, a.id);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [checkWarning, setCheckWarning] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(t);
  }, []);
  const latest = submissions.find((s) => s.is_latest);
  const left = a.due_at ? timeLeft(a.due_at, now) : null;
  const open = !!left && !left.past;
  const ready = uploads.items.filter((x) => x.status === 'done' && x.path && x.sha);
  const working = uploads.items.some((x) => x.status === 'working');

  async function submitFiles() {
    if (!taskId || ready.length === 0 || saving) return;
    setSaving(true);
    setError(null);
    setCheckWarning(null);
    setSent(false);
    try {
      const files = ready.map((x) => ({
        task_id: taskId,
        path: x.path!,
        file_name: x.name.slice(0, 200),
        extracted_text: x.text ?? null,
        unreadable: x.unreadable ?? false,
      }));
      try {
        await precheck(a.id, files, []);
      } catch (cause) {
        const failure = cause as { code?: string; details?: string; hint?: string; status?: number; message?: string };
        console.error('[AWJ] activity pre-submit check failed', {
          assignmentId: a.id,
          code: failure.code,
          status: failure.status,
          message: failure.message ?? String(cause),
          details: failure.details,
          hint: failure.hint,
        });
        setCheckWarning('تعذّر الفحص التلقائي، يمكنك التسليم');
      }
      const { data, error: rpcError } = await supabase!.rpc('submit_assignment', {
        p_assignment: a.id,
        p_files: ready.map((x) => ({
          task_id: taskId,
          path: x.path,
          file_name: x.name.slice(0, 200),
          sha256: x.sha,
          extracted_text: x.text ?? null,
          unreadable: x.unreadable ?? null,
          dhash: x.dhash ?? null,
        })),
        p_answers: [],
        p_declared: true,
      });
      if (rpcError) {
        console.error('[AWJ] activity submit_assignment failed', {
          assignmentId: a.id,
          code: rpcError.code,
          message: rpcError.message,
          details: rpcError.details,
        });
        setError(submitErrorMessage(rpcError.message).text);
        return;
      }
      if (!data) throw new Error('submit_assignment returned no result');
      uploads.reset();
      setSent(true);
      await queryClient.invalidateQueries({ queryKey: ['submissions', a.id] });
    } catch (cause) {
      console.error('[AWJ] activity submission failed', {
        assignmentId: a.id,
        message: cause instanceof Error ? cause.message : String(cause),
      });
      setError(submitErrorMessage(cause instanceof Error ? cause.message : String(cause)).text);
    } finally {
      setSaving(false);
    }
  }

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
          className={cn(btn({ size: 'xl' }), 'h-16 rounded-2xl font-display text-xl font-bold')}
        >
          <Camera className="h-6 w-6" />
          {latest ? 'صوّر وسلّم مرة أخرى' : '📷 صوّر وسلّم'}
        </Link>
      )}

      {open && taskId && (
        <section className="rounded-2xl border border-card-border bg-card p-4 sm:p-5">
          <h2 className="font-display font-semibold">أو أرفق ملفاً من جهازك</h2>
          <p className="mt-1 text-xs text-muted-foreground">PDF، Word، PowerPoint، صورة أو فيديو · 10MB (الفيديو 50MB)</p>
          <UploadZone taskLetter="A" items={uploads.items} onAdd={(files) => uploads.add(taskId, files)} onRemove={uploads.remove} />
          {error && <p role="alert" className="mt-3 rounded-xl border border-status-red-border bg-status-red-soft px-3 py-2 text-sm text-status-red">{error}</p>}
          {checkWarning && <p role="status" className="mt-3 rounded-xl border border-status-yellow-border bg-status-yellow-soft px-3 py-2 text-sm">{checkWarning}</p>}
          {sent && <p role="status" className="mt-3 text-sm font-semibold text-status-green">✓ وصل الملف للأستاذ</p>}
          <button
            type="button"
            onClick={() => void submitFiles()}
            disabled={saving || working || ready.length === 0}
            data-testid="button-submit-activity-files"
            className={cn(btn({ size: 'lg' }), 'mt-3 w-full')}
          >
            {saving ? 'جارٍ التسليم…' : 'سلّم الملفات'}
          </button>
        </section>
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
