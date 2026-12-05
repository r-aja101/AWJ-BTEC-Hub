import { Link } from 'wouter';
import { ArrowLeft } from 'lucide-react';
import { AppLogo, PageShell } from '@/components/shared';

export default function NotFound() {
  return (
    <PageShell width="narrow" className="flex min-h-[100dvh] flex-col">
      <AppLogo size="sm" />
      <div className="my-auto py-20 animate-rise">
        <div data-testid="text-404" className="num text-7xl font-bold text-primary sm:text-8xl">404</div>
        <h1 className="mt-6 font-display text-2xl font-semibold sm:text-3xl">الصفحة غير موجودة</h1>
        <p className="mt-3 text-muted-foreground">الرابط غير صحيح أو أن الصفحة نُقلت.</p>
        <Link
          href="/"
          data-testid="link-home"
          className="mt-10 inline-flex items-center gap-2 rounded-xl bg-primary px-5 py-3 text-sm font-medium text-primary-foreground transition-opacity hover:opacity-90"
        >
          العودة للرئيسية
          <ArrowLeft className="h-4 w-4" />
        </Link>
      </div>
    </PageShell>
  );
}
