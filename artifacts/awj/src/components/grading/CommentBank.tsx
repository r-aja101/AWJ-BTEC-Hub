import { useState, type FormEvent } from 'react';
import { Check, Plus } from 'lucide-react';
import type { BankComment } from '@/lib/grading';
import { ImperativeWarning } from './ImperativeWarning';
import { cn } from '@/lib/utils';

/** Bank chips: click adds / removes; a typed comment is added and saved to the bank. */
export function CommentBank({ bank, selected, onChange }: { bank: BankComment[]; selected: string[]; onChange: (next: string[]) => void }) {
  const [text, setText] = useState('');
  const chips = [...bank.map((b) => b.text), ...selected.filter((s) => !bank.some((b) => b.text === s))];

  function add(e: FormEvent) {
    e.preventDefault();
    const t = text.trim();
    if (!t) return;
    if (!selected.includes(t)) onChange([...selected, t]);
    setText('');
  }

  return (
    <section data-testid="section-comment-bank">
      <h3 className="mb-2 font-display font-semibold">بنك التعليقات</h3>
      <div className="flex flex-wrap gap-1.5">
        {chips.map((c, i) => {
          const on = selected.includes(c);
          return (
            <button
              key={c}
              type="button"
              onClick={() => onChange(on ? selected.filter((x) => x !== c) : [...selected, c])}
              data-testid={`chip-comment-${i}`}
              aria-pressed={on}
              dir="auto"
              className={cn(
                'inline-flex items-center gap-1 rounded-full border px-3 py-1.5 text-xs transition-colors',
                on ? 'border-primary bg-primary/15 text-primary' : 'border-border text-muted-foreground hover:border-primary/50 hover:text-foreground',
              )}
            >
              {on && <Check className="h-3 w-3" />}
              {c}
            </button>
          );
        })}
      </div>
      <form onSubmit={add} className="mt-2 flex gap-2">
        <input
          value={text}
          maxLength={300}
          dir="auto"
          placeholder="اكتب تعليقاً جديداً…"
          onChange={(e) => setText(e.target.value)}
          data-testid="input-new-comment"
          className="h-9 min-w-0 flex-1 rounded-lg border border-input bg-card px-3 text-sm outline-none placeholder:text-muted-foreground/60 focus:border-primary"
        />
        <button
          type="submit"
          aria-label="أضف التعليق"
          data-testid="button-add-comment"
          disabled={!text.trim()}
          className="flex h-9 w-9 items-center justify-center rounded-lg border border-border text-muted-foreground transition-colors hover:text-foreground disabled:opacity-40"
        >
          <Plus className="h-4 w-4" />
        </button>
      </form>
      <ImperativeWarning text={text} className="mt-1.5" />
    </section>
  );
}
