// Live checks for the teacher assignment page numbers + submissions box (migration 017): assignment_board
// (teacher of the class only, official published work only; one row per owner with the LATEST version only,
// "not yet" rows, counts, on-time %, grade distribution) and that board_owners is not callable.
// Run: node tests/board.security.mjs   (full suite: pnpm --filter @workspace/scripts run rls-test)
import { randomUUID, createHash } from 'node:crypto';
import { ok, failed, rest, rpc, newSchool, newMember, storageUpload, finish } from './lib.mjs';

const inHours = (h) => new Date(Date.now() + h * 3600e3).toISOString();
const sha = (s) => createHash('sha256').update(s).digest('hex');

try {
  ok(failed(await rpc('assignment_board', { p_assignment: randomUUID() })), 'assignment_board: anon blocked');

  const A = await newSchool('bdA');
  const t = await newMember('bdt', A.school, A.token, 'teacher');
  const t2 = await newMember('bdt2', A.school, A.token, 'teacher');
  const s1 = await newMember('bds1', A.school, A.token, 'student');
  const s2 = await newMember('bds2', A.school, A.token, 'student');
  const s3 = await newMember('bds3', A.school, A.token, 'student'); // never submits
  const k = (await rpc('create_class', { p_name: 'صف الصندوق' }, t.token)).json;
  for (const s of [s1, s2, s3]) await rpc('join_class', { p_code: k.code }, s.token);

  ok(failed(await rpc('board_owners', { p_assignment: randomUUID() }, t.token)), 'board_owners: not callable by a teacher');

  const a = randomUUID();
  await rpc('save_assignment', { p_id: a, p_class: k.id, p_publish: true, p_data: {
    title: 'واجب الصندوق', due_at: inHours(48), allow_late: false, submission_mode: 'individual',
    tasks: [{ letter: 'A', title: 'صورة الطبق', criteria: [{ level: 'P', code: 'A.P1', description: 'Describe' }] }],
    questions: [], checklist: [] } }, t.token);
  const task = (await rest(`tasks?select=id&assignment_id=eq.${a}`, t.token)).json[0].id;
  const submit = async (s) => {
    const body = `pdf ${randomUUID()}`;
    const path = `${s.id}/${a}/${randomUUID()}.pdf`;
    await storageUpload('submission-files', path, s.token, body, 'application/pdf');
    return (await rpc('submit_assignment', { p_declared: true, p_assignment: a, p_files: [{ task_id: task, path, file_name: 'r.pdf', sha256: sha(body) }], p_answers: [] }, s.token)).json?.id;
  };
  await submit(s1);
  const v2 = await submit(s1); // second version: only this one may appear
  const sub2 = await submit(s2);
  const crit = (await rest(`criteria?select=id&assignment_id=eq.${a}`, t.token)).json[0].id;
  await rpc('set_mark', { p_submission: sub2, p_criterion: crit, p_verdict: 'met' }, t.token);
  ok((await rpc('send_feedback', { p_declared: true, p_submission: sub2, p_body: 'حقّق A.P1.' }, t.token)).status === 200, 'setup: s2 graded P');

  for (const [who, tok] of [['student', s1.token], ['other teacher', t2.token], ['coordinator', A.token]]) {
    ok(failed(await rpc('assignment_board', { p_assignment: a }, tok)), `assignment_board: ${who} blocked`);
  }

  const b = (await rpc('assignment_board', { p_assignment: a }, t.token)).json;
  ok(b?.class_name === 'صف الصندوق' && b.mode === 'individual' && b.rows.length === 3, 'board: class name, mode, one row per student');
  ok(b.stats.total === 3 && b.stats.submitted === 2 && b.stats.waiting === 1 && b.stats.graded === 1 && b.stats.late === 0,
     'board: submitted 2 of 3, 1 waiting, 1 graded, 0 late');
  ok(b.stats.on_time_pct === 100 && b.stats.grades.P === 1 && b.stats.grades.D === 0, 'board: on-time 100%, grades P=1');
  const r1 = b.rows.find((r) => r.owner_id === s1.id);
  ok(r1.submission_id === v2 && r1.version === 2 && r1.source === 'web' && r1.file?.task === 'A' && r1.file.task_title === 'صورة الطبق',
     'board: s1 shows only the latest version (v2) with task + file');
  const r3 = b.rows.find((r) => r.owner_id === s3.id);
  ok(r3.submission_id === null && r3.due_at, 'board: s3 "not yet" row with its due date');
  ok(b.next_due !== null, 'board: nearest due date for those who have not submitted');

  const act = randomUUID();
  await rpc('save_activity', { p_id: act, p_class: k.id, p_title: 'نشاط', p_description: null, p_due: inHours(6) }, t.token);
  ok(failed(await rpc('assignment_board', { p_assignment: act }, t.token)), 'assignment_board refuses a class activity');
} catch (e) {
  ok(false, `unexpected error: ${e.message}`);
}
await finish('board');
