import { useState } from 'react';
import { cn } from '@/lib/utils';

/**
 * Mandatory authenticity checkbox (Pearson). The action next to it stays disabled until it is ticked.
 * `compact`: one line (for the phone's bottom bar) with "اقرأ كاملاً" to unfold the full text.
 */
export function DeclarationCheck({ text, checked, onChange, className, testId, compact }: {
  text: string;
  checked: boolean;
  onChange: (v: boolean) => void;
  className?: string;
  testId: string;
  compact?: boolean;
}) {
  const [full, setFull] = useState(!compact);
  return (
    <div
      className={cn(
        'flex items-start gap-2 rounded-xl border p-3 text-sm leading-6 transition-colors',
        checked ? 'border-primary/50 bg-primary/5' : 'border-border bg-card hover:border-primary/40',
        className,
      )}
    >
      <label className="flex min-w-0 flex-1 cursor-pointer items-start gap-2.5">
        <input
          type="checkbox"
          checked={checked}
          onChange={(e) => onChange(e.target.checked)}
          data-testid={testId}
          className="mt-1 h-4 w-4 shrink-0 accent-primary"
        />
        <span className={cn('min-w-0', !full && 'line-clamp-1')}>{text}</span>
      </label>
      {!full && (
        <button type="button" onClick={() => setFull(true)} data-testid={`${testId}-more`} className="shrink-0 text-xs text-primary hover:underline">
          اقرأ كاملاً
        </button>
      )}
    </div>
  );
}
