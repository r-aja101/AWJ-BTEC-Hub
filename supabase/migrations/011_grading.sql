-- 011: fast grading + auto feedback (milestones 6 + 7), demo storage cleanup.
--
-- * criterion_marks: the teacher's verdict per criterion of a submission (✅ met / ⚠️ partial /
--   ❌ not_met + optional note). student_id NULL = the whole submission (the group in group
--   mode); student_id set = override for ONE group member.
-- * submission_reviews: bank comments picked for a submission + "same note for several students".
-- * feedback: what was SENT, one row per student (group: one per member), with a snapshot of
--   the verdicts, the BTEC grade (U/P/M/D) and the result (graded / needs_revision).
--   Students read only their own rows, and only through my_results().
-- * comment_bank: per-teacher reusable comments (8 defaults on first use).
-- * BTEC grade: U unless all P met; P unless all M met; M unless all D met; else D.
--   Unmarked criteria count as "not achieved" for the grade but do not trigger "needs revision";
--   only ⚠️ / ❌ do.
-- * Grading targets the latest version only; marks can change after sending (resend = update).
-- * Radar: waiting_grade = latest submission without sent feedback.
-- * reset_demo(): also deletes Storage files uploaded by demo accounts (Storage API through
--   pg_net, keys in Vault set by the reset-demo script), and seeds 8 sent feedbacks + a bank.

create extension if not exists pg_net;

alter type public.notification_kind add value if not exists 'feedback';

create type public.mark_verdict as enum ('met', 'partial', 'not_met');
create type public.feedback_result as enum ('graded', 'needs_revision');

-- ---------------------------------------------------------------- tables

create table public.criterion_marks (
  id            uuid primary key default gen_random_uuid(),
  submission_id uuid not null references public.submissions (id) on delete cascade,
  criterion_id  uuid not null references public.criteria (id) on delete cascade,
  student_id    uuid references public.profiles (id) on delete cascade,
  verdict       public.mark_verdict not null,
  note          text check (note is null or char_length(note) between 1 and 500),
  updated_by    uuid not null references public.profiles (id) on delete cascade,
  updated_at    timestamptz not null default now()
);
create unique index criterion_marks_base on public.criterion_marks (submission_id, criterion_id) where student_id is null;
create unique index criterion_marks_override on public.criterion_marks (submission_id, criterion_id, student_id) where student_id is not null;

create table public.submission_reviews (
  submission_id uuid primary key references public.submissions (id) on delete cascade,
  comments      text[] not null default '{}',
  notes         text[] not null default '{}',
  updated_at    timestamptz not null default now()
);

create table public.feedback (
  submission_id uuid not null references public.submissions (id) on delete cascade,
  student_id    uuid not null references public.profiles (id) on delete cascade,
  assignment_id uuid not null references public.assignments (id) on delete cascade,
  grade         text not null check (grade in ('U', 'P', 'M', 'D')),
  result        public.feedback_result not null,
  marks         jsonb not null,
  body          text not null check (char_length(body) between 1 and 6000),
  sent_by       uuid not null references public.profiles (id) on delete cascade,
  sent_at       timestamptz not null default now(),
  primary key (submission_id, student_id)
);
create index feedback_student_idx on public.feedback (student_id, assignment_id, sent_at desc);
create index feedback_assignment_idx on public.feedback (assignment_id);

create table public.comment_bank (
  id         uuid primary key default gen_random_uuid(),
  teacher_id uuid not null references public.profiles (id) on delete cascade,
  text       text not null check (char_length(text) between 1 and 300),
  uses       integer not null default 0,
  created_at timestamptz not null default now(),
  unique (teacher_id, text)
);

-- All reads and writes go through the RPCs below.
alter table public.criterion_marks enable row level security;
alter table public.submission_reviews enable row level security;
alter table public.feedback enable row level security;
alter table public.comment_bank enable row level security;
revoke all on public.criterion_marks, public.submission_reviews, public.feedback, public.comment_bank from anon, authenticated;

-- ---------------------------------------------------------------- internals

-- The latest submission the caller may grade (teacher of the class).
create or replace function public.grading_target(p_submission uuid)
returns public.submissions language plpgsql stable security definer set search_path = ''
as $$
declare v public.submissions;
begin
  select s.* into v from public.submissions s join public.assignments a on a.id = s.assignment_id
   where s.id = p_submission and public.teaches_class(a.class_id);
  if v.id is null then raise exception 'AWJ_FORBIDDEN'; end if;
  if not v.is_latest then raise exception 'AWJ_NOT_LATEST'; end if;
  return v;
