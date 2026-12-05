-- 008: versioned submissions (milestone 4) + editing published assignments.
--
-- Submissions: a student (individual mode) or a group (group mode) submits files per task
-- plus answers to the understanding questions. Every submit creates a new version
-- (v1, v2, ...); only the newest has is_latest. Submitting is locked after the deadline
-- unless allow_late (then the version is flagged is_late). Writes only via submit_assignment.
-- Files: private bucket 'submission-files' at <student uid>/<assignment id>/<object>,
-- uploaded before submitting; once a file is part of a submission it can't be deleted.
--
-- Editing published assignments: before the first submission everything can change;
-- after it, existing tasks/criteria can't be deleted, criterion levels, the class and the
-- submission mode are locked. Tasks and criteria keep their ids across edits (upsert).

-- ---------------------------------------------------------------- deferrable uniques
-- Re-lettering tasks / renumbering codes inside one save may pass through temporary
-- duplicates; check uniqueness at commit instead of per row.
alter table public.tasks drop constraint tasks_assignment_id_letter_key;
alter table public.tasks add constraint tasks_assignment_id_letter_key
  unique (assignment_id, letter) deferrable initially deferred;
alter table public.criteria drop constraint criteria_assignment_id_code_key;
alter table public.criteria add constraint criteria_assignment_id_code_key
  unique (assignment_id, code) deferrable initially deferred;
alter table public.criteria drop constraint criteria_task_id_position_key;
alter table public.criteria add constraint criteria_task_id_position_key
  unique (task_id, position) deferrable initially deferred;

-- ---------------------------------------------------------------- tables

create table public.submissions (
  id            uuid primary key default gen_random_uuid(),
  assignment_id uuid not null references public.assignments (id) on delete cascade,
  submitted_by  uuid not null references public.profiles (id) on delete cascade,
  owner_student uuid references public.profiles (id) on delete cascade,
  owner_group   uuid references public.groups (id),
  version       integer not null check (version >= 1),
  is_latest     boolean not null default true,
  is_late       boolean not null default false,
  answers       jsonb not null default '[]'::jsonb,
  submitted_at  timestamptz not null default now(),
  check ((owner_student is null) <> (owner_group is null))
);
create index submissions_assignment_idx on public.submissions (assignment_id);
create unique index submissions_student_version on public.submissions (assignment_id, owner_student, version) where owner_student is not null;
create unique index submissions_group_version on public.submissions (assignment_id, owner_group, version) where owner_group is not null;
create unique index submissions_student_latest on public.submissions (assignment_id, owner_student) where is_latest and owner_student is not null;
create unique index submissions_group_latest on public.submissions (assignment_id, owner_group) where is_latest and owner_group is not null;

create table public.submission_files (
  id             uuid primary key default gen_random_uuid(),
  submission_id  uuid not null references public.submissions (id) on delete cascade,
  task_id        uuid not null references public.tasks (id) on delete cascade,
  position       integer not null,
  path           text not null,
  file_name      text not null check (char_length(file_name) between 1 and 200),
  mime           text not null,
  kind           text not null check (kind in ('image', 'pdf', 'word', 'powerpoint', 'video')),
  size_bytes     bigint not null,
  sha256         text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  extracted_text text check (extracted_text is null or char_length(extracted_text) <= 200000),
  unique (submission_id, path)
);
create index submission_files_submission_idx on public.submission_files (submission_id);
create index submission_files_path_idx on public.submission_files (path);

alter table public.submissions enable row level security;
alter table public.submission_files enable row level security;
revoke all on public.submissions, public.submission_files from anon;
revoke insert, update, delete, truncate on public.submissions, public.submission_files from authenticated;

-- ---------------------------------------------------------------- visibility

create or replace function public.can_see_submission(p_submission uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.submissions s
    join public.assignments a on a.id = s.assignment_id
    where s.id = p_submission
      and (
        public.teaches_class(a.class_id)
        or (a.status = 'published' and public.in_class(a.class_id)
            and (s.owner_student = auth.uid() or (s.owner_group is not null and public.in_group(s.owner_group))))
      )
  )
