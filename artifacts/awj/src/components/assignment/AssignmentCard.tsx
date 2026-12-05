import { Link } from 'wouter';
import { ChevronLeft } from 'lucide-react';
import { StatusBadge } from '@/components/shared';
import { formatDue, timeLeft, type AssignmentStatus } from '@/lib/assignments';
import { cn } from '@/lib/utils';

export interface AssignmentCardData {
  id: string;
  title: string;
  due_at: string | null;
  status: AssignmentStatus;
  subtitle?: string | null;
}

/** Assignment card for lists. Teacher: draft/published. Student: "لازم تسلّم" + time left. */
export function AssignmentCard({ a, href, as }: { a: AssignmentCardData; href: string; as: 'teacher' | 'student' }) {
  const left = a.due_at ? timeLeft(a.due_at) : null;
  return (
    <Link
      href={href}
      data-testid={`card-assignment-${a.id}`}
      className="group flex items-center justify-between gap-4 rounded-2xl border border-card-border bg-card p-4 transition-colors hover:border-primary/50"
    >
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span dir="auto" className="truncate font-display font-semibold">{a.title}</span>
          {as === 'teacher' && a.status === 'draft' && (
            <span data-testid={`badge-draft-${a.id}`} className="rounded-full border border-border px-2 py-0.5 text-xs text-muted-foreground">مسودة</span>
          )}
        </div>
        {a.subtitle && <div className="mt-0.5 truncate text-sm text-muted-foreground">{a.subtitle}</div>}
        <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          {a.due_at ? <span>{formatDue(a.due_at)}</span> : <span>بدون موعد</span>}
          {left && a.status === 'published' && (
            <span className={cn('font-medium', left.past ? '' : left.soon ? 'text-status-red' : 'text-foreground/80')}>· {left.text}</span>
          )}
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {as === 'student' && left && !left.past && <StatusBadge tone="red" label="لازم تسلّم" />}
        <ChevronLeft className="h-5 w-5 text-muted-foreground transition-transform group-hover:-translate-x-1" />
      </div>
    </Link>
  );
}
