-- 024: safe deletion / archive lifecycle, audit trail, and class announcements.

alter table public.assignments
  add column archived_at timestamptz,
  add column archived_by uuid references public.profiles (id) on delete set null;

create index assignments_archived_idx
  on public.assignments (class_id, archived_at desc)
  where archived_at is not null;

create table public.work_audit (
  id           uuid primary key default gen_random_uuid(),
  entity_type  text not null check (entity_type in ('assignment', 'announcement')),
  entity_id    uuid not null,
  school_id    uuid not null references public.schools (id) on delete cascade,
  class_id     uuid not null,
  teacher_id   uuid not null,
  class_name   text not null,
  title        text not null,
  action       text not null check (action in ('delete', 'archive', 'restore')),
  actor        uuid references public.profiles (id) on delete set null,
  actor_name   text not null,
  file_path    text,
  at           timestamptz not null default now()
);
create index work_audit_school_idx on public.work_audit (school_id, at desc);
create index work_audit_entity_idx on public.work_audit (entity_type, entity_id, at desc);
alter table public.work_audit enable row level security;
revoke all on public.work_audit from public, anon, authenticated;

create table public.class_announcements (
  id          uuid primary key default gen_random_uuid(),
  class_id    uuid not null references public.classes (id) on delete cascade,
  created_by  uuid not null references public.profiles (id) on delete cascade,
  title       text not null check (char_length(btrim(title)) between 2 and 120),
  body        text not null check (char_length(btrim(body)) between 2 and 5000),
  created_at  timestamptz not null default now()
);
create index class_announcements_class_idx on public.class_announcements (class_id, created_at desc);
alter table public.class_announcements enable row level security;
revoke all on public.class_announcements from public, anon, authenticated;

-- Coordinators can manage work in their school; teachers only in classes they teach.
create or replace function public.can_manage_work(p_class uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select coalesce(
    public.teaches_class(p_class)
    or (
      public.my_role() = 'coordinator'
      and exists (
        select 1 from public.classes c
        where c.id = p_class and c.school_id = public.my_school_id()
      )
    ),
    false
  )
$$;
revoke all on function public.can_manage_work(uuid) from public, anon, authenticated;

-- Keep archived assignments visible to their teacher, but hide them from students and file links.
create or replace function public.can_see_assignment(p_assignment uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.assignments a
    where a.id = p_assignment
      and (
        public.teaches_class(a.class_id)
        or (
          a.archived_at is null
          and a.status = 'published'
          and public.in_class(a.class_id)
        )
      )
  )
$$;

create or replace function public.can_read_assignment_file(p_name text)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.assignments a
    where a.file_path = p_name
      and (
        public.teaches_class(a.class_id)
        or (
          a.archived_at is null
          and a.status = 'published'
          and public.in_class(a.class_id)
        )
      )
  )
$$;

drop policy assignments_select on public.assignments;
create policy assignments_select on public.assignments
  for select to authenticated
  using (
    public.teaches_class(class_id)
    or (archived_at is null and status = 'published' and public.in_class(class_id))
  );

-- Guard all entry points, including QR, against a submission racing with deletion or archival.
create or replace function public.guard_archived_submission()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare v_archived timestamptz;
begin
  select a.archived_at into v_archived
  from public.assignments a
  where a.id = new.assignment_id
  for share;
  if not found then raise exception 'AWJ_NOT_FOUND'; end if;
  if v_archived is not null then raise exception 'AWJ_ARCHIVED'; end if;
  return new;
end $$;
revoke all on function public.guard_archived_submission() from public, anon, authenticated;
create trigger submissions_archived_guard
  before insert on public.submissions
  for each row execute function public.guard_archived_submission();

create or replace function public.guard_archived_assignment_edit()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if old.archived_at is not null and new.archived_at is not null then
    raise exception 'AWJ_ARCHIVED';
  end if;
  return new;
end $$;
revoke all on function public.guard_archived_assignment_edit() from public, anon, authenticated;
create trigger assignments_archived_edit_guard
  before update on public.assignments
  for each row execute function public.guard_archived_assignment_edit();

-- The daily demo reset deletes its demo school and cascades through old demo submissions.
create or replace function public.mark_demo_school_reset()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if old.is_demo then perform set_config('awj.demo_reset', 'on', true); end if;
  return old;
