-- 013: class activities ("⚡ نشاط صفي") next to official assignments ("📋 مهمة رسمية").
--
-- * assignments.kind ('official' | 'activity') + assignments.description (short, optional).
-- * An activity is a published, individual assignment with ONE hidden task (A) and no criteria,
--   questions or checklist (enforced by triggers), so it reuses versions / deadline / storage /
--   QR (qr_open, submit_by_qr) as they are. Created / edited only via save_activity().
-- * Students may add a short note to a QR submission (submissions.note).
-- * Teacher: activity_board() (live grid + "لم يسلّموا بعد"), activity_set_ok() ("✅ تمام"),
--   activity_comment() ("💬 تعليق" → 'activity_comment' notification).
-- * Separation: activities are left out of radar colours/rows, the recent list and grading
--   (no criteria → nothing can be marked or sent). radar_for() returns them only as a small
--   "activities" list (submitted / total). Excel export and similarity (later) must filter kind = 'official'.
-- * Demo: "تحضير طبق اليوم" ends today 23:59 Amman, 10 photos, fixed QR demo-today.

alter type public.notification_kind add value if not exists 'activity_comment';

alter table public.assignments
  add column kind text not null default 'official' constraint assignments_kind_check check (kind in ('official', 'activity')),
  add column description text constraint assignments_description_check check (description is null or char_length(description) <= 500);
alter table public.submissions
  add column note text constraint submissions_note_check check (note is null or char_length(note) <= 500);

create table public.activity_reviews (
  submission_id uuid primary key references public.submissions (id) on delete cascade,
  ok            boolean not null default false,
  comment       text check (comment is null or char_length(comment) between 1 and 500),
  updated_by    uuid references public.profiles (id) on delete set null,
  updated_at    timestamptz not null default now()
);
alter table public.activity_reviews enable row level security;
revoke all on public.activity_reviews from anon, authenticated;

-- ---------------------------------------------------------------- structure guards

-- An activity has exactly one task and never criteria / questions / checklist items.
create or replace function public.guard_activity_structure()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare v_id uuid := case when tg_op = 'DELETE' then old.assignment_id else new.assignment_id end;
begin
  if exists (select 1 from public.assignments a where a.id = v_id and a.kind = 'activity') then
    if tg_table_name <> 'tasks' or tg_op = 'DELETE'
       or exists (select 1 from public.tasks t where t.assignment_id = v_id) then
      raise exception 'AWJ_ACTIVITY';
    end if;
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
revoke all on function public.guard_activity_structure() from public, anon, authenticated;

create trigger tasks_activity_guard before insert or delete on public.tasks
  for each row execute function public.guard_activity_structure();
create trigger criteria_activity_guard before insert on public.criteria
  for each row execute function public.guard_activity_structure();
create trigger questions_activity_guard before insert on public.understanding_questions
  for each row execute function public.guard_activity_structure();
create trigger checklist_activity_guard before insert on public.checklist_items
  for each row execute function public.guard_activity_structure();

-- kind never changes; an activity stays published, individual, no late submissions.
create or replace function public.guard_assignment_kind()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if new.kind is distinct from old.kind then raise exception 'AWJ_ACTIVITY'; end if;
  if old.kind = 'activity' and (new.status <> 'published' or new.submission_mode <> 'individual' or new.allow_late
                                or new.file_path is not null) then
    raise exception 'AWJ_ACTIVITY';
  end if;
  return new;
end $$;
revoke all on function public.guard_assignment_kind() from public, anon, authenticated;
create trigger assignments_kind_guard before update on public.assignments
  for each row execute function public.guard_assignment_kind();

-- ---------------------------------------------------------------- save_activity

-- Create (new p_id) or edit an activity of a class the caller teaches. Title 2–120, description ≤ 500,
-- due date in the future (when created or changed).
create or replace function public.save_activity(p_id uuid, p_class uuid, p_title text, p_description text, p_due timestamptz)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare
  v_a     public.assignments;
  v_title text := btrim(coalesce(p_title, ''));
  v_desc  text := nullif(btrim(coalesce(p_description, '')), '');
