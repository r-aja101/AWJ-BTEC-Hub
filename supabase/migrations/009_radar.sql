-- 009: class radar (milestone 5) + optional understanding answers.
--
-- * Understanding answers are optional now: a blank answer is stored as '' in the snapshot
--   (the radar flags it red).
-- * assignment_opens: when a student last opened an assignment (radar "not opened" rule).
-- * deadline_extensions: per-student (individual) / per-group (group mode) due date. The
--   effective due date = extension or the assignment's due date; submit_assignment uses it.
-- * notifications: in-app reminders, teacher questions and extensions for students.
-- * class_radar(p_class): one row per owner (student / group) and current assignment with a
--   colour + reason. Rules live in ONE place (the CASE in class_radar), first match wins.
-- * Realtime: submissions + notifications are published (RLS still applies per subscriber).

-- ---------------------------------------------------------------- tables

create table public.assignment_opens (
  assignment_id   uuid not null references public.assignments (id) on delete cascade,
  student_id      uuid not null references public.profiles (id) on delete cascade,
  first_opened_at timestamptz not null default now(),
  last_opened_at  timestamptz not null default now(),
  primary key (assignment_id, student_id)
);

create table public.deadline_extensions (
  id            uuid primary key default gen_random_uuid(),
  assignment_id uuid not null references public.assignments (id) on delete cascade,
  owner_student uuid references public.profiles (id) on delete cascade,
  owner_group   uuid references public.groups (id) on delete cascade,
  due_at        timestamptz not null,
  created_by    uuid not null references public.profiles (id) on delete cascade,
  created_at    timestamptz not null default now(),
  check ((owner_student is null) <> (owner_group is null))
);
create unique index deadline_extensions_student on public.deadline_extensions (assignment_id, owner_student) where owner_student is not null;
create unique index deadline_extensions_group on public.deadline_extensions (assignment_id, owner_group) where owner_group is not null;

create type public.notification_kind as enum ('reminder', 'question', 'extension');

create table public.notifications (
  id            uuid primary key default gen_random_uuid(),
  recipient_id  uuid not null references public.profiles (id) on delete cascade,
  kind          public.notification_kind not null,
  assignment_id uuid not null references public.assignments (id) on delete cascade,
  body          text check (body is null or char_length(body) <= 1000),
  due_at        timestamptz,
  created_by    uuid not null references public.profiles (id) on delete cascade,
  created_at    timestamptz not null default now(),
  read_at       timestamptz
);
create index notifications_recipient_idx on public.notifications (recipient_id, created_at desc);
create index notifications_assignment_idx on public.notifications (assignment_id);

alter table public.assignment_opens enable row level security;
alter table public.deadline_extensions enable row level security;
alter table public.notifications enable row level security;
revoke all on public.assignment_opens, public.deadline_extensions, public.notifications from anon;
revoke insert, update, delete, truncate on public.assignment_opens, public.deadline_extensions, public.notifications from authenticated;

create policy assignment_opens_select on public.assignment_opens
  for select to authenticated
  using (
    (student_id = auth.uid() and coalesce(public.my_role() = 'student', false))
    or exists (select 1 from public.assignments a where a.id = assignment_id and public.teaches_class(a.class_id))
  );

create policy deadline_extensions_select on public.deadline_extensions
  for select to authenticated
  using (
    exists (
      select 1 from public.assignments a
      where a.id = assignment_id
        and (
          public.teaches_class(a.class_id)
          or (a.status = 'published' and public.in_class(a.class_id)
              and (owner_student = auth.uid() or (owner_group is not null and public.in_group(owner_group))))
        )
    )
  );

create policy notifications_select on public.notifications
  for select to authenticated
  using (
    (recipient_id = auth.uid() and public.my_role() is not null)
    or (created_by = auth.uid() and exists (select 1 from public.assignments a where a.id = assignment_id and public.teaches_class(a.class_id)))
  );

-- ---------------------------------------------------------------- helpers

