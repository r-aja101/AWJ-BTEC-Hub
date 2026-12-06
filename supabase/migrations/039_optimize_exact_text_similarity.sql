-- Normalize each side once; exact three-word segments define both the shared count and the union.
create or replace function public.sim_text_shingles(p_text text)
returns text[]
language sql
immutable
set search_path = ''
as $$
  select coalesce(
    array_agg(distinct x.words[i] || ' ' || x.words[i + 1] || ' ' || x.words[i + 2]),
    '{}'::text[]
  )
  from (
    select string_to_array(nullif(public.sim_normalize(left(p_text, 20000)), ''), ' ') as words
  ) x,
  generate_series(1, coalesce(cardinality(x.words), 0) - 2) i
$$;

create or replace function public.sim_text_jaccard(p_a text, p_b text)
returns numeric
language sql
immutable
set search_path = ''
as $$
  with normalized as materialized (
    select
      string_to_array(nullif(public.sim_normalize(left(p_a, 20000)), ''), ' ') as words_a,
      string_to_array(nullif(public.sim_normalize(left(p_b, 20000)), ''), ' ') as words_b
  ),
  a as materialized (
    select coalesce(array_agg(distinct n.words_a[i] || ' ' || n.words_a[i + 1] || ' ' || n.words_a[i + 2]), '{}'::text[]) as segments
      from normalized n,
           generate_series(1, coalesce(cardinality(n.words_a), 0) - 2) i
     where cardinality(n.words_a) >= 50
  ),
  b as materialized (
    select coalesce(array_agg(distinct n.words_b[i] || ' ' || n.words_b[i + 1] || ' ' || n.words_b[i + 2]), '{}'::text[]) as segments
      from normalized n,
           generate_series(1, coalesce(cardinality(n.words_b), 0) - 2) i
     where cardinality(n.words_b) >= 50
  ),
  shared as (
    select unnest(a.segments) from a
    intersect
    select unnest(b.segments) from b
  ),
  combined as (
    select unnest(a.segments) from a
    union
    select unnest(b.segments) from b
  )
  select case
    when coalesce(cardinality(n.words_a), 0) < 50
      or coalesce(cardinality(n.words_b), 0) < 50 then null
    else coalesce(
      (select count(*) from shared)::numeric / nullif((select count(*) from combined), 0),
      0
    )
  end
  from normalized n cross join a cross join b
$$;

create or replace function public.sim_matches(p_a uuid, p_b uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with scored as (
    select
      fa.id as file_a,
      fb.id as file_b,
      fa.sha256 = fb.sha256 as file_identical,
      public.sim_text_jaccard(fa.extracted_text, fb.extracted_text) as score
    from public.submission_files fa
    join public.submission_files fb on fb.submission_id = p_b
    where fa.submission_id = p_a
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

  v_jaccard := public.sim_text_jaccard(v_text_a, v_text_b);
  if v_jaccard is null then
    return jsonb_build_object(
      'checked', false,
      'error', 'AWJ_TEXT_UNAVAILABLE',
      'reason', 'النص غير كافٍ للفحص.',
      'file_a', v_meta_a,
      'file_b', v_meta_b
    );
  end if;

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
