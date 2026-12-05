-- 004: real schools seeded by the owner + profile editing.
--
-- * schools.is_demo marks the judges' demo school. Any demo reset (reset_demo) must only
--   ever delete schools where is_demo = true; real schools (is_demo = false, the default)
--   are never touched by it.
-- * Coordinators of real schools are created by the owner in the Supabase dashboard (no signup
--   metadata, so handle_new_user creates no profile) and linked to their school with SQL.
-- * update_school_name: a coordinator renames their own school.

alter table public.schools add column is_demo boolean not null default false;

create or replace function public.update_school_name(p_name text)
returns void language plpgsql security definer set search_path = ''
as $$
declare v_school uuid := public.coordinator_school();
begin
  if char_length(btrim(coalesce(p_name, ''))) not between 2 and 120 then
    raise exception 'AWJ_INVALID_SCHOOL_NAME';
  end if;
  update public.schools set name = btrim(p_name) where id = v_school;
end $$;

revoke all on function public.update_school_name(text) from public, anon;
grant execute on function public.update_school_name(text) to authenticated;
