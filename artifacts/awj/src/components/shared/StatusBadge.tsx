import { cn } from '@/lib/utils';
import { STATUS_CLASSES, STATUS_LABELS, type StatusTone } from './status';

interface StatusBadgeProps {
  tone: StatusTone;
  label?: string;
  pulse?: boolean;
  className?: string;
  'data-testid'?: string;
}

export function StatusBadge({ tone, label, pulse, className, ...rest }: StatusBadgeProps) {
  const c = STATUS_CLASSES[tone];
  return (
    <span
      data-testid={rest['data-testid'] ?? `badge-status-${tone}`}
      className={cn(
        'inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-medium',
        c.soft,
        c.border,
        c.text,
        className,
      )}
    >
      <span className="relative flex h-2 w-2">
        {pulse && <span className={cn('absolute inset-0 rounded-full animate-ping-soft', c.bg)} />}
        <span className={cn('relative h-2 w-2 rounded-full', c.bg)} />
      </span>
      {label ?? STATUS_LABELS[tone]}
    </span>
  );
}

export type { StatusTone };
