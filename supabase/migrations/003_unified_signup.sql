-- 003: unified signup + coordinator-assigned roles.
--
-- Everyone signs up the same way (name, username or email, password, school code) and is
-- signed in immediately as 'pending' with NO role. The school's coordinator then approves
-- each user as student or teacher (single or batch), rejects, changes role, or disables.
-- Creating a school (coordinator) is a separate signup carrying `school_name`.
-- Username logins use the synthetic email <username>@users.awj.app.

-- ---------------------------------------------------------------- profile shape

alter table public.profiles drop constraint profiles_student_username;
alter table public.profiles alter column role drop not null;
alter table public.profiles add column disabled boolean not null default false;
alter table public.profiles
  add constraint profiles_approved_has_role check (approval <> 'approved' or role is not null);

-- ---------------------------------------------------------------- helpers
-- my_role() now returns NULL unless the caller is approved and not disabled, so every
-- policy built on it automatically excludes pending/rejected/disabled users.

create or replace function public.my_role()
returns public.user_role language sql stable security definer set search_path = ''
as $$
  select role from public.profiles
  where id = auth.uid() and approval = 'approved' and not disabled
$$;

create or replace function public.i_am_active()
returns boolean language sql stable security definer set search_path = ''
as $$ select public.my_role() is not null $$;

drop function public.i_am_approved();

revoke all on function public.i_am_active() from public, anon;
grant execute on function public.i_am_active() to authenticated;

-- ---------------------------------------------------------------- signup trigger

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  login_domain constant text := 'users.awj.app';
  meta     jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
  v_name   text  := btrim(coalesce(meta ->> 'full_name', ''));
  v_school uuid;
  v_code   text;
  v_user   text;
begin
  -- Users created outside the app (dashboard, scripts without metadata) get no profile.
  if meta ->> 'full_name' is null then
    return new;
  end if;
  if char_length(v_name) not between 2 and 80 then
    raise exception 'AWJ_INVALID_NAME';
  end if;

  if lower(split_part(new.email, '@', 2)) = login_domain then
    v_user := lower(split_part(new.email, '@', 1));
    if v_user !~ '^[a-z0-9._]{3,30}$' then
      raise exception 'AWJ_INVALID_USERNAME';
    end if;
  end if;

  if char_length(btrim(coalesce(meta ->> 'school_name', ''))) > 0 then
    -- New school: the creator is its coordinator, approved immediately.
    if char_length(btrim(meta ->> 'school_name')) not between 2 and 120 then
      raise exception 'AWJ_INVALID_SCHOOL_NAME';
    end if;
    loop
      v_code := public.generate_code();
      exit when not exists (select 1 from public.schools where code = v_code);
    end loop;
    insert into public.schools (name, code, created_by)
    values (btrim(meta ->> 'school_name'), v_code, new.id)
    returning id into v_school;
    insert into public.profiles (id, school_id, role, full_name, username, email, approval, decided_at)
    values (new.id, v_school, 'coordinator', v_name, v_user, new.email, 'approved', now());
  else
    select id into v_school
    from public.schools
    where code = upper(btrim(coalesce(meta ->> 'school_code', '')));
    if v_school is null then
      raise exception 'AWJ_SCHOOL_NOT_FOUND';
    end if;
    insert into public.profiles (id, school_id, role, full_name, username, email, approval)
    values (new.id, v_school, null, v_name, v_user, new.email, 'pending');
  end if;

  return new;
end $$;
revoke all on function public.handle_new_user() from public, anon, authenticated;

-- ---------------------------------------------------------------- coordinator RPCs

drop function public.decide_teacher(uuid, boolean);

-- The caller's school, if the caller is an active coordinator; otherwise an error.
create or replace function public.coordinator_school()
returns uuid language plpgsql stable security definer set search_path = ''
as $$
declare v_school uuid;
begin
  select school_id into v_school from public.profiles
  where id = auth.uid() and role = 'coordinator' and approval = 'approved' and not disabled;
  if v_school is null then
    raise exception 'AWJ_FORBIDDEN';
  end if;
  return v_school;
end $$;
revoke all on function public.coordinator_school() from public, anon, authenticated;

-- Approve one or many users of my school as student or teacher. Returns how many changed.
create or replace function public.approve_users(p_ids uuid[], p_role public.user_role)
returns integer language plpgsql security definer set search_path = ''
as $$
declare
  v_school uuid := public.coordinator_school();
  v_count  integer;
begin
  if p_role not in ('student', 'teacher') then
    raise exception 'AWJ_INVALID_ROLE';
  end if;
  update public.profiles
     set role = p_role, approval = 'approved', disabled = false,
         decided_by = auth.uid(), decided_at = now()
   where id = any (p_ids)
     and school_id = v_school
     and role is distinct from 'coordinator';
  get diagnostics v_count = row_count;
  return v_count;
end $$;

-- Reject a user of my school (they keep an account but see nothing).
create or replace function public.reject_user(p_id uuid)
returns void language plpgsql security definer set search_path = ''
as $$
declare v_school uuid := public.coordinator_school();
begin
  update public.profiles
     set approval = 'rejected', role = null, decided_by = auth.uid(), decided_at = now()
   where id = p_id and school_id = v_school and role is distinct from 'coordinator';
  if not found then raise exception 'AWJ_NOT_FOUND'; end if;
end $$;

-- Switch an approved user between student and teacher.
create or replace function public.set_user_role(p_id uuid, p_role public.user_role)
returns void language plpgsql security definer set search_path = ''
as $$
declare v_school uuid := public.coordinator_school();
begin
  if p_role not in ('student', 'teacher') then
    raise exception 'AWJ_INVALID_ROLE';
  end if;
  update public.profiles
     set role = p_role, decided_by = auth.uid(), decided_at = now()
   where id = p_id and school_id = v_school and approval = 'approved'
     and role in ('student', 'teacher');
  if not found then raise exception 'AWJ_NOT_FOUND'; end if;
end $$;

-- Disable / re-enable a user of my school.
create or replace function public.set_user_disabled(p_id uuid, p_disabled boolean)
returns void language plpgsql security definer set search_path = ''
as $$
declare v_school uuid := public.coordinator_school();
begin
  update public.profiles
     set disabled = p_disabled, decided_by = auth.uid(), decided_at = now()
   where id = p_id and school_id = v_school and role is distinct from 'coordinator';
  if not found then raise exception 'AWJ_NOT_FOUND'; end if;
end $$;

-- Any signed-in user may fix their own display name (allowed even while pending).
create or replace function public.update_my_name(p_name text)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if char_length(btrim(coalesce(p_name, ''))) not between 2 and 80 then
    raise exception 'AWJ_INVALID_NAME';
  end if;
  update public.profiles set full_name = btrim(p_name) where id = auth.uid();
  if not found then raise exception 'AWJ_NOT_FOUND'; end if;
end $$;

revoke all on function
  public.approve_users(uuid[], public.user_role),
  public.reject_user(uuid),
  public.set_user_role(uuid, public.user_role),
  public.set_user_disabled(uuid, boolean),
  public.update_my_name(text)
from public, anon;
grant execute on function
  public.approve_users(uuid[], public.user_role),
  public.reject_user(uuid),
  public.set_user_role(uuid, public.user_role),
  public.set_user_disabled(uuid, boolean),
  public.update_my_name(text)
to authenticated;