$$;

create or replace function public.can_read_submission_file(p_name text)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.submission_files f where f.path = p_name and public.can_see_submission(f.submission_id))
$$;

create or replace function public.submission_file_used(p_name text)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.submission_files where path = p_name)
$$;

-- Upload target must be <me>/<published assignment of one of my classes>/<object>.
create or replace function public.can_upload_submission_file(p_name text)
returns boolean language plpgsql stable security definer set search_path = ''
as $$
declare v_parts text[] := string_to_array(p_name, '/');
begin
  if coalesce(public.my_role() = 'student', false) is false then return false; end if;
  if array_length(v_parts, 1) <> 3 or v_parts[1] <> auth.uid()::text
     or v_parts[2] !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return false;
  end if;
  return exists (
    select 1 from public.assignments a
    where a.id = v_parts[2]::uuid and a.status = 'published' and public.in_class(a.class_id)
  );
end $$;

revoke all on function public.can_see_submission(uuid), public.can_read_submission_file(text),
  public.submission_file_used(text), public.can_upload_submission_file(text) from public, anon;
grant execute on function public.can_see_submission(uuid), public.can_read_submission_file(text),
  public.submission_file_used(text), public.can_upload_submission_file(text) to authenticated;

create policy submissions_select on public.submissions
  for select to authenticated using (public.can_see_submission(id));
create policy submission_files_select on public.submission_files
  for select to authenticated using (public.can_see_submission(submission_id));

-- ---------------------------------------------------------------- storage

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('submission-files', 'submission-files', false, 52428800, array[
  'image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/heic', 'image/heif',
  'application/pdf',
  'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-powerpoint', 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'video/mp4', 'video/quicktime'
])
on conflict (id) do nothing;

create policy awj_submission_files_insert on storage.objects
  for insert to authenticated
  with check (bucket_id = 'submission-files' and public.can_upload_submission_file(name));

create policy awj_submission_files_select on storage.objects
  for select to authenticated
  using (
    bucket_id = 'submission-files'
    and (
      ((storage.foldername(name))[1] = auth.uid()::text and coalesce(public.my_role() = 'student', false))
      or public.can_read_submission_file(name)
    )
  );

-- A student may remove an uploaded file only while it is not part of any submission.
create policy awj_submission_files_delete on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'submission-files'
    and (storage.foldername(name))[1] = auth.uid()::text
    and coalesce(public.my_role() = 'student', false)
    and not public.submission_file_used(name)
  );

-- ---------------------------------------------------------------- submit