-- Due date for one owner: their extension, else the assignment's due date.
create or replace function public.owner_due(p_assignment uuid, p_student uuid, p_group uuid)
returns timestamptz language sql stable security definer set search_path = ''
as $$
  select coalesce(
    (select e.due_at from public.deadline_extensions e
      where e.assignment_id = p_assignment
        and ((p_student is not null and e.owner_student = p_student) or (p_group is not null and e.owner_group = p_group))
      limit 1),
    (select a.due_at from public.assignments a where a.id = p_assignment)
  )
$$;
revoke all on function public.owner_due(uuid, uuid, uuid) from public, anon, authenticated;

-- Validates a teacher action target and returns the recipients (student, or current group members).
create or replace function public.radar_target(p_assignment uuid, p_student uuid, p_group uuid)
returns uuid[] language plpgsql stable security definer set search_path = ''
as $$
declare
  v_a   public.assignments;
  v_ids uuid[];
begin
  select * into v_a from public.assignments where id = p_assignment;
  if v_a.id is null or not public.teaches_class(v_a.class_id) then raise exception 'AWJ_FORBIDDEN'; end if;
  if v_a.status <> 'published' then raise exception 'AWJ_NOT_PUBLISHED'; end if;
  if (p_student is null) = (p_group is null) then raise exception 'AWJ_INVALID_TARGET'; end if;
  if p_student is not null then
    if not exists (select 1 from public.class_members where class_id = v_a.class_id and student_id = p_student) then
      raise exception 'AWJ_INVALID_TARGET';
    end if;
    return array[p_student];
  end if;
  if not exists (select 1 from public.groups where id = p_group and class_id = v_a.class_id) then
    raise exception 'AWJ_INVALID_TARGET';
  end if;
  select coalesce(array_agg(student_id), '{}') into v_ids from public.class_members where class_id = v_a.class_id and group_id = p_group;
  if cardinality(v_ids) = 0 then raise exception 'AWJ_EMPTY_GROUP'; end if;
  return v_ids;
