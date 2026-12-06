import { Info } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { GLOSSARY, type GlossaryKey } from '@/lib/glossary';
import { cn } from '@/lib/utils';

/** Small ⓘ: tap/click shows a one-sentence explanation of a BTEC or technical term. */
export function InfoTip({ term, text, label, className }: { term?: GlossaryKey; text?: string; label?: string; className?: string }) {
  const body = text ?? (term ? GLOSSARY[term] : '');
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={`شرح${label ? `: ${label}` : ''}`}
          data-testid={`info-${term ?? 'tip'}`}
          onClick={(e) => e.stopPropagation()}
          className={cn('inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full align-middle text-muted-foreground transition-colors hover:text-primary', className)}
        >
          <Info className="h-4 w-4" />
        </button>
      </PopoverTrigger>
      <PopoverContent dir="rtl" className="w-72 rounded-xl text-sm leading-6" sideOffset={6}>
        {body}
      </PopoverContent>
    </Popover>
  );
}
