-- 019: roles + internal verification (section 1, replaces the earlier "Part 4" plan).
-- * Roles: student, teacher, internal verifier (= approved teacher with profiles.is_verifier), coordinator
--   (= school owner = quality officer / lead internal verifier: every verifier right + policy, distribution,
--   resubmissions, issues). No external verifier. Every role / approval / disabled / verifier change is
--   written to role_audit by a trigger (whoever did it).
-- * School policy (schools.iv_required, ON by default): "نشر" on an official assignment sends it to
--   iv_state 'pending' (status stays draft, students see nothing). A verifier (or the coordinator) approves
--   (→ published) or returns it with a note ('changes'). Nobody approves an assignment of their own class.
-- * Grade verification: when every latest submission of an assignment has feedback, a sample is picked
--   automatically (schools.sample_pct, 10–40, default 25): ≥1 of each grade present, every marker's work,
--   every resubmission, then random up to the ratio; auto-distributed to verifiers (never the class teacher
--   or the marker). The verifier opens the sampled work in the platform and agrees / disagrees (reason +
--   required action). Disagreement goes back to the teacher; re-sending feedback re-opens the item.
--   Existing schools also get the policy ON (column default); the coordinator can turn it off.
--   All items agreed → assignments.grades_approved_at ("معتمدة"); assignment_export returns grades only then
--   (while the school policy is on; policy off = no gate, as before).
-- * Issues ("القضايا") = disagreed sample items (closed when re-verified) + confirmed copying cases
--   (closed by the coordinator). Everything is logged in iv_log.
-- All new tables: RLS on, no API grants (RPC only).

-- ---------------------------------------------------------------- columns

alter table public.profiles add column is_verifier boolean not null default false;
alter table public.schools
  add column iv_required boolean not null default true,
  add column sample_pct integer not null default 25 constraint schools_sample_pct_check check (sample_pct between 10 and 40);
alter table public.assignments
  add column iv_state text not null default 'none' constraint assignments_iv_state_check
    check (iv_state in ('none', 'pending', 'changes', 'approved')),
  add column iv_note text constraint assignments_iv_note_check check (iv_note is null or char_length(iv_note) <= 1000),
  add column iv_requested_at timestamptz,
  add column iv_by uuid references public.profiles (id) on delete set null,
  add column iv_at timestamptz,
  add column grades_approved_at timestamptz;
alter table public.similarity_pairs
  add column closed_by uuid references public.profiles (id) on delete set null,
  add column closed_at timestamptz;

-- ---------------------------------------------------------------- tables

create table public.role_audit (
  id           uuid primary key default gen_random_uuid(),
  school_id    uuid not null references public.schools (id) on delete cascade,
  user_id      uuid not null references public.profiles (id) on delete cascade,
  actor        uuid references public.profiles (id) on delete set null,
  old_value    jsonb not null,
  new_value    jsonb not null,
  at           timestamptz not null default now()
);
create index role_audit_school_idx on public.role_audit (school_id, at desc);

create table public.iv_samples (
  submission_id uuid primary key references public.submissions (id) on delete cascade,
  assignment_id uuid not null references public.assignments (id) on delete cascade,
  school_id     uuid not null references public.schools (id) on delete cascade,
  reasons       text[] not null default '{}',
  verifier_id   uuid references public.profiles (id) on delete set null,
  assigned_by   uuid references public.profiles (id) on delete set null,
  assigned_at   timestamptz,
  status        text not null default 'open' check (status in ('open', 'agreed', 'disagreed')),
  reason        text check (reason is null or char_length(reason) <= 1000),
  action        text check (action is null or char_length(action) <= 1000),
  decided_by    uuid references public.profiles (id) on delete set null,
  decided_at    timestamptz,
  created_at    timestamptz not null default now()
);
create index iv_samples_assignment_idx on public.iv_samples (assignment_id);
create index iv_samples_verifier_idx on public.iv_samples (verifier_id) where status = 'open';

create table public.iv_log (
  id            uuid primary key default gen_random_uuid(),
  school_id     uuid not null references public.schools (id) on delete cascade,
  assignment_id uuid references public.assignments (id) on delete cascade,
  submission_id uuid references public.submissions (id) on delete cascade,
  actor         uuid references public.profiles (id) on delete set null,
  action        text not null,
  note          text,
  at            timestamptz not null default now()
);
create index iv_log_assignment_idx on public.iv_log (assignment_id, at desc);

alter table public.role_audit enable row level security;
alter table public.iv_samples enable row level security;
alter table public.iv_log enable row level security;
revoke all on public.role_audit, public.iv_samples, public.iv_log from anon, authenticated;

-- ---------------------------------------------------------------- helpers

-- Approved coordinator, or approved teacher marked as internal verifier.
create or replace function public.can_verify()
returns boolean language sql stable security definer set search_path = ''
as $$
  select coalesce((
    select p.role = 'coordinator' or (p.role = 'teacher' and p.is_verifier)
    from public.profiles p where p.id = auth.uid() and p.approval = 'approved' and not p.disabled
  ), false)
$$;

create or replace function public.i_am_coordinator()
returns boolean language sql stable security definer set search_path = ''
as $$ select coalesce(public.my_role() = 'coordinator', false) $$;

