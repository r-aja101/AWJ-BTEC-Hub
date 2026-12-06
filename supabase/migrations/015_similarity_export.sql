-- 015: similarity check (milestone 10) + export data (milestone 11) — official work only, never class activities.
-- * Within one assignment, latest version of every owner (student, or group in group mode):
--   "identical" = same sha256 · "text" = PDF/Word text, normalized, Jaccard on 3-word shingles > 60% ·
--   "image" = 9×8 dHash computed in the browser, Hamming distance ≤ 6.
-- * Pairs of students in the same group (individual mode) are ignored.
-- * Recomputed after every submission (pairs with the new version only); every owner pair is stored ONCE.
-- * similarity_pairs.status: open (red on the radar) · not_copy ("تحققت — ليس نسخاً") · confirmed ("نسخ مؤكد",
--   kept as a record). A 'not_copy' pair re-opens only when a new matching file appears.
-- * Students never see anything: the table has no API grants; every RPC is teacher-only.

alter table public.submission_files
  add column dhash text check (dhash is null or dhash ~ '^[0-9a-f]{16}$'),
  add column shingles integer[];          -- text fingerprint (PDF/Word), filled by trigger / lazily
alter table public.demo_files add column dhash text check (dhash is null or dhash ~ '^[0-9a-f]{16}$');

create table public.similarity_pairs (
  id            uuid primary key default gen_random_uuid(),
  assignment_id uuid not null references public.assignments (id) on delete cascade,
  owner_a       uuid not null,            -- student id (individual) or group id (group); owner_a < owner_b
  owner_b       uuid not null,
  sub_a         uuid not null references public.submissions (id) on delete cascade,
  sub_b         uuid not null references public.submissions (id) on delete cascade,
  kind          text not null check (kind in ('identical', 'text', 'image')),
  score         integer not null check (score between 0 and 100),
  matches       jsonb not null,           -- [{kind, score, file_a, file_b, sha_a, sha_b}] best first
  status        text not null default 'open' check (status in ('open', 'not_copy', 'confirmed')),
  resolved_by   uuid references public.profiles (id) on delete set null,
  resolved_at   timestamptz,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  check (owner_a < owner_b),
  unique (assignment_id, owner_a, owner_b)
);
create index similarity_pairs_owner_a on public.similarity_pairs (assignment_id, owner_a) where status = 'open';
create index similarity_pairs_owner_b on public.similarity_pairs (assignment_id, owner_b) where status = 'open';
alter table public.similarity_pairs enable row level security;
revoke all on public.similarity_pairs from anon, authenticated;

-- ---------------------------------------------------------------- measures

-- Lower case, no tashkeel / tatweel, أإآٱ→ا ى→ي ة→ه, everything that is not a letter or digit → one space.
create or replace function public.sim_normalize(p_text text)
returns text language sql immutable set search_path = ''
as $$
  select btrim(regexp_replace(
    translate(regexp_replace(lower(coalesce(p_text, '')), '[\u064B-\u065F\u0670\u0640]', '', 'g'), 'أإآٱىة', 'اااايه'),
    '[^[:alnum:]]+', ' ', 'g'))
$$;

-- Distinct hashes of 3-word shingles (first 100k characters).
create or replace function public.sim_shingles(p_text text)
returns integer[] language sql immutable set search_path = ''
as $$
  select coalesce(array_agg(distinct hashtext(x.a[i] || ' ' || x.a[i + 1] || ' ' || x.a[i + 2])), '{}')
  from (select string_to_array(nullif(public.sim_normalize(left(p_text, 100000)), ''), ' ') as a) x,
       generate_series(1, coalesce(cardinality(x.a), 0) - 2) i
$$;

create or replace function public.sim_jaccard(p_a integer[], p_b integer[])
returns numeric language sql immutable set search_path = ''
as $$
  select case when coalesce(cardinality(p_a), 0) = 0 or coalesce(cardinality(p_b), 0) = 0 then 0
         else (select count(*) from (select unnest(p_a) intersect select unnest(p_b)) i)::numeric
              / (cardinality(p_a) + cardinality(p_b) - (select count(*) from (select unnest(p_a) intersect select unnest(p_b)) i))
         end
$$;

