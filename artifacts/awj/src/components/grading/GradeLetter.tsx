import { cn } from '@/lib/utils';
import type { Grade } from '@/lib/grading';

const COLORS: Record<Grade, string> = {
  U: 'border-status-red-border bg-status-red-soft text-status-red',
  P: 'border-border bg-card text-foreground',
  M: 'border-primary/50 bg-primary/10 text-primary',
  D: 'border-status-green-border bg-status-green-soft text-status-green',
};

/** Big BTEC grade letter (U / P / M / D). */
export function GradeLetter({ grade, size = 'lg', className }: { grade: Grade; size?: 'sm' | 'lg'; className?: string }) {
  return (
    <span
      data-testid={`grade-${grade}`}
      dir="ltr"
      className={cn(
        'inline-flex shrink-0 items-center justify-center rounded-2xl border font-display font-bold',
        size === 'lg' ? 'h-14 w-14 text-3xl' : 'h-8 w-8 rounded-lg text-base',
        COLORS[grade],
        className,
      )}
    >
      {grade}
    </span>
  );
}
