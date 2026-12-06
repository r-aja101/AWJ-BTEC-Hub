import { useState } from 'react';
import { useLocation } from 'wouter';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Award, Bell, CalendarClock, HelpCircle, Megaphone, MessageCircle } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { supabase } from '@/lib/supabase';
import { formatDue } from '@/lib/assignments';
import { fetchMyNotifications, useRealtimeInserts, type AppNotification } from '@/lib/notifications';
import { formatShort } from '@/lib/submissions';
import { cn } from '@/lib/utils';
import { NavCount, navItemClass } from './kit';

/**
 * Student bell: reminders, teacher questions and extensions, with the unread count.
 * `variant="item"` renders it as a sidebar item (same list, same data).
 */
export function NotificationBell({ userId, variant = 'icon', onNavigate }: { userId: string; variant?: 'icon' | 'item'; onNavigate?: () => void }) {
  const [, navigate] = useLocation();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const key = ['notifications', userId];
  const list = useQuery({ queryKey: key, queryFn: () => fetchMyNotifications(userId) });
  useRealtimeInserts('notifications', [key, ['assignment-questions'], ['my-results'], ['student-announcements']]);
  const items = list.data ?? [];
  const unread = items.filter((n) => !n.read_at).length;

  async function onOpenChange(o: boolean) {
    setOpen(o);
    if (o && unread > 0) {
      await supabase!.rpc('mark_notifications_read', { p_ids: null });
      // keep the "new" highlight while the list is open; the count drops immediately
      queryClient.setQueryData<AppNotification[]>(key, (old) => old?.map((n) => ({ ...n, read_at: n.read_at ?? 'pending' })));
    } else if (!o) {
      void queryClient.invalidateQueries({ queryKey: key });
    }
  }

  return (
    <Popover open={open} onOpenChange={(o) => void onOpenChange(o)}>
      <PopoverTrigger asChild>
        {variant === 'item' ? (
          <button type="button" data-testid="nav-notifications" className={navItemClass(open)}>
            <Bell className="h-[18px] w-[18px] shrink-0" />
            التنبيهات
            <NavCount value={unread} label="جديدة" />
          </button>
        ) : (
        <button
          type="button"
          data-testid="button-notifications"
          aria-label={unread ? `التنبيهات (${unread} جديدة)` : 'التنبيهات'}
          className="relative flex h-10 w-10 items-center justify-center rounded-xl border border-border text-muted-foreground transition-colors hover:border-primary/60 hover:text-foreground"
        >
          <Bell className="h-4 w-4" />
          {unread > 0 && (
            <span data-testid="text-unread-count" className="num absolute -end-1.5 -top-1.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-status-red px-1 text-[11px] font-bold text-white">
              {unread > 9 ? '9+' : unread}
            </span>
          )}
        </button>
        )}
      </PopoverTrigger>
      <PopoverContent align={variant === 'item' ? 'start' : 'end'} side={variant === 'item' ? 'left' : 'bottom'} dir="rtl" className="w-[min(22rem,calc(100vw-2rem))] rounded-2xl border-card-border bg-card p-0">
        <div className="border-b border-border px-4 py-3 font-display font-semibold">التنبيهات</div>
        {items.length === 0 ? (
          <p className="px-4 py-6 text-center text-sm text-muted-foreground">لا تنبيهات.</p>
        ) : (
          <ul className="max-h-96 overflow-y-auto">
            {items.map((n) => (
              <li key={n.id}>
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    onNavigate?.();
                    navigate(n.kind === 'announcement' ? '/s/announcements' : `/s/assignments/${n.assignment_id}`);
                  }}
                  data-testid={`notification-${n.id}`}
                  className={cn('flex w-full gap-3 border-b border-border/60 px-4 py-3 text-start text-sm last:border-b-0 hover:bg-background/40', n.read_at === 'pending' || !n.read_at ? 'bg-primary/5' : '')}
                >
                  <span className="mt-0.5 shrink-0 text-primary">
                    {n.kind === 'announcement' ? <Megaphone className="h-4 w-4" /> : n.kind === 'question' ? <HelpCircle className="h-4 w-4" /> : n.kind === 'extension' ? <CalendarClock className="h-4 w-4" /> : n.kind === 'feedback' ? <Award className="h-4 w-4" /> : n.kind === 'activity_comment' ? <MessageCircle className="h-4 w-4" /> : <Bell className="h-4 w-4" />}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium">{notificationTitle(n)}</span>
                    {n.body && <span dir="auto" className="mt-0.5 block whitespace-pre-wrap text-muted-foreground">{n.body}</span>}
                    <span className="mt-1 block text-xs text-muted-foreground">{formatShort(n.created_at)}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </PopoverContent>
    </Popover>
  );
}

function notificationTitle(n: AppNotification) {
  if (n.kind === 'announcement') return 'إعلان جديد من مدير المدرسة';
  const t = n.assignments?.title ?? 'واجب';
  if (n.kind === 'question') return `سؤال من أستاذك عن «${t}»`;
  if (n.kind === 'activity_comment') return `تعليق أستاذك على «${t}»`;
  if (n.kind === 'feedback') return n.body ? `ملاحظة جديدة على «${t}»` : `وصلك تقييم «${t}»`;
  if (n.kind === 'extension') return `مُدّد موعد «${t}» إلى ${n.due_at ? formatDue(n.due_at) : ''}`;
  return `تذكير بواجب «${t}»`;
}