end $$;

-- Who receives feedback: the student, or the current members of the group.
create or replace function public.submission_recipients(p_submission uuid)
returns uuid[] language plpgsql stable security definer set search_path = ''
as $$
declare
  v public.submissions;
  v_ids uuid[];
begin
  select * into v from public.submissions where id = p_submission;
  if v.owner_student is not null then return array[v.owner_student]; end if;
  select coalesce(array_agg(m.student_id order by p.full_name), '{}') into v_ids
  from public.class_members m
  join public.groups g on g.id = m.group_id and g.class_id = m.class_id
  join public.profiles p on p.id = m.student_id
  where m.group_id = v.owner_group;
  return v_ids;
end $$;

-- Effective verdicts for one student (override, else the submission's verdict), in task/criterion order.
create or replace function public.effective_marks(p_submission uuid, p_student uuid)
returns jsonb language sql stable security definer set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'criterion_id', c.id, 'task', t.letter, 'code', c.code, 'level', c.level, 'verb', c.verb,
    'description', c.description,
    'verdict', coalesce(o.verdict, b.verdict),
    'note', case when o.id is not null then coalesce(o.note, b.note) else b.note end
  ) order by t.letter, c.position), '[]'::jsonb)
  from public.submissions s
  join public.tasks t on t.assignment_id = s.assignment_id
  join public.criteria c on c.task_id = t.id
  left join public.criterion_marks b on b.submission_id = s.id and b.criterion_id = c.id and b.student_id is null
  left join public.criterion_marks o on o.submission_id = s.id and o.criterion_id = c.id and o.student_id = p_student
  where s.id = p_submission
$$;

-- BTEC rule. Partial / not met / unmarked all count as "not achieved".
create or replace function public.btec_grade(p_marks jsonb)
returns text language sql immutable set search_path = ''
as $$
  with m as (
    select x ->> 'level' as level, coalesce(x ->> 'verdict' = 'met', false) as met
    from jsonb_array_elements(p_marks) x
  )
  select case
    when exists (select 1 from m where level = 'P' and not met) then 'U'
    when not exists (select 1 from m where level = 'M') or exists (select 1 from m where level = 'M' and not met) then 'P'
    when not exists (select 1 from m where level = 'D') or exists (select 1 from m where level = 'D' and not met) then 'M'
    else 'D'
  end
$$;

-- Writes (or rewrites) the sent feedback for every recipient + notifies them. No access check.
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

    insert into public.notifications (recipient_id, kind, assignment_id, body, created_by, created_at)
    values (v_id, 'feedback', v_s.assignment_id, null, p_by, p_at);

    v_out := v_out || jsonb_build_object('student_id', v_id, 'grade', v_grade, 'result', v_res);
  end loop;
  return v_out;
end $$;

revoke all on function public.grading_target(uuid), public.submission_recipients(uuid), public.effective_marks(uuid, uuid),
  public.btec_grade(jsonb), public.apply_feedback(uuid, uuid, text, jsonb, timestamptz) from public, anon, authenticated;

-- ---------------------------------------------------------------- teacher: read

-- Latest submission per owner with its grading state (queue + "صحّحت 4 من 18").
create or replace function public.grading_overview(p_assignment uuid)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare v_a public.assignments;
begin
  select * into v_a from public.assignments where id = p_assignment;
  if v_a.id is null or not public.teaches_class(v_a.class_id) then raise exception 'AWJ_FORBIDDEN'; end if;
  return coalesce((
    select jsonb_agg(x order by x ->> 'submitted_at', x ->> 'submission_id') from (
      select jsonb_build_object(
        'submission_id', s.id, 'owner_student', s.owner_student, 'owner_group', s.owner_group,
        'name', coalesce(p.full_name, g.name, '—'),
        'version', s.version, 'submitted_at', s.submitted_at, 'is_late', s.is_late,
        'marked', (select count(*) from public.criterion_marks cm where cm.submission_id = s.id and cm.student_id is null),
        'sent', exists (select 1 from public.feedback f where f.submission_id = s.id),
        'sent_at', (select max(f.sent_at) from public.feedback f where f.submission_id = s.id),
        'results', coalesce((select jsonb_agg(jsonb_build_object('student_id', f.student_id, 'grade', f.grade, 'result', f.result))
                             from public.feedback f where f.submission_id = s.id), '[]'::jsonb)
      ) as x
      from public.submissions s
      left join public.profiles p on p.id = s.owner_student
      left join public.groups g on g.id = s.owner_group
      where s.assignment_id = p_assignment and s.is_latest
    ) t
  ), '[]'::jsonb);