-- Assignment of my school that I am not the class teacher / author of.
create or replace function public.iv_not_own_assignment(p_assignment uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select coalesce((
    select c.school_id = public.my_school_id() and c.teacher_id <> auth.uid() and a.created_by <> auth.uid()
    from public.assignments a join public.classes c on c.id = a.class_id where a.id = p_assignment
  ), false)
$$;

-- May I verify this sampled submission? Coordinator of the school, or the assigned verifier; never own work.
create or replace function public.can_verify_submission(p_submission uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select coalesce((
    select public.can_verify() and x.school_id = public.my_school_id()
       and (public.i_am_coordinator() or x.verifier_id = auth.uid())
       and public.iv_not_own_assignment(x.assignment_id)
       and not exists (select 1 from public.feedback f where f.submission_id = x.submission_id and f.sent_by = auth.uid())
    from public.iv_samples x where x.submission_id = p_submission
  ), false)
$$;

-- Read a sampled submission (view / files): the coordinator of the school, or its assigned verifier.
create or replace function public.can_read_sample(p_submission uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select coalesce((
    select x.school_id = public.my_school_id()
       and (public.i_am_coordinator() or (public.can_verify() and x.verifier_id = auth.uid()))
    from public.iv_samples x where x.submission_id = p_submission
  ), false)
$$;

create or replace function public.can_read_sample_file(p_name text)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.submission_files f where f.path = p_name and public.can_read_sample(f.submission_id))
$$;

-- Assignment brief file for a verifier reviewing an assignment of the school.
create or replace function public.can_read_assignment_file_iv(p_name text)
returns boolean language sql stable security definer set search_path = ''
as $$
  select public.can_verify() and exists (
    select 1 from public.assignments a join public.classes c on c.id = a.class_id
    where a.file_path = p_name and c.school_id = public.my_school_id()
  )
$$;

revoke all on function public.can_verify(), public.i_am_coordinator(), public.iv_not_own_assignment(uuid),
  public.can_verify_submission(uuid), public.can_read_sample(uuid), public.can_read_sample_file(text),
  public.can_read_assignment_file_iv(text) from public, anon;
grant execute on function public.can_verify(), public.i_am_coordinator(), public.iv_not_own_assignment(uuid),
  public.can_verify_submission(uuid), public.can_read_sample(uuid), public.can_read_sample_file(text),
  public.can_read_assignment_file_iv(text) to authenticated;

create policy awj_submission_files_select_iv on storage.objects
  for select to authenticated
  using (bucket_id = 'submission-files' and public.can_read_sample_file(name));
create policy awj_assignment_files_select_iv on storage.objects
  for select to authenticated
  using (bucket_id = 'assignment-files' and public.can_read_assignment_file_iv(name));

-- ---------------------------------------------------------------- role audit

create or replace function public.profiles_role_guard()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  -- only a teacher can be an internal verifier
  if new.role <> 'teacher' or new.approval <> 'approved' then new.is_verifier := false; end if;
  return new;
end $$;
create trigger profiles_role_guard before update on public.profiles
  for each row execute function public.profiles_role_guard();

create or replace function public.profiles_role_audit()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if (old.role, old.approval, old.disabled, old.is_verifier) is distinct from (new.role, new.approval, new.disabled, new.is_verifier) then
    insert into public.role_audit (school_id, user_id, actor, old_value, new_value)
    values (new.school_id, new.id, auth.uid(),
            jsonb_build_object('role', old.role, 'approval', old.approval, 'disabled', old.disabled, 'is_verifier', old.is_verifier),
            jsonb_build_object('role', new.role, 'approval', new.approval, 'disabled', new.disabled, 'is_verifier', new.is_verifier));
  end if;
  return null;
end $$;
create trigger profiles_role_audit after update on public.profiles
  for each row execute function public.profiles_role_audit();

revoke all on function public.profiles_role_guard(), public.profiles_role_audit() from public, anon, authenticated;

create or replace function public.set_verifier(p_id uuid, p_on boolean)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if not public.i_am_coordinator() then raise exception 'AWJ_FORBIDDEN'; end if;
  if not exists (select 1 from public.profiles where id = p_id and school_id = public.my_school_id()
                 and role = 'teacher' and approval = 'approved' and not disabled) then
    raise exception 'AWJ_NOT_TEACHER';
  end if;
  update public.profiles set is_verifier = coalesce(p_on, false) where id = p_id;
  -- an ex-verifier keeps no samples
  if not coalesce(p_on, false) then
    update public.iv_samples set verifier_id = null, assigned_by = null, assigned_at = null
    where verifier_id = p_id and status = 'open';
  end if;
end $$;

create or replace function public.role_audit_list()
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
begin
  if not public.i_am_coordinator() then raise exception 'AWJ_FORBIDDEN'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', r.id, 'user', u.full_name, 'actor', a.full_name, 'old', r.old_value, 'new', r.new_value, 'at', r.at)
                     order by r.at desc)
    from (select * from public.role_audit where school_id = public.my_school_id() order by at desc limit 200) r
    join public.profiles u on u.id = r.user_id
    left join public.profiles a on a.id = r.actor
  ), '[]'::jsonb);
end $$;

-- ---------------------------------------------------------------- policy

create or replace function public.quality_policy()
returns jsonb language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object('iv_required', s.iv_required, 'sample_pct', s.sample_pct)
  from public.schools s where s.id = public.my_school_id() and public.my_role() is not null
$$;

