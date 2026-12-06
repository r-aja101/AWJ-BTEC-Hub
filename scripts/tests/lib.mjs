// Shared helpers for the live security tests. They talk to the real Supabase project exactly
// like the app does (anon key + user JWTs) and use the service role only for setup/cleanup.
export const URL_ = process.env.SUPABASE_URL;
export const ANON = process.env.SUPABASE_ANON_KEY;
export const SR = process.env.SUPABASE_SERVICE_ROLE_KEY;
export const D = 'users.awj.app';
export const PW = 'Test-pass-123';
export const tag = Date.now().toString(36);

const createdUsers = [];
const createdSchools = [];
const createdObjects = [];
let fails = 0, n = 0;

export const ok = (c, m) => { n++; console.log(c ? 'PASS' : 'FAIL', m); if (!c) fails++; };
export const failed = (r) => r.status >= 400;
export const trackSchool = (id) => createdSchools.push(id);

export async function admin(path, method = 'GET', body) {
  const r = await fetch(`${URL_}/auth/v1/admin/${path}`, { method, headers: { apikey: SR, Authorization: `Bearer ${SR}`, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
  return { status: r.status, json: await r.json().catch(() => null) };
}

// Supabase Auth rate-limits sign-ups/sign-ins per IP; the whole suite creates many users, so wait and retry on 429.
async function authFetch(url, init) {
  for (let i = 0; ; i++) {
    const r = await fetch(url, init);
    if (r.status !== 429 || i >= 20) return r;
    await r.text();
    if (i === 0) console.log('  info: auth rate limit reached, waiting...');
    await new Promise((res) => setTimeout(res, 20000));
  }
}

// Real public signup, exactly like the app does it.
export async function signup(email, meta) {
  const r = await authFetch(`${URL_}/auth/v1/signup`, { method: 'POST', headers: { apikey: ANON, 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: PW, data: meta }) });
  const j = await r.json().catch(() => null);
  const id = j?.user?.id ?? j?.id;
  if (r.status === 200 && id) createdUsers.push(id);
  return { status: r.status, token: j?.access_token, id, json: j };
}

export async function signin(email, password = PW) {
  const r = await authFetch(`${URL_}/auth/v1/token?grant_type=password`, { method: 'POST', headers: { apikey: ANON, 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) });
  const j = await r.json().catch(() => null);
  return { status: r.status, token: j?.access_token };
}

// Like Supabase dashboard "Add user": no signup metadata.
export async function dashboardUser(email, confirm = true) {
  const r = await admin('users', 'POST', { email, password: PW, email_confirm: confirm });
  if (r.json?.id) createdUsers.push(r.json.id);
  return r;
}

export async function rest(path, token, opts = {}) {
  const r = await fetch(`${URL_}/rest/v1/${path}`, { ...opts, headers: { apikey: ANON, Authorization: `Bearer ${token ?? ANON}`, 'Content-Type': 'application/json', ...(opts.headers || {}) } });
  const t = await r.text();
  let j; try { j = JSON.parse(t); } catch { j = t; }
  return { status: r.status, json: j };
}
export const rpc = (fn, args, token) => rest(`rpc/${fn}`, token, { method: 'POST', body: JSON.stringify(args) });
export const me = async (t) => (await rest('profiles?select=*', t)).json;
/** Rows visible to this token (0 when RLS hides everything or access is denied). */
export const visible = async (path, token) => { const r = await rest(path, token); return Array.isArray(r.json) ? r.json.length : 0; };

export const service = (path, opts = {}) => fetch(`${URL_}/rest/v1/${path}`, { ...opts, headers: { apikey: SR, Authorization: `Bearer ${SR}`, 'Content-Type': 'application/json', Prefer: 'return=representation', ...(opts.headers || {}) } }).then((r) => r.json());

/** Coordinator signup that creates a school; returns { token, id, school }. */
/**
 * New school + its coordinator. Internal verification before publishing (019, ON by default) is turned
 * off unless `{ iv: true }`, so older tests can publish directly.
 */
export async function newSchool(label, { iv = false } = {}) {
  const c = await signup(`boss${label}${tag}@${D}`, { full_name: 'مدير', school_name: `مدرسة الاختبار ${label} ${tag}` });
  const school = (await rest('schools?select=*', c.token)).json[0];
  trackSchool(school.id);
  if (!iv) await rpc('set_quality_policy', { p_iv_required: false, p_sample_pct: 25 }, c.token);
  return { ...c, school };
}

/** Signs up in a school and gets approved by its coordinator with the given role. */
export async function newMember(label, school, coordToken, role) {
  const u = await signup(`${label}${tag}@${D}`, { full_name: `مستخدم ${label}`, school_code: school.code });
  if (role) await rpc('approve_users', { p_ids: [u.id], p_role: role }, coordToken);
  return u;
}

export async function finish(name) {
  for (const [bucket, path] of createdObjects) {
    await fetch(`${URL_}/storage/v1/object/${bucket}`, { method: 'DELETE', headers: { apikey: SR, Authorization: `Bearer ${SR}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ prefixes: [path] }) });
  }
  for (const id of createdUsers) await admin(`users/${id}`, 'DELETE');
  if (createdSchools.length) await fetch(`${URL_}/rest/v1/schools?id=in.(${createdSchools.join(',')})`, { method: 'DELETE', headers: { apikey: SR, Authorization: `Bearer ${SR}` } });
  console.log(`cleanup: deleted ${createdUsers.length} users and ${createdSchools.length} schools`);
  console.log(fails ? `${name}: ${fails}/${n} FAILED` : `${name}: ALL ${n} PASSED`);
  if (fails) process.exitCode = 1;
}

/** Storage: upload bytes as a user. Returns { status }. */
export async function storageUpload(bucket, path, token, body = 'hello', type = 'text/plain') {
  const r = await fetch(`${URL_}/storage/v1/object/${bucket}/${path}`, { method: 'POST', headers: { apikey: ANON, Authorization: `Bearer ${token ?? ANON}`, 'Content-Type': type }, body });
  await r.text();
  if (r.status === 200) createdObjects.push([bucket, path]);
  return { status: r.status };
}
/** Storage: download as a user. Returns { status, text }. */
export async function storageDownload(bucket, path, token) {
  const r = await fetch(`${URL_}/storage/v1/object/authenticated/${bucket}/${path}`, { headers: { apikey: ANON, Authorization: `Bearer ${token ?? ANON}` } });
  return { status: r.status, text: await r.text() };
}