end $$;

-- Everything the grading screen needs for one submission.
create or replace function public.submission_grading(p_submission uuid)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare v public.submissions := public.grading_target(p_submission);
begin
  return jsonb_build_object(
    'submission_id', v.id,
    'recipients', coalesce((
      select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.full_name) order by r.ord)
      from unnest(public.submission_recipients(v.id)) with ordinality r(id, ord)
      join public.profiles p on p.id = r.id
    ), '[]'::jsonb),
    'marks', coalesce((
      select jsonb_agg(jsonb_build_object('criterion_id', m.criterion_id, 'student_id', m.student_id, 'verdict', m.verdict, 'note', m.note))
      from public.criterion_marks m where m.submission_id = v.id
    ), '[]'::jsonb),
    'comments', coalesce((select to_jsonb(r.comments) from public.submission_reviews r where r.submission_id = v.id), '[]'::jsonb),
    'notes', coalesce((select to_jsonb(r.notes) from public.submission_reviews r where r.submission_id = v.id), '[]'::jsonb),
    'feedback', coalesce((
      select jsonb_agg(jsonb_build_object('student_id', f.student_id, 'grade', f.grade, 'result', f.result, 'body', f.body, 'sent_at', f.sent_at))
      from public.feedback f where f.submission_id = v.id
    ), '[]'::jsonb)
  );
end $$;

-- ---------------------------------------------------------------- teacher: write

-- One verdict (null = clear). p_student = override for one group member.
create or replace function public.set_mark(p_submission uuid, p_criterion uuid, p_verdict text,
                                           p_note text default null, p_student uuid default null)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  v      public.submissions := public.grading_target(p_submission);
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_verdict public.mark_verdict;
begin
  if not exists (select 1 from public.criteria c where c.id = p_criterion and c.assignment_id = v.assignment_id) then
    raise exception 'AWJ_INVALID_CRITERION';
  end if;
  if p_student is not null and (v.owner_group is null or not (p_student = any(public.submission_recipients(v.id)))) then
    raise exception 'AWJ_INVALID_TARGET';
  end if;
  if v_note is not null and char_length(v_note) > 500 then raise exception 'AWJ_INVALID_NOTE'; end if;
  begin
    v_verdict := p_verdict::public.mark_verdict;
  exception when others then
    raise exception 'AWJ_INVALID_VERDICT';
  end;

  if v_verdict is null then
    delete from public.criterion_marks
     where submission_id = v.id and criterion_id = p_criterion and student_id is not distinct from p_student;
  elsif p_student is null then
    insert into public.criterion_marks (submission_id, criterion_id, student_id, verdict, note, updated_by)
    values (v.id, p_criterion, null, v_verdict, v_note, auth.uid())
    on conflict (submission_id, criterion_id) where student_id is null
    do update set verdict = excluded.verdict, note = excluded.note, updated_by = excluded.updated_by, updated_at = now();
  else
    insert into public.criterion_marks (submission_id, criterion_id, student_id, verdict, note, updated_by)
    values (v.id, p_criterion, p_student, v_verdict, v_note, auth.uid())
    on conflict (submission_id, criterion_id, student_id) where student_id is not null
    do update set verdict = excluded.verdict, note = excluded.note, updated_by = excluded.updated_by, updated_at = now();
  end if;
end $$;

-- Bank comments picked for this submission. New ones are saved to the teacher's bank.
create or replace function public.set_review_comments(p_submission uuid, p_comments text[])
returns void language plpgsql security definer set search_path = ''
as $$
declare
  v     public.submissions := public.grading_target(p_submission);
  v_old text[];
  v_new text[];
  v_c   text;
begin
  select coalesce(array_agg(distinct btrim(c)), '{}') into v_new
  from unnest(coalesce(p_comments, '{}')) c where btrim(c) <> '';
  if cardinality(v_new) > 20 then raise exception 'AWJ_TOO_MANY_COMMENTS'; end if;
  foreach v_c in array v_new loop
    if char_length(v_c) > 300 then raise exception 'AWJ_INVALID_COMMENT'; end if;
  end loop;
  -- keep the teacher's order
  select coalesce(array_agg(x order by o), '{}') into v_new
  from (select distinct on (btrim(c)) btrim(c) as x, o from unnest(p_comments) with ordinality u(c, o)
        where btrim(c) <> '' order by btrim(c), o) t;

  select comments into v_old from public.submission_reviews where submission_id = v.id;
  insert into public.submission_reviews (submission_id, comments) values (v.id, v_new)
  on conflict (submission_id) do update set comments = excluded.comments, updated_at = now();

  insert into public.comment_bank (teacher_id, text, uses)
  select auth.uid(), c, 1 from unnest(v_new) c where not (c = any(coalesce(v_old, '{}')))
  on conflict (teacher_id, text) do update set uses = public.comment_bank.uses + 1;