create or replace function public.set_quality_policy(p_iv_required boolean, p_sample_pct integer)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if not public.i_am_coordinator() then raise exception 'AWJ_FORBIDDEN'; end if;
  if p_iv_required is null or p_sample_pct is null or p_sample_pct not between 10 and 40 then raise exception 'AWJ_INVALID_POLICY'; end if;
  update public.schools set iv_required = p_iv_required, sample_pct = p_sample_pct where id = public.my_school_id();
  insert into public.iv_log (school_id, actor, action, note)
  values (public.my_school_id(), auth.uid(), 'policy', jsonb_build_object('iv_required', p_iv_required, 'sample_pct', p_sample_pct)::text);
end $$;

-- ---------------------------------------------------------------- assignment approval before publishing

-- "نشر" (draft → published) on official work while the school policy is on: wait for a verifier instead.
create or replace function public.assignments_iv_guard()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if old.status = 'draft' and new.status = 'published' and new.kind = 'official' and new.iv_state <> 'approved'
     and auth.uid() is not null
     and coalesce((select s.iv_required from public.classes c join public.schools s on s.id = c.school_id where c.id = new.class_id), false) then
    new.status := 'draft';
    new.published_at := null;
    new.iv_state := 'pending';
    new.iv_note := null;
    new.iv_requested_at := now();
    insert into public.iv_log (school_id, assignment_id, actor, action)
    select c.school_id, new.id, auth.uid(), 'assignment_submitted' from public.classes c where c.id = new.class_id;
  end if;
  return new;
end $$;
create trigger assignments_iv_guard before update on public.assignments
  for each row execute function public.assignments_iv_guard();
revoke all on function public.assignments_iv_guard() from public, anon, authenticated;

create or replace function public.iv_pending_assignments()
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
begin
  if not public.can_verify() then raise exception 'AWJ_FORBIDDEN'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', a.id, 'title', a.title, 'class_name', c.name, 'unit', c.unit_name, 'teacher', t.full_name,
      'due_at', a.due_at, 'iv_state', a.iv_state, 'iv_note', a.iv_note, 'requested_at', a.iv_requested_at,
      'own', not public.iv_not_own_assignment(a.id)) order by a.iv_requested_at)
    from public.assignments a
    join public.classes c on c.id = a.class_id
    join public.profiles t on t.id = c.teacher_id
    where c.school_id = public.my_school_id() and a.kind = 'official' and a.iv_state = 'pending'
  ), '[]'::jsonb);
end $$;

-- The brief for the verifier: tasks, criteria, questions, conditions, file.
create or replace function public.iv_assignment_view(p_assignment uuid)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare v_a public.assignments; v_c public.classes;
begin
  select * into v_a from public.assignments where id = p_assignment;
  select * into v_c from public.classes where id = v_a.class_id;
  if v_a.id is null or v_a.kind <> 'official' or v_c.school_id is distinct from public.my_school_id()
     or not (public.can_verify() or public.teaches_class(v_a.class_id)) then
    raise exception 'AWJ_FORBIDDEN';
  end if;
  return jsonb_build_object(
    'id', v_a.id, 'title', v_a.title, 'status', v_a.status, 'iv_state', v_a.iv_state, 'iv_note', v_a.iv_note,
    'iv_at', v_a.iv_at, 'iv_by', (select full_name from public.profiles where id = v_a.iv_by),
    'grades_approved_at', v_a.grades_approved_at,
    'due_at', v_a.due_at, 'submission_mode', v_a.submission_mode, 'allow_late', v_a.allow_late,
    'file_path', v_a.file_path, 'file_name', v_a.file_name,
    'class_name', v_c.name, 'unit', v_c.unit_name,
    'teacher', (select full_name from public.profiles where id = v_c.teacher_id),
    'school', (select name from public.schools where id = v_c.school_id),
    'own', not public.iv_not_own_assignment(v_a.id),
    'tasks', coalesce((
      select jsonb_agg(jsonb_build_object('id', t.id, 'letter', t.letter, 'title', t.title,
        'criteria', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'code', c.code, 'level', c.level, 'verb', c.verb,
                                                                  'description', c.description) order by c.position)
                              from public.criteria c where c.task_id = t.id), '[]'::jsonb)) order by t.letter)
      from public.tasks t where t.assignment_id = v_a.id), '[]'::jsonb),
    'questions', coalesce((select jsonb_agg(q.question order by q.position) from public.understanding_questions q where q.assignment_id = v_a.id), '[]'::jsonb),
    'checklist', coalesce((select jsonb_agg(k.text order by k.position) from public.checklist_items k where k.assignment_id = v_a.id), '[]'::jsonb)
  );
end $$;

create or replace function public.iv_decide_assignment(p_assignment uuid, p_ok boolean, p_note text default null)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_a    public.assignments;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
begin
  select * into v_a from public.assignments where id = p_assignment for update;
  if v_a.id is null or not public.can_verify() or not public.iv_not_own_assignment(p_assignment) then raise exception 'AWJ_FORBIDDEN'; end if;
  if v_a.iv_state <> 'pending' then raise exception 'AWJ_NOT_PENDING'; end if;
  if p_ok is null then raise exception 'AWJ_INVALID'; end if;
  if v_note is not null and char_length(v_note) > 1000 then raise exception 'AWJ_NOTE_TOO_LONG'; end if;
  if p_ok then
    if v_a.due_at is null or v_a.due_at <= now() then raise exception 'AWJ_DUE_PAST'; end if;
    update public.assignments set iv_state = 'approved', iv_note = v_note, iv_by = auth.uid(), iv_at = now(),
      status = 'published', published_at = now() where id = p_assignment;
  else
    if v_note is null or char_length(v_note) < 3 then raise exception 'AWJ_NOTE_REQUIRED'; end if;
    update public.assignments set iv_state = 'changes', iv_note = v_note, iv_by = auth.uid(), iv_at = now() where id = p_assignment;
  end if;
  insert into public.iv_log (school_id, assignment_id, actor, action, note)
  values (public.my_school_id(), p_assignment, auth.uid(), case when p_ok then 'assignment_approved' else 'assignment_changes' end, v_note);
  return jsonb_build_object('iv_state', case when p_ok then 'approved' else 'changes' end);
