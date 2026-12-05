import { useSupabaseStatus } from '@/hooks/use-supabase-status';
import { StatusBadge } from './StatusBadge';

export function ConnectionIndicator() {
  const { data, isLoading } = useSupabaseStatus();

  if (isLoading || !data) {
    return (
      <div data-testid="status-connection-loading" className="flex items-center gap-3 rounded-2xl border border-card-border bg-card p-5">
        <div className="h-3 w-3 animate-pulse rounded-full bg-muted" />
        <div className="h-3 w-40 animate-pulse rounded-full bg-muted" />
      </div>
    );
  }

  const view =
    data.state === 'ok'
      ? { tone: 'green' as const, title: 'متصل بقاعدة البيانات', detail: `${data.latencyMs} ms` }
      : data.state === 'not_configured'
        ? { tone: 'yellow' as const, title: 'لم تُضبط مفاتيح Supabase بعد', detail: null }
        : { tone: 'red' as const, title: 'تعذّر الاتصال', detail: data.message };

  return (
    <div
      data-testid={`status-connection-${data.state}`}
      className="flex flex-col gap-3 rounded-2xl border border-card-border bg-card p-5 sm:flex-row sm:items-center sm:justify-between"
    >
      <div className="flex items-center gap-3">
        <StatusBadge tone={view.tone} label={view.title} pulse={view.tone === 'green'} data-testid="text-connection-title" />
      </div>
      {view.detail && (
        <span data-testid="text-connection-detail" dir={data.state === 'ok' ? 'ltr' : undefined} className="num text-sm text-muted-foreground break-words text-start">
          {view.detail}
        </span>
      )}
    </div>
  );
}
