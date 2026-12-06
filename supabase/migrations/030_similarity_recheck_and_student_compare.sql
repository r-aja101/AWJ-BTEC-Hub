-- 030: surface deferred similarity failures, prioritize exact hashes, and compare two selected students.
alter table public.submissions
  add column similarity_status text not null default 'complete'
  check (similarity_status in ('pending', 'complete', 'failed'));

create index submissions_similarity_status_idx
  on public.submissions (assignment_id, similarity_status)
  where is_latest;

-- Exact SHA-256 matches are returned before image/text scoring is evaluated.
create or replace function public.sim_matches(p_a uuid, p_b uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with exact_matches as (
    select jsonb_build_object(
      'kind', 'identical',
      'score', 100,
      'file_a', fa.id,
      'file_b', fb.id,
      'sha_a', fa.sha256,
      'sha_b', fb.sha256
    ) as item
    from public.submission_files fa
    join public.submission_files fb on fb.submission_id = p_b
    where fa.submission_id = p_a
      and fa.sha256 = fb.sha256
  ),
  nonidentical as materialized (
    select
      fa.id as file_a,
      fb.id as file_b,
      fa.sha256 as sha_a,
      fb.sha256 as sha_b,
      fa.kind as kind_a,
      fb.kind as kind_b,
      fa.dhash as dhash_a,
      fb.dhash as dhash_b,
      fa.shingles as shingles_a,
      fb.shingles as shingles_b
    from public.submission_files fa
    join public.submission_files fb on fb.submission_id = p_b
    where fa.submission_id = p_a
      and fa.sha256 is distinct from fb.sha256
  ),
  scored as (
    select jsonb_build_object(
      'kind', k.kind,
      'score', case k.kind
        when 'image' then round(100 - metrics.distance * 100.0 / 64)::integer
        else floor(metrics.text_score * 100)::integer
      end,
      'file_a', n.file_a,
      'file_b', n.file_b,
      'sha_a', n.sha_a,
      'sha_b', n.sha_b
    ) as item
    from nonidentical n
    cross join lateral (
      select
        case when n.kind_a = 'image' and n.kind_b = 'image'
                  and n.dhash_a is not null and n.dhash_b is not null
                  and n.dhash_a not in ('0000000000000000', 'ffffffffffffffff')
                  and n.dhash_b not in ('0000000000000000', 'ffffffffffffffff')
             then public.sim_hamming(n.dhash_a, n.dhash_b) end as distance,
        case when n.kind_a in ('pdf', 'word') and n.kind_b in ('pdf', 'word')
                  and cardinality(n.shingles_a) >= 8 and cardinality(n.shingles_b) >= 8
                  and n.shingles_a && n.shingles_b
             then public.sim_jaccard(n.shingles_a, n.shingles_b) end as text_score
    ) metrics
    cross join lateral (
      select case
        when metrics.distance <= 6 then 'image'
        when metrics.text_score > 0.6 then 'text'
      end as kind
    ) k
    where metrics.distance <= 6 or metrics.text_score > 0.6
  )
  select coalesce(
    jsonb_agg(matches.item order by (matches.item ->> 'score')::integer desc, matches.item ->> 'kind'),
    '[]'::jsonb
  )
  from (
    select item from exact_matches
    union all
    select item from scored
  ) matches
$$;

-- Compare different owners, including classmates in the same group when the assignment is individual.
create or replace function public.sim_store(
  p_assignment uuid,
  p_x public.submissions,
  p_y public.submissions,
  p_individual boolean
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_kx uuid := coalesce(p_x.owner_student, p_x.owner_group);
  v_ky uuid := coalesce(p_y.owner_student, p_y.owner_group);
  v_sa public.submissions;
  v_sb public.submissions;
  v_m jsonb;
  v_old public.similarity_pairs;
  v_new boolean;
begin
  if v_kx is null or v_ky is null or v_kx = v_ky then return; end if;
  if v_kx < v_ky then v_sa := p_x; v_sb := p_y; else v_sa := p_y; v_sb := p_x; end if;
  select * into v_old
  from public.similarity_pairs
  where assignment_id = p_assignment and owner_a = least(v_kx, v_ky) and owner_b = greatest(v_kx, v_ky);
  if v_old.status = 'confirmed' then return; end if;

  v_m := public.sim_matches(v_sa.id, v_sb.id);
  if jsonb_array_length(v_m) = 0 then
    delete from public.similarity_pairs where id = v_old.id;
    return;
  end if;
  if v_old.id is null then
    insert into public.similarity_pairs (assignment_id, owner_a, owner_b, sub_a, sub_b, kind, score, matches)
    values (p_assignment, least(v_kx, v_ky), greatest(v_kx, v_ky), v_sa.id, v_sb.id,
            v_m -> 0 ->> 'kind', (v_m -> 0 ->> 'score')::integer, v_m);
    return;
  end if;

  v_new := exists (
    select 1 from jsonb_array_elements(v_m) n
    where not exists (
      select 1 from jsonb_array_elements(v_old.matches) o
      where o ->> 'sha_a' = n ->> 'sha_a' and o ->> 'sha_b' = n ->> 'sha_b'
    )
  );
  update public.similarity_pairs
     set sub_a = v_sa.id,
         sub_b = v_sb.id,
         kind = v_m -> 0 ->> 'kind',
         score = (v_m -> 0 ->> 'score')::integer,
         matches = v_m,
         updated_at = now(),
         status = case when status = 'not_copy' and v_new then 'open' else status end,
         resolved_by = case when status = 'not_copy' and v_new then null else resolved_by end,
         resolved_at = case when status = 'not_copy' and v_new then null else resolved_at end
   where id = v_old.id;
end
$$;

-- A fresh official submission begins as pending until its out-of-band comparison finishes.
create or replace function public.submit_assignment(
  p_assignment uuid,
  p_files jsonb,
  p_answers jsonb default '[]'::jsonb,
  p_confirmed integer[] default null,
  p_declared boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_result jsonb;
  v_submission uuid;
begin
  perform set_config('awj.defer_similarity', 'on', true);
  if coalesce(p_declared, false) then
    perform set_config('awj.declared', 'on', true);
  end if;
  v_result := public.submit_assignment_base(p_assignment, p_files, p_answers, p_confirmed);
  v_submission := nullif(v_result ->> 'id', '')::uuid;
  update public.submissions s
     set similarity_status = 'pending'
    from public.assignments a
   where s.id = v_submission and a.id = s.assignment_id and a.kind = 'official';
  return v_result;
end
$$;

-- Fast first pass compares stored SHA-256 values while browser text extraction continues.
create or replace function public.refresh_submission_similarity_fast(p_submission uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_assignment uuid;
  v_kind text;
begin
  select s.assignment_id, a.kind
    into v_assignment, v_kind
    from public.submissions s
    join public.assignments a on a.id = s.assignment_id
   where s.id = p_submission
     and s.is_latest
     and public.in_class(a.class_id)
     and (
       s.owner_student = auth.uid()
       or exists (
         select 1 from public.class_members m
         where m.class_id = a.class_id and m.student_id = auth.uid() and m.group_id = s.owner_group
       )
     );
  if not found or v_kind <> 'official' then raise exception 'AWJ_FORBIDDEN'; end if;
  begin
    perform public.refresh_similarity(v_assignment, p_submission);
    return true;
  exception when others then
    update public.submissions
       set similarity_status = 'failed'
     where id = p_submission and is_latest;
    return false;
  end;
end
$$;

-- Final pass records success/failure without changing the submission itself.
drop function public.refresh_submission_similarity(uuid);
create function public.refresh_submission_similarity(p_submission uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_assignment uuid;
  v_kind text;
begin
  select s.assignment_id, a.kind
    into v_assignment, v_kind
    from public.submissions s
    join public.assignments a on a.id = s.assignment_id
   where s.id = p_submission
     and s.is_latest
     and public.in_class(a.class_id)
     and (
       s.owner_student = auth.uid()
       or exists (
         select 1 from public.class_members m
         where m.class_id = a.class_id and m.student_id = auth.uid() and m.group_id = s.owner_group
       )
     );
  if not found or v_kind <> 'official' then raise exception 'AWJ_FORBIDDEN'; end if;
  begin
    perform public.refresh_similarity(v_assignment, p_submission);
  exception when others then
    update public.submissions
       set similarity_status = 'failed'
     where id = p_submission and is_latest;
    return false;
  end;
  update public.submissions
     set similarity_status = 'complete'
   where id = p_submission and is_latest;
  return true;
end
$$;
revoke all on function public.refresh_submission_similarity(uuid) from public, anon, authenticated;
grant execute on function public.refresh_submission_similarity(uuid) to authenticated;

create or replace function public.mark_submission_similarity_failed(p_submission uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (
    select 1
    from public.submissions s
    join public.assignments a on a.id = s.assignment_id
    where s.id = p_submission
      and s.is_latest
      and a.kind = 'official'
      and public.in_class(a.class_id)
      and (
        s.owner_student = auth.uid()
        or exists (
          select 1 from public.class_members m
          where m.class_id = a.class_id and m.student_id = auth.uid() and m.group_id = s.owner_group
        )
      )
  ) then raise exception 'AWJ_FORBIDDEN'; end if;
  update public.submissions set similarity_status = 'failed'
   where id = p_submission and is_latest;
end
$$;

create or replace function public.recheck_assignment_similarity(p_assignment uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not coalesce(public.my_role() = 'teacher', false)
     or not exists (
       select 1 from public.assignments a
       where a.id = p_assignment and a.kind = 'official' and public.teaches_class(a.class_id)
     ) then
    raise exception 'AWJ_FORBIDDEN';
  end if;

  update public.submissions set similarity_status = 'pending'
   where assignment_id = p_assignment and is_latest;
  begin
    perform public.refresh_similarity(p_assignment, null);
  exception when others then
    update public.submissions set similarity_status = 'failed'
     where assignment_id = p_assignment and is_latest;
    return false;
  end;
  update public.submissions set similarity_status = 'complete'
   where assignment_id = p_assignment and is_latest;
  return true;
end
$$;

create or replace function public.mark_assignment_similarity_failed(p_assignment uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not coalesce(public.my_role() = 'teacher', false)
     or not exists (
       select 1 from public.assignments a
       where a.id = p_assignment and a.kind = 'official' and public.teaches_class(a.class_id)
     ) then
    raise exception 'AWJ_FORBIDDEN';
  end if;
  update public.submissions set similarity_status = 'failed'
   where assignment_id = p_assignment and is_latest;
end
$$;

-- Selected student comparison is display-only: it reads current submissions and writes no state.
create or replace function public.compare_assignment_students(
  p_assignment uuid,
  p_student_a uuid,
  p_student_b uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_assignment public.assignments;
  v_school uuid;
  v_sub_a public.submissions;
  v_sub_b public.submissions;
  v_matches jsonb;
  v_match jsonb;
  v_name_a text;
  v_name_b text;
begin
  if p_student_a is null or p_student_b is null or p_student_a = p_student_b then
    raise exception 'AWJ_INVALID_TARGET';
  end if;
  select a.* into v_assignment
  from public.assignments a
  where a.id = p_assignment and a.kind = 'official';
  if v_assignment.id is null then raise exception 'AWJ_NOT_FOUND'; end if;
  select c.school_id into v_school
  from public.classes c where c.id = v_assignment.class_id;
  if not (
    (coalesce(public.my_role() = 'teacher', false) and public.teaches_class(v_assignment.class_id))
    or
    (coalesce(public.my_role() = 'coordinator', false) and v_school = public.my_school_id())
  ) then
    raise exception 'AWJ_FORBIDDEN';
  end if;

  if not exists (
    select 1 from public.class_members m
    join public.profiles p on p.id = m.student_id
    where m.class_id = v_assignment.class_id and m.student_id = p_student_a
      and p.school_id = v_school and p.role = 'student' and p.approval = 'approved' and not p.disabled
  ) or not exists (
    select 1 from public.class_members m
    join public.profiles p on p.id = m.student_id
    where m.class_id = v_assignment.class_id and m.student_id = p_student_b
      and p.school_id = v_school and p.role = 'student' and p.approval = 'approved' and not p.disabled
  ) then
    raise exception 'AWJ_INVALID_TARGET';
  end if;

  select s.* into v_sub_a
  from public.submissions s
  join public.class_members m on m.class_id = v_assignment.class_id and m.student_id = p_student_a
  where s.assignment_id = p_assignment
    and s.is_latest
    and (
      (v_assignment.submission_mode = 'individual' and s.owner_student = p_student_a)
      or (v_assignment.submission_mode = 'group' and m.group_id is not null and s.owner_group = m.group_id)
    )
  limit 1;
  select s.* into v_sub_b
  from public.submissions s
  join public.class_members m on m.class_id = v_assignment.class_id and m.student_id = p_student_b
  where s.assignment_id = p_assignment
    and s.is_latest
    and (
      (v_assignment.submission_mode = 'individual' and s.owner_student = p_student_b)
      or (v_assignment.submission_mode = 'group' and m.group_id is not null and s.owner_group = m.group_id)
    )
  limit 1;
  if v_sub_a.id is null or v_sub_b.id is null then raise exception 'AWJ_NOT_SUBMITTED'; end if;
  if v_sub_a.id = v_sub_b.id then raise exception 'AWJ_INVALID_TARGET'; end if;

  select full_name into v_name_a from public.profiles where id = p_student_a;
  select full_name into v_name_b from public.profiles where id = p_student_b;
  v_matches := public.sim_matches(v_sub_a.id, v_sub_b.id);
  v_match := v_matches -> 0;
  return jsonb_build_object(
    'student_a', jsonb_build_object('id', p_student_a, 'name', v_name_a, 'submission_id', v_sub_a.id),
    'student_b', jsonb_build_object('id', p_student_b, 'name', v_name_b, 'submission_id', v_sub_b.id),
    'score', coalesce((v_match ->> 'score')::integer, 0),
    'kind', v_match ->> 'kind',
    'file_a', case when v_match is null then null else public.sim_file((v_match ->> 'file_a')::uuid) end,
    'file_b', case when v_match is null then null else public.sim_file((v_match ->> 'file_b')::uuid) end
  );
end
$$;

-- Include scan status so an unavailable scan is never displayed as a clean result.
create or replace function public.similarity_list(p_assignment uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_a public.assignments;
begin
  select * into v_a from public.assignments where id = p_assignment;
  if v_a.id is null or v_a.kind <> 'official' or not public.teaches_class(v_a.class_id) then
    raise exception 'AWJ_FORBIDDEN';
  end if;
  return jsonb_build_object(
    'mode', v_a.submission_mode,
    'pending_count', (select count(*) from public.submissions s where s.assignment_id = p_assignment and s.is_latest and s.similarity_status = 'pending'),
    'failed_count', (select count(*) from public.submissions s where s.assignment_id = p_assignment and s.is_latest and s.similarity_status = 'failed'),
    'pairs', coalesce((
      select jsonb_agg(public.sim_pair_json(p) order by p.score desc, p.created_at, p.id)
      from public.similarity_pairs p where p.assignment_id = p_assignment
    ), '[]'::jsonb)
  );
end
$$;

revoke all on function public.refresh_submission_similarity_fast(uuid),
  public.mark_submission_similarity_failed(uuid), public.recheck_assignment_similarity(uuid),
  public.mark_assignment_similarity_failed(uuid), public.compare_assignment_students(uuid, uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.refresh_submission_similarity_fast(uuid),
  public.mark_submission_similarity_failed(uuid), public.recheck_assignment_similarity(uuid),
  public.mark_assignment_similarity_failed(uuid), public.compare_assignment_students(uuid, uuid, uuid)
  to authenticated;
