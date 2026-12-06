import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArchiveRestore, ArrowRight, History } from 'lucide-react';
import { Link } from 'wouter';
import { AppHeader, PageShell } from '@/components/shared';
import { EmptyState, ErrorState, LoadingBlock, PageTitle, Panel, Tag, btn } from '@/components/shared/kit';
import { useToast } from '@/hooks/use-toast';
import { fetchArchivedWork, fetchWorkAudit, restoreAssignment, type WorkAuditEntry } from '@/lib/work-management';

function dateLabel(value: string) {
  return new Intl.DateTimeFormat('ar-JO', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));
}

export default function TeacherArchived() {
  const qc = useQueryClient();
  const { toast } = useToast();
  const archived = useQuery({ queryKey: ['archived-work'], queryFn: fetchArchivedWork });
  const audit = useQuery({ queryKey: ['work-audit'], queryFn: fetchWorkAudit });
  const restore = useMutation({
    mutationFn: (id: string) => restoreAssignment(id),
    onSuccess: async () => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['archived-work'] }),
        qc.invalidateQueries({ queryKey: ['work-audit'] }),
        qc.invalidateQueries({ queryKey: ['teacher-work'] }),
        qc.invalidateQueries({ queryKey: ['class-assignments'] }),
      ]);
      toast({ title: 'تمت استعادة المهمة' });
    },
    onError: () => toast({ title: 'تعذّرت الاستعادة، حاول مرة أخرى', variant: 'destructive' }),
  });

  return (
    <PageShell>
      <AppHeader />
      <div className="mt-9">
        <Link href="/t/assignments" data-testid="link-back-assignments" className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground">
          <ArrowRight className="h-4 w-4" /> الواجبات النشطة
        </Link>
        <PageTitle className="mt-4" title="الأرشيف" subtitle="أعمال أُخفيت عن الطلاب مع بقاء سجلها الرسمي." />
      </div>

      <section className="mt-8">
        <h2 className="mb-3 flex items-center gap-2 font-display text-xl font-semibold"><ArchiveRestore className="h-5 w-5 text-primary" /> الواجبات والأنشطة المؤرشفة</h2>
        {archived.isLoading ? <LoadingBlock rows={3} height="h-24" /> : archived.isError ? <ErrorState onRetry={() => void archived.refetch()} /> : archived.data?.length ? (
          <div className="grid gap-3 md:grid-cols-2" data-testid="list-archived-work">
            {archived.data.map((item) => (
              <Panel key={item.id} as="article" data-testid={`card-archived-work-${item.id}`} className="flex flex-col justify-between gap-4">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 dir="auto" className="font-display text-lg font-semibold">{item.title}</h3>
                    <Tag tone={item.kind === 'activity' ? 'primary' : 'muted'}>{item.kind === 'activity' ? 'نشاط صفي' : 'واجب رسمي'}</Tag>
                  </div>
                  <p className="mt-1 text-sm text-muted-foreground">{item.class_name} · {item.status === 'draft' ? 'مسودة' : 'منشور'}</p>
                  <p className="mt-2 text-xs text-muted-foreground">أُرشف {dateLabel(item.archived_at)} · <span className="num">{item.submission_count}</span> تسليمات محفوظة</p>
                  <Link href={item.kind === 'activity' ? `/t/activities/${item.id}` : `/t/assignments/${item.id}`} data-testid={`link-view-archived-work-${item.id}`} className="mt-3 inline-flex text-sm text-primary hover:underline">
                    عرض سجل التسليمات
                  </Link>
                </div>
                <button type="button" onClick={() => restore.mutate(item.id)} disabled={restore.isPending} data-testid={`button-restore-work-${item.id}`} className={btn({ variant: 'outline', size: 'sm' })}>
                  <ArchiveRestore /> استعادة
                </button>
              </Panel>
            ))}
          </div>
        ) : <EmptyState title="لا توجد أعمال مؤرشفة" hint="ستظهر هنا الأعمال التي أرشفتها، ويمكن استعادتها في أي وقت." data-testid="empty-archived-work" />}
      </section>

      <section className="mt-12">
        <h2 className="mb-3 flex items-center gap-2 font-display text-xl font-semibold"><History className="h-5 w-5 text-primary" /> سجل التعديلات</h2>
        {audit.isLoading ? <LoadingBlock rows={3} height="h-20" /> : audit.isError ? <ErrorState onRetry={() => void audit.refetch()} /> : audit.data?.length ? (
          <ol className="flex flex-col gap-2" data-testid="list-work-audit">
            {audit.data.map((entry) => <AuditRow key={entry.id} entry={entry} />)}
          </ol>
        ) : <EmptyState title="لا توجد تغييرات مسجلة بعد" hint="تظهر هنا عمليات الحذف والأرشفة والاستعادة مع صاحب الإجراء ووقته." data-testid="empty-work-audit" />}
      </section>
    </PageShell>
  );
}

function AuditRow({ entry }: { entry: WorkAuditEntry }) {
  const action = entry.action === 'delete' ? 'حذف' : entry.action === 'archive' ? 'أرشفة' : 'استعادة';
  return (
    <li data-testid={`row-work-audit-${entry.id}`} className="grid gap-2 rounded-2xl border border-card-border bg-card px-4 py-3 sm:grid-cols-[1fr_auto] sm:items-center">
      <div className="min-w-0">
        <p dir="auto" className="truncate font-medium">{entry.title}</p>
        <p className="mt-0.5 text-sm text-muted-foreground">{entry.class_name} · {action} بواسطة {entry.actor_name}</p>
      </div>
      <time dateTime={entry.at} className="text-xs text-muted-foreground">{dateLabel(entry.at)}</time>
    </li>
  );
}
