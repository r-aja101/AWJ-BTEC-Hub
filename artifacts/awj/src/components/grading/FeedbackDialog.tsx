import { useState } from 'react';
import { Send } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { GradeLetter } from './GradeLetter';
import { RESULT_LABEL, type FeedbackResult, type Grade } from '@/lib/grading';

interface Props {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  initialBody: string;
  extras: { id: string; name: string; text: string }[];
  grade: Grade;
  result: FeedbackResult;
  alreadySent: boolean;
  onSend: (body: string) => Promise<boolean>;
}

/** The composed paragraph in a simple editor, then "أرسل". */
export function FeedbackDialog({ open, onOpenChange, initialBody, extras, grade, result, alreadySent, onSend }: Props) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto" dir="rtl">
        {open && <Editor key={initialBody} {...{ initialBody, extras, grade, result, alreadySent, onSend }} />}
      </DialogContent>
    </Dialog>
  );
}

function Editor({ initialBody, extras, grade, result, alreadySent, onSend }: Omit<Props, 'open' | 'onOpenChange'>) {
  const [body, setBody] = useState(initialBody);
  const [busy, setBusy] = useState(false);
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-3">
        <GradeLetter grade={grade} />
        <div>
          <DialogTitle className="font-display text-xl">الفيدباك</DialogTitle>
          <DialogDescription>
            الحالة بعد الإرسال: <span className={result === 'graded' ? 'text-status-green' : 'text-status-yellow'}>{RESULT_LABEL[result]}</span>
          </DialogDescription>
        </div>
      </div>
      {alreadySent && <p className="text-xs text-status-yellow">أُرسل فيدباك لهذا التسليم من قبل، والإرسال الآن يستبدله.</p>}
      <textarea
        value={body}
        onChange={(e) => setBody(e.target.value)}
        maxLength={5000}
        rows={9}
        dir="auto"
        data-testid="input-feedback"
        className="w-full resize-y rounded-xl border border-input bg-background p-3 text-sm leading-7 outline-none focus:border-primary focus:ring-2 focus:ring-primary/25"
      />
      {extras.length > 0 && (
        <div className="flex flex-col gap-2">
          <div className="text-xs font-medium text-muted-foreground">يُضاف لكل طالب عدّلت له معياراً:</div>
          {extras.map((x) => (
            <div key={x.id} className="rounded-lg border border-border bg-background p-2 text-xs">
              <span className="font-semibold">{x.name}: </span>
              <span dir="auto" className="text-muted-foreground">{x.text}</span>
            </div>
          ))}
        </div>
      )}
      <button
        type="button"
        disabled={busy || !body.trim()}
        onClick={async () => {
          setBusy(true);
          await onSend(body.trim());
          setBusy(false);
        }}
        data-testid="button-send-feedback"
        className="inline-flex h-12 items-center justify-center gap-2 rounded-xl bg-primary px-5 font-semibold text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-50"
      >
        <Send className="h-4 w-4" />
        {busy ? 'جارٍ الإرسال…' : 'أرسل'}
      </button>
    </div>
  );
}
