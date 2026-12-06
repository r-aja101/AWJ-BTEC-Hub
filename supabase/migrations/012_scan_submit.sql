-- 012: scan & submit (milestone 9) + Vault hardening.
--
-- * assignments.qr_token / tasks.qr_token: random, URL-safe tokens printed as QR codes
--   (/q/<token>). A token carries no data; it only resolves for a student of that class.
-- * qr_open(token): what the phone page needs (title, effective due date, tasks, group, blockers).
-- * submit_by_qr(token, task, files): a NEW VERSION through submit_assignment (same version /
--   deadline / group rules) where the photographed task gets the new photos and every other
--   task keeps the files (and understanding answers) of the previous version. Files are named
--   "<student> - Task A - <Amman time>". submissions.source = 'qr'.
-- * recent_for / assignment_submissions also return source (📱 on the teacher side).
-- * Vault: the service key is read ONLY inside reset_demo() (demo_storage_cleanup is folded
--   into it and dropped). reset_demo is not executable by anon/authenticated.
-- * Demo: stable tokens (demo-food, demo-food-a, …) so printed QR codes survive the daily reset.

-- ---------------------------------------------------------------- tokens + source

create or replace function public.new_qr_token()
returns text language sql volatile set search_path = ''
as $$ select left(replace(gen_random_uuid()::text, '-', ''), 20) $$;
revoke all on function public.new_qr_token() from public, anon, authenticated;

alter table public.assignments add column qr_token text not null default public.new_qr_token()
  constraint assignments_qr_token_format check (qr_token ~ '^[a-z0-9-]{8,40}$');
alter table public.tasks add column qr_token text not null default public.new_qr_token()
  constraint tasks_qr_token_format check (qr_token ~ '^[a-z0-9-]{8,40}$');
create unique index assignments_qr_token_key on public.assignments (qr_token);
create unique index tasks_qr_token_key on public.tasks (qr_token);

alter table public.submissions add column source text not null default 'web'
  constraint submissions_source_check check (source in ('web', 'qr'));

-- ---------------------------------------------------------------- qr_open

-- Resolves a token for the signed-in student. Errors: AWJ_QR_NOT_FOUND (unknown / draft),
-- AWJ_NOT_STUDENT, AWJ_NOT_IN_CLASS. Deadline / group problems come back as "blocked".
create or replace function public.qr_open(p_token text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_a       public.assignments;
  v_aid     uuid;
  v_task    uuid;
  v_group   uuid;
  v_gname   text;
  v_due     timestamptz;
  v_latest  public.submissions;
  v_blocked text;
begin
  select a.id into v_aid from public.assignments a where a.qr_token = p_token;
  if v_aid is null then
    select t.assignment_id, t.id into v_aid, v_task from public.tasks t where t.qr_token = p_token;
  end if;
  select a.* into v_a from public.assignments a where a.id = v_aid;
  if v_a.id is null or v_a.status <> 'published' then raise exception 'AWJ_QR_NOT_FOUND'; end if;
  if not coalesce(public.my_role() = 'student', false) then raise exception 'AWJ_NOT_STUDENT'; end if;
  if not coalesce(public.in_class(v_a.class_id), false) then raise exception 'AWJ_NOT_IN_CLASS'; end if;

  if v_a.submission_mode = 'group' then
    select m.group_id, g.name into v_group, v_gname
    from public.class_members m left join public.groups g on g.id = m.group_id
    where m.class_id = v_a.class_id and m.student_id = auth.uid();
  end if;
  v_due := public.owner_due(v_a.id, case when v_a.submission_mode = 'individual' then auth.uid() end, v_group);
  select s.* into v_latest from public.submissions s
   where s.assignment_id = v_a.id and s.is_latest
     and ((v_a.submission_mode = 'individual' and s.owner_student = auth.uid()) or (v_group is not null and s.owner_group = v_group));

  v_blocked := case
    when v_a.submission_mode = 'group' and v_group is null then 'no_group'
    when now() > v_due and not v_a.allow_late then 'deadline'
  end;

  perform public.mark_assignment_opened(v_a.id);

  return jsonb_build_object(
    'assignment_id', v_a.id, 'title', v_a.title,
    'class_name', (select c.name from public.classes c where c.id = v_a.class_id),
    'mode', v_a.submission_mode, 'group_name', v_gname,
    'due_at', v_due, 'allow_late', v_a.allow_late, 'late', now() > v_due,
    'task_id', v_task, 'blocked', v_blocked,
    'latest_version', v_latest.version,
    'tasks', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', t.id, 'letter', t.letter, 'title', t.title,
        'files', (select count(*) from public.submission_files f where f.submission_id = v_latest.id and f.task_id = t.id)
      ) order by t.letter)
      from public.tasks t where t.assignment_id = v_a.id
    ), '[]'::jsonb)
  );
