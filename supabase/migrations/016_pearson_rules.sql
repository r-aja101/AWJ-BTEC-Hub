-- Part 2: Pearson rules.
--
-- * Feedback after assessment only says what was / was not achieved and why: the default comment
--   bank becomes descriptive (no imperatives). Teachers' existing default comments are renamed.
-- * Resubmission: after a result is sent, a student cannot submit again unless a resubmission was
--   approved (by the coordinator until the verifier roles exist). Once per owner per assignment,
--   due 15 working days (Sun–Thu, Amman time) after the result was received. Approver name + date
--   are stored. The new version is marked is_resubmission and starts with the previous verdicts.
-- * Authenticity: official work needs the student's declaration (stored as declared_at), and
--   sending feedback needs the teacher's declaration (feedback.teacher_declared_at).
--   Activities are exempt. Both appear in the export / assessor sample.
--
-- All new access goes through RPCs; resubmissions has RLS enabled and no policies.

-- ---------------------------------------------------------------- columns

alter table public.submissions
  add column is_resubmission boolean not null default false,
  add column declared_at timestamptz;
alter table public.feedback add column teacher_declared_at timestamptz;

-- ---------------------------------------------------------------- resubmissions

create type public.resubmission_status as enum ('pending', 'approved', 'rejected');

create table public.resubmissions (
  id                 uuid primary key default gen_random_uuid(),
  assignment_id      uuid not null references public.assignments (id) on delete cascade,
  owner_student      uuid references public.profiles (id) on delete cascade,
  owner_group        uuid references public.groups (id) on delete cascade,
  submission_id      uuid not null references public.submissions (id) on delete cascade, -- the graded version
  status             public.resubmission_status not null default 'pending',
  due_at             timestamptz not null,
  requested_by       uuid not null references public.profiles (id) on delete cascade,
  requested_at       timestamptz not null default now(),
  decided_by         uuid references public.profiles (id) on delete set null,
  decided_by_name    text,
  decided_at         timestamptz,
  used_submission_id uuid references public.submissions (id) on delete set null,
  check (num_nonnulls(owner_student, owner_group) = 1)
);
-- once per owner per assignment (a rejected request is final too)
create unique index resubmissions_owner on public.resubmissions (assignment_id, coalesce(owner_student, owner_group));
alter table public.resubmissions enable row level security;
revoke all on public.resubmissions from anon, authenticated;

-- ---------------------------------------------------------------- helpers (internal)

-- End (23:59:59 Amman) of the p_days-th working day (Sun–Thu) after p_from.
create or replace function public.add_working_days(p_from timestamptz, p_days integer)
returns timestamptz language sql stable set search_path = ''
as $$
  select ((x.d + 1)::timestamp at time zone 'Asia/Amman') - interval '1 second'
  from (
    select (p_from at time zone 'Asia/Amman')::date + i as d
    from generate_series(1, p_days * 2 + 7) i
    where extract(isodow from (p_from at time zone 'Asia/Amman')::date + i) not in (5, 6)
    order by 1 offset greatest(p_days, 1) - 1 limit 1
  ) x
$$;

create or replace function public.owner_grant(p_assignment uuid, p_student uuid, p_group uuid)
returns public.resubmissions language sql stable security definer set search_path = ''
as $$
  select r.* from public.resubmissions r
  where r.assignment_id = p_assignment
    and ((p_student is not null and r.owner_student = p_student) or (p_group is not null and r.owner_group = p_group))
$$;

-- 'first'   : no result sent yet (normal submissions)
-- 'open'    : approved resubmission, still open
-- 'graded'  : result sent and no approved resubmission
-- 'used'    : the resubmission was already assessed
-- 'expired' : approved resubmission past its due date
create or replace function public.resubmit_state(p_assignment uuid, p_student uuid, p_group uuid)
returns text language plpgsql stable security definer set search_path = ''
as $$
declare v_g public.resubmissions;
begin
  if not exists (
    select 1 from public.submissions s join public.feedback f on f.submission_id = s.id
    where s.assignment_id = p_assignment
      and ((p_student is not null and s.owner_student = p_student) or (p_group is not null and s.owner_group = p_group))
  ) then return 'first'; end if;
  v_g := public.owner_grant(p_assignment, p_student, p_group);
  if v_g.id is null or v_g.status <> 'approved' then return 'graded'; end if;
  if exists (
    select 1 from public.submissions s join public.feedback f on f.submission_id = s.id
    where s.assignment_id = p_assignment and s.is_resubmission
      and ((p_student is not null and s.owner_student = p_student) or (p_group is not null and s.owner_group = p_group))
  ) then return 'used'; end if;
  if now() > v_g.due_at then return 'expired'; end if;
  return 'open';
