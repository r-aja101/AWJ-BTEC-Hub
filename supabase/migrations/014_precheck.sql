-- 014: pre-submit check ("فحص قبل التسليم", milestone 8) — official work only, never class activities.
-- * checklist_items get a kind: 'confirm' (student ticks it), 'min_files' (N files), 'file_type'
--   (≥1 file of a kind), 'min_words' (N words in the PDF/Word text). Existing items become 'confirm'.
-- * submission_files.unreadable: a PDF/Word the browser could not open.
-- * submissions.check_report: the check saved with every version
--   { ok, items: [{k: task|answer|files|rule|due, ok, …}], confirmed: [positions] }.
-- * precheck_submission(): the same check before submitting (the dialog); submit_assignment() saves it.
--   QR versions keep the previous version's confirmations.

alter table public.checklist_items
  add column kind text not null default 'confirm',
  add column value text,
  add constraint checklist_items_kind_check check (kind in ('confirm', 'min_files', 'file_type', 'min_words')),
  add constraint checklist_items_value_check check (
    (kind = 'confirm' and value is null)
    or (kind = 'min_files' and value ~ '^[0-9]{1,2}$' and value::integer between 1 and 30)
    or (kind = 'file_type' and value in ('pdf', 'word', 'image', 'powerpoint', 'video'))
    or (kind = 'min_words' and value ~ '^[0-9]{1,5}$' and value::integer between 1 and 20000));

alter table public.submission_files add column unreadable boolean not null default false;
alter table public.submissions add column check_report jsonb;

-- ---------------------------------------------------------------- the check (one place for the rules)

create or replace function public.word_count(p_text text)
returns integer language sql immutable set search_path = ''
as $$
  select coalesce(array_length(regexp_split_to_array(nullif(regexp_replace(coalesce(p_text, ''), '^\s+|\s+$', '', 'g'), ''), '\s+'), 1), 0)
$$;

-- p_files:   [{ task_id, kind, name, words, unreadable }]
-- p_answers: answers snapshot [{ position, answer, … }]
create or replace function public.check_report(p_assignment uuid, p_files jsonb, p_answers jsonb, p_confirmed integer[], p_late boolean)
returns jsonb language plpgsql stable set search_path = ''
as $$
declare
  v_items jsonb := '[]'::jsonb;
  v_r     record;
  v_n     integer;
  v_ok    boolean;
  v_conf  integer[] := '{}';
begin
  p_files := coalesce(p_files, '[]'::jsonb);
  p_answers := coalesce(p_answers, '[]'::jsonb);

  -- every task has a file
  for v_r in select id, letter from public.tasks where assignment_id = p_assignment order by letter loop
    select count(*) into v_n from jsonb_array_elements(p_files) f where f ->> 'task_id' = v_r.id::text;
    v_items := v_items || jsonb_build_object('k', 'task', 'letter', v_r.letter, 'files', v_n, 'ok', v_n > 0);
  end loop;

  -- every understanding question answered with ≥ 5 words
  for v_r in select position from public.understanding_questions where assignment_id = p_assignment order by position loop
    select coalesce(max(public.word_count(e ->> 'answer')), 0) into v_n
    from jsonb_array_elements(p_answers) e where e ->> 'position' = v_r.position::text;
    v_items := v_items || jsonb_build_object('k', 'answer', 'position', v_r.position, 'words', v_n, 'ok', v_n >= 5);
  end loop;

  -- every file opens
  v_items := v_items || jsonb_build_object('k', 'files',
    'broken', coalesce((select jsonb_agg(f ->> 'name') from jsonb_array_elements(p_files) f where f ->> 'unreadable' = 'true'), '[]'::jsonb),
    'ok', not exists (select 1 from jsonb_array_elements(p_files) f where f ->> 'unreadable' = 'true'));

  -- the teacher's extra conditions
  for v_r in select position, kind, value, text from public.checklist_items where assignment_id = p_assignment order by position loop
    v_n := case v_r.kind
      when 'confirm' then case when v_r.position = any(coalesce(p_confirmed, '{}')) then 1 else 0 end
      when 'min_files' then jsonb_array_length(p_files)
      when 'file_type' then (select count(*) from jsonb_array_elements(p_files) f where f ->> 'kind' = v_r.value)::integer
      when 'min_words' then (select coalesce(sum((f ->> 'words')::integer), 0) from jsonb_array_elements(p_files) f
                             where f ->> 'kind' in ('pdf', 'word'))::integer
    end;
    v_ok := case v_r.kind when 'confirm' then v_n = 1 when 'file_type' then v_n >= 1 else v_n >= v_r.value::integer end;
    if v_r.kind = 'confirm' and v_ok then v_conf := v_conf || v_r.position; end if;
    v_items := v_items || jsonb_build_object('k', 'rule', 'position', v_r.position, 'type', v_r.kind, 'value', v_r.value,
                                             'text', v_r.text, 'actual', v_n, 'ok', v_ok);
  end loop;

  -- deadline
  v_items := v_items || jsonb_build_object('k', 'due', 'ok', not coalesce(p_late, false));

  return jsonb_build_object(
    'ok', not exists (select 1 from jsonb_array_elements(v_items) i where i ->> 'ok' = 'false'),
    'items', v_items,
    'confirmed', to_jsonb(v_conf));