end $$;
revoke all on function public.radar_target(uuid, uuid, uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------- student: opened

create or replace function public.mark_assignment_opened(p_assignment uuid)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if not exists (select 1 from public.assignments a where a.id = p_assignment and a.status = 'published' and public.in_class(a.class_id)) then
    raise exception 'AWJ_FORBIDDEN';
  end if;
  insert into public.assignment_opens (assignment_id, student_id) values (p_assignment, auth.uid())
  on conflict (assignment_id, student_id) do update set last_opened_at = now();
end $$;

create or replace function public.mark_notifications_read(p_ids uuid[] default null)
returns integer language plpgsql security definer set search_path = ''
as $$
declare v_n integer;
begin
  if public.my_role() is null then raise exception 'AWJ_FORBIDDEN'; end if;
  update public.notifications set read_at = now()
   where recipient_id = auth.uid() and read_at is null and (p_ids is null or id = any(p_ids));
  get diagnostics v_n = row_count;
  return v_n;
end $$;

-- ---------------------------------------------------------------- teacher actions

-- "ذكّره": in-app reminder (optional custom text).
create or replace function public.remind_owner(p_assignment uuid, p_student uuid default null, p_group uuid default null, p_message text default null)
returns integer language plpgsql security definer set search_path = ''
as $$
declare
  v_ids uuid[] := public.radar_target(p_assignment, p_student, p_group);
  v_msg text := nullif(btrim(coalesce(p_message, '')), '');
begin
  if v_msg is not null and char_length(v_msg) > 1000 then raise exception 'AWJ_INVALID_MESSAGE'; end if;
  insert into public.notifications (recipient_id, kind, assignment_id, body, created_by)
  select unnest(v_ids), 'reminder', p_assignment, v_msg, auth.uid();
  return cardinality(v_ids);
end $$;

-- "اسأله": a question for this student / group; shown as a notification and on the assignment page.
create or replace function public.ask_owner(p_assignment uuid, p_question text, p_student uuid default null, p_group uuid default null)
returns integer language plpgsql security definer set search_path = ''
as $$
declare
  v_ids uuid[] := public.radar_target(p_assignment, p_student, p_group);
  v_q   text := btrim(coalesce(p_question, ''));
begin
  if char_length(v_q) not between 2 and 500 then raise exception 'AWJ_INVALID_QUESTION'; end if;
  insert into public.notifications (recipient_id, kind, assignment_id, body, created_by)
  select unnest(v_ids), 'question', p_assignment, v_q, auth.uid();
  return cardinality(v_ids);
end $$;

-- "مدّد": new due date for one student (individual mode) or one group (group mode).
create or replace function public.extend_deadline(p_assignment uuid, p_due timestamptz, p_student uuid default null, p_group uuid default null)
returns timestamptz language plpgsql security definer set search_path = ''
as $$
declare
  v_ids  uuid[] := public.radar_target(p_assignment, p_student, p_group);
  v_mode public.submission_mode;
  v_due  timestamptz;
begin
  select submission_mode, due_at into v_mode, v_due from public.assignments where id = p_assignment;
  if (v_mode = 'group') <> (p_group is not null) then raise exception 'AWJ_INVALID_TARGET'; end if;
  if p_due is null or p_due <= now() or p_due <= v_due then raise exception 'AWJ_INVALID_DUE'; end if;
  if p_due > v_due + interval '180 days' then raise exception 'AWJ_INVALID_DUE'; end if;

  if p_student is not null then
    insert into public.deadline_extensions (assignment_id, owner_student, due_at, created_by)
    values (p_assignment, p_student, p_due, auth.uid())
    on conflict (assignment_id, owner_student) where owner_student is not null
    do update set due_at = excluded.due_at, created_by = excluded.created_by, created_at = now();
  else
    insert into public.deadline_extensions (assignment_id, owner_group, due_at, created_by)
    values (p_assignment, p_group, p_due, auth.uid())
    on conflict (assignment_id, owner_group) where owner_group is not null
    do update set due_at = excluded.due_at, created_by = excluded.created_by, created_at = now();
  end if;

  insert into public.notifications (recipient_id, kind, assignment_id, due_at, created_by)
  select unnest(v_ids), 'extension', p_assignment, p_due, auth.uid();
  return p_due;
end $$;

-- ---------------------------------------------------------------- radar

-- Current assignments of a class (published, due — or an extension — within the last 7 days
-- or later), one row per owner with a colour and a reason. RULES (first match wins):
--   red    due     : not submitted and due within 48h (or passed)
--   red    no_answer: submitted but an understanding question is blank
--   red    not_opened: not submitted and not opened for 3 days
--   (milestone 10: add the similarity rule here)
--   yellow late    : submitted late
--   yellow missing_task: latest version has no file for some task
--   green  complete: submitted completely and on time
--   none   pending : not submitted, still time (not listed)
create or replace function public.class_radar(p_class uuid)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare v jsonb;
begin
  if not public.teaches_class(p_class) then raise exception 'AWJ_FORBIDDEN'; end if;

  with cur as (
    select a.* from public.assignments a
    where a.class_id = p_class and a.status = 'published'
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
             where op.assignment_id = c.id and op.student_id = any(o.student_ids)) as last_opened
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
        -- milestone 10: when <similar to another submission> then 'red:similar'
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
        'last_opened', r.last_opened,
        -- milestone 6: only latest versions without a grade
        'waiting_grade', r.sub_id is not null
      ) order by array_position(array['red', 'yellow', 'green', 'none'], split_part(r.rule, ':', 1)), r.due_at, r.name)
      from ranked r
    ), '[]'::jsonb),
    'assignments', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', c.id, 'title', c.title, 'due_at', c.due_at, 'mode', c.submission_mode,
        'total', (select count(*) from ranked r where r.assignment_id = c.id),
        'submitted', (select count(*) from ranked r where r.assignment_id = c.id and r.sub_id is not null),
        'waiting_grade', (select count(*) from ranked r where r.assignment_id = c.id and r.sub_id is not null)
      ) order by c.due_at)
      from cur c
    ), '[]'::jsonb)
  ) into v;
  return v;
end $$;

