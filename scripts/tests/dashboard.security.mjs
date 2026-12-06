// Live checks for the coordinator dashboard (migration 018): coordinator_dashboard(p_unit) — approved
// coordinator only, own school only, unit filter, counts (late / waiting / 5+ days / on-time), workload,
// grades and the oldest-first table.
// Run: node tests/dashboard.security.mjs   (full suite: pnpm --filter @workspace/scripts run rls-test)
import { randomUUID, createHash } from 'node:crypto';
import { ok, failed, rest, rpc, newSchool, newMember, storageUpload, finish } from './lib.mjs';

const inHours = (h) => new Date(Date.now() + h * 3600e3).toISOString();
const sha = (s) => createHash('sha256').update(s).digest('hex');

try {
  ok(failed(await rpc('coordinator_dashboard', {})), 'coordinator_dashboard: anon blocked');

  const A = await newSchool('dbA');
  const B = await newSchool('dbB');
  const t = await newMember('dbt', A.school, A.token, 'teacher');
  const t2 = await newMember('dbt2', A.school, A.token, 'teacher'); // no classes → workload 0
  const s1 = await newMember('dbs1', A.school, A.token, 'student');
  const s2 = await newMember('dbs2', A.school, A.token, 'student');
  const k = (await rpc('create_class', { p_name: 'صف اللوحة', p_unit: 'Unit 7' }, t.token)).json;
  for (const s of [s1, s2]) await rpc('join_class', { p_code: k.code }, s.token);

  const a = randomUUID();
  await rpc('save_assignment', { p_id: a, p_class: k.id, p_publish: true, p_data: {
    title: 'واجب اللوحة', due_at: inHours(48), allow_late: false, submission_mode: 'individual',
    tasks: [{ letter: 'A', criteria: [{ level: 'P', code: 'A.P1', description: 'Describe' }] }], questions: [], checklist: [] } }, t.token);
  const task = (await rest(`tasks?select=id&assignment_id=eq.${a}`, t.token)).json[0].id;
  const body = `pdf ${randomUUID()}`;
  const path = `${s1.id}/${a}/${randomUUID()}.pdf`;
  await storageUpload('submission-files', path, s1.token, body, 'application/pdf');
  const sub = (await rpc('submit_assignment', { p_declared: true, p_assignment: a, p_files: [{ task_id: task, path, file_name: 'r.pdf', sha256: sha(body) }], p_answers: [] }, s1.token)).json?.id;
  ok(!!sub, 'setup: s1 submitted');

  for (const [who, tok] of [['teacher', t.token], ['student', s1.token]]) {
    ok(failed(await rpc('coordinator_dashboard', {}, tok)), `coordinator_dashboard: ${who} blocked`);
  }

  const d = (await rpc('coordinator_dashboard', {}, A.token)).json;
  ok(d?.stats?.waiting === 1 && d.stats.late === 0 && d.stats.waited_5d === 0, 'dashboard: 1 waiting, 0 late, 0 waited 5+ days');
  ok(d.stats.on_time_pct === 100 && d.classes.length === 1 && d.classes[0].on_time_pct === 100, 'dashboard: on-time 100% (school and class)');
  ok(d.units.includes('Unit 7'), 'dashboard: unit list from the school classes');
  const wl = Object.fromEntries(d.workload.map((w) => [w.teacher_id, w.waiting]));
  ok(wl[t.id] === 1 && wl[t2.id] === 0, 'dashboard: workload per teacher (1 and 0)');
  ok(d.items.length === 1 && d.items[0].state === 'waiting' && d.items[0].assignment === 'واجب اللوحة' && d.items[0].teacher_id === t.id,
     'dashboard: table row (waiting, assignment, teacher)');

  const crit = (await rest(`criteria?select=id&assignment_id=eq.${a}`, t.token)).json[0].id;
  await rpc('set_mark', { p_submission: sub, p_criterion: crit, p_verdict: 'met' }, t.token);
  await rpc('send_feedback', { p_declared: true, p_submission: sub, p_body: 'حقّق A.P1.' }, t.token);
  const d2 = (await rpc('coordinator_dashboard', {}, A.token)).json;
  ok(d2.stats.waiting === 0 && d2.grades.P === 1 && d2.items.length === 0, 'dashboard: after sending feedback → 0 waiting, grades P=1');

  ok((await rpc('coordinator_dashboard', { p_unit: 'Unit 99' }, A.token)).json?.classes.length === 0, 'dashboard: unit filter');

  const other = (await rpc('coordinator_dashboard', {}, B.token)).json;
  ok(other && other.classes.length === 0 && other.workload.length === 0 && other.grades.P === 0, 'dashboard: another school\'s coordinator sees none of it');
} catch (e) {
  ok(false, `unexpected error: ${e.message}`);
}
await finish('dashboard');
