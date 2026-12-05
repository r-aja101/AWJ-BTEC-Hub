-- 005: classes, groups and joining a class by its 6-char code.
--
-- * A teacher creates a class (name, optional unit name) and gets a unique code.
-- * An approved student of the SAME school joins by typing the code.
-- * The teacher splits students into N groups automatically, then moves individuals.
-- Visibility: a teacher sees only their own classes, groups, members and those students'
-- profiles; a student sees only their own classes, their own membership row and their own
-- group. Everything requires an active account (my_role() is null otherwise).
-- All writes go through the security-definer RPCs below.

-- ---------------------------------------------------------------- tables

create table public.classes (
  id         uuid primary key default gen_random_uuid(),
  school_id  uuid not null references public.schools (id) on delete cascade,
  teacher_id uuid not null references public.profiles (id) on delete cascade,
  name       text not null check (char_length(btrim(name)) between 2 and 80),
  unit_name  text check (unit_name is null or char_length(btrim(unit_name)) between 2 and 120),
  code       text not null unique check (code ~ '^[A-Z2-9]{6}$'),
  created_at timestamptz not null default now()
);
create index classes_teacher_idx on public.classes (teacher_id);
create index classes_school_idx on public.classes (school_id);

create table public.groups (
  id         uuid primary key default gen_random_uuid(),
  class_id   uuid not null references public.classes (id) on delete cascade,
  position   integer not null check (position between 1 and 20),
  name       text not null check (char_length(btrim(name)) between 1 and 40),
  created_at timestamptz not null default now(),
  unique (class_id, position),
  unique (id, class_id)
);

create table public.class_members (
  class_id   uuid not null references public.classes (id) on delete cascade,
  student_id uuid not null references public.profiles (id) on delete cascade,
  group_id   uuid,
  joined_at  timestamptz not null default now(),
  primary key (class_id, student_id),
  -- A member's group must belong to the same class; deleting a group just unassigns.
  foreign key (group_id, class_id) references public.groups (id, class_id) on delete set null (group_id)
);
create index class_members_student_idx on public.class_members (student_id);
create index class_members_group_idx on public.class_members (group_id);

alter table public.classes enable row level security;
alter table public.groups enable row level security;
alter table public.class_members enable row level security;

revoke all on public.classes, public.groups, public.class_members from anon;
revoke insert, update, delete, truncate on public.classes, public.groups, public.class_members from authenticated;

-- ---------------------------------------------------------------- helpers (no RLS recursion)