-- Latest submissions of a class (newest first), for the live "آخر التسليمات" list.
create or replace function public.class_recent_submissions(p_class uuid, p_limit integer default 10)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
begin
  if not public.teaches_class(p_class) then raise exception 'AWJ_FORBIDDEN'; end if;
  return coalesce((
    select jsonb_agg(x order by x ->> 'submitted_at' desc) from (
      select jsonb_build_object(
        'id', s.id, 'assignment_id', a.id, 'title', a.title, 'version', s.version, 'is_late', s.is_late,
        'submitted_at', s.submitted_at, 'submitter_name', p.full_name, 'group_name', g.name
      ) as x
      from public.submissions s
      join public.assignments a on a.id = s.assignment_id
      join public.profiles p on p.id = s.submitted_by
      left join public.groups g on g.id = s.owner_group
      where a.class_id = p_class
      order by s.submitted_at desc
      limit least(greatest(coalesce(p_limit, 10), 1), 50)
    ) t
  ), '[]'::jsonb);
end $$;

-- ---------------------------------------------------------------- submit (extensions + optional answers)

create or replace function public.submit_assignment(p_assignment uuid, p_files jsonb, p_answers jsonb default '[]'::jsonb)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_a       public.assignments;
  v_group   uuid;
  v_student uuid;
  v_due     timestamptz;
  v_late    boolean;
  v_version integer;
  v_sub     uuid;
  v_f       jsonb;
  v_q       record;
  v_answers jsonb := '[]'::jsonb;
  v_answer  text;
  v_path    text;
  v_task    uuid;
  v_obj     record;
  v_mime    text;
  v_size    bigint;
  v_kind    text;
  v_name    text;
  v_sha     text;
  v_pos     integer := 0;