end $$;
revoke all on function public.mark_demo_school_reset() from public, anon, authenticated;
create trigger schools_demo_reset_flag
  before delete on public.schools
  for each row execute function public.mark_demo_school_reset();

-- This is a database-level backstop: even direct/cascading deletes cannot erase submissions.
create or replace function public.guard_assignment_delete_with_submissions()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if current_setting('awj.demo_reset', true) = 'on' then return old; end if;
  if exists (select 1 from public.submissions s where s.assignment_id = old.id) then
    raise exception 'AWJ_HAS_SUBMISSIONS';
  end if;
  perform set_config('awj.deleting_assignment', old.id::text, true);
  return old;
end $$;
revoke all on function public.guard_assignment_delete_with_submissions() from public, anon, authenticated;
create trigger assignments_delete_guard
  before delete on public.assignments
  for each row execute function public.guard_assignment_delete_with_submissions();

-- Deleting a whole activity is allowed, while deleting one of its hidden tasks still is not.
create or replace function public.guard_activity_structure()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare v_id uuid := case when tg_op = 'DELETE' then old.assignment_id else new.assignment_id end;
begin
  if tg_op = 'DELETE'
     and (current_setting('awj.demo_reset', true) = 'on'
       or current_setting('awj.deleting_assignment', true) = v_id::text) then
    return old;
  end if;
  if exists (select 1 from public.assignments a where a.id = v_id and a.kind = 'activity') then
    if tg_table_name <> 'tasks' or tg_op = 'DELETE'
       or exists (select 1 from public.tasks t where t.assignment_id = v_id) then
      raise exception 'AWJ_ACTIVITY';
    end if;
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;

-- One immutable snapshot for actions even when the work itself is hard-deleted.
create or replace function public.write_work_audit(
  p_type text,
  p_id uuid,
  p_school uuid,
  p_class uuid,
  p_teacher uuid,
  p_class_name text,
  p_title text,
  p_action text,
  p_file_path text default null
)
returns void language plpgsql security definer set search_path = ''
as $$
declare v_actor_name text;
begin
  select p.full_name into v_actor_name from public.profiles p where p.id = auth.uid();
  insert into public.work_audit (
    entity_type, entity_id, school_id, class_id, teacher_id, class_name,
    title, action, actor, actor_name, file_path
  ) values (
    p_type, p_id, p_school, p_class, p_teacher, p_class_name,
    p_title, p_action, auth.uid(), coalesce(v_actor_name, 'مستخدم'), p_file_path
  );
end $$;
revoke all on function public.write_work_audit(text, uuid, uuid, uuid, uuid, text, text, text, text) from public, anon, authenticated;

create or replace function public.assignment_action_state(p_assignment uuid)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare v_a public.assignments; v_count bigint; v_class_name text;
begin
  select * into v_a from public.assignments a where a.id = p_assignment;
  if v_a.id is null or not public.can_manage_work(v_a.class_id) then raise exception 'AWJ_NOT_FOUND'; end if;
  select count(*) into v_count from public.submissions s where s.assignment_id = p_assignment;
  select c.name into v_class_name from public.classes c where c.id = v_a.class_id;
  return jsonb_build_object(
    'id', v_a.id, 'title', v_a.title, 'kind', v_a.kind, 'class_id', v_a.class_id,
    'class_name', v_class_name, 'archived_at', v_a.archived_at,
    'submission_count', v_count, 'has_submissions', v_count > 0
  );
end $$;

create or replace function public.delete_assignment(p_id uuid)
returns text language plpgsql security definer set search_path = ''
as $$
declare
  v_a public.assignments;
  v_school uuid;
  v_class_name text;
  v_teacher uuid;
begin
  select * into v_a from public.assignments a where a.id = p_id for update;
  if v_a.id is null or not public.can_manage_work(v_a.class_id) then raise exception 'AWJ_NOT_FOUND'; end if;
  if exists (select 1 from public.submissions s where s.assignment_id = p_id) then
    raise exception 'AWJ_HAS_SUBMISSIONS';
  end if;
  select c.school_id, c.name, c.teacher_id
    into v_school, v_class_name, v_teacher
    from public.classes c where c.id = v_a.class_id;
  perform public.write_work_audit('assignment', p_id, v_school, v_a.class_id, v_teacher, v_class_name, v_a.title, 'delete', v_a.file_path);
  delete from public.assignments where id = p_id;
  return v_a.file_path;
end $$;

