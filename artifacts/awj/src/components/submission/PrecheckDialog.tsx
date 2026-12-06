import { useMemo } from 'react';
import { Loader2 } from 'lucide-react';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { checkLines, type PrecheckResult } from '@/lib/precheck';
import { cn } from '@/lib/utils';

/**
 * "فحص قبل التسليم": ✅ / ⚠️ per line; "بند تأكيد" lines are ticked here.
 * All ✅ → one "سلّم" button; any ⚠️ → "ارجع وكمّل" + "سلّم هكذا".
 */
export function PrecheckDialog({
  report,
  unavailable = false,
  confirmed,
  onToggle,
  onBack,
  onSubmit,
  busy,
}: {
  report: PrecheckResult | null;
  unavailable?: boolean;
  confirmed: number[];
  onToggle: (position: number) => void;
  onBack: () => void;
  onSubmit: () => void;
  busy: boolean;
}) {
  const lines = useMemo(
    () => (report ? checkLines(report.items, report.due_at).map((l) => (l.confirm ? { ...l, ok: confirmed.includes(l.confirm) } : l)) : []),
    [report, confirmed],
  );
  const allOk = unavailable || lines.every((l) => l.ok);
  const warnings = lines.filter((l) => !l.ok).length;

  return (
    <AlertDialog open={!!report || unavailable} onOpenChange={(o) => !o && !busy && onBack()}>
      <AlertDialogContent dir="rtl" data-testid="dialog-precheck">
        <AlertDialogHeader className="text-start sm:text-start">
          <AlertDialogTitle>فحص قبل التسليم</AlertDialogTitle>
          <AlertDialogDescription>
            {unavailable
              ? 'تعذّر الفحص التلقائي، يمكنك التسليم.'
              : allOk
                ? 'كل شيء جاهز.'
                : `${warnings === 1 ? 'بند واحد يحتاج' : `${warnings} بنود تحتاج`} انتباهك. أستاذك سيرى هذه الملاحظات إذا سلّمت هكذا.`}
          </AlertDialogDescription>
        </AlertDialogHeader>

        {unavailable ? (
          <p role="status" className="rounded-xl border border-status-yellow-border bg-status-yellow-soft px-3 py-3 text-sm">
            تعذّر الفحص التلقائي، يمكنك التسليم
          </p>
        ) : (
        <ul className="flex max-h-[55vh] flex-col gap-1.5 overflow-y-auto" data-testid="list-precheck">
          {lines.map((l) =>
            l.confirm ? (
              <li key={l.key}>
                <label className={cn('flex cursor-pointer items-start gap-3 rounded-xl border px-3 py-2.5 text-sm', l.ok ? 'border-status-green-border bg-status-green-soft' : 'border-status-yellow-border bg-status-yellow-soft')}>
                  <input
                    type="checkbox"
                    checked={l.ok}
                    onChange={() => onToggle(l.confirm!)}
                    data-testid={`checkbox-confirm-${l.confirm}`}
                    className="mt-0.5 h-5 w-5 shrink-0 cursor-pointer accent-[hsl(var(--primary))]"
                  />
                  <span dir="auto" className="flex-1">{l.text}</span>
                </label>
              </li>
            ) : (
              <li key={l.key} data-testid={`precheck-${l.key}`} data-ok={l.ok} className={cn('flex items-start gap-2.5 rounded-xl px-3 py-2 text-sm', !l.ok && 'bg-status-yellow-soft')}>
                <span className="shrink-0">{l.ok ? '✅' : '⚠️'}</span>
                <span dir="auto" className="flex-1">{l.text}</span>
              </li>
            ),
          )}
        </ul>
        )}

        <AlertDialogFooter className="gap-2 sm:flex-row-reverse sm:justify-start">
          <button
            type="button"
            onClick={onSubmit}
            disabled={busy}
            data-testid={allOk ? 'button-precheck-submit' : 'button-submit-anyway'}
            className={cn(
              'inline-flex h-11 items-center justify-center gap-2 rounded-xl px-5 font-semibold transition-opacity disabled:opacity-60',
              allOk ? 'bg-primary text-primary-foreground hover:opacity-90' : 'border border-border hover:border-primary/60',
            )}
          >
            {busy && <Loader2 className="h-4 w-4 animate-spin" />}
            {allOk ? 'سلّم' : 'سلّم هكذا'}
          </button>
          {(!allOk || unavailable) && (
            <AlertDialogCancel
              data-testid="button-precheck-back"
              disabled={busy}
              className="h-11 rounded-xl border-0 bg-primary px-5 font-semibold text-primary-foreground hover:bg-primary/90 hover:text-primary-foreground"
            >
              {unavailable ? 'عودة' : 'ارجع وكمّل'}
            </AlertDialogCancel>
          )}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
