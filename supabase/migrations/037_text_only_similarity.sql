-- Compare normalized text shingles only. SHA-256 is retained as a display-only exact-file signal.
create or replace function public.sim_matches(p_a uuid, p_b uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with file_pairs as materialized (
    select
      fa.id as file_a,
      fb.id as file_b,
      fa.sha256 as sha_a,
      fb.sha256 as sha_b,
      coalesce(fa.shingles, public.sim_shingles(fa.extracted_text)) as shingles_a,
      coalesce(fb.shingles, public.sim_shingles(fb.extracted_text)) as shingles_b
    from public.submission_files fa
    join public.submission_files fb on fb.submission_id = p_b
    where fa.submission_id = p_a
      and public.sim_word_count(fa.extracted_text) >= 50
      and public.sim_word_count(fb.extracted_text) >= 50
  ),
  scored as (
    select
      file_a,
      file_b,
      sha_a = sha_b as file_identical,
      public.sim_jaccard(shingles_a, shingles_b) as score
    from file_pairs
  )
  select coalesce(
    jsonb_agg(jsonb_build_object(
      'kind', 'text',
      'score', floor(score * 100)::integer,
      'file_a', file_a,
      'file_b', file_b,
      'file_identical', file_identical
    ) order by score desc, file_a, file_b),
    '[]'::jsonb
  )
  from scored
  where score >= 0.20
$$;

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
   where assignment_id = p_assignment
     and owner_a = least(v_kx, v_ky)
     and owner_b = greatest(v_kx, v_ky);
  if v_old.status = 'confirmed' then return; end if;

  v_m := public.sim_matches(v_sa.id, v_sb.id);
  if jsonb_array_length(v_m) = 0 then
    delete from public.similarity_pairs where id = v_old.id;
    return;
  end if;
  if v_old.id is null then
    insert into public.similarity_pairs (assignment_id, owner_a, owner_b, sub_a, sub_b, kind, score, matches)
    values (
      p_assignment,
      least(v_kx, v_ky),
      greatest(v_kx, v_ky),
      v_sa.id,
      v_sb.id,
      v_m -> 0 ->> 'kind',
      (v_m -> 0 ->> 'score')::integer,
      v_m
    );
    return;
  end if;

  v_new := exists (
    select 1
      from jsonb_array_elements(v_m) n
     where not exists (
       select 1
         from jsonb_array_elements(v_old.matches) o
        where o ->> 'file_a' = n ->> 'file_a'
          and o ->> 'file_b' = n ->> 'file_b'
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

-- The direct comparison tool uses the same text-only score; metadata is returned for display only.
create or replace function public.compare_files_now(
  p_file_a uuid default null,
  p_file_b uuid default null,
  p_local_a jsonb default null,
  p_local_b jsonb default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_fa public.submission_files;
  v_fb public.submission_files;
  v_text_a text;
  v_text_b text;
  v_sha_a text;
  v_sha_b text;
  v_shingles_a integer[];
  v_shingles_b integer[];
  v_meta_a jsonb;
  v_meta_b jsonb;
  v_jaccard numeric;
begin
  if not (
    coalesce(public.my_role() = 'teacher', false)
    or coalesce(public.my_role() = 'coordinator', false)
  ) then
    raise exception 'AWJ_FORBIDDEN';
  end if;
  if (p_file_a is null) = (p_local_a is null)
     or (p_file_b is null) = (p_local_b is null) then
    raise exception 'AWJ_INVALID_FILE';
  end if;

  if p_file_a is not null then
    select f.* into v_fa
      from public.submission_files f
     where f.id = p_file_a
       and public.can_compare_submission_file(f.path);
    if not found then raise exception 'AWJ_FORBIDDEN'; end if;
    v_text_a := left(coalesce(v_fa.extracted_text, ''), 20000);
    v_sha_a := v_fa.sha256;
    v_meta_a := public.sim_file(v_fa.id);
  else
    if jsonb_typeof(p_local_a) is distinct from 'object' then raise exception 'AWJ_INVALID_FILE'; end if;
    v_text_a := left(coalesce(p_local_a ->> 'extracted_text', ''), 20000);
    v_sha_a := lower(nullif(p_local_a ->> 'sha256', ''));
    if v_sha_a is not null and v_sha_a !~ '^[0-9a-f]{64}$' then v_sha_a := null; end if;
    v_meta_a := jsonb_build_object(
      'file_name', left(btrim(coalesce(p_local_a ->> 'file_name', '')), 200),
      'mime', lower(coalesce(p_local_a ->> 'mime', '')),
      'kind', lower(coalesce(p_local_a ->> 'kind', '')),
      'size_bytes', p_local_a -> 'size_bytes'
    );
  end if;

  if p_file_b is not null then
    select f.* into v_fb
      from public.submission_files f
     where f.id = p_file_b
       and public.can_compare_submission_file(f.path);
    if not found then raise exception 'AWJ_FORBIDDEN'; end if;
    v_text_b := left(coalesce(v_fb.extracted_text, ''), 20000);
    v_sha_b := v_fb.sha256;
    v_meta_b := public.sim_file(v_fb.id);
  else
    if jsonb_typeof(p_local_b) is distinct from 'object' then raise exception 'AWJ_INVALID_FILE'; end if;
    v_text_b := left(coalesce(p_local_b ->> 'extracted_text', ''), 20000);
    v_sha_b := lower(nullif(p_local_b ->> 'sha256', ''));
    if v_sha_b is not null and v_sha_b !~ '^[0-9a-f]{64}$' then v_sha_b := null; end if;
    v_meta_b := jsonb_build_object(
      'file_name', left(btrim(coalesce(p_local_b ->> 'file_name', '')), 200),
      'mime', lower(coalesce(p_local_b ->> 'mime', '')),
      'kind', lower(coalesce(p_local_b ->> 'kind', '')),
      'size_bytes', p_local_b -> 'size_bytes'
    );
  end if;

  if public.sim_word_count(v_text_a) < 50 or public.sim_word_count(v_text_b) < 50 then
    return jsonb_build_object(
      'checked', false,
      'error', 'AWJ_TEXT_UNAVAILABLE',
      'reason', 'النص غير كافٍ للفحص.',
      'file_a', v_meta_a,
      'file_b', v_meta_b
    );
  end if;

  v_shingles_a := public.sim_shingles(v_text_a);
  v_shingles_b := public.sim_shingles(v_text_b);
  v_jaccard := public.sim_jaccard(v_shingles_a, v_shingles_b);
  return jsonb_build_object(
    'checked', true,
    'score', case when v_jaccard >= 0.20 then floor(v_jaccard * 100)::integer else 0 end,
    'kind', case when v_jaccard >= 0.20 then 'text' else null end,
    'file_identical', coalesce(v_sha_a is not null and v_sha_a = v_sha_b, false),
    'file_a', v_meta_a,
    'file_b', v_meta_b
  );
end
$$;

-- Hashes no longer decide which submission appeared first; use the current versions' timestamps.
create or replace function public.sim_side(p_owner uuid, p_sub uuid, p_shas text[])
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'owner', p_owner,
    'name', public.owner_name(p_owner),
    'members', (
      select string_agg(pr.full_name, '، ' order by pr.full_name)
        from public.class_members m
        join public.profiles pr on pr.id = m.student_id
       where m.group_id = p_owner
    ),
    'submission_id', s.id,
    'version', s.version,
    'submitted_at', s.submitted_at,
    'is_late', s.is_late,
    'first_at', s.submitted_at
  )
  from public.submissions s
  where s.id = p_sub
$$;

create or replace function public.sim_pair_json(p public.similarity_pairs)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', p.id,
    'assignment_id', p.assignment_id,
    'kind', p.kind,
    'score', p.score,
    'status', p.status,
    'created_at', p.created_at,
    'updated_at', p.updated_at,
    'resolved_at', p.resolved_at,
    'resolved_by_name', (select full_name from public.profiles where id = p.resolved_by),
    'a', public.sim_side(p.owner_a, p.sub_a, '{}'::text[]),
    'b', public.sim_side(p.owner_b, p.sub_b, '{}'::text[]),
    'matches', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'kind', x.m ->> 'kind',
        'score', (x.m ->> 'score')::integer,
        'file_identical', coalesce((x.m ->> 'file_identical')::boolean, false),
        'file_a', public.sim_file((x.m ->> 'file_a')::uuid),
        'file_b', public.sim_file((x.m ->> 'file_b')::uuid)
      ) order by x.ord), '[]'::jsonb)
      from jsonb_array_elements(p.matches) with ordinality x(m, ord)
    )
  )
$$;
