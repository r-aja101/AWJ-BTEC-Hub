import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { AppLogo, PageShell } from '@/components/shared';
import { useAuth } from '@/contexts/auth';

export function FullPageSpinner() {
  return (
    <div className="flex min-h-[100dvh] items-center justify-center" data-testid="status-loading">
      <Loader2 className="h-7 w-7 animate-spin text-primary" aria-label="جارٍ التحميل" />
    </div>
  );
}

/** Signed in, but no profile row could be loaded (e.g. account created outside the app). */
export function ProfileProblem() {
  const { signOut, refreshProfile } = useAuth();
  return (
    <PageShell width="narrow" className="flex min-h-[100dvh] flex-col">
      <AppLogo size="sm" />
      <div className="my-auto py-16 animate-rise">
        <h1 className="font-display text-2xl font-semibold">تعذّر تحميل حسابك</h1>
        <p className="mt-3 text-muted-foreground">جرّب مرة أخرى، أو سجّل خروجاً وادخل من جديد.</p>
        <div className="mt-8 flex flex-wrap gap-3">
          <Button onClick={() => refreshProfile()} data-testid="button-retry-profile">
            إعادة المحاولة
          </Button>
          <Button variant="outline" onClick={() => signOut()} data-testid="button-signout">
            تسجيل الخروج
          </Button>
        </div>
      </div>
    </PageShell>
  );
}
