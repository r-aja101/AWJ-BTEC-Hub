-- Store one uploaded file as covering every task, with an explicit student confirmation.
alter table public.submissions
  add column comprehensive_file_confirmed boolean not null default false;

alter table public.submission_files
  add column covers_all_tasks boolean not null default false;

create or replace function public.flag_comprehensive_submission_file()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.covers_all_tasks := coalesce(current_setting('awj.comprehensive_file', true), 'off') = 'on';
  return new;
end
$$;

revoke all on function public.flag_comprehensive_submission_file() from public, anon, authenticated;
drop trigger if exists submission_files_comprehensive_scope on public.submission_files;
create trigger submission_files_comprehensive_scope
before insert on public.submission_files
for each row execute function public.flag_comprehensive_submission_file();

-- Extend the RPC with the student's explicit all-tasks confirmation.
drop function public.submit_assignment(uuid, jsonb, jsonb, integer[], boolean);
create function public.submit_assignment(
  p_assignment uuid,
  p_files jsonb,
  p_answers jsonb default '[]'::jsonb,
  p_confirmed integer[] default null,
  p_declared boolean default false,
  p_comprehensive_file boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_result jsonb;
  v_submission uuid;
  v_first_task uuid;
begin
  perform set_config('awj.defer_similarity', 'on', true);
  if coalesce(p_declared, false) then
    perform set_config('awj.declared', 'on', true);
  end if;
  perform set_config('awj.comprehensive_file', case when p_comprehensive_file then 'on' else 'off' end, true);

  if p_comprehensive_file then
    if jsonb_typeof(p_files) is distinct from 'array' or jsonb_array_length(p_files) <> 1 then
      raise exception 'AWJ_INVALID_FILE';
    end if;
    if not exists (select 1 from public.assignments where id = p_assignment and kind = 'official') then
      raise exception 'AWJ_INVALID_FILE';
    end if;
    if (select count(*) from public.tasks where assignment_id = p_assignment) < 2 then
      raise exception 'AWJ_INVALID_TASK';
    end if;
    select id into v_first_task
      from public.tasks
     where assignment_id = p_assignment
     order by position
     limit 1;
    if v_first_task is null or (p_files -> 0 ->> 'task_id') is distinct from v_first_task::text then
      raise exception 'AWJ_INVALID_TASK';
    end if;
  end if;

  v_result := public.submit_assignment_base(p_assignment, p_files, p_answers, p_confirmed);
  v_submission := nullif(v_result ->> 'id', '')::uuid;
  update public.submissions s
     set similarity_status = 'pending',
         comprehensive_file_confirmed = p_comprehensive_file
    from public.assignments a
   where s.id = v_submission and a.id = s.assignment_id and a.kind = 'official';
  perform set_config('awj.comprehensive_file', 'off', true);
  return v_result;
end
$$;
revoke all on function public.submit_assignment(uuid, jsonb, jsonb, integer[], boolean, boolean) from public, anon, authenticated;
grant execute on function public.submit_assignment(uuid, jsonb, jsonb, integer[], boolean, boolean) to authenticated;

-- Task checks see the shared file once per task; assignment-wide file counts see it once total.
create or replace function public.check_report(
  p_assignment uuid,
  p_files jsonb,
  p_answers jsonb,
  p_confirmed integer[],
  p_late boolean
)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  v_items jsonb := '[]'::jsonb;
  v_r record;
  v_n integer;
  v_ok boolean;
  v_conf integer[] := '{}';
begin
  p_files := coalesce(p_files, '[]'::jsonb);
  p_answers := coalesce(p_answers, '[]'::jsonb);

  for v_r in select id, letter from public.tasks where assignment_id = p_assignment order by letter loop
    select count(*) into v_n
    from jsonb_array_elements(p_files) f
    where f ->> 'task_id' = v_r.id::text;
    v_items := v_items || jsonb_build_object('k', 'task', 'letter', v_r.letter, 'files', v_n, 'ok', v_n > 0);
  end loop;

  for v_r in select position from public.understanding_questions where assignment_id = p_assignment order by position loop
    select coalesce(max(public.word_count(e ->> 'answer')), 0) into v_n
    from jsonb_array_elements(p_answers) e where e ->> 'position' = v_r.position::text;
    v_items := v_items || jsonb_build_object('k', 'answer', 'position', v_r.position, 'words', v_n, 'ok', v_n >= 5);
  end loop;

  v_items := v_items || jsonb_build_object(
    'k', 'files',
    'broken', coalesce((
      select jsonb_agg(distinct f ->> 'name')
      from jsonb_array_elements(p_files) f
      where f ->> 'unreadable' = 'true'
    ), '[]'::jsonb),
    'ok', not exists (select 1 from jsonb_array_elements(p_files) f where f ->> 'unreadable' = 'true')
  );

  for v_r in select position, kind, value, text from public.checklist_items where assignment_id = p_assignment order by position loop
    v_n := case v_r.kind
      when 'confirm' then case when v_r.position = any(coalesce(p_confirmed, '{}')) then 1 else 0 end
      when 'min_files' then (
        select count(*) from jsonb_array_elements(p_files) f
        where not coalesce((f ->> 'shared_reference')::boolean, false)
      )::integer
      when 'file_type' then (
        select count(*) from jsonb_array_elements(p_files) f
        where f ->> 'kind' = v_r.value
          and not coalesce((f ->> 'shared_reference')::boolean, false)
      )::integer
      when 'min_words' then (
        select coalesce(sum((f ->> 'words')::integer), 0)
        from jsonb_array_elements(p_files) f
        where f ->> 'kind' in ('pdf', 'word')
          and not coalesce((f ->> 'shared_reference')::boolean, false)
      )::integer
    end;
    v_ok := case v_r.kind when 'confirm' then v_n = 1 when 'file_type' then v_n >= 1 else v_n >= v_r.value::integer end;
    if v_r.kind = 'confirm' and v_ok then v_conf := v_conf || v_r.position; end if;
    v_items := v_items || jsonb_build_object('k', 'rule', 'position', v_r.position, 'type', v_r.kind, 'value', v_r.value,
                                             'text', v_r.text, 'actual', v_n, 'ok', v_ok);
  end loop;

  v_items := v_items || jsonb_build_object('k', 'due', 'ok', not coalesce(p_late, false));
  return jsonb_build_object(
    'ok', not exists (select 1 from jsonb_array_elements(v_items) i where i ->> 'ok' = 'false'),
    'items', v_items,
    'confirmed', to_jsonb(v_conf)
  );
end
$$;

create or replace function public.refresh_check_report(p_submission uuid, p_confirmed integer[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.submissions;
begin
  select * into v from public.submissions where id = p_submission;
  if v.id is null then return; end if;
  update public.submissions
     set check_report = public.check_report(
       v.assignment_id,
       (
         select coalesce(jsonb_agg(jsonb_build_object(
           'task_id', t.id,
           'kind', f.kind,
           'name', f.file_name,
           'words', public.word_count(f.extracted_text),
           'unreadable', f.unreadable,
           'shared_reference', f.covers_all_tasks and t.id <> f.task_id
         ) order by t.letter, f.position), '[]'::jsonb)
         from public.submission_files f
         join public.tasks t on t.assignment_id = v.assignment_id
           and (t.id = f.task_id or f.covers_all_tasks)
         where f.submission_id = v.id
       ),
       v.answers,
       p_confirmed,
       v.is_late
     )
   where id = v.id;
end
$$;

-- Keep the lightweight pre-submit report aligned with the saved report.
create or replace function public.precheck_submission(
  p_assignment uuid,
  p_files jsonb,
  p_answers jsonb default '[]'::jsonb
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_a public.assignments;
  v_group uuid;
  v_student uuid;
  v_due timestamptz;
  v_late boolean;
  v_f jsonb;
  v_q record;
  v_answers jsonb := '[]'::jsonb;
  v_files jsonb := '[]'::jsonb;
  v_answer text;
  v_path text;
  v_task uuid;
  v_mime text;
  v_kind text;
  v_words integer;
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
    select lower(coalesce(o.metadata ->> 'mimetype', '')) into v_mime
    from storage.objects o where o.bucket_id = 'submission-files' and o.name = v_path;
    if not found then raise exception 'AWJ_INVALID_FILE'; end if;
    v_kind := case
      when v_mime like 'image/%' then 'image'
      when v_mime = 'application/pdf' then 'pdf'
      when v_mime in ('application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') then 'word'
      when v_mime in ('application/vnd.ms-powerpoint', 'application/vnd.openxmlformats-officedocument.presentationml.presentation') then 'powerpoint'
      when v_mime in ('video/mp4', 'video/quicktime') then 'video'
    end;
    v_words := coalesce(public.word_count(nullif(left(v_f ->> 'extracted_text', 200000), '')), 0);
    if v_words = 0 then
      select public.word_count(sf.extracted_text) into v_words
      from public.submission_files sf where sf.path = v_path and sf.extracted_text is not null limit 1;
    end if;
    v_files := v_files || jsonb_build_object(
      'task_id', v_task,
      'kind', v_kind,
      'name', left(btrim(coalesce(v_f ->> 'file_name', '')), 200),
      'words', coalesce(v_words, 0),
      'shared_reference', coalesce((v_f ->> 'shared_reference')::boolean, false),
      'unreadable', v_kind in ('pdf', 'word') and coalesce(
        case when v_f ->> 'unreadable' in ('true', 'false') then (v_f ->> 'unreadable')::boolean end,
        (select sf.unreadable from public.submission_files sf where sf.path = v_path limit 1),
        false
      )
    );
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
end
$$;

create or replace function public.assignment_submissions(p_assignment uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(x order by x ->> 'submitted_at' desc), '[]'::jsonb)
  from (
    select jsonb_build_object(
      'id', s.id,
      'version', s.version,
      'is_latest', s.is_latest,
      'is_late', s.is_late,
      'submitted_at', s.submitted_at,
      'submitted_by', s.submitted_by,
      'submitter_name', p.full_name,
      'owner_student', s.owner_student,
      'owner_group', s.owner_group,
      'answers', s.answers,
      'source', s.source,
      'note', s.note,
      'check_report', s.check_report,
      'comprehensive_file_confirmed', s.comprehensive_file_confirmed,
      'review', (
        select jsonb_build_object('ok', r.ok, 'comment', r.comment, 'updated_at', r.updated_at)
        from public.activity_reviews r where r.submission_id = s.id
      ),
      'files', coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', f.id,
          'task_id', f.task_id,
          'path', f.path,
          'file_name', f.file_name,
          'mime', f.mime,
          'kind', f.kind,
          'size_bytes', f.size_bytes,
          'sha256', f.sha256,
          'covers_all_tasks', f.covers_all_tasks
        ) order by f.position)
        from public.submission_files f where f.submission_id = s.id
      ), '[]'::jsonb)
    ) as x
    from public.submissions s
    join public.profiles p on p.id = s.submitted_by
    where s.assignment_id = p_assignment and public.can_see_submission(s.id)
  ) t