begin
  if p_id is null or not public.teaches_class(p_class) then raise exception 'AWJ_FORBIDDEN'; end if;
  if char_length(v_title) not between 2 and 120 then raise exception 'AWJ_INVALID_TITLE'; end if;
  if char_length(coalesce(v_desc, '')) > 500 then raise exception 'AWJ_INVALID_DESCRIPTION'; end if;
  if p_due is null then raise exception 'AWJ_INVALID_DUE'; end if;

  select * into v_a from public.assignments where id = p_id for update;
  if v_a.id is null then
    if p_due <= now() then raise exception 'AWJ_DUE_PAST'; end if;
    insert into public.assignments (id, class_id, created_by, title, description, due_at, status, published_at,
                                    submission_mode, allow_late, kind)
    values (p_id, p_class, auth.uid(), v_title, v_desc, p_due, 'published', now(), 'individual', false, 'activity');
    insert into public.tasks (assignment_id, letter) values (p_id, 'A');
  else
    if v_a.kind <> 'activity' or v_a.class_id <> p_class then raise exception 'AWJ_FORBIDDEN'; end if;
    if p_due is distinct from v_a.due_at and p_due <= now() then raise exception 'AWJ_DUE_PAST'; end if;
    update public.assignments set title = v_title, description = v_desc, due_at = p_due, updated_at = now() where id = p_id;
  end if;
  return p_id;
end $$;

-- ---------------------------------------------------------------- teacher: board + quick review

create or replace function public.activity_board(p_assignment uuid)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  v_a public.assignments;
  v   jsonb;
begin
  select * into v_a from public.assignments where id = p_assignment;
  if v_a.id is null or v_a.kind <> 'activity' or not public.teaches_class(v_a.class_id) then raise exception 'AWJ_FORBIDDEN'; end if;
  with members as (
    select m.student_id, p.full_name from public.class_members m join public.profiles p on p.id = m.student_id
    where m.class_id = v_a.class_id and p.approval = 'approved' and not p.disabled
  ),
  latest as (select s.* from public.submissions s where s.assignment_id = p_assignment and s.is_latest)
  select jsonb_build_object(
    'id', v_a.id, 'title', v_a.title, 'description', v_a.description, 'due_at', v_a.due_at,
    'qr_token', v_a.qr_token, 'class_id', v_a.class_id,
    'class_name', (select c.name from public.classes c where c.id = v_a.class_id),
    'total', (select count(*) from members),
    'submitted', (select count(*) from latest l join members m on m.student_id = l.owner_student),
    'cards', coalesce((
      select jsonb_agg(jsonb_build_object(
        'submission_id', l.id, 'student_id', l.owner_student, 'name', p.full_name, 'version', l.version,
        'submitted_at', l.submitted_at, 'is_late', l.is_late, 'note', l.note, 'source', l.source,
        'files', coalesce((select jsonb_agg(jsonb_build_object('path', f.path, 'kind', f.kind, 'file_name', f.file_name) order by f.position)
                           from public.submission_files f where f.submission_id = l.id), '[]'::jsonb),
        'ok', coalesce(r.ok, false), 'comment', r.comment
      ) order by l.submitted_at desc)
      from latest l join public.profiles p on p.id = l.owner_student
      left join public.activity_reviews r on r.submission_id = l.id
    ), '[]'::jsonb),
    'missing', coalesce((
      select jsonb_agg(jsonb_build_object('student_id', m.student_id, 'name', m.full_name) order by m.full_name)
      from members m where not exists (select 1 from latest l where l.owner_student = m.student_id)
    ), '[]'::jsonb)
  ) into v;
  return v;
end $$;

-- the activity submission the caller (teacher of its class) may review
create or replace function public.activity_target(p_submission uuid)
returns public.submissions language plpgsql stable security definer set search_path = ''
as $$
declare v_s public.submissions;
begin
  select s.* into v_s from public.submissions s join public.assignments a on a.id = s.assignment_id
   where s.id = p_submission and a.kind = 'activity' and public.teaches_class(a.class_id);
  if v_s.id is null then raise exception 'AWJ_FORBIDDEN'; end if;
  return v_s;
