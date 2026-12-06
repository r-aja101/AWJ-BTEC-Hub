import { cn } from '@/lib/utils';
import { LOGO_URL } from '@/lib/brand';

interface AppLogoProps {
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

const sizes = {
  sm: { word: 'text-2xl', mark: 'h-9 w-9', latin: 'text-[10px]' },
  md: { word: 'text-3xl', mark: 'h-11 w-11', latin: 'text-[11px]' },
  lg: { word: 'text-5xl', mark: 'h-14 w-14', latin: 'text-xs' },
};

export function AppLogo({ size = 'md', className }: AppLogoProps) {
  const s = sizes[size];
  return (
    <div data-testid="img-logo" className={cn('inline-flex items-center gap-3', className)}>
      {/* the logo has an opaque dark background: shown as a rounded tile so no hard square edge shows */}
      <img src={LOGO_URL} alt="" aria-hidden width={48} height={48} className={cn('shrink-0 rounded-xl object-cover ring-1 ring-primary/30', s.mark)} />
      <div className="flex flex-col leading-none">
        <span className={cn('font-display font-bold tracking-tight', s.word)}>أوج</span>
        <span dir="ltr" className={cn('mt-1 font-display font-medium tracking-[0.35em] text-muted-foreground', s.latin)}>
          AWJ
        </span>
      </div>
    </div>
  );
}
