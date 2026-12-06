// Live checks for the demo school (milestone 12): reset_demo never touches real schools,
// demo accounts are read-only, the public showcase works for visitors.
// Needs the demo built once: pnpm --filter @workspace/scripts run reset-demo
// Run: node tests/demo.security.mjs   (full suite: pnpm --filter @workspace/scripts run rls-test)
import pg from 'pg';
import { tag, ok, failed, rest, rpc, D, signup, signin, newSchool, newMember, storageDownload, URL_, ANON, finish } from './lib.mjs';

const DEMO_PW = 'awj-demo-2026';
const err = (r) => (typeof r.json === 'object' && r.json?.message) || '';
const db = new pg.Client({ connectionString: process.env.SUPABASE_DB_URL, ssl: { rejectUnauthorized: false } });

// Everything that belongs to non-demo schools, down to submissions and notifications.
const REAL_SNAPSHOT = `
  select coalesce(jsonb_agg(x order by x ->> 'id'), '[]') as v from (
    select jsonb_build_object(
      'id', s.id, 'name', s.name, 'code', s.code, 'created_by', s.created_by,
      'profiles', (select coalesce(jsonb_agg(jsonb_build_array(p.id, p.full_name, p.role, p.approval, p.disabled) order by p.id), '[]') from public.profiles p where p.school_id = s.id),
      'classes', (select coalesce(jsonb_agg(jsonb_build_array(c.id, c.name, c.code) order by c.id), '[]') from public.classes c where c.school_id = s.id),
      'assignments', (select count(*) from public.assignments a join public.classes c on c.id = a.class_id where c.school_id = s.id),
      'submissions', (select count(*) from public.submissions x join public.assignments a on a.id = x.assignment_id join public.classes c on c.id = a.class_id where c.school_id = s.id),
      'notifications', (select count(*) from public.notifications n join public.profiles p on p.id = n.recipient_id where p.school_id = s.id)
    ) as x from public.schools s where not s.is_demo
  ) t`;

