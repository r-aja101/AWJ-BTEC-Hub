// Live security checks for accounts/approval (milestone 1). Creates throwaway users in Supabase and deletes them.
// Run: pnpm --filter @workspace/scripts run test:security
const URL_ = process.env.SUPABASE_URL, ANON = process.env.SUPABASE_ANON_KEY, SR = process.env.SUPABASE_SERVICE_ROLE_KEY;
import { readFileSync } from 'node:fs';
import pg from 'pg';
const D = 'users.awj.app';
const createdSchools = [];
const tag = Date.now().toString(36);
const created = [];
let fails = 0, n = 0;
const ok = (c, m) => { n++; console.log(c ? 'PASS' : 'FAIL', m); if (!c) fails++; };
const PW = 'Test-pass-123';

async function admin(path, method = 'GET', body) {
  const r = await fetch(`${URL_}/auth/v1/admin/${path}`, { method, headers: { apikey: SR, Authorization: `Bearer ${SR}`, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
  return { status: r.status, json: await r.json().catch(() => null) };
}
// Real public signup, exactly like the app does it.
async function signup(email, meta) {
  const r = await fetch(`${URL_}/auth/v1/signup`, { method: 'POST', headers: { apikey: ANON, 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: PW, data: meta }) });
  const j = await r.json().catch(() => null);
  const id = j?.user?.id ?? j?.id;
  if (r.status === 200 && id) created.push(id);
  return { status: r.status, token: j?.access_token, id, json: j };
}
async function rest(path, token, opts = {}) {
  const r = await fetch(`${URL_}/rest/v1/${path}`, { ...opts, headers: { apikey: ANON, Authorization: `Bearer ${token ?? ANON}`, 'Content-Type': 'application/json', ...(opts.headers || {}) } });
  const t = await r.text();
  let j; try { j = JSON.parse(t); } catch { j = t; }
  return { status: r.status, json: j };
}
const rpc = (fn, args, token) => rest(`rpc/${fn}`, token, { method: 'POST', body: JSON.stringify(args) });
const me = async (t) => (await rest('profiles?select=*', t)).json;
async function signin(email, password = PW) {
  const r = await fetch(`${URL_}/auth/v1/token?grant_type=password`, { method: 'POST', headers: { apikey: ANON, 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) });
  const j = await r.json().catch(() => null);
  return { status: r.status, token: j?.access_token };
}
const service = (path, opts = {}) => fetch(`${URL_}/rest/v1/${path}`, { ...opts, headers: { apikey: SR, Authorization: `Bearer ${SR}`, 'Content-Type': 'application/json', Prefer: 'return=representation', ...(opts.headers || {}) } }).then((r) => r.json());
// Like Supabase dashboard "Add user": no signup metadata.
async function dashboardUser(email, confirm = true) {
  const r = await admin('users', 'POST', { email, password: PW, email_confirm: confirm });
  if (r.json?.id) created.push(r.json.id);
  return r;
}
const failed = (r) => r.status >= 400;

try {
  // --- schools
  const c1 = await signup(`boss1${tag}@${D}`, { full_name: 'مدير أول', school_name: 'مدرسة الاختبار 1' });
  const c2 = await signup(`boss2${tag}@awjtest.com`, { full_name: 'مدير ثاني', school_name: 'مدرسة الاختبار 2' });
  ok(c1.token && c2.token, 'two coordinators sign up and get a session immediately');
  const s1 = (await rest('schools?select=*', c1.token)).json[0], s2 = (await rest('schools?select=*', c2.token)).json[0];
  createdSchools.push(s1.id, s2.id);
  ok(/^[A-Z2-9]{6}$/.test(s1.code) && s1.id !== s2.id, `each coordinator sees only own school (${s1.code})`);
  ok((await me(c1.token))[0].role === 'coordinator' && (await me(c1.token))[0].approval === 'approved', 'coordinator approved immediately');

  // --- anon
  ok((await rpc('school_name_by_code', { p_code: s1.code.toLowerCase() })).json === 'مدرسة الاختبار 1', 'anon: school name by code');
  ok((await rest('schools?select=*')).json.length === 0 || failed(await rest('schools?select=*')), 'anon cannot list schools');
  ok((await rest('profiles?select=*')).json.length === 0 || failed(await rest('profiles?select=*')), 'anon cannot list profiles');

  // --- invalid signups
  ok(failed(await signup(`x${tag}@awjtest.com`, { full_name: 'شخص', school_code: 'ZZZZZZ' })), 'wrong school code rejected');
  ok(failed(await signup(`A!${tag}@${D}`, { full_name: 'شخص', school_code: s1.code })), 'invalid username rejected');

  // --- 3 users sign up in school 1 (one by email, two by username)
  const u1 = await signup(`stu1${tag}@${D}`, { full_name: 'طالب أول', school_code: s1.code, role: 'coordinator' });
  const u2 = await signup(`stu2${tag}@${D}`, { full_name: 'طالب ثاني', school_code: s1.code });
  const u3 = await signup(`teach${tag}@awjtest.com`, { full_name: 'أستاذ أول', school_code: s1.code });
  const o1 = await signup(`other${tag}@${D}`, { full_name: 'مستخدم مدرسة 2', school_code: s2.code });
  ok(u1.token && u2.token && u3.token && o1.token, 'users sign up and get a session immediately');
  const p1 = (await me(u1.token))[0];
  ok(p1.approval === 'pending' && p1.role === null && p1.username === `stu1${tag}`, 'new user is pending with no role (metadata role ignored)');
  ok((await rpc('username_available', { p_username: `STU1${tag}` })).json === false, 'username now taken');
  ok(failed(await signup(`stu1${tag}@${D}`, { full_name: 'مكرر', school_code: s1.code })), 'duplicate username rejected');

  // --- pending user sees nothing but self + school
  ok((await me(u1.token)).length === 1, 'pending user sees only own profile');
  ok((await rest('schools?select=name', u1.token)).json[0]?.name === 'مدرسة الاختبار 1', 'pending user sees own school name');
  ok((await rpc('i_am_active', {}, u1.token)).json === false, 'pending user is not active');
  ok((await rpc('update_my_name', { p_name: 'طالب أول معدّل' }, u1.token)).status === 204 && (await me(u1.token))[0].full_name === 'طالب أول معدّل', 'pending user can edit own name');

  // --- nobody can self-approve or set role
  const patch = await rest(`profiles?id=eq.${u1.id}`, u1.token, { method: 'PATCH', body: JSON.stringify({ approval: 'approved', role: 'teacher' }), headers: { Prefer: 'return=representation' } });
  ok(failed(patch) || patch.json.length === 0, 'user cannot self-approve via table');
  ok(failed(await rpc('approve_users', { p_ids: [u1.id], p_role: 'teacher' }, u1.token)), 'pending user cannot call approve_users');
  ok(failed(await rpc('approve_users', { p_ids: [u1.id], p_role: 'teacher' })), 'anon cannot approve');
  const cross = await rpc('approve_users', { p_ids: [u1.id, u2.id], p_role: 'student' }, c2.token);
  ok(cross.json === 0 || failed(cross), 'other school coordinator approves nobody');
  ok((await me(u1.token))[0].approval === 'pending', '...and user is still pending');
  ok(failed(await rpc('reject_user', { p_id: u1.id }, c2.token)), 'other school coordinator cannot reject');
  ok(failed(await rpc('approve_users', { p_ids: [u1.id], p_role: 'coordinator' }, c1.token)), 'cannot approve as coordinator');

  // --- coordinator view
  ok((await rest('profiles?select=id', c1.token)).json.length === 4, 'coordinator 1 sees its 4 profiles');
  ok((await rest('profiles?select=id', c2.token)).json.length === 2, 'coordinator 2 sees only its 2 profiles');

  // --- batch approve 2 students + 1 teacher
  ok((await rpc('approve_users', { p_ids: [u1.id, u2.id], p_role: 'student' }, c1.token)).json === 2, 'batch approve 2 as students');
  ok((await rpc('approve_users', { p_ids: [u3.id], p_role: 'teacher' }, c1.token)).json === 1, 'approve 1 as teacher');
  ok((await me(u1.token))[0].role === 'student' && (await me(u3.token))[0].role === 'teacher', 'roles visible to users without re-login');
  ok((await rpc('i_am_active', {}, u3.token)).json === true, 'approved teacher is active');

  // --- teacher powers are limited
  ok(failed(await rpc('set_user_role', { p_id: u1.id, p_role: 'teacher' }, u3.token)), 'teacher cannot change roles');
  ok(failed(await rpc('approve_users', { p_ids: [u3.id], p_role: 'teacher' }, u3.token)), 'teacher cannot approve');
  ok((await rest('profiles?select=id', u3.token)).json.length === 1, 'teacher sees only own profile (classes come later)');
  ok(failed(await rpc('set_user_disabled', { p_id: c1.id, p_disabled: true }, c1.token)) , 'coordinator cannot disable a coordinator (self)');

  // --- role change, disable, reject
  await rpc('set_user_role', { p_id: u2.id, p_role: 'teacher' }, c1.token);
  ok((await me(u2.token))[0].role === 'teacher', 'coordinator switches student -> teacher');
  await rpc('set_user_disabled', { p_id: u2.id, p_disabled: true }, c1.token);
  ok((await rpc('i_am_active', {}, u2.token)).json === false, 'disabled user is not active');
  await rpc('set_user_disabled', { p_id: u2.id, p_disabled: false }, c1.token);
  ok((await rpc('i_am_active', {}, u2.token)).json === true, 're-enabled user is active again');
  await rpc('reject_user', { p_id: o1.id }, c2.token);
  const ro = (await me(o1.token))[0];
  ok(ro.approval === 'rejected' && ro.role === null, 'rejected user has no role');
  ok((await rpc('i_am_active', {}, o1.token)).json === false, 'rejected user is not active');

  ok(failed(await rpc('generate_code', {}, c1.token)) && failed(await rpc('coordinator_school', {}, c1.token)), 'internal functions not callable by clients');

  // ================= real schools: coordinators created in the dashboard + linked by SQL
  const names = ['مؤتة', 'الجعفرية', 'المزار'];
  const schools = [];
  for (const nm of names) {
    const code = Array.from({ length: 6 }, () => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[Math.floor(Math.random() * 32)]).join('');
    const [row] = await service('schools', { method: 'POST', body: JSON.stringify({ name: `مدرسة الاختبار ${nm} ${tag}`, code }) });
    createdSchools.push(row.id);
    schools.push(row);
  }
  ok(schools.every((x) => x.is_demo === false), 'new schools are real (is_demo = false) by default');

  const unames = names.map((_, i) => `tcoord${i}${tag}`);
  const dash = [];
  for (const u of unames) dash.push(await dashboardUser(`${u}@${D}`));
  ok(dash.every((r) => r.status === 200), 'dashboard-style user creation (no metadata) succeeds');
  const prof = await service(`profiles?select=id&id=in.(${dash.map((r) => r.json.id).join(',')})`);
  ok(prof.length === 0, 'handle_new_user creates no profile for dashboard users');
  const noProf = await signin(`${unames[0]}@${D}`);
  ok(noProf.token && (await me(noProf.token)).length === 0 && (await rest('schools?select=id', noProf.token)).json.length === 0, 'unlinked dashboard user can sign in but sees nothing');
  const unconf = await dashboardUser(`tunconf${tag}@${D}`, false);
  console.log('  info: sign-in without Auto Confirm ->', (await signin(`tunconf${tag}@${D}`)).status);

  // Run the exact SQL from supabase/admin/link_coordinators.sql with test usernames/codes.
  const template = readFileSync(new URL('../../supabase/admin/link_coordinators.sql', import.meta.url), 'utf8');
  const values = unames.map((u, i) => `('${u}', '${schools[i].code}')`).join(', ');
  const linkSql = template.replace(/\(values .*?\) as v\(/s, `(values ${values}) as v(`);
  ok(linkSql !== template, 'link SQL template found');
  const db = new pg.Client({ connectionString: process.env.SUPABASE_DB_URL, ssl: { rejectUnauthorized: false } });
  await db.connect();
  const linked = await db.query(linkSql);
  const relinked = await db.query(linkSql);
  await db.end();
  ok(linked.rowCount === 3 && relinked.rowCount === 3, 'link SQL returns 3 rows and is safe to re-run');

  const co = [];
  for (const u of unames) co.push((await signin(`${u}@${D}`)).token);
  ok(co.every(Boolean), 'linked coordinators sign in with username');
  for (let i = 0; i < 3; i++) {
    const p = (await me(co[i]))[0];
    const sc = (await rest('schools?select=id', co[i])).json;
    ok(p.role === 'coordinator' && p.approval === 'approved' && p.school_id === schools[i].id && sc.length === 1 && sc[0].id === schools[i].id, `school ${names[i]}: coordinator approved and sees only own school`);
  }

  // A pending user and an approved student in each school.
  const pend = [], stud = [];
  for (let i = 0; i < 3; i++) {
    pend.push(await signup(`tpend${i}${tag}@${D}`, { full_name: 'منتظر', school_code: schools[i].code }));
    const st = await signup(`tstud${i}${tag}@${D}`, { full_name: 'طالب', school_code: schools[i].code });
    await rpc('approve_users', { p_ids: [st.id], p_role: 'student' }, co[i]);
    stud.push(st);
  }
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      if (i === j) continue;
      const pair = `${names[i]} -> ${names[j]}`;
      const seeProfiles = (await rest(`profiles?select=id&school_id=eq.${schools[j].id}`, co[i])).json;
      const seeSchool = (await rest(`schools?select=id&id=eq.${schools[j].id}`, co[i])).json;
      ok(seeProfiles.length === 0 && seeSchool.length === 0, `${pair}: sees no profiles or school data`);
      const appr = await rpc('approve_users', { p_ids: [pend[j].id], p_role: 'teacher' }, co[i]);
      ok((appr.json === 0 || failed(appr)) &&
        failed(await rpc('reject_user', { p_id: pend[j].id }, co[i])) &&
        failed(await rpc('set_user_role', { p_id: stud[j].id, p_role: 'teacher' }, co[i])) &&
        failed(await rpc('set_user_disabled', { p_id: stud[j].id, p_disabled: true }, co[i])),
        `${pair}: cannot approve, reject, change role or disable`);
      ok((await rest(`profiles?select=id&school_id=eq.${schools[j].id}`, stud[i].token)).json.length === 0, `${pair}: student sees nothing of the other school`);
    }
  }
  const after = await service(`profiles?select=approval,role,disabled&id=in.(${[...pend, ...stud].map((x) => x.id).join(',')})`);
  ok(after.filter((x) => x.approval === 'pending').length === 3 && after.filter((x) => x.role === 'student' && !x.disabled).length === 3, 'no cross-school change actually happened');

  // School rename: own school only, coordinator only.
  ok((await rpc('update_school_name', { p_name: `مدرسة الاختبار معدلة ${tag}` }, co[0])).status === 204, 'coordinator renames own school');
  const names2 = await service(`schools?select=id,name&id=in.(${schools.map((x) => x.id).join(',')})`);
  ok(names2.find((x) => x.id === schools[0].id).name === `مدرسة الاختبار معدلة ${tag}` && names2.filter((x) => x.name.includes('معدلة')).length === 1, '...and only that school changed');
  ok(failed(await rpc('update_school_name', { p_name: 'اسم جديد' }, stud[0].token)) && failed(await rpc('update_school_name', { p_name: 'اسم جديد' }, pend[0].token)) && failed(await rpc('update_school_name', { p_name: 'اسم جديد' })), 'student, pending user and anon cannot rename a school');
  ok(failed(await rpc('update_school_name', { p_name: 'x' }, co[0])), 'too-short school name rejected');

  // Password change (as the profile page does it).
  const pw = await fetch(`${URL_}/auth/v1/user`, { method: 'PUT', headers: { apikey: ANON, Authorization: `Bearer ${stud[1].token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'New-pass-456' }) });
  ok(pw.status === 200 && (await signin(`tstud1${tag}@${D}`)).status === 400 && (await signin(`tstud1${tag}@${D}`, 'New-pass-456')).token, 'password change: old password stops working, new one works');
} finally {
  for (const id of created) await admin(`users/${id}`, 'DELETE');
  if (createdSchools.length) await fetch(`${URL_}/rest/v1/schools?id=in.(${createdSchools.join(',')})`, { method: 'DELETE', headers: { apikey: SR, Authorization: `Bearer ${SR}` } });
  console.log(`cleanup: deleted ${created.length} users and ${createdSchools.length} schools`);
  console.log(fails ? `${fails}/${n} FAILED` : `ALL ${n} PASSED`);
}