create or replace function public.archive_assignment(p_id uuid)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  v_a public.assignments;
  v_school uuid;
  v_class_name text;
  v_teacher uuid;
begin
  select * into v_a from public.assignments a where a.id = p_id for update;
  if v_a.id is null or not public.can_manage_work(v_a.class_id) then raise exception 'AWJ_NOT_FOUND'; end if;
  if v_a.archived_at is not null then raise exception 'AWJ_ALREADY_ARCHIVED'; end if;
  if not exists (select 1 from public.submissions s where s.assignment_id = p_id) then
    raise exception 'AWJ_NO_SUBMISSIONS';
  end if;
  select c.school_id, c.name, c.teacher_id
    into v_school, v_class_name, v_teacher
    from public.classes c where c.id = v_a.class_id;
  update public.assignments set archived_at = now(), archived_by = auth.uid() where id = p_id;
  perform public.write_work_audit('assignment', p_id, v_school, v_a.class_id, v_teacher, v_class_name, v_a.title, 'archive');
end $$;

create or replace function public.restore_assignment(p_id uuid)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  v_a public.assignments;
  v_school uuid;
  v_class_name text;
  v_teacher uuid;
begin
  select * into v_a from public.assignments a where a.id = p_id for update;
  if v_a.id is null or not public.can_manage_work(v_a.class_id) then raise exception 'AWJ_NOT_FOUND'; end if;
  if v_a.archived_at is null then raise exception 'AWJ_NOT_ARCHIVED'; end if;
  select c.school_id, c.name, c.teacher_id
    into v_school, v_class_name, v_teacher
    from public.classes c where c.id = v_a.class_id;
  update public.assignments set archived_at = null, archived_by = null where id = p_id;
  perform public.write_work_audit('assignment', p_id, v_school, v_a.class_id, v_teacher, v_class_name, v_a.title, 'restore');
end $$;

create or replace function public.archived_work_list()
returns table (
  id uuid, title text, kind text, status text, class_id uuid, class_name text,
  archived_at timestamptz, submission_count bigint
)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not coalesce(public.my_role() in ('teacher', 'coordinator'), false) then raise exception 'AWJ_FORBIDDEN'; end if;
  return query
    select a.id, a.title, a.kind, a.status::text, a.class_id, c.name, a.archived_at,
           (select count(*) from public.submissions s where s.assignment_id = a.id)
    from public.assignments a
    join public.classes c on c.id = a.class_id
    where a.archived_at is not null
      and (public.teaches_class(c.id) or (public.my_role() = 'coordinator' and c.school_id = public.my_school_id()))
    order by a.archived_at desc;
end $$;

create or replace function public.work_audit_list()
returns table (
  id uuid, entity_type text, entity_id uuid, title text, class_name text,
  action text, actor_name text, at timestamptz
)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not coalesce(public.my_role() in ('teacher', 'coordinator'), false) then raise exception 'AWJ_FORBIDDEN'; end if;
  return query
    select a.id, a.entity_type, a.entity_id, a.title, a.class_name, a.action, a.actor_name, a.at
    from public.work_audit a
    where a.school_id = public.my_school_id()
      and (public.my_role() = 'coordinator' or a.teacher_id = auth.uid())
    order by a.at desc
    limit 200;
end $$;

-- Coordinator storage cleanup is permitted only for the exact file path logged by their delete.
create or replace function public.can_delete_assignment_file(p_name text)
returns boolean language sql stable security definer set search_path = ''
as $$
  select coalesce(public.my_role() = 'coordinator', false)
    and exists (
      select 1 from public.work_audit a
      where a.entity_type = 'assignment'
        and a.action = 'delete'
        and a.file_path = p_name
        and a.school_id = public.my_school_id()
        and a.actor = auth.uid()
    )
$$;
revoke all on function public.can_delete_assignment_file(text) from public, anon;
grant execute on function public.can_delete_assignment_file(text) to authenticated;

drop policy awj_assignment_files_delete on storage.objects;
create policy awj_assignment_files_delete on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'assignment-files'
    and (
      ((storage.foldername(name))[1] = auth.uid()::text and coalesce(public.my_role() = 'teacher', false))
      or public.can_delete_assignment_file(name)
    )
  );

