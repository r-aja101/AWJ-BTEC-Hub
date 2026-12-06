import { RefreshCw } from 'lucide-react';
import { STATUS_CLASSES, StatusBadge } from '@/components/shared';
import { GradeLetter } from './GradeLetter';
import { GRADE_LABEL, RESULT_LABEL, RESULT_TONE, VERDICT_LABEL, VERDICT_TONE, type MyResult } from '@/lib/grading';
import { formatShort } from '@/lib/submissions';
import { cn } from '@/lib/utils';

/** Student "نتيجتي": shown only after the teacher sent the feedback. */
export function MyResultCard({ r, onNewVersion }: { r: MyResult; onNewVersion?: () => void }) {
  const revision = r.result === 'needs_revision';
  const missing = r.marks.filter((m) => m.verdict !== 'met');
  return (
    <section
      data-testid="section-my-result"
      className={cn(
        'rounded-2xl border bg-card p-4 sm:p-5 animate-rise',
        revision ? 'border-status-yellow-border' : 'border-status-green-border',
      )}
    >
      <div className="flex flex-wrap items-center gap-3">
        <GradeLetter grade={r.grade} />
        <div className="min-w-0 flex-1">
          <h2 className="font-display text-lg font-bold">نتيجتي</h2>
          <div className="text-xs text-muted-foreground">
            {GRADE_LABEL[r.grade]} · <span dir="ltr">v{r.version}</span> · {formatShort(r.sent_at)}
          </div>
        </div>
        <StatusBadge tone={RESULT_TONE[r.result]} label={RESULT_LABEL[r.result]} data-testid="badge-result" />
      </div>

      {!r.is_latest && (
        <p className="mt-3 text-xs text-muted-foreground">هذه نتيجة نسخة سابقة، وأستاذك لم يصحّح نسختك الجديدة بعد.</p>
      )}

      <ul className="mt-4 flex flex-wrap gap-1.5">
        {r.marks.map((m) => {
          const c = m.verdict ? STATUS_CLASSES[VERDICT_TONE[m.verdict]] : null;
          return (
            <li
              key={m.criterion_id}
              data-testid={`result-mark-${m.code}`}
              title={m.verdict ? VERDICT_LABEL[m.verdict] : 'لم يتحقق'}
              className={cn(
                'inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-semibold',
                c ? cn(c.soft, c.border, c.text) : 'border-status-red-border bg-status-red-soft text-status-red',
              )}
            >
              <span aria-hidden>{m.verdict === 'met' ? '✅' : m.verdict === 'partial' ? '⚠️' : '❌'}</span>
              <span dir="ltr">{m.code}</span>
            </li>
          );
        })}
      </ul>

      <p dir="auto" data-testid="text-feedback" className="mt-4 whitespace-pre-wrap text-sm leading-7">{r.body}</p>

      {revision && r.is_latest && (
        <div className="mt-4 rounded-xl border border-status-yellow-border bg-status-yellow-soft p-3">
          <div className="text-sm font-semibold text-status-yellow">المطلوب لتعديل عملك</div>
          <ul className="mt-2 flex flex-col gap-1.5 text-sm">
            {missing.map((m) => (
              <li key={m.criterion_id} className="flex gap-2">
                <span dir="ltr" className="shrink-0 font-display font-bold">{m.code}</span>
                <span dir="auto" className="text-muted-foreground">
                  {m.note ?? m.description}
                </span>
              </li>
            ))}
          </ul>
          {onNewVersion && (
            <button
              type="button"
              onClick={onNewVersion}
              data-testid="button-result-new-version"
              className="mt-3 inline-flex h-11 items-center gap-2 rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground transition-opacity hover:opacity-90"
            >
              <RefreshCw className="h-4 w-4" />
              سلّم نسخة جديدة
            </button>
          )}
        </div>
      )}
    </section>
  );
}
