-- 026: Keep feedback and bulk-note writes small; notify and build IV samples afterward.
create table public.feedback_effect_jobs (
  submission_id uuid not null,
  student_id uuid not null,
  assignment_id uuid not null,
  notification_body text,
  queued_at timestamptz not null default now(),
  notified_at timestamptz,
  samples_processed_at timestamptz,
  primary key (submission_id, student_id),
  foreign key (submission_id, student_id)
    references public.feedback (submission_id, student_id) on delete cascade
);
create index feedback_effect_jobs_pending_idx
  on public.feedback_effect_jobs (queued_at)
  where notified_at is null or samples_processed_at is null;
alter table public.feedback_effect_jobs enable row level security;
revoke all on public.feedback_effect_jobs from public, anon, authenticated;

-- Sending feedback only upserts the grade/body snapshot. The trigger below queues the side effects.
create or replace function public.apply_feedback(p_submission uuid, p_by uuid, p_body text, p_extra jsonb, p_at timestamptz)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_s     public.submissions;
  v_ids   uuid[] := public.submission_recipients(p_submission);
  v_id    uuid;
  v_marks jsonb;
  v_grade text;
  v_res   public.feedback_result;
  v_body  text;
  v_out   jsonb := '[]'::jsonb;
begin
  select * into v_s from public.submissions where id = p_submission;
  if cardinality(v_ids) = 0 then raise exception 'AWJ_EMPTY_GROUP'; end if;
  foreach v_id in array v_ids loop
    v_marks := public.effective_marks(p_submission, v_id);
    if not exists (select 1 from jsonb_array_elements(v_marks) x where x ->> 'verdict' is not null) then
      raise exception 'AWJ_UNMARKED';
    end if;
    v_grade := public.btec_grade(v_marks);
    v_res := case when exists (select 1 from jsonb_array_elements(v_marks) x where x ->> 'verdict' in ('partial', 'not_met'))
                  then 'needs_revision' else 'graded' end;
    v_body := btrim(coalesce(p_body, ''));
    if jsonb_typeof(p_extra) = 'object' and nullif(btrim(coalesce(p_extra ->> v_id::text, '')), '') is not null then
      v_body := v_body || E'\n\n' || btrim(p_extra ->> v_id::text);
    end if;
    if char_length(v_body) not between 1 and 6000 then raise exception 'AWJ_INVALID_FEEDBACK'; end if;

    insert into public.feedback (submission_id, student_id, assignment_id, grade, result, marks, body, sent_by, sent_at)
    values (p_submission, v_id, v_s.assignment_id, v_grade, v_res, v_marks, v_body, p_by, p_at)
    on conflict (submission_id, student_id) do update
      set grade = excluded.grade, result = excluded.result, marks = excluded.marks, body = excluded.body,
          sent_by = excluded.sent_by, sent_at = excluded.sent_at;

    v_out := v_out || jsonb_build_object('student_id', v_id, 'grade', v_grade, 'result', v_res);
  end loop;
  return v_out;
end $$;
revoke all on function public.apply_feedback(uuid, uuid, text, jsonb, timestamptz) from public, anon, authenticated;

-- The declared send contract remains: p_submission uuid, p_body text, p_extra jsonb, p_declared boolean.
create or replace function public.send_feedback(
  p_submission uuid,
  p_body text,
  p_extra jsonb default '{}'::jsonb,
  p_declared boolean default false
)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v   public.submissions := public.grading_target(p_submission);
  v_r jsonb;
begin
  if not coalesce(p_declared, false) then raise exception 'AWJ_DECLARATION_REQUIRED'; end if;
  if char_length(btrim(coalesce(p_body, ''))) not between 1 and 5000 then raise exception 'AWJ_INVALID_FEEDBACK'; end if;
  perform set_config('awj.feedback_effect_action', 'send', true);
  v_r := public.apply_feedback(v.id, auth.uid(), p_body, coalesce(p_extra, '{}'::jsonb), now());
  update public.feedback set teacher_declared_at = now() where submission_id = v.id;
  return v_r;
