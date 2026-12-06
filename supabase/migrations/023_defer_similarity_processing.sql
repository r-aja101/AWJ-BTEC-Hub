-- Keep text similarity work out of submit_assignment's transaction.
-- Live fingerprints are prepared in the browser and stored by separate RPCs.

drop trigger if exists submission_files_shingles on public.submission_files;
drop function if exists public.submission_files_shingles();

-- Fingerprints use UTF-8 FNV-1a 32-bit, implemented identically in the browser.
create or replace function public.sim_hash(p_text text)
returns integer
language plpgsql
immutable
strict
set search_path = ''
as $$
declare
  v_bytes bytea := convert_to(p_text, 'UTF8');
  v_hash bigint := 2166136261;
  v_i integer;
begin
  for v_i in 0..length(v_bytes) - 1 loop
    v_hash := ((v_hash # get_byte(v_bytes, v_i)::bigint) * 16777619) % 4294967296;
  end loop;
  if v_hash >= 2147483648 then
    return (v_hash - 4294967296)::integer;
  end if;
  return v_hash::integer;
end
$$;

create or replace function public.sim_shingles(p_text text)
returns integer[]
language sql
immutable
set search_path = ''
as $$
  select coalesce(array_agg(distinct public.sim_hash(x.words[i] || ' ' || x.words[i + 1] || ' ' || x.words[i + 2])), '{}')
    from (
      select string_to_array(nullif(public.sim_normalize(left(p_text, 20000)), ''), ' ') as words
    ) x,
    generate_series(1, coalesce(cardinality(x.words), 0) - 2) i
$$;

-- Text used for display/check reports is also bounded; this trigger does no comparison or hashing.
create or replace function public.cap_submission_text()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.extracted_text is not null then
    new.extracted_text := left(new.extracted_text, 20000);
  end if;
  return new;
end
$$;

drop trigger if exists submission_files_cap_text on public.submission_files;
create trigger submission_files_cap_text
before insert or update of extracted_text on public.submission_files
for each row execute function public.cap_submission_text();

create or replace function public.copy_submission_fingerprints()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_dhash text;
  v_shingles integer[];
begin
  if new.dhash is not null and new.shingles is not null then return new; end if;
  select f.dhash, f.shingles
    into v_dhash, v_shingles
    from public.submission_files f
   where f.path = new.path
     and f.submission_id <> new.submission_id
   limit 1;
  new.dhash := coalesce(new.dhash, v_dhash);
  new.shingles := coalesce(new.shingles, v_shingles);
  return new;
end
$$;

drop trigger if exists submission_files_copy_fingerprints on public.submission_files;
create trigger submission_files_copy_fingerprints
before insert on public.submission_files
for each row execute function public.copy_submission_fingerprints();

-- Existing full texts are cut down once and their compact fingerprints are refreshed.
update public.submission_files
   set extracted_text = left(extracted_text, 20000),
       shingles = case
         when kind in ('pdf', 'word') and extracted_text is not null
           then public.sim_shingles(left(extracted_text, 20000))
         else null
       end
 where extracted_text is not null;

create index if not exists submissions_assignment_latest_idx
  on public.submissions (assignment_id, is_latest);
create index if not exists submission_files_sha256_idx
  on public.submission_files (sha256);
create index if not exists submission_files_shingles_gin_idx
  on public.submission_files using gin (shingles)
  where shingles is not null;

-- Compare only fingerprints. The GIN overlap predicate safely excludes text pairs
-- that cannot possibly cross the Jaccard threshold.
create or replace function public.sim_matches(p_a uuid, p_b uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(m.ordering order by (m.ordering ->> 'score')::integer desc, m.ordering ->> 'kind'), '[]'::jsonb)
  from (
    select jsonb_build_object(
      'kind', k.kind,
      'score', case k.kind
        when 'identical' then 100
        when 'image' then round(100 - metrics.distance * 100.0 / 64)::integer
        else floor(metrics.text_score * 100)::integer
      end,
      'file_a', fa.id,
      'file_b', fb.id,
      'sha_a', fa.sha256,
      'sha_b', fb.sha256
    ) as ordering
    from public.submission_files fa
    join public.submission_files fb on fb.submission_id = p_b
    cross join lateral (
      select
        case when fa.kind = 'image' and fb.kind = 'image'
                  and fa.dhash is not null and fb.dhash is not null
                  and fa.dhash not in ('0000000000000000', 'ffffffffffffffff')
                  and fb.dhash not in ('0000000000000000', 'ffffffffffffffff')
             then public.sim_hamming(fa.dhash, fb.dhash) end as distance,
        case when fa.kind in ('pdf', 'word') and fb.kind in ('pdf', 'word')
                  and cardinality(fa.shingles) >= 8 and cardinality(fb.shingles) >= 8
                  and fa.shingles && fb.shingles
             then public.sim_jaccard(fa.shingles, fb.shingles) end as text_score
    ) metrics
    cross join lateral (
      select case
        when fa.sha256 = fb.sha256 then 'identical'
        when metrics.distance <= 6 then 'image'
        when metrics.text_score > 0.6 then 'text'
      end as kind
    ) k
    where fa.submission_id = p_a
      and (
        fa.sha256 = fb.sha256
        or metrics.distance <= 6
        or metrics.text_score > 0.6
      )
  ) m
$$;

-- Student submissions defer similarity; full-assignment refreshes remain available
-- for demo seeding and administrative repair of legacy rows.
create or replace function public.refresh_similarity(p_assignment uuid, p_submission uuid default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_a public.assignments;
  v_x public.submissions;
  v_y public.submissions;
begin
  if current_setting('awj.defer_similarity', true) = 'on' then return; end if;

  select * into v_a from public.assignments where id = p_assignment;
  if v_a.id is null or v_a.kind <> 'official' then return; end if;
  perform pg_advisory_xact_lock(hashtextextended('awj-similarity:' || p_assignment::text, 0));

  if p_submission is null then
    update public.submission_files f
       set extracted_text = left(f.extracted_text, 20000),
           shingles = public.sim_shingles(left(f.extracted_text, 20000))
      from public.submissions s
     where s.id = f.submission_id
       and s.assignment_id = p_assignment
       and s.is_latest
       and f.kind in ('pdf', 'word')
       and f.extracted_text is not null;
  end if;

  for v_x in
    select * from public.submissions s
     where s.assignment_id = p_assignment
       and s.is_latest
       and (p_submission is null or s.id = p_submission)
  loop
    for v_y in
      select * from public.submissions s
       where s.assignment_id = p_assignment
         and s.is_latest
         and s.id <> v_x.id
         and (p_submission is not null
              or coalesce(s.owner_student, s.owner_group) > coalesce(v_x.owner_student, v_x.owner_group))
    loop
      perform public.sim_store(p_assignment, v_x, v_y, v_a.submission_mode = 'individual');
    end loop;
  end loop;
end
$$;

-- The public wrapper marks the internal refresh as deferred. The existing base
-- function still saves the submission and check report, but performs no matching.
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
begin
  perform set_config('awj.defer_similarity', 'on', true);
  if coalesce(p_declared, false) then
    perform set_config('awj.declared', 'on', true);
  end if;
  return public.submit_assignment_base(p_assignment, p_files, p_answers, p_confirmed);
end
$$;

-- Store browser-produced fingerprints only for the caller's latest official submission.
create or replace function public.store_submission_similarity_data(p_submission uuid, p_files jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_assignment uuid;
  v_kind text;
  v_confirmed integer[];
  v_file jsonb;
  v_path text;
  v_value text;
  v_hash integer;
  v_hashes integer[];
  v_invalid boolean;
  v_dhash text;
  v_text text;
  v_unreadable boolean;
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
       or (
         s.owner_group is not null
         and exists (
           select 1 from public.class_members m
            where m.class_id = a.class_id
              and m.student_id = auth.uid()
              and m.group_id = s.owner_group
         )
       )
     );
  if not found or v_kind <> 'official' then raise exception 'AWJ_FORBIDDEN'; end if;
  if jsonb_typeof(p_files) is distinct from 'array' then p_files := '[]'::jsonb; end if;
  if jsonb_array_length(p_files) > 30 then raise exception 'AWJ_TOO_MANY_FILES'; end if;

  for v_file in select value from jsonb_array_elements(p_files) loop
    v_path := coalesce(v_file ->> 'path', '');
    v_hashes := null;
    if jsonb_typeof(v_file -> 'shingles') = 'array' then
      if jsonb_array_length(v_file -> 'shingles') <= 7000 then
        v_hashes := '{}';
        v_invalid := false;
        for v_value in select value from jsonb_array_elements_text(v_file -> 'shingles') as hashes(value) loop
          if v_value !~ '^-?[0-9]{1,10}$' then
            v_invalid := true;
            exit;
          end if;
          begin
            v_hash := v_value::integer;
          exception when others then
            v_invalid := true;
            exit;
          end;
          v_hashes := array_append(v_hashes, v_hash);
        end loop;
        if v_invalid then v_hashes := null; end if;
      end if;
    end if;

    v_text := nullif(left(coalesce(v_file ->> 'extracted_text', ''), 20000), '');
    v_dhash := lower(coalesce(v_file ->> 'dhash', ''));
    if v_dhash !~ '^[0-9a-f]{16}$' then v_dhash := null; end if;
    v_unreadable := case
      when v_file ->> 'unreadable' in ('true', 'false') then (v_file ->> 'unreadable')::boolean
      else null
    end;

    update public.submission_files f
       set extracted_text = case when f.kind in ('pdf', 'word') then v_text else f.extracted_text end,
           shingles = case when f.kind in ('pdf', 'word') then v_hashes else f.shingles end,
           dhash = case when f.kind = 'image' and v_dhash is not null then v_dhash else f.dhash end,
           unreadable = case
             when f.kind in ('pdf', 'word') and v_unreadable is not null then v_unreadable
             else f.unreadable
           end
     where f.submission_id = p_submission
       and f.path = v_path;
  end loop;

  select coalesce(
           array(select j.value::integer
                   from public.submissions s,
                        jsonb_array_elements_text(coalesce(s.check_report -> 'confirmed', '[]'::jsonb)) as j(value)
                  where s.id = p_submission),
           '{}'::integer[]
         )
    into v_confirmed;
  perform public.refresh_check_report(p_submission, v_confirmed);
end
$$;

-- This second RPC performs comparison after the submission has already committed.
create or replace function public.refresh_submission_similarity(p_submission uuid)
returns void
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
       or (
         s.owner_group is not null
         and exists (
           select 1 from public.class_members m
            where m.class_id = a.class_id
              and m.student_id = auth.uid()
              and m.group_id = s.owner_group
         )
       )
     );
  if not found or v_kind <> 'official' then raise exception 'AWJ_FORBIDDEN'; end if;
  perform public.refresh_similarity(v_assignment, p_submission);
end
$$;

revoke all on function public.sim_hash(text), public.store_submission_similarity_data(uuid, jsonb),
  public.refresh_submission_similarity(uuid) from public, anon, authenticated;
grant execute on function public.store_submission_similarity_data(uuid, jsonb),
  public.refresh_submission_similarity(uuid) to authenticated;