create or replace function public.sim_hamming(p_a text, p_b text)
returns integer language sql immutable set search_path = ''
as $$
  select bit_count(('x' || p_a)::bit(64) # ('x' || p_b)::bit(64))::integer
$$;

create or replace function public.submission_files_shingles()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  new.shingles := case when new.kind in ('pdf', 'word') and new.extracted_text is not null
                       then public.sim_shingles(new.extracted_text) end;
  return new;
end $$;
create trigger submission_files_shingles before insert or update of extracted_text, kind on public.submission_files
  for each row execute function public.submission_files_shingles();

-- Matching files between two submissions (one entry per file pair, best first).
create or replace function public.sim_matches(p_a uuid, p_b uuid)
returns jsonb language sql stable security definer set search_path = ''
as $$
  select coalesce(jsonb_agg(m order by (m ->> 'score')::integer desc, m ->> 'kind'), '[]'::jsonb) from (
    select jsonb_build_object('kind', k.kind, 'score', k.score, 'file_a', fa.id, 'file_b', fb.id, 'sha_a', fa.sha256, 'sha_b', fb.sha256) as m
    from public.submission_files fa
    join public.submission_files fb on fb.submission_id = p_b
    cross join lateral (
      select case
        when fa.sha256 = fb.sha256 then 'identical'
        when fa.kind = 'image' and fb.kind = 'image' and fa.dhash is not null and fb.dhash is not null
             and fa.dhash not in ('0000000000000000', 'ffffffffffffffff') and fb.dhash not in ('0000000000000000', 'ffffffffffffffff')
             and public.sim_hamming(fa.dhash, fb.dhash) <= 6 then 'image'
        when fa.kind in ('pdf', 'word') and fb.kind in ('pdf', 'word')
             and cardinality(fa.shingles) >= 8 and cardinality(fb.shingles) >= 8
             and public.sim_jaccard(fa.shingles, fb.shingles) > 0.6 then 'text'
      end as kind
    ) c
    cross join lateral (
      select c.kind, case c.kind
        when 'identical' then 100
        when 'image' then round(100 - public.sim_hamming(fa.dhash, fb.dhash) * 100.0 / 64)::integer
        else floor(public.sim_jaccard(fa.shingles, fb.shingles) * 100)::integer
      end as score
    ) k
    where fa.submission_id = p_a and c.kind is not null
  ) t
$$;

-- Stores (or clears) the pair of two latest submissions of different owners.
create or replace function public.sim_store(p_assignment uuid, p_x public.submissions, p_y public.submissions, p_individual boolean)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  v_kx   uuid := coalesce(p_x.owner_student, p_x.owner_group);
  v_ky   uuid := coalesce(p_y.owner_student, p_y.owner_group);
  v_sa   public.submissions;
  v_sb   public.submissions;
  v_m    jsonb;
  v_old  public.similarity_pairs;
  v_new  boolean;
begin
  if v_kx is null or v_ky is null or v_kx = v_ky then return; end if;
  if v_kx < v_ky then v_sa := p_x; v_sb := p_y; else v_sa := p_y; v_sb := p_x; end if;
  select * into v_old from public.similarity_pairs
   where assignment_id = p_assignment and owner_a = least(v_kx, v_ky) and owner_b = greatest(v_kx, v_ky);
  if v_old.status = 'confirmed' then return; end if;   -- a confirmed copy stays as recorded

  -- members of the same group are never compared (individual mode)
  if p_individual and exists (
    select 1 from public.assignments a
    join public.class_members m1 on m1.class_id = a.class_id and m1.student_id = v_kx
    join public.class_members m2 on m2.class_id = a.class_id and m2.student_id = v_ky
    where a.id = p_assignment and m1.group_id is not null and m1.group_id = m2.group_id
  ) then
    v_m := '[]'::jsonb;
  else
    v_m := public.sim_matches(v_sa.id, v_sb.id);
  end if;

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

  -- 'not_copy' re-opens only when a file pair that was not there before matches
  v_new := exists (
    select 1 from jsonb_array_elements(v_m) n
    where not exists (select 1 from jsonb_array_elements(v_old.matches) o
                      where o ->> 'sha_a' = n ->> 'sha_a' and o ->> 'sha_b' = n ->> 'sha_b'));
  update public.similarity_pairs
     set sub_a = v_sa.id, sub_b = v_sb.id, kind = v_m -> 0 ->> 'kind', score = (v_m -> 0 ->> 'score')::integer,
         matches = v_m, updated_at = now(),
         status = case when status = 'not_copy' and v_new then 'open' else status end,
         resolved_by = case when status = 'not_copy' and v_new then null else resolved_by end,
         resolved_at = case when status = 'not_copy' and v_new then null else resolved_at end
   where id = v_old.id;
end $$;

-- After a submission (p_submission) or for the whole assignment (null). Official work only.
create or replace function public.refresh_similarity(p_assignment uuid, p_submission uuid default null)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  v_a public.assignments;
  v_x public.submissions;
  v_y public.submissions;
begin
  select * into v_a from public.assignments where id = p_assignment;
  if v_a.id is null or v_a.kind <> 'official' then return; end if;
  perform pg_advisory_xact_lock(hashtextextended('awj-similarity:' || p_assignment::text, 0));

  -- text fingerprints of older files (before this migration) are filled on first use
  update public.submission_files f set shingles = public.sim_shingles(f.extracted_text)
   where f.shingles is null and f.extracted_text is not null and f.kind in ('pdf', 'word')
     and f.submission_id in (select s.id from public.submissions s where s.assignment_id = p_assignment and s.is_latest);

  for v_x in select * from public.submissions s
             where s.assignment_id = p_assignment and s.is_latest and (p_submission is null or s.id = p_submission) loop
    for v_y in select * from public.submissions s
               where s.assignment_id = p_assignment and s.is_latest and s.id <> v_x.id
                 and (p_submission is not null
                      or coalesce(s.owner_student, s.owner_group) > coalesce(v_x.owner_student, v_x.owner_group)) loop
      perform public.sim_store(p_assignment, v_x, v_y, v_a.submission_mode = 'individual');
    end loop;
  end loop;
end $$;

-- Name of an owner (student or group).
create or replace function public.owner_name(p_owner uuid)
returns text language sql stable security definer set search_path = ''
as $$
  select coalesce((select full_name from public.profiles where id = p_owner), (select name from public.groups where id = p_owner), '—')
$$;


-- ---------------------------------------------------------------- teacher: comparison page

create or replace function public.sim_file(p_file uuid)
returns jsonb language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object('id', f.id, 'path', f.path, 'file_name', f.file_name, 'kind', f.kind, 'mime', f.mime,
                            'size_bytes', f.size_bytes, 'task', t.letter)
  from public.submission_files f join public.tasks t on t.id = f.task_id where f.id = p_file
$$;

-- One side of a pair; first_at = when this owner first handed in one of the matching files ("who was first").
create or replace function public.sim_side(p_owner uuid, p_sub uuid, p_shas text[])
returns jsonb language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'owner', p_owner, 'name', public.owner_name(p_owner),
    'members', (select string_agg(pr.full_name, '، ' order by pr.full_name) from public.class_members m
                join public.profiles pr on pr.id = m.student_id where m.group_id = p_owner),
    'submission_id', s.id, 'version', s.version, 'submitted_at', s.submitted_at, 'is_late', s.is_late,
    'first_at', (select min(s2.submitted_at) from public.submissions s2 join public.submission_files f on f.submission_id = s2.id
                 where s2.assignment_id = s.assignment_id and (s2.owner_student = p_owner or s2.owner_group = p_owner)
                   and f.sha256 = any(p_shas)))
  from public.submissions s where s.id = p_sub
$$;

create or replace function public.sim_pair_json(p public.similarity_pairs)
returns jsonb language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'id', p.id, 'assignment_id', p.assignment_id, 'kind', p.kind, 'score', p.score, 'status', p.status,
    'created_at', p.created_at, 'updated_at', p.updated_at, 'resolved_at', p.resolved_at,
    'resolved_by_name', (select full_name from public.profiles where id = p.resolved_by),
    'a', public.sim_side(p.owner_a, p.sub_a, array(select m ->> 'sha_a' from jsonb_array_elements(p.matches) m)),
    'b', public.sim_side(p.owner_b, p.sub_b, array(select m ->> 'sha_b' from jsonb_array_elements(p.matches) m)),
    'matches', (select coalesce(jsonb_agg(jsonb_build_object(
                  'kind', x.m ->> 'kind', 'score', (x.m ->> 'score')::integer,
                  'file_a', public.sim_file((x.m ->> 'file_a')::uuid), 'file_b', public.sim_file((x.m ->> 'file_b')::uuid)
                ) order by x.ord), '[]'::jsonb)
                from jsonb_array_elements(p.matches) with ordinality x(m, ord))
  )
$$;

-- The pair, if the caller teaches its class.
create or replace function public.sim_pair_for_teacher(p_pair uuid)
returns public.similarity_pairs language plpgsql stable security definer set search_path = ''
as $$
declare v public.similarity_pairs;
begin
  select p.* into v from public.similarity_pairs p join public.assignments a on a.id = p.assignment_id
   where p.id = p_pair and public.teaches_class(a.class_id);
  if v.id is null then raise exception 'AWJ_FORBIDDEN'; end if;
  return v;
end $$;

-- All pairs of an assignment (open, checked, confirmed), highest percentage first.
create or replace function public.similarity_list(p_assignment uuid)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare v_a public.assignments;
begin
  select * into v_a from public.assignments where id = p_assignment;
  if v_a.id is null or v_a.kind <> 'official' or not public.teaches_class(v_a.class_id) then raise exception 'AWJ_FORBIDDEN'; end if;
  return jsonb_build_object('mode', v_a.submission_mode, 'pairs', coalesce((
    select jsonb_agg(public.sim_pair_json(p) order by p.score desc, p.created_at, p.id)
    from public.similarity_pairs p where p.assignment_id = p_assignment), '[]'::jsonb));
