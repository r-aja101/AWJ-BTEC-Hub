-- 032: compare any two authorized submission files or local-file fingerprints immediately.
-- Backfill was also needed: older sim_store versions ignored classmates in individual mode.

create or replace function public.can_compare_submission_file(p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(exists (
    select 1
    from public.submission_files f
    join public.submissions s on s.id = f.submission_id
    join public.assignments a on a.id = s.assignment_id
    join public.classes c on c.id = a.class_id
    where f.path = p_name
      and (
        (coalesce(public.my_role() = 'teacher', false) and public.teaches_class(a.class_id))
        or (coalesce(public.my_role() = 'coordinator', false) and c.school_id = public.my_school_id())
      )
  ), false)
$$;
revoke all on function public.can_compare_submission_file(text) from public, anon, authenticated;
grant execute on function public.can_compare_submission_file(text) to authenticated;

drop policy if exists awj_submission_files_compare_select on storage.objects;
create policy awj_submission_files_compare_select on storage.objects
  for select to authenticated
  using (bucket_id = 'submission-files' and public.can_compare_submission_file(name));

create or replace function public.similarity_comparison_files(
  p_search text default null,
  p_limit integer default 50,
  p_offset integer default 0
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not (
    coalesce(public.my_role() = 'teacher', false)
    or coalesce(public.my_role() = 'coordinator', false)
  ) then
    raise exception 'AWJ_FORBIDDEN';
  end if;
  if p_limit < 1 or p_limit > 100 or p_offset < 0 or p_offset > 10000 then
    raise exception 'AWJ_INVALID_RANGE';
  end if;

  return (
    with page as (
      select
        f.id,
        f.path,
        f.file_name,
        f.mime,
        f.kind,
        f.size_bytes,
        f.sha256,
        a.title as assignment_title,
        c.name as class_name,
        coalesce(p.full_name, 'مجموعة ' || left(s.owner_group::text, 8)) as owner_name,
        s.version,
        s.submitted_at,
        t.letter as task
      from public.submission_files f
      join public.submissions s on s.id = f.submission_id
      join public.assignments a on a.id = s.assignment_id
      join public.classes c on c.id = a.class_id
      join public.tasks t on t.id = f.task_id
      left join public.profiles p on p.id = s.owner_student
      where (
        (coalesce(public.my_role() = 'teacher', false) and public.teaches_class(a.class_id))
        or (coalesce(public.my_role() = 'coordinator', false) and c.school_id = public.my_school_id())
      )
        and (
          nullif(btrim(p_search), '') is null
          or concat_ws(' ', f.file_name, a.title, c.name, p.full_name, s.owner_group::text, s.version::text, t.letter)
             ilike '%' || btrim(p_search) || '%'
        )
      order by s.submitted_at desc, f.id
      limit p_limit + 1
      offset p_offset
    ),
    ranked as (
      select page.*, row_number() over (order by page.submitted_at desc, page.id) as rn
      from page
    )
    select jsonb_build_object(
      'items', coalesce(jsonb_agg(jsonb_build_object(
        'id', r.id,
        'path', r.path,
        'file_name', r.file_name,
        'mime', r.mime,
        'kind', r.kind,
        'size_bytes', r.size_bytes,
        'sha256', r.sha256,
        'assignment_title', r.assignment_title,
        'class_name', r.class_name,
        'owner_name', r.owner_name,
        'version', r.version,
        'submitted_at', r.submitted_at,
        'task', r.task
      ) order by r.rn) filter (where r.rn <= p_limit), '[]'::jsonb),
      'has_more', coalesce(bool_or(r.rn > p_limit), false)
    )
    from ranked r
  );
end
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
  v_sha_a text;
  v_sha_b text;
  v_kind_a text;
  v_kind_b text;
  v_dhash_a text;
  v_dhash_b text;
  v_shingles_a integer[];
  v_shingles_b integer[];
  v_size_a bigint;
  v_size_b bigint;
  v_unreadable_a boolean := false;
  v_unreadable_b boolean := false;
  v_name_a text;
  v_name_b text;
  v_mime_a text;
  v_mime_b text;
  v_meta_a jsonb;
  v_meta_b jsonb;
  v_kind text;
  v_score integer := 0;
  v_jaccard double precision;
  v_distance integer;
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
    v_sha_a := v_fa.sha256;
    v_kind_a := v_fa.kind;
    v_dhash_a := v_fa.dhash;
    v_shingles_a := coalesce(v_fa.shingles, public.sim_shingles(left(v_fa.extracted_text, 20000)));
    v_name_a := v_fa.file_name;
    v_mime_a := v_fa.mime;
    v_size_a := v_fa.size_bytes;
    v_meta_a := public.sim_file(v_fa.id);
  else
    if jsonb_typeof(p_local_a) is distinct from 'object' then raise exception 'AWJ_INVALID_FILE'; end if;
    v_sha_a := lower(coalesce(p_local_a ->> 'sha256', ''));
    v_kind_a := lower(coalesce(p_local_a ->> 'kind', ''));
    v_dhash_a := lower(nullif(p_local_a ->> 'dhash', ''));
    v_name_a := left(btrim(coalesce(p_local_a ->> 'file_name', '')), 200);
    v_mime_a := lower(coalesce(p_local_a ->> 'mime', ''));
    v_size_a := nullif(p_local_a ->> 'size_bytes', '')::bigint;
    v_unreadable_a := coalesce((p_local_a ->> 'unreadable')::boolean, false);
    if v_sha_a !~ '^[0-9a-f]{64}$' or v_kind_a not in ('image', 'pdf', 'word')
       or v_name_a = '' or v_size_a is null or v_size_a < 1 or v_size_a > 10485760 then
      raise exception 'AWJ_INVALID_FILE';
    end if;
    if jsonb_typeof(p_local_a -> 'shingles') is distinct from 'array' then
      raise exception 'AWJ_INVALID_FINGERPRINT';
    end if;
    if jsonb_array_length(p_local_a -> 'shingles') > 20000 then
      raise exception 'AWJ_INVALID_FINGERPRINT';
    end if;
    select coalesce(array_agg(x.value::integer), '{}'::integer[]) into v_shingles_a
    from jsonb_array_elements_text(p_local_a -> 'shingles') as x(value);
    v_meta_a := jsonb_build_object('file_name', v_name_a, 'mime', v_mime_a, 'kind', v_kind_a, 'size_bytes', v_size_a);
  end if;

  if p_file_b is not null then
    select f.* into v_fb
    from public.submission_files f
    where f.id = p_file_b
      and public.can_compare_submission_file(f.path);
    if not found then raise exception 'AWJ_FORBIDDEN'; end if;
    v_sha_b := v_fb.sha256;
    v_kind_b := v_fb.kind;
    v_dhash_b := v_fb.dhash;
    v_shingles_b := coalesce(v_fb.shingles, public.sim_shingles(left(v_fb.extracted_text, 20000)));
    v_name_b := v_fb.file_name;
    v_mime_b := v_fb.mime;
    v_size_b := v_fb.size_bytes;
    v_meta_b := public.sim_file(v_fb.id);
  else
    if jsonb_typeof(p_local_b) is distinct from 'object' then raise exception 'AWJ_INVALID_FILE'; end if;
    v_sha_b := lower(coalesce(p_local_b ->> 'sha256', ''));
    v_kind_b := lower(coalesce(p_local_b ->> 'kind', ''));
    v_dhash_b := lower(nullif(p_local_b ->> 'dhash', ''));
    v_name_b := left(btrim(coalesce(p_local_b ->> 'file_name', '')), 200);
    v_mime_b := lower(coalesce(p_local_b ->> 'mime', ''));
    v_size_b := nullif(p_local_b ->> 'size_bytes', '')::bigint;
    v_unreadable_b := coalesce((p_local_b ->> 'unreadable')::boolean, false);
    if v_sha_b !~ '^[0-9a-f]{64}$' or v_kind_b not in ('image', 'pdf', 'word')
       or v_name_b = '' or v_size_b is null or v_size_b < 1 or v_size_b > 10485760 then
      raise exception 'AWJ_INVALID_FILE';
    end if;
    if jsonb_typeof(p_local_b -> 'shingles') is distinct from 'array' then
      raise exception 'AWJ_INVALID_FINGERPRINT';
    end if;
    if jsonb_array_length(p_local_b -> 'shingles') > 20000 then
      raise exception 'AWJ_INVALID_FINGERPRINT';
    end if;
    select coalesce(array_agg(x.value::integer), '{}'::integer[]) into v_shingles_b
    from jsonb_array_elements_text(p_local_b -> 'shingles') as x(value);
    v_meta_b := jsonb_build_object('file_name', v_name_b, 'mime', v_mime_b, 'kind', v_kind_b, 'size_bytes', v_size_b);
  end if;

  if v_sha_a = v_sha_b then
    v_kind := 'identical';
    v_score := 100;
  elsif v_kind_a in ('pdf', 'word') and v_kind_b in ('pdf', 'word') then
    if (p_file_a is not null and (v_fa.unreadable or cardinality(v_shingles_a) < 8))
       or (p_local_a is not null and (v_unreadable_a or cardinality(v_shingles_a) < 8))
       or (p_file_b is not null and (v_fb.unreadable or cardinality(v_shingles_b) < 8))
       or (p_local_b is not null and (v_unreadable_b or cardinality(v_shingles_b) < 8)) then
      return jsonb_build_object('checked', false, 'error', 'AWJ_TEXT_UNAVAILABLE',
        'reason', 'تعذّر استخراج نص كافٍ من أحد ملفي PDF أو Word.', 'file_a', v_meta_a, 'file_b', v_meta_b);
    end if;
    v_jaccard := public.sim_jaccard(v_shingles_a, v_shingles_b);
    if v_jaccard is null then
      return jsonb_build_object('checked', false, 'error', 'AWJ_TEXT_UNAVAILABLE',
        'reason', 'تعذّر حساب تشابه النص بين الملفين.', 'file_a', v_meta_a, 'file_b', v_meta_b);
    end if;
    if v_jaccard > 0.6 then
      v_kind := 'text';
      v_score := floor(v_jaccard * 100)::integer;
    end if;
  elsif v_kind_a = 'image' and v_kind_b = 'image' then
    if v_dhash_a is null or v_dhash_b is null
       or v_dhash_a !~ '^[0-9a-f]{16}$' or v_dhash_b !~ '^[0-9a-f]{16}$' then
      return jsonb_build_object('checked', false, 'error', 'AWJ_IMAGE_UNAVAILABLE',
        'reason', 'تعذّر إنشاء بصمة صورة صالحة لأحد الملفين.', 'file_a', v_meta_a, 'file_b', v_meta_b);
    end if;
    v_distance := public.sim_hamming(v_dhash_a, v_dhash_b);
    if v_distance <= 6 then
      v_kind := 'image';
      v_score := round(100 - v_distance * 100.0 / 64)::integer;
    end if;
  end if;

  return jsonb_build_object(
    'checked', true,
    'score', v_score,
    'kind', v_kind,
    'file_a', v_meta_a,
    'file_b', v_meta_b
  );
end
$$;

-- Repair exact matches skipped by the old same-group exclusion; only missing owner pairs are visited.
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
    join public.submissions s2 on s2.assignment_id = s1.assignment_id
      and s2.is_latest and s2.id > s1.id
      and coalesce(s1.owner_student, s1.owner_group) <> coalesce(s2.owner_student, s2.owner_group)
    join public.submission_files f2 on f2.submission_id = s2.id and f2.sha256 = f1.sha256
    where s1.is_latest
      and not exists (
        select 1 from public.similarity_pairs p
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

revoke all on function public.similarity_comparison_files(text, integer, integer),
  public.compare_files_now(uuid, uuid, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.similarity_comparison_files(text, integer, integer),
  public.compare_files_now(uuid, uuid, jsonb, jsonb) to authenticated;