end $$;

-- Due date for one owner: approved resubmission, else their extension, else the assignment's due date.
create or replace function public.owner_due(p_assignment uuid, p_student uuid, p_group uuid)
returns timestamptz language sql stable security definer set search_path = ''
as $$
  select coalesce(
    (select r.due_at from public.resubmissions r
      where r.assignment_id = p_assignment and r.status = 'approved'
        and ((p_student is not null and r.owner_student = p_student) or (p_group is not null and r.owner_group = p_group))
      limit 1),
    (select e.due_at from public.deadline_extensions e
      where e.assignment_id = p_assignment
        and ((p_student is not null and e.owner_student = p_student) or (p_group is not null and e.owner_group = p_group))
      limit 1),
    (select a.due_at from public.assignments a where a.id = p_assignment)
  )
$$;

revoke all on function public.add_working_days(timestamptz, integer), public.owner_grant(uuid, uuid, uuid),
  public.resubmit_state(uuid, uuid, uuid), public.owner_due(uuid, uuid, uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------- submissions guard

-- Every new version (web, QR) passes here. Seeding (no signed-in user) is not checked.
create or replace function public.guard_submission()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare v_state text;
begin
  if auth.uid() is null then return new; end if;
  if (select kind from public.assignments where id = new.assignment_id) <> 'official' then return new; end if;

  if coalesce(current_setting('awj.declared', true), '') <> 'on' then raise exception 'AWJ_DECLARATION_REQUIRED'; end if;
  new.declared_at := now();

  v_state := public.resubmit_state(new.assignment_id, new.owner_student, new.owner_group);
  if v_state = 'expired' then raise exception 'AWJ_DEADLINE_PASSED'; end if;
  if v_state in ('graded', 'used') then raise exception 'AWJ_RESUBMIT_NOT_ALLOWED'; end if;
  new.is_resubmission := v_state = 'open';
  return new;
end $$;

-- A resubmission uses the grant and starts with the verdicts of the last assessed version.
create or replace function public.after_resubmission()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare v_prev uuid;
begin
  if not new.is_resubmission then return null; end if;
  update public.resubmissions set used_submission_id = coalesce(used_submission_id, new.id)
   where assignment_id = new.assignment_id and status = 'approved'
     and ((new.owner_student is not null and owner_student = new.owner_student) or (new.owner_group is not null and owner_group = new.owner_group));
  select s.id into v_prev from public.submissions s
   where s.assignment_id = new.assignment_id and s.id <> new.id and not s.is_resubmission
     and ((new.owner_student is not null and s.owner_student = new.owner_student) or (new.owner_group is not null and s.owner_group = new.owner_group))
     and exists (select 1 from public.feedback f where f.submission_id = s.id)
   order by s.version desc limit 1;
  insert into public.criterion_marks (submission_id, criterion_id, student_id, verdict, note, updated_by, updated_at)
  select new.id, m.criterion_id, m.student_id, m.verdict, m.note, m.updated_by, now()
  from public.criterion_marks m where m.submission_id = v_prev;
  return null;
end $$;

revoke all on function public.guard_submission(), public.after_resubmission() from public, anon, authenticated;

create trigger submissions_guard before insert on public.submissions
  for each row execute function public.guard_submission();
create trigger submissions_after_resubmission after insert on public.submissions
  for each row execute function public.after_resubmission();

-- ---------------------------------------------------------------- submit: + student declaration

-- The milestone-11 bodies stay as *_base(); the public functions add p_declared.
alter function public.submit_assignment(uuid, jsonb, jsonb, integer[]) rename to submit_assignment_base;
alter function public.submit_by_qr(text, uuid, jsonb, text) rename to submit_by_qr_base;
revoke all on function public.submit_assignment_base(uuid, jsonb, jsonb, integer[]),
  public.submit_by_qr_base(text, uuid, jsonb, text) from public, anon, authenticated;

-- "أقرّ بأن هذا العمل من إنتاجي…" (required for official work; checked by guard_submission).
create or replace function public.submit_assignment(p_assignment uuid, p_files jsonb, p_answers jsonb default '[]'::jsonb,
                                                    p_confirmed integer[] default null, p_declared boolean default false)
returns jsonb language plpgsql security definer set search_path = ''
as $$
begin
  if coalesce(p_declared, false) then perform set_config('awj.declared', 'on', true); end if;
  return public.submit_assignment_base(p_assignment, p_files, p_answers, p_confirmed);
end $$;

-- submit_by_qr_base calls submit_assignment(3 args): the declaration set here carries through.
create or replace function public.submit_by_qr(p_token text, p_task uuid, p_files jsonb, p_note text default null,
                                               p_declared boolean default false)
returns jsonb language plpgsql security definer set search_path = ''
as $$
begin
  if coalesce(p_declared, false) then perform set_config('awj.declared', 'on', true); end if;
  return public.submit_by_qr_base(p_token, p_task, p_files, p_note);
end $$;

revoke all on function public.submit_assignment(uuid, jsonb, jsonb, integer[], boolean),
  public.submit_by_qr(text, uuid, jsonb, text, boolean) from public, anon;
grant execute on function public.submit_assignment(uuid, jsonb, jsonb, integer[], boolean),
  public.submit_by_qr(text, uuid, jsonb, text, boolean) to authenticated;

-- QR page: say up front when the work was already assessed.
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
  v_state   text;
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
  v_state := public.resubmit_state(v_a.id, case when v_a.submission_mode = 'individual' then auth.uid() end, v_group);

  v_blocked := case
    when v_a.submission_mode = 'group' and v_group is null then 'no_group'
    when v_state in ('graded', 'used') then 'graded'
    when v_state = 'expired' then 'deadline'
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

-- ---------------------------------------------------------------- send feedback: + teacher declaration

drop function public.send_feedback(uuid, text, jsonb);

-- "أؤكد أن هذا العمل أصيل ومن إنتاج الطالب." is required to send.
create or replace function public.send_feedback(p_submission uuid, p_body text, p_extra jsonb default '{}'::jsonb,
                                                p_declared boolean default false)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v   public.submissions := public.grading_target(p_submission);
  v_r jsonb;
begin
  if not coalesce(p_declared, false) then raise exception 'AWJ_DECLARATION_REQUIRED'; end if;
  if char_length(btrim(coalesce(p_body, ''))) not between 1 and 5000 then raise exception 'AWJ_INVALID_FEEDBACK'; end if;
  v_r := public.apply_feedback(v.id, auth.uid(), p_body, coalesce(p_extra, '{}'::jsonb), now());
  update public.feedback set teacher_declared_at = now() where submission_id = v.id;
  return v_r;
end $$;

revoke all on function public.send_feedback(uuid, text, jsonb, boolean) from public, anon;
grant execute on function public.send_feedback(uuid, text, jsonb, boolean) to authenticated;

-- ---------------------------------------------------------------- resubmission: request + approve

-- Teacher, on a sent result: asks to allow one resubmission (within 15 working days of the result).
create or replace function public.request_resubmission(p_submission uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v      public.submissions := public.grading_target(p_submission);
  v_sent timestamptz;
  v_due  timestamptz;
  v_id   uuid;
begin
  if v.is_resubmission then raise exception 'AWJ_RESUBMIT_USED'; end if;
  select max(f.sent_at) into v_sent from public.feedback f where f.submission_id = v.id;
  if v_sent is null then raise exception 'AWJ_NOT_GRADED'; end if;
  v_due := public.add_working_days(v_sent, 15);
  if now() > v_due then raise exception 'AWJ_RESUBMIT_EXPIRED'; end if;
  if (public.owner_grant(v.assignment_id, v.owner_student, v.owner_group)).id is not null then
    raise exception 'AWJ_RESUBMIT_EXISTS';
  end if;
  insert into public.resubmissions (assignment_id, owner_student, owner_group, submission_id, due_at, requested_by)
  values (v.assignment_id, v.owner_student, v.owner_group, v.id, v_due, auth.uid())
  returning id into v_id;
  return jsonb_build_object('id', v_id, 'status', 'pending', 'due_at', v_due);
end $$;

-- Coordinator (later: lead internal verifier): the school's requests, pending first.
create or replace function public.resubmission_requests()
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
begin
  if not coalesce(public.my_role() = 'coordinator', false) then raise exception 'AWJ_FORBIDDEN'; end if;
  return coalesce((
    select jsonb_agg(y.x order by y.x ->> 'status' <> 'pending', y.x ->> 'requested_at' desc) from (
      select jsonb_build_object(
        'id', r.id, 'status', r.status, 'due_at', r.due_at, 'requested_at', r.requested_at,
        'decided_at', r.decided_at, 'decided_by_name', r.decided_by_name, 'used', r.used_submission_id is not null,
        'assignment_id', a.id, 'title', a.title, 'class_name', c.name,
        'owner_name', coalesce(p.full_name, g.name, '—'), 'is_group', r.owner_group is not null,
        'teacher_name', t.full_name,
        'grade', (select f.grade from public.feedback f where f.submission_id = r.submission_id order by f.student_id limit 1)
      ) as x
      from public.resubmissions r
      join public.assignments a on a.id = r.assignment_id
      join public.classes c on c.id = a.class_id
      left join public.profiles p on p.id = r.owner_student
      left join public.groups g on g.id = r.owner_group
      left join public.profiles t on t.id = r.requested_by
      where c.school_id = public.my_school_id()
    ) y
  ), '[]'::jsonb);
end $$;

create or replace function public.decide_resubmission(p_id uuid, p_approve boolean)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v      public.resubmissions;
  v_name text;
  v_ok   boolean := coalesce(p_approve, false);
begin
  if not coalesce(public.my_role() = 'coordinator', false) then raise exception 'AWJ_FORBIDDEN'; end if;
  select r.* into v from public.resubmissions r
    join public.assignments a on a.id = r.assignment_id
    join public.classes c on c.id = a.class_id
   where r.id = p_id and c.school_id = public.my_school_id()
   for update of r;
  if v.id is null then raise exception 'AWJ_FORBIDDEN'; end if;
  if v.status <> 'pending' then raise exception 'AWJ_ALREADY_DECIDED'; end if;
  if v_ok and now() > v.due_at then raise exception 'AWJ_RESUBMIT_EXPIRED'; end if;
  select full_name into v_name from public.profiles where id = auth.uid();
  update public.resubmissions
     set status = case when v_ok then 'approved' else 'rejected' end::public.resubmission_status,
         decided_by = auth.uid(), decided_by_name = v_name, decided_at = now()
   where id = v.id;
  if v_ok then
    insert into public.notifications (recipient_id, kind, assignment_id, body, due_at, created_by)
    select x, 'feedback'::public.notification_kind, v.assignment_id,
           'مسموح لك بإعادة التسليم حتى ' || to_char(v.due_at at time zone 'Asia/Amman', 'YYYY/MM/DD'), v.due_at, auth.uid()
    from unnest(public.submission_recipients(v.submission_id)) x;
  end if;
  return jsonb_build_object('id', v.id, 'status', case when v_ok then 'approved' else 'rejected' end,
                            'decided_by_name', v_name, 'due_at', v.due_at);
end $$;

revoke all on function public.request_resubmission(uuid), public.resubmission_requests(),
  public.decide_resubmission(uuid, boolean) from public, anon;
grant execute on function public.request_resubmission(uuid), public.resubmission_requests(),
  public.decide_resubmission(uuid, boolean) to authenticated;

-- ---------------------------------------------------------------- grading reads: + resubmission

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
        'is_resubmission', s.is_resubmission,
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
      select jsonb_agg(jsonb_build_object('student_id', f.student_id, 'grade', f.grade, 'result', f.result, 'body', f.body,
                                          'sent_at', f.sent_at, 'teacher_declared_at', f.teacher_declared_at))
      from public.feedback f where f.submission_id = v.id
    ), '[]'::jsonb),
    'declared_at', v.declared_at,
    'is_resubmission', v.is_resubmission,
    -- verdicts of the last assessed version ("راجع هذه" on a resubmission)
    'previous', case when v.is_resubmission then coalesce((
      select jsonb_agg(jsonb_build_object('criterion_id', m.criterion_id, 'verdict', m.verdict))
      from public.criterion_marks m
      where m.student_id is null and m.submission_id = (
        select s.id from public.submissions s
        where s.assignment_id = v.assignment_id and s.id <> v.id and not s.is_resubmission
          and ((v.owner_student is not null and s.owner_student = v.owner_student) or (v.owner_group is not null and s.owner_group = v.owner_group))
          and exists (select 1 from public.feedback f where f.submission_id = s.id)
        order by s.version desc limit 1)
    ), '[]'::jsonb) end,
    'resubmission', (
      select jsonb_build_object('status', r.status, 'due_at', r.due_at, 'requested_at', r.requested_at,
                                'decided_by_name', r.decided_by_name, 'decided_at', r.decided_at)
      from public.resubmissions r
      where r.assignment_id = v.assignment_id
        and ((v.owner_student is not null and r.owner_student = v.owner_student) or (v.owner_group is not null and r.owner_group = v.owner_group))
    ),
    'resubmit_deadline', (select public.add_working_days(max(f.sent_at), 15) from public.feedback f where f.submission_id = v.id)
  );
