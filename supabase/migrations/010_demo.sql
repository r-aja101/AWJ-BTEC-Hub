-- 010: demo school (milestone 12).
--
-- * demo_accounts: the fixed auth users of the demo school (teacher "أ. رنا", student "يزن",
--   23 more students). Created by `pnpm --filter @workspace/scripts run reset-demo`.
-- * demo_files: generated images / PDFs uploaded once to submission-files/demo/... .
-- * reset_demo(): deletes ONLY schools with is_demo = true and rebuilds the demo school
--   completely (class, 6 groups, 2 assignments, varied submissions, notifications, an
--   extension, a teacher question). Real schools are never touched (checked inside).
--   Runs daily via pg_cron (00:00 UTC = 03:00 Amman) and from the script.
-- * Demo accounts can't change password / email (auth.users trigger) or their name, and
--   nobody else can join the demo school.
-- * demo_showcase(): public snapshot of the demo radar taken right after each reset (for the
--   landing page; immune to whatever visitors do in the demo during the day).
-- * class_radar / class_recent_submissions now wrap internal radar_for / recent_for.

-- ---------------------------------------------------------------- tables

create table public.demo_accounts (
  user_id   uuid primary key references auth.users (id) on delete cascade,
  slot      text not null unique check (slot ~ '^[a-z0-9]{2,20}$'),
  role      public.user_role not null check (role in ('teacher', 'student')),
  full_name text not null check (char_length(btrim(full_name)) between 2 and 80),
  username  text not null unique check (username ~ '^[a-z0-9._]{3,30}$'),
  idx       integer not null default 0
);

create table public.demo_files (
  key            text primary key,
  path           text not null unique check (path ~ '^demo/[a-z0-9.\-]+$'),
  file_name      text not null,
  mime           text not null,
  kind           text not null check (kind in ('image', 'pdf')),
  size_bytes     bigint not null,
  sha256         text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  extracted_text text
);

create table public.demo_snapshot (
  id         integer primary key default 1 check (id = 1),
  data       jsonb not null,
  created_at timestamptz not null default now()
);

alter table public.demo_accounts enable row level security;
alter table public.demo_files enable row level security;
alter table public.demo_snapshot enable row level security;
revoke all on public.demo_accounts, public.demo_files, public.demo_snapshot from anon, authenticated;

-- ---------------------------------------------------------------- demo guards

create or replace function public.is_demo_user(p_user uuid default auth.uid())
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.demo_accounts where user_id = p_user)
$$;
revoke all on function public.is_demo_user(uuid) from public, anon, authenticated;

-- Demo accounts keep their password / email (everyone uses them).
create or replace function public.protect_demo_auth()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if exists (select 1 from public.demo_accounts where user_id = old.id)
     and (new.encrypted_password is distinct from old.encrypted_password
          or new.email is distinct from old.email
          or new.phone is distinct from old.phone
          or coalesce(new.email_change, '') is distinct from coalesce(old.email_change, '')) then
    raise exception 'AWJ_DEMO_READONLY';
  end if;
  return new;
end $$;
revoke all on function public.protect_demo_auth() from public, anon, authenticated;
create trigger awj_protect_demo_auth before update on auth.users
  for each row execute function public.protect_demo_auth();

-- Only demo accounts may have a profile in a demo school (no signing up with its code).
create or replace function public.protect_demo_school()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if exists (select 1 from public.schools where id = new.school_id and is_demo)
     and not exists (select 1 from public.demo_accounts where user_id = new.id) then
    raise exception 'AWJ_SCHOOL_NOT_FOUND';
  end if;
  return new;
end $$;
revoke all on function public.protect_demo_school() from public, anon, authenticated;
create trigger awj_protect_demo_school before insert or update of school_id on public.profiles
  for each row execute function public.protect_demo_school();

