-- 007: assignments (milestone 3) + late joiners go to the smallest group.
--
-- An assignment belongs to a class: tasks (A, B, C...) each with P/M/D criteria
-- (code like B.M2, text, verb), up to 3 understanding questions, extra checklist
-- items, deadline, allow-late flag, individual/group mode and one optional file.
-- Teachers write ONLY through save_assignment / delete_assignment. Drafts are visible to
-- the class teacher only; published assignments also to the class's active students.
-- Files live in the private Storage bucket 'assignment-files' at
-- <teacher uid>/<assignment id>/<object>, so a new assignment's file can be uploaded
-- before the first save (the client generates the assignment id).

-- ---------------------------------------------------------------- late joiners

create or replace function public.join_class(p_code text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_school uuid;
  v_class  public.classes;
  v_added  integer;
  v_group  uuid;
begin
  select school_id into v_school from public.profiles
  where id = auth.uid() and role = 'student' and approval = 'approved' and not disabled;
  if v_school is null then raise exception 'AWJ_FORBIDDEN'; end if;

  select * into v_class from public.classes
  where code = upper(btrim(coalesce(p_code, ''))) and school_id = v_school;
  if v_class.id is null then raise exception 'AWJ_CLASS_NOT_FOUND'; end if;

  insert into public.class_members (class_id, student_id)
  values (v_class.id, auth.uid())
  on conflict do nothing;
  get diagnostics v_added = row_count;

  -- A newcomer joins the smallest existing group (lowest number on ties).
  if v_added = 1 then
    select g.id into v_group
    from public.groups g
    left join public.class_members m on m.group_id = g.id
    where g.class_id = v_class.id
    group by g.id, g.position
    order by count(m.student_id), g.position
    limit 1;
    if v_group is not null then
      update public.class_members set group_id = v_group
      where class_id = v_class.id and student_id = auth.uid();
    end if;
  end if;

  return jsonb_build_object(
    'class_id', v_class.id,
    'class_name', v_class.name,
    'unit_name', v_class.unit_name,
    'teacher_name', (select full_name from public.profiles where id = v_class.teacher_id),
    'group_name', (select g.name from public.class_members m join public.groups g on g.id = m.group_id
                   where m.class_id = v_class.id and m.student_id = auth.uid()),
    'already_member', v_added = 0
  );
end $$;

-- ---------------------------------------------------------------- types & tables

create type public.assignment_status as enum ('draft', 'published');
create type public.submission_mode as enum ('individual', 'group');
create type public.criterion_level as enum ('P', 'M', 'D');
create type public.criterion_verb as enum ('describe', 'explain', 'analyse', 'justify', 'evaluate');

create table public.assignments (
  id              uuid primary key default gen_random_uuid(),
  class_id        uuid not null references public.classes (id) on delete cascade,
  created_by      uuid not null references public.profiles (id) on delete cascade,
  title           text not null check (char_length(btrim(title)) between 2 and 120),
  due_at          timestamptz,
  status          public.assignment_status not null default 'draft',
  allow_late      boolean not null default false,
  submission_mode public.submission_mode not null default 'individual',
  file_path       text,
  file_name       text check (file_name is null or char_length(file_name) between 1 and 200),
  published_at    timestamptz,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  check (status = 'draft' or (due_at is not null and published_at is not null)),
  check ((file_path is null) = (file_name is null))
);
create index assignments_class_idx on public.assignments (class_id);

create table public.tasks (
  id            uuid primary key default gen_random_uuid(),
  assignment_id uuid not null references public.assignments (id) on delete cascade,
  letter        text not null check (letter ~ '^[A-J]$'),
  title         text check (title is null or char_length(title) between 1 and 200),
  unique (assignment_id, letter)
);

create table public.criteria (
  id            uuid primary key default gen_random_uuid(),
  task_id       uuid not null references public.tasks (id) on delete cascade,
  assignment_id uuid not null references public.assignments (id) on delete cascade,
  position      integer not null check (position between 1 and 30),
  level         public.criterion_level not null,
  code          text not null check (code ~ '^[A-Z0-9.\-]{1,12}$'),
  description   text not null check (char_length(btrim(description)) between 2 and 1000),
  verb          public.criterion_verb,
  unique (assignment_id, code),
  unique (task_id, position)
);
create index criteria_assignment_idx on public.criteria (assignment_id);

create table public.understanding_questions (
  id            uuid primary key default gen_random_uuid(),
  assignment_id uuid not null references public.assignments (id) on delete cascade,
  position      integer not null check (position between 1 and 3),
  question      text not null check (char_length(btrim(question)) between 2 and 500),
  unique (assignment_id, position)
);

create table public.checklist_items (
  id            uuid primary key default gen_random_uuid(),
  assignment_id uuid not null references public.assignments (id) on delete cascade,
  position      integer not null check (position between 1 and 10),
  text          text not null check (char_length(btrim(text)) between 2 and 200),
  unique (assignment_id, position)
);

alter table public.assignments enable row level security;
alter table public.tasks enable row level security;
alter table public.criteria enable row level security;
alter table public.understanding_questions enable row level security;
alter table public.checklist_items enable row level security;

revoke all on public.assignments, public.tasks, public.criteria, public.understanding_questions,
  public.checklist_items from anon;
revoke insert, update, delete, truncate on public.assignments, public.tasks, public.criteria,
  public.understanding_questions, public.checklist_items from authenticated;

-- ---------------------------------------------------------------- visibility

create or replace function public.can_see_assignment(p_assignment uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.assignments a
    where a.id = p_assignment
      and (public.teaches_class(a.class_id) or (a.status = 'published' and public.in_class(a.class_id)))
  )
$$;

create or replace function public.can_read_assignment_file(p_name text)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.assignments a
    where a.file_path = p_name
      and (public.teaches_class(a.class_id) or (a.status = 'published' and public.in_class(a.class_id)))
  )