end $$;
revoke all on function public.send_feedback(uuid, text, jsonb, boolean) from public, anon, authenticated;
grant execute on function public.send_feedback(uuid, text, jsonb, boolean) to authenticated;

-- The feedback trigger stores a tiny outbox row during the main write. It runs the existing sample
-- selection only when process_feedback_effects sets the transaction-local action to 'process'.
create or replace function public.feedback_iv_sample()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  v_a      uuid := new.assignment_id;
  v_kind   text;
  v_action text := current_setting('awj.feedback_effect_action', true);
  v_note   text;
begin
  if v_action is distinct from 'process' then
    v_note := case when v_action = 'bulk_note' then nullif(current_setting('awj.feedback_effect_note', true), '') end;
    insert into public.feedback_effect_jobs (
      submission_id, student_id, assignment_id, notification_body, queued_at, notified_at, samples_processed_at
    ) values (
      new.submission_id, new.student_id, new.assignment_id, v_note, now(), null, null
    )
    on conflict (submission_id, student_id) do update
      set assignment_id = excluded.assignment_id,
          notification_body = coalesce(excluded.notification_body, public.feedback_effect_jobs.notification_body),
          queued_at = excluded.queued_at,
          notified_at = null,
          samples_processed_at = null;
    return null;
  end if;

  select kind into v_kind from public.assignments where id = v_a;
  if v_kind is distinct from 'official' then return null; end if;
  -- Any re-grade of a decided sample item sends it back to the verifier.
  update public.iv_samples set status = 'open', decided_by = null, decided_at = null
  where submission_id = new.submission_id and status <> 'open';
  if found then
    update public.assignments set grades_approved_at = null where id = v_a;
    insert into public.iv_log (school_id, assignment_id, submission_id, actor, action)
    select school_id, v_a, new.submission_id, auth.uid(), 'regraded'
    from public.iv_samples where submission_id = new.submission_id;
  end if;
  if exists (select 1 from public.iv_samples where assignment_id = v_a) then
    if exists (select 1 from public.submissions where id = new.submission_id and is_resubmission)
       and not exists (select 1 from public.iv_samples where submission_id = new.submission_id) then
      insert into public.iv_samples (submission_id, assignment_id, school_id, reasons)
      select new.submission_id, v_a, c.school_id, array['resubmission']
      from public.assignments a join public.classes c on c.id = a.class_id where a.id = v_a;
      update public.assignments set grades_approved_at = null where id = v_a;
      perform public.iv_distribute(v_a, auth.uid());
    end if;
  elsif not exists (
    select 1 from public.submissions s
    where s.assignment_id = v_a and s.is_latest
      and not exists (select 1 from public.feedback f where f.submission_id = s.id)
  ) then
    perform public.build_sample(v_a, auth.uid());
  end if;
  return null;
end $$;

-- "Same note for several": save notes and feedback bodies now; queued notifications/samples are separate.
create or replace function public.add_note_to_many(p_submissions uuid[], p_note text)
returns integer language plpgsql security definer set search_path = ''
as $$
declare
  v_note text := btrim(coalesce(p_note, ''));
  v_id   uuid;
  v      public.submissions;
  v_n    integer := 0;
