-- 002: schools, profiles, signup trigger, teacher approval.
--
-- Account creation flow (all enforced here, not in the UI):
--   * coordinator: signs up with school_name -> a new school with a unique code is created.
--   * teacher:     signs up with school_code -> profile is 'pending' until the coordinator decides.
--   * student:     signs up with school_code + username -> approved immediately.
--                  Students authenticate with a synthetic email <username>@students.awj.app.
-- Profiles are never written directly by clients; only the trigger and RPCs below write them.

-- ---------------------------------------------------------------- tables

create table public.schools (
  id         uuid primary key default gen_random_uuid(),
  name       text not null check (char_length(btrim(name)) between 2 and 120),
  code       text not null unique check (code ~ '^[A-Z2-9]{6}$'),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);
alter table public.schools enable row level security;

create table public.profiles (
  id         uuid primary key references auth.users (id) on delete cascade,
  school_id  uuid not null references public.schools (id) on delete cascade,
  role       public.user_role not null,
  full_name  text not null check (char_length(btrim(full_name)) between 2 and 80),
  username   text unique check (username ~ '^[a-z0-9._]{3,30}$'),
  email      text not null,
  approval   public.approval_status not null default 'pending',
  decided_by uuid references public.profiles (id) on delete set null,
  decided_at timestamptz,
  created_at timestamptz not null default now(),
  constraint profiles_student_username check ((role = 'student') = (username is not null))
);
create index profiles_school_role_idx on public.profiles (school_id, role, approval);
alter table public.profiles enable row level security;

-- Clients only ever read these tables; all writes go through security-definer code.
revoke insert, update, delete, truncate on public.schools, public.profiles from anon, authenticated;
revoke all on public.schools, public.profiles from anon;

-- ---------------------------------------------------------------- helpers
-- Security definer so RLS policies can read the caller's profile without recursion.

create or replace function public.my_school_id()
returns uuid language sql stable security definer set search_path = ''
as $$ select school_id from public.profiles where id = auth.uid() $$;

create or replace function public.my_role()
returns public.user_role language sql stable security definer set search_path = ''
as $$ select role from public.profiles where id = auth.uid() $$;

create or replace function public.i_am_approved()
returns boolean language sql stable security definer set search_path = ''
as $$ select coalesce((select approval = 'approved' from public.profiles where id = auth.uid()), false) $$;

revoke all on function public.my_school_id(), public.my_role(), public.i_am_approved() from public, anon;
grant execute on function public.my_school_id(), public.my_role(), public.i_am_approved() to authenticated;

-- Unambiguous 6-char code (no I/O/0/1). 32 symbols, so each random byte maps without bias.
create or replace function public.generate_code()
returns text language plpgsql volatile set search_path = ''
as $$
declare
  alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  bytes bytea := extensions.gen_random_bytes(6);
  result text := '';
begin
  for i in 0..5 loop
    result := result || substr(alphabet, (get_byte(bytes, i) % 32) + 1, 1);
  end loop;
  return result;
end $$;
revoke all on function public.generate_code() from public, anon, authenticated;

-- ---------------------------------------------------------------- RLS

-- Members see their own school (name + code).
create policy schools_select_own on public.schools
  for select to authenticated
  using (id = public.my_school_id());

-- Everyone sees their own profile; the coordinator sees every profile in their school.
create policy profiles_select_self on public.profiles
  for select to authenticated
  using (id = auth.uid());

create policy profiles_select_coordinator on public.profiles
  for select to authenticated
  using (public.my_role() = 'coordinator' and school_id = public.my_school_id());

-- ---------------------------------------------------------------- signup trigger

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  student_domain constant text := 'students.awj.app';
  meta      jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
  v_role    text  := meta ->> 'role';
  v_name    text  := btrim(coalesce(meta ->> 'full_name', ''));
  v_school  uuid;
  v_code    text;
  v_user    text;
  v_domain  text  := lower(split_part(new.email, '@', 2));
begin
  -- Users created outside the app (dashboard, scripts without metadata) get no profile.
  if v_role is null then
    return new;
  end if;

  if char_length(v_name) not between 2 and 80 then
    raise exception 'AWJ_INVALID_NAME';
  end if;
  if v_role <> 'student' and v_domain = student_domain then
    raise exception 'AWJ_INVALID_EMAIL';
  end if;

  if v_role = 'coordinator' then
    if char_length(btrim(coalesce(meta ->> 'school_name', ''))) not between 2 and 120 then
      raise exception 'AWJ_INVALID_SCHOOL_NAME';
    end if;
    loop
      v_code := public.generate_code();
      exit when not exists (select 1 from public.schools where code = v_code);
    end loop;
    insert into public.schools (name, code, created_by)
    values (btrim(meta ->> 'school_name'), v_code, new.id)
    returning id into v_school;
    insert into public.profiles (id, school_id, role, full_name, email, approval, decided_at)
    values (new.id, v_school, 'coordinator', v_name, new.email, 'approved', now());

  elsif v_role in ('teacher', 'student') then
    select id into v_school
    from public.schools
    where code = upper(btrim(coalesce(meta ->> 'school_code', '')));
    if v_school is null then
      raise exception 'AWJ_SCHOOL_NOT_FOUND';
    end if;

    if v_role = 'teacher' then
      insert into public.profiles (id, school_id, role, full_name, email, approval)
      values (new.id, v_school, 'teacher', v_name, new.email, 'pending');
    else
      v_user := lower(btrim(coalesce(meta ->> 'username', '')));
      if v_domain <> student_domain or lower(split_part(new.email, '@', 1)) <> v_user then
        raise exception 'AWJ_INVALID_USERNAME';
      end if;
      insert into public.profiles (id, school_id, role, full_name, username, email, approval, decided_at)
      values (new.id, v_school, 'student', v_name, v_user, new.email, 'approved', now());
    end if;

  else
    raise exception 'AWJ_INVALID_ROLE';
  end if;

  return new;
end $$;
revoke all on function public.handle_new_user() from public, anon, authenticated;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------- public RPCs

-- Signup form: show the school name for a typed code (null if not found).
create or replace function public.school_name_by_code(p_code text)
returns text language sql stable security definer set search_path = ''
as $$ select name from public.schools where code = upper(btrim(p_code)) $$;

-- Signup form: is this student username free?
create or replace function public.username_available(p_username text)
returns boolean language sql stable security definer set search_path = ''
as $$ select not exists (select 1 from public.profiles where username = lower(btrim(p_username))) $$;

revoke all on function public.school_name_by_code(text), public.username_available(text) from public;
grant execute on function public.school_name_by_code(text), public.username_available(text) to anon, authenticated;

-- Coordinator approves or rejects a teacher of their own school.
create or replace function public.decide_teacher(p_teacher uuid, p_approve boolean)
returns public.approval_status language plpgsql security definer set search_path = ''
as $$
declare
  v_me     public.profiles;
  v_status public.approval_status := case when p_approve then 'approved' else 'rejected' end;
begin
  select * into v_me from public.profiles where id = auth.uid();
  if v_me.id is null or v_me.role <> 'coordinator' then
    raise exception 'AWJ_FORBIDDEN';
  end if;

  update public.profiles
     set approval = v_status, decided_by = v_me.id, decided_at = now()
   where id = p_teacher and school_id = v_me.school_id and role = 'teacher';
  if not found then
    raise exception 'AWJ_NOT_FOUND';
  end if;
  return v_status;
end $$;
revoke all on function public.decide_teacher(uuid, boolean) from public, anon;
grant execute on function public.decide_teacher(uuid, boolean) to authenticated;
