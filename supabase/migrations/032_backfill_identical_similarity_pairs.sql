-- 032: backfill exact file matches missed when the older matcher excluded classmates in individual groups.
-- Migration 030 fixed future comparisons; existing submissions need to be refreshed once.
do $$
declare
  v_pair record;
  v_a public.submissions;
  v_b public.submissions;
begin
  for v_pair in
    select distinct
      s1.assignment_id,
      s1.id as submission_a,
      s2.id as submission_b,
      (a.submission_mode = 'individual') as individual_mode
    from public.submissions s1
    join public.assignments a on a.id = s1.assignment_id and a.kind = 'official'
    join public.submission_files f1 on f1.submission_id = s1.id
    join public.submissions s2
      on s2.assignment_id = s1.assignment_id
     and s2.is_latest
     and s2.id > s1.id
     and coalesce(s1.owner_student, s1.owner_group)
         is distinct from coalesce(s2.owner_student, s2.owner_group)
    join public.submission_files f2
      on f2.submission_id = s2.id
     and f2.sha256 = f1.sha256
    where s1.is_latest
      and f1.sha256 is not null
      and not exists (
        select 1
        from public.similarity_pairs p
        where p.assignment_id = s1.assignment_id
          and p.owner_a = least(coalesce(s1.owner_student, s1.owner_group), coalesce(s2.owner_student, s2.owner_group))
          and p.owner_b = greatest(coalesce(s1.owner_student, s1.owner_group), coalesce(s2.owner_student, s2.owner_group))
      )
  loop
    select * into v_a from public.submissions where id = v_pair.submission_a;
    select * into v_b from public.submissions where id = v_pair.submission_b;
    perform public.sim_store(v_pair.assignment_id, v_a, v_b, v_pair.individual_mode);
  end loop;
end
$$;
