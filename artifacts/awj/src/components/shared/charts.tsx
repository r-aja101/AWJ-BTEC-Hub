import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';
import type { Grade } from '@/lib/grading';
import { STATUS_CLASSES, type StatusTone } from './status';

/**
 * Small numbers + HTML/CSS charts shared by the teacher assignment page and the coordinator dashboard.
 * No chart library: plain divs, so they follow the theme colours.
 */

/** Compact number card: value, label, optional hint; tone colours the value and a side stripe. */
export function StatCard({ value, label, hint, tone, className, testId }: {
  value: ReactNode;
  label: string;
  hint?: ReactNode;
  tone?: StatusTone | 'primary';
  className?: string;
  testId: string;
}) {
  const text = tone === 'primary' ? 'text-primary' : tone ? STATUS_CLASSES[tone].text : 'text-foreground';
  const bar = tone === 'primary' ? 'bg-primary' : tone ? STATUS_CLASSES[tone].bg : null;
  return (
    <div data-testid={`card-${testId}`} className={cn('relative overflow-hidden rounded-2xl border border-card-border bg-card p-4', className)}>
      {bar && <span className={cn('absolute inset-y-4 start-0 w-1 rounded-e-full', bar)} />}
      <div data-testid={`text-${testId}`} className={cn('num text-3xl font-semibold leading-none', text)}>{value}</div>
      <div className="mt-2 text-sm font-medium text-foreground/90">{label}</div>
      {hint && <div className="mt-0.5 text-xs text-muted-foreground">{hint}</div>}
    </div>
  );
}

const GRADE_BAR: Record<Grade, string> = {
  D: 'bg-status-green',
  M: 'bg-primary',
  P: 'bg-foreground/60',
  U: 'bg-status-red',
};
const GRADES: Grade[] = ['D', 'M', 'P', 'U'];

/** D / M / P / U as one stacked bar + legend with counts and %. */
export function GradeDistribution({ grades, className, testId = 'grades' }: {
  grades: Record<Grade, number>;
  className?: string;
  testId?: string;
}) {
  const total = GRADES.reduce((n, g) => n + (grades[g] ?? 0), 0);
  return (
    <div data-testid={testId} className={className}>
      <div className="flex h-3 w-full overflow-hidden rounded-full bg-muted" dir="ltr">
        {total > 0 && GRADES.map((g) => grades[g] > 0 && (
          <div key={g} className={cn('h-full', GRADE_BAR[g])} style={{ width: `${(grades[g] / total) * 100}%` }} title={`${g}: ${grades[g]}`} />
        ))}
      </div>
      <div className="mt-3 grid grid-cols-4 gap-2 text-center">
        {GRADES.map((g) => (
          <div key={g} data-testid={`${testId}-${g}`}>
            <div className="flex items-center justify-center gap-1.5 font-display text-sm font-bold" dir="ltr">
              <span className={cn('h-2.5 w-2.5 rounded-full', GRADE_BAR[g])} />
              {g}
            </div>
            <div className="num text-lg font-semibold">{grades[g] ?? 0}</div>
            <div className="num text-xs text-muted-foreground">{total ? Math.round(((grades[g] ?? 0) / total) * 100) : 0}%</div>
          </div>
        ))}
      </div>
    </div>
  );
}

export interface BarItem {
  key: string;
  label: string;
  value: number;
  /** Text after the bar (defaults to the value). */
  display?: ReactNode;
  tone?: StatusTone | 'primary';
}

/** Horizontal bars (teacher workload, on-time % per class). `max` defaults to the largest value. */
export function HBars({ items, max, empty = 'لا بيانات بعد', testId }: {
  items: BarItem[];
  max?: number;
  empty?: string;
  testId: string;
}) {
  if (items.length === 0) return <p className="text-sm text-muted-foreground" data-testid={`${testId}-empty`}>{empty}</p>;
  const top = max ?? Math.max(1, ...items.map((x) => x.value));
  return (
    <ul className="flex flex-col gap-3" data-testid={testId}>
      {items.map((x) => {
        const fill = x.tone === 'primary' || !x.tone ? 'bg-primary' : STATUS_CLASSES[x.tone].bg;
        return (
          <li key={x.key} className="grid grid-cols-[minmax(0,7rem)_1fr_auto] items-center gap-3 text-sm sm:grid-cols-[minmax(0,10rem)_1fr_auto]">
            <span dir="auto" className="truncate text-muted-foreground" title={x.label}>{x.label}</span>
            <span className="h-2.5 overflow-hidden rounded-full bg-muted">
              <span className={cn('block h-full origin-right rounded-full animate-grow', fill)} style={{ width: `${Math.min(100, (x.value / top) * 100)}%` }} />
            </span>
            <span className="num min-w-8 text-end font-semibold">{x.display ?? x.value}</span>
          </li>
        );
      })}
    </ul>
  );
}

/** Tone for an on-time percentage: ≥85 green, ≥70 yellow, else red. */
export function onTimeTone(pct: number | null | undefined): StatusTone | undefined {
  if (pct === null || pct === undefined) return undefined;
  return pct >= 85 ? 'green' : pct >= 70 ? 'yellow' : 'red';
}