-- Minimal class announcements: teachers/coordinators create; only members of the class read.
create or replace function public.create_class_announcement(p_class uuid, p_title text, p_body text)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare v_id uuid := gen_random_uuid(); v_title text := btrim(coalesce(p_title, '')); v_body text := btrim(coalesce(p_body, ''));
begin
  if not public.can_manage_work(p_class) then raise exception 'AWJ_FORBIDDEN'; end if;
  if char_length(v_title) not between 2 and 120 then raise exception 'AWJ_INVALID_TITLE'; end if;
  if char_length(v_body) not between 2 and 5000 then raise exception 'AWJ_INVALID_BODY'; end if;
  insert into public.class_announcements (id, class_id, created_by, title, body)
  values (v_id, p_class, auth.uid(), v_title, v_body);
  return v_id;
end $$;

create or replace function public.teacher_class_announcements(p_class uuid default null)
returns table (
  id uuid, class_id uuid, class_name text, title text, body text,
  author_name text, created_at timestamptz
)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not coalesce(public.my_role() in ('teacher', 'coordinator'), false) then raise exception 'AWJ_FORBIDDEN'; end if;
  return query
    select a.id, a.class_id, c.name, a.title, a.body, p.full_name, a.created_at
    from public.class_announcements a
    join public.classes c on c.id = a.class_id
    join public.profiles p on p.id = a.created_by
    where (p_class is null or a.class_id = p_class)
      and public.can_manage_work(a.class_id)
    order by a.created_at desc;
end $$;

create or replace function public.student_class_announcements()
returns table (
  id uuid, class_id uuid, class_name text, title text, body text,
  author_name text, created_at timestamptz
)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not coalesce(public.my_role() = 'student', false) then raise exception 'AWJ_FORBIDDEN'; end if;
  return query
    select a.id, a.class_id, c.name, a.title, a.body, p.full_name, a.created_at
    from public.class_announcements a
    join public.classes c on c.id = a.class_id
    join public.profiles p on p.id = a.created_by
    where public.in_class(a.class_id)
    order by a.created_at desc;
end $$;

create or replace function public.class_announcement(p_id uuid)
returns table (
  id uuid, class_id uuid, class_name text, title text, body text,
  author_name text, created_at timestamptz
)
language plpgsql stable security definer set search_path = ''
as $$
begin
  return query
    select a.id, a.class_id, c.name, a.title, a.body, p.full_name, a.created_at
    from public.class_announcements a
    join public.classes c on c.id = a.class_id
    join public.profiles p on p.id = a.created_by
    where a.id = p_id and public.can_manage_work(a.class_id);
  if not found then raise exception 'AWJ_NOT_FOUND'; end if;
end $$;

create or replace function public.delete_class_announcement(p_id uuid)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  v_a public.class_announcements;
  v_school uuid;
  v_class_name text;
  v_teacher uuid;
begin
  select * into v_a from public.class_announcements a where a.id = p_id for update;
  if v_a.id is null or not public.can_manage_work(v_a.class_id) then raise exception 'AWJ_NOT_FOUND'; end if;
  select c.school_id, c.name, c.teacher_id
    into v_school, v_class_name, v_teacher
    from public.classes c where c.id = v_a.class_id;
  perform public.write_work_audit('announcement', p_id, v_school, v_a.class_id, v_teacher, v_class_name, v_a.title, 'delete');
  delete from public.class_announcements where id = p_id;
end $$;

-- Archived work is omitted from live radar/recent data; active QR tokens stop resolving.
create or replace function public.recent_for(p_class uuid, p_limit integer)
returns jsonb language sql stable security definer set search_path = ''
as $$
  select coalesce((
    select jsonb_agg(x order by x ->> 'submitted_at' desc) from (
      select jsonb_build_object(
        'id', s.id, 'assignment_id', a.id, 'title', a.title, 'version', s.version, 'is_late', s.is_late,
        'submitted_at', s.submitted_at, 'submitter_name', p.full_name, 'group_name', g.name, 'source', s.source
      ) as x
      from public.submissions s
      join public.assignments a on a.id = s.assignment_id
      join public.profiles p on p.id = s.submitted_by
      left join public.groups g on g.id = s.owner_group
      where a.class_id = p_class and a.kind = 'official' and a.archived_at is null
      order by s.submitted_at desc
      limit least(greatest(coalesce(p_limit, 10), 1), 50)
    ) t
  ), '[]'::jsonb)
$$;