end $$;

-- ---------------------------------------------------------------- submit_by_qr

-- p_files: [{ "path": "<uid>/<assignment>/<file>", "sha256": "…" }] (fresh uploads, 1–10).
create or replace function public.submit_by_qr(p_token text, p_task uuid, p_files jsonb)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_info   jsonb := public.qr_open(p_token);
  v_a      uuid := (v_info ->> 'assignment_id')::uuid;
  v_mode   text := v_info ->> 'mode';
  v_letter text;
  v_name   text;
  v_stamp  text;
  v_latest public.submissions;
  v_group  uuid;
  v_files  jsonb := '[]'::jsonb;
  v_f      jsonb;
  v_ext    text;
  v_i      integer := 0;
  v_n      integer;
  v_r      jsonb;
begin
  if v_info ->> 'blocked' = 'no_group' then raise exception 'AWJ_NO_GROUP'; end if;
  if v_info ->> 'blocked' = 'deadline' then raise exception 'AWJ_DEADLINE_PASSED'; end if;
  if v_info ->> 'task_id' is not null and p_task is distinct from (v_info ->> 'task_id')::uuid then
    raise exception 'AWJ_INVALID_TASK';
  end if;
  select t.letter into v_letter from public.tasks t where t.id = p_task and t.assignment_id = v_a;
  if v_letter is null then raise exception 'AWJ_INVALID_TASK'; end if;
  if jsonb_typeof(p_files) is distinct from 'array' then raise exception 'AWJ_NO_FILES'; end if;
  v_n := jsonb_array_length(p_files);
  if v_n = 0 then raise exception 'AWJ_NO_FILES'; end if;
  if v_n > 10 then raise exception 'AWJ_TOO_MANY_FILES'; end if;

  -- automatic name: student + task + Amman time
  select full_name into v_name from public.profiles where id = auth.uid();
  v_stamp := to_char(now() at time zone 'Asia/Amman', 'YYYY-MM-DD HH24.MI');
  for v_f in select value from jsonb_array_elements(p_files) loop
    v_i := v_i + 1;
    v_ext := lower(substring(coalesce(v_f ->> 'path', '') from '\.([A-Za-z0-9]{1,5})$'));
    v_files := v_files || jsonb_build_object(
      'task_id', p_task, 'path', v_f ->> 'path', 'sha256', v_f ->> 'sha256',
      'file_name', left(v_name, 120) || ' - Task ' || v_letter || ' - ' || v_stamp
                   || case when v_n > 1 then ' (' || v_i || ')' else '' end
                   || coalesce('.' || v_ext, ''));
  end loop;

  -- the other tasks keep the files of the previous version (and the answers stay)
  if v_mode = 'group' then
    select m.group_id into v_group from public.class_members m join public.assignments a on a.class_id = m.class_id
     where a.id = v_a and m.student_id = auth.uid();
  end if;
  select s.* into v_latest from public.submissions s
   where s.assignment_id = v_a and s.is_latest
     and ((v_mode = 'individual' and s.owner_student = auth.uid()) or (v_group is not null and s.owner_group = v_group));
  if v_latest.id is not null then
    select v_files || coalesce(jsonb_agg(jsonb_build_object('task_id', f.task_id, 'path', f.path, 'sha256', f.sha256,
                                                            'file_name', f.file_name) order by f.position), '[]'::jsonb)
      into v_files
    from public.submission_files f where f.submission_id = v_latest.id and f.task_id <> p_task;
  end if;
  if jsonb_array_length(v_files) > 30 then raise exception 'AWJ_TOO_MANY_FILES'; end if;

  v_r := public.submit_assignment(v_a, v_files,
           coalesce((select jsonb_agg(jsonb_build_object('question_id', x ->> 'question_id', 'answer', x ->> 'answer'))
                     from jsonb_array_elements(v_latest.answers) x), '[]'::jsonb));
  update public.submissions set source = 'qr' where id = (v_r ->> 'id')::uuid;
  return v_r || jsonb_build_object('task_letter', v_letter, 'carried', jsonb_array_length(v_files) - v_n);