create or replace function public.update_my_name(p_name text)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if public.is_demo_user() then raise exception 'AWJ_DEMO_READONLY'; end if;
  if char_length(btrim(coalesce(p_name, ''))) not between 2 and 80 then
    raise exception 'AWJ_INVALID_NAME';
  end if;
  update public.profiles set full_name = btrim(p_name) where id = auth.uid();
  if not found then raise exception 'AWJ_NOT_FOUND'; end if;
end $$;

create or replace function public.update_school_name(p_name text)
returns void language plpgsql security definer set search_path = ''
as $$
declare v_school uuid := public.coordinator_school();
begin
  if public.is_demo_user() or exists (select 1 from public.schools where id = v_school and is_demo) then
    raise exception 'AWJ_DEMO_READONLY';
  end if;
  if char_length(btrim(coalesce(p_name, ''))) not between 2 and 120 then
    raise exception 'AWJ_INVALID_SCHOOL_NAME';
  end if;
  update public.schools set name = btrim(p_name) where id = v_school;
end $$;

revoke all on function public.update_my_name(text), public.update_school_name(text) from public, anon;
grant execute on function public.update_my_name(text), public.update_school_name(text) to authenticated;

-- ---------------------------------------------------------------- radar internals

-- Internal (no access check): used by class_radar and the demo snapshot.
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
create or replace function public.radar_for(p_class uuid)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare v jsonb;
begin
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
revoke all on function public.radar_for(uuid) from public, anon, authenticated;

create or replace function public.class_radar(p_class uuid)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
begin
  if not public.teaches_class(p_class) then raise exception 'AWJ_FORBIDDEN'; end if;
  return public.radar_for(p_class);
end $$;

create or replace function public.recent_for(p_class uuid, p_limit integer)
returns jsonb language sql stable security definer set search_path = ''
as $$
  select coalesce((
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
  ), '[]'::jsonb)
$$;
revoke all on function public.recent_for(uuid, integer) from public, anon, authenticated;

create or replace function public.class_recent_submissions(p_class uuid, p_limit integer default 10)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
begin
  if not public.teaches_class(p_class) then raise exception 'AWJ_FORBIDDEN'; end if;
  return public.recent_for(p_class, p_limit);
end $$;

revoke all on function public.class_radar(uuid), public.class_recent_submissions(uuid, integer) from public, anon;
grant execute on function public.class_radar(uuid), public.class_recent_submissions(uuid, integer) to authenticated;

-- ---------------------------------------------------------------- reset_demo

-- Fingerprint of everything outside demo schools; reset_demo aborts if it changes.
create or replace function public.real_schools_fingerprint()
returns text language sql stable security definer set search_path = ''
as $$
  select md5(coalesce(string_agg(x, '|' order by x), '')) from (
    select s.id::text || ':' || s.code || ':' || s.name || ':'
           || (select count(*) from public.profiles p where p.school_id = s.id) || ':'
           || (select count(*) from public.classes c where c.school_id = s.id) as x
    from public.schools s where not s.is_demo
  ) t
$$;
revoke all on function public.real_schools_fingerprint() from public, anon, authenticated;

-- One seeded submission; p_files = [{ task, key }] with keys from demo_files.
create or replace function public.demo_add_submission(
  p_assignment uuid, p_student uuid, p_group uuid, p_by uuid, p_version integer, p_latest boolean,
  p_late boolean, p_at timestamptz, p_answers jsonb, p_files jsonb)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare
  v_sub uuid;
  v_f   jsonb;
  v_d   public.demo_files;
  v_pos integer := 0;
begin
  insert into public.submissions (assignment_id, submitted_by, owner_student, owner_group, version, is_latest, is_late, answers, submitted_at)
  values (p_assignment, p_by, p_student, p_group, p_version, p_latest, p_late, p_answers, p_at)
  returning id into v_sub;
  for v_f in select value from jsonb_array_elements(p_files) loop
    v_pos := v_pos + 1;
    select * into v_d from public.demo_files where key = v_f ->> 'key';
    if v_d.key is null then raise exception 'AWJ_DEMO_FILE_MISSING:%', v_f ->> 'key'; end if;
    insert into public.submission_files (submission_id, task_id, position, path, file_name, mime, kind, size_bytes, sha256, extracted_text)
    values (v_sub, (v_f ->> 'task')::uuid, v_pos, v_d.path, v_d.file_name, v_d.mime, v_d.kind, v_d.size_bytes, v_d.sha256, v_d.extracted_text);
  end loop;
  return v_sub;
