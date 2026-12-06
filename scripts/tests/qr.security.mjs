// Live checks for scan & submit (milestone 9) + the Vault rule: QR tokens, qr_open, submit_by_qr,
// carry-over of other tasks' files, source = 'qr', and "only reset_demo() reads Vault".
// Run: node tests/qr.security.mjs   (full suite: pnpm --filter @workspace/scripts run rls-test)
import { randomUUID, createHash } from 'node:crypto';
import pg from 'pg';
import { tag, ok, failed, rest, rpc, service, signin, D, newSchool, newMember, storageUpload, finish } from './lib.mjs';

const PNG = 'image/png';
const PDF = 'application/pdf';
const inHours = (h) => new Date(Date.now() + h * 3600e3).toISOString();
const err = (r) => (typeof r.json === 'object' && r.json?.message) || '';
const sha = (s) => createHash('sha256').update(s).digest('hex');
const save = (id, cls, data, token) => rpc('save_assignment', { p_id: id, p_class: cls, p_data: data, p_publish: true }, token);
const data = (over = {}) => ({
  title: 'واجب المشغل',
  due_at: inHours(24 * 7),
  allow_late: false,
  submission_mode: 'individual',
  tasks: [
    { letter: 'A', criteria: [{ level: 'P', code: 'A.P1', description: 'Cook the dish' }] },
    { letter: 'B', criteria: [{ level: 'P', code: 'B.P1', description: 'Plate the dish' }] },
  ],
  questions: [{ question: 'ماذا تعلمت؟' }],
  checklist: [],
  ...over,
});
async function photo(student, assignment, ext = 'png', type = PNG) {
  const body = `photo ${randomUUID()}`;
  const path = `${student.id}/${assignment}/${randomUUID()}.${ext}`;
  await storageUpload('submission-files', path, student.token, body, type);
  return { path, sha256: sha(body) };
}
const tokens = async (id, token) => (await rest(`assignments?select=qr_token,tasks(id,letter,qr_token)&id=eq.${id}`, token)).json[0];
const open = (tk, token) => rpc('qr_open', { p_token: tk }, token);
const qsubmit = (tk, task, files, token) => rpc('submit_by_qr', { p_declared: true, p_token: tk, p_task: task, p_files: files }, token);

const db = new pg.Client({ connectionString: process.env.SUPABASE_DB_URL, ssl: { rejectUnauthorized: false } });