end $$;

-- ---------------------------------------------------------------- sample

-- Grade of an owner's latest graded submission (group: the newest feedback of any member).
create or replace function public.sample_grade(p_submission uuid)
returns text language sql stable security definer set search_path = ''
as $$ select f.grade from public.feedback f where f.submission_id = p_submission order by f.sent_at desc limit 1 $$;

-- Share open, unassigned sample items of an assignment among eligible verifiers (fewest open first).
create or replace function public.iv_distribute(p_assignment uuid, p_by uuid)
returns integer language plpgsql security definer set search_path = ''
as $$
declare
  v_x  record;
  v_v  uuid;
  v_n  integer := 0;
begin
  for v_x in
    select x.submission_id, c.teacher_id, c.school_id from public.iv_samples x
    join public.assignments a on a.id = x.assignment_id join public.classes c on c.id = a.class_id
    where x.assignment_id = p_assignment and x.status = 'open' and x.verifier_id is null
  loop
    select p.id into v_v from public.profiles p
    where p.school_id = v_x.school_id and p.role = 'teacher' and p.is_verifier and p.approval = 'approved' and not p.disabled
      and p.id <> v_x.teacher_id
      and not exists (select 1 from public.feedback f where f.submission_id = v_x.submission_id and f.sent_by = p.id)
    order by (select count(*) from public.iv_samples y where y.verifier_id = p.id and y.status = 'open'), random()
    limit 1;
    if v_v is not null then
      update public.iv_samples set verifier_id = v_v, assigned_by = p_by, assigned_at = now() where submission_id = v_x.submission_id;
      v_n := v_n + 1;
    end if;
  end loop;
  return v_n;
end $$;

-- Pick the sample of a fully graded assignment (ratio of the school, rules above). Existing items stay.
create or replace function public.build_sample(p_assignment uuid, p_by uuid)
returns integer language plpgsql security definer set search_path = ''
as $$
declare
  v_school uuid;
  v_pct    integer;
  v_total  integer;
  v_target integer;
  v_g      text;
  v_t      uuid;
  v_sub    uuid;
begin
  select c.school_id, s.sample_pct into v_school, v_pct
  from public.assignments a join public.classes c on c.id = a.class_id join public.schools s on s.id = c.school_id
  where a.id = p_assignment and a.kind = 'official';
  if v_school is null then return 0; end if;

  create temporary table if not exists pg_temp.awj_graded (submission_id uuid primary key, grade text, is_resub boolean, marker uuid) on commit drop;
  delete from pg_temp.awj_graded;
  insert into pg_temp.awj_graded
  select s.id, public.sample_grade(s.id), coalesce(s.is_resubmission, false),
         (select f.sent_by from public.feedback f where f.submission_id = s.id order by f.sent_at desc limit 1)
  from public.submissions s
  where s.assignment_id = p_assignment and s.is_latest and exists (select 1 from public.feedback f where f.submission_id = s.id);
  select count(*) into v_total from pg_temp.awj_graded;
  if v_total = 0 then return 0; end if;
  v_target := greatest(1, ceil(v_total * v_pct / 100.0)::integer);

  -- one of each grade
  foreach v_g in array array['D', 'M', 'P', 'U'] loop
    select g.submission_id into v_sub from pg_temp.awj_graded g where g.grade = v_g order by random() limit 1;
    if v_sub is not null then
      insert into public.iv_samples (submission_id, assignment_id, school_id, reasons) values (v_sub, p_assignment, v_school, array['grade:' || v_g])
      on conflict (submission_id) do update set reasons = (select array_agg(distinct r) from unnest(public.iv_samples.reasons || excluded.reasons) r);
    end if;
    v_sub := null;
  end loop;
  -- every resubmission
  insert into public.iv_samples (submission_id, assignment_id, school_id, reasons)
  select g.submission_id, p_assignment, v_school, array['resubmission'] from pg_temp.awj_graded g where g.is_resub
  on conflict (submission_id) do update set reasons = (select array_agg(distinct r) from unnest(public.iv_samples.reasons || excluded.reasons) r);
  -- every marker's work
  for v_t in select distinct g.marker from pg_temp.awj_graded g where g.marker is not null loop
    if not exists (select 1 from public.iv_samples x join pg_temp.awj_graded g on g.submission_id = x.submission_id
                   where x.assignment_id = p_assignment and g.marker = v_t) then
      insert into public.iv_samples (submission_id, assignment_id, school_id, reasons)
      select g.submission_id, p_assignment, v_school, array['teacher'] from pg_temp.awj_graded g where g.marker = v_t order by random() limit 1
      on conflict (submission_id) do nothing;
    end if;
  end loop;
  -- random up to the ratio
  insert into public.iv_samples (submission_id, assignment_id, school_id, reasons)
  select g.submission_id, p_assignment, v_school, array['random'] from pg_temp.awj_graded g
  where not exists (select 1 from public.iv_samples x where x.submission_id = g.submission_id)
  order by random()
  limit greatest(0, v_target - (select count(*) from public.iv_samples x where x.assignment_id = p_assignment))
  on conflict (submission_id) do nothing;

  perform public.iv_distribute(p_assignment, p_by);
  update public.assignments set grades_approved_at = null where id = p_assignment;
  insert into public.iv_log (school_id, assignment_id, actor, action, note)
  values (v_school, p_assignment, p_by, 'sample_built', (select count(*) from public.iv_samples where assignment_id = p_assignment)::text);
  return (select count(*)::integer from public.iv_samples where assignment_id = p_assignment);
