import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { MessageCircle } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useToast } from '@/hooks/use-toast';
import { supabase } from '@/lib/supabase';
import { ammanLocalToIso, formatDue, isoToAmmanLocal } from '@/lib/assignments';
import { whatsappShareUrl } from '@/lib/classes';
import { radarErrorMessage, reminderText, rowTarget, type RadarRow } from '@/lib/radar';
import { cn } from '@/lib/utils';

export type RadarAction = { kind: 'remind' | 'extend' | 'ask'; row: RadarRow } | null;

const TITLES = { remind: 'ذكّره', extend: 'مدّد الموعد', ask: 'اسأله' } as const;

/** The three quick-action dialogs of a radar row (one open at a time). */
export function RadarDialogs({ action, onClose, classId }: { action: RadarAction; onClose: () => void; classId: string }) {
  return (
    <Dialog open={!!action} onOpenChange={(o) => !o && onClose()}>
      <DialogContent dir="rtl" className="max-w-md rounded-2xl border-card-border bg-card text-start [&>button]:left-4 [&>button]:right-auto">
        {action && (
          <>
            <DialogHeader className="text-start sm:text-start">
              <DialogTitle className="font-display">{TITLES[action.kind]}</DialogTitle>
              <DialogDescription dir="auto">
                {action.row.name} · {action.row.title}
              </DialogDescription>
            </DialogHeader>
            {action.kind === 'remind' && <RemindForm row={action.row} onDone={onClose} classId={classId} />}
            {action.kind === 'extend' && <ExtendForm row={action.row} onDone={onClose} classId={classId} />}
            {action.kind === 'ask' && <AskForm row={action.row} onDone={onClose} />}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

const inputCls =
  'w-full rounded-xl border border-input bg-background p-3 text-sm outline-none focus:border-primary focus:ring-2 focus:ring-primary/25';
const primaryBtn =
  'inline-flex h-12 flex-1 items-center justify-center gap-2 rounded-xl bg-primary px-4 font-semibold text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-60';

function useSend() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function send(fn: string, args: Record<string, unknown>) {
    setBusy(true);
    setError(null);
    const { data, error: e } = await supabase!.rpc(fn, args);
    setBusy(false);
    if (e) {
      setError(radarErrorMessage(e.message));
      return null;
    }
    return data ?? true;
  }
  return { busy, error, send };
}

function RemindForm({ row, onDone, classId }: { row: RadarRow; onDone: () => void; classId: string }) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { busy, error, send } = useSend();
  const [message, setMessage] = useState('');
  async function submit() {
    const n = await send('remind_owner', { p_assignment: row.assignment_id, ...rowTarget(row), p_message: message.trim() || null });
    if (n === null) return;
    toast({ title: row.owner_group ? `وصل التنبيه لـ ${n} طلاب` : 'وصل التنبيه' });
    void queryClient.invalidateQueries({ queryKey: ['radar', classId] });
    onDone();
  }
  return (
    <div className="flex flex-col gap-3">
      <textarea
        value={message}
        onChange={(e) => setMessage(e.target.value)}
        maxLength={500}
        rows={3}
        dir="auto"
        placeholder={`تذكير بواجب «${row.title}»`}
        data-testid="input-remind-message"
        className={inputCls}
      />
      {error && <p className="text-sm text-status-red">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={() => void submit()} disabled={busy} data-testid="button-send-reminder" className={primaryBtn}>
          أرسل تنبيهاً
        </button>
        <a
          href={whatsappShareUrl(reminderText(row, message))}
          target="_blank"
          rel="noreferrer"
          data-testid="link-remind-whatsapp"
          className="inline-flex h-12 items-center justify-center gap-2 rounded-xl border border-border px-4 font-semibold transition-colors hover:border-status-green-border hover:text-status-green"
        >
          <MessageCircle className="h-4 w-4" />
          واتساب
        </a>
      </div>
    </div>
  );
}

function defaultExtension(row: RadarRow) {
  const base = Math.max(new Date(row.due_at).getTime(), Date.now());
  return `${isoToAmmanLocal(new Date(base + 2 * 86400e3).toISOString()).slice(0, 10)}T23:59`;
}

function ExtendForm({ row, onDone, classId }: { row: RadarRow; onDone: () => void; classId: string }) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { busy, error, send } = useSend();
  const [local, setLocal] = useState(() => defaultExtension(row));
  const [localError, setLocalError] = useState<string | null>(null);
  async function submit() {
    const iso = ammanLocalToIso(local);
    if (!iso || new Date(iso).getTime() <= Math.max(Date.now(), new Date(row.due_at).getTime() - 1)) {
      setLocalError('اختر موعداً بعد الموعد الحالي');
      return;
    }
    setLocalError(null);
    const r = await send('extend_deadline', { p_assignment: row.assignment_id, p_due: iso, ...rowTarget(row) });
    if (r === null) return;
    toast({ title: `مُدّد الموعد إلى ${formatDue(iso)}` });
    void queryClient.invalidateQueries({ queryKey: ['radar', classId] });
    onDone();
  }
  return (
    <div className="flex flex-col gap-3">
      <div className="text-sm text-muted-foreground">
        الموعد الحالي{row.extended ? ' (ممدّد)' : ''}: <span className="text-foreground">{formatDue(row.due_at)}</span>
      </div>
      <label className="text-sm font-medium" htmlFor="extend-due">الموعد الجديد</label>
      <input
        id="extend-due"
        type="datetime-local"
        value={local}
        onChange={(e) => {
          setLocal(e.target.value);
          setLocalError(null);
        }}
        dir="ltr"
        data-testid="input-extend-due"
        className={cn(inputCls, 'h-12 py-0', localError && 'border-status-red')}
      />
      {row.owner_group && <p className="text-xs text-muted-foreground">للمجموعة كاملة فقط، لا يتغيّر موعد بقية الصف.</p>}
      {(localError || error) && <p className="text-sm text-status-red">{localError ?? error}</p>}
      <button type="button" onClick={() => void submit()} disabled={busy} data-testid="button-confirm-extend" className={primaryBtn}>
        مدّد
      </button>
    </div>
  );
}

function AskForm({ row, onDone }: { row: RadarRow; onDone: () => void }) {
  const { toast } = useToast();
  const { busy, error, send } = useSend();
  const [question, setQuestion] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);
  async function submit() {
    if (question.trim().length < 2) {
      setLocalError('اكتب سؤالك');
      return;
    }
    setLocalError(null);
    const r = await send('ask_owner', { p_assignment: row.assignment_id, p_question: question.trim(), ...rowTarget(row) });
    if (r === null) return;
    toast({ title: 'وصل سؤالك' });
    onDone();
  }
  return (
    <div className="flex flex-col gap-3">
      <textarea
        value={question}
        onChange={(e) => {
          setQuestion(e.target.value);
          setLocalError(null);
        }}
        maxLength={500}
        rows={3}
        dir="auto"
        autoFocus
        placeholder="مثال: لماذا اخترت هذا المثال في المهمة A؟"
        data-testid="input-ask-question"
        className={cn(inputCls, localError && 'border-status-red')}
      />
      {(localError || error) && <p className="text-sm text-status-red">{localError ?? error}</p>}
      <button type="button" onClick={() => void submit()} disabled={busy} data-testid="button-send-question" className={primaryBtn}>
        أرسل السؤال
      </button>
    </div>
  );
}
