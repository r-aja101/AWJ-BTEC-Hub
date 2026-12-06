-- 018: coordinator home dashboard (section 2) — every number from ONE school-scoped function.
-- coordinator_dashboard(p_unit): approved coordinator only, own school only; p_unit = classes.unit_name
-- (null = all units). Official published work; one row per owner (student, or group in group mode) with
-- its latest version (board_owners from 017), its own due date (extensions / approved resubmissions count).
--   late    = due date passed and nothing handed in yet (the table's "متأخر"; duration since the due date)
--   waiting = latest version with no sent feedback (duration since it was handed in)
--   on-time = per class: handed in on time / (handed in or due date passed); the card shows the class average
-- Alert sentences are written by the page from these numbers.

create or replace function public.coordinator_dashboard(p_unit text default null)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  v_school uuid := public.my_school_id();
  v_now    timestamptz := now();
  v_unit   text := nullif(btrim(coalesce(p_unit, '')), '');
begin
  if coalesce(public.my_role() = 'coordinator', false) is false or v_school is null then
    raise exception 'AWJ_FORBIDDEN';
  end if;

  return (
    with cls as (
      select c.id, c.name, c.unit_name, c.teacher_id from public.classes c
      where c.school_id = v_school and (v_unit is null or c.unit_name = v_unit)
    ),
    asg as (
      select a.id, a.title, a.class_id from public.assignments a
      join cls on cls.id = a.class_id
      where a.kind = 'official' and a.status = 'published'
    ),
    o as (
      select asg.id as assignment_id, asg.title, asg.class_id, b.*
      from asg cross join lateral public.board_owners(asg.id) b
    ),
    -- one line per owner × assignment that needs attention
    todo as (
      select o.*, case when o.submission_id is null then 'late' else 'waiting' end as state,
             case when o.submission_id is null then o.due_at else o.submitted_at end as since
      from o
      where (o.submission_id is null and o.due_at < v_now) or (o.submission_id is not null and not o.sent)
    ),
    per_class as (
      select cls.id, cls.name, cls.unit_name,
             (select case when count(*) = 0 then null
                          else round(100.0 * count(*) filter (where o.submission_id is not null and not o.is_late) / count(*))::integer end
              from o where o.class_id = cls.id and (o.submission_id is not null or o.due_at < v_now)) as on_time_pct
      from cls
    ),
    teachers as (
      select p.id, p.full_name from public.profiles p
      where p.school_id = v_school and p.role = 'teacher' and p.approval = 'approved' and not p.disabled
        and (v_unit is null or exists (select 1 from cls where cls.teacher_id = p.id))
    ),
    grades as (
      select f.grade, count(*)::integer as n
      from public.feedback f
      join public.submissions s on s.id = f.submission_id and s.is_latest
      join asg on asg.id = s.assignment_id
      group by f.grade
    )
    select jsonb_build_object(
      'generated_at', v_now,
      'unit', v_unit,
      'units', coalesce((select jsonb_agg(u order by u) from (select distinct c.unit_name as u from public.classes c
                         where c.school_id = v_school and c.unit_name is not null) x), '[]'::jsonb),
      'pending_users', (select count(*) from public.profiles p where p.school_id = v_school and p.approval = 'pending'),
      'stats', jsonb_build_object(
        'late', (select count(*) from todo where state = 'late'),
        'waiting', (select count(*) from todo where state = 'waiting'),
        'avg_wait_hours', (select round(avg(extract(epoch from v_now - since)) / 3600)::integer from todo where state = 'waiting'),
        'waited_5d', (select count(*) from todo where state = 'waiting' and since <= v_now - interval '5 days'),
        'on_time_pct', (select round(avg(on_time_pct))::integer from per_class where on_time_pct is not null)
      ),
      'workload', coalesce((
        select jsonb_agg(jsonb_build_object('teacher_id', t.id, 'name', t.full_name, 'waiting', t.n) order by t.n desc, t.full_name)
        from (select te.id, te.full_name,
                     (select count(*) from todo join cls on cls.id = todo.class_id
                      where todo.state = 'waiting' and cls.teacher_id = te.id)::integer as n
              from teachers te) t
      ), '[]'::jsonb),
      'grades', jsonb_build_object(
        'D', coalesce((select n from grades where grade = 'D'), 0), 'M', coalesce((select n from grades where grade = 'M'), 0),
        'P', coalesce((select n from grades where grade = 'P'), 0), 'U', coalesce((select n from grades where grade = 'U'), 0)),
      'classes', coalesce((
        select jsonb_agg(jsonb_build_object('class_id', pc.id, 'name', pc.name, 'unit', pc.unit_name, 'on_time_pct', pc.on_time_pct)
                         order by pc.on_time_pct nulls last, pc.name)
        from per_class pc
      ), '[]'::jsonb),
      -- oldest first; capped so a huge school still loads fast
      'items', coalesce((
        select jsonb_agg(x order by (x ->> 'since')) from (
          select jsonb_build_object(
            'key', todo.assignment_id::text || ':' || todo.owner_id::text,
            'assignment_id', todo.assignment_id, 'assignment', todo.title,
            'owner', todo.owner_name, 'is_group', todo.is_group,
            'class_id', todo.class_id, 'class', cls.name,
            'teacher_id', cls.teacher_id, 'teacher', tp.full_name,
            'state', todo.state, 'since', todo.since, 'is_late', coalesce(todo.is_late, false)
          ) as x
          from todo join cls on cls.id = todo.class_id
          join public.profiles tp on tp.id = cls.teacher_id
          order by todo.since
          limit 300
        ) l
      ), '[]'::jsonb)
    )
  );
end $$;
revoke all on function public.coordinator_dashboard(text) from public, anon, authenticated;
grant execute on function public.coordinator_dashboard(text) to authenticated;