create or replace function public.teaches_class(p_class uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select public.my_role() = 'teacher'
     and exists (select 1 from public.classes where id = p_class and teacher_id = auth.uid())
$$;

create or replace function public.in_class(p_class uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select public.my_role() = 'student'
     and exists (select 1 from public.class_members where class_id = p_class and student_id = auth.uid())
$$;

create or replace function public.in_group(p_group uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select public.my_role() = 'student'
     and exists (select 1 from public.class_members where group_id = p_group and student_id = auth.uid())
$$;

create or replace function public.teaches_student(p_student uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select public.my_role() = 'teacher'
     and exists (
       select 1 from public.class_members m
       join public.classes c on c.id = m.class_id
       where m.student_id = p_student and c.teacher_id = auth.uid()
     )
$$;

revoke all on function public.teaches_class(uuid), public.in_class(uuid), public.in_group(uuid),
  public.teaches_student(uuid) from public, anon;
grant execute on function public.teaches_class(uuid), public.in_class(uuid), public.in_group(uuid),
  public.teaches_student(uuid) to authenticated;

-- ---------------------------------------------------------------- RLS

create policy classes_select_teacher on public.classes
  for select to authenticated
  using (teacher_id = auth.uid() and public.my_role() = 'teacher');

create policy classes_select_student on public.classes
  for select to authenticated
  using (public.in_class(id));

create policy groups_select_teacher on public.groups
  for select to authenticated
  using (public.teaches_class(class_id));

create policy groups_select_student on public.groups
  for select to authenticated
  using (public.in_group(id));

create policy class_members_select_teacher on public.class_members
  for select to authenticated
  using (public.teaches_class(class_id));

create policy class_members_select_self on public.class_members
  for select to authenticated
  using (student_id = auth.uid() and public.my_role() = 'student');

-- Teachers see the profiles (names) of students in their classes.
create policy profiles_select_teacher_students on public.profiles
  for select to authenticated
  using (public.teaches_student(id));

-- ---------------------------------------------------------------- RPCs

-- Teacher creates a class in their school. Returns the new row (with its code).
create or replace function public.create_class(p_name text, p_unit text default null)
returns public.classes language plpgsql security definer set search_path = ''
as $$
declare
  v_school uuid;
  v_code   text;
  v_unit   text := nullif(btrim(coalesce(p_unit, '')), '');
  v_row    public.classes;
begin
  select school_id into v_school from public.profiles
  where id = auth.uid() and role = 'teacher' and approval = 'approved' and not disabled;
  if v_school is null then raise exception 'AWJ_FORBIDDEN'; end if;
  if char_length(btrim(coalesce(p_name, ''))) not between 2 and 80 then
    raise exception 'AWJ_INVALID_NAME';
  end if;
  if v_unit is not null and char_length(v_unit) not between 2 and 120 then
    raise exception 'AWJ_INVALID_UNIT';
  end if;
  loop
    v_code := public.generate_code();
    exit when not exists (select 1 from public.classes where code = v_code);
  end loop;
  insert into public.classes (school_id, teacher_id, name, unit_name, code)
  values (v_school, auth.uid(), btrim(p_name), v_unit, v_code)
  returning * into v_row;
  return v_row;
end $$;

-- Student joins a class of their own school by code. Re-joining is harmless.
create or replace function public.join_class(p_code text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_school uuid;
  v_class  public.classes;
  v_added  integer;
begin
  select school_id into v_school from public.profiles
  where id = auth.uid() and role = 'student' and approval = 'approved' and not disabled;
  if v_school is null then raise exception 'AWJ_FORBIDDEN'; end if;

  select * into v_class from public.classes
  where code = upper(btrim(coalesce(p_code, ''))) and school_id = v_school;
  if v_class.id is null then raise exception 'AWJ_CLASS_NOT_FOUND'; end if;

  insert into public.class_members (class_id, student_id)
  values (v_class.id, auth.uid())
  on conflict do nothing;
  get diagnostics v_added = row_count;

  return jsonb_build_object(
    'class_id', v_class.id,
    'class_name', v_class.name,
    'unit_name', v_class.unit_name,
    'teacher_name', (select full_name from public.profiles where id = v_class.teacher_id),
    'already_member', v_added = 0
  );
end $$;

-- Student: my classes with teacher and group names (teacher profiles are not readable directly).
create or replace function public.my_classes()
returns table (class_id uuid, class_name text, unit_name text, teacher_name text, group_name text, joined_at timestamptz)
language sql stable security definer set search_path = ''
as $$
  select c.id, c.name, c.unit_name, t.full_name, g.name, m.joined_at
  from public.class_members m
  join public.classes c on c.id = m.class_id
  join public.profiles t on t.id = c.teacher_id
  left join public.groups g on g.id = m.group_id
  where m.student_id = auth.uid() and public.my_role() = 'student'
  order by m.joined_at desc
$$;

-- Teacher: replace the class's groups with p_count groups and spread students randomly
-- and evenly across them. Returns the number of students placed.
create or replace function public.auto_group(p_class uuid, p_count integer)
returns integer language plpgsql security definer set search_path = ''
as $$
declare v_placed integer;
begin
  if not public.teaches_class(p_class) then raise exception 'AWJ_FORBIDDEN'; end if;
  if p_count is null or p_count not between 1 and 20 then raise exception 'AWJ_INVALID_COUNT'; end if;

  delete from public.groups where class_id = p_class;
  insert into public.groups (class_id, position, name)
  select p_class, n, 'المجموعة ' || n from generate_series(1, p_count) n;

  with shuffled as (
    select student_id, ((row_number() over (order by random())) - 1) % p_count + 1 as pos
    from public.class_members where class_id = p_class
  )
  update public.class_members m
     set group_id = g.id
    from shuffled s
    join public.groups g on g.class_id = p_class and g.position = s.pos
   where m.class_id = p_class and m.student_id = s.student_id;
  get diagnostics v_placed = row_count;
  return v_placed;
end $$;

-- Teacher: move one student to another group of the same class (null = no group).
create or replace function public.move_student(p_class uuid, p_student uuid, p_group uuid)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if not public.teaches_class(p_class) then raise exception 'AWJ_FORBIDDEN'; end if;
  if p_group is not null and not exists (select 1 from public.groups where id = p_group and class_id = p_class) then
    raise exception 'AWJ_NOT_FOUND';
  end if;
  update public.class_members set group_id = p_group
  where class_id = p_class and student_id = p_student;
  if not found then raise exception 'AWJ_NOT_FOUND'; end if;
end $$;

revoke all on function public.create_class(text, text), public.join_class(text), public.my_classes(),
  public.auto_group(uuid, integer), public.move_student(uuid, uuid, uuid) from public, anon;
grant execute on function public.create_class(text, text), public.join_class(text), public.my_classes(),
  public.auto_group(uuid, integer), public.move_student(uuid, uuid, uuid) to authenticated;
