-- 034: report a save only when the assignment row is present and its update timestamp changed.
create or replace function public.save_assignment_checked(
  p_id uuid,
  p_class uuid,
  p_data jsonb,
  p_publish boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_before timestamptz;
  v_after timestamptz;
  v_had_row boolean := false;
  v_saved_id uuid;
begin
  if p_id is null
     or not coalesce(public.my_role() = 'teacher', false)
     or not coalesce(public.teaches_class(p_class), false) then
    raise exception 'AWJ_FORBIDDEN';
  end if;

  select a.updated_at into v_before
  from public.assignments a
  where a.id = p_id
    and public.teaches_class(a.class_id);
  v_had_row := found;

  v_saved_id := public.save_assignment(p_id, p_class, p_data, p_publish);
  if v_saved_id is distinct from p_id then
    raise exception 'AWJ_SAVE_NOT_CONFIRMED';
  end if;

  select a.updated_at into v_after
  from public.assignments a
  where a.id = p_id
    and a.class_id = p_class
    and public.teaches_class(a.class_id);
  if not found then
    raise exception 'AWJ_SAVE_ROW_NOT_FOUND';
  end if;
  if v_had_row and v_after is not distinct from v_before then
    raise exception 'AWJ_SAVE_ZERO_ROWS';
  end if;

  return jsonb_build_object('id', p_id, 'updated_at', v_after);
end
$$;

revoke all on function public.save_assignment_checked(uuid, uuid, jsonb, boolean) from public, anon, authenticated;
grant execute on function public.save_assignment_checked(uuid, uuid, jsonb, boolean) to authenticated;