$$;

revoke all on function public.can_see_assignment(uuid), public.can_read_assignment_file(text) from public, anon;
grant execute on function public.can_see_assignment(uuid), public.can_read_assignment_file(text) to authenticated;

create policy assignments_select on public.assignments
  for select to authenticated
  using (public.teaches_class(class_id) or (status = 'published' and public.in_class(class_id)));

create policy tasks_select on public.tasks
  for select to authenticated using (public.can_see_assignment(assignment_id));
create policy criteria_select on public.criteria
  for select to authenticated using (public.can_see_assignment(assignment_id));
create policy understanding_questions_select on public.understanding_questions
  for select to authenticated using (public.can_see_assignment(assignment_id));
create policy checklist_items_select on public.checklist_items
  for select to authenticated using (public.can_see_assignment(assignment_id));

-- ---------------------------------------------------------------- storage

insert into storage.buckets (id, name, public, file_size_limit)
values ('assignment-files', 'assignment-files', false, 26214400)
on conflict (id) do nothing;

create policy awj_assignment_files_insert on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'assignment-files'
    and (storage.foldername(name))[1] = auth.uid()::text
    and coalesce(public.my_role() = 'teacher', false)
  );

create policy awj_assignment_files_select on storage.objects
  for select to authenticated
  using (
    bucket_id = 'assignment-files'
    and (
      ((storage.foldername(name))[1] = auth.uid()::text and coalesce(public.my_role() = 'teacher', false))
      or public.can_read_assignment_file(name)
    )
  );

create policy awj_assignment_files_delete on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'assignment-files'
    and (storage.foldername(name))[1] = auth.uid()::text
    and coalesce(public.my_role() = 'teacher', false)
  );

-- ---------------------------------------------------------------- RPCs

-- Create or update a DRAFT (and optionally publish it) in one transaction.
-- p_data: { title, due_at, allow_late, submission_mode, file_path, file_name,
--           tasks: [{ letter, title, criteria: [{ level, code, description, verb }] }],
--           questions: [text], checklist: [text] }
-- Drafts need only a title. Publishing also needs a future due date, at least one
-- criterion, a criterion in every task, and groups in the class for group mode.
create or replace function public.save_assignment(p_id uuid, p_class uuid, p_data jsonb, p_publish boolean default false)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare
  v_old    public.assignments;
  v_title  text := btrim(coalesce(p_data ->> 'title', ''));
  v_mode   text := coalesce(nullif(p_data ->> 'submission_mode', ''), 'individual');
  v_file   text := nullif(p_data ->> 'file_path', '');
  v_fname  text := nullif(btrim(coalesce(p_data ->> 'file_name', '')), '');
  v_due    timestamptz;
  v_task   jsonb;
  v_crit   jsonb;
  v_task_id uuid;
  v_letter text;
  v_level  text;
  v_code   text;
  v_desc   text;
  v_verb   text;
  v_pos    integer;
  v_total  integer := 0;
  v_tasks  integer := 0;
  v_text   text;
