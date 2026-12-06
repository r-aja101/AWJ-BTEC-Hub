-- Allow the shared pre-submit check to validate official assignments and class activities.
-- Activities have one task and no questions/checklist, so they naturally receive task/files/due lines.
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
  if v_a.id is null or v_a.status <> 'published'
     or v_a.kind not in ('official', 'activity')
     or not public.in_class(v_a.class_id) then
    raise exception 'AWJ_FORBIDDEN';
  end if;
  if v_a.submission_mode = 'group' then
    select group_id into v_group
      from public.class_members
     where class_id = v_a.class_id and student_id = auth.uid();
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
        select 1
          from public.submission_files sf
          join public.submissions s on s.id = sf.submission_id
         where sf.path = v_path
           and s.assignment_id = p_assignment
           and (s.owner_student = v_student or s.owner_group = v_group)
      )
    ) then
      raise exception 'AWJ_INVALID_FILE';
    end if;
    select lower(coalesce(o.metadata ->> 'mimetype', ''))
      into v_mime
      from storage.objects o
     where o.bucket_id = 'submission-files' and o.name = v_path;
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
      select public.word_count(sf.extracted_text)
        into v_words
        from public.submission_files sf
       where sf.path = v_path and sf.extracted_text is not null
       limit 1;
    end if;
    v_files := v_files || jsonb_build_object(
      'task_id', v_task,
      'kind', v_kind,
      'name', left(btrim(coalesce(v_f ->> 'file_name', '')), 200),
      'words', coalesce(v_words, 0),
      'unreadable', v_kind in ('pdf', 'word') and coalesce(
        case when v_f ->> 'unreadable' in ('true', 'false') then (v_f ->> 'unreadable')::boolean end,
        (select sf.unreadable from public.submission_files sf where sf.path = v_path limit 1),
        false
      )
    );
  end loop;

  for v_q in
    select id, position
      from public.understanding_questions
     where assignment_id = p_assignment
     order by position
  loop
    select btrim(coalesce(e ->> 'answer', ''))
      into v_answer
      from jsonb_array_elements(
        case when jsonb_typeof(p_answers) = 'array' then p_answers else '[]'::jsonb end
      ) e
     where e ->> 'question_id' = v_q.id::text
     limit 1;
    v_answers := v_answers || jsonb_build_object(
      'position', v_q.position,
      'answer', left(coalesce(v_answer, ''), 3000)
    );
  end loop;

  return public.check_report(p_assignment, v_files, v_answers, '{}', v_late)
         || jsonb_build_object('due_at', v_due, 'late', v_late, 'allow_late', v_a.allow_late);
end
$$;

revoke all on function public.precheck_submission(uuid, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.precheck_submission(uuid, jsonb, jsonb) to authenticated;