end $$;

-- (Re)compute and save the report of a stored submission.
create or replace function public.refresh_check_report(p_submission uuid, p_confirmed integer[])
returns void language plpgsql security definer set search_path = ''
as $$
declare v public.submissions;
begin
  select * into v from public.submissions where id = p_submission;
  if v.id is null then return; end if;
  update public.submissions
     set check_report = public.check_report(v.assignment_id,
           (select coalesce(jsonb_agg(jsonb_build_object('task_id', f.task_id, 'kind', f.kind, 'name', f.file_name,
                                                         'words', public.word_count(f.extracted_text), 'unreadable', f.unreadable)
                                      order by f.position), '[]'::jsonb)
            from public.submission_files f where f.submission_id = v.id),
           v.answers, p_confirmed, v.is_late)
   where id = v.id;
end $$;

-- ---------------------------------------------------------------- before submitting (the dialog)

-- Same input as submit_assignment (files may also carry extracted_text / unreadable); nothing is written.
-- Confirm items come back as not ticked: the dialog ticks them and sends p_confirmed with the submit.
create or replace function public.precheck_submission(p_assignment uuid, p_files jsonb, p_answers jsonb default '[]'::jsonb)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  v_a       public.assignments;
  v_group   uuid;
  v_student uuid;
  v_due     timestamptz;
  v_late    boolean;
  v_f       jsonb;
  v_q       record;
  v_answers jsonb := '[]'::jsonb;
  v_files   jsonb := '[]'::jsonb;
  v_answer  text;
  v_path    text;
  v_task    uuid;
  v_mime    text;
  v_kind    text;
  v_words   integer;
begin
  select * into v_a from public.assignments where id = p_assignment;
  if v_a.id is null or v_a.status <> 'published' or v_a.kind <> 'official' or not public.in_class(v_a.class_id) then
    raise exception 'AWJ_FORBIDDEN';
  end if;
  if v_a.submission_mode = 'group' then
    select group_id into v_group from public.class_members where class_id = v_a.class_id and student_id = auth.uid();
    if v_group is null then raise exception 'AWJ_NO_GROUP'; end if;
  else
    v_student := auth.uid();
  end if;
  v_due := public.owner_due(p_assignment, v_student, v_group);
  v_late := now() > v_due;

  if jsonb_typeof(p_files) is distinct from 'array' then p_files := '[]'::jsonb; end if;
  if jsonb_array_length(p_files) > 30 then raise exception 'AWJ_TOO_MANY_FILES'; end if;

  for v_f in select value from jsonb_array_elements(p_files) loop
    v_path := coalesce(v_f ->> 'path', '');
    begin
      v_task := (v_f ->> 'task_id')::uuid;
    exception when others then
      raise exception 'AWJ_INVALID_TASK';
    end;
    if not exists (select 1 from public.tasks where id = v_task and assignment_id = p_assignment) then
      raise exception 'AWJ_INVALID_TASK';
    end if;
    -- own fresh upload, or a file of an earlier version of the same owner (as in submit_assignment)
    if not (
      v_path ~ ('^' || auth.uid()::text || '/' || p_assignment::text || '/[^/]+$')
      or exists (
        select 1 from public.submission_files sf join public.submissions s on s.id = sf.submission_id
        where sf.path = v_path and s.assignment_id = p_assignment
          and (s.owner_student = v_student or s.owner_group = v_group)
      )
    ) then
      raise exception 'AWJ_INVALID_FILE';
    end if;
    select lower(coalesce(o.metadata ->> 'mimetype', '')) into v_mime from storage.objects o
     where o.bucket_id = 'submission-files' and o.name = v_path;
    if not found then raise exception 'AWJ_INVALID_FILE'; end if;
    v_kind := case
      when v_mime like 'image/%' then 'image'
      when v_mime = 'application/pdf' then 'pdf'
      when v_mime in ('application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') then 'word'
      when v_mime in ('application/vnd.ms-powerpoint', 'application/vnd.openxmlformats-officedocument.presentationml.presentation') then 'powerpoint'
      when v_mime in ('video/mp4', 'video/quicktime') then 'video'
    end;
    v_words := coalesce(
      public.word_count(nullif(left(v_f ->> 'extracted_text', 200000), '')),
      0);
    if v_words = 0 then
      select public.word_count(sf.extracted_text) into v_words from public.submission_files sf
       where sf.path = v_path and sf.extracted_text is not null limit 1;
    end if;
    v_files := v_files || jsonb_build_object(
      'task_id', v_task, 'kind', v_kind, 'name', left(btrim(coalesce(v_f ->> 'file_name', '')), 200),
      'words', coalesce(v_words, 0),
      'unreadable', v_kind in ('pdf', 'word') and coalesce(
        case when v_f ->> 'unreadable' in ('true', 'false') then (v_f ->> 'unreadable')::boolean end,
        (select sf.unreadable from public.submission_files sf where sf.path = v_path limit 1),
        false));
  end loop;

  for v_q in select id, position from public.understanding_questions where assignment_id = p_assignment order by position loop
    select btrim(coalesce(e ->> 'answer', '')) into v_answer
    from jsonb_array_elements(case when jsonb_typeof(p_answers) = 'array' then p_answers else '[]'::jsonb end) e
    where e ->> 'question_id' = v_q.id::text
    limit 1;
    v_answers := v_answers || jsonb_build_object('position', v_q.position, 'answer', left(coalesce(v_answer, ''), 3000));
  end loop;

  return public.check_report(p_assignment, v_files, v_answers, '{}', v_late)
         || jsonb_build_object('due_at', v_due, 'late', v_late, 'allow_late', v_a.allow_late);
