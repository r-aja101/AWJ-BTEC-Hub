-- 028: allow class-announcement notifications in the existing student notification feed.
alter type public.notification_kind add value if not exists 'announcement';

alter table public.notifications
  alter column assignment_id drop not null,
  add column class_announcement_id uuid references public.class_announcements (id) on delete cascade;

create index notifications_class_announcement_idx
  on public.notifications (class_announcement_id)
  where class_announcement_id is not null;