end $$;
revoke all on function public.activity_target(uuid) from public, anon, authenticated;

create or replace function public.activity_set_ok(p_submission uuid, p_ok boolean)
returns void language plpgsql security definer set search_path = ''
as $$
declare v_s public.submissions := public.activity_target(p_submission);
begin
  insert into public.activity_reviews (submission_id, ok, updated_by, updated_at)
  values (v_s.id, coalesce(p_ok, false), auth.uid(), now())
  on conflict (submission_id) do update set ok = excluded.ok, updated_by = excluded.updated_by, updated_at = excluded.updated_at;
end $$;

-- Quick comment; the student gets it as a notification.
create or replace function public.activity_comment(p_submission uuid, p_comment text)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  v_s public.submissions := public.activity_target(p_submission);
  v_c text := btrim(coalesce(p_comment, ''));
begin
  if char_length(v_c) not between 1 and 500 then raise exception 'AWJ_INVALID_COMMENT'; end if;
  insert into public.activity_reviews (submission_id, comment, updated_by, updated_at)
  values (v_s.id, v_c, auth.uid(), now())
  on conflict (submission_id) do update set comment = excluded.comment, updated_by = excluded.updated_by, updated_at = excluded.updated_at;
  insert into public.notifications (recipient_id, kind, assignment_id, body, created_by)
  values (v_s.owner_student, 'activity_comment', v_s.assignment_id, v_c, auth.uid());
end $$;

revoke all on function public.save_activity(uuid, uuid, text, text, timestamptz), public.activity_board(uuid),
  public.activity_set_ok(uuid, boolean), public.activity_comment(uuid, text) from public, anon;
grant execute on function public.save_activity(uuid, uuid, text, text, timestamptz), public.activity_board(uuid),
  public.activity_set_ok(uuid, boolean), public.activity_comment(uuid, text) to authenticated;

-- ---------------------------------------------------------------- QR: kind/description + note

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
  if v_a.id is null or v_a.status <> 'published' then raise exception 'AWJ_QR_NOT_FOUND'; end if;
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
    'task_id', v_task, 'blocked', v_blocked,
    'latest_version', v_latest.version,
    'tasks', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', t.id, 'letter', t.letter, 'title', t.title,
        'files', (select count(*) from public.submission_files f where f.submission_id = v_latest.id and f.task_id = t.id)
      ) order by t.letter)
      from public.tasks t where t.assignment_id = v_a.id
    ), '[]'::jsonb)
  );
end $$;

drop function public.submit_by_qr(text, uuid, jsonb);

-- p_note: optional short comment from the student (≤ 500).
-- p_files: [{ "path": "<uid>/<assignment>/<file>", "sha256": "…" }] (fresh uploads, 1–10).
create or replace function public.submit_by_qr(p_token text, p_task uuid, p_files jsonb, p_note text default null)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_info   jsonb := public.qr_open(p_token);
  v_a      uuid := (v_info ->> 'assignment_id')::uuid;
  v_mode   text := v_info ->> 'mode';
  v_letter text;
  v_name   text;
  v_stamp  text;
  v_latest public.submissions;
  v_group  uuid;
  v_files  jsonb := '[]'::jsonb;
  v_f      jsonb;
  v_ext    text;
  v_i      integer := 0;
  v_n      integer;
  v_r      jsonb;
  v_note   text := nullif(btrim(coalesce(p_note, '')), '');