begin
  if p_id is null or not public.teaches_class(p_class) then raise exception 'AWJ_FORBIDDEN'; end if;

  select * into v_old from public.assignments where id = p_id;
  if v_old.id is not null then
    if not public.teaches_class(v_old.class_id) then raise exception 'AWJ_FORBIDDEN'; end if;
    if v_old.status = 'published' then raise exception 'AWJ_ALREADY_PUBLISHED'; end if;
  end if;

  if char_length(v_title) not between 2 and 120 then raise exception 'AWJ_INVALID_TITLE'; end if;
  begin
    v_due := nullif(p_data ->> 'due_at', '')::timestamptz;
  exception when others then
    raise exception 'AWJ_INVALID_DUE';
  end;
  if v_mode not in ('individual', 'group') then raise exception 'AWJ_INVALID_MODE'; end if;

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
    if v_due <= now() then raise exception 'AWJ_DUE_PAST'; end if;
    if v_mode = 'group' and not exists (select 1 from public.groups where class_id = p_class) then
      raise exception 'AWJ_NO_GROUPS';
    end if;
  end if;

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
    delete from public.tasks where assignment_id = p_id;
    delete from public.understanding_questions where assignment_id = p_id;
    delete from public.checklist_items where assignment_id = p_id;
  end if;

  -- tasks + criteria
  for v_task in select value from jsonb_array_elements(coalesce(p_data -> 'tasks', '[]'::jsonb)) loop
    v_tasks := v_tasks + 1;
    if v_tasks > 10 then raise exception 'AWJ_TOO_MANY_TASKS'; end if;
    v_letter := upper(btrim(coalesce(v_task ->> 'letter', '')));
    if v_letter !~ '^[A-J]$' then raise exception 'AWJ_INVALID_TASK'; end if;
    if exists (select 1 from public.tasks where assignment_id = p_id and letter = v_letter) then
      raise exception 'AWJ_INVALID_TASK';
    end if;
    v_text := nullif(btrim(coalesce(v_task ->> 'title', '')), '');
    if v_text is not null and char_length(v_text) > 200 then raise exception 'AWJ_INVALID_TASK'; end if;
    insert into public.tasks (assignment_id, letter, title) values (p_id, v_letter, v_text)
    returning id into v_task_id;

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
      if exists (select 1 from public.criteria where assignment_id = p_id and code = v_code) then
        raise exception 'AWJ_DUPLICATE_CODE:%', v_code;
      end if;
      insert into public.criteria (task_id, assignment_id, position, level, code, description, verb)
      values (v_task_id, p_id, v_pos, v_level::public.criterion_level, v_code, v_desc, v_verb::public.criterion_verb);
    end loop;
    if p_publish and v_pos = 0 then raise exception 'AWJ_EMPTY_TASK:%', v_letter; end if;
    v_total := v_total + v_pos;
  end loop;
  if p_publish and v_total = 0 then raise exception 'AWJ_NO_CRITERIA'; end if;

  -- understanding questions (max 3) and checklist (max 10)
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

  if p_publish then
    update public.assignments set status = 'published', published_at = now() where id = p_id;
  end if;
  return p_id;
end $$;

-- Delete a draft (published assignments are kept). Returns its file path, if any,
-- so the client can remove the stored object.
create or replace function public.delete_assignment(p_id uuid)
returns text language plpgsql security definer set search_path = ''
as $$
declare v_old public.assignments;
begin
  select * into v_old from public.assignments where id = p_id;
  if v_old.id is null or not public.teaches_class(v_old.class_id) then raise exception 'AWJ_NOT_FOUND'; end if;
  if v_old.status = 'published' then raise exception 'AWJ_ALREADY_PUBLISHED'; end if;
  delete from public.assignments where id = p_id;
  return v_old.file_path;
end $$;

revoke all on function public.save_assignment(uuid, uuid, jsonb, boolean), public.delete_assignment(uuid) from public, anon;
grant execute on function public.save_assignment(uuid, uuid, jsonb, boolean), public.delete_assignment(uuid) to authenticated;