begin
  select * into v_a from public.assignments where id = p_assignment;
  if v_a.id is null or v_a.status <> 'published' or not public.in_class(v_a.class_id) then
    raise exception 'AWJ_FORBIDDEN';
  end if;

  if v_a.submission_mode = 'group' then
    select group_id into v_group from public.class_members where class_id = v_a.class_id and student_id = auth.uid();
    if v_group is null then raise exception 'AWJ_NO_GROUP'; end if;
    perform pg_advisory_xact_lock(hashtextextended(p_assignment::text || v_group::text, 0));
  else
    v_student := auth.uid();
    perform pg_advisory_xact_lock(hashtextextended(p_assignment::text || v_student::text, 0));
  end if;

  v_due := public.owner_due(p_assignment, v_student, v_group);
  v_late := now() > v_due;
  if v_late and not v_a.allow_late then raise exception 'AWJ_DEADLINE_PASSED'; end if;

  if jsonb_typeof(p_files) is distinct from 'array' or jsonb_array_length(p_files) = 0 then
    raise exception 'AWJ_NO_FILES';
  end if;
  if jsonb_array_length(p_files) > 30 then raise exception 'AWJ_TOO_MANY_FILES'; end if;

  -- answers are optional; every question is snapshotted ('' when left blank)
  for v_q in select id, position, question from public.understanding_questions
             where assignment_id = p_assignment order by position loop
    v_answer := null;
    select btrim(coalesce(e ->> 'answer', '')) into v_answer
    from jsonb_array_elements(case when jsonb_typeof(p_answers) = 'array' then p_answers else '[]'::jsonb end) e
    where e ->> 'question_id' = v_q.id::text
    limit 1;
    if char_length(coalesce(v_answer, '')) > 3000 then raise exception 'AWJ_ANSWER_TOO_LONG:%', v_q.position; end if;
    v_answers := v_answers || jsonb_build_object('question_id', v_q.id, 'position', v_q.position,
                                                 'question', v_q.question, 'answer', coalesce(v_answer, ''));
  end loop;

  select coalesce(max(version), 0) + 1 into v_version from public.submissions
  where assignment_id = p_assignment
    and (owner_student = v_student or owner_group = v_group);
  update public.submissions set is_latest = false
  where assignment_id = p_assignment and is_latest
    and (owner_student = v_student or owner_group = v_group);

  insert into public.submissions (assignment_id, submitted_by, owner_student, owner_group, version, is_late, answers)
  values (p_assignment, auth.uid(), v_student, v_group, v_version, v_late, v_answers)
  returning id into v_sub;

  for v_f in select value from jsonb_array_elements(p_files) loop
    v_pos := v_pos + 1;
    v_path := coalesce(v_f ->> 'path', '');
    v_name := btrim(coalesce(v_f ->> 'file_name', ''));
    v_sha := lower(coalesce(v_f ->> 'sha256', ''));
    begin
      v_task := (v_f ->> 'task_id')::uuid;
    exception when others then
      raise exception 'AWJ_INVALID_TASK';
    end;
    if not exists (select 1 from public.tasks where id = v_task and assignment_id = p_assignment) then
      raise exception 'AWJ_INVALID_TASK';
    end if;
    if char_length(v_name) not between 1 and 200 then raise exception 'AWJ_INVALID_FILE'; end if;
    if v_sha !~ '^[0-9a-f]{64}$' then raise exception 'AWJ_INVALID_FILE'; end if;

    if not (
      v_path ~ ('^' || auth.uid()::text || '/' || p_assignment::text || '/[^/]+$')
      or exists (
        select 1 from public.submission_files sf join public.submissions s on s.id = sf.submission_id
        where sf.path = v_path and s.assignment_id = p_assignment and s.id <> v_sub
          and (s.owner_student = v_student or s.owner_group = v_group)
      )
    ) then
      raise exception 'AWJ_INVALID_FILE';
    end if;

    select metadata into v_obj from storage.objects where bucket_id = 'submission-files' and name = v_path;
    if not found then raise exception 'AWJ_INVALID_FILE'; end if;
    v_mime := lower(coalesce(v_obj.metadata ->> 'mimetype', ''));
    v_size := coalesce((v_obj.metadata ->> 'size')::bigint, 0);
    v_kind := case
      when v_mime like 'image/%' then 'image'
      when v_mime = 'application/pdf' then 'pdf'
      when v_mime in ('application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') then 'word'
      when v_mime in ('application/vnd.ms-powerpoint', 'application/vnd.openxmlformats-officedocument.presentationml.presentation') then 'powerpoint'
      when v_mime in ('video/mp4', 'video/quicktime') then 'video'
    end;
    if v_kind is null then raise exception 'AWJ_INVALID_FILE_TYPE'; end if;
    if v_size > (case when v_kind = 'video' then 52428800 else 10485760 end) then
      raise exception 'AWJ_FILE_TOO_LARGE';
    end if;

    -- a reused file keeps the text extracted when it was first submitted
    insert into public.submission_files (submission_id, task_id, position, path, file_name, mime, kind, size_bytes, sha256, extracted_text)
    values (v_sub, v_task, v_pos, v_path, v_name, v_mime, v_kind, v_size, v_sha,
            coalesce(nullif(left(v_f ->> 'extracted_text', 200000), ''),
                     (select sf.extracted_text from public.submission_files sf
                       where sf.path = v_path and sf.submission_id <> v_sub and sf.extracted_text is not null limit 1)));
  end loop;

  return jsonb_build_object('id', v_sub, 'version', v_version, 'is_late', v_late);
end $$;

-- ---------------------------------------------------------------- grants + realtime

revoke all on function public.mark_assignment_opened(uuid), public.mark_notifications_read(uuid[]),
  public.remind_owner(uuid, uuid, uuid, text), public.ask_owner(uuid, text, uuid, uuid),
  public.extend_deadline(uuid, timestamptz, uuid, uuid), public.class_radar(uuid),
  public.class_recent_submissions(uuid, integer), public.submit_assignment(uuid, jsonb, jsonb) from public, anon;
grant execute on function public.mark_assignment_opened(uuid), public.mark_notifications_read(uuid[]),
  public.remind_owner(uuid, uuid, uuid, text), public.ask_owner(uuid, text, uuid, uuid),
  public.extend_deadline(uuid, timestamptz, uuid, uuid), public.class_radar(uuid),
  public.class_recent_submissions(uuid, integer), public.submit_assignment(uuid, jsonb, jsonb) to authenticated;

alter publication supabase_realtime add table public.submissions, public.notifications;
