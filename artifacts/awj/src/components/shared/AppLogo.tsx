import { cn } from '@/lib/utils';

interface AppLogoProps {
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

const sizes = {
  sm: { word: 'text-2xl', mark: 'h-7 w-7', latin: 'text-[10px]' },
  md: { word: 'text-3xl', mark: 'h-9 w-9', latin: 'text-[11px]' },
  lg: { word: 'text-5xl', mark: 'h-12 w-12', latin: 'text-xs' },
};

export function AppLogo({ size = 'md', className }: AppLogoProps) {
  const s = sizes[size];
  return (
    <div data-testid="img-logo" className={cn('inline-flex items-center gap-3', className)}>
      <svg viewBox="0 0 32 32" className={s.mark} aria-hidden>
        <rect width="32" height="32" rx="9" fill="hsl(var(--primary))" />
        <path d="M8 23 L16 8 L24 23" fill="none" stroke="hsl(var(--primary-foreground))" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
        <circle cx="16" cy="8" r="2.4" fill="hsl(var(--primary-foreground))" />
      </svg>
      <div className="flex flex-col leading-none">
        <span className={cn('font-display font-bold tracking-tight', s.word)}>أوج</span>
        <span dir="ltr" className={cn('mt-1 font-display font-medium tracking-[0.35em] text-muted-foreground', s.latin)}>
          AWJ
        </span>
      </div>
    </div>
  );
}