end $$;

revoke all on function public.qr_open(text), public.submit_by_qr(text, uuid, jsonb) from public, anon;
grant execute on function public.qr_open(text), public.submit_by_qr(text, uuid, jsonb) to authenticated;

-- ---------------------------------------------------------------- source on the teacher side

create or replace function public.recent_for(p_class uuid, p_limit integer)
returns jsonb language sql stable security definer set search_path = ''
as $$
  select coalesce((
    select jsonb_agg(x order by x ->> 'submitted_at' desc) from (
      select jsonb_build_object(
        'id', s.id, 'assignment_id', a.id, 'title', a.title, 'version', s.version, 'is_late', s.is_late,
        'submitted_at', s.submitted_at, 'submitter_name', p.full_name, 'group_name', g.name, 'source', s.source
      ) as x
      from public.submissions s
      join public.assignments a on a.id = s.assignment_id
      join public.profiles p on p.id = s.submitted_by
      left join public.groups g on g.id = s.owner_group
      where a.class_id = p_class
      order by s.submitted_at desc
      limit least(greatest(coalesce(p_limit, 10), 1), 50)
    ) t
  ), '[]'::jsonb)
$$;
revoke all on function public.recent_for(uuid, integer) from public, anon, authenticated;

create or replace function public.assignment_submissions(p_assignment uuid)
returns jsonb language sql stable security definer set search_path = ''
as $$
  select coalesce(jsonb_agg(x order by x ->> 'submitted_at' desc), '[]'::jsonb) from (
    select jsonb_build_object(
      'id', s.id, 'version', s.version, 'is_latest', s.is_latest, 'is_late', s.is_late,
      'submitted_at', s.submitted_at, 'submitted_by', s.submitted_by,
      'submitter_name', p.full_name, 'owner_student', s.owner_student, 'owner_group', s.owner_group,
      'answers', s.answers, 'source', s.source,
      'files', coalesce((
        select jsonb_agg(jsonb_build_object('id', f.id, 'task_id', f.task_id, 'path', f.path, 'file_name', f.file_name,
                                            'mime', f.mime, 'kind', f.kind, 'size_bytes', f.size_bytes, 'sha256', f.sha256)
                         order by f.position)
        from public.submission_files f where f.submission_id = s.id), '[]'::jsonb)
    ) as x
    from public.submissions s
    join public.profiles p on p.id = s.submitted_by
    where s.assignment_id = p_assignment and public.can_see_submission(s.id)
  ) t
$$;
revoke all on function public.assignment_submissions(uuid) from public, anon;
grant execute on function public.assignment_submissions(uuid) to authenticated;

-- ---------------------------------------------------------------- reset_demo: the only Vault reader

drop function public.demo_storage_cleanup();