begin
  if char_length(coalesce(v_note, '')) > 500 then raise exception 'AWJ_INVALID_NOTE'; end if;
  if v_info ->> 'blocked' = 'no_group' then raise exception 'AWJ_NO_GROUP'; end if;
  if v_info ->> 'blocked' = 'deadline' then raise exception 'AWJ_DEADLINE_PASSED'; end if;
  if v_info ->> 'task_id' is not null and p_task is distinct from (v_info ->> 'task_id')::uuid then
    raise exception 'AWJ_INVALID_TASK';
  end if;
  select t.letter into v_letter from public.tasks t where t.id = p_task and t.assignment_id = v_a;
  if v_letter is null then raise exception 'AWJ_INVALID_TASK'; end if;
  if jsonb_typeof(p_files) is distinct from 'array' then raise exception 'AWJ_NO_FILES'; end if;
  v_n := jsonb_array_length(p_files);
  if v_n = 0 then raise exception 'AWJ_NO_FILES'; end if;
  if v_n > 10 then raise exception 'AWJ_TOO_MANY_FILES'; end if;

  -- automatic name: student + task + Amman time
  select full_name into v_name from public.profiles where id = auth.uid();
  v_stamp := to_char(now() at time zone 'Asia/Amman', 'YYYY-MM-DD HH24.MI');
  for v_f in select value from jsonb_array_elements(p_files) loop
    v_i := v_i + 1;
    v_ext := lower(substring(coalesce(v_f ->> 'path', '') from '\.([A-Za-z0-9]{1,5})$'));
    v_files := v_files || jsonb_build_object(
      'task_id', p_task, 'path', v_f ->> 'path', 'sha256', v_f ->> 'sha256',
      'file_name', left(v_name, 80) || case when v_info ->> 'kind' = 'activity' then ' - ' || left(v_info ->> 'title', 60) else ' - Task ' || v_letter end || ' - ' || v_stamp
                   || case when v_n > 1 then ' (' || v_i || ')' else '' end
                   || coalesce('.' || v_ext, ''));
  end loop;

  -- the other tasks keep the files of the previous version (and the answers stay)
  if v_mode = 'group' then
    select m.group_id into v_group from public.class_members m join public.assignments a on a.class_id = m.class_id
     where a.id = v_a and m.student_id = auth.uid();
  end if;
  select s.* into v_latest from public.submissions s
   where s.assignment_id = v_a and s.is_latest
     and ((v_mode = 'individual' and s.owner_student = auth.uid()) or (v_group is not null and s.owner_group = v_group));
  if v_latest.id is not null then
    select v_files || coalesce(jsonb_agg(jsonb_build_object('task_id', f.task_id, 'path', f.path, 'sha256', f.sha256,
                                                            'file_name', f.file_name) order by f.position), '[]'::jsonb)
      into v_files
    from public.submission_files f where f.submission_id = v_latest.id and f.task_id <> p_task;
  end if;
  if jsonb_array_length(v_files) > 30 then raise exception 'AWJ_TOO_MANY_FILES'; end if;

  v_r := public.submit_assignment(v_a, v_files,
           coalesce((select jsonb_agg(jsonb_build_object('question_id', x ->> 'question_id', 'answer', x ->> 'answer'))
                     from jsonb_array_elements(v_latest.answers) x), '[]'::jsonb));
  update public.submissions set source = 'qr', note = v_note where id = (v_r ->> 'id')::uuid;
  return v_r || jsonb_build_object('task_letter', v_letter, 'carried', jsonb_array_length(v_files) - v_n);
end $$;

revoke all on function public.qr_open(text), public.submit_by_qr(text, uuid, jsonb, text) from public, anon;
grant execute on function public.qr_open(text), public.submit_by_qr(text, uuid, jsonb, text) to authenticated;

-- ---------------------------------------------------------------- reading: note + review, activities out of the recent list

create or replace function public.assignment_submissions(p_assignment uuid)
returns jsonb language sql stable security definer set search_path = ''
as $$
  select coalesce(jsonb_agg(x order by x ->> 'submitted_at' desc), '[]'::jsonb) from (
    select jsonb_build_object(
      'id', s.id, 'version', s.version, 'is_latest', s.is_latest, 'is_late', s.is_late,
      'submitted_at', s.submitted_at, 'submitted_by', s.submitted_by,
      'submitter_name', p.full_name, 'owner_student', s.owner_student, 'owner_group', s.owner_group,
      'answers', s.answers, 'source', s.source, 'note', s.note,
      'review', (select jsonb_build_object('ok', r.ok, 'comment', r.comment, 'updated_at', r.updated_at)
                 from public.activity_reviews r where r.submission_id = s.id),
      'files', coalesce((
        select jsonb_agg(jsonb_build_object('id', f.id, 'task_id', f.task_id, 'path', f.path, 'file_name', f.file_name,
                                            'mime', f.mime, 'kind', f.kind, 'size_bytes', f.size_bytes, 'sha256', f.sha256)
                         order by f.position)
        from public.submission_files f where f.submission_id = s.id), '[]'::jsonb)
    ) as x
    from public.submissions s
    join public.profiles p on p.id = s.submitted_by
    where s.assignment_id = p_assignment and public.can_see_submission(s.id)
  ) t