end $$;

-- Feedback sent / re-sent: resubmissions join the sample, a disagreed item re-opens, a fully graded
-- assignment without a sample gets one.
create or replace function public.feedback_iv_sample()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  v_a    uuid := new.assignment_id;
  v_kind text;
begin
  select kind into v_kind from public.assignments where id = v_a;
  if v_kind is distinct from 'official' then return null; end if;
  -- any re-grade of a decided sample item sends it back to the verifier
  update public.iv_samples set status = 'open', decided_by = null, decided_at = null
  where submission_id = new.submission_id and status <> 'open';
  if found then
    update public.assignments set grades_approved_at = null where id = v_a;
    insert into public.iv_log (school_id, assignment_id, submission_id, actor, action)
    select school_id, v_a, new.submission_id, auth.uid(), 'regraded' from public.iv_samples where submission_id = new.submission_id;
  end if;
  if exists (select 1 from public.iv_samples where assignment_id = v_a) then
    if exists (select 1 from public.submissions where id = new.submission_id and is_resubmission)
       and not exists (select 1 from public.iv_samples where submission_id = new.submission_id) then
      insert into public.iv_samples (submission_id, assignment_id, school_id, reasons)
      select new.submission_id, v_a, c.school_id, array['resubmission']
      from public.assignments a join public.classes c on c.id = a.class_id where a.id = v_a;
      update public.assignments set grades_approved_at = null where id = v_a;
      perform public.iv_distribute(v_a, null);
    end if;
  elsif not exists (select 1 from public.submissions s where s.assignment_id = v_a and s.is_latest
                    and not exists (select 1 from public.feedback f where f.submission_id = s.id)) then
    perform public.build_sample(v_a, null);
  end if;
  return null;
end $$;
create trigger feedback_iv_sample after insert or update of grade, marks, body, sent_at on public.feedback
  for each row execute function public.feedback_iv_sample();

revoke all on function public.sample_grade(uuid), public.iv_distribute(uuid, uuid), public.build_sample(uuid, uuid),
  public.feedback_iv_sample() from public, anon, authenticated;

-- Coordinator: (re)pick the sample of a graded assignment now (e.g. graded before this migration).
create or replace function public.iv_build_sample(p_assignment uuid)
returns integer language plpgsql security definer set search_path = ''
as $$
begin
  if not public.i_am_coordinator() or not exists (
    select 1 from public.assignments a join public.classes c on c.id = a.class_id
    where a.id = p_assignment and c.school_id = public.my_school_id() and a.kind = 'official') then
    raise exception 'AWJ_FORBIDDEN';
  end if;
  return public.build_sample(p_assignment, auth.uid());
end $$;

create or replace function public.iv_assign(p_submission uuid, p_verifier uuid)
returns void language plpgsql security definer set search_path = ''
as $$
declare v_x public.iv_samples; v_teacher uuid;
begin
  select * into v_x from public.iv_samples where submission_id = p_submission;
  if v_x.submission_id is null or not public.i_am_coordinator() or v_x.school_id <> public.my_school_id() then raise exception 'AWJ_FORBIDDEN'; end if;
  if v_x.status <> 'open' then raise exception 'AWJ_ALREADY_DECIDED'; end if;
  if p_verifier is not null then
    select c.teacher_id into v_teacher from public.assignments a join public.classes c on c.id = a.class_id where a.id = v_x.assignment_id;
    if not exists (select 1 from public.profiles p where p.id = p_verifier and p.school_id = v_x.school_id and p.approval = 'approved'
                   and not p.disabled and ((p.role = 'teacher' and p.is_verifier) or p.role = 'coordinator'))
       or p_verifier = v_teacher
       or exists (select 1 from public.feedback f where f.submission_id = p_submission and f.sent_by = p_verifier) then
      raise exception 'AWJ_INVALID_VERIFIER';
    end if;
  end if;
  update public.iv_samples set verifier_id = p_verifier, assigned_by = auth.uid(), assigned_at = case when p_verifier is null then null else now() end
  where submission_id = p_submission;
  insert into public.iv_log (school_id, assignment_id, submission_id, actor, action, note)
  values (v_x.school_id, v_x.assignment_id, p_submission, auth.uid(), 'assigned', p_verifier::text);
end $$;

create or replace function public.iv_auto_assign(p_assignment uuid)
returns integer language plpgsql security definer set search_path = ''
as $$
begin
  if not public.i_am_coordinator() or not exists (
    select 1 from public.iv_samples where assignment_id = p_assignment and school_id = public.my_school_id()) then
    raise exception 'AWJ_FORBIDDEN';
  end if;
  return public.iv_distribute(p_assignment, auth.uid());
end $$;

