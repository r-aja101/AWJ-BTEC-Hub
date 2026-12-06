-- Archived work is hidden from student result lists as well as active assignment lists.
create or replace function public.my_results(p_assignment uuid default null)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
begin
  if not coalesce(public.my_role() = 'student', false) then raise exception 'AWJ_FORBIDDEN'; end if;
  return coalesce((
    select jsonb_agg(x order by x ->> 'sent_at' desc) from (
      select distinct on (f.assignment_id) jsonb_build_object(
        'assignment_id', f.assignment_id, 'submission_id', f.submission_id, 'version', s.version,
        'is_latest', s.is_latest, 'grade', f.grade, 'result', f.result, 'marks', f.marks, 'body', f.body,
        'sent_at', f.sent_at,
        'resubmit_until', r.due_at,
        'resubmit_state', public.resubmit_state(f.assignment_id, s.owner_student, s.owner_group)
      ) as x
      from public.feedback f
      join public.submissions s on s.id = f.submission_id
      join public.assignments a on a.id = f.assignment_id
      left join public.resubmissions r on r.assignment_id = f.assignment_id and r.status = 'approved'
        and ((s.owner_student is not null and r.owner_student = s.owner_student) or (s.owner_group is not null and r.owner_group = s.owner_group))
      where f.student_id = auth.uid()
        and a.status = 'published'
        and a.archived_at is null
        and public.in_class(a.class_id)
        and (p_assignment is null or f.assignment_id = p_assignment)
      order by f.assignment_id, f.sent_at desc
    ) t
  ), '[]'::jsonb);
end $$;

revoke all on function public.my_results(uuid) from public, anon;
grant execute on function public.my_results(uuid) to authenticated;