$$;
revoke all on function public.assignment_submissions(uuid) from public, anon;
grant execute on function public.assignment_submissions(uuid) to authenticated;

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
      where a.class_id = p_class and a.kind = 'official'
      order by s.submitted_at desc
      limit least(greatest(coalesce(p_limit, 10), 1), 50)
    ) t
  ), '[]'::jsonb)
$$;
revoke all on function public.recent_for(uuid, integer) from public, anon, authenticated;


-- ---------------------------------------------------------------- radar: official only + activities line

create or replace function public.radar_for(p_class uuid)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare v jsonb;
begin
  with cur as (
    select a.* from public.assignments a
    where a.class_id = p_class and a.status = 'published' and a.kind = 'official'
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
        'waiting_grade', r.waiting_grade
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
    -- class activities: only "سلّم X من Y", never colours
    'activities', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', a.id, 'title', a.title, 'due_at', a.due_at,
        'today', (a.due_at at time zone 'Asia/Amman')::date = (now() at time zone 'Asia/Amman')::date,
        'total', (select count(*) from members),
        'submitted', (select count(distinct s.owner_student) from public.submissions s
                       join members m on m.student_id = s.owner_student where s.assignment_id = a.id)
      ) order by a.due_at)
      from public.assignments a
      where a.class_id = p_class and a.kind = 'activity' and a.status = 'published'
        and (a.due_at > now() or (a.due_at at time zone 'Asia/Amman')::date = (now() at time zone 'Asia/Amman')::date)
    ), '[]'::jsonb)
  ) into v;
  return v;
