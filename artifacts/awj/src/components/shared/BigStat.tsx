import { cn } from '@/lib/utils';
import { STATUS_CLASSES, type StatusTone } from './status';

interface BigStatProps {
  value: number | string;
  label: string;
  tone?: StatusTone;
  hint?: string;
  className?: string;
  testId?: string;
}

export function BigStat({ value, label, tone, hint, className, testId = 'stat' }: BigStatProps) {
  const c = tone ? STATUS_CLASSES[tone] : null;
  return (
    <div
      data-testid={`card-${testId}`}
      className={cn(
        'relative overflow-hidden rounded-2xl border border-card-border bg-card p-6 sm:p-7',
        className,
      )}
    >
      {c && <span className={cn('absolute inset-y-6 start-0 w-1 rounded-e-full', c.bg)} />}
      <div
        data-testid={`text-${testId}-value`}
        className={cn('num text-5xl font-semibold leading-none tracking-tight sm:text-6xl', c?.text ?? 'text-foreground')}
      >
        {value}
      </div>
      <div data-testid={`text-${testId}-label`} className="mt-4 text-sm font-medium text-foreground/90">
        {label}
      </div>
      {hint && <div className="mt-1 text-xs text-muted-foreground">{hint}</div>}
    </div>
  );
}
