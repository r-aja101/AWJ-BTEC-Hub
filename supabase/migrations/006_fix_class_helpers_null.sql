-- 006: class helper functions must return false (never NULL) for inactive users.
-- my_role() is NULL for pending/rejected/disabled users, so "my_role() = 'teacher' and ..."
-- evaluated to NULL, and "if not public.teaches_class(...)" let a disabled teacher through
-- (IF NULL is skipped). RLS treated NULL as false, so reads were never exposed.

create or replace function public.teaches_class(p_class uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select coalesce(public.my_role() = 'teacher', false)
     and exists (select 1 from public.classes where id = p_class and teacher_id = auth.uid())
$$;

create or replace function public.in_class(p_class uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select coalesce(public.my_role() = 'student', false)
     and exists (select 1 from public.class_members where class_id = p_class and student_id = auth.uid())
$$;

create or replace function public.in_group(p_group uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select coalesce(public.my_role() = 'student', false)
     and exists (select 1 from public.class_members where group_id = p_group and student_id = auth.uid())
$$;

create or replace function public.teaches_student(p_student uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select coalesce(public.my_role() = 'teacher', false)
     and exists (
       select 1 from public.class_members m
       join public.classes c on c.id = m.class_id
       where m.student_id = p_student and c.teacher_id = auth.uid()
     )
$$;