-- One sample item as JSON (lists).
create or replace function public.iv_item(p_submission uuid)
returns jsonb language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'submission_id', x.submission_id, 'assignment_id', x.assignment_id, 'assignment', a.title,
    'class_name', c.name, 'teacher', t.full_name, 'teacher_id', c.teacher_id,
    'owner', coalesce(g.name, st.full_name), 'is_group', s.owner_group is not null,
    'version', s.version, 'grade', public.sample_grade(s.id), 'is_resubmission', coalesce(s.is_resubmission, false),
    'reasons', to_jsonb(x.reasons), 'status', x.status, 'reason', x.reason, 'action', x.action,
    'verifier_id', x.verifier_id, 'verifier', v.full_name, 'assigned_at', x.assigned_at,
    'decided_by', d.full_name, 'decided_at', x.decided_at
  )
  from public.iv_samples x
  join public.submissions s on s.id = x.submission_id
  join public.assignments a on a.id = x.assignment_id
  join public.classes c on c.id = a.class_id
  join public.profiles t on t.id = c.teacher_id
  left join public.groups g on g.id = s.owner_group
  left join public.profiles st on st.id = s.owner_student
  left join public.profiles v on v.id = x.verifier_id
  left join public.profiles d on d.id = x.decided_by
  where x.submission_id = p_submission
$$;
revoke all on function public.iv_item(uuid) from public, anon, authenticated;

-- Verifier: my sample items. Coordinator: mine + unassigned ones.
create or replace function public.iv_my_samples()
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
begin
  if not public.can_verify() then raise exception 'AWJ_FORBIDDEN'; end if;
  return coalesce((
    select jsonb_agg(public.iv_item(x.submission_id) order by (x.status <> 'open'), x.created_at)
    from public.iv_samples x
    where x.school_id = public.my_school_id()
      and (x.verifier_id = auth.uid() or (public.i_am_coordinator() and x.verifier_id is null))
  ), '[]'::jsonb);
end $$;

-- Coordinator distribution page: every sample item, verifiers, graded assignments without a sample.
create or replace function public.iv_samples_overview()
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare v_school uuid := public.my_school_id();
begin
  if not public.i_am_coordinator() then raise exception 'AWJ_FORBIDDEN'; end if;
  return jsonb_build_object(
    'policy', public.quality_policy(),
    'items', coalesce((select jsonb_agg(public.iv_item(x.submission_id) order by x.created_at desc, x.submission_id)
                       from public.iv_samples x where x.school_id = v_school), '[]'::jsonb),
    'assignments', coalesce((
      select jsonb_agg(jsonb_build_object('id', a.id, 'title', a.title, 'class_name', c.name, 'teacher_id', c.teacher_id,
                                          'grades_approved_at', a.grades_approved_at) order by a.title)
      from public.assignments a join public.classes c on c.id = a.class_id
      where c.school_id = v_school and exists (select 1 from public.iv_samples x where x.assignment_id = a.id)), '[]'::jsonb),
    'unsampled', coalesce((
      select jsonb_agg(jsonb_build_object('id', a.id, 'title', a.title, 'class_name', c.name,
        'graded', (select count(*) from public.submissions s where s.assignment_id = a.id and s.is_latest
                   and exists (select 1 from public.feedback f where f.submission_id = s.id))) order by a.title)
      from public.assignments a join public.classes c on c.id = a.class_id
      where c.school_id = v_school and a.kind = 'official' and a.status = 'published'
        and not exists (select 1 from public.iv_samples x where x.assignment_id = a.id)
        and exists (select 1 from public.feedback f where f.assignment_id = a.id)), '[]'::jsonb),
    'verifiers', coalesce((
      select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.full_name, 'role', p.role,
        'open', (select count(*) from public.iv_samples y where y.verifier_id = p.id and y.status = 'open')) order by p.role desc, p.full_name)
      from public.profiles p where p.school_id = v_school and p.approval = 'approved' and not p.disabled
        and ((p.role = 'teacher' and p.is_verifier) or p.role = 'coordinator')), '[]'::jsonb)
  );
end $$;

-- Everything the verifier needs to judge one sampled submission (and the printable form).
create or replace function public.iv_sample_view(p_submission uuid)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare v_s public.submissions;
begin
  if not public.can_read_sample(p_submission) then raise exception 'AWJ_FORBIDDEN'; end if;
  select * into v_s from public.submissions where id = p_submission;
  return jsonb_build_object(
    'item', public.iv_item(p_submission),
    'can_decide', public.can_verify_submission(p_submission),
    'assignment', public.iv_assignment_view_base(v_s.assignment_id),
    'submitted_at', v_s.submitted_at, 'is_late', v_s.is_late, 'declared_at', v_s.declared_at, 'source', v_s.source,
    'submitter', (select full_name from public.profiles where id = v_s.submitted_by),
    'answers', v_s.answers,
    'files', coalesce((select jsonb_agg(jsonb_build_object('id', f.id, 'path', f.path, 'file_name', f.file_name, 'mime', f.mime,
                                                           'kind', f.kind, 'size_bytes', f.size_bytes, 'task', t.letter) order by t.letter, f.position)
                       from public.submission_files f join public.tasks t on t.id = f.task_id where f.submission_id = p_submission), '[]'::jsonb),
    'students', coalesce((
      select jsonb_agg(jsonb_build_object(
        'student_id', m.id, 'name', m.full_name,
        'marks', public.effective_marks(p_submission, m.id),
        'feedback', (select jsonb_build_object('grade', f.grade, 'result', f.result, 'body', f.body, 'sent_at', f.sent_at,
                                               'teacher_declared_at', f.teacher_declared_at, 'sent_by', sb.full_name)
                     from public.feedback f left join public.profiles sb on sb.id = f.sent_by
                     where f.submission_id = p_submission and f.student_id = m.id)) order by m.full_name)
      from public.profiles m
      where (v_s.owner_student is not null and m.id = v_s.owner_student)
         or (v_s.owner_group is not null and m.id in (select cm.student_id from public.class_members cm where cm.group_id = v_s.owner_group))
    ), '[]'::jsonb),
    'log', coalesce((select jsonb_agg(jsonb_build_object('action', l.action, 'note', l.note, 'at', l.at, 'actor', p.full_name) order by l.at)
                     from public.iv_log l left join public.profiles p on p.id = l.actor where l.submission_id = p_submission), '[]'::jsonb)
  );
