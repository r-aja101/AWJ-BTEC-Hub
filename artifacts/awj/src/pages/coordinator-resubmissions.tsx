import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, X } from 'lucide-react';
import { AppHeader, PageShell } from '@/components/shared';
import { EmptyState, ErrorState, LoadingBlock, PageTitle, Panel, Tag, btn } from '@/components/shared/kit';
import { GradeLetter } from '@/components/grading/GradeLetter';
import { useAuth } from '@/contexts/auth';
import { useToast } from '@/hooks/use-toast';
import { formatShort } from '@/lib/submissions';
import {
  decideResubmission,
  fetchResubmissionRequests,
  resubmissionErrorMessage,
  resubmissionsKey,
  type ResubmissionRequest,
} from '@/lib/resubmissions';

const STATUS: Record<ResubmissionRequest['status'], { tone: 'yellow' | 'green' | 'red'; label: string }> = {
  pending: { tone: 'yellow', label: 'بانتظار القرار' },
  approved: { tone: 'green', label: 'موافق عليها' },
  rejected: { tone: 'red', label: 'مرفوضة' },
};

/**
 * «الموافقة على إعادة التسليم» (Pearson): the teacher asks from the grading screen, the coordinator
 * decides here (until the lead internal verifier role exists). The approver's name and date are kept.
 */
export default function CoordinatorResubmissions() {
  const { school } = useAuth();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const list = useQuery({ queryKey: resubmissionsKey(school?.id), enabled: !!school?.id, queryFn: fetchResubmissionRequests, refetchInterval: 30_000 });
  const decide = useMutation({
    mutationFn: (v: { id: string; approve: boolean }) => decideResubmission(v.id, v.approve),
    onSuccess: (_d, v) => toast({ title: v.approve ? 'تمت الموافقة، ووصل الطالب تنبيه' : 'رُفض الطلب' }),
    onError: (e) => toast({ title: resubmissionErrorMessage((e as Error).message ?? ''), variant: 'destructive' }),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: resubmissionsKey(school?.id) }),
  });

  const rows = list.data ?? [];
  return (
    <PageShell>
      <AppHeader />
      <PageTitle
        className="mt-8 animate-rise"
        title="الموافقة على إعادة التسليم"
        subtitle="مرة واحدة لكل طالب في كل واجب، وتنتهي بعد 15 يوم عمل (الأحد–الخميس) من وصول النتيجة."
      />
      <div className="mt-8 animate-rise" style={{ animationDelay: '60ms' }}>
        {list.isError ? (
          <ErrorState onRetry={() => void list.refetch()} />
        ) : !list.data ? (
          <LoadingBlock rows={3} height="h-24" />
        ) : rows.length === 0 ? (
          <EmptyState icon="🔁" title="لا طلبات إعادة تسليم" hint="يطلبها الأستاذ من شاشة التصحيح بعد إرسال النتيجة." data-testid="empty-resubmissions" />
        ) : (
          <ul className="flex flex-col gap-2">
            {rows.map((r) => (
              <li key={r.id}>
                <Panel as="div" className="flex flex-col gap-3 sm:flex-row sm:items-center" data-testid={`row-resubmission-${r.id}`}>
                  <div className="flex min-w-0 flex-1 items-center gap-3">
                    {r.grade && <GradeLetter grade={r.grade} size="sm" />}
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span dir="auto" className="truncate font-display font-semibold">{r.owner_name}</span>
                        {r.is_group && <Tag>مجموعة</Tag>}
                        <Tag tone={STATUS[r.status].tone}>{STATUS[r.status].label}</Tag>
                        {r.used && <Tag tone="primary">سلّم إعادة التسليم</Tag>}
                      </div>
                      <div dir="auto" className="mt-0.5 truncate text-sm text-muted-foreground">
                        {r.title} · {r.class_name}
                      </div>
                      <div className="mt-0.5 text-xs text-muted-foreground">
                        طلبها {r.teacher_name ?? '—'} {formatShort(r.requested_at)} · حتى {formatShort(r.due_at)}
                        {r.status !== 'pending' && (
                          <span data-testid={`text-decided-${r.id}`}>
                            {' '}· {r.status === 'approved' ? 'وافق' : 'رفض'} {r.decided_by_name ?? '—'} {r.decided_at && formatShort(r.decided_at)}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                  {r.status === 'pending' && (
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={decide.isPending}
                        onClick={() => decide.mutate({ id: r.id, approve: true })}
                        data-testid={`button-approve-${r.id}`}
                        className={btn({ variant: 'success', size: 'sm' })}
                      >
                        <Check />
                        السماح بإعادة التسليم
                      </button>
                      <button
                        type="button"
                        disabled={decide.isPending}
                        onClick={() => decide.mutate({ id: r.id, approve: false })}
                        data-testid={`button-reject-${r.id}`}
                        className={btn({ variant: 'outline', size: 'sm' })}
                      >
                        <X />
                        رفض
                      </button>
                    </div>
                  )}
                </Panel>
              </li>
            ))}
          </ul>
        )}
      </div>
    </PageShell>
  );
}
