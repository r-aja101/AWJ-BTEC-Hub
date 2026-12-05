-- Run once in the Supabase SQL Editor AFTER creating the three users in
-- Authentication -> Users -> Add user (emails <username>@users.awj.app, Auto Confirm on).
-- Links each account to its school as an approved coordinator ("المدير").
-- Safe to re-run. Expected result: 3 rows. Fewer rows = an email was typed differently.
insert into public.profiles (id, school_id, role, full_name, username, email, approval, decided_at)
select u.id, s.id, 'coordinator'::public.user_role, 'مدير المدرسة', v.username, u.email,
       'approved'::public.approval_status, now()
from (values ('mutah1', '5DLV5W'), ('jafar1', 'E49B7R'), ('mazar1', 'TNNL48')) as v(username, code)
join auth.users u on lower(u.email) = v.username || '@users.awj.app'
join public.schools s on s.code = v.code
on conflict (id) do update
  set school_id = excluded.school_id, role = excluded.role, username = excluded.username,
      approval = excluded.approval, disabled = false, decided_at = now()
returning username, (select name from public.schools where id = school_id) as school;