end $$;

-- ---------------------------------------------------------------- student: نتيجتي + resubmission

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
        'sent_at', f.sent_at,
        'resubmit_until', r.due_at,
        'resubmit_state', public.resubmit_state(f.assignment_id, s.owner_student, s.owner_group)
      ) as x
      from public.feedback f
      join public.submissions s on s.id = f.submission_id
      join public.assignments a on a.id = f.assignment_id
      left join public.resubmissions r on r.assignment_id = f.assignment_id and r.status = 'approved'
        and ((s.owner_student is not null and r.owner_student = s.owner_student) or (s.owner_group is not null and r.owner_group = s.owner_group))
      where f.student_id = auth.uid() and a.status = 'published' and public.in_class(a.class_id)
        and (p_assignment is null or f.assignment_id = p_assignment)
      order by f.assignment_id, f.sent_at desc
    ) t
  ), '[]'::jsonb);
end $$;

-- ---------------------------------------------------------------- export: + declarations, resubmission

create or replace function public.assignment_export(p_assignment uuid)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare v_a public.assignments;
begin
  select * into v_a from public.assignments where id = p_assignment;
  if v_a.id is null or v_a.kind <> 'official' or not public.teaches_class(v_a.class_id) then raise exception 'AWJ_FORBIDDEN'; end if;
  return jsonb_build_object(
    'title', v_a.title,
    'class_name', (select name from public.classes where id = v_a.class_id),
    'mode', v_a.submission_mode,
    'due_at', v_a.due_at,
    'criteria', coalesce((
      select jsonb_agg(jsonb_build_object('id', c.id, 'task', t.letter, 'code', c.code, 'level', c.level) order by t.letter, c.position)
      from public.criteria c join public.tasks t on t.id = c.task_id where c.assignment_id = p_assignment), '[]'::jsonb),
    'rows', coalesce((
      select jsonb_agg(x.r order by x.name, x.student_id) from (
        select p.full_name as name, m.student_id, jsonb_build_object(
          'student_id', m.student_id, 'name', p.full_name, 'group', g.name,
          'submission_id', s.id, 'version', s.version, 'submitted_at', s.submitted_at, 'is_late', s.is_late,
          'is_resubmission', coalesce(s.is_resubmission, false), 'declared_at', s.declared_at,
          'marks', mk.marks,
          'grade', case when exists (select 1 from jsonb_array_elements(mk.marks) e where e ->> 'verdict' is not null)
                        then public.btec_grade(mk.marks) end,
          'feedback', (select jsonb_build_object('grade', f.grade, 'result', f.result, 'body', f.body, 'sent_at', f.sent_at,
                                                 'teacher_declared_at', f.teacher_declared_at)
                       from public.feedback f where f.submission_id = s.id and f.student_id = m.student_id),
          'files', coalesce((select jsonb_agg(jsonb_build_object('path', sf.path, 'file_name', sf.file_name, 'task', t.letter, 'kind', sf.kind)
                                              order by sf.position)
                             from public.submission_files sf join public.tasks t on t.id = sf.task_id
                             where sf.submission_id = s.id), '[]'::jsonb)
        ) as r
        from public.class_members m
        join public.profiles p on p.id = m.student_id
        left join public.groups g on g.id = m.group_id
        left join lateral (
          select s.* from public.submissions s
          where s.assignment_id = p_assignment and s.is_latest
            and ((v_a.submission_mode = 'individual' and s.owner_student = m.student_id)
                 or (v_a.submission_mode = 'group' and s.owner_group = m.group_id))
        ) s on true
        cross join lateral (
          select case when s.id is null then '[]'::jsonb else public.effective_marks(s.id, m.student_id) end as marks
        ) mk
        where m.class_id = v_a.class_id and p.approval = 'approved' and not p.disabled
      ) x), '[]'::jsonb));