create or replace function public.reset_demo()
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_now     timestamptz := now();
  v_files   integer;
  v_url     text;
  v_key     text;
  v_bucket  text;
  v_paths   text[];
  v_i       integer;
  v_r       jsonb;
  v_class   uuid;
  v_teacher uuid;
  v_a1      uuid;
  v_st      uuid[];
  v_yazan   uuid;
  v_full    constant jsonb := '{"A.P1":["met"],"A.M1":["met"],"A.D1":["met"],"B.P2":["met"],"B.M2":["met"],"B.D2":["met"]}';
  v_pm      constant jsonb := '{"A.P1":["met"],"A.M1":["met"],"B.P2":["met"],"B.M2":["met"]}';
  v_p       constant jsonb := '{"A.P1":["met"],"B.P2":["met"]}';
begin
  -- 1. files uploaded by demo accounts during the day: deleted through the Storage API (pg_net),
  --    so the files really go. The service key is read from Vault HERE ONLY.
  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'awj_supabase_url';
  select decrypted_secret into v_key from vault.decrypted_secrets where name = 'awj_service_role_key';
  if v_url is null or v_key is null then
    raise notice 'AWJ: demo storage cleanup skipped (Vault secrets missing)';
    v_files := -1;
  else
    v_files := 0;
    for v_bucket, v_paths in
      select o.bucket_id, array_agg(o.name order by o.name)
      from storage.objects o
      where (o.bucket_id = 'submission-files'
             and (storage.foldername(o.name))[1] in (select d.user_id::text from public.demo_accounts d))
         or (o.bucket_id = 'assignment-files'
             and (storage.foldername(o.name))[1] in (select d.user_id::text from public.demo_accounts d where d.role = 'teacher'))
      group by o.bucket_id
    loop
      v_i := 1;
      while v_i <= cardinality(v_paths) loop
        perform net.http_delete(
          url := rtrim(v_url, '/') || '/storage/v1/object/' || v_bucket,
          body := jsonb_build_object('prefixes', to_jsonb(v_paths[v_i : v_i + 499])),
          headers := jsonb_build_object('Authorization', 'Bearer ' || v_key, 'apikey', v_key, 'Content-Type', 'application/json'),
          timeout_milliseconds := 30000
        );
        v_i := v_i + 500;
      end loop;
      v_files := v_files + cardinality(v_paths);
    end loop;
  end if;
  v_key := null;

  -- 2. milestone-12 rebuild (deletes only is_demo schools; aborts if real schools change)
  v_r := public.reset_demo_base();
  v_class := (v_r ->> 'class_id')::uuid;
  select user_id into v_teacher from public.demo_accounts where role = 'teacher';
  select array_agg(user_id order by idx) into v_st from public.demo_accounts where role = 'student';
  v_yazan := v_st[1];
  select id into v_a1 from public.assignments where class_id = v_class and submission_mode = 'individual';

  -- 3. comment bank of أ. رنا (defaults + her own, with usage counts)
  insert into public.comment_bank (teacher_id, text, uses, created_at)
  select v_teacher, t, u, v_now - interval '10 days' - make_interval(mins => o::integer)
  from unnest(array[
    'ناقصك التبرير', 'اربط جوابك بالمعيار', 'أضف أمثلة من مشروعك', 'وضّح خطواتك بالترتيب',
    'استخدم مصطلحات الوحدة', 'قارن بين خيارين على الأقل', 'اذكر مصادر معلوماتك', 'عمل ممتاز، استمر',
    'القائمة تحتاج تكلفة لكل طبق', 'صورة الطبق غير واضحة، صوّرها بإضاءة أفضل'
  ], array[5, 4, 3, 1, 1, 2, 0, 4, 3, 1]) with ordinality x(t, u, o)
  on conflict (teacher_id, text) do update set uses = excluded.uses;

  -- 4. assignment 1: 6 graded (D, D, M, M, P, P) + 2 "needs revision" (يزن: U, idx 12: P)
  perform public.demo_grade((select id from public.submissions where assignment_id = v_a1 and owner_student = v_st[4] and is_latest),
    v_teacher, v_full, array['عمل ممتاز، استمر'],
    'عمل ممتاز. أحسنت في A.P1، وصفت أساليب خدمة الطعام بوضوح. أحسنت في A.M1، شرحت كيف يناسب كل أسلوب نوعاً من الزبائن بأمثلة. أحسنت في A.D1، قيّمت أسلوبين للخدمة بعمق ووصلت لحكم مقنع. أحسنت في B.P2 وB.M2، قائمتك مسعّرة بدقة وتراعي الاحتياجات الغذائية. أحسنت في B.D2، برّرت اختياراتك من حيث التكلفة والقيمة الغذائية. عمل ممتاز، استمر.',
    v_now - interval '9 hours');
  perform public.demo_grade((select id from public.submissions where assignment_id = v_a1 and owner_student = v_st[11] and is_latest),
    v_teacher, v_full, '{}',
    'أحسنت في A.P1، وصفت أساليب الخدمة بوضوح. أحسنت في A.M1، شرحت ملاءمة كل أسلوب للزبائن. أحسنت في A.D1، تقييمك متوازن ومدعوم بأمثلة. أحسنت في B.P2 وB.M2 وB.D2، قائمة متكاملة ومبرّرة.',
    v_now - interval '8 hours');
  perform public.demo_grade((select id from public.submissions where assignment_id = v_a1 and owner_student = v_st[5] and is_latest),
    v_teacher, v_pm, array['قارن بين خيارين على الأقل'],
    'أحسنت في A.P1، وصفت أساليب الخدمة بوضوح. أحسنت في A.M1، شرحت كيف تناسب الأساليب أنواع الزبائن. أحسنت في B.P2 وB.M2، قائمتك مسعّرة وتراعي الاحتياجات الغذائية. لتحقيق A.D1 قيّم ملاءمة أسلوبين للخدمة لمنشأة تختارها، واذكر نقاط القوة والضعف لكل منهما ثم احكم. لتحقيق B.D2 برّر اختيارات قائمتك من حيث التكلفة والقيمة الغذائية وجاذبيتها للزبائن. قارن بين خيارين على الأقل.',
    v_now - interval '7 hours');
  perform public.demo_grade((select id from public.submissions where assignment_id = v_a1 and owner_student = v_st[8] and is_latest),
    v_teacher, v_pm, array['ناقصك التبرير'],
    'أحسنت في A.P1 وA.M1، وصفت أساليب الخدمة وشرحت ملاءمتها للزبائن. أحسنت في B.P2 وB.M2، القائمة واضحة ومسعّرة. لتحقيق B.D2 برّر لماذا اخترت هذه الأطباق مقارنة ببدائل أخرى. لتحقيق A.D1 قيّم أسلوبين للخدمة واختر الأنسب مع السبب. ناقصك التبرير.',
    v_now - interval '6 hours');
  perform public.demo_grade((select id from public.submissions where assignment_id = v_a1 and owner_student = v_st[9] and is_latest),
    v_teacher, v_p, array['أضف أمثلة من مشروعك'],
    'أحسنت في A.P1، وصفت أساليب الخدمة الأساسية. أحسنت في B.P2، القائمة مسعّرة لثلاثة أطباق. لتحقيق A.M1 اشرح كيف يناسب كل أسلوب خدمة نوعاً من الزبائن. لتحقيق B.M2 اشرح كيف تلبي قائمتك الاحتياجات الغذائية وتوقعات الضيوف. أضف أمثلة من مشروعك.',
    v_now - interval '5 hours');
  perform public.demo_grade((select id from public.submissions where assignment_id = v_a1 and owner_student = v_st[10] and is_latest),
    v_teacher, v_p, '{}',
    'أحسنت في A.P1 وB.P2، وصفت أساليب الخدمة وقدّمت قائمة مسعّرة. لتحقيق A.M1 اشرح العلاقة بين أسلوب الخدمة ونوع الزبون. لتحقيق B.M2 اشرح كيف تراعي قائمتك الحميات المختلفة.',
    v_now - interval '4 hours');
  perform public.demo_grade((select id from public.submissions where assignment_id = v_a1 and owner_student = v_st[12] and is_latest),
    v_teacher, '{"A.P1":["met"],"A.M1":["met"],"B.P2":["met"],"B.M2":["partial","ذكرت النباتيين فقط"]}'::jsonb, array['اربط جوابك بالمعيار'],
    'أحسنت في A.P1 وA.M1، وصفت أساليب الخدمة وشرحت ملاءمتها. أحسنت في B.P2، القائمة مسعّرة. في B.M2 شرحت جزءاً من المطلوب لكن ينقصك: ذكرت النباتيين فقط، اشرح أيضاً كيف تراعي الحساسية الغذائية وتوقعات الضيوف. اربط جوابك بالمعيار.',
    v_now - interval '3 hours');
  perform public.demo_grade((select id from public.submissions where assignment_id = v_a1 and owner_student = v_yazan and is_latest),
    v_teacher,
    '{"A.P1":["met"],"A.M1":["partial","ذكرت أنواع الزبائن لكن لم تربطها بأسلوب الخدمة"],"A.D1":["not_met"],"B.P2":["not_met","لم ترفع القائمة المسعّرة"],"B.M2":["not_met"],"B.D2":["not_met"]}'::jsonb,
    array['اربط جوابك بالمعيار', 'القائمة تحتاج تكلفة لكل طبق'],
    'أحسنت في A.P1، وصفت أساليب خدمة الطعام بوضوح. في A.M1 شرحت جزءاً من المطلوب لكن ينقصك: ذكرت أنواع الزبائن لكن لم تربطها بأسلوب الخدمة، اشرح لماذا يناسب كل أسلوب نوعاً منهم. B.P2 لم يتحقق بعد: لم ترفع القائمة المسعّرة، ارفع قائمة من ثلاثة أطباق مع تكلفة كل طبق. لتحقيق B.M2 اشرح كيف تلبي قائمتك الاحتياجات الغذائية وتوقعات الضيوف. لتحقيق A.D1 قيّم ملاءمة أسلوبين للخدمة لمنشأة تختارها. لتحقيق B.D2 برّر اختياراتك من حيث التكلفة والقيمة الغذائية. اربط جوابك بالمعيار. القائمة تحتاج تكلفة لكل طبق.',
    v_now - interval '90 minutes');

  -- everyone but يزن has already read the feedback notification
  update public.notifications set read_at = created_at + interval '30 minutes'
   where kind = 'feedback' and assignment_id = v_a1 and recipient_id <> v_yazan;

  -- 5. scan & submit: stable QR tokens (printed codes keep working after the daily reset)
  --    + the newest image submission shown as coming from the workshop (📱)
  update public.assignments set qr_token = case submission_mode when 'individual' then 'demo-food' else 'demo-event' end
   where class_id = v_class;
  update public.tasks t set qr_token = a.qr_token || '-' || lower(t.letter)
    from public.assignments a where a.id = t.assignment_id and a.class_id = v_class;
  update public.submissions set source = 'qr'
   where id = (select s.id from public.submissions s join public.assignments a on a.id = s.assignment_id
                where a.class_id = v_class and s.is_latest
                  and exists (select 1 from public.submission_files f where f.submission_id = s.id and f.kind = 'image')
                order by s.submitted_at desc limit 1);

  -- 6. landing snapshot again (now with "waiting for grading" counts)
  update public.demo_snapshot
     set data = jsonb_build_object('class_name', 'الحادي عشر — ضيافة', 'radar', public.radar_for(v_class), 'recent', public.recent_for(v_class, 6)),
         created_at = v_now
   where id = 1;

  return v_r || jsonb_build_object('feedback', (select count(*) from public.feedback f where f.assignment_id = v_a1),
                                   'storage_files_deleted', v_files);
end $$;
revoke all on function public.reset_demo() from public, anon, authenticated;