begin
  if char_length(v_note) not between 1 and 500 then raise exception 'AWJ_INVALID_NOTE'; end if;
  if coalesce(cardinality(p_submissions), 0) not between 1 and 200 then raise exception 'AWJ_INVALID_TARGET'; end if;
  foreach v_id in array p_submissions loop
    perform public.grading_target(v_id);
  end loop;
  perform set_config('awj.feedback_effect_action', 'bulk_note', true);
  perform set_config('awj.feedback_effect_note', v_note, true);
  foreach v_id in array (select array_agg(distinct x) from unnest(p_submissions) x) loop
    select * into v from public.submissions where id = v_id;
    insert into public.submission_reviews (submission_id, notes) values (v_id, array[v_note])
    on conflict (submission_id) do update set notes = public.submission_reviews.notes || v_note, updated_at = now();
    if exists (select 1 from public.feedback where submission_id = v_id) then
      if exists (select 1 from public.feedback where submission_id = v_id and char_length(body) + char_length(v_note) + 2 > 6000) then
        raise exception 'AWJ_INVALID_FEEDBACK';
      end if;
      update public.feedback set body = body || E'\n\n' || v_note where submission_id = v_id;
    end if;
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;
revoke all on function public.add_note_to_many(uuid[], text) from public, anon, authenticated;
grant execute on function public.add_note_to_many(uuid[], text) to authenticated;

-- Student notifications commit separately from the slower internal sample computation.
create or replace function public.process_feedback_effects(p_submissions uuid[])
returns integer language plpgsql security definer set search_path = ''
as $$
declare
  v_job public.feedback_effect_jobs;
  v_n integer := 0;
begin
  if not coalesce(public.my_role() = 'teacher', false) then raise exception 'AWJ_FORBIDDEN'; end if;
  if coalesce(cardinality(p_submissions), 0) not between 1 and 200 then raise exception 'AWJ_INVALID_TARGET'; end if;
  if exists (
    select 1
    from unnest(p_submissions) as u(submission_id)
    where not exists (
      select 1 from public.submissions s
      join public.assignments a on a.id = s.assignment_id
      where s.id = u.submission_id and public.teaches_class(a.class_id)
    )
  ) then raise exception 'AWJ_FORBIDDEN'; end if;

  for v_job in
    select j.* from public.feedback_effect_jobs j
    where j.submission_id = any(p_submissions) and j.notified_at is null
    order by j.queued_at
    for update skip locked
  loop
    insert into public.notifications (recipient_id, kind, assignment_id, body, created_by, created_at)
    select f.student_id, 'feedback', f.assignment_id, v_job.notification_body, f.sent_by, now()
    from public.feedback f
    where f.submission_id = v_job.submission_id and f.student_id = v_job.student_id;

    update public.feedback_effect_jobs
      set notified_at = now()
      where submission_id = v_job.submission_id and student_id = v_job.student_id;
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;
revoke all on function public.process_feedback_effects(uuid[]) from public, anon, authenticated;
grant execute on function public.process_feedback_effects(uuid[]) to authenticated;

create or replace function public.process_feedback_samples(p_submissions uuid[])
returns integer language plpgsql security definer set search_path = ''
as $$
declare
  v_job public.feedback_effect_jobs;
  v_n integer := 0;
begin
  if not coalesce(public.my_role() = 'teacher', false) then raise exception 'AWJ_FORBIDDEN'; end if;
  if coalesce(cardinality(p_submissions), 0) not between 1 and 200 then raise exception 'AWJ_INVALID_TARGET'; end if;
  if exists (
    select 1
    from unnest(p_submissions) as u(submission_id)
    where not exists (
      select 1 from public.submissions s
      join public.assignments a on a.id = s.assignment_id
      where s.id = u.submission_id and public.teaches_class(a.class_id)
    )
  ) then raise exception 'AWJ_FORBIDDEN'; end if;

  perform set_config('awj.feedback_effect_action', 'process', true);
  for v_job in
    select j.* from public.feedback_effect_jobs j
    where j.submission_id = any(p_submissions) and j.samples_processed_at is null
    order by j.queued_at
    for update skip locked
  loop
    update public.feedback
      set body = body
      where submission_id = v_job.submission_id and student_id = v_job.student_id;

    update public.feedback_effect_jobs
      set samples_processed_at = now()
      where submission_id = v_job.submission_id and student_id = v_job.student_id;
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;
revoke all on function public.process_feedback_samples(uuid[]) from public, anon, authenticated;
grant execute on function public.process_feedback_samples(uuid[]) to authenticated;
