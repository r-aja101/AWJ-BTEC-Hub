import { Link } from 'wouter';
import { ArrowLeft } from 'lucide-react';
import { AppLogo, PageShell } from '@/components/shared';

/** Temporary public landing; the full landing page (stats, demo buttons) comes in milestone 12. */
export default function Landing() {
  return (
    <PageShell className="flex min-h-[100dvh] flex-col">
      <header className="animate-rise flex items-center justify-between">
        <AppLogo />
        <Link href="/login" data-testid="link-login-header" className="text-sm text-muted-foreground transition-colors hover:text-foreground">
          تسجيل الدخول
        </Link>
      </header>

      <section className="my-auto py-16 animate-rise" style={{ animationDelay: '80ms' }}>
        <h1 data-testid="text-headline" className="font-display text-4xl font-bold leading-[1.25] tracking-tight sm:text-6xl">
          كل واجبات <span dir="ltr" className="text-primary">BTEC</span>
          <br />
          بمكان واحد
        </h1>
        <p className="mt-6 max-w-md text-base text-muted-foreground sm:text-lg">
          تسليم، متابعة، تصحيح، وتغذية راجعة. نظرة واحدة تكفي.
        </p>
        <div className="mt-10 flex flex-col gap-3 sm:flex-row">
          <Link
            href="/signup"
            data-testid="link-signup"
            className="inline-flex h-12 items-center justify-center gap-2 rounded-xl bg-primary px-6 font-medium text-primary-foreground shadow-[0_0_32px_-6px_hsl(var(--primary)/0.7)] transition-opacity hover:opacity-90"
          >
            أنشئ حساباً
            <ArrowLeft className="h-4 w-4" />
          </Link>
          <Link
            href="/login"
            data-testid="link-login"
            className="inline-flex h-12 items-center justify-center rounded-xl border border-border px-6 font-medium transition-colors hover:border-primary/60"
          >
            لديّ حساب
          </Link>
        </div>
      </section>
    </PageShell>
  );
}