async function token(username) {
  const r = await signin(`${username}@${D}`, DEMO_PW);
  return r.token;
}
async function authPut(tok, body) {
  const r = await fetch(`${URL_}/auth/v1/user`, { method: 'PUT', headers: { apikey: ANON, Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return { status: r.status, json: await r.json().catch(() => null) };
}

await db.connect();
try {
  // A fresh real school with a class, so the snapshot covers live data too.
  const A = await newSchool('dm');
  const t = await newMember('dmt', A.school, A.token, 'teacher');
  await rpc('create_class', { p_name: 'صف حقيقي' }, t.token);

  const before = (await db.query(REAL_SNAPSHOT)).rows[0].v;
  ok(before.some((s) => s.code === '5DLV5W') && before.some((s) => s.code === 'E49B7R') && before.some((s) => s.code === 'TNNL48'), 'the 3 real schools exist before the reset');
  const r1 = (await db.query('select public.reset_demo() as r')).rows[0].r;
  const r2 = (await db.query('select public.reset_demo() as r')).rows[0].r;
  ok(r1.students === 24 && r2.students === 24 && r1.school_id !== r2.school_id, 'reset_demo rebuilds the demo school each time');
  const after = (await db.query(REAL_SNAPSHOT)).rows[0].v;
  ok(JSON.stringify(after) === JSON.stringify(before), 'real schools (and everything in them) are identical after two resets');
  ok((await db.query('select count(*)::int n from public.schools where is_demo')).rows[0].n === 1, 'exactly one demo school after reset');
  ok((await db.query("select count(*)::int n from cron.job where jobname = 'awj-reset-demo' and schedule = '0 0 * * *'")).rows[0].n === 1, 'daily reset is scheduled');

  // --- who may reset
  ok(failed(await rpc('reset_demo', {})) && failed(await rpc('reset_demo', {}, A.token)) && failed(await rpc('reset_demo', {}, t.token)), 'anon and signed-in users cannot call reset_demo');
  ok(failed(await rpc('radar_for', { p_class: r2.class_id })) && failed(await rpc('radar_for', { p_class: r2.class_id }, t.token)), 'internal radar_for is not callable');
  ok((await rest('demo_accounts?select=*')).status >= 400 && (await rest('demo_files?select=*', t.token)).status >= 400, 'demo tables are hidden from the API');

  // --- public showcase (landing page)
  const show = (await rpc('demo_showcase', {})).json;
  const colors = new Set(show?.radar?.rows?.map((r) => r.color));
  ok(colors.has('red') && colors.has('yellow') && colors.has('green'), 'anon gets the demo radar snapshot with all three colours');
  ok(show.radar.assignments.length === 2 && show.recent.length > 0, 'snapshot has both assignments and recent submissions');

  // --- seeded scenarios
  const sc = (await db.query(`
    select a.submission_mode m, a.allow_late l, a.due_at > now() future,
      (select count(*) from public.tasks t where t.assignment_id = a.id)::int tasks,
      (select count(*) from public.criteria c where c.assignment_id = a.id)::int crit,
      (select count(*) from public.understanding_questions q where q.assignment_id = a.id)::int qs
    from public.assignments a where a.class_id = $1 order by a.submission_mode::text`, [r2.class_id])).rows;
  ok(sc[0].m === 'group' && sc[0].l && !sc[0].future && sc[1].m === 'individual' && sc[1].future && sc[1].tasks === 2 && sc[1].crit === 6 && sc[1].qs === 1, 'individual (due tomorrow, A+B, P/M/D, 1 question) and group (late allowed, past due)');
  const dup = (await db.query(`
    select count(*)::int n from (select f.sha256 from public.submission_files f join public.submissions s on s.id = f.submission_id
      join public.assignments a on a.id = s.assignment_id where a.class_id = $1 and s.is_latest group by f.sha256 having count(distinct s.owner_student) = 2) x`, [r2.class_id])).rows[0].n;
  ok(dup === 1, 'two students handed in an identical file (for the similarity check)');
  ok((await db.query(`select count(*)::int n from public.groups where class_id = $1`, [r2.class_id])).rows[0].n === 6, '6 groups');
  // milestone 10: exactly the 3 seeded pairs (identical 6↔7, image 5↔8 open; text 10↔13 checked "not copy")
  const sim = (await db.query(`
    select p.kind, p.status, p.score from public.similarity_pairs p join public.assignments a on a.id = p.assignment_id
    where a.class_id = $1 order by p.kind`, [r2.class_id])).rows;
  ok(sim.map((p) => `${p.kind}:${p.status}`).join() === 'identical:open,image:open,text:not_copy' && sim.find((p) => p.kind === 'text').score >= 70,
     `demo similarity pairs seeded (${sim.map((p) => `${p.kind} ${p.score}%`).join(', ')})`);

  // --- demo student: bell, read-only account
  const yazan = await token('yazan.demo');
  ok(!!yazan, 'demo student signs in with the public demo password');
  const school = (await rest('schools?select=name,is_demo', yazan)).json[0];
  ok(school?.is_demo === true && school.name === 'مدرسة أوج التجريبية', 'demo student belongs to the demo school');
  ok((await rest('notifications?select=kind&read_at=is.null', yazan)).json.length >= 3, 'demo student has unread notifications (bell)');
  ok(err(await rpc('update_my_name', { p_name: 'اسم جديد' }, yazan)).includes('AWJ_DEMO_READONLY'), 'demo account cannot change its name');
  ok(failed(await authPut(yazan, { password: 'another-pass-1' })), 'demo account cannot change its password');
  ok(failed(await authPut(yazan, { email: `x${tag}@${D}` })), 'demo account cannot change its email / username');
  ok(!!(await token('yazan.demo')), 'demo password still works afterwards');
  const yid = (await db.query("select id from public.profiles where username = 'yazan.demo'")).rows[0].id;
  await rest(`profiles?id=eq.${yid}`, yazan, { method: 'PATCH', body: JSON.stringify({ username: 'hacked', full_name: 'hacked' }) });
  ok((await db.query('select username, full_name from public.profiles where id = $1', [yid])).rows[0].username === 'yazan.demo', 'no direct profile writes: username stays the same');

  // --- demo teacher
  const rana = await token('rana.demo');
  const radar = (await rpc('class_radar', { p_class: r2.class_id }, rana)).json;
  ok(radar?.rows?.length > 0 && radar.assignments.length === 2, 'demo teacher sees the radar of her class');
  ok((await storageDownload('submission-files', 'demo/a-copy.pdf', rana)).text.startsWith('%PDF'), 'demo teacher can open a seeded PDF');
  ok((await storageDownload('submission-files', 'demo/a-copy.pdf', t.token)).status >= 400, 'a real-school teacher cannot open demo files');
  ok(err(await rpc('update_school_name', { p_name: 'x y' }, rana)).length > 0, 'demo teacher cannot rename the school');

  // --- nobody can join the demo school
  const code = (await db.query('select code from public.schools where is_demo')).rows[0].code;
  ok((await signup(`dmjoin${tag}@${D}`, { full_name: 'متسلل', school_code: code })).status >= 400, 'signing up with the demo school code is rejected');
  console.log(`  info: tag ${tag}`);
} finally {
  await db.end();
  await finish('demo');
}
