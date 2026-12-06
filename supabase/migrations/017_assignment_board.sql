-- 017: assignment page for the teacher (section 3) — numbers + live submissions box in ONE read.
-- assignment_board(p_assignment): teacher of the class only, official work only.
-- * owners = approved, active students of the class (individual) or the class's groups (group mode)
-- * one row per owner: latest version only (first file, file count, task, source, time) or "not yet"
-- * numbers: submitted X of Y, late, waiting for grading, graded, on-time %, grades D/M/P/U

-- Internal: one row per owner with its latest version and its own due date.
create or replace function public.board_owners(p_assignment uuid)
returns table (owner_id uuid, owner_name text, is_group boolean, members integer, due_at timestamptz,
               submission_id uuid, version integer, submitted_at timestamptz, is_late boolean, source text,
               is_resubmission boolean, sent boolean, ord integer)
language sql stable security definer set search_path = ''
as $$
  with a as (select * from public.assignments where id = p_assignment),
  o as (
    select m.student_id as id, p.full_name as name, false as grp, 1 as members, p.full_name as sort_key, 0 as pos
    from a join public.class_members m on m.class_id = a.class_id
    join public.profiles p on p.id = m.student_id
    where a.submission_mode = 'individual' and p.approval = 'approved' and not p.disabled
    union all
    select g.id, g.name, true,
           (select count(*)::integer from public.class_members m where m.group_id = g.id), g.name, g.position
    from a join public.groups g on g.class_id = a.class_id
    where a.submission_mode = 'group'
  )
  select o.id, o.name, o.grp, o.members,
         public.owner_due(p_assignment, case when o.grp then null else o.id end, case when o.grp then o.id end),
         s.id, s.version, s.submitted_at, s.is_late, s.source, coalesce(s.is_resubmission, false),
         exists (select 1 from public.feedback f where f.submission_id = s.id),
         (row_number() over (order by o.pos, o.sort_key, o.id))::integer
  from o
  left join public.submissions s on s.assignment_id = p_assignment and s.is_latest
       and ((not o.grp and s.owner_student = o.id) or (o.grp and s.owner_group = o.id))
$$;
revoke all on function public.board_owners(uuid) from public, anon, authenticated;

create or replace function public.assignment_board(p_assignment uuid)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  v_a   public.assignments;
  v_now timestamptz := now();
begin
  select * into v_a from public.assignments where id = p_assignment;
  if v_a.id is null or v_a.kind <> 'official' or v_a.status <> 'published' or not public.teaches_class(v_a.class_id) then
    raise exception 'AWJ_FORBIDDEN';
  end if;

  return (
    with b as (select * from public.board_owners(p_assignment)),
    g as (
      select f.grade, count(*)::integer as n from public.feedback f
      join public.submissions s on s.id = f.submission_id
      where s.assignment_id = p_assignment and s.is_latest
      group by f.grade
    )
    select jsonb_build_object(
      'class_name', (select name from public.classes where id = v_a.class_id),
      'mode', v_a.submission_mode,
      'due_at', v_a.due_at,
      -- nearest due date still ahead for someone who has not submitted (extensions count)
      'next_due', (select min(b.due_at) from b where b.submission_id is null and b.due_at > v_now),
      'stats', jsonb_build_object(
        'total', (select count(*) from b),
        'submitted', (select count(*) from b where b.submission_id is not null),
        -- late = handed in after the due date, or still nothing after it
        'late', (select count(*) from b where b.is_late or (b.submission_id is null and b.due_at < v_now)),
        'missing_overdue', (select count(*) from b where b.submission_id is null and b.due_at < v_now),
        'waiting', (select count(*) from b where b.submission_id is not null and not b.sent),
        'graded', (select count(*) from b where b.sent),
        -- on time among owners whose due date passed or who handed in; null when nobody yet
        'on_time_pct', (select case when count(*) = 0 then null
                                    else round(100.0 * count(*) filter (where b.submission_id is not null and not b.is_late) / count(*))::integer end
                        from b where b.submission_id is not null or b.due_at < v_now),
        'grades', jsonb_build_object(
          'D', coalesce((select n from g where grade = 'D'), 0), 'M', coalesce((select n from g where grade = 'M'), 0),
          'P', coalesce((select n from g where grade = 'P'), 0), 'U', coalesce((select n from g where grade = 'U'), 0))
      ),
      'rows', coalesce((
        select jsonb_agg(jsonb_build_object(
          'owner_id', b.owner_id, 'name', b.owner_name, 'is_group', b.is_group, 'members', b.members, 'due_at', b.due_at,
          'submission_id', b.submission_id, 'version', b.version, 'submitted_at', b.submitted_at, 'is_late', b.is_late,
          'source', b.source, 'is_resubmission', b.is_resubmission, 'sent', b.sent,
          'files', (select count(*) from public.submission_files f where f.submission_id = b.submission_id),
          'file', (select jsonb_build_object('file_name', f.file_name, 'kind', f.kind, 'task', t.letter, 'task_title', t.title)
                   from public.submission_files f join public.tasks t on t.id = f.task_id
                   where f.submission_id = b.submission_id order by t.letter, f.position limit 1)
        ) order by b.ord)
        from b
      ), '[]'::jsonb)
    )
  );
end $$;
revoke all on function public.assignment_board(uuid) from public, anon;
grant execute on function public.assignment_board(uuid) to authenticated;