create or replace function public.radar_for(p_class uuid)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare v jsonb;
begin
  with cur as (
    select a.* from public.assignments a
    where a.class_id = p_class and a.status = 'published' and a.kind = 'official' and a.archived_at is null
      and greatest(a.due_at, (select max(e.due_at) from public.deadline_extensions e where e.assignment_id = a.id))
          > now() - interval '7 days'
  ),
  members as (
    select m.student_id, m.group_id, m.joined_at, p.full_name
    from public.class_members m join public.profiles p on p.id = m.student_id
    where m.class_id = p_class and p.approval = 'approved' and not p.disabled
  ),
  owners as (
    select c.id as assignment_id, m.student_id as owner_student, null::uuid as owner_group,
           m.full_name as name, null::text as members, m.joined_at, array[m.student_id] as student_ids
    from cur c cross join members m
    where c.submission_mode = 'individual'
    union all
    select c.id, null, g.id, g.name,
           string_agg(m.full_name, '، ' order by m.full_name), min(m.joined_at), array_agg(m.student_id)
    from cur c join public.groups g on g.class_id = p_class
    join members m on m.group_id = g.id
    where c.submission_mode = 'group'
    group by c.id, g.id, g.name
  ),
  facts as (
    select o.*, c.title, c.submission_mode, c.published_at,
           public.owner_due(c.id, o.owner_student, o.owner_group) as due_at,
           s.id as sub_id, s.version, s.is_late, s.submitted_at,
           coalesce(s.id is not null and exists (
             select 1 from jsonb_array_elements(s.answers) x where btrim(coalesce(x ->> 'answer', '')) = ''
           ), false) as missing_answer,
           case when s.id is null then '{}'::text[] else coalesce((
             select array_agg(t.letter order by t.letter) from public.tasks t
             where t.assignment_id = c.id
               and not exists (select 1 from public.submission_files f where f.submission_id = s.id and f.task_id = t.id)
           ), '{}') end as missing_tasks,
           (select max(op.last_opened_at) from public.assignment_opens op
             where op.assignment_id = c.id and op.student_id = any(o.student_ids)) as last_opened,
           (s.id is not null and not exists (select 1 from public.feedback fb where fb.submission_id = s.id)) as waiting_grade
    from owners o
    join cur c on c.id = o.assignment_id
    left join public.submissions s on s.assignment_id = c.id and s.is_latest
      and (s.owner_student = o.owner_student or s.owner_group = o.owner_group)
  ),
  ranked as (
    select f.*,
      case
        when f.sub_id is null and f.due_at <= now() + interval '48 hours' then 'red:due'
        when f.sub_id is not null and f.missing_answer then 'red:no_answer'
        when f.sub_id is null and coalesce(f.last_opened, greatest(f.published_at, f.joined_at)) <= now() - interval '3 days' then 'red:not_opened'
        when f.sub_id is not null and f.is_late then 'yellow:late'
        when f.sub_id is not null and cardinality(f.missing_tasks) > 0 then 'yellow:missing_task'
        when f.sub_id is not null then 'green:complete'
        else 'none:pending'
      end as rule
    from facts f
  )
  select jsonb_build_object(
    'now', now(),
    'rows', coalesce((
      select jsonb_agg(jsonb_build_object(
        'assignment_id', r.assignment_id, 'title', r.title, 'mode', r.submission_mode,
        'owner_student', r.owner_student, 'owner_group', r.owner_group, 'name', r.name, 'members', r.members,
        'color', split_part(r.rule, ':', 1), 'reason', split_part(r.rule, ':', 2),
        'due_at', r.due_at, 'extended', r.due_at is distinct from (select a.due_at from public.assignments a where a.id = r.assignment_id),
        'submitted_at', r.submitted_at, 'version', r.version, 'missing_tasks', to_jsonb(r.missing_tasks),
        'last_opened', r.last_opened, 'waiting_grade', r.waiting_grade
      ) order by array_position(array['red', 'yellow', 'green', 'none'], split_part(r.rule, ':', 1)), r.due_at, r.name)
      from ranked r
    ), '[]'::jsonb),
    'assignments', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', c.id, 'title', c.title, 'due_at', c.due_at, 'mode', c.submission_mode,
        'total', (select count(*) from ranked r where r.assignment_id = c.id),
        'submitted', (select count(*) from ranked r where r.assignment_id = c.id and r.sub_id is not null),
        'waiting_grade', (select count(*) from ranked r where r.assignment_id = c.id and r.waiting_grade)
      ) order by c.due_at)
      from cur c
    ), '[]'::jsonb),
    'activities', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', a.id, 'title', a.title, 'due_at', a.due_at,
        'today', (a.due_at at time zone 'Asia/Amman')::date = (now() at time zone 'Asia/Amman')::date,
        'total', (select count(*) from members),
        'submitted', (select count(distinct s.owner_student) from public.submissions s
                       join members m on m.student_id = s.owner_student where s.assignment_id = a.id)
      ) order by a.due_at)
      from public.assignments a
      where a.class_id = p_class and a.kind = 'activity' and a.status = 'published' and a.archived_at is null
        and (a.due_at > now() or (a.due_at at time zone 'Asia/Amman')::date = (now() at time zone 'Asia/Amman')::date)
    ), '[]'::jsonb)
  ) into v;
  return v;
