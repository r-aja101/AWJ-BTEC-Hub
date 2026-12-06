import { STATUS_CLASSES, StatusBadge } from '@/components/shared';
import { GradeLetter } from './GradeLetter';
import { InfoTip } from '@/components/shared/InfoTip';
import { GRADE_LABEL, RESULT_LABEL, RESULT_TONE, VERDICT_LABEL, VERDICT_TONE, type MyResult } from '@/lib/grading';
import { formatShort } from '@/lib/submissions';
import { cn } from '@/lib/utils';

/**
 * Student "نتيجتي": shown only after the teacher sent the feedback. Pearson: the status is only
 * "تم التقييم", and nothing here tells the student how to improve (no "سلّم نسخة جديدة").
 */
export function MyResultCard({ r }: { r: MyResult }) {
  return (
    <section
      data-testid="section-my-result"
      className="rounded-2xl border border-card-border bg-card p-4 sm:p-5 animate-rise"
    >
      <div className="flex flex-wrap items-center gap-3">
        <GradeLetter grade={r.grade} />
        <div className="min-w-0 flex-1">
          <h2 className="font-display text-lg font-bold">نتيجتي</h2>
          <div className="flex items-center gap-1 text-xs text-muted-foreground">
            <span className="font-semibold text-foreground">{GRADE_LABEL[r.grade]}</span>
            <InfoTip term="grades" label="التقدير" />
            <span>· وصلت {formatShort(r.sent_at)}</span>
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
    </section>
  );
}
