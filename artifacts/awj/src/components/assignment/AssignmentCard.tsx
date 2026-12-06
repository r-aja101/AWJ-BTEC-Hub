import { Link } from 'wouter';
import { ChevronLeft, Pencil } from 'lucide-react';
import { StatusBadge, type StatusTone } from '@/components/shared';
import { formatDue, timeLeft, type AssignmentStatus } from '@/lib/assignments';
import { cn } from '@/lib/utils';
import { btn } from '@/components/shared/kit';
import { WorkLifecycleMore } from '@/components/work/WorkLifecycleMore';

export interface AssignmentCardData {
  id: string;
  title: string;
  due_at: string | null;
  status: AssignmentStatus;
  subtitle?: string | null;
  kind?: 'official' | 'activity';
  /** 019: internal verification state (teacher badges). */
  iv_state?: 'none' | 'pending' | 'changes' | 'approved';
}

/**
 * Assignment card for lists.
 * Teacher: draft badge + "تعديل" button. Student: a status badge (لازم تسلّم / سُلِّم / متأخر).
 */
export function AssignmentCard({
  a,
  href,
  as,
  editHref,
  badge,
}: {
  a: AssignmentCardData;
  href: string;
  as: 'teacher' | 'student';
  editHref?: string;
  badge?: { tone: StatusTone; label: string } | null;
}) {
  const left = a.due_at ? timeLeft(a.due_at) : null;
  return (
    <div
      data-testid={`card-assignment-${a.id}`}
      className="group relative flex items-center justify-between gap-3 rounded-2xl border border-card-border bg-card p-4 transition-colors hover:border-primary/50"
    >
      <Link href={href} data-testid={`link-assignment-${a.id}`} className="min-w-0 flex-1 after:absolute after:inset-0 after:rounded-2xl">
        <div className="flex flex-wrap items-center gap-2">
          <span dir="auto" className="truncate font-display font-semibold">{a.title}</span>
          {a.kind === 'activity' && (
            <span data-testid={`badge-activity-${a.id}`} className="rounded-full border border-primary/40 bg-primary/10 px-2 py-0.5 text-xs text-primary">⚡ نشاط صفي</span>
          )}
          {as === 'teacher' && a.status === 'draft' && a.iv_state === 'pending' && (
            <span data-testid={`badge-iv-pending-${a.id}`} className="rounded-full bg-status-yellow-soft px-2 py-0.5 text-xs text-status-yellow">بانتظار التحقق</span>
          )}
          {as === 'teacher' && a.status === 'draft' && a.iv_state === 'changes' && (
            <span data-testid={`badge-iv-changes-${a.id}`} className="rounded-full bg-status-red-soft px-2 py-0.5 text-xs text-status-red">أُعيد للتعديل</span>
          )}
          {as === 'teacher' && a.status === 'draft' && a.iv_state !== 'pending' && a.iv_state !== 'changes' && (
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
      </Link>
      <div className="flex shrink-0 items-center gap-2">
        {badge && <StatusBadge tone={badge.tone} label={badge.label} data-testid={`badge-assignment-status-${a.id}`} />}
        {editHref && (
          <Link
            href={editHref}
            data-testid={`link-edit-assignment-${a.id}`}
            className={cn(btn({ variant: 'outline', size: 'sm' }), 'relative z-10')}
          >
            <Pencil className="h-3.5 w-3.5" />
            تعديل
          </Link>
        )}
        {as === 'teacher' && <div className="relative z-10"><WorkLifecycleMore id={a.id} title={a.title} testId={`button-more-work-${a.id}`} /></div>}
        <ChevronLeft className="h-5 w-5 text-muted-foreground transition-transform group-hover:-translate-x-1" />
      </div>
    </div>
  );
}