$$;
revoke all on function public.assignment_submissions(uuid) from public, anon;
grant execute on function public.assignment_submissions(uuid) to authenticated;

create or replace function public.iv_sample_view(p_submission uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_s public.submissions;
begin
  if not public.can_read_sample(p_submission) then raise exception 'AWJ_FORBIDDEN'; end if;
  select * into v_s from public.submissions where id = p_submission;
  return jsonb_build_object(
    'item', public.iv_item(p_submission),
    'can_decide', public.can_verify_submission(p_submission),
    'assignment', public.iv_assignment_view_base(v_s.assignment_id),
    'submitted_at', v_s.submitted_at,
    'is_late', v_s.is_late,
    'declared_at', v_s.declared_at,
    'comprehensive_file_confirmed', v_s.comprehensive_file_confirmed,
    'source', v_s.source,
    'submitter', (select full_name from public.profiles where id = v_s.submitted_by),
    'answers', v_s.answers,
    'files', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', f.id,
        'path', f.path,
        'file_name', f.file_name,
        'mime', f.mime,
        'kind', f.kind,
        'size_bytes', f.size_bytes,
        'task', t.letter,
        'covers_all_tasks', f.covers_all_tasks
      ) order by t.letter, f.position)
      from public.submission_files f
      join public.tasks t on t.id = f.task_id
      where f.submission_id = p_submission
    ), '[]'::jsonb),
    'students', coalesce((
      select jsonb_agg(jsonb_build_object(
        'student_id', m.id,
        'name', m.full_name,
        'marks', public.effective_marks(p_submission, m.id),
        'feedback', (
          select jsonb_build_object(
            'grade', f.grade,
            'result', f.result,
            'body', f.body,
            'sent_at', f.sent_at,
            'teacher_declared_at', f.teacher_declared_at,
            'sent_by', sb.full_name
          )
          from public.feedback f
          left join public.profiles sb on sb.id = f.sent_by
          where f.submission_id = p_submission and f.student_id = m.id
        )
      ) order by m.full_name)
      from public.profiles m
      where (v_s.owner_student is not null and m.id = v_s.owner_student)
         or (v_s.owner_group is not null and m.id in (
           select cm.student_id from public.class_members cm where cm.group_id = v_s.owner_group
         ))
    ), '[]'::jsonb),
    'log', coalesce((
      select jsonb_agg(jsonb_build_object('action', l.action, 'note', l.note, 'at', l.at, 'actor', p.full_name) order by l.at)
      from public.iv_log l left join public.profiles p on p.id = l.actor where l.submission_id = p_submission
    ), '[]'::jsonb)
  );
end
$$;