end $$;

create or replace function public.qr_open(p_token text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_a       public.assignments;
  v_aid     uuid;
  v_task    uuid;
  v_group   uuid;
  v_gname   text;
  v_due     timestamptz;
  v_latest  public.submissions;
  v_blocked text;
begin
  select a.id into v_aid from public.assignments a where a.qr_token = p_token;
  if v_aid is null then
    select t.assignment_id, t.id into v_aid, v_task from public.tasks t where t.qr_token = p_token;
  end if;
  select a.* into v_a from public.assignments a where a.id = v_aid;
  if v_a.id is null or v_a.status <> 'published' or v_a.archived_at is not null then raise exception 'AWJ_QR_NOT_FOUND'; end if;
  if not coalesce(public.my_role() = 'student', false) then raise exception 'AWJ_NOT_STUDENT'; end if;
  if not coalesce(public.in_class(v_a.class_id), false) then raise exception 'AWJ_NOT_IN_CLASS'; end if;

  if v_a.submission_mode = 'group' then
    select m.group_id, g.name into v_group, v_gname
    from public.class_members m left join public.groups g on g.id = m.group_id
    where m.class_id = v_a.class_id and m.student_id = auth.uid();
  end if;
  v_due := public.owner_due(v_a.id, case when v_a.submission_mode = 'individual' then auth.uid() end, v_group);
  select s.* into v_latest from public.submissions s
   where s.assignment_id = v_a.id and s.is_latest
     and ((v_a.submission_mode = 'individual' and s.owner_student = auth.uid()) or (v_group is not null and s.owner_group = v_group));

  v_blocked := case
    when v_a.submission_mode = 'group' and v_group is null then 'no_group'
    when now() > v_due and not v_a.allow_late then 'deadline'
  end;
  perform public.mark_assignment_opened(v_a.id);

  return jsonb_build_object(
    'assignment_id', v_a.id, 'title', v_a.title, 'kind', v_a.kind, 'description', v_a.description,
    'class_name', (select c.name from public.classes c where c.id = v_a.class_id),
    'mode', v_a.submission_mode, 'group_name', v_gname,
    'due_at', v_due, 'allow_late', v_a.allow_late, 'late', now() > v_due,
    'task_id', v_task, 'blocked', v_blocked, 'latest_version', v_latest.version,
    'tasks', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', t.id, 'letter', t.letter, 'title', t.title,
        'files', (select count(*) from public.submission_files f where f.submission_id = v_latest.id and f.task_id = t.id)
      ) order by t.letter)
      from public.tasks t where t.assignment_id = v_a.id
    ), '[]'::jsonb)
  );
end $$;

revoke all on function public.assignment_action_state(uuid), public.delete_assignment(uuid),
  public.archive_assignment(uuid), public.restore_assignment(uuid), public.archived_work_list(),
  public.work_audit_list(), public.create_class_announcement(uuid, text, text),
  public.teacher_class_announcements(uuid), public.student_class_announcements(),
  public.class_announcement(uuid), public.delete_class_announcement(uuid)
  from public, anon;
grant execute on function public.assignment_action_state(uuid), public.delete_assignment(uuid),
  public.archive_assignment(uuid), public.restore_assignment(uuid), public.archived_work_list(),
  public.work_audit_list(), public.create_class_announcement(uuid, text, text),
  public.teacher_class_announcements(uuid), public.student_class_announcements(),
  public.class_announcement(uuid), public.delete_class_announcement(uuid)
  to authenticated;