end $$;

-- ---------------------------------------------------------------- comment bank: descriptive defaults

create or replace function public.my_comment_bank()
returns jsonb language plpgsql security definer set search_path = ''
as $$
begin
  if not coalesce(public.my_role() = 'teacher', false) then raise exception 'AWJ_FORBIDDEN'; end if;
  if not exists (select 1 from public.comment_bank where teacher_id = auth.uid()) then
    insert into public.comment_bank (teacher_id, text, created_at)
    select auth.uid(), t, now() - make_interval(secs => o) from unnest(array[
      'الاختيارات غير مبرَّرة',
      'الجواب غير مرتبط بالمعيار',
      'لا توجد أمثلة من المشروع',
      'الخطوات غير مرتبة بوضوح',
      'مصطلحات الوحدة غير مستخدمة',
      'لا توجد مقارنة بين الخيارات',
      'مصادر المعلومات غير مذكورة',
      'العمل منظم وواضح'
    ]) with ordinality u(t, o)
    on conflict do nothing;
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', b.id, 'text', b.text, 'uses', b.uses) order by b.uses desc, b.created_at desc)
    from public.comment_bank b where b.teacher_id = auth.uid()
  ), '[]'::jsonb);
end $$;

-- Existing banks: the old default (imperative) comments get the descriptive wording.
with m(old, new) as (values
  ('ناقصك التبرير', 'الاختيارات غير مبرَّرة'),
  ('اربط جوابك بالمعيار', 'الجواب غير مرتبط بالمعيار'),
  ('أضف أمثلة من مشروعك', 'لا توجد أمثلة من المشروع'),
  ('وضّح خطواتك بالترتيب', 'الخطوات غير مرتبة بوضوح'),
  ('استخدم مصطلحات الوحدة', 'مصطلحات الوحدة غير مستخدمة'),
  ('قارن بين خيارين على الأقل', 'لا توجد مقارنة بين الخيارات'),
  ('اذكر مصادر معلوماتك', 'مصادر المعلومات غير مذكورة'),
  ('عمل ممتاز، استمر', 'العمل منظم وواضح')
)
update public.comment_bank b set text = m.new from m
 where b.text = m.old
   and not exists (select 1 from public.comment_bank x where x.teacher_id = b.teacher_id and x.text = m.new);
-- (a teacher who already had the new wording keeps it; the old duplicate goes)
delete from public.comment_bank where text in ('ناقصك التبرير', 'اربط جوابك بالمعيار', 'أضف أمثلة من مشروعك',
  'وضّح خطواتك بالترتيب', 'استخدم مصطلحات الوحدة', 'قارن بين خيارين على الأقل', 'اذكر مصادر معلوماتك', 'عمل ممتاز، استمر');
