-- Recent submissions are visible to the class teacher (including a verifier who teaches it)
-- and to coordinators of the class's school only.
create or replace function public.class_recent_submissions(p_class uuid, p_limit integer default 10)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
begin
  if not coalesce(
    public.teaches_class(p_class)
    or (
      public.i_am_coordinator()
      and exists (
        select 1
        from public.classes c
        where c.id = p_class
          and c.school_id = public.my_school_id()
      )
    ),
    false
  ) then
    raise exception 'AWJ_FORBIDDEN';
  end if;
  return public.recent_for(p_class, p_limit);
end $$;

revoke all on function public.class_recent_submissions(uuid, integer) from public, anon, authenticated;
grant execute on function public.class_recent_submissions(uuid, integer) to authenticated;
