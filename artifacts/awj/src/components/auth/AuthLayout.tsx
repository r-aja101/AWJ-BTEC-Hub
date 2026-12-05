import type { ReactNode } from 'react';
import { Link } from 'wouter';
import { AppLogo, PageShell } from '@/components/shared';

/** Narrow centered shell shared by login and signup. */
export function AuthLayout({ title, subtitle, children, footer }: { title: string; subtitle?: ReactNode; children: ReactNode; footer?: ReactNode }) {
  return (
    <PageShell width="narrow" className="flex min-h-[100dvh] flex-col">
      <Link href="/" aria-label="الرئيسية" className="self-start">
        <AppLogo size="sm" />
      </Link>
      <div className="mx-auto w-full max-w-md py-12 sm:py-16 animate-rise">
        <h1 data-testid="text-page-title" className="font-display text-3xl font-bold">
          {title}
        </h1>
        {subtitle && <p className="mt-2 text-muted-foreground">{subtitle}</p>}
        <div className="mt-8">{children}</div>
        {footer && <div className="mt-8 text-center text-sm text-muted-foreground">{footer}</div>}
      </div>
    </PageShell>
  );
}

export function SubmitButton({ loading, disabled, children, testId }: { loading: boolean; disabled?: boolean; children: ReactNode; testId: string }) {
  return (
    <button
      type="submit"
      disabled={loading || disabled}
      data-testid={testId}
      className="mt-2 inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-primary font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-60"
    >
      {loading && <span className="h-4 w-4 animate-spin rounded-full border-2 border-primary-foreground/40 border-t-primary-foreground" />}
      {children}
    </button>
  );
}

export function FormAlert({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <div role="alert" data-testid="text-form-error" className="rounded-xl border border-status-red-border bg-status-red-soft px-4 py-3 text-sm text-status-red">
      {message}
    </div>
  );
}
