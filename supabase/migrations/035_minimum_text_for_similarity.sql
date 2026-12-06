-- Require at least 50 normalized words before using text fingerprints.
create or replace function public.sim_word_count(p_text text)
returns integer
language sql
immutable
security definer
set search_path = ''
as $$
  select coalesce(
    cardinality(string_to_array(nullif(public.sim_normalize(left(p_text, 20000)), ''), ' ')),
    0
  )
$$;

revoke all on function public.sim_word_count(text) from public, anon, authenticated;
grant execute on function public.sim_word_count(text) to authenticated;
grant execute on function public.sim_word_count(text) to service_role;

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
  where public.sim_word_count(p_text) >= 50
$$;

-- Even if a client sends fingerprints for short text, the database discards them.
create or replace function public.cap_submission_text()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.extracted_text is not null then
    new.extracted_text := left(new.extracted_text, 20000);
  end if;
  if new.kind in ('pdf', 'word') and public.sim_word_count(new.extracted_text) < 50 then
    new.shingles := null;
  end if;
  return new;
end
$$;

update public.submission_files
   set shingles = null
 where kind in ('pdf', 'word')
   and shingles is not null
   and public.sim_word_count(extracted_text) < 50;

-- Recompute latest official pairs so short-text matches are removed and valid matches remain.
do $$
declare
  v_assignment uuid;
begin
  for v_assignment in
    select a.id
      from public.assignments a
     where a.kind = 'official'
  loop
    perform public.refresh_similarity(v_assignment, null);
  end loop;
end
$$;