end $$;
revoke all on function public.demo_add_submission(uuid, uuid, uuid, uuid, integer, boolean, boolean, timestamptz, jsonb, jsonb) from public, anon, authenticated;

create or replace function public.reset_demo()
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_now      timestamptz := now();
  v_real     text;
  v_school   uuid;
  v_code     text;
  v_teacher  uuid;
  v_class    uuid;
  v_students uuid[];
  v_groups   uuid[];
  v_a1       uuid := gen_random_uuid();
  v_a2       uuid := gen_random_uuid();
  v_t1a uuid; v_t1b uuid; v_t2a uuid; v_t2b uuid;
  v_q1       uuid;
  v_qtext    constant text := 'لماذا اخترت هذا الطبق الرئيسي لقائمتك؟';
  v_pool     constant text[] := array[
    'اخترت الدجاج المشوي لأنه يناسب معظم الضيوف وتكلفته معقولة.',
    'اخترت المقلوبة لأنها طبق محلي ويمكن تحضيرها بكميات كبيرة.',
    'اخترت السمك لأنه صحي ويناسب من لا يأكل اللحوم الحمراء.',
    'اخترت الباستا بالخضار لتناسب النباتيين وتكلفتها قليلة.',
    'اخترت الكبسة لأنها مشبعة ومحبوبة في المناسبات.',
    'اخترت الفريكة بالدجاج لأنها طبق تراثي وقيمتها الغذائية عالية.'
  ];
  v_i        integer;
  v_st       uuid;
  v_at       timestamptz;
  v_akey     text;
  v_bkey     text;
  v_ans      jsonb;
  v_subs     integer;