end $$;

-- ---------------------------------------------------------------- submit: saves the report (+ unreadable flag, confirmations)

drop function public.submit_assignment(uuid, jsonb, jsonb);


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
  v_item     jsonb;
  v_ck       text;
  v_val      text;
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
  -- checklist: a plain string = 'confirm' item (older clients); objects carry kind + value.
  -- Non-confirm items get a generated text (shown in the assignment's "شروط الفحص" list).
  v_pos := 0;
  for v_item in select value from jsonb_array_elements(coalesce(p_data -> 'checklist', '[]'::jsonb)) loop
    v_pos := v_pos + 1;
    if v_pos > 10 then raise exception 'AWJ_TOO_MANY_CHECKS'; end if;
    if jsonb_typeof(v_item) = 'string' then
      v_ck := 'confirm'; v_val := null; v_text := btrim(v_item #>> '{}');
    elsif jsonb_typeof(v_item) = 'object' then
      v_ck := coalesce(v_item ->> 'kind', 'confirm');
      v_val := nullif(btrim(coalesce(v_item ->> 'value', '')), '');
      v_text := btrim(coalesce(v_item ->> 'text', ''));
    else
      raise exception 'AWJ_INVALID_CHECK';
    end if;
    if v_ck = 'confirm' then
      v_val := null;
      if char_length(v_text) not between 2 and 200 then raise exception 'AWJ_INVALID_CHECK'; end if;
    elsif v_ck = 'min_files' then
      if coalesce(v_val, '') !~ '^[0-9]{1,2}$' or v_val::integer not between 1 and 30 then raise exception 'AWJ_INVALID_CHECK'; end if;
      v_val := v_val::integer::text;
      v_text := 'عدد الملفات: ' || v_val || ' على الأقل';
    elsif v_ck = 'file_type' then
      if coalesce(v_val, '') not in ('pdf', 'word', 'image', 'powerpoint', 'video') then raise exception 'AWJ_INVALID_CHECK'; end if;
      v_text := case v_val when 'pdf' then 'ملف PDF واحد على الأقل' when 'word' then 'ملف Word واحد على الأقل'
                           when 'image' then 'صورة واحدة على الأقل' when 'powerpoint' then 'ملف PowerPoint واحد على الأقل'
                           else 'فيديو واحد على الأقل' end;
    elsif v_ck = 'min_words' then
      if coalesce(v_val, '') !~ '^[0-9]{1,5}$' or v_val::integer not between 1 and 20000 then raise exception 'AWJ_INVALID_CHECK'; end if;
      v_val := v_val::integer::text;
      v_text := 'عدد الكلمات في ملفات PDF/Word: ' || v_val || ' على الأقل';
    else
      raise exception 'AWJ_INVALID_CHECK';
    end if;
    insert into public.checklist_items (assignment_id, position, text, kind, value) values (p_id, v_pos, v_text, v_ck, v_val);
  end loop;

  if p_publish and not v_pub then
    update public.assignments set status = 'published', published_at = now() where id = p_id;
  end if;
  return p_id;
end $$;

create or replace function public.submit_assignment(p_assignment uuid, p_files jsonb, p_answers jsonb default '[]'::jsonb,
                                                    p_confirmed integer[] default null)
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
  v_prev    jsonb;
  v_conf    integer[];
  v_unread  boolean;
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

  -- confirmations ("بند تأكيد"): given by the pre-submit check, else (QR) kept from the previous version
  select check_report into v_prev from public.submissions
  where assignment_id = p_assignment and is_latest and (owner_student = v_student or owner_group = v_group);
  v_conf := coalesce(p_confirmed,
                     array(select x::integer from jsonb_array_elements_text(coalesce(v_prev -> 'confirmed', '[]'::jsonb)) x));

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

    -- "this file does not open" (PDF/Word the browser could not read); a reused file keeps its flag
    v_unread := v_kind in ('pdf', 'word') and coalesce(
      case when v_f ->> 'unreadable' in ('true', 'false') then (v_f ->> 'unreadable')::boolean end,
      (select sf.unreadable from public.submission_files sf where sf.path = v_path and sf.submission_id <> v_sub limit 1),
      false);

    -- a reused file keeps the text extracted when it was first submitted
    insert into public.submission_files (submission_id, task_id, position, path, file_name, mime, kind, size_bytes, sha256, unreadable, extracted_text)
    values (v_sub, v_task, v_pos, v_path, v_name, v_mime, v_kind, v_size, v_sha, v_unread,
            coalesce(nullif(left(v_f ->> 'extracted_text', 200000), ''),
                     (select sf.extracted_text from public.submission_files sf
                       where sf.path = v_path and sf.submission_id <> v_sub and sf.extracted_text is not null limit 1)));
  end loop;

  -- pre-submit check, saved with the version (official work only)
  if v_a.kind = 'official' then perform public.refresh_check_report(v_sub, v_conf); end if;

  return jsonb_build_object('id', v_sub, 'version', v_version, 'is_late', v_late);
end $$;

-- ---------------------------------------------------------------- reading: the report with every version

create or replace function public.assignment_submissions(p_assignment uuid)
returns jsonb language sql stable security definer set search_path = ''
as $$
  select coalesce(jsonb_agg(x order by x ->> 'submitted_at' desc), '[]'::jsonb) from (
    select jsonb_build_object(
      'id', s.id, 'version', s.version, 'is_latest', s.is_latest, 'is_late', s.is_late,
      'submitted_at', s.submitted_at, 'submitted_by', s.submitted_by,
      'submitter_name', p.full_name, 'owner_student', s.owner_student, 'owner_group', s.owner_group,
      'answers', s.answers, 'source', s.source, 'note', s.note, 'check_report', s.check_report,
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
-- ---------------------------------------------------------------- demo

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
  v_owner   uuid;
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

  -- 7. pre-submit check: two extra conditions on the individual assignment + a saved report on every
  --    official submission (يزن confirmed nothing, idx 9 skipped the dish photo; the rest confirmed all)
  insert into public.checklist_items (assignment_id, position, text, kind, value) values
    (v_a1, 3, 'أضفت صورة الطبق النهائي', 'confirm', null),
    (v_a1, 4, 'ملف PDF واحد على الأقل', 'file_type', 'pdf');
  for v_sub, v_owner in
    select s.id, s.owner_student from public.submissions s join public.assignments a on a.id = s.assignment_id
    where a.class_id = v_class and a.kind = 'official'
  loop
    perform public.refresh_check_report(v_sub, case when v_owner = v_yazan then '{}'::integer[]
                                                    when v_owner = v_st[9] then '{1,2}'::integer[]
                                                    else '{1,2,3}'::integer[] end);
  end loop;

  -- 8. landing snapshot again (now with "waiting for grading" counts)
  update public.demo_snapshot
     set data = jsonb_build_object('class_name', 'الحادي عشر — ضيافة', 'radar', public.radar_for(v_class), 'recent', public.recent_for(v_class, 6)),
         created_at = v_now
   where id = 1;

  return v_r || jsonb_build_object('feedback', (select count(*) from public.feedback f where f.assignment_id = v_a1),
                                   'storage_files_deleted', v_files);
end $$;revoke all on function public.reset_demo() from public, anon, authenticated;

-- ---------------------------------------------------------------- grants

revoke all on function public.word_count(text), public.check_report(uuid, jsonb, jsonb, integer[], boolean),
  public.refresh_check_report(uuid, integer[]), public.precheck_submission(uuid, jsonb, jsonb),
  public.submit_assignment(uuid, jsonb, jsonb, integer[]), public.save_assignment(uuid, uuid, jsonb, boolean)
  from public, anon, authenticated;
grant execute on function public.precheck_submission(uuid, jsonb, jsonb), public.submit_assignment(uuid, jsonb, jsonb, integer[]),
  public.save_assignment(uuid, uuid, jsonb, boolean) to authenticated;
