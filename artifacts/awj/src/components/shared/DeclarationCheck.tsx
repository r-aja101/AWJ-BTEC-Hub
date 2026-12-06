import { cn } from '@/lib/utils';

/** Mandatory authenticity checkbox (Pearson). The action next to it stays disabled until it is ticked. */
export function DeclarationCheck({ text, checked, onChange, className, testId }: { text: string; checked: boolean; onChange: (v: boolean) => void; className?: string; testId: string }) {
  return (
    <label
      className={cn(
        'flex cursor-pointer items-start gap-2.5 rounded-xl border p-3 text-sm leading-6 transition-colors',
        checked ? 'border-primary/50 bg-primary/5' : 'border-border bg-card hover:border-primary/40',
        className,
      )}
    >
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        data-testid={testId}
        className="mt-1 h-4 w-4 shrink-0 accent-primary"
      />
      <span>{text}</span>
    </label>
  );
}