end $$;

-- Same brief without the caller check (used inside iv_sample_view, which checks access itself).
create or replace function public.iv_assignment_view_base(p_assignment uuid)
returns jsonb language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'id', a.id, 'title', a.title, 'due_at', a.due_at, 'submission_mode', a.submission_mode,
    'grades_approved_at', a.grades_approved_at, 'file_path', a.file_path, 'file_name', a.file_name,
    'class_name', c.name, 'unit', c.unit_name,
    'teacher', (select full_name from public.profiles where id = c.teacher_id),
    'school', (select name from public.schools where id = c.school_id),
    'tasks', coalesce((
      select jsonb_agg(jsonb_build_object('id', t.id, 'letter', t.letter, 'title', t.title,
        'criteria', coalesce((select jsonb_agg(jsonb_build_object('id', k.id, 'code', k.code, 'level', k.level, 'verb', k.verb,
                                                                  'description', k.description) order by k.position)
                              from public.criteria k where k.task_id = t.id), '[]'::jsonb)) order by t.letter)
      from public.tasks t where t.assignment_id = a.id), '[]'::jsonb)
  )
  from public.assignments a join public.classes c on c.id = a.class_id where a.id = p_assignment
$$;
revoke all on function public.iv_assignment_view_base(uuid) from public, anon, authenticated;

create or replace function public.iv_decide_sample(p_submission uuid, p_agree boolean, p_reason text default null, p_action text default null)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_x      public.iv_samples;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_action text := nullif(btrim(coalesce(p_action, '')), '');
  v_done   boolean;
begin
  select * into v_x from public.iv_samples where submission_id = p_submission for update;
  if v_x.submission_id is null or not public.can_verify_submission(p_submission) then raise exception 'AWJ_FORBIDDEN'; end if;
  if v_x.status <> 'open' then raise exception 'AWJ_ALREADY_DECIDED'; end if;
  if p_agree is null then raise exception 'AWJ_INVALID'; end if;
  if not p_agree and (v_reason is null or char_length(v_reason) < 3 or v_action is null or char_length(v_action) < 3) then
    raise exception 'AWJ_REASON_REQUIRED';
  end if;
  if char_length(coalesce(v_reason, '')) > 1000 or char_length(coalesce(v_action, '')) > 1000 then raise exception 'AWJ_NOTE_TOO_LONG'; end if;

  update public.iv_samples set status = case when p_agree then 'agreed' else 'disagreed' end,
    reason = case when p_agree then v_reason else v_reason end, action = case when p_agree then null else v_action end,
    decided_by = auth.uid(), decided_at = now(),
    verifier_id = coalesce(verifier_id, auth.uid())
  where submission_id = p_submission;
  insert into public.iv_log (school_id, assignment_id, submission_id, actor, action, note)
  values (v_x.school_id, v_x.assignment_id, p_submission, auth.uid(), case when p_agree then 'agreed' else 'disagreed' end,
          case when p_agree then v_reason else v_reason || ' — ' || v_action end);

  v_done := not exists (select 1 from public.iv_samples where assignment_id = v_x.assignment_id and status <> 'agreed');
  if v_done then
    update public.assignments set grades_approved_at = now() where id = v_x.assignment_id;
    insert into public.iv_log (school_id, assignment_id, actor, action) values (v_x.school_id, v_x.assignment_id, auth.uid(), 'grades_approved');
  else
    update public.assignments set grades_approved_at = null where id = v_x.assignment_id;
  end if;
  return jsonb_build_object('status', case when p_agree then 'agreed' else 'disagreed' end, 'grades_approved', v_done);
end $$;

-- Teacher: what came back from internal verification (assignments to change, grades disagreed).
create or replace function public.iv_teacher_returns()
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
begin
  if not coalesce(public.my_role() = 'teacher', false) then raise exception 'AWJ_FORBIDDEN'; end if;
  return jsonb_build_object(
    'assignments', coalesce((
      select jsonb_agg(jsonb_build_object('id', a.id, 'title', a.title, 'class_name', c.name, 'iv_state', a.iv_state,
                                          'iv_note', a.iv_note, 'iv_at', a.iv_at, 'iv_by', v.full_name) order by a.iv_at desc nulls last)
      from public.assignments a join public.classes c on c.id = a.class_id left join public.profiles v on v.id = a.iv_by
      where c.teacher_id = auth.uid() and a.iv_state in ('pending', 'changes')), '[]'::jsonb),
    'samples', coalesce((
      select jsonb_agg(public.iv_item(x.submission_id) order by x.decided_at desc)
      from public.iv_samples x join public.assignments a on a.id = x.assignment_id join public.classes c on c.id = a.class_id
      where c.teacher_id = auth.uid() and x.status = 'disagreed'), '[]'::jsonb)
  );
end $$;

-- ---------------------------------------------------------------- issues (القضايا)

