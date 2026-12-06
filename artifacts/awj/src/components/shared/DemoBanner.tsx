import { useAuth } from '@/contexts/auth';

/** Thin strip on every page while signed in to a demo account. */
export function DemoBanner() {
  const { session, school } = useAuth();
  if (!session || !school?.is_demo) return null;
  return (
    <div data-print-hide
      data-testid="banner-demo"
      role="status"
      className="sticky top-0 z-40 border-b border-primary/30 bg-primary/15 px-4 py-1.5 text-center text-xs font-medium text-foreground backdrop-blur sm:text-sm"
    >
      🎯 أنت في وضع التجربة — البيانات تُعاد يومياً
    </div>
  );
}