-- p_files: [{ task_id, path, file_name, sha256, extracted_text? }]
-- p_answers: [{ question_id, answer }] — every understanding question needs an answer.
-- Returns { id, version, is_late }.
create or replace function public.submit_assignment(p_assignment uuid, p_files jsonb, p_answers jsonb default '[]'::jsonb)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_a       public.assignments;
  v_group   uuid;
  v_student uuid;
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
  v_late := now() > v_a.due_at;
  if v_late and not v_a.allow_late then raise exception 'AWJ_DEADLINE_PASSED'; end if;

  if v_a.submission_mode = 'group' then
    select group_id into v_group from public.class_members where class_id = v_a.class_id and student_id = auth.uid();
    if v_group is null then raise exception 'AWJ_NO_GROUP'; end if;
    perform pg_advisory_xact_lock(hashtextextended(p_assignment::text || v_group::text, 0));
  else
    v_student := auth.uid();
    perform pg_advisory_xact_lock(hashtextextended(p_assignment::text || v_student::text, 0));
  end if;

  if jsonb_typeof(p_files) is distinct from 'array' or jsonb_array_length(p_files) = 0 then
    raise exception 'AWJ_NO_FILES';
  end if;
  if jsonb_array_length(p_files) > 30 then raise exception 'AWJ_TOO_MANY_FILES'; end if;

  -- answers (snapshot the question text so later edits of the questions don't change history)
  for v_q in select id, position, question from public.understanding_questions
             where assignment_id = p_assignment order by position loop
    select btrim(coalesce(e ->> 'answer', '')) into v_answer
    from jsonb_array_elements(case when jsonb_typeof(p_answers) = 'array' then p_answers else '[]'::jsonb end) e
    where e ->> 'question_id' = v_q.id::text
    limit 1;
    if coalesce(v_answer, '') = '' then raise exception 'AWJ_MISSING_ANSWER:%', v_q.position; end if;
    if char_length(v_answer) > 3000 then raise exception 'AWJ_ANSWER_TOO_LONG:%', v_q.position; end if;
    v_answers := v_answers || jsonb_build_object('question_id', v_q.id, 'position', v_q.position,
                                                 'question', v_q.question, 'answer', v_answer);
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

    -- Own fresh upload for this assignment, or a file already in an earlier version of the same owner.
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

    insert into public.submission_files (submission_id, task_id, position, path, file_name, mime, kind, size_bytes, sha256, extracted_text)
    values (v_sub, v_task, v_pos, v_path, v_name, v_mime, v_kind, v_size, v_sha,
            nullif(left(v_f ->> 'extracted_text', 200000), ''));
  end loop;

  return jsonb_build_object('id', v_sub, 'version', v_version, 'is_late', v_late);
end $$;

-- All visible submissions of an assignment (teacher: everyone's; student: own / own group's),
-- newest first, with the submitter's name and files (without the extracted text).
create or replace function public.assignment_submissions(p_assignment uuid)
returns jsonb language sql stable security definer set search_path = ''
as $$
  select coalesce(jsonb_agg(x order by x ->> 'submitted_at' desc), '[]'::jsonb) from (
    select jsonb_build_object(
      'id', s.id, 'version', s.version, 'is_latest', s.is_latest, 'is_late', s.is_late,
      'submitted_at', s.submitted_at, 'submitted_by', s.submitted_by,
      'submitter_name', p.full_name, 'owner_student', s.owner_student, 'owner_group', s.owner_group,
      'answers', s.answers,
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

revoke all on function public.submit_assignment(uuid, jsonb, jsonb), public.assignment_submissions(uuid) from public, anon;
grant execute on function public.submit_assignment(uuid, jsonb, jsonb), public.assignment_submissions(uuid) to authenticated;

-- ---------------------------------------------------------------- groups stay stable

-- Re-distribution would delete groups that own submissions: block it once a group submitted.
create or replace function public.auto_group(p_class uuid, p_count integer)
returns integer language plpgsql security definer set search_path = ''
as $$
declare v_placed integer;
begin
  if not public.teaches_class(p_class) then raise exception 'AWJ_FORBIDDEN'; end if;
  if p_count is null or p_count not between 1 and 20 then raise exception 'AWJ_INVALID_COUNT'; end if;
  if exists (select 1 from public.submissions s join public.groups g on g.id = s.owner_group where g.class_id = p_class) then
    raise exception 'AWJ_GROUP_SUBMISSIONS';
  end if;

  delete from public.groups where class_id = p_class;
  insert into public.groups (class_id, position, name)
  select p_class, n, 'المجموعة ' || n from generate_series(1, p_count) n;

  with shuffled as (
    select student_id, ((row_number() over (order by random())) - 1) % p_count + 1 as pos
    from public.class_members where class_id = p_class
  )
  update public.class_members m
     set group_id = g.id
    from shuffled s
    join public.groups g on g.class_id = p_class and g.position = s.pos
   where m.class_id = p_class and m.student_id = s.student_id;
  get diagnostics v_placed = row_count;
  return v_placed;
end $$;

-- ---------------------------------------------------------------- save (drafts + published edits)

-- p_data: { title, due_at, allow_late, submission_mode, file_path, file_name,
--           tasks: [{ id?, letter, title, criteria: [{ id?, level, code, description, verb }] }],
--           questions: [text], checklist: [text] }
-- Tasks/criteria with an id are updated in place; missing ones are deleted (blocked once
-- the assignment has submissions); new ones are inserted. A published assignment stays
-- published and must stay publishable.
create or replace function public.save_assignment(p_id uuid, p_class uuid, p_data jsonb, p_publish boolean default false)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare
  v_old      public.assignments;
  v_pub      boolean;
  v_subs     boolean := false;
  v_title    text := btrim(coalesce(p_data ->> 'title', ''));
  v_mode     text := coalesce(nullif(p_data ->> 'submission_mode', ''), 'individual');
  v_file     text := nullif(p_data ->> 'file_path', '');
  v_fname    text := nullif(btrim(coalesce(p_data ->> 'file_name', '')), '');
  v_due      timestamptz;
  v_task     jsonb;
  v_crit     jsonb;
  v_task_id  uuid;
  v_crit_id  uuid;
  v_task_ids uuid[] := '{}';
  v_crit_ids uuid[] := '{}';
  v_letters  text[] := '{}';
  v_codes    text[] := '{}';
  v_letter   text;
  v_level    text;
  v_code     text;
  v_desc     text;
  v_verb     text;
  v_pos      integer;
  v_total    integer := 0;
  v_tasks    integer := 0;
  v_text     text;
  v_row      record;
begin
  if p_id is null or not public.teaches_class(p_class) then raise exception 'AWJ_FORBIDDEN'; end if;

  select * into v_old from public.assignments where id = p_id;
  if v_old.id is not null and not public.teaches_class(v_old.class_id) then raise exception 'AWJ_FORBIDDEN'; end if;
  v_pub := coalesce(v_old.status = 'published', false);
  if v_pub then
    p_publish := true;
    v_subs := exists (select 1 from public.submissions where assignment_id = p_id);
  end if;

  if char_length(v_title) not between 2 and 120 then raise exception 'AWJ_INVALID_TITLE'; end if;
  begin
    v_due := nullif(p_data ->> 'due_at', '')::timestamptz;
  exception when others then
    raise exception 'AWJ_INVALID_DUE';
  end;
  if v_mode not in ('individual', 'group') then raise exception 'AWJ_INVALID_MODE'; end if;
  if v_subs and p_class <> v_old.class_id then raise exception 'AWJ_LOCKED_CLASS'; end if;
  if v_subs and v_mode <> v_old.submission_mode::text then raise exception 'AWJ_LOCKED_MODE'; end if;

  if v_file is not null then
    if v_fname is null or char_length(v_fname) > 200
       or v_file !~ ('^' || auth.uid()::text || '/' || p_id::text || '/[^/]+$')
       or not exists (select 1 from storage.objects where bucket_id = 'assignment-files' and name = v_file) then
      raise exception 'AWJ_INVALID_FILE';
    end if;
  else
    v_fname := null;
  end if;

  if p_publish then
    if v_due is null then raise exception 'AWJ_INVALID_DUE'; end if;
    -- A new deadline must be in the future; an unchanged past deadline may stay on edits.
    if v_due <= now() and (not v_pub or v_due is distinct from v_old.due_at) then raise exception 'AWJ_DUE_PAST'; end if;
    if v_mode = 'group' and not exists (select 1 from public.groups where class_id = p_class) then
      raise exception 'AWJ_NO_GROUPS';
    end if;
  end if;

  -- validate the task/criterion payload before touching anything
  for v_task in select value from jsonb_array_elements(coalesce(p_data -> 'tasks', '[]'::jsonb)) loop
    v_tasks := v_tasks + 1;
    if v_tasks > 10 then raise exception 'AWJ_TOO_MANY_TASKS'; end if;
    v_letter := upper(btrim(coalesce(v_task ->> 'letter', '')));
    if v_letter !~ '^[A-J]$' or v_letter = any(v_letters) then raise exception 'AWJ_INVALID_TASK'; end if;
    v_letters := v_letters || v_letter;
    v_text := nullif(btrim(coalesce(v_task ->> 'title', '')), '');
    if v_text is not null and char_length(v_text) > 200 then raise exception 'AWJ_INVALID_TASK'; end if;
    if nullif(v_task ->> 'id', '') is not null then
      begin v_task_id := (v_task ->> 'id')::uuid; exception when others then raise exception 'AWJ_INVALID_TASK'; end;
      if v_old.id is null or v_task_id = any(v_task_ids)
         or not exists (select 1 from public.tasks where id = v_task_id and assignment_id = p_id) then
        raise exception 'AWJ_INVALID_TASK';
      end if;
      v_task_ids := v_task_ids || v_task_id;
    else
      v_task_id := null;
    end if;

    v_pos := 0;
    for v_crit in select value from jsonb_array_elements(coalesce(v_task -> 'criteria', '[]'::jsonb)) loop
      v_pos := v_pos + 1;
      if v_pos > 30 then raise exception 'AWJ_TOO_MANY_CRITERIA'; end if;
      v_level := v_crit ->> 'level';
      v_code := upper(btrim(coalesce(v_crit ->> 'code', '')));
      v_desc := btrim(coalesce(v_crit ->> 'description', ''));
      v_verb := nullif(v_crit ->> 'verb', '');
      if v_level is null or v_level not in ('P', 'M', 'D') then raise exception 'AWJ_INVALID_LEVEL'; end if;
      if v_code !~ '^[A-Z0-9.\-]{1,12}$' then raise exception 'AWJ_INVALID_CODE:%', v_code; end if;
      if char_length(v_desc) not between 2 and 1000 then raise exception 'AWJ_INVALID_CRITERION:%', v_code; end if;
      if v_verb is not null and v_verb not in ('describe', 'explain', 'analyse', 'justify', 'evaluate') then
        raise exception 'AWJ_INVALID_VERB';
      end if;
      if v_code = any(v_codes) then raise exception 'AWJ_DUPLICATE_CODE:%', v_code; end if;
      v_codes := v_codes || v_code;
      if nullif(v_crit ->> 'id', '') is not null then
        begin v_crit_id := (v_crit ->> 'id')::uuid; exception when others then raise exception 'AWJ_INVALID_CRITERION:%', v_code; end;
        select * into v_row from public.criteria where id = v_crit_id and assignment_id = p_id;
        if not found or v_crit_id = any(v_crit_ids) or v_task_id is null or v_row.task_id <> v_task_id then
          raise exception 'AWJ_INVALID_CRITERION:%', v_code;
        end if;
        if v_subs and v_row.level::text <> v_level then raise exception 'AWJ_LOCKED_LEVEL:%', v_code; end if;
        v_crit_ids := v_crit_ids || v_crit_id;
      end if;
    end loop;
    if p_publish and v_pos = 0 then raise exception 'AWJ_EMPTY_TASK:%', v_letter; end if;
    v_total := v_total + v_pos;
  end loop;
  if p_publish and v_total = 0 then raise exception 'AWJ_NO_CRITERIA'; end if;

  -- assignment row
  if v_old.id is null then
    insert into public.assignments (id, class_id, created_by, title, due_at, allow_late, submission_mode, file_path, file_name)
    values (p_id, p_class, auth.uid(), v_title, v_due, coalesce((p_data ->> 'allow_late')::boolean, false),
            v_mode::public.submission_mode, v_file, v_fname);
  else
    update public.assignments
       set class_id = p_class, title = v_title, due_at = v_due,
           allow_late = coalesce((p_data ->> 'allow_late')::boolean, false),
           submission_mode = v_mode::public.submission_mode,
           file_path = v_file, file_name = v_fname, updated_at = now()
     where id = p_id;
  end if;

  -- removed tasks / criteria (never once students have submitted)
  for v_row in select id, letter from public.tasks where assignment_id = p_id and id <> all(v_task_ids) order by letter loop
    if v_subs then raise exception 'AWJ_TASK_HAS_SUBMISSIONS:%', v_row.letter; end if;
  end loop;
  for v_row in select id, code from public.criteria where assignment_id = p_id and id <> all(v_crit_ids) order by code loop
    if v_subs then raise exception 'AWJ_CRITERION_HAS_SUBMISSIONS:%', v_row.code; end if;
  end loop;
  delete from public.criteria where assignment_id = p_id and id <> all(v_crit_ids);
  delete from public.tasks where assignment_id = p_id and id <> all(v_task_ids);

  -- upsert tasks + criteria
  for v_task in select value from jsonb_array_elements(coalesce(p_data -> 'tasks', '[]'::jsonb)) loop
    v_letter := upper(btrim(coalesce(v_task ->> 'letter', '')));
    v_text := nullif(btrim(coalesce(v_task ->> 'title', '')), '');
    if nullif(v_task ->> 'id', '') is not null then
      v_task_id := (v_task ->> 'id')::uuid;
      update public.tasks set letter = v_letter, title = v_text where id = v_task_id;
    else
      insert into public.tasks (assignment_id, letter, title) values (p_id, v_letter, v_text) returning id into v_task_id;
    end if;

    v_pos := 0;
    for v_crit in select value from jsonb_array_elements(coalesce(v_task -> 'criteria', '[]'::jsonb)) loop
      v_pos := v_pos + 1;
      v_level := v_crit ->> 'level';
      v_code := upper(btrim(coalesce(v_crit ->> 'code', '')));
      v_desc := btrim(coalesce(v_crit ->> 'description', ''));
      v_verb := nullif(v_crit ->> 'verb', '');
      if nullif(v_crit ->> 'id', '') is not null then
        update public.criteria
           set position = v_pos, level = v_level::public.criterion_level, code = v_code,
               description = v_desc, verb = v_verb::public.criterion_verb
         where id = (v_crit ->> 'id')::uuid;
      else
        insert into public.criteria (task_id, assignment_id, position, level, code, description, verb)
        values (v_task_id, p_id, v_pos, v_level::public.criterion_level, v_code, v_desc, v_verb::public.criterion_verb);
      end if;
    end loop;
  end loop;

  -- understanding questions (max 3) and checklist (max 10); submissions keep their own copy of the questions
  delete from public.understanding_questions where assignment_id = p_id;
  delete from public.checklist_items where assignment_id = p_id;
  v_pos := 0;
  for v_text in select btrim(value) from jsonb_array_elements_text(coalesce(p_data -> 'questions', '[]'::jsonb)) loop
    v_pos := v_pos + 1;
    if v_pos > 3 then raise exception 'AWJ_TOO_MANY_QUESTIONS'; end if;
    if char_length(v_text) not between 2 and 500 then raise exception 'AWJ_INVALID_QUESTION'; end if;
    insert into public.understanding_questions (assignment_id, position, question) values (p_id, v_pos, v_text);
  end loop;
  v_pos := 0;
  for v_text in select btrim(value) from jsonb_array_elements_text(coalesce(p_data -> 'checklist', '[]'::jsonb)) loop
    v_pos := v_pos + 1;
    if v_pos > 10 then raise exception 'AWJ_TOO_MANY_CHECKS'; end if;
    if char_length(v_text) not between 2 and 200 then raise exception 'AWJ_INVALID_CHECK'; end if;
    insert into public.checklist_items (assignment_id, position, text) values (p_id, v_pos, v_text);
  end loop;

  if p_publish and not v_pub then
    update public.assignments set status = 'published', published_at = now() where id = p_id;
  end if;
  return p_id;
end $$;

revoke all on function public.save_assignment(uuid, uuid, jsonb, boolean) from public, anon;
grant execute on function public.save_assignment(uuid, uuid, jsonb, boolean) to authenticated;
