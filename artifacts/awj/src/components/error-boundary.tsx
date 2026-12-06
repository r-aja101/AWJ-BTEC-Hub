import {
  Component,
  type ComponentType,
  type ErrorInfo,
  type ReactNode,
} from 'react';

export interface ErrorFallbackProps {
  error: Error;
  resetError: () => void;
}

interface ErrorBoundaryProps {
  children: ReactNode;
  FallbackComponent?: ComponentType<ErrorFallbackProps>;
  /** Changing this clears a caught error. Pass the route to recover on navigation. */
  resetKey?: unknown;
}

interface ErrorBoundaryState {
  error: Error | null;
}

function toError(value: unknown): Error {
  if (value instanceof Error) {
    return value;
  }
  if (typeof value === 'string') {
    return new Error(value);
  }
  try {
    return new Error(JSON.stringify(value));
  } catch {
    return new Error(String(value));
  }
}

/** A page chunk could not be downloaded (usually a new version was published): only a reload helps. */
function isChunkError(error: Error) {
  return /dynamically imported module|Importing a module script failed|Loading chunk/i.test(error.message);
}

function DefaultFallback({ error, resetError }: ErrorFallbackProps) {
  const reload = isChunkError(error);
  return (
    <div dir="rtl" className="flex min-h-[100dvh] w-full items-center justify-center p-6">
      <div className="w-full max-w-lg text-center">
        <div className="text-5xl" aria-hidden>⚠️</div>
        <h1 className="mt-4 font-display text-2xl font-bold">
          {reload ? 'صدر تحديث جديد للمنصة' : 'حدث خطأ غير متوقع'}
        </h1>
        <p className="mt-2 text-muted-foreground">
          {reload ? 'حدّث الصفحة لتحميل النسخة الجديدة.' : 'تعذّر عرض هذا الجزء. بياناتك محفوظة، جرّب مرة أخرى.'}
        </p>
        {/* Dev only: messages can carry API responses and other internals. */}
        {import.meta.env.DEV ? (
          <pre dir="ltr" className="mt-4 overflow-x-auto rounded-xl bg-card p-3 text-left text-xs text-muted-foreground">
            {error.message || String(error)}
          </pre>
        ) : null}
        <button
          type="button"
          onClick={reload ? () => window.location.reload() : resetError}
          data-testid="button-error-retry"
          className="mt-6 inline-flex h-11 items-center justify-center rounded-xl bg-primary px-6 text-sm font-semibold text-primary-foreground transition-opacity hover:opacity-90"
        >
          {reload ? 'تحديث الصفحة' : 'إعادة المحاولة'}
        </button>
      </div>
    </div>
  );
}

export class ErrorBoundary extends Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    return { error: toError(error) };
  }

  componentDidCatch(error: unknown, info: ErrorInfo): void {
    console.error(
      'ErrorBoundary caught an error:',
      toError(error),
      info.componentStack,
    );
  }

  componentDidUpdate(prevProps: ErrorBoundaryProps): void {
    if (
      this.state.error !== null &&
      prevProps.resetKey !== this.props.resetKey
    ) {
      this.resetError();
    }
  }

  resetError = (): void => {
    this.setState({ error: null });
  };

  render(): ReactNode {
    const { error } = this.state;
    if (error === null) {
      return this.props.children;
    }
    const Fallback = this.props.FallbackComponent ?? DefaultFallback;
    return <Fallback error={error} resetError={this.resetError} />;
  }
}
