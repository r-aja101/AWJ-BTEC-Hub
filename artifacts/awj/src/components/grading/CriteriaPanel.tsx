import { useState } from 'react';
import { UserCog, X } from 'lucide-react';
import { STATUS_CLASSES } from '@/components/shared';
import type { TaskRow } from '@/lib/assignments';
import { VERDICTS, VERDICT_LABEL, VERDICT_TONE, type Verdict } from '@/lib/grading';
import { cn } from '@/lib/utils';

export interface LocalMark {
  verdict: Verdict;
  note: string | null;
}
export type MarkMap = Record<string, LocalMark>;
export const markKey = (criterion: string, student: string | null = null) => `${criterion}|${student ?? ''}`;

interface Props {
  tasks: TaskRow[];
  marks: MarkMap;
  recipients: { id: string; name: string }[];
  isGroup: boolean;
  onMark: (criterion: string, verdict: Verdict | null, student?: string | null) => void;
  onNote: (criterion: string, note: string) => void;
}

/** Left side of the grading screen: criteria by task, ✅ / ⚠️ / ❌ + optional note. */
export function CriteriaPanel({ tasks, marks, recipients, isGroup, onMark, onNote }: Props) {
  const [openOverride, setOpenOverride] = useState<string | null>(null);

  return (
    <div className="flex flex-col gap-5">
      {tasks.map((t) => (
        <section key={t.id}>
          <h3 className="mb-2 font-display font-semibold">
            Task {t.letter}
            {t.title && <span dir="auto" className="ms-2 text-sm font-normal text-muted-foreground">{t.title}</span>}
          </h3>
          <ul className="flex flex-col gap-2">
            {t.criteria.map((c) => {
              const base = marks[markKey(c.id)];
              const overridden = recipients.filter((r) => marks[markKey(c.id, r.id)]);
              return (
                <li key={c.id} data-testid={`criterion-${c.code}`} className="rounded-xl border border-border bg-background p-3">
                  <div className="flex items-start gap-2">
                    <span dir="ltr" className="mt-0.5 shrink-0 rounded-md bg-card px-1.5 py-0.5 font-display text-sm font-bold">{c.code}</span>
                    <p dir="auto" className="min-w-0 flex-1 text-sm text-muted-foreground line-clamp-3" title={c.description}>{c.description}</p>
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-1.5">
                    <VerdictButtons value={base?.verdict ?? null} onChange={(v) => onMark(c.id, v)} testId={`verdict-${c.code}`} />
                    {isGroup && recipients.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setOpenOverride(openOverride === c.id ? null : c.id)}
                        data-testid={`button-override-${c.code}`}
                        aria-label="تعديل لطالب"
                        title="تعديل لطالب بعينه"
                        className={cn(
                          'ms-auto inline-flex h-8 items-center gap-1 rounded-lg px-2 text-xs transition-colors',
                          overridden.length ? 'text-primary' : 'text-muted-foreground hover:text-foreground',
                        )}
                      >
                        <UserCog className="h-4 w-4" />
                        {overridden.length > 0 && <span className="num">{overridden.length}</span>}
                      </button>
                    )}
                  </div>
                  {base && (
                    <NoteInput
                      key={`${c.id}:${base.note ?? ''}`}
                      initial={base.note ?? ''}
                      onSave={(n) => onNote(c.id, n)}
                      testId={`input-note-${c.code}`}
                    />
                  )}
                  {isGroup && (openOverride === c.id || overridden.length > 0) && (
                    <div className="mt-2 flex flex-col gap-1.5 border-t border-border/60 pt-2">
                      {(openOverride === c.id ? recipients : overridden).map((r) => {
                        const o = marks[markKey(c.id, r.id)];
                        return (
                          <div key={r.id} className="flex flex-wrap items-center gap-1.5 text-xs">
                            <span className="min-w-20 flex-1 truncate">{r.name}</span>
                            {openOverride === c.id ? (
                              <>
                                <VerdictButtons small value={o?.verdict ?? null} onChange={(v) => onMark(c.id, v, r.id)} testId={`override-${c.code}-${r.id}`} />
                                {o && (
                                  <button type="button" aria-label="إلغاء التعديل" onClick={() => onMark(c.id, null, r.id)} className="flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground hover:text-foreground">
                                    <X className="h-3.5 w-3.5" />
                                  </button>
                                )}
                              </>
                            ) : (
                              o && <span className={STATUS_CLASSES[VERDICT_TONE[o.verdict]].text}>{VERDICT_LABEL[o.verdict]}</span>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}

export function VerdictButtons({ value, onChange, small, testId }: { value: Verdict | null; onChange: (v: Verdict | null) => void; small?: boolean; testId: string }) {
  return (
    <div className="flex gap-1.5" role="radiogroup">
      {VERDICTS.map((v) => {
        const active = value === v.value;
        const c = STATUS_CLASSES[v.tone];
        return (
          <button
            key={v.value}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => onChange(active ? null : v.value)}
            data-testid={`${testId}-${v.value}`}
            className={cn(
              'inline-flex items-center gap-1 rounded-lg border font-medium transition-colors',
              small ? 'h-7 px-2 text-[11px]' : 'h-9 px-2.5 text-xs',
              active ? cn(c.soft, c.border, c.text) : 'border-border text-muted-foreground hover:border-foreground/30 hover:text-foreground',
            )}
          >
            <span aria-hidden>{v.icon}</span>
            {v.label}
          </button>
        );
      })}
    </div>
  );
}

function NoteInput({ initial, onSave, testId }: { initial: string; onSave: (n: string) => void; testId: string }) {
  const [v, setV] = useState(initial);
  return (
    <input
      value={v}
      maxLength={500}
      dir="auto"
      placeholder="ملاحظة (اختياري)"
      onChange={(e) => setV(e.target.value)}
      onBlur={() => v.trim() !== initial.trim() && onSave(v)}
      onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
      data-testid={testId}
      className="mt-2 h-9 w-full rounded-lg border border-input bg-card px-3 text-sm outline-none placeholder:text-muted-foreground/60 focus:border-primary"
    />
  );
}
