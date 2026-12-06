-- 027: pg_safeupdate rejects the unqualified DELETE used to clear this temporary table.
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
  from public.assignments a
  join public.classes c on c.id = a.class_id
  join public.schools s on s.id = c.school_id
  where a.id = p_assignment and a.kind = 'official';
  if v_school is null then return 0; end if;

  create temporary table if not exists pg_temp.awj_graded (
    submission_id uuid primary key,
    grade text,
    is_resub boolean,
    marker uuid
  ) on commit drop;
  truncate table pg_temp.awj_graded;

  insert into pg_temp.awj_graded
  select s.id, public.sample_grade(s.id), coalesce(s.is_resubmission, false),
         (select f.sent_by from public.feedback f where f.submission_id = s.id order by f.sent_at desc limit 1)
  from public.submissions s
  where s.assignment_id = p_assignment and s.is_latest
    and exists (select 1 from public.feedback f where f.submission_id = s.id);
  select count(*) into v_total from pg_temp.awj_graded;
  if v_total = 0 then return 0; end if;
  v_target := greatest(1, ceil(v_total * v_pct / 100.0)::integer);

  -- one of each grade
  foreach v_g in array array['D', 'M', 'P', 'U'] loop
    select g.submission_id into v_sub
    from pg_temp.awj_graded g
    where g.grade = v_g
    order by random()
    limit 1;
    if v_sub is not null then
      insert into public.iv_samples (submission_id, assignment_id, school_id, reasons)
      values (v_sub, p_assignment, v_school, array['grade:' || v_g])
      on conflict (submission_id) do update
        set reasons = (select array_agg(distinct r) from unnest(public.iv_samples.reasons || excluded.reasons) r);
    end if;
    v_sub := null;
  end loop;

  -- every resubmission
  insert into public.iv_samples (submission_id, assignment_id, school_id, reasons)
  select g.submission_id, p_assignment, v_school, array['resubmission']
  from pg_temp.awj_graded g
  where g.is_resub
  on conflict (submission_id) do update
    set reasons = (select array_agg(distinct r) from unnest(public.iv_samples.reasons || excluded.reasons) r);

  -- every marker's work
  for v_t in select distinct g.marker from pg_temp.awj_graded g where g.marker is not null loop
    if not exists (
      select 1
      from public.iv_samples x
      join pg_temp.awj_graded g on g.submission_id = x.submission_id
      where x.assignment_id = p_assignment and g.marker = v_t
    ) then
      insert into public.iv_samples (submission_id, assignment_id, school_id, reasons)
      select g.submission_id, p_assignment, v_school, array['teacher']
      from pg_temp.awj_graded g
      where g.marker = v_t
      order by random()
      limit 1
      on conflict (submission_id) do nothing;
    end if;
  end loop;

  -- random up to the ratio
  insert into public.iv_samples (submission_id, assignment_id, school_id, reasons)
  select g.submission_id, p_assignment, v_school, array['random']
  from pg_temp.awj_graded g
  where not exists (select 1 from public.iv_samples x where x.submission_id = g.submission_id)
  order by random()
  limit greatest(0, v_target - (select count(*) from public.iv_samples x where x.assignment_id = p_assignment))
  on conflict (submission_id) do nothing;

  perform public.iv_distribute(p_assignment, p_by);
  update public.assignments set grades_approved_at = null where id = p_assignment;
  insert into public.iv_log (school_id, assignment_id, actor, action, note)
  values (
    v_school, p_assignment, p_by, 'sample_built',
    (select count(*) from public.iv_samples where assignment_id = p_assignment)::text
  );
  return (select count(*)::integer from public.iv_samples where assignment_id = p_assignment);
end $$;
