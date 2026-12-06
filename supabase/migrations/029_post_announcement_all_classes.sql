-- 029: publish one announcement per class in the coordinator's school and notify its students.
alter table public.work_audit
  drop constraint if exists work_audit_action_check;
alter table public.work_audit
  add constraint work_audit_action_check
  check (action in ('delete', 'archive', 'restore', 'broadcast'));

create or replace function public.post_announcement_all_classes(p_title text, p_body text)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_school uuid := public.my_school_id();
  v_title text := btrim(coalesce(p_title, ''));
  v_body text := btrim(coalesce(p_body, ''));
  v_count integer;
  v_audit_id uuid;
  v_audit_class uuid;
begin
  if not coalesce(public.my_role() = 'coordinator', false) or v_school is null then
    raise exception 'AWJ_FORBIDDEN';
  end if;
  if char_length(v_title) not between 2 and 120 then raise exception 'AWJ_INVALID_TITLE'; end if;
  if char_length(v_body) not between 2 and 5000 then raise exception 'AWJ_INVALID_BODY'; end if;

  with posted as (
    insert into public.class_announcements (class_id, created_by, title, body)
    select c.id, auth.uid(), v_title, v_body
    from public.classes c
    where c.school_id = v_school
    returning id, class_id
  ),
  notified as (
    insert into public.notifications (
      recipient_id, kind, assignment_id, class_announcement_id, body, created_by
    )
    select cm.student_id, 'announcement', null, posted.id, v_title, auth.uid()
    from posted
    join public.class_members cm on cm.class_id = posted.class_id
    join public.profiles s on s.id = cm.student_id
      and s.school_id = v_school
      and s.role = 'student'
      and s.approval = 'approved'
      and not s.disabled
    returning id
  )
  select count(*)::integer, (array_agg(id order by id))[1], (array_agg(class_id order by class_id))[1]
  into v_count, v_audit_id, v_audit_class
  from posted;

  if coalesce(v_count, 0) = 0 then raise exception 'AWJ_NO_CLASSES'; end if;

  perform public.write_work_audit(
    'announcement',
    v_audit_id,
    v_school,
    v_audit_class,
    auth.uid(),
    'كل صفوف المدرسة',
    v_title,
    'broadcast'
  );
  return v_count;
end
$$;

revoke all on function public.post_announcement_all_classes(text, text) from public, anon, authenticated;
grant execute on function public.post_announcement_all_classes(text, text) to authenticated;