end $$;

create or replace function public.my_comment_bank()
returns jsonb language plpgsql security definer set search_path = ''
as $$
begin
  if not coalesce(public.my_role() = 'teacher', false) then raise exception 'AWJ_FORBIDDEN'; end if;
  if not exists (select 1 from public.comment_bank where teacher_id = auth.uid()) then
    insert into public.comment_bank (teacher_id, text, created_at)
    select auth.uid(), t, now() - make_interval(secs => o) from unnest(array[
      'ناقصك التبرير',
      'اربط جوابك بالمعيار',
      'أضف أمثلة من مشروعك',
      'وضّح خطواتك بالترتيب',
      'استخدم مصطلحات الوحدة',
      'قارن بين خيارين على الأقل',
      'اذكر مصادر معلوماتك',
      'عمل ممتاز، استمر'
    ]) with ordinality u(t, o)
    on conflict do nothing;
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', b.id, 'text', b.text, 'uses', b.uses) order by b.uses desc, b.created_at desc)
    from public.comment_bank b where b.teacher_id = auth.uid()
  ), '[]'::jsonb);
end $$;

create or replace function public.delete_bank_comment(p_id uuid)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if not coalesce(public.my_role() = 'teacher', false) then raise exception 'AWJ_FORBIDDEN'; end if;
  delete from public.comment_bank where id = p_id and teacher_id = auth.uid();
end $$;

-- "أرسل": computes grade + result per recipient, stores the feedback and notifies.
-- p_extra: { "<student id>": "extra text for this student only" } (group overrides).
create or replace function public.send_feedback(p_submission uuid, p_body text, p_extra jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare v public.submissions := public.grading_target(p_submission);
begin
  if char_length(btrim(coalesce(p_body, ''))) not between 1 and 5000 then raise exception 'AWJ_INVALID_FEEDBACK'; end if;
  return public.apply_feedback(v.id, auth.uid(), p_body, coalesce(p_extra, '{}'::jsonb), now());
end $$;

-- "نفس الملاحظة لعدة طلاب": the note joins each submission's review notes; already-sent
-- feedback gets it appended (and the students are notified).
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
  foreach v_id in array (select array_agg(distinct x) from unnest(p_submissions) x) loop
    select * into v from public.submissions where id = v_id;
    insert into public.submission_reviews (submission_id, notes) values (v_id, array[v_note])
    on conflict (submission_id) do update set notes = public.submission_reviews.notes || v_note, updated_at = now();
    if exists (select 1 from public.feedback where submission_id = v_id) then
      if exists (select 1 from public.feedback where submission_id = v_id and char_length(body) + char_length(v_note) + 2 > 6000) then
        raise exception 'AWJ_INVALID_FEEDBACK';
      end if;
      update public.feedback set body = body || E'\n\n' || v_note where submission_id = v_id;
      insert into public.notifications (recipient_id, kind, assignment_id, body, created_by)
      select f.student_id, 'feedback', v.assignment_id, v_note, auth.uid() from public.feedback f where f.submission_id = v_id;
    end if;
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;

-- ---------------------------------------------------------------- student: نتيجتي

-- Latest SENT feedback of the caller per assignment (optionally one assignment). Nothing before sending.
create or replace function public.my_results(p_assignment uuid default null)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
begin
  if not coalesce(public.my_role() = 'student', false) then raise exception 'AWJ_FORBIDDEN'; end if;
  return coalesce((
    select jsonb_agg(x order by x ->> 'sent_at' desc) from (
      select distinct on (f.assignment_id) jsonb_build_object(
        'assignment_id', f.assignment_id, 'submission_id', f.submission_id, 'version', s.version,
        'is_latest', s.is_latest, 'grade', f.grade, 'result', f.result, 'marks', f.marks, 'body', f.body,
        'sent_at', f.sent_at
      ) as x
      from public.feedback f
      join public.submissions s on s.id = f.submission_id
      join public.assignments a on a.id = f.assignment_id
      where f.student_id = auth.uid() and a.status = 'published' and public.in_class(a.class_id)
        and (p_assignment is null or f.assignment_id = p_assignment)
      order by f.assignment_id, f.sent_at desc
    ) t
  ), '[]'::jsonb);
end $$;

revoke all on function public.grading_overview(uuid), public.submission_grading(uuid),
  public.set_mark(uuid, uuid, text, text, uuid), public.set_review_comments(uuid, text[]),
  public.my_comment_bank(), public.delete_bank_comment(uuid), public.send_feedback(uuid, text, jsonb),
  public.add_note_to_many(uuid[], text), public.my_results(uuid) from public, anon;
grant execute on function public.grading_overview(uuid), public.submission_grading(uuid),
  public.set_mark(uuid, uuid, text, text, uuid), public.set_review_comments(uuid, text[]),
  public.my_comment_bank(), public.delete_bank_comment(uuid), public.send_feedback(uuid, text, jsonb),
  public.add_note_to_many(uuid[], text), public.my_results(uuid) to authenticated;

-- ---------------------------------------------------------------- radar: waiting_grade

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
    ), '[]'::jsonb)
  ) into v;
  return v;
