-- Keep the radar's existing rows and totals, but classify each owner from their latest version
-- and the feedback sent for that exact version.
create or replace function public.class_radar(p_class uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_radar jsonb;
  v_rows jsonb;
begin
  if not public.teaches_class(p_class) then
    raise exception 'AWJ_FORBIDDEN';
  end if;

  v_radar := public.radar_for(p_class);

  with base as (
    select
      r.value as radar_row,
      r.ordinality as row_order,
      (r.value ->> 'assignment_id')::uuid as assignment_id,
      nullif(r.value ->> 'owner_student', '')::uuid as owner_student,
      nullif(r.value ->> 'owner_group', '')::uuid as owner_group
    from jsonb_array_elements(coalesce(v_radar -> 'rows', '[]'::jsonb))
      with ordinality as r(value, ordinality)
  ),
  owners as (
    select
      b.*,
      case
        when b.owner_student is not null then array[b.owner_student]
        else coalesce((
          select array_agg(m.student_id order by m.student_id)
          from public.class_members m
          join public.profiles p on p.id = m.student_id
          where m.class_id = p_class
            and m.group_id = b.owner_group
            and p.approval = 'approved'
            and not p.disabled
        ), '{}'::uuid[])
      end as student_ids
    from base b
  ),
  latest as (
    select
      o.*,
      s.id as submission_id,
      coalesce((
        select count(distinct fb.student_id)
        from public.feedback fb
        where fb.submission_id = s.id
          and fb.student_id = any(o.student_ids)
      ), 0)::integer as feedback_count,
      exists (
        select 1
        from public.feedback fb
        cross join lateral jsonb_array_elements(fb.marks) mark
        where fb.submission_id = s.id
          and fb.student_id = any(o.student_ids)
          and mark.value ->> 'verdict' = 'not_met'
      ) as has_not_met,
      exists (
        select 1
        from public.feedback fb
        cross join lateral jsonb_array_elements(fb.marks) mark
        where fb.submission_id = s.id
          and fb.student_id = any(o.student_ids)
          and mark.value ->> 'verdict' = 'partial'
      ) as has_partial,
      (
        cardinality(o.student_ids) > 0
        and (
          select count(distinct fb.student_id)
          from public.feedback fb
          where fb.submission_id = s.id
            and fb.student_id = any(o.student_ids)
        ) = cardinality(o.student_ids)
        and not exists (
          select 1
          from public.feedback fb
          cross join lateral jsonb_array_elements(fb.marks) mark
          where fb.submission_id = s.id
            and fb.student_id = any(o.student_ids)
            and coalesce(mark.value ->> 'verdict', '') <> 'met'
        )
        and not exists (
          select 1
          from public.feedback fb
          where fb.submission_id = s.id
            and fb.student_id = any(o.student_ids)
            and jsonb_array_length(fb.marks) = 0
        )
      ) as all_met
    from owners o
    left join public.submissions s
      on s.assignment_id = o.assignment_id
     and s.is_latest
     and (
       (o.owner_student is not null and s.owner_student = o.owner_student)
       or (o.owner_group is not null and s.owner_group = o.owner_group)
     )
  ),
  classified as (
    select
      l.*,
      case
        when l.submission_id is null
         and (l.radar_row ->> 'due_at')::timestamptz < now()
          then 'red:due'
        when l.submission_id is null
          then 'none:pending'
        when l.has_not_met
          then 'red:not_met'
        when coalesce(jsonb_array_length(l.radar_row -> 'missing_tasks'), 0) > 0
          then 'yellow:missing_task'
        when l.radar_row ->> 'reason' = 'no_answer'
          then 'yellow:no_answer'
        when l.has_partial
          then 'yellow:partial'
        when l.feedback_count < cardinality(l.student_ids) or not l.all_met
          then 'yellow:awaiting_grade'
        else 'green:complete'
      end as status_rule
    from latest l
  )
  select coalesce(
    jsonb_agg(
      c.radar_row || jsonb_build_object(
        'color', split_part(c.status_rule, ':', 1),
        'reason', split_part(c.status_rule, ':', 2),
        'waiting_grade', c.submission_id is not null
          and c.feedback_count < cardinality(c.student_ids)
      )
      order by c.row_order
    ),
    '[]'::jsonb
  )
  into v_rows
  from classified c;

  return v_radar || jsonb_build_object('rows', v_rows);
end
$$;