end $$;
revoke all on function public.radar_for(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------- demo: activity seed

create or replace function public.reset_demo()
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_now     timestamptz := now();
  v_files   integer;
  v_url     text;
  v_key     text;
  v_bucket  text;
  v_paths   text[];
  v_i       integer;
  v_act     uuid := gen_random_uuid();
  v_act_t   uuid;
  v_sub     uuid;
  v_r       jsonb;
  v_class   uuid;
  v_teacher uuid;
  v_a1      uuid;
  v_st      uuid[];
  v_yazan   uuid;
  v_full    constant jsonb := '{"A.P1":["met"],"A.M1":["met"],"A.D1":["met"],"B.P2":["met"],"B.M2":["met"],"B.D2":["met"]}';
  v_pm      constant jsonb := '{"A.P1":["met"],"A.M1":["met"],"B.P2":["met"],"B.M2":["met"]}';
  v_p       constant jsonb := '{"A.P1":["met"],"B.P2":["met"]}';
begin
  -- 1. files uploaded by demo accounts during the day: deleted through the Storage API (pg_net),
  --    so the files really go. The service key is read from Vault HERE ONLY.
  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'awj_supabase_url';
  select decrypted_secret into v_key from vault.decrypted_secrets where name = 'awj_service_role_key';
  if v_url is null or v_key is null then
    raise notice 'AWJ: demo storage cleanup skipped (Vault secrets missing)';
    v_files := -1;
  else
    v_files := 0;
    for v_bucket, v_paths in
      select o.bucket_id, array_agg(o.name order by o.name)
      from storage.objects o
      where (o.bucket_id = 'submission-files'
             and (storage.foldername(o.name))[1] in (select d.user_id::text from public.demo_accounts d))
         or (o.bucket_id = 'assignment-files'
             and (storage.foldername(o.name))[1] in (select d.user_id::text from public.demo_accounts d where d.role = 'teacher'))
      group by o.bucket_id
    loop
      v_i := 1;
      while v_i <= cardinality(v_paths) loop
        perform net.http_delete(
          url := rtrim(v_url, '/') || '/storage/v1/object/' || v_bucket,
          body := jsonb_build_object('prefixes', to_jsonb(v_paths[v_i : v_i + 499])),
          headers := jsonb_build_object('Authorization', 'Bearer ' || v_key, 'apikey', v_key, 'Content-Type', 'application/json'),
          timeout_milliseconds := 30000
        );
        v_i := v_i + 500;
      end loop;
      v_files := v_files + cardinality(v_paths);
    end loop;
  end if;
  v_key := null;

  -- 2. milestone-12 rebuild (deletes only is_demo schools; aborts if real schools change)
  v_r := public.reset_demo_base();
  v_class := (v_r ->> 'class_id')::uuid;
  select user_id into v_teacher from public.demo_accounts where role = 'teacher';
  select array_agg(user_id order by idx) into v_st from public.demo_accounts where role = 'student';
  v_yazan := v_st[1];
  select id into v_a1 from public.assignments where class_id = v_class and submission_mode = 'individual';

  -- 3. comment bank of أ. رنا (defaults + her own, with usage counts)
  insert into public.comment_bank (teacher_id, text, uses, created_at)
  select v_teacher, t, u, v_now - interval '10 days' - make_interval(mins => o::integer)
  from unnest(array[
    'ناقصك التبرير', 'اربط جوابك بالمعيار', 'أضف أمثلة من مشروعك', 'وضّح خطواتك بالترتيب',
    'استخدم مصطلحات الوحدة', 'قارن بين خيارين على الأقل', 'اذكر مصادر معلوماتك', 'عمل ممتاز، استمر',
    'القائمة تحتاج تكلفة لكل طبق', 'صورة الطبق غير واضحة، صوّرها بإضاءة أفضل'
  ], array[5, 4, 3, 1, 1, 2, 0, 4, 3, 1]) with ordinality x(t, u, o)
  on conflict (teacher_id, text) do update set uses = excluded.uses;

  -- 4. assignment 1: 6 graded (D, D, M, M, P, P) + 2 "needs revision" (يزن: U, idx 12: P)
  perform public.demo_grade((select id from public.submissions where assignment_id = v_a1 and owner_student = v_st[4] and is_latest),
    v_teacher, v_full, array['عمل ممتاز، استمر'],
    'عمل ممتاز. أحسنت في A.P1، وصفت أساليب خدمة الطعام بوضوح. أحسنت في A.M1، شرحت كيف يناسب كل أسلوب نوعاً من الزبائن بأمثلة. أحسنت في A.D1، قيّمت أسلوبين للخدمة بعمق ووصلت لحكم مقنع. أحسنت في B.P2 وB.M2، قائمتك مسعّرة بدقة وتراعي الاحتياجات الغذائية. أحسنت في B.D2، برّرت اختياراتك من حيث التكلفة والقيمة الغذائية. عمل ممتاز، استمر.',
    v_now - interval '9 hours');
  perform public.demo_grade((select id from public.submissions where assignment_id = v_a1 and owner_student = v_st[11] and is_latest),
    v_teacher, v_full, '{}',
    'أحسنت في A.P1، وصفت أساليب الخدمة بوضوح. أحسنت في A.M1، شرحت ملاءمة كل أسلوب للزبائن. أحسنت في A.D1، تقييمك متوازن ومدعوم بأمثلة. أحسنت في B.P2 وB.M2 وB.D2، قائمة متكاملة ومبرّرة.',
    v_now - interval '8 hours');
  perform public.demo_grade((select id from public.submissions where assignment_id = v_a1 and owner_student = v_st[5] and is_latest),
    v_teacher, v_pm, array['قارن بين خيارين على الأقل'],
    'أحسنت في A.P1، وصفت أساليب الخدمة بوضوح. أحسنت في A.M1، شرحت كيف تناسب الأساليب أنواع الزبائن. أحسنت في B.P2 وB.M2، قائمتك مسعّرة وتراعي الاحتياجات الغذائية. لتحقيق A.D1 قيّم ملاءمة أسلوبين للخدمة لمنشأة تختارها، واذكر نقاط القوة والضعف لكل منهما ثم احكم. لتحقيق B.D2 برّر اختيارات قائمتك من حيث التكلفة والقيمة الغذائية وجاذبيتها للزبائن. قارن بين خيارين على الأقل.',
    v_now - interval '7 hours');
  perform public.demo_grade((select id from public.submissions where assignment_id = v_a1 and owner_student = v_st[8] and is_latest),
    v_teacher, v_pm, array['ناقصك التبرير'],
    'أحسنت في A.P1 وA.M1، وصفت أساليب الخدمة وشرحت ملاءمتها للزبائن. أحسنت في B.P2 وB.M2، القائمة واضحة ومسعّرة. لتحقيق B.D2 برّر لماذا اخترت هذه الأطباق مقارنة ببدائل أخرى. لتحقيق A.D1 قيّم أسلوبين للخدمة واختر الأنسب مع السبب. ناقصك التبرير.',
    v_now - interval '6 hours');
  perform public.demo_grade((select id from public.submissions where assignment_id = v_a1 and owner_student = v_st[9] and is_latest),
    v_teacher, v_p, array['أضف أمثلة من مشروعك'],
    'أحسنت في A.P1، وصفت أساليب الخدمة الأساسية. أحسنت في B.P2، القائمة مسعّرة لثلاثة أطباق. لتحقيق A.M1 اشرح كيف يناسب كل أسلوب خدمة نوعاً من الزبائن. لتحقيق B.M2 اشرح كيف تلبي قائمتك الاحتياجات الغذائية وتوقعات الضيوف. أضف أمثلة من مشروعك.',
    v_now - interval '5 hours');
  perform public.demo_grade((select id from public.submissions where assignment_id = v_a1 and owner_student = v_st[10] and is_latest),
    v_teacher, v_p, '{}',
    'أحسنت في A.P1 وB.P2، وصفت أساليب الخدمة وقدّمت قائمة مسعّرة. لتحقيق A.M1 اشرح العلاقة بين أسلوب الخدمة ونوع الزبون. لتحقيق B.M2 اشرح كيف تراعي قائمتك الحميات المختلفة.',
    v_now - interval '4 hours');
  perform public.demo_grade((select id from public.submissions where assignment_id = v_a1 and owner_student = v_st[12] and is_latest),
    v_teacher, '{"A.P1":["met"],"A.M1":["met"],"B.P2":["met"],"B.M2":["partial","ذكرت النباتيين فقط"]}'::jsonb, array['اربط جوابك بالمعيار'],
    'أحسنت في A.P1 وA.M1، وصفت أساليب الخدمة وشرحت ملاءمتها. أحسنت في B.P2، القائمة مسعّرة. في B.M2 شرحت جزءاً من المطلوب لكن ينقصك: ذكرت النباتيين فقط، اشرح أيضاً كيف تراعي الحساسية الغذائية وتوقعات الضيوف. اربط جوابك بالمعيار.',
    v_now - interval '3 hours');
  perform public.demo_grade((select id from public.submissions where assignment_id = v_a1 and owner_student = v_yazan and is_latest),
    v_teacher,
    '{"A.P1":["met"],"A.M1":["partial","ذكرت أنواع الزبائن لكن لم تربطها بأسلوب الخدمة"],"A.D1":["not_met"],"B.P2":["not_met","لم ترفع القائمة المسعّرة"],"B.M2":["not_met"],"B.D2":["not_met"]}'::jsonb,
    array['اربط جوابك بالمعيار', 'القائمة تحتاج تكلفة لكل طبق'],
    'أحسنت في A.P1، وصفت أساليب خدمة الطعام بوضوح. في A.M1 شرحت جزءاً من المطلوب لكن ينقصك: ذكرت أنواع الزبائن لكن لم تربطها بأسلوب الخدمة، اشرح لماذا يناسب كل أسلوب نوعاً منهم. B.P2 لم يتحقق بعد: لم ترفع القائمة المسعّرة، ارفع قائمة من ثلاثة أطباق مع تكلفة كل طبق. لتحقيق B.M2 اشرح كيف تلبي قائمتك الاحتياجات الغذائية وتوقعات الضيوف. لتحقيق A.D1 قيّم ملاءمة أسلوبين للخدمة لمنشأة تختارها. لتحقيق B.D2 برّر اختياراتك من حيث التكلفة والقيمة الغذائية. اربط جوابك بالمعيار. القائمة تحتاج تكلفة لكل طبق.',
    v_now - interval '90 minutes');

  -- everyone but يزن has already read the feedback notification
  update public.notifications set read_at = created_at + interval '30 minutes'
   where kind = 'feedback' and assignment_id = v_a1 and recipient_id <> v_yazan;

  -- 5. scan & submit: stable QR tokens (printed codes keep working after the daily reset)
  --    + the newest image submission shown as coming from the workshop (📱)
  update public.assignments set qr_token = case submission_mode when 'individual' then 'demo-food' else 'demo-event' end
   where class_id = v_class;
  update public.tasks t set qr_token = a.qr_token || '-' || lower(t.letter)
    from public.assignments a where a.id = t.assignment_id and a.class_id = v_class;
  update public.submissions set source = 'qr'
   where id = (select s.id from public.submissions s join public.assignments a on a.id = s.assignment_id
                where a.class_id = v_class and s.is_latest
                  and exists (select 1 from public.submission_files f where f.submission_id = s.id and f.kind = 'image')
                order by s.submitted_at desc limit 1);

  -- 6. class activity "تحضير طبق اليوم": ends today 23:59 Amman, 10 photos (not يزن, so judges can
  --    submit live as يزن), fixed QR demo-today, a few "تمام" and one comment
  insert into public.assignments (id, class_id, created_by, title, description, due_at, status, published_at,
                                  submission_mode, allow_late, kind, qr_token, created_at)
  values (v_act, v_class, v_teacher, 'تحضير طبق اليوم', 'صوّر طبقك بعد التقديم من زاوية واضحة وبإضاءة جيدة.',
          ((v_now at time zone 'Asia/Amman')::date + time '23:59') at time zone 'Asia/Amman',
          'published', v_now - interval '2 hours', 'individual', false, 'activity', 'demo-today', v_now - interval '2 hours');
  insert into public.tasks (assignment_id, letter, qr_token) values (v_act, 'A', 'demo-today-a') returning id into v_act_t;
  for v_i in 2..11 loop
    v_sub := public.demo_add_submission(v_act, v_st[v_i], null, v_st[v_i], 1, true, false,
               v_now - make_interval(mins => (12 - v_i) * 6 + 4), '[]'::jsonb,
               jsonb_build_array(jsonb_build_object('task', v_act_t, 'key', 'b-' || lpad(v_i::text, 2, '0'))));
    update public.submissions
       set source = 'qr',
           note = case v_i when 3 then 'استخدمت صلصة الطماطم بدل الكريمة' when 7 then 'زيّنت الطبق بالبقدونس' end
     where id = v_sub;
    if v_i in (4, 5, 8, 10) then
      insert into public.activity_reviews (submission_id, ok, updated_by, updated_at)
      values (v_sub, true, v_teacher, v_now - interval '20 minutes');
    end if;
    if v_i = 6 then
      insert into public.activity_reviews (submission_id, comment, updated_by, updated_at)
      values (v_sub, 'الصورة مظلمة، صوّر الطبق قرب الشباك', v_teacher, v_now - interval '15 minutes');
      insert into public.notifications (recipient_id, kind, assignment_id, body, created_by, created_at)
      values (v_st[v_i], 'activity_comment', v_act, 'الصورة مظلمة، صوّر الطبق قرب الشباك', v_teacher, v_now - interval '15 minutes');
    end if;
  end loop;

  -- 7. landing snapshot again (now with "waiting for grading" counts)
  update public.demo_snapshot
     set data = jsonb_build_object('class_name', 'الحادي عشر — ضيافة', 'radar', public.radar_for(v_class), 'recent', public.recent_for(v_class, 6)),
         created_at = v_now
   where id = 1;

  return v_r || jsonb_build_object('feedback', (select count(*) from public.feedback f where f.assignment_id = v_a1),
                                   'storage_files_deleted', v_files);
end $$;
revoke all on function public.reset_demo() from public, anon, authenticated;