end $$;

-- Extracted texts of the "text" matches (for highlighting the shared words).
create or replace function public.similarity_pair_texts(p_pair uuid)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare v public.similarity_pairs := public.sim_pair_for_teacher(p_pair);
begin
  return coalesce((
    select jsonb_agg(jsonb_build_object('file_a', fa.id, 'file_b', fb.id, 'text_a', fa.extracted_text, 'text_b', fb.extracted_text) order by x.ord)
    from jsonb_array_elements(v.matches) with ordinality x(m, ord)
    join public.submission_files fa on fa.id = (x.m ->> 'file_a')::uuid
    join public.submission_files fb on fb.id = (x.m ->> 'file_b')::uuid
    where x.m ->> 'kind' = 'text'), '[]'::jsonb);
end $$;

-- "تحققت — ليس نسخاً" (not_copy) or "نسخ مؤكد" (confirmed).
create or replace function public.similarity_resolve(p_pair uuid, p_status text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare v public.similarity_pairs := public.sim_pair_for_teacher(p_pair);
begin
  if p_status is null or p_status not in ('not_copy', 'confirmed') then raise exception 'AWJ_INVALID_STATUS'; end if;
  update public.similarity_pairs set status = p_status, resolved_by = auth.uid(), resolved_at = now(), updated_at = now()
   where id = v.id returning * into v;
  return public.sim_pair_json(v);
end $$;

-- "اسأل الاثنين": one question, sent to both sides as an ordinary teacher question (nothing about similarity).
create or replace function public.similarity_ask(p_pair uuid, p_question text)
returns integer language plpgsql security definer set search_path = ''
as $$
declare
  v      public.similarity_pairs := public.sim_pair_for_teacher(p_pair);
  v_grp  boolean := (select submission_mode = 'group' from public.assignments where id = v.assignment_id);
  v_ids  uuid[];
  v_q    text := btrim(coalesce(p_question, ''));
begin
  if char_length(v_q) not between 2 and 500 then raise exception 'AWJ_INVALID_QUESTION'; end if;
  v_ids := public.radar_target(v.assignment_id, case when v_grp then null else v.owner_a end, case when v_grp then v.owner_a end)
        || public.radar_target(v.assignment_id, case when v_grp then null else v.owner_b end, case when v_grp then v.owner_b end);
  insert into public.notifications (recipient_id, kind, assignment_id, body, created_by)
  select distinct unnest(v_ids), 'question'::public.notification_kind, v.assignment_id, v_q, auth.uid();
  return cardinality(array(select distinct unnest(v_ids)));
end $$;

-- ---------------------------------------------------------------- teacher: export (milestone 11)

-- One row per student of the class (with or without a submission): latest version, effective verdicts,
-- grade from those verdicts (null when nothing is marked), sent feedback, files.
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
          'marks', mk.marks,
          'grade', case when exists (select 1 from jsonb_array_elements(mk.marks) e where e ->> 'verdict' is not null)
                        then public.btec_grade(mk.marks) end,
          'feedback', (select jsonb_build_object('grade', f.grade, 'result', f.result, 'body', f.body, 'sent_at', f.sent_at)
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

-- ---------------------------------------------------------------- submit: dHash stored, similarity refreshed

create or replace function public.submit_assignment(p_assignment uuid, p_files jsonb, p_answers jsonb default '[]'::jsonb,
                                                    p_confirmed integer[] default null)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_a       public.assignments;
  v_group   uuid;
  v_student uuid;
  v_due     timestamptz;
  v_late    boolean;
  v_version integer;
  v_sub     uuid;
  v_f       jsonb;
  v_q       record;
  v_answers jsonb := '[]'::jsonb;
  v_answer  text;
  v_path    text;
  v_task    uuid;
  v_obj     record;
  v_mime    text;
  v_size    bigint;
  v_kind    text;
  v_name    text;
  v_sha     text;
  v_pos     integer := 0;
  v_prev    jsonb;
  v_conf    integer[];
  v_unread  boolean;
  v_dhash   text;
begin
  select * into v_a from public.assignments where id = p_assignment;
  if v_a.id is null or v_a.status <> 'published' or not public.in_class(v_a.class_id) then
    raise exception 'AWJ_FORBIDDEN';
  end if;

  if v_a.submission_mode = 'group' then
    select group_id into v_group from public.class_members where class_id = v_a.class_id and student_id = auth.uid();
    if v_group is null then raise exception 'AWJ_NO_GROUP'; end if;
    perform pg_advisory_xact_lock(hashtextextended(p_assignment::text || v_group::text, 0));
  else
    v_student := auth.uid();
    perform pg_advisory_xact_lock(hashtextextended(p_assignment::text || v_student::text, 0));
  end if;

  v_due := public.owner_due(p_assignment, v_student, v_group);
  v_late := now() > v_due;
  if v_late and not v_a.allow_late then raise exception 'AWJ_DEADLINE_PASSED'; end if;

  if jsonb_typeof(p_files) is distinct from 'array' or jsonb_array_length(p_files) = 0 then
    raise exception 'AWJ_NO_FILES';
  end if;
  if jsonb_array_length(p_files) > 30 then raise exception 'AWJ_TOO_MANY_FILES'; end if;

  -- answers are optional; every question is snapshotted ('' when left blank)
  for v_q in select id, position, question from public.understanding_questions
             where assignment_id = p_assignment order by position loop
    v_answer := null;
    select btrim(coalesce(e ->> 'answer', '')) into v_answer
    from jsonb_array_elements(case when jsonb_typeof(p_answers) = 'array' then p_answers else '[]'::jsonb end) e
    where e ->> 'question_id' = v_q.id::text
    limit 1;
    if char_length(coalesce(v_answer, '')) > 3000 then raise exception 'AWJ_ANSWER_TOO_LONG:%', v_q.position; end if;
    v_answers := v_answers || jsonb_build_object('question_id', v_q.id, 'position', v_q.position,
                                                 'question', v_q.question, 'answer', coalesce(v_answer, ''));
  end loop;

  -- confirmations ("بند تأكيد"): given by the pre-submit check, else (QR) kept from the previous version
  select check_report into v_prev from public.submissions
  where assignment_id = p_assignment and is_latest and (owner_student = v_student or owner_group = v_group);
  v_conf := coalesce(p_confirmed,
                     array(select x::integer from jsonb_array_elements_text(coalesce(v_prev -> 'confirmed', '[]'::jsonb)) x));

  select coalesce(max(version), 0) + 1 into v_version from public.submissions
  where assignment_id = p_assignment
    and (owner_student = v_student or owner_group = v_group);
  update public.submissions set is_latest = false
  where assignment_id = p_assignment and is_latest
    and (owner_student = v_student or owner_group = v_group);

  insert into public.submissions (assignment_id, submitted_by, owner_student, owner_group, version, is_late, answers)
  values (p_assignment, auth.uid(), v_student, v_group, v_version, v_late, v_answers)
  returning id into v_sub;

  for v_f in select value from jsonb_array_elements(p_files) loop
    v_pos := v_pos + 1;
    v_path := coalesce(v_f ->> 'path', '');
    v_name := btrim(coalesce(v_f ->> 'file_name', ''));
    v_sha := lower(coalesce(v_f ->> 'sha256', ''));
    begin
      v_task := (v_f ->> 'task_id')::uuid;
    exception when others then
      raise exception 'AWJ_INVALID_TASK';
    end;
    if not exists (select 1 from public.tasks where id = v_task and assignment_id = p_assignment) then
      raise exception 'AWJ_INVALID_TASK';
    end if;
    if char_length(v_name) not between 1 and 200 then raise exception 'AWJ_INVALID_FILE'; end if;
    if v_sha !~ '^[0-9a-f]{64}$' then raise exception 'AWJ_INVALID_FILE'; end if;

    if not (
      v_path ~ ('^' || auth.uid()::text || '/' || p_assignment::text || '/[^/]+$')
      or exists (
        select 1 from public.submission_files sf join public.submissions s on s.id = sf.submission_id
        where sf.path = v_path and s.assignment_id = p_assignment and s.id <> v_sub
          and (s.owner_student = v_student or s.owner_group = v_group)
      )
    ) then
      raise exception 'AWJ_INVALID_FILE';
    end if;

    select metadata into v_obj from storage.objects where bucket_id = 'submission-files' and name = v_path;
    if not found then raise exception 'AWJ_INVALID_FILE'; end if;
    v_mime := lower(coalesce(v_obj.metadata ->> 'mimetype', ''));
    v_size := coalesce((v_obj.metadata ->> 'size')::bigint, 0);
    v_kind := case
      when v_mime like 'image/%' then 'image'
      when v_mime = 'application/pdf' then 'pdf'
      when v_mime in ('application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') then 'word'
      when v_mime in ('application/vnd.ms-powerpoint', 'application/vnd.openxmlformats-officedocument.presentationml.presentation') then 'powerpoint'
      when v_mime in ('video/mp4', 'video/quicktime') then 'video'
    end;
    if v_kind is null then raise exception 'AWJ_INVALID_FILE_TYPE'; end if;
    if v_size > (case when v_kind = 'video' then 52428800 else 10485760 end) then
      raise exception 'AWJ_FILE_TOO_LARGE';
    end if;

    -- "this file does not open" (PDF/Word the browser could not read); a reused file keeps its flag
    v_unread := v_kind in ('pdf', 'word') and coalesce(
      case when v_f ->> 'unreadable' in ('true', 'false') then (v_f ->> 'unreadable')::boolean end,
      (select sf.unreadable from public.submission_files sf where sf.path = v_path and sf.submission_id <> v_sub limit 1),
      false);

    -- image fingerprint from the browser (dHash); a reused file keeps its own
    v_dhash := case when v_kind = 'image' then coalesce(
      case when lower(coalesce(v_f ->> 'dhash', '')) ~ '^[0-9a-f]{16}$' then lower(v_f ->> 'dhash') end,
      (select sf.dhash from public.submission_files sf where sf.path = v_path and sf.submission_id <> v_sub and sf.dhash is not null limit 1)) end;

    -- a reused file keeps the text extracted when it was first submitted
    insert into public.submission_files (submission_id, task_id, position, path, file_name, mime, kind, size_bytes, sha256, unreadable, dhash, extracted_text)
    values (v_sub, v_task, v_pos, v_path, v_name, v_mime, v_kind, v_size, v_sha, v_unread, v_dhash,
            coalesce(nullif(left(v_f ->> 'extracted_text', 200000), ''),
                     (select sf.extracted_text from public.submission_files sf
                       where sf.path = v_path and sf.submission_id <> v_sub and sf.extracted_text is not null limit 1)));
  end loop;

  -- pre-submit check saved with the version + similarity with the other owners (official work only)
  if v_a.kind = 'official' then
    perform public.refresh_check_report(v_sub, v_conf);
    perform public.refresh_similarity(p_assignment, v_sub);
  end if;

  return jsonb_build_object('id', v_sub, 'version', v_version, 'is_late', v_late);
end $$;

create or replace function public.submit_by_qr(p_token text, p_task uuid, p_files jsonb, p_note text default null)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_info   jsonb := public.qr_open(p_token);
  v_a      uuid := (v_info ->> 'assignment_id')::uuid;
  v_mode   text := v_info ->> 'mode';
  v_letter text;
  v_name   text;
  v_stamp  text;
  v_latest public.submissions;
  v_group  uuid;
  v_files  jsonb := '[]'::jsonb;
  v_f      jsonb;
  v_ext    text;
  v_i      integer := 0;
  v_n      integer;
  v_r      jsonb;
  v_note   text := nullif(btrim(coalesce(p_note, '')), '');
begin
  if char_length(coalesce(v_note, '')) > 500 then raise exception 'AWJ_INVALID_NOTE'; end if;
  if v_info ->> 'blocked' = 'no_group' then raise exception 'AWJ_NO_GROUP'; end if;
  if v_info ->> 'blocked' = 'deadline' then raise exception 'AWJ_DEADLINE_PASSED'; end if;
  if v_info ->> 'task_id' is not null and p_task is distinct from (v_info ->> 'task_id')::uuid then
    raise exception 'AWJ_INVALID_TASK';
  end if;
  select t.letter into v_letter from public.tasks t where t.id = p_task and t.assignment_id = v_a;
  if v_letter is null then raise exception 'AWJ_INVALID_TASK'; end if;
  if jsonb_typeof(p_files) is distinct from 'array' then raise exception 'AWJ_NO_FILES'; end if;
  v_n := jsonb_array_length(p_files);
  if v_n = 0 then raise exception 'AWJ_NO_FILES'; end if;
  if v_n > 10 then raise exception 'AWJ_TOO_MANY_FILES'; end if;

  -- automatic name: student + task + Amman time
  select full_name into v_name from public.profiles where id = auth.uid();
  v_stamp := to_char(now() at time zone 'Asia/Amman', 'YYYY-MM-DD HH24.MI');
  for v_f in select value from jsonb_array_elements(p_files) loop
    v_i := v_i + 1;
    v_ext := lower(substring(coalesce(v_f ->> 'path', '') from '\.([A-Za-z0-9]{1,5})$'));
    v_files := v_files || jsonb_build_object(
      'task_id', p_task, 'path', v_f ->> 'path', 'sha256', v_f ->> 'sha256', 'dhash', v_f ->> 'dhash',
      'file_name', left(v_name, 80) || case when v_info ->> 'kind' = 'activity' then ' - ' || left(v_info ->> 'title', 60) else ' - Task ' || v_letter end || ' - ' || v_stamp
                   || case when v_n > 1 then ' (' || v_i || ')' else '' end
                   || coalesce('.' || v_ext, ''));
  end loop;

  -- the other tasks keep the files of the previous version (and the answers stay)
  if v_mode = 'group' then
    select m.group_id into v_group from public.class_members m join public.assignments a on a.class_id = m.class_id
     where a.id = v_a and m.student_id = auth.uid();
  end if;
  select s.* into v_latest from public.submissions s
   where s.assignment_id = v_a and s.is_latest
     and ((v_mode = 'individual' and s.owner_student = auth.uid()) or (v_group is not null and s.owner_group = v_group));
  if v_latest.id is not null then
    select v_files || coalesce(jsonb_agg(jsonb_build_object('task_id', f.task_id, 'path', f.path, 'sha256', f.sha256,
                                                            'dhash', f.dhash, 'file_name', f.file_name) order by f.position), '[]'::jsonb)
      into v_files
    from public.submission_files f where f.submission_id = v_latest.id and f.task_id <> p_task;
  end if;
  if jsonb_array_length(v_files) > 30 then raise exception 'AWJ_TOO_MANY_FILES'; end if;

  v_r := public.submit_assignment(v_a, v_files,
           coalesce((select jsonb_agg(jsonb_build_object('question_id', x ->> 'question_id', 'answer', x ->> 'answer'))
                     from jsonb_array_elements(v_latest.answers) x), '[]'::jsonb));
  update public.submissions set source = 'qr', note = v_note where id = (v_r ->> 'id')::uuid;
  return v_r || jsonb_build_object('task_letter', v_letter, 'carried', jsonb_array_length(v_files) - v_n);
end $$;

-- ---------------------------------------------------------------- radar: the similarity slot (after "not opened")

create or replace function public.radar_for(p_class uuid)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare v jsonb;
begin
  with cur as (
    select a.* from public.assignments a
    where a.class_id = p_class and a.status = 'published' and a.kind = 'official'
      and greatest(a.due_at, (select max(e.due_at) from public.deadline_extensions e where e.assignment_id = a.id))
          > now() - interval '7 days'
  ),
  members as (
    select m.student_id, m.group_id, m.joined_at, p.full_name
    from public.class_members m join public.profiles p on p.id = m.student_id
    where m.class_id = p_class and p.approval = 'approved' and not p.disabled
  ),
  owners as (
    select c.id as assignment_id, m.student_id as owner_student, null::uuid as owner_group,
           m.full_name as name, null::text as members, m.joined_at, array[m.student_id] as student_ids
    from cur c cross join members m
    where c.submission_mode = 'individual'
    union all
    select c.id, null, g.id, g.name,
           string_agg(m.full_name, '، ' order by m.full_name), min(m.joined_at), array_agg(m.student_id)
    from cur c join public.groups g on g.class_id = p_class
    join members m on m.group_id = g.id
    where c.submission_mode = 'group'
    group by c.id, g.id, g.name
  ),
  facts as (
    select o.*, c.title, c.submission_mode, c.published_at,
           public.owner_due(c.id, o.owner_student, o.owner_group) as due_at,
           s.id as sub_id, s.version, s.is_late, s.submitted_at,
           coalesce(s.id is not null and exists (
             select 1 from jsonb_array_elements(s.answers) x where btrim(coalesce(x ->> 'answer', '')) = ''
           ), false) as missing_answer,
           case when s.id is null then '{}'::text[] else coalesce((
             select array_agg(t.letter order by t.letter) from public.tasks t
             where t.assignment_id = c.id
               and not exists (select 1 from public.submission_files f where f.submission_id = s.id and f.task_id = t.id)
           ), '{}') end as missing_tasks,
           (select max(op.last_opened_at) from public.assignment_opens op
             where op.assignment_id = c.id and op.student_id = any(o.student_ids)) as last_opened,
           (s.id is not null and not exists (select 1 from public.feedback fb where fb.submission_id = s.id)) as waiting_grade,
           (select jsonb_build_object('pair', sp.id, 'score', sp.score, 'kind', sp.kind,
                     'with', public.owner_name(case when sp.owner_a = coalesce(o.owner_student, o.owner_group) then sp.owner_b else sp.owner_a end))
              from public.similarity_pairs sp
             where s.id is not null and sp.assignment_id = c.id and sp.status = 'open'
               and coalesce(o.owner_student, o.owner_group) in (sp.owner_a, sp.owner_b)
             order by sp.score desc, sp.id limit 1) as similar
    from owners o
    join cur c on c.id = o.assignment_id
    left join public.submissions s on s.assignment_id = c.id and s.is_latest
      and (s.owner_student = o.owner_student or s.owner_group = o.owner_group)
  ),
  ranked as (
    select f.*,
      case
        when f.sub_id is null and f.due_at <= now() + interval '48 hours' then 'red:due'
        when f.sub_id is not null and f.missing_answer then 'red:no_answer'
        when f.sub_id is null and coalesce(f.last_opened, greatest(f.published_at, f.joined_at)) <= now() - interval '3 days' then 'red:not_opened'
        when f.sub_id is not null and f.similar is not null then 'red:similar'
        when f.sub_id is not null and f.is_late then 'yellow:late'
        when f.sub_id is not null and cardinality(f.missing_tasks) > 0 then 'yellow:missing_task'
        when f.sub_id is not null then 'green:complete'
        else 'none:pending'
      end as rule
    from facts f
  )
  select jsonb_build_object(
    'now', now(),
    'rows', coalesce((
      select jsonb_agg(jsonb_build_object(
        'assignment_id', r.assignment_id, 'title', r.title, 'mode', r.submission_mode,
        'owner_student', r.owner_student, 'owner_group', r.owner_group, 'name', r.name, 'members', r.members,
        'color', split_part(r.rule, ':', 1), 'reason', split_part(r.rule, ':', 2),
        'due_at', r.due_at, 'extended', r.due_at is distinct from (select a.due_at from public.assignments a where a.id = r.assignment_id),
        'submitted_at', r.submitted_at, 'version', r.version, 'missing_tasks', to_jsonb(r.missing_tasks),
        'last_opened', r.last_opened,
        'waiting_grade', r.waiting_grade,
        'similar', r.similar
      ) order by array_position(array['red', 'yellow', 'green', 'none'], split_part(r.rule, ':', 1)), r.due_at, r.name)
      from ranked r
    ), '[]'::jsonb),
    'assignments', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', c.id, 'title', c.title, 'due_at', c.due_at, 'mode', c.submission_mode,
        'total', (select count(*) from ranked r where r.assignment_id = c.id),
        'submitted', (select count(*) from ranked r where r.assignment_id = c.id and r.sub_id is not null),
        'waiting_grade', (select count(*) from ranked r where r.assignment_id = c.id and r.waiting_grade)
      ) order by c.due_at)
      from cur c
    ), '[]'::jsonb),
    -- class activities: only "سلّم X من Y", never colours
    'activities', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', a.id, 'title', a.title, 'due_at', a.due_at,
        'today', (a.due_at at time zone 'Asia/Amman')::date = (now() at time zone 'Asia/Amman')::date,
        'total', (select count(*) from members),
        'submitted', (select count(distinct s.owner_student) from public.submissions s
                       join members m on m.student_id = s.owner_student where s.assignment_id = a.id)
      ) order by a.due_at)
      from public.assignments a
      where a.class_id = p_class and a.kind = 'activity' and a.status = 'published'
        and (a.due_at > now() or (a.due_at at time zone 'Asia/Amman')::date = (now() at time zone 'Asia/Amman')::date)
    ), '[]'::jsonb)
  ) into v;
  return v;
