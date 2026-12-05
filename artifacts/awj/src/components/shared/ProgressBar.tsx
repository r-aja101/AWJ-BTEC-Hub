import { cn } from '@/lib/utils';
import { STATUS_CLASSES, type StatusTone } from './status';

interface ProgressBarProps {
  value: number;
  max?: number;
  tone?: StatusTone | 'primary';
  label?: string;
  showValue?: boolean;
  className?: string;
  testId?: string;
}

export function ProgressBar({ value, max = 100, tone = 'primary', label, showValue = true, className, testId = 'progress' }: ProgressBarProps) {
  const pct = Math.max(0, Math.min(100, (value / max) * 100));
  const fill = tone === 'primary' ? 'bg-primary' : STATUS_CLASSES[tone].bg;
  return (
    <div className={cn('w-full', className)} data-testid={testId}>
      {(label || showValue) && (
        <div className="mb-2 flex items-baseline justify-between gap-4 text-sm">
          {label && <span className="text-muted-foreground">{label}</span>}
          {showValue && (
            <span data-testid={`text-${testId}-value`} className="num text-foreground">
              {value}/{max}
            </span>
          )}
        </div>
      )}
      <div
        role="progressbar"
        aria-valuenow={value}
        aria-valuemin={0}
        aria-valuemax={max}
        className="h-2 w-full overflow-hidden rounded-full bg-muted"
      >
        <div className="h-full origin-right animate-grow" style={{ width: `${pct}%` }}>
          <div className={cn('h-full w-full rounded-full', fill)} />
        </div>
      </div>
    </div>
  );
}
