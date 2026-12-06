import { useQuery } from '@tanstack/react-query';
import { Megaphone } from 'lucide-react';
import { AppHeader, PageShell } from '@/components/shared';
import { EmptyState, ErrorState, LoadingBlock, PageTitle, Panel } from '@/components/shared/kit';
import { fetchStudentAnnouncements } from '@/lib/work-management';

function dateLabel(value: string) {
  return new Intl.DateTimeFormat('ar-JO', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));
}

export default function StudentAnnouncements() {
  const query = useQuery({ queryKey: ['student-announcements'], queryFn: fetchStudentAnnouncements });
  return (
    <PageShell width="narrow">
      <AppHeader />
      <PageTitle className="mt-9" title="إعلانات صفوفي" subtitle="آخر ما يشاركه أساتذتك مع الصف." />
      <section className="mt-7">
        {query.isLoading ? <LoadingBlock rows={3} height="h-28" /> : query.isError ? <ErrorState message="تعذّر تحميل إعلانات الصفوف." onRetry={() => void query.refetch()} /> : query.data?.length ? (
          <div className="flex flex-col gap-3" data-testid="list-student-announcements">
            {query.data.map((item) => (
              <Panel key={item.id} as="article" data-testid={`card-student-announcement-${item.id}`} className="relative overflow-hidden">
                <div className="absolute inset-y-0 start-0 w-1 bg-primary" />
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="flex items-center gap-2 text-sm text-primary"><Megaphone className="h-4 w-4" />{item.class_name}</p>
                    <h2 dir="auto" className="mt-2 break-words font-display text-xl font-semibold">{item.title}</h2>
                  </div>
                  <time dateTime={item.created_at} className="shrink-0 text-xs text-muted-foreground">{dateLabel(item.created_at)}</time>
                </div>
                <p dir="auto" className="mt-4 whitespace-pre-wrap break-words text-sm leading-7 text-foreground/90">{item.body}</p>
                <p className="mt-5 border-t border-border pt-3 text-xs text-muted-foreground">من الأستاذ {item.author_name}</p>
              </Panel>
            ))}
          </div>
        ) : <EmptyState title="لا توجد إعلانات جديدة" hint="عندما يشارك أستاذك إعلاناً لصفك، ستجده هنا." data-testid="empty-student-announcements" />}
      </section>
    </PageShell>
  );
}
