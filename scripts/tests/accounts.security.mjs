// Live security checks for accounts/approval (milestone 1). Creates throwaway users in Supabase and deletes them.
// Run: pnpm --filter @workspace/scripts run test:security
const URL_ = process.env.SUPABASE_URL, ANON = process.env.SUPABASE_ANON_KEY, SR = process.env.SUPABASE_SERVICE_ROLE_KEY;
const D = 'users.awj.app';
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
const failed = (r) => r.status >= 400;

try {
  // --- schools
  const c1 = await signup(`boss1${tag}@${D}`, { full_name: 'مدير أول', school_name: 'مدرسة الاختبار 1' });
  const c2 = await signup(`boss2${tag}@awjtest.com`, { full_name: 'مدير ثاني', school_name: 'مدرسة الاختبار 2' });
  ok(c1.token && c2.token, 'two coordinators sign up and get a session immediately');
  const s1 = (await rest('schools?select=*', c1.token)).json[0], s2 = (await rest('schools?select=*', c2.token)).json[0];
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
} finally {
  for (const id of created) await admin(`users/${id}`, 'DELETE');
  await fetch(`${URL_}/rest/v1/schools?name=like.${encodeURIComponent('مدرسة الاختبار*')}`, { method: 'DELETE', headers: { apikey: SR, Authorization: `Bearer ${SR}` } });
  console.log(`cleanup: deleted ${created.length} users`);
  console.log(fails ? `${fails}/${n} FAILED` : `ALL ${n} PASSED`);
}
