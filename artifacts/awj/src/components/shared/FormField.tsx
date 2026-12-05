import { forwardRef, type InputHTMLAttributes, type ReactNode } from 'react';
import { cn } from '@/lib/utils';

interface FormFieldProps extends InputHTMLAttributes<HTMLInputElement> {
  label: string;
  error?: string | null;
  /** Small line under the input (shown when there is no error). */
  hint?: ReactNode;
  /** Left-to-right input (emails, usernames, codes, passwords). */
  ltr?: boolean;
}

/** Label + input + inline Arabic error, one per row. */
export const FormField = forwardRef<HTMLInputElement, FormFieldProps>(function FormField(
  { label, error, hint, ltr, id, className, ...props },
  ref,
) {
  const fieldId = id ?? props.name;
  return (
    <div className="flex flex-col gap-2">
      <label htmlFor={fieldId} className="text-sm font-medium text-foreground/90">
        {label}
      </label>
      <input
        ref={ref}
        id={fieldId}
        dir={ltr ? 'ltr' : undefined}
        aria-invalid={!!error}
        aria-describedby={error || hint ? `${fieldId}-msg` : undefined}
        className={cn(
          'h-12 w-full rounded-xl border bg-card px-4 text-base outline-none transition-colors placeholder:text-muted-foreground/60',
          'focus:border-primary focus:ring-2 focus:ring-primary/25',
          ltr && 'text-left',
          error ? 'border-status-red' : 'border-input',
          className,
        )}
        {...props}
      />
      {(error || hint) && (
        <p
          id={`${fieldId}-msg`}
          data-testid={error ? `error-${fieldId}` : `hint-${fieldId}`}
          className={cn('text-xs', error ? 'text-status-red' : 'text-muted-foreground')}
        >
          {error || hint}
        </p>
      )}
    </div>
  );
});
