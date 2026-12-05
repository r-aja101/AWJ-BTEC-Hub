import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

interface PageShellProps {
  children: ReactNode;
  className?: string;
  width?: 'narrow' | 'default' | 'wide';
}

const widths = { narrow: 'max-w-2xl', default: 'max-w-5xl', wide: 'max-w-7xl' };

export function PageShell({ children, className, width = 'default' }: PageShellProps) {
  return (
    <main className="min-h-[100dvh] w-full">
      <div className={cn('mx-auto w-full px-5 py-10 sm:px-8 sm:py-16 lg:py-20', widths[width], className)}>
        {children}
      </div>
    </main>
  );
}
