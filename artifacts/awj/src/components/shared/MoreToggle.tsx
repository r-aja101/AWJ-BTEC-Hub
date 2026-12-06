import { useState, type ReactNode } from 'react';
import { ChevronDown, MoreHorizontal } from 'lucide-react';
import { btn } from './kit';
import { cn } from '@/lib/utils';

/**
 * Progressive disclosure: secondary actions stay folded under "المزيد" (or "⋯").
 * The revealed actions render inline (not in a floating menu), so dialogs they open keep working.
 */
export function MoreToggle({ children, label = 'المزيد', icon = false, className, panelClassName, testId = 'button-more', onOpenChange }: {
  children: ReactNode;
  label?: string;
  /** Show only "⋯" (for rows). */
  icon?: boolean;
  className?: string;
  panelClassName?: string;
  testId?: string;
  onOpenChange?: (open: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen((v) => {
          const next = !v;
          onOpenChange?.(next);
          return next;
        })}
        aria-expanded={open}
        aria-label={icon ? label : undefined}
        title={icon ? label : undefined}
        data-testid={testId}
        className={cn(icon ? btn({ variant: 'ghost', size: 'icon' }) : btn({ variant: 'ghost', size: 'sm' }), className)}
      >
        {icon ? <MoreHorizontal /> : <>{label}<ChevronDown className={cn('transition-transform', open && 'rotate-180')} /></>}
      </button>
      {open && <div className={cn('flex basis-full flex-wrap items-center gap-2', panelClassName)}>{children}</div>}
    </>
  );
}