try {
  await db.connect();

  // ------------------------------------------------ Vault: only reset_demo() can read the service key
  const readers = (await db.query(`
    select p.oid::regprocedure::text as fn, n.nspname as schema,
           has_function_privilege('anon', p.oid, 'EXECUTE') as anon,
           has_function_privilege('authenticated', p.oid, 'EXECUTE') as authed
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname not in ('vault', 'pg_catalog', 'information_schema')
      and p.prosrc ~* '(vault\\.|decrypted_secrets|_crypto_aead_det_decrypt)'`)).rows;
  ok(readers.length === 1 && readers[0].fn === 'reset_demo()' && readers[0].schema === 'public',
     `vault: the only function reading Vault is public.reset_demo() (found: ${readers.map((r) => r.fn).join(', ') || 'none'})`);
  ok(readers.every((r) => !r.anon && !r.authed), 'vault: reset_demo() is not executable by anon/authenticated');
  const vaultAccess = (await db.query(`
    select r, has_schema_privilege(r, 'vault', 'USAGE') as usage,
           has_table_privilege(r, 'vault.decrypted_secrets', 'SELECT') as dsel,
           has_table_privilege(r, 'vault.secrets', 'SELECT') as ssel
    from unnest(array['anon', 'authenticated']) r`)).rows;
  ok(vaultAccess.every((x) => !x.usage && !x.dsel && !x.ssel), 'vault: anon/authenticated have no access to the vault schema or its tables');
  // a function callable by anon/authenticated must not call reset_demo (the only path to the key)
  const callers = (await db.query(`
    select p.oid::regprocedure::text as fn
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.prosrc ~* 'reset_demo\\s*\\('
      and p.proname <> 'reset_demo'
      and (has_function_privilege('anon', p.oid, 'EXECUTE') or has_function_privilege('authenticated', p.oid, 'EXECUTE'))`)).rows;
  ok(callers.length === 0, `vault: no API-callable function calls reset_demo() (found: ${callers.map((r) => r.fn).join(', ') || 'none'})`);
  ok((await db.query(`select to_regprocedure('public.demo_storage_cleanup()') as f`)).rows[0].f === null, 'vault: the old demo_storage_cleanup() is gone');
  for (const [fn, args] of [['reset_demo', {}], ['reset_demo_base', {}], ['new_qr_token', {}]]) {
    ok(failed(await rpc(fn, args)), `internal ${fn} is not callable by anon`);
  }

  // ------------------------------------------------ demo: fixed tokens survive the daily reset (qr_open marks it opened; the final reset-demo restores it)
  const yazan = await signin(`yazan.demo@${D}`, 'awj-demo-2026');
  const dq = (await open('demo-food', yazan.token)).json;
  const dqa = (await open('demo-food-a', yazan.token)).json;
  ok(dq?.title && dq.task_id === null && dqa?.task_id && dqa.assignment_id === dq.assignment_id, 'demo: يزن opens demo-food (assignment) and demo-food-a (Task A)');
  ok((await open('demo-event', yazan.token)).json?.mode === 'group', 'demo: demo-event resolves to the group assignment');

  // ------------------------------------------------ setup
  const A = await newSchool('qA');
  const t = await newMember('qt', A.school, A.token, 'teacher');
  const s1 = await newMember('qs1', A.school, A.token, 'student');
  const s2 = await newMember('qs2', A.school, A.token, 'student');
  const s3 = await newMember('qs3', A.school, A.token, 'student'); // other class
  const pend = await newMember('qp', A.school, A.token, null); // pending, no role
  const k1 = (await rpc('create_class', { p_name: 'صف المشغل' }, t.token)).json;
  const k2 = (await rpc('create_class', { p_name: 'صف آخر' }, t.token)).json;
  for (const s of [s1, s2]) await rpc('join_class', { p_code: k1.code }, s.token);
  await rpc('join_class', { p_code: k2.code }, s3.token);

  const a1 = randomUUID();
  ok((await save(a1, k1.id, data(), t.token)).status === 200, 'setup: individual assignment with tasks A/B published');
  const tk = await tokens(a1, t.token);
  const [tA, tB] = tk.tasks.sort((x, y) => x.letter.localeCompare(y.letter));
  ok(/^[a-z0-9]{20}$/.test(tk.qr_token) && /^[a-z0-9]{20}$/.test(tA.qr_token) && tA.qr_token !== tB.qr_token && tA.qr_token !== tk.qr_token,
     'tokens: assignment and every task get their own random URL-safe token');

  // ------------------------------------------------ qr_open
  const o = await open(tk.qr_token, s1.token);
  ok(o.status === 200 && o.json.assignment_id === a1 && o.json.task_id === null && o.json.tasks.length === 2 && !o.json.blocked && o.json.class_name === 'صف المشغل',
     'qr_open (assignment QR): title, class, both tasks, no preselected task');
  const oA = (await open(tA.qr_token, s1.token)).json;
  ok(oA.task_id === tA.id, 'qr_open (task QR): the task is preselected');
  ok(err(await open(tk.qr_token, s3.token)).includes('AWJ_NOT_IN_CLASS'), 'qr_open: student of another class → AWJ_NOT_IN_CLASS');
  ok(err(await open(tk.qr_token, t.token)).includes('AWJ_NOT_STUDENT'), 'qr_open: teacher → AWJ_NOT_STUDENT');
  ok(err(await open(tk.qr_token, pend.token)).includes('AWJ_NOT_STUDENT'), 'qr_open: pending user → AWJ_NOT_STUDENT');
  ok(failed(await open(tk.qr_token)), 'qr_open: anon blocked');
  ok(err(await open('nope-nope-nope', s1.token)).includes('AWJ_QR_NOT_FOUND'), 'qr_open: unknown token → AWJ_QR_NOT_FOUND');
  const draft = randomUUID();
  await rpc('save_assignment', { p_id: draft, p_class: k1.id, p_data: data({ title: 'مسودة' }), p_publish: false }, t.token);
  const dtk = (await service(`assignments?select=qr_token&id=eq.${draft}`))[0].qr_token;
  ok(err(await open(dtk, s1.token)).includes('AWJ_QR_NOT_FOUND'), 'qr_open: a draft assignment does not resolve');

  // ------------------------------------------------ submit_by_qr: first version
  const pA1 = await photo(s1, a1);
  const pA2 = await photo(s1, a1, 'jpg', 'image/jpeg');
  let r = await qsubmit(tA.qr_token, tA.id, [pA1, pA2], s1.token);
  ok(r.status === 200 && r.json.version === 1 && r.json.task_letter === 'A' && r.json.carried === 0, 'submit_by_qr: v1 with two photos for Task A');
  const v1 = (await rpc('assignment_submissions', { p_assignment: a1 }, s1.token)).json[0];
  ok(v1.source === 'qr' && v1.files.length === 2 && v1.files.every((f) => f.task_id === tA.id), 'v1: source = qr, files attached to Task A');
  ok(/^مستخدم qs1 - Task A - \d{4}-\d\d-\d\d \d\d\.\d\d \(1\)\.png$/.test(v1.files[0].file_name) && /\(2\)\.jpg$/.test(v1.files[1].file_name),
     `v1: files auto-named "student - Task - time" (${v1.files[0].file_name})`);
  ok(v1.answers.length === 1 && v1.answers[0].answer === '', 'v1: no previous answers → blank (as for a web submit without answers)');

  // web v2 with answers + a PDF for Task B, then QR for Task A again → Task B + answers are kept
  const body = `pdf ${randomUUID()}`;
  const pdfPath = `${s1.id}/${a1}/${randomUUID()}.pdf`;
  await storageUpload('submission-files', pdfPath, s1.token, body, PDF);
  const qid = (await rest(`understanding_questions?select=id&assignment_id=eq.${a1}`, s1.token)).json[0].id;
  r = await rpc('submit_assignment', { p_declared: true,
    p_assignment: a1,
    p_files: [...v1.files.map((f) => ({ task_id: f.task_id, path: f.path, file_name: f.file_name, sha256: f.sha256 })),
              { task_id: tB.id, path: pdfPath, file_name: 'menu.pdf', sha256: sha(body) }],
    p_answers: [{ question_id: qid, answer: 'تعلمت التقديم' }],
  }, s1.token);
  ok(r.json?.version === 2, 'setup: web v2 with Task B file and an answer');
  const pA3 = await photo(s1, a1);
  r = await qsubmit(tk.qr_token, tA.id, [pA3], s1.token);
  ok(r.json?.version === 3 && r.json.carried === 1, 'submit_by_qr (assignment QR, Task A): v3, one file carried over');
  const v3 = (await rpc('assignment_submissions', { p_assignment: a1 }, s1.token)).json.find((x) => x.version === 3);
  const aFiles = v3.files.filter((f) => f.task_id === tA.id);
  const bFiles = v3.files.filter((f) => f.task_id === tB.id);
  ok(aFiles.length === 1 && aFiles[0].path === pA3.path, 'v3: Task A has only the new photo');
  ok(bFiles.length === 1 && bFiles[0].path === pdfPath && bFiles[0].file_name === 'menu.pdf', 'v3: Task B file of v2 carried over unchanged');
  ok(v3.answers[0].answer === 'تعلمت التقديم', 'v3: previous understanding answer kept');
  ok(v3.source === 'qr' && v3.is_latest, 'v3: latest, source = qr');

  // ------------------------------------------------ rejections
  ok(err(await qsubmit(tA.qr_token, tB.id, [await photo(s1, a1)], s1.token)).includes('AWJ_INVALID_TASK'), 'task QR: another task is rejected');
  ok(err(await qsubmit(tk.qr_token, randomUUID(), [await photo(s1, a1)], s1.token)).includes('AWJ_INVALID_TASK'), 'unknown task rejected');
  ok(err(await qsubmit(tk.qr_token, tA.id, [], s1.token)).includes('AWJ_NO_FILES'), 'no photos → AWJ_NO_FILES');
  ok(err(await qsubmit(tk.qr_token, tA.id, Array.from({ length: 11 }, () => pA3), s1.token)).includes('AWJ_TOO_MANY_FILES'), 'more than 10 photos rejected');
  const foreign = await photo(s2, a1);
  ok(err(await qsubmit(tk.qr_token, tA.id, [foreign], s1.token)).includes('AWJ_INVALID_FILE'), "another student's upload cannot be submitted");
  ok(err(await qsubmit(tk.qr_token, tA.id, [{ path: pA3.path, sha256: 'bad' }], s1.token)).includes('AWJ_INVALID_FILE'), 'bad hash rejected');
  ok(err(await qsubmit(tk.qr_token, tA.id, [await photo(s3, a1)], s3.token)).includes('AWJ_NOT_IN_CLASS'), 'student of another class cannot submit');
  ok(failed(await qsubmit(tk.qr_token, tA.id, [pA3], t.token)) && failed(await qsubmit(tk.qr_token, tA.id, [pA3])), 'teacher and anon cannot submit');

  // deadline
  await service(`assignments?id=eq.${a1}`, { method: 'PATCH', body: JSON.stringify({ due_at: inHours(-1) }) });
  ok((await open(tk.qr_token, s2.token)).json?.blocked === 'deadline', 'after the deadline: qr_open says blocked = deadline');
  ok(err(await qsubmit(tk.qr_token, tA.id, [foreign], s2.token)).includes('AWJ_DEADLINE_PASSED'), 'after the deadline: AWJ_DEADLINE_PASSED');
  await rpc('extend_deadline', { p_assignment: a1, p_student: s2.id, p_group: null, p_due: inHours(5) }, t.token);
  const ext = await qsubmit(tk.qr_token, tA.id, [foreign], s2.token);
  ok(ext.json?.version === 1, `with a personal extension the student can submit again (${err(ext) || 'ok'})`);

  // ------------------------------------------------ group mode
  const g = randomUUID();
  await rpc('auto_group', { p_class: k1.id, p_count: 1 }, t.token);
  const late = await newMember('qs4', A.school, A.token, 'student');
  ok((await save(g, k1.id, data({ title: 'واجب جماعي', submission_mode: 'group' }), t.token)).status === 200, 'setup: group assignment');
  const gtk = await tokens(g, t.token);
  const go = (await open(gtk.qr_token, s1.token)).json;
  ok(go.mode === 'group' && !!go.group_name && !go.blocked, 'group: qr_open shows the group');
  const gr = await qsubmit(gtk.qr_token, gtk.tasks[0].id, [await photo(s1, g)], s1.token);
  ok(gr.json?.version === 1, 'group: member submits by QR');
  const gs2 = (await rpc('assignment_submissions', { p_assignment: g }, s2.token)).json;
  ok(gs2.length === 1 && gs2[0].source === 'qr', 'group: the other member sees the QR version');
  // a student without a group (class has groups, joined → auto-placed; so remove the group by service)
  await rpc('join_class', { p_code: k1.code }, late.token);
  await service(`class_members?class_id=eq.${k1.id}&student_id=eq.${late.id}`, { method: 'PATCH', body: JSON.stringify({ group_id: null }) });
  ok((await open(gtk.qr_token, late.token)).json?.blocked === 'no_group', 'group: a student without a group is blocked (no_group)');
  ok(err(await qsubmit(gtk.qr_token, gtk.tasks[0].id, [await photo(late, g)], late.token)).includes('AWJ_NO_GROUP'), 'group: AWJ_NO_GROUP on submit');

  // ------------------------------------------------ teacher side: source in the radar list
  const recent = (await rpc('class_recent_submissions', { p_class: k1.id, p_limit: 10 }, t.token)).json;
  ok(recent.length > 0 && recent.every((x) => x.source === 'qr' || x.source === 'web') && recent.some((x) => x.source === 'qr'), 'radar recent list returns source (📱)');

  // ------------------------------------------------ tokens cannot be forged / written
  ok(failed(await rest(`assignments?id=eq.${a1}`, t.token, { method: 'PATCH', body: JSON.stringify({ qr_token: 'mine-mine-mine' }) })) ||
     (await tokens(a1, t.token)).qr_token === tk.qr_token, 'teacher cannot overwrite a token through the API');
  ok(failed(await rest(`submissions?assignment_id=eq.${a1}`, s1.token, { method: 'PATCH', body: JSON.stringify({ source: 'web' }) })) ||
     (await rpc('assignment_submissions', { p_assignment: a1 }, s1.token)).json.find((x) => x.version === 3).source === 'qr', 'student cannot change source');
  console.log(`  info: tag ${tag}`);
} finally {
  await db.end().catch(() => {});
  await finish('qr');
}
