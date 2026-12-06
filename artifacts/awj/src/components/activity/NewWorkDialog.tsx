import { useState, type FormEvent, type ReactNode } from 'react';
import { useLocation } from 'wouter';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Loader2, Plus } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { activityErrorMessage, saveActivity, todayDueLocal } from '@/lib/activities';
import { isoToAmmanLocal } from '@/lib/assignments';
import { cn } from '@/lib/utils';
import { btn } from '@/components/shared/kit';

interface ClassOption {
  id: string;
  name: string;
}

/** "+ جديد": one question — 📋 مهمة رسمية (the assignment editor) or ⚡ نشاط صفي (quick form). */
export function NewWorkButton({ classes, classId, size = 'lg', variant = 'primary', renderTrigger }: {
  classes: ClassOption[];
  classId: string | null;
  size?: 'lg' | 'md';
  /** outline when another action is the page's main one */
  variant?: 'primary' | 'outline';
  /** Custom trigger (e.g. the sidebar item); default is the purple "+ جديد" button. */
  renderTrigger?: (open: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<'choose' | 'activity'>('choose');
  const [, navigate] = useLocation();

  function toggle(v: boolean) {
    setOpen(v);
    if (!v) setStep('choose');
  }

  return (
    <>
      {renderTrigger ? renderTrigger(() => setOpen(true)) : <button
        type="button"
        onClick={() => setOpen(true)}
        data-testid="button-new-work"
        className={cn(
          'inline-flex items-center gap-2 rounded-xl font-semibold transition-opacity hover:opacity-90',
          variant === 'primary' ? 'bg-primary text-primary-foreground' : 'border border-border bg-card/40 text-foreground hover:border-primary/60',
          size === 'lg' ? 'h-12 px-5' : 'h-11 px-4 text-sm',
        )}
      >
        <Plus className="h-4 w-4" />
        أنشئ واجباً
      </button>}
      <Dialog open={open} onOpenChange={toggle}>
        <DialogContent className="max-w-md">
          {step === 'choose' ? (
            <>
              <DialogHeader>
                <DialogTitle className="font-display text-xl">ماذا تريد أن تنشئ؟</DialogTitle>
                <DialogDescription className="sr-only">مهمة رسمية أو نشاط صفي</DialogDescription>
              </DialogHeader>
              <div className="mt-2 grid gap-3">
                <button
                  type="button"
                  onClick={() => navigate(classId ? `/t/assignments/new?class=${classId}` : '/t/assignments/new')}
                  data-testid="button-new-official"
                  className="flex flex-col items-start gap-1 rounded-2xl border border-border bg-card p-5 text-start transition-colors hover:border-primary/60"
                >
                  <span className="font-display text-xl font-bold">📋 مهمة رسمية</span>
                  <span className="text-sm text-muted-foreground">مهام ومعايير P/M/D وتصحيح وعلامات</span>
                </button>
                <button
                  type="button"
                  onClick={() => setStep('activity')}
                  data-testid="button-new-activity"
                  className="flex flex-col items-start gap-1 rounded-2xl border border-border bg-card p-5 text-start transition-colors hover:border-primary/60"
                >
                  <span className="font-display text-xl font-bold">⚡ نشاط صفي</span>
                  <span className="text-sm text-muted-foreground">اسم وQR على الشاشة، والطلاب يصوّرون ويسلّمون</span>
                </button>
              </div>
            </>
          ) : (
            <>
              <DialogHeader>
                <DialogTitle className="font-display text-xl">⚡ نشاط صفي</DialogTitle>
                <DialogDescription className="sr-only">اسم النشاط ووصفه وموعده</DialogDescription>
              </DialogHeader>
              <ActivityForm
                classes={classes}
                classId={classId}
                onSaved={(id) => navigate(`/t/activities/${id}`)}
              />
            </>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

/** Create (no `initial`) or edit an activity. */
export function ActivityForm({
  classes,
  classId,
  initial,
  onSaved,
}: {
  classes: ClassOption[];
  classId: string | null;
  initial?: { id: string; title: string; description: string | null; due_at: string };
  onSaved: (id: string) => void;
}) {
  const queryClient = useQueryClient();
  const [title, setTitle] = useState(initial?.title ?? '');
  const [description, setDescription] = useState(initial?.description ?? '');
  const [due, setDue] = useState(initial ? isoToAmmanLocal(initial.due_at) : todayDueLocal());
  const [cls, setCls] = useState(classId ?? classes[0]?.id ?? '');
  const [error, setError] = useState<string | null>(null);

  const save = useMutation({
    mutationFn: () => saveActivity({ id: initial?.id ?? crypto.randomUUID(), classId: cls, title: title.trim(), description, dueLocal: due }),
    onSuccess: (id) => {
      void queryClient.invalidateQueries({ queryKey: ['class-assignments'] });
      void queryClient.invalidateQueries({ queryKey: ['radar'] });
      void queryClient.invalidateQueries({ queryKey: ['activity', id] });
      onSaved(id);
    },
    onError: (e) => setError(activityErrorMessage(e instanceof Error ? e.message : String((e as { message?: string })?.message ?? ''))),
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (title.trim().length < 2) return setError(activityErrorMessage('AWJ_INVALID_TITLE'));
    if (!cls) return setError('اختر الصف');
    save.mutate();
  }

  const input = 'h-12 w-full rounded-xl border border-input bg-card px-4 text-base outline-none focus:border-primary focus:ring-2 focus:ring-primary/25';
  return (
    <form onSubmit={submit} noValidate className="mt-2 flex flex-col gap-4">
      <label className="flex flex-col gap-2 text-sm font-medium">
        اسم النشاط
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          maxLength={120}
          placeholder="مثال: تحضير طبق اليوم"
          autoFocus
          data-testid="input-activity-title"
          className={input}
        />
      </label>
      <label className="flex flex-col gap-2 text-sm font-medium">
        وصف قصير (اختياري)
        <textarea
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          maxLength={500}
          rows={2}
          data-testid="input-activity-description"
          className="w-full rounded-xl border border-input bg-card px-4 py-3 text-base outline-none focus:border-primary focus:ring-2 focus:ring-primary/25"
        />
      </label>
      <div className="grid gap-4 sm:grid-cols-2">
        {!initial && classes.length > 1 && (
          <label className="flex flex-col gap-2 text-sm font-medium">
            الصف
            <select value={cls} onChange={(e) => setCls(e.target.value)} data-testid="select-activity-class" className={input}>
              {classes.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
          </label>
        )}
        <label className={cn('flex flex-col gap-2 text-sm font-medium', (initial || classes.length <= 1) && 'sm:col-span-2')}>
          ينتهي
          <input type="datetime-local" dir="ltr" value={due} onChange={(e) => setDue(e.target.value)} data-testid="input-activity-due" className={input} />
        </label>
      </div>
      {error && <p className="rounded-xl border border-status-red-border bg-status-red-soft px-3 py-2 text-sm" data-testid="activity-form-error">{error}</p>}
      <button
        type="submit"
        disabled={save.isPending}
        data-testid="button-save-activity"
        className={btn({ size: 'lg' })}
      >
        {save.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
        {initial ? 'احفظ' : 'أنشئ النشاط'}
      </button>
    </form>
  );
}
