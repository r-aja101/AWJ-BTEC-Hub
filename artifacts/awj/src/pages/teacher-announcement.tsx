import { useQuery } from '@tanstack/react-query';
import { Link, useLocation, useParams } from 'wouter';
import { ArrowRight } from 'lucide-react';
import { AppHeader, PageShell } from '@/components/shared';
import { EmptyState, ErrorState, LoadingBlock } from '@/components/shared/kit';
import { fetchClassAnnouncement } from '@/lib/work-management';
import { AnnouncementLifecycleMore } from '@/components/work/AnnouncementLifecycleMore';

function dateLabel(value: string) {
  return new Intl.DateTimeFormat('ar-JO', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));
}

export default function TeacherAnnouncement() {
  const { id = '' } = useParams<{ id: string }>();
  const [, navigate] = useLocation();
  const query = useQuery({ queryKey: ['teacher-announcement', id], queryFn: async () => (await fetchClassAnnouncement(id))[0] ?? null, enabled: !!id });
  const item = query.data;

  return (
    <PageShell width="default">
      <AppHeader />
      <div className="mx-auto max-w-3xl">
        <Link href="/t/announcements" data-testid="link-back-announcements" className="mt-9 inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground"><ArrowRight className="h-4 w-4" /> الإعلانات</Link>
        {query.isLoading ? <LoadingBlock className="mt-5" height="h-64" /> : query.isError ? <ErrorState className="mt-5" onRetry={() => void query.refetch()} /> : !item ? <EmptyState className="mt-5" title="الإعلان غير موجود" hint="قد يكون حُذف أو لم يعد متاحاً." data-testid="empty-announcement-detail" /> : (
          <article data-testid="detail-announcement" className="mt-5 rounded-3xl border border-card-border bg-card p-5 sm:p-8">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm text-primary">{item.class_name}</p>
                <h1 dir="auto" data-testid="text-announcement-title" className="mt-2 break-words font-display text-2xl font-bold sm:text-3xl">{item.title}</h1>
              </div>
              <AnnouncementLifecycleMore id={item.id} title={item.title} onDeleted={() => navigate('/t/announcements')} />
            </div>
            <p dir="auto" data-testid="text-announcement-body" className="mt-7 whitespace-pre-wrap break-words leading-8">{item.body}</p>
            <div className="mt-8 border-t border-border pt-4 text-sm text-muted-foreground">
              <span>{item.author_name}</span><span className="mx-2">·</span><time dateTime={item.created_at}>{dateLabel(item.created_at)}</time>
            </div>
          </article>
        )}
      </div>
    </PageShell>
  );
}