end $$;
revoke all on function public.radar_for(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------- demo

create or replace function public.demo_add_submission(
  p_assignment uuid, p_student uuid, p_group uuid, p_by uuid, p_version integer, p_latest boolean,
  p_late boolean, p_at timestamptz, p_answers jsonb, p_files jsonb)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare
  v_sub uuid;
  v_f   jsonb;
  v_d   public.demo_files;
  v_pos integer := 0;
begin
  insert into public.submissions (assignment_id, submitted_by, owner_student, owner_group, version, is_latest, is_late, answers, submitted_at)
  values (p_assignment, p_by, p_student, p_group, p_version, p_latest, p_late, p_answers, p_at)
  returning id into v_sub;
  for v_f in select value from jsonb_array_elements(p_files) loop
    v_pos := v_pos + 1;
    select * into v_d from public.demo_files where key = v_f ->> 'key';
    if v_d.key is null then raise exception 'AWJ_DEMO_FILE_MISSING:%', v_f ->> 'key'; end if;
    insert into public.submission_files (submission_id, task_id, position, path, file_name, mime, kind, size_bytes, sha256, dhash, extracted_text)
    values (v_sub, (v_f ->> 'task')::uuid, v_pos, v_d.path, v_d.file_name, v_d.mime, v_d.kind, v_d.size_bytes, v_d.sha256, v_d.dhash, v_d.extracted_text);
  end loop;
  return v_sub;
end $$;
revoke all on function public.demo_add_submission(uuid, uuid, uuid, uuid, integer, boolean, boolean, timestamptz, jsonb, jsonb) from public, anon, authenticated;

create or replace function public.reset_demo()
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_now     timestamptz := now();
  v_files   integer;
  v_url     text;
  v_key     text;
  v_bucket  text;
  v_paths   text[];
  v_i       integer;
  v_act     uuid := gen_random_uuid();
  v_act_t   uuid;
  v_sub     uuid;
  v_owner   uuid;
  v_r       jsonb;
  v_class   uuid;
  v_teacher uuid;
  v_a1      uuid;
  v_st      uuid[];
  v_yazan   uuid;
  v_full    constant jsonb := '{"A.P1":["met"],"A.M1":["met"],"A.D1":["met"],"B.P2":["met"],"B.M2":["met"],"B.D2":["met"]}';
  v_pm      constant jsonb := '{"A.P1":["met"],"A.M1":["met"],"B.P2":["met"],"B.M2":["met"]}';
  v_p       constant jsonb := '{"A.P1":["met"],"B.P2":["met"]}';
begin
  -- 1. files uploaded by demo accounts during the day: deleted through the Storage API (pg_net),
  --    so the files really go. The service key is read from Vault HERE ONLY.
  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'awj_supabase_url';
  select decrypted_secret into v_key from vault.decrypted_secrets where name = 'awj_service_role_key';
  if v_url is null or v_key is null then
    raise notice 'AWJ: demo storage cleanup skipped (Vault secrets missing)';
    v_files := -1;
  else
    v_files := 0;
    for v_bucket, v_paths in
      select o.bucket_id, array_agg(o.name order by o.name)
      from storage.objects o
      where (o.bucket_id = 'submission-files'
             and (storage.foldername(o.name))[1] in (select d.user_id::text from public.demo_accounts d))
         or (o.bucket_id = 'assignment-files'
             and (storage.foldername(o.name))[1] in (select d.user_id::text from public.demo_accounts d where d.role = 'teacher'))
      group by o.bucket_id
    loop
      v_i := 1;
      while v_i <= cardinality(v_paths) loop
        perform net.http_delete(
          url := rtrim(v_url, '/') || '/storage/v1/object/' || v_bucket,
          body := jsonb_build_object('prefixes', to_jsonb(v_paths[v_i : v_i + 499])),
          headers := jsonb_build_object('Authorization', 'Bearer ' || v_key, 'apikey', v_key, 'Content-Type', 'application/json'),
          timeout_milliseconds := 30000
        );
        v_i := v_i + 500;
      end loop;
      v_files := v_files + cardinality(v_paths);
    end loop;
  end if;
  v_key := null;

  -- 2. milestone-12 rebuild (deletes only is_demo schools; aborts if real schools change)
  v_r := public.reset_demo_base();
  v_class := (v_r ->> 'class_id')::uuid;
  select user_id into v_teacher from public.demo_accounts where role = 'teacher';
  select array_agg(user_id order by idx) into v_st from public.demo_accounts where role = 'student';
  v_yazan := v_st[1];
  select id into v_a1 from public.assignments where class_id = v_class and submission_mode = 'individual';

  -- 3. comment bank of أ. رنا (defaults + her own, with usage counts)
  insert into public.comment_bank (teacher_id, text, uses, created_at)
  select v_teacher, t, u, v_now - interval '10 days' - make_interval(mins => o::integer)
  from unnest(array[
    'ناقصك التبرير', 'اربط جوابك بالمعيار', 'أضف أمثلة من مشروعك', 'وضّح خطواتك بالترتيب',
    'استخدم مصطلحات الوحدة', 'قارن بين خيارين على الأقل', 'اذكر مصادر معلوماتك', 'عمل ممتاز، استمر',
    'القائمة تحتاج تكلفة لكل طبق', 'صورة الطبق غير واضحة، صوّرها بإضاءة أفضل'
  ], array[5, 4, 3, 1, 1, 2, 0, 4, 3, 1]) with ordinality x(t, u, o)
  on conflict (teacher_id, text) do update set uses = excluded.uses;

  -- 4. assignment 1: 6 graded (D, D, M, M, P, P) + 2 "needs revision" (يزن: U, idx 12: P)
  perform public.demo_grade((select id from public.submissions where assignment_id = v_a1 and owner_student = v_st[4] and is_latest),
    v_teacher, v_full, array['عمل ممتاز، استمر'],
    'عمل ممتاز. أحسنت في A.P1، وصفت أساليب خدمة الطعام بوضوح. أحسنت في A.M1، شرحت كيف يناسب كل أسلوب نوعاً من الزبائن بأمثلة. أحسنت في A.D1، قيّمت أسلوبين للخدمة بعمق ووصلت لحكم مقنع. أحسنت في B.P2 وB.M2، قائمتك مسعّرة بدقة وتراعي الاحتياجات الغذائية. أحسنت في B.D2، برّرت اختياراتك من حيث التكلفة والقيمة الغذائية. عمل ممتاز، استمر.',
    v_now - interval '9 hours');
  perform public.demo_grade((select id from public.submissions where assignment_id = v_a1 and owner_student = v_st[11] and is_latest),
    v_teacher, v_full, '{}',
    'أحسنت في A.P1، وصفت أساليب الخدمة بوضوح. أحسنت في A.M1، شرحت ملاءمة كل أسلوب للزبائن. أحسنت في A.D1، تقييمك متوازن ومدعوم بأمثلة. أحسنت في B.P2 وB.M2 وB.D2، قائمة متكاملة ومبرّرة.',
    v_now - interval '8 hours');
  perform public.demo_grade((select id from public.submissions where assignment_id = v_a1 and owner_student = v_st[5] and is_latest),
    v_teacher, v_pm, array['قارن بين خيارين على الأقل'],
    'أحسنت في A.P1، وصفت أساليب الخدمة بوضوح. أحسنت في A.M1، شرحت كيف تناسب الأساليب أنواع الزبائن. أحسنت في B.P2 وB.M2، قائمتك مسعّرة وتراعي الاحتياجات الغذائية. لتحقيق A.D1 قيّم ملاءمة أسلوبين للخدمة لمنشأة تختارها، واذكر نقاط القوة والضعف لكل منهما ثم احكم. لتحقيق B.D2 برّر اختيارات قائمتك من حيث التكلفة والقيمة الغذائية وجاذبيتها للزبائن. قارن بين خيارين على الأقل.',
    v_now - interval '7 hours');
  perform public.demo_grade((select id from public.submissions where assignment_id = v_a1 and owner_student = v_st[8] and is_latest),
    v_teacher, v_pm, array['ناقصك التبرير'],
    'أحسنت في A.P1 وA.M1، وصفت أساليب الخدمة وشرحت ملاءمتها للزبائن. أحسنت في B.P2 وB.M2، القائمة واضحة ومسعّرة. لتحقيق B.D2 برّر لماذا اخترت هذه الأطباق مقارنة ببدائل أخرى. لتحقيق A.D1 قيّم أسلوبين للخدمة واختر الأنسب مع السبب. ناقصك التبرير.',
    v_now - interval '6 hours');
  perform public.demo_grade((select id from public.submissions where assignment_id = v_a1 and owner_student = v_st[9] and is_latest),
    v_teacher, v_p, array['أضف أمثلة من مشروعك'],
    'أحسنت في A.P1، وصفت أساليب الخدمة الأساسية. أحسنت في B.P2، القائمة مسعّرة لثلاثة أطباق. لتحقيق A.M1 اشرح كيف يناسب كل أسلوب خدمة نوعاً من الزبائن. لتحقيق B.M2 اشرح كيف تلبي قائمتك الاحتياجات الغذائية وتوقعات الضيوف. أضف أمثلة من مشروعك.',
    v_now - interval '5 hours');
  perform public.demo_grade((select id from public.submissions where assignment_id = v_a1 and owner_student = v_st[10] and is_latest),
    v_teacher, v_p, '{}',
    'أحسنت في A.P1 وB.P2، وصفت أساليب الخدمة وقدّمت قائمة مسعّرة. لتحقيق A.M1 اشرح العلاقة بين أسلوب الخدمة ونوع الزبون. لتحقيق B.M2 اشرح كيف تراعي قائمتك الحميات المختلفة.',
    v_now - interval '4 hours');
  perform public.demo_grade((select id from public.submissions where assignment_id = v_a1 and owner_student = v_st[12] and is_latest),
    v_teacher, '{"A.P1":["met"],"A.M1":["met"],"B.P2":["met"],"B.M2":["partial","ذكرت النباتيين فقط"]}'::jsonb, array['اربط جوابك بالمعيار'],
    'أحسنت في A.P1 وA.M1، وصفت أساليب الخدمة وشرحت ملاءمتها. أحسنت في B.P2، القائمة مسعّرة. في B.M2 شرحت جزءاً من المطلوب لكن ينقصك: ذكرت النباتيين فقط، اشرح أيضاً كيف تراعي الحساسية الغذائية وتوقعات الضيوف. اربط جوابك بالمعيار.',
    v_now - interval '3 hours');
  perform public.demo_grade((select id from public.submissions where assignment_id = v_a1 and owner_student = v_yazan and is_latest),
    v_teacher,
    '{"A.P1":["met"],"A.M1":["partial","ذكرت أنواع الزبائن لكن لم تربطها بأسلوب الخدمة"],"A.D1":["not_met"],"B.P2":["not_met","لم ترفع القائمة المسعّرة"],"B.M2":["not_met"],"B.D2":["not_met"]}'::jsonb,
    array['اربط جوابك بالمعيار', 'القائمة تحتاج تكلفة لكل طبق'],
    'أحسنت في A.P1، وصفت أساليب خدمة الطعام بوضوح. في A.M1 شرحت جزءاً من المطلوب لكن ينقصك: ذكرت أنواع الزبائن لكن لم تربطها بأسلوب الخدمة، اشرح لماذا يناسب كل أسلوب نوعاً منهم. B.P2 لم يتحقق بعد: لم ترفع القائمة المسعّرة، ارفع قائمة من ثلاثة أطباق مع تكلفة كل طبق. لتحقيق B.M2 اشرح كيف تلبي قائمتك الاحتياجات الغذائية وتوقعات الضيوف. لتحقيق A.D1 قيّم ملاءمة أسلوبين للخدمة لمنشأة تختارها. لتحقيق B.D2 برّر اختياراتك من حيث التكلفة والقيمة الغذائية. اربط جوابك بالمعيار. القائمة تحتاج تكلفة لكل طبق.',
    v_now - interval '90 minutes');

  -- everyone but يزن has already read the feedback notification
  update public.notifications set read_at = created_at + interval '30 minutes'
   where kind = 'feedback' and assignment_id = v_a1 and recipient_id <> v_yazan;

  -- 5. scan & submit: stable QR tokens (printed codes keep working after the daily reset)
  --    + the newest image submission shown as coming from the workshop (📱)
  update public.assignments set qr_token = case submission_mode when 'individual' then 'demo-food' else 'demo-event' end
   where class_id = v_class;
  update public.tasks t set qr_token = a.qr_token || '-' || lower(t.letter)
    from public.assignments a where a.id = t.assignment_id and a.class_id = v_class;
  update public.submissions set source = 'qr'
   where id = (select s.id from public.submissions s join public.assignments a on a.id = s.assignment_id
                where a.class_id = v_class and s.is_latest
                  and exists (select 1 from public.submission_files f where f.submission_id = s.id and f.kind = 'image')
                order by s.submitted_at desc limit 1);

  -- 6. class activity "تحضير طبق اليوم": ends today 23:59 Amman, 10 photos (not يزن, so judges can
  --    submit live as يزن), fixed QR demo-today, a few "تمام" and one comment
  insert into public.assignments (id, class_id, created_by, title, description, due_at, status, published_at,
                                  submission_mode, allow_late, kind, qr_token, created_at)
  values (v_act, v_class, v_teacher, 'تحضير طبق اليوم', 'صوّر طبقك بعد التقديم من زاوية واضحة وبإضاءة جيدة.',
          ((v_now at time zone 'Asia/Amman')::date + time '23:59') at time zone 'Asia/Amman',
          'published', v_now - interval '2 hours', 'individual', false, 'activity', 'demo-today', v_now - interval '2 hours');
  insert into public.tasks (assignment_id, letter, qr_token) values (v_act, 'A', 'demo-today-a') returning id into v_act_t;
  for v_i in 2..11 loop
    v_sub := public.demo_add_submission(v_act, v_st[v_i], null, v_st[v_i], 1, true, false,
               v_now - make_interval(mins => (12 - v_i) * 6 + 4), '[]'::jsonb,
               jsonb_build_array(jsonb_build_object('task', v_act_t, 'key', 'b-' || lpad(v_i::text, 2, '0'))));
    update public.submissions
       set source = 'qr',
           note = case v_i when 3 then 'استخدمت صلصة الطماطم بدل الكريمة' when 7 then 'زيّنت الطبق بالبقدونس' end
     where id = v_sub;
    if v_i in (4, 5, 8, 10) then
      insert into public.activity_reviews (submission_id, ok, updated_by, updated_at)
      values (v_sub, true, v_teacher, v_now - interval '20 minutes');
    end if;
    if v_i = 6 then
      insert into public.activity_reviews (submission_id, comment, updated_by, updated_at)
      values (v_sub, 'الصورة مظلمة، صوّر الطبق قرب الشباك', v_teacher, v_now - interval '15 minutes');
      insert into public.notifications (recipient_id, kind, assignment_id, body, created_by, created_at)
      values (v_st[v_i], 'activity_comment', v_act, 'الصورة مظلمة، صوّر الطبق قرب الشباك', v_teacher, v_now - interval '15 minutes');
    end if;
  end loop;

  -- 6b. similarity demo files: learner 13 reworded learner 10's report (task A, ~75%) and
  --     learner 8 handed in learner 5's dish photo at a smaller size (task B). 6 and 7 share 'a-copy'.
  update public.submission_files f
     set path = d.path, file_name = d.file_name, mime = d.mime, kind = d.kind, size_bytes = d.size_bytes,
         sha256 = d.sha256, dhash = d.dhash, extracted_text = d.extracted_text
    from public.demo_files d, public.submissions s, public.tasks t
   where d.key = 'a-near' and s.id = f.submission_id and t.id = f.task_id
     and s.assignment_id = v_a1 and s.owner_student = v_st[13] and t.letter = 'A';
  update public.submission_files f
     set path = d.path, file_name = d.file_name, mime = d.mime, kind = d.kind, size_bytes = d.size_bytes,
         sha256 = d.sha256, dhash = d.dhash, extracted_text = d.extracted_text
    from public.demo_files d, public.submissions s, public.tasks t
   where d.key = 'b-resized' and s.id = f.submission_id and t.id = f.task_id
     and s.assignment_id = v_a1 and s.owner_student = v_st[8] and t.letter = 'B';

  -- 7. pre-submit check: two extra conditions on the individual assignment + a saved report on every
  --    official submission (يزن confirmed nothing, idx 9 skipped the dish photo; the rest confirmed all)
  insert into public.checklist_items (assignment_id, position, text, kind, value) values
    (v_a1, 3, 'أضفت صورة الطبق النهائي', 'confirm', null),
    (v_a1, 4, 'ملف PDF واحد على الأقل', 'file_type', 'pdf');
  for v_sub, v_owner in
    select s.id, s.owner_student from public.submissions s join public.assignments a on a.id = s.assignment_id
    where a.class_id = v_class and a.kind = 'official'
  loop
    perform public.refresh_check_report(v_sub, case when v_owner = v_yazan then '{}'::integer[]
                                                    when v_owner = v_st[9] then '{1,2}'::integer[]
                                                    else '{1,2,3}'::integer[] end);
  end loop;

  -- 7b. similarity on every official assignment: 6 ↔ 7 identical and 5 ↔ 8 image stay open (red);
  --     the text pair 10 ↔ 13 was already checked by أ. رنا ("تحققت — ليس نسخاً")
  for v_sub in select a.id from public.assignments a where a.class_id = v_class and a.kind = 'official' loop
    perform public.refresh_similarity(v_sub, null);
  end loop;
  update public.similarity_pairs set status = 'not_copy', resolved_by = v_teacher, resolved_at = v_now - interval '1 hour'
   where assignment_id = v_a1 and kind = 'text';

  -- 8. landing snapshot again (now with "waiting for grading" counts)
  update public.demo_snapshot
     set data = jsonb_build_object('class_name', 'الحادي عشر — ضيافة', 'radar', public.radar_for(v_class), 'recent', public.recent_for(v_class, 6)),
         created_at = v_now
   where id = 1;

  return v_r || jsonb_build_object('feedback', (select count(*) from public.feedback f where f.assignment_id = v_a1),
                                   'similar_pairs', (select count(*) from public.similarity_pairs p where p.assignment_id = v_a1),
                                   'storage_files_deleted', v_files);
end $$;
revoke all on function public.reset_demo() from public, anon, authenticated;

-- ---------------------------------------------------------------- grants

revoke all on function public.sim_normalize(text), public.sim_shingles(text), public.sim_jaccard(integer[], integer[]),
  public.sim_hamming(text, text), public.submission_files_shingles(), public.sim_matches(uuid, uuid),
  public.sim_store(uuid, public.submissions, public.submissions, boolean), public.refresh_similarity(uuid, uuid),
  public.owner_name(uuid), public.sim_file(uuid), public.sim_side(uuid, uuid, text[]), public.sim_pair_json(public.similarity_pairs),
  public.sim_pair_for_teacher(uuid), public.similarity_list(uuid), public.similarity_pair_texts(uuid),
  public.similarity_resolve(uuid, text), public.similarity_ask(uuid, text), public.assignment_export(uuid),
  public.submit_assignment(uuid, jsonb, jsonb, integer[]), public.submit_by_qr(text, uuid, jsonb, text)
  from public, anon, authenticated;
grant execute on function public.similarity_list(uuid), public.similarity_pair_texts(uuid), public.similarity_resolve(uuid, text),
  public.similarity_ask(uuid, text), public.assignment_export(uuid),
  public.submit_assignment(uuid, jsonb, jsonb, integer[]), public.submit_by_qr(text, uuid, jsonb, text) to authenticated;
