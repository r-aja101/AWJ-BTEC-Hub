// Live checks for the Excel export / assessor sample data (milestone 11, migration 015): assignment_export
// (teacher of the class only, official work only, one row per student, effective verdicts, grade, sent feedback,
// files) and 7-day signed links for the sample.
// Run: node tests/export.security.mjs   (full suite: pnpm --filter @workspace/scripts run rls-test)
import { randomUUID, createHash } from 'node:crypto';
import { URL_, ANON, tag, ok, failed, rest, rpc, newSchool, newMember, storageUpload, finish } from './lib.mjs';

const inHours = (h) => new Date(Date.now() + h * 3600e3).toISOString();
const sha = (s) => createHash('sha256').update(s).digest('hex');

try {
  ok(failed(await rpc('assignment_export', { p_assignment: randomUUID() })), 'assignment_export: anon blocked');

  // ------------------------------------------------ setup
  const A = await newSchool('exA');
  const t = await newMember('ext', A.school, A.token, 'teacher');
  const t2 = await newMember('ext2', A.school, A.token, 'teacher');
  const s1 = await newMember('exs1', A.school, A.token, 'student');
  const s2 = await newMember('exs2', A.school, A.token, 'student');
  const s3 = await newMember('exs3', A.school, A.token, 'student'); // never submits
  const k1 = (await rpc('create_class', { p_name: 'صف التصدير' }, t.token)).json;
  for (const s of [s1, s2, s3]) await rpc('join_class', { p_code: k1.code }, s.token);

  const a1 = randomUUID();
  await rpc('save_assignment', { p_id: a1, p_class: k1.id, p_publish: true, p_data: {
    title: 'واجب التصدير', due_at: inHours(72), allow_late: false, submission_mode: 'individual',
    tasks: [{ letter: 'A', criteria: [{ level: 'P', code: 'A.P1', description: 'Describe service' },
                                      { level: 'M', code: 'A.M1', description: 'Explain service' }] }],
    questions: [], checklist: [] } }, t.token);
  const task = (await rest(`tasks?select=id&assignment_id=eq.${a1}`, t.token)).json[0].id;
  const crit = (await rest(`criteria?select=id,code&assignment_id=eq.${a1}&order=code`, t.token)).json;
  const subOf = {};
  const paths = {};
  for (const s of [s1, s2]) {
    const body = `pdf ${randomUUID()}`;
    const path = `${s.id}/${a1}/${randomUUID()}.pdf`;
    await storageUpload('submission-files', path, s.token, body, 'application/pdf');
    paths[s.id] = path;
    subOf[s.id] = (await rpc('submit_assignment', { p_declared: true, p_assignment: a1, p_files: [{ task_id: task, path, file_name: 'report.pdf', sha256: sha(body) }], p_answers: [] }, s.token)).json.id;
  }
  // s1: P met + M met → M, feedback sent · s2: P partial (marked, not sent)
  for (const c of crit) await rpc('set_mark', { p_submission: subOf[s1.id], p_criterion: c.id, p_verdict: 'met' }, t.token);
  ok((await rpc('send_feedback', { p_declared: true, p_submission: subOf[s1.id], p_body: 'أحسنت في A.P1 وA.M1.' }, t.token)).status === 200, 'setup: s1 graded and feedback sent');
  await rpc('set_mark', { p_submission: subOf[s2.id], p_criterion: crit.find((c) => c.code === 'A.P1').id, p_verdict: 'partial', p_note: 'ناقص مثال' }, t.token);

  // ------------------------------------------------ access
  for (const [who, tok] of [['student', s1.token], ['other teacher', t2.token], ['coordinator', A.token]]) {
    ok(failed(await rpc('assignment_export', { p_assignment: a1 }, tok)), `assignment_export: ${who} blocked`);
  }

  // ------------------------------------------------ content
  const x = (await rpc('assignment_export', { p_assignment: a1 }, t.token)).json;
  ok(x?.title === 'واجب التصدير' && x.class_name === 'صف التصدير' && x.mode === 'individual', 'export: title, class name, mode');
  ok(x.criteria.map((c) => c.code).join() === 'A.P1,A.M1', 'export: criteria in task/position order');
  ok(x.rows.length === 3, 'export: one row per student (including non-submitters)');
  const r = (s) => x.rows.find((y) => y.student_id === s.id);
  ok(r(s1).version === 1 && r(s1).submitted_at && r(s1).is_late === false && r(s1).grade === 'M' &&
     r(s1).marks.every((m) => m.verdict === 'met'), 'export: s1 latest version, on time, verdicts ✅, grade M');
  ok(r(s1).feedback?.grade === 'M' && r(s1).feedback.result === 'graded' && r(s1).feedback.body.includes('أحسنت') && r(s1).feedback.sent_at,
     'export: s1 sent feedback (grade, status, text)');
  ok(r(s1).files.length === 1 && r(s1).files[0].path === paths[s1.id] && r(s1).files[0].task === 'A', 'export: file paths for the sample links');
  ok(r(s2).grade === 'U' && r(s2).feedback === null && r(s2).marks.find((m) => m.code === 'A.P1').verdict === 'partial' &&
     r(s2).marks.find((m) => m.code === 'A.M1').verdict === null, 'export: s2 marked partial (grade U, feedback not sent, blank verdict)');
  ok(r(s3).submission_id === null && r(s3).grade === null && r(s3).marks.length === 0 && r(s3).files.length === 0, 'export: s3 did not submit (empty row)');

  // ------------------------------------------------ 7-day signed links (teacher of the class only)
  const sign = (tok, path) => fetch(`${URL_}/storage/v1/object/sign/submission-files`, {
    method: 'POST', headers: { apikey: ANON, Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ expiresIn: 604800, paths: [path] }) }).then(async (res) => ({ status: res.status, json: await res.json() }));
  const signed = await sign(t.token, paths[s1.id]);
  ok(signed.status === 200 && signed.json[0]?.signedURL && !signed.json[0].error, 'teacher signs a 7-day link to a student file');
  const other = await sign(t2.token, paths[s1.id]);
  ok(other.status >= 400 || !other.json[0]?.signedURL, 'other teacher cannot sign links to this class\'s files');

  // ------------------------------------------------ class activity excluded
  const act = randomUUID();
  await rpc('save_activity', { p_id: act, p_class: k1.id, p_title: 'نشاط', p_description: null, p_due: inHours(6) }, t.token);
  ok(failed(await rpc('assignment_export', { p_assignment: act }, t.token)), 'assignment_export refuses a class activity');
} catch (e) {
  ok(false, `unexpected error: ${e.message}`);
}
await finish('export');
