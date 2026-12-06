import type { ReactNode } from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { AlertTriangle, Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { STATUS_CLASSES, type StatusTone } from './status';

/**
 * AWJ design kit — the one place for button / card / tag / state styles.
 * Sizes: sm 40px, md 44px, lg 48px, xl 56px (every size is finger-friendly on a phone).
 */
export const btn = cva(
  'inline-flex shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-xl font-semibold transition-[opacity,background-color,border-color,color] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60 disabled:pointer-events-none disabled:opacity-50 [&_svg]:h-4 [&_svg]:w-4 [&_svg]:shrink-0',
  {
    variants: {
      variant: {
        primary: 'bg-primary text-primary-foreground hover:opacity-90',
        outline: 'border border-border bg-card/40 text-foreground hover:border-primary/60',
        soft: 'border border-primary/50 text-primary hover:bg-primary/10',
        ghost: 'text-muted-foreground hover:bg-card hover:text-foreground',
        danger: 'border border-status-red-border text-status-red hover:bg-status-red-soft',
        success: 'bg-status-green text-background hover:opacity-90',
      },
      size: {
        sm: 'h-10 px-3 text-sm',
        md: 'h-11 px-4 text-sm',
        lg: 'h-12 px-5 text-base',
        xl: 'h-14 px-6 font-display text-lg',
        icon: 'h-10 w-10',
      },
      block: { true: 'w-full', false: '' },
    },
    defaultVariants: { variant: 'primary', size: 'md', block: false },
  },
);
export type BtnProps = VariantProps<typeof btn>;

/** Spinner for buttons and inline waits. */
export function Spinner({ className }: { className?: string }) {
  return <Loader2 className={cn('h-4 w-4 animate-spin', className)} aria-hidden />;
}

/** The standard card surface. */
export function Panel({ children, className, tone, as: Tag = 'section', ...rest }: {
  children: ReactNode;
  className?: string;
  tone?: StatusTone | 'primary';
  as?: 'section' | 'div' | 'article';
  'data-testid'?: string;
}) {
  const border = tone === 'primary' ? 'border-primary/40' : tone ? STATUS_CLASSES[tone].border : 'border-card-border';
  return (
    <Tag className={cn('rounded-2xl border bg-card p-4 sm:p-5', border, className)} {...rest}>
      {children}
    </Tag>
  );
}

const TAG_TONES = {
  primary: 'border-primary/40 bg-primary/10 text-primary',
  muted: 'border-border text-muted-foreground',
  red: 'border-status-red-border bg-status-red-soft text-status-red',
  yellow: 'border-status-yellow-border bg-status-yellow-soft text-status-yellow',
  green: 'border-status-green-border bg-status-green-soft text-status-green',
} as const;

/** Small pill label (badges like "مسودة", "⚡ نشاط صفي", "إعادة تسليم"). */
export function Tag({ tone = 'muted', children, className, ...rest }: {
  tone?: keyof typeof TAG_TONES;
  children: ReactNode;
  className?: string;
  'data-testid'?: string;
  title?: string;
}) {
  return (
    <span className={cn('inline-flex w-fit items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-xs font-medium', TAG_TONES[tone], className)} {...rest}>
      {children}
    </span>
  );
}

/** Empty list: one clear sentence, optional hint and action. */
export function EmptyState({ icon, title, hint, action, className, ...rest }: {
  icon?: ReactNode;
  title: ReactNode;
  hint?: ReactNode;
  action?: ReactNode;
  className?: string;
  'data-testid'?: string;
}) {
  return (
    <div className={cn('flex flex-col items-center gap-2 rounded-2xl border border-dashed border-border px-5 py-8 text-center', className)} {...rest}>
      {icon && <div className="text-3xl" aria-hidden>{icon}</div>}
      <p className="font-medium text-muted-foreground">{title}</p>
      {hint && <p className="max-w-md text-sm text-muted-foreground/80">{hint}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

/** Loading placeholder blocks (skeleton). */
export function LoadingBlock({ rows = 1, className, height = 'h-24' }: { rows?: number; className?: string; height?: string }) {
  return (
    <div role="status" aria-label="جارٍ التحميل" className={cn('grid gap-3', className)}>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className={cn('animate-pulse rounded-2xl bg-card', height)} />
      ))}
    </div>
  );
}

/** Load failure: Arabic message + retry. */
export function ErrorState({ message = 'تعذّر التحميل. تحقّق من الاتصال وحاول مرة أخرى.', onRetry, className }: {
  message?: string;
  onRetry?: () => void;
  className?: string;
}) {
  return (
    <div role="alert" data-testid="state-error" className={cn('flex flex-col items-start gap-3 rounded-2xl border border-status-red-border bg-status-red-soft p-5 text-sm sm:flex-row sm:items-center sm:justify-between', className)}>
      <span className="flex items-center gap-2">
        <AlertTriangle className="h-4 w-4 shrink-0 text-status-red" />
        {message}
      </span>
      {onRetry && (
        <button type="button" onClick={onRetry} data-testid="button-retry" className={btn({ variant: 'outline', size: 'sm' })}>
          إعادة المحاولة
        </button>
      )}
    </div>
  );
}

/** Page title row: title (+ optional subtitle) and actions that wrap under it on a phone. */
export function PageTitle({ title, subtitle, actions, className, testId = 'text-page-title' }: {
  title: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
  className?: string;
  testId?: string;
}) {
  return (
    <div className={cn('flex flex-wrap items-start justify-between gap-3', className)}>
      <div className="min-w-0">
        <h1 data-testid={testId} dir="auto" className="font-display text-2xl font-bold sm:text-3xl">{title}</h1>
        {subtitle && <div className="mt-1 text-muted-foreground">{subtitle}</div>}
      </div>
      {actions && <div className="flex w-full flex-wrap gap-2 sm:w-auto">{actions}</div>}
    </div>
  );
}

/** Sidebar / drawer item: icon + label (+ counter). Active = clear purple tint. */
export function navItemClass(active: boolean) {
  return cn(
    'flex h-11 w-full items-center gap-3 rounded-xl px-3 text-sm font-medium transition-colors',
    active ? 'bg-primary/20 text-foreground [&_svg]:text-primary' : 'text-muted-foreground hover:bg-white/5 hover:text-foreground',
  );
}

const COUNT_TONES = { red: 'bg-status-red text-white', yellow: 'bg-status-yellow text-background', primary: 'bg-primary text-primary-foreground' } as const;

/** Small counter pill next to a nav item. Hidden when zero. */
export function NavCount({ value, tone = 'red', label }: { value: number | undefined; tone?: keyof typeof COUNT_TONES; label: string }) {
  if (!value) return null;
  return (
    <span aria-label={`${value} ${label}`} className={cn('num ms-auto flex h-5 min-w-5 items-center justify-center rounded-full px-1.5 text-[11px] font-bold', COUNT_TONES[tone])}>
      {value > 99 ? '99+' : value}
    </span>
  );
}