create or replace function public.iv_issues()
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare v_school uuid := public.my_school_id();
begin
  if not public.i_am_coordinator() then raise exception 'AWJ_FORBIDDEN'; end if;
  return jsonb_build_object(
    -- disagreed grades: open until the teacher re-grades and the verifier agrees
    'grades', coalesce((
      select jsonb_agg(public.iv_item(x.submission_id) || jsonb_build_object('closed', x.status = 'agreed')
                       order by (x.status = 'agreed'), x.decided_at desc)
      from public.iv_samples x
      where x.school_id = v_school
        and (x.status = 'disagreed' or (x.status <> 'disagreed' and exists (
          select 1 from public.iv_log l where l.submission_id = x.submission_id and l.action = 'disagreed')))), '[]'::jsonb),
    -- confirmed copying: open until the coordinator closes it
    'copies', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', sp.id, 'assignment_id', sp.assignment_id, 'assignment', a.title, 'class_name', c.name, 'teacher', t.full_name,
        'kind', sp.kind, 'score', sp.score, 'resolved_at', sp.resolved_at,
        'a', coalesce((select name from public.groups where id = sp.owner_a), (select full_name from public.profiles where id = sp.owner_a)),
        'b', coalesce((select name from public.groups where id = sp.owner_b), (select full_name from public.profiles where id = sp.owner_b)),
        'closed', sp.closed_at is not null, 'closed_at', sp.closed_at) order by (sp.closed_at is not null), sp.resolved_at desc)
      from public.similarity_pairs sp
      join public.assignments a on a.id = sp.assignment_id join public.classes c on c.id = a.class_id
      join public.profiles t on t.id = c.teacher_id
      where c.school_id = v_school and sp.status = 'confirmed'), '[]'::jsonb)
  );
end $$;

create or replace function public.close_copy_case(p_pair uuid)
returns void language plpgsql security definer set search_path = ''
as $$
declare v_school uuid; v_a uuid;
begin
  select c.school_id, sp.assignment_id into v_school, v_a from public.similarity_pairs sp
  join public.assignments a on a.id = sp.assignment_id join public.classes c on c.id = a.class_id
  where sp.id = p_pair and sp.status = 'confirmed';
  if v_school is null or not public.i_am_coordinator() or v_school <> public.my_school_id() then raise exception 'AWJ_FORBIDDEN'; end if;
  update public.similarity_pairs set closed_by = auth.uid(), closed_at = now() where id = p_pair and closed_at is null;
  insert into public.iv_log (school_id, assignment_id, actor, action, note) values (v_school, v_a, auth.uid(), 'copy_closed', p_pair::text);
end $$;

-- ---------------------------------------------------------------- official export: approved grades only

alter function public.assignment_export(uuid) rename to assignment_export_base;
revoke all on function public.assignment_export_base(uuid) from public, anon, authenticated;

create or replace function public.assignment_export(p_assignment uuid)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  v_x  jsonb := public.assignment_export_base(p_assignment);   -- checks: teacher of the class, official
  v_ok timestamptz := (select grades_approved_at from public.assignments where id = p_assignment);
  v_iv boolean := (select s.iv_required from public.assignments a join public.classes c on c.id = a.class_id
                   join public.schools s on s.id = c.school_id where a.id = p_assignment);
begin
  -- policy off: no verification gate (as before 019)
  if v_ok is not null or not coalesce(v_iv, true) then
    return v_x || jsonb_build_object('grades_approved_at', v_ok, 'iv_required', coalesce(v_iv, true));
  end if;
  return v_x || jsonb_build_object(
    'grades_approved_at', null, 'iv_required', true,
    'rows', coalesce((select jsonb_agg(r || jsonb_build_object('grade', null, 'grade_pending', r ->> 'grade' is not null,
                                                               'feedback', case when r -> 'feedback' = 'null'::jsonb or r -> 'feedback' is null then r -> 'feedback'
                                                                                else (r -> 'feedback') || jsonb_build_object('grade', null) end)
                                       order by ord)
                      from jsonb_array_elements(v_x -> 'rows') with ordinality e(r, ord)), '[]'::jsonb));
end $$;

-- ---------------------------------------------------------------- grants

revoke all on function public.set_verifier(uuid, boolean), public.role_audit_list(), public.quality_policy(),
  public.set_quality_policy(boolean, integer), public.iv_pending_assignments(), public.iv_assignment_view(uuid),
  public.iv_decide_assignment(uuid, boolean, text), public.iv_build_sample(uuid), public.iv_assign(uuid, uuid),
  public.iv_auto_assign(uuid), public.iv_my_samples(), public.iv_samples_overview(), public.iv_sample_view(uuid),
  public.iv_decide_sample(uuid, boolean, text, text), public.iv_teacher_returns(), public.iv_issues(),
  public.close_copy_case(uuid), public.assignment_export(uuid) from public, anon;
grant execute on function public.set_verifier(uuid, boolean), public.role_audit_list(), public.quality_policy(),
  public.set_quality_policy(boolean, integer), public.iv_pending_assignments(), public.iv_assignment_view(uuid),
  public.iv_decide_assignment(uuid, boolean, text), public.iv_build_sample(uuid), public.iv_assign(uuid, uuid),
  public.iv_auto_assign(uuid), public.iv_my_samples(), public.iv_samples_overview(), public.iv_sample_view(uuid),
  public.iv_decide_sample(uuid, boolean, text, text), public.iv_teacher_returns(), public.iv_issues(),
  public.close_copy_case(uuid), public.assignment_export(uuid) to authenticated;