end $$;
revoke all on function public.radar_for(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------- demo: storage cleanup

-- Deletes (through the Storage API, so the files really go) everything demo accounts uploaded:
-- submission-files/<demo user>/… and assignment-files/<demo teacher>/… . The shared
-- submission-files/demo/… files are kept (reused every day). URL + service key come from Vault
-- (set by the reset-demo script). Returns the number of files queued, -1 when Vault is not set.
create or replace function public.demo_storage_cleanup()
returns integer language plpgsql security definer set search_path = ''
as $$
declare
  v_url    text;
  v_key    text;
  v_bucket text;
  v_paths  text[];
  v_i      integer;
  v_n      integer := 0;
begin
  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'awj_supabase_url';
  select decrypted_secret into v_key from vault.decrypted_secrets where name = 'awj_service_role_key';
  if v_url is null or v_key is null then
    raise notice 'AWJ: demo storage cleanup skipped (Vault secrets missing)';
    return -1;
  end if;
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
    v_n := v_n + cardinality(v_paths);
  end loop;
  return v_n;
end $$;
revoke all on function public.demo_storage_cleanup() from public, anon, authenticated;

-- ---------------------------------------------------------------- demo: grading seed

-- One sent feedback: p_marks = { "<criterion code>": ["met"|"partial"|"not_met", note?] }.
create or replace function public.demo_grade(p_submission uuid, p_teacher uuid, p_marks jsonb, p_comments text[],
                                             p_body text, p_at timestamptz)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  v_s public.submissions;
  v_k text;
  v_v jsonb;
begin
  select * into v_s from public.submissions where id = p_submission;
  for v_k, v_v in select key, value from jsonb_each(p_marks) loop
    insert into public.criterion_marks (submission_id, criterion_id, verdict, note, updated_by, updated_at)
    select p_submission, c.id, (v_v ->> 0)::public.mark_verdict, v_v ->> 1, p_teacher, p_at
    from public.criteria c where c.assignment_id = v_s.assignment_id and c.code = v_k;
  end loop;
  if cardinality(p_comments) > 0 then
    insert into public.submission_reviews (submission_id, comments, updated_at) values (p_submission, p_comments, p_at);
  end if;
  perform public.apply_feedback(p_submission, p_teacher, p_body, '{}'::jsonb, p_at);
end $$;
revoke all on function public.demo_grade(uuid, uuid, jsonb, text[], text, timestamptz) from public, anon, authenticated;

-- The milestone-12 body stays as reset_demo_base(); reset_demo() wraps it.
alter function public.reset_demo() rename to reset_demo_base;
revoke all on function public.reset_demo_base() from public, anon, authenticated;

create or replace function public.reset_demo()
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_now     timestamptz := now();
  v_files   integer;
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
  -- 1. files uploaded by demo accounts during the day (queued; the Storage API deletes them)
  v_files := public.demo_storage_cleanup();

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

  -- 5. landing snapshot again (now with "waiting for grading" counts)
  update public.demo_snapshot
     set data = jsonb_build_object('class_name', 'الحادي عشر — ضيافة', 'radar', public.radar_for(v_class), 'recent', public.recent_for(v_class, 6)),
         created_at = v_now
   where id = 1;

  return v_r || jsonb_build_object('feedback', (select count(*) from public.feedback f where f.assignment_id = v_a1),
                                   'storage_files_deleted', v_files);
end $$;
revoke all on function public.reset_demo() from public, anon, authenticated;