begin
  -- 1. preconditions
  if (select count(*) from public.demo_accounts where role = 'teacher') <> 1
     or (select count(*) from public.demo_accounts where role = 'student') <> 24 then
    raise exception 'AWJ_DEMO_ACCOUNTS_MISSING';
  end if;
  if exists (select 1 from public.demo_accounts d join public.profiles p on p.id = d.user_id
             join public.schools s on s.id = p.school_id where not s.is_demo) then
    raise exception 'AWJ_DEMO_ACCOUNT_IN_REAL_SCHOOL';
  end if;
  v_real := public.real_schools_fingerprint();

  -- 2. delete ONLY demo schools (cascades to their profiles, classes, assignments, submissions...)
  delete from public.schools where is_demo;

  -- 3. school + accounts
  loop
    v_code := public.generate_code();
    exit when not exists (select 1 from public.schools where code = v_code);
  end loop;
  insert into public.schools (name, code, is_demo) values ('مدرسة أوج التجريبية', v_code, true) returning id into v_school;

  insert into public.profiles (id, school_id, role, full_name, username, email, approval, decided_at, created_at)
  select d.user_id, v_school, d.role, d.full_name, d.username, u.email, 'approved', v_now - interval '20 days', v_now - interval '20 days'
  from public.demo_accounts d join auth.users u on u.id = d.user_id;

  select user_id into v_teacher from public.demo_accounts where role = 'teacher';
  select array_agg(user_id order by idx) into v_students from public.demo_accounts where role = 'student';

  -- 4. class + 6 groups (student idx i is in group ((i-1) % 6) + 1; يزن is idx 1 → group 1)
  loop
    v_code := public.generate_code();
    exit when not exists (select 1 from public.classes where code = v_code);
  end loop;
  insert into public.classes (school_id, teacher_id, name, unit_name, code, created_at)
  values (v_school, v_teacher, 'الحادي عشر — ضيافة', 'Unit 1: Food and Beverage Service', v_code, v_now - interval '15 days')
  returning id into v_class;
  insert into public.groups (class_id, position, name, created_at)
  select v_class, n, 'المجموعة ' || n, v_now - interval '14 days' from generate_series(1, 6) n;
  select array_agg(id order by position) into v_groups from public.groups where class_id = v_class;
  insert into public.class_members (class_id, student_id, group_id, joined_at)
  select v_class, v_students[i], v_groups[((i - 1) % 6) + 1], v_now - interval '14 days' + make_interval(mins => i)
  from generate_series(1, 24) i;

  -- 5. assignment 1: individual, due in 1 day
  insert into public.assignments (id, class_id, created_by, title, due_at, status, allow_late, submission_mode, published_at, created_at, updated_at)
  values (v_a1, v_class, v_teacher, 'خدمة الطعام وتخطيط القائمة', v_now + interval '1 day', 'published', false, 'individual',
          v_now - interval '4 days', v_now - interval '5 days', v_now - interval '4 days');
  insert into public.tasks (assignment_id, letter, title) values (v_a1, 'A', 'Food service styles') returning id into v_t1a;
  insert into public.tasks (assignment_id, letter, title) values (v_a1, 'B', 'Menu planning') returning id into v_t1b;
  insert into public.criteria (task_id, assignment_id, position, level, code, description, verb) values
    (v_t1a, v_a1, 1, 'P', 'A.P1', 'Describe the main food service styles used in different hospitality outlets.', 'describe'),
    (v_t1a, v_a1, 2, 'M', 'A.M1', 'Explain how different service styles meet the needs of different customer types.', 'explain'),
    (v_t1a, v_a1, 3, 'D', 'A.D1', 'Evaluate the suitability of two service styles for a selected hospitality outlet.', 'evaluate'),
    (v_t1b, v_a1, 1, 'P', 'B.P2', 'Produce a costed three-course menu for a given hospitality event.', null),
    (v_t1b, v_a1, 2, 'M', 'B.M2', 'Explain how the menu meets dietary requirements and customer expectations.', 'explain'),
    (v_t1b, v_a1, 3, 'D', 'B.D2', 'Justify the menu choices in terms of cost, nutrition and customer appeal.', 'justify');
  insert into public.understanding_questions (assignment_id, position, question) values (v_a1, 1, v_qtext) returning id into v_q1;
  insert into public.checklist_items (assignment_id, position, text) values
    (v_a1, 1, 'كتبت اسمي على كل ملف'),
    (v_a1, 2, 'أرفقت صورة الطبق أو القائمة في المهمة B');

  -- 6. assignment 2: group, deadline passed 2 days ago, late allowed
  insert into public.assignments (id, class_id, created_by, title, due_at, status, allow_late, submission_mode, published_at, created_at, updated_at)
  values (v_a2, v_class, v_teacher, 'تنظيم فعالية ضيافة مدرسية', v_now - interval '2 days', 'published', true, 'group',
          v_now - interval '12 days', v_now - interval '13 days', v_now - interval '12 days');
  insert into public.tasks (assignment_id, letter, title) values (v_a2, 'A', 'Event planning') returning id into v_t2a;
  insert into public.tasks (assignment_id, letter, title) values (v_a2, 'B', 'Event review') returning id into v_t2b;
  insert into public.criteria (task_id, assignment_id, position, level, code, description, verb) values
    (v_t2a, v_a2, 1, 'P', 'A.P1', 'Outline the stages involved in planning a hospitality event.', 'describe'),
    (v_t2a, v_a2, 2, 'M', 'A.M1', 'Explain how resources and staff are coordinated to deliver the event.', 'explain'),
    (v_t2a, v_a2, 3, 'D', 'A.D1', 'Analyse the risks of the event and how they can be reduced.', 'analyse'),
    (v_t2b, v_a2, 1, 'P', 'B.P2', 'Describe the customer feedback collected after the event.', 'describe'),
    (v_t2b, v_a2, 2, 'M', 'B.M2', 'Explain the strengths and weaknesses of the event using the feedback.', 'explain'),
    (v_t2b, v_a2, 3, 'D', 'B.D2', 'Evaluate the success of the event and recommend improvements.', 'evaluate');

  -- 7. assignment 1 submissions (idx → scenario)
  --    1 يزن: task A only (yellow) · 2-3: v1 missing B then v2 complete · 4-13: complete on time
  --    (6 and 7 hand in the SAME file for task A — for the similarity check later)
  --    14-15: task B missing (yellow) · 16-17: blank understanding answer (red) · 18-24: nothing (red)
  for v_i in 1..24 loop
    v_st := v_students[v_i];
    v_at := v_now - make_interval(hours => 60 - v_i * 2);
    v_akey := case when v_i in (6, 7) then 'a-copy' else 'a-' || lpad(v_i::text, 2, '0') end;
    v_bkey := 'b-' || lpad(v_i::text, 2, '0');
    v_ans := jsonb_build_array(jsonb_build_object('question_id', v_q1, 'position', 1, 'question', v_qtext,
      'answer', case when v_i = 1 then 'اخترت المنسف لأنه طبق أردني تقليدي يحبه الضيوف.'
                     when v_i in (16, 17) then ''
                     else v_pool[1 + v_i % array_length(v_pool, 1)] end));
    if v_i = 1 then
      perform public.demo_add_submission(v_a1, v_st, null, v_st, 1, true, false, v_now - interval '20 hours', v_ans,
        jsonb_build_array(jsonb_build_object('task', v_t1a, 'key', v_akey)));
    elsif v_i in (2, 3) then
      perform public.demo_add_submission(v_a1, v_st, null, v_st, 1, false, false, v_at - interval '20 hours', v_ans,
        jsonb_build_array(jsonb_build_object('task', v_t1a, 'key', v_akey)));
      perform public.demo_add_submission(v_a1, v_st, null, v_st, 2, true, false, v_at, v_ans,
        jsonb_build_array(jsonb_build_object('task', v_t1a, 'key', v_akey), jsonb_build_object('task', v_t1b, 'key', v_bkey)));
    elsif v_i between 4 and 13 or v_i in (16, 17) then
      perform public.demo_add_submission(v_a1, v_st, null, v_st, 1, true, false, v_at, v_ans,
        jsonb_build_array(jsonb_build_object('task', v_t1a, 'key', v_akey), jsonb_build_object('task', v_t1b, 'key', v_bkey)));
    elsif v_i in (14, 15) then
      perform public.demo_add_submission(v_a1, v_st, null, v_st, 1, true, false, v_at, v_ans,
        jsonb_build_array(jsonb_build_object('task', v_t1a, 'key', v_akey)));
    end if;
    -- opened: everyone except 22-24
    if v_i <= 21 then
      insert into public.assignment_opens (assignment_id, student_id, first_opened_at, last_opened_at)
      values (v_a1, v_st, v_now - interval '3 days 20 hours', v_now - make_interval(hours => 1 + v_i % 7));
    end if;
  end loop;

  -- 8. assignment 2 (group): G1 (يزن) nothing but an extension · G2 complete on time ·
  --    G3 complete but late · G4 task B missing · G5, G6 nothing (red)
  perform public.demo_add_submission(v_a2, null, v_groups[2], v_students[2], 1, true, false, v_now - interval '3 days', '[]'::jsonb,
    jsonb_build_array(jsonb_build_object('task', v_t2a, 'key', 'g-a-2'), jsonb_build_object('task', v_t2b, 'key', 'g-b-2')));
  perform public.demo_add_submission(v_a2, null, v_groups[3], v_students[9], 1, true, true, v_now - interval '20 hours', '[]'::jsonb,
    jsonb_build_array(jsonb_build_object('task', v_t2a, 'key', 'g-a-3'), jsonb_build_object('task', v_t2b, 'key', 'g-b-3')));
  perform public.demo_add_submission(v_a2, null, v_groups[4], v_students[4], 1, true, false, v_now - interval '4 days', '[]'::jsonb,
    jsonb_build_array(jsonb_build_object('task', v_t2a, 'key', 'g-a-4')));
  insert into public.assignment_opens (assignment_id, student_id, first_opened_at, last_opened_at)
  select v_a2, v_students[i], v_now - interval '10 days', v_now - make_interval(days => 1 + i % 3)
  from generate_series(1, 24) i where ((i - 1) % 6) + 1 <= 4;

  insert into public.deadline_extensions (assignment_id, owner_group, due_at, created_by, created_at)
  values (v_a2, v_groups[1], v_now + interval '2 days', v_teacher, v_now - interval '5 hours');

  -- 9. notifications (يزن gets an extension, a reminder and a question — all unread)
  insert into public.notifications (recipient_id, kind, assignment_id, body, due_at, created_by, created_at)
  select m.student_id, 'extension', v_a2, null, v_now + interval '2 days', v_teacher, v_now - interval '5 hours'
  from public.class_members m where m.class_id = v_class and m.group_id = v_groups[1];
  insert into public.notifications (recipient_id, kind, assignment_id, body, created_by, created_at) values
    (v_students[1], 'reminder', v_a1, 'ناقصك ملف المهمة B، ارفعه قبل الموعد.', v_teacher, v_now - interval '3 hours'),
    (v_students[1], 'question', v_a1, 'لماذا اخترت المنسف طبقاً رئيسياً لفعالية صيفية؟', v_teacher, v_now - interval '2 hours'),
    (v_students[16], 'question', v_a1, 'لم تُجب عن سؤال الفهم، لماذا اخترت هذا الطبق؟', v_teacher, v_now - interval '4 hours'),
    (v_students[18], 'reminder', v_a1, null, v_teacher, v_now - interval '6 hours'),
    (v_students[19], 'reminder', v_a1, null, v_teacher, v_now - interval '6 hours');
  insert into public.notifications (recipient_id, kind, assignment_id, body, created_by, created_at, read_at)
  select m.student_id, 'reminder', v_a2, 'انتهى الموعد، سلّموا اليوم.', v_teacher, v_now - interval '1 day', v_now - interval '20 hours'
  from public.class_members m where m.class_id = v_class and m.group_id in (v_groups[5], v_groups[6]);

  -- (milestone 6+: seed grades / feedback here; milestone 10: similarity uses demo files 'a-copy')

  -- 10. public snapshot for the landing page
  insert into public.demo_snapshot (id, data, created_at)
  values (1, jsonb_build_object('class_name', 'الحادي عشر — ضيافة', 'radar', public.radar_for(v_class), 'recent', public.recent_for(v_class, 6)), v_now)
  on conflict (id) do update set data = excluded.data, created_at = excluded.created_at;

  -- 11. real schools must be exactly as before
  if public.real_schools_fingerprint() is distinct from v_real then
    raise exception 'AWJ_REAL_SCHOOLS_CHANGED';
  end if;

  select count(*) into v_subs from public.submissions s join public.assignments a on a.id = s.assignment_id where a.class_id = v_class;
  return jsonb_build_object('school_id', v_school, 'class_id', v_class, 'students', 24, 'submissions', v_subs);
end $$;
revoke all on function public.reset_demo() from public, anon, authenticated;

-- Public: the demo radar snapshot taken at the last reset (landing page).
create or replace function public.demo_showcase()
returns jsonb language sql stable security definer set search_path = ''
as $$
  select d.data || jsonb_build_object('taken_at', d.created_at) from public.demo_snapshot d where d.id = 1
$$;
revoke all on function public.demo_showcase() from public;
grant execute on function public.demo_showcase() to anon, authenticated;

-- ---------------------------------------------------------------- daily reset

create extension if not exists pg_cron;
select cron.schedule('awj-reset-demo', '0 0 * * *', 'select public.reset_demo()');
