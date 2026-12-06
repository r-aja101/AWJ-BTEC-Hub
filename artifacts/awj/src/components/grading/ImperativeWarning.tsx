import { AlertTriangle } from 'lucide-react';
import { PEARSON_IMPERATIVE_WARNING, startsWithImperative } from '@/lib/pearson';
import { cn } from '@/lib/utils';

/** Shown under feedback text that tells the learner how to improve (Pearson). */
export function ImperativeWarning({ text, className }: { text: string; className?: string }) {
  if (!startsWithImperative(text)) return null;
  return (
    <p role="alert" data-testid="text-imperative-warning" className={cn('flex items-start gap-1.5 text-xs text-status-yellow', className)}>
      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
      {PEARSON_IMPERATIVE_WARNING}
    </p>
  );
}
