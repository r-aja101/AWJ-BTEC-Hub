// Live checks for Part 2 (Pearson rules, migration 016): authenticity declarations (student + teacher),
// one approved resubmission per student (request → coordinator decision → 15 working days),
// prefilled verdicts, export fields, descriptive comment bank, internals not callable.
// Run: node tests/pearson.security.mjs   (full suite: pnpm --filter @workspace/scripts run rls-test)
import { randomUUID, createHash } from 'node:crypto';
import { tag, ok, failed, rest, rpc, service, visible, newSchool, newMember, storageUpload, finish } from './lib.mjs';

const PDF = 'application/pdf';
const PNG = 'image/png';
const DAY = 86400e3;
const inHours = (h) => new Date(Date.now() + h * 3600e3).toISOString();
const err = (r) => (typeof r.json === 'object' && r.json?.message) || '';
const sha = (s) => createHash('sha256').update(s).digest('hex');
const save = (id, cls, data, token) => rpc('save_assignment', { p_id: id, p_class: cls, p_data: data, p_publish: true }, token);
const data = (over = {}) => ({
  title: 'واجب Pearson',
  due_at: inHours(24 * 7),
  allow_late: false,
  submission_mode: 'individual',
  tasks: [{ letter: 'A', criteria: [
    { level: 'P', code: 'A.P1', description: 'Describe the menu' },
    { level: 'M', code: 'A.M1', description: 'Explain the choices' },
  ] }],
  questions: [],
  checklist: [],
  ...over,
});
async function file(student, assignment, task, ext = 'pdf', type = PDF) {
  const body = `f ${randomUUID()}`;
  const path = `${student.id}/${assignment}/${randomUUID()}.${ext}`;
  await storageUpload('submission-files', path, student.token, body, type);
  return { task_id: task, path, file_name: `x.${ext}`, sha256: sha(body) };
}
const submit = async (student, assignment, task, declared = true) =>
  rpc('submit_assignment', { p_assignment: assignment, p_files: [await file(student, assignment, task)], p_answers: [], p_declared: declared }, student.token);
const mark = (sub, c, v, token) => rpc('set_mark', { p_submission: sub, p_criterion: c, p_verdict: v }, token);
const feedback = (sub, token, declared = true) => rpc('send_feedback', { p_submission: sub, p_body: 'لم يتحقق A.M1 لأن الاختيار لم يُبرَّر.', p_extra: {}, p_declared: declared }, token);
const request = (sub, token) => rpc('request_resubmission', { p_submission: sub }, token);
const decide = (id, approve, token) => rpc('decide_resubmission', { p_id: id, p_approve: approve }, token);

try {
  const A = await newSchool('pA');
  const B = await newSchool('pB');
  const t = await newMember('pt', A.school, A.token, 'teacher');
  const t2 = await newMember('pt2', A.school, A.token, 'teacher');
  const s1 = await newMember('ps1', A.school, A.token, 'student');
  const s2 = await newMember('ps2', A.school, A.token, 'student');
  const s3 = await newMember('ps3', A.school, A.token, 'student');
  const k1 = (await rpc('create_class', { p_name: 'صف Pearson' }, t.token)).json;
  for (const s of [s1, s2, s3]) await rpc('join_class', { p_code: k1.code }, s.token);

  const a1 = randomUUID();
  ok((await save(a1, k1.id, data(), t.token)).status === 200, 'setup: official assignment published');
  const crit = Object.fromEntries((await rest(`criteria?select=id,code&assignment_id=eq.${a1}`, t.token)).json.map((c) => [c.code, c.id]));
  const meta = (await rest(`assignments?select=qr_token,tasks(id)&id=eq.${a1}`, t.token)).json[0];
  const task = meta.tasks[0].id;

  // ------------------------------------------------ student declaration (official work)
  ok(err(await submit(s1, a1, task, false)).includes('AWJ_DECLARATION_REQUIRED'), 'submit_assignment: official work without the declaration is refused');
  ok(err(await rpc('submit_by_qr', { p_token: meta.qr_token, p_task: task, p_files: [await file(s1, a1, task, 'png', PNG)] }, s1.token)).includes('AWJ_DECLARATION_REQUIRED'),
     'submit_by_qr: official work without the declaration is refused');
  const v1 = (await submit(s1, a1, task)).json;
  ok(!!v1?.id && v1.version === 1, 'submit with the declaration: v1');
  const row1 = (await service(`submissions?select=declared_at,is_resubmission&id=eq.${v1.id}`))[0];
  ok(!!row1?.declared_at && row1.is_resubmission === false, 'declared_at stored with the time; not a resubmission');
  ok(failed(await rest(`submissions?id=eq.${v1.id}`, s1.token, { method: 'PATCH', body: JSON.stringify({ declared_at: null, is_resubmission: true }) })) ||
     (await service(`submissions?select=declared_at,is_resubmission&id=eq.${v1.id}`))[0].declared_at !== null, 'students cannot change declared_at / is_resubmission directly');
  const v1b = (await rpc('submit_by_qr', { p_token: meta.qr_token, p_task: task, p_files: [await file(s1, a1, task, 'png', PNG)], p_declared: true }, s1.token)).json;
  ok(v1b?.version === 2, 'submit_by_qr with the declaration: v2 (still before any result)');
  const sub = v1b.id;

  // activities are exempt
  const act = randomUUID();
  await rpc('save_activity', { p_id: act, p_class: k1.id, p_title: 'نشاط Pearson', p_description: 'صوّر', p_due: inHours(6) }, t.token);
  const actMeta = (await rest(`assignments?select=qr_token,kind,tasks(id)&id=eq.${act}`, t.token)).json[0];
  const ra = await rpc('submit_by_qr', { p_token: actMeta.qr_token, p_task: actMeta.tasks[0].id, p_files: [await file(s1, act, actMeta.tasks[0].id, 'png', PNG)] }, s1.token);
  ok(actMeta.kind === 'activity' && ra.status === 200, `activity: no declaration needed (${err(ra)})`);

  // ------------------------------------------------ teacher declaration
  await mark(sub, crit['A.P1'], 'met', t.token);
  await mark(sub, crit['A.M1'], 'not_met', t.token);
  ok(err(await feedback(sub, t.token, false)).includes('AWJ_DECLARATION_REQUIRED'), 'send_feedback without the teacher declaration is refused');
  ok(failed(await feedback(sub, t2.token)) && failed(await feedback(sub, s1.token)), 'send_feedback: still only the class teacher');
  ok((await feedback(sub, t.token)).status === 200, 'send_feedback with the declaration');
  ok(!!(await service(`feedback?select=teacher_declared_at&submission_id=eq.${sub}`))[0]?.teacher_declared_at, 'teacher_declared_at stored');

  // ------------------------------------------------ after the result: no new version without approval
  ok(err(await submit(s1, a1, task)).includes('AWJ_RESUBMIT_NOT_ALLOWED'), 'web: no new version after the result');
  ok(err(await rpc('submit_by_qr', { p_token: meta.qr_token, p_task: task, p_files: [await file(s1, a1, task, 'png', PNG)], p_declared: true }, s1.token)).includes('AWJ_RESUBMIT_NOT_ALLOWED'),
     'QR: no new version after the result');
  ok((await rpc('qr_open', { p_token: meta.qr_token }, s1.token)).json?.blocked === 'graded', 'qr_open says the work was assessed');
  let res = (await rpc('my_results', { p_assignment: a1 }, s1.token)).json[0];
  ok(res?.resubmit_state === 'graded' && res.resubmit_until === null, 'my_results: no resubmission yet');

  // ------------------------------------------------ resubmissions table is closed
  for (const [who, tok] of [['teacher', t.token], ['student', s1.token], ['coordinator', A.token]]) {
    ok(await visible('resubmissions?select=*', tok) === 0, `resubmissions: ${who} cannot read the table`);
    ok(failed(await rest('resubmissions', tok, { method: 'POST', body: JSON.stringify({ assignment_id: a1, owner_student: s1.id, submission_id: sub, status: 'approved', due_at: inHours(100), requested_by: t.id }) })),
       `resubmissions: ${who} cannot insert`);
  }

  // ------------------------------------------------ request (teacher of the class only)
  ok(failed(await request(sub, t2.token)) && failed(await request(sub, s1.token)) && failed(await request(sub, A.token)) && failed(await request(sub)),
     'request_resubmission: other teacher, student, coordinator and anon refused');
  const v0 = (await submit(s2, a1, task)).json;
  ok(err(await request(v0.id, t.token)).includes('AWJ_NOT_GRADED'), 'request_resubmission: only after the result was sent');
  const rq = (await request(sub, t.token)).json;
  ok(rq?.status === 'pending' && rq.id, 'class teacher requests a resubmission');
  const days = (new Date(rq.due_at) - Date.now()) / DAY;
  ok(days > 18 && days < 24, `due date is 15 working days (Sun–Thu) after the result (${days.toFixed(1)} days)`);
  ok(err(await request(sub, t.token)).includes('AWJ_RESUBMIT_EXISTS'), 'only one request per student per assignment');
  ok(err(await submit(s1, a1, task)).includes('AWJ_RESUBMIT_NOT_ALLOWED'), 'a pending request does not open submissions');

  // ------------------------------------------------ coordinator decision
  ok(failed(await rpc('resubmission_requests', {}, t.token)) && failed(await rpc('resubmission_requests', {}, s1.token)) && failed(await rpc('resubmission_requests', {})),
     'resubmission_requests: teachers, students and anon refused');
  ok((await rpc('resubmission_requests', {}, B.token)).json.length === 0, "another school's coordinator sees nothing");
  const list = (await rpc('resubmission_requests', {}, A.token)).json;
  ok(list.length === 1 && list[0].status === 'pending' && list[0].owner_name && list[0].teacher_name && list[0].title === 'واجب Pearson', 'coordinator sees the request');
  ok(failed(await decide(rq.id, true, B.token)) && failed(await decide(rq.id, true, t.token)) && failed(await decide(rq.id, true, s1.token)),
     'decide_resubmission: other school, teacher and student refused');
  const d = (await decide(rq.id, true, A.token)).json;
  ok(d?.status === 'approved' && d.decided_by_name === 'مدير', "coordinator approves; the approver's name is recorded");
  ok(err(await decide(rq.id, false, A.token)).includes('AWJ_ALREADY_DECIDED'), 'a decision is final');
  const stored = (await service(`resubmissions?select=decided_by,decided_at,decided_by_name&id=eq.${rq.id}`))[0];
  ok(stored?.decided_by === A.id && !!stored.decided_at, 'approver id and date stored');
  const notes = (await rest(`notifications?select=body,due_at&assignment_id=eq.${a1}&kind=eq.feedback`, s1.token)).json;
  ok(notes.filter((n) => n.body?.startsWith('مسموح لك بإعادة التسليم حتى')).length === 1, 'the student is notified "مسموح لك بإعادة التسليم حتى …"');
  res = (await rpc('my_results', { p_assignment: a1 }, s1.token)).json[0];
  ok(res?.resubmit_state === 'open' && new Date(res.resubmit_until).getTime() === new Date(rq.due_at).getTime(), 'my_results: resubmission open until the due date');
  ok((await rpc('qr_open', { p_token: meta.qr_token }, s1.token)).json?.blocked === null, 'qr_open: open again');

  // ------------------------------------------------ the resubmission
  const v3 = (await submit(s1, a1, task)).json;
  ok(v3?.version === 3, 'student resubmits');
  ok((await service(`submissions?select=is_resubmission&id=eq.${v3.id}`))[0]?.is_resubmission === true, 'marked as a resubmission');
  const ov = (await rpc('grading_overview', { p_assignment: a1 }, t.token)).json.find((x) => x.submission_id === v3.id);
  ok(ov?.is_resubmission === true && ov.sent === false, 'grading_overview: "إعادة تسليم" badge data');
  const g = (await rpc('submission_grading', { p_submission: v3.id }, t.token)).json;
  ok(g.is_resubmission === true && g.marks.length === 2 && g.marks.find((m) => m.criterion_id === crit['A.M1'])?.verdict === 'not_met',
     'previous verdicts are prefilled');
  ok(g.previous?.find((m) => m.criterion_id === crit['A.M1'])?.verdict === 'not_met', 'previous verdicts returned for "راجع هذه"');
  ok(err(await request(v3.id, t.token)).includes('AWJ_RESUBMIT_USED'), 'no resubmission of a resubmission');
  const v4 = (await submit(s1, a1, task)).json;
  ok(v4?.version === 4, 'before it is assessed, the student may replace the resubmission (until the due date)');
  await mark(v4.id, crit['A.M1'], 'met', t.token);
  ok((await feedback(v4.id, t.token)).status === 200, 'teacher assesses the resubmission');
  ok(err(await submit(s1, a1, task)).includes('AWJ_RESUBMIT_NOT_ALLOWED'), 'after the resubmission is assessed: closed for good');
  res = (await rpc('my_results', { p_assignment: a1 }, s1.token)).json[0];
  ok(res?.resubmit_state === 'used', 'my_results: resubmission used');

  // ------------------------------------------------ rejection, expiry
  await mark(v0.id, crit['A.P1'], 'met', t.token);
  await feedback(v0.id, t.token);
  const rq2 = (await request(v0.id, t.token)).json;
  ok((await decide(rq2.id, false, A.token)).json?.status === 'rejected', 'coordinator rejects');
  ok(err(await submit(s2, a1, task)).includes('AWJ_RESUBMIT_NOT_ALLOWED'), 'rejected: still closed');

  const v5 = (await submit(s3, a1, task)).json;
  await mark(v5.id, crit['A.P1'], 'met', t.token);
  await feedback(v5.id, t.token);
  await service(`feedback?submission_id=eq.${v5.id}`, { method: 'PATCH', body: JSON.stringify({ sent_at: new Date(Date.now() - 30 * DAY).toISOString() }) });
  ok(err(await request(v5.id, t.token)).includes('AWJ_RESUBMIT_EXPIRED'), 'no request after 15 working days');
  await service(`feedback?submission_id=eq.${v5.id}`, { method: 'PATCH', body: JSON.stringify({ sent_at: new Date().toISOString() }) });
  const rq3 = (await request(v5.id, t.token)).json;
  await decide(rq3.id, true, A.token);
  await service(`resubmissions?id=eq.${rq3.id}`, { method: 'PATCH', body: JSON.stringify({ due_at: new Date(Date.now() - 3600e3).toISOString() }) });
  ok(err(await submit(s3, a1, task)).includes('AWJ_DEADLINE_PASSED'), 'approved resubmission past its due date is refused');

  // ------------------------------------------------ export: declarations + resubmission
  const x = (await rpc('assignment_export', { p_assignment: a1 }, t.token)).json;
  const r1 = x.rows.find((y) => y.student_id === s1.id);
  ok(r1?.is_resubmission === true && !!r1.declared_at && !!r1.feedback?.teacher_declared_at, 'export: resubmission + both declarations');

  // ------------------------------------------------ comment bank: descriptive defaults
  const bank = (await rpc('my_comment_bank', {}, t2.token)).json.map((b) => b.text);
  ok(bank.length === 8 && bank.includes('الجواب غير مرتبط بالمعيار') && !bank.some((b) => /^(اربط|أضف|وضّح|استخدم|قارن|اذكر)/.test(b) || b.includes('استمر')),
     'comment bank defaults are descriptive (no imperatives)');

  // ------------------------------------------------ internals are not callable through the API
  for (const [fn, args] of [
    ['add_working_days', { p_from: inHours(0), p_days: 15 }],
    ['owner_grant', { p_assignment: a1, p_student: s1.id, p_group: null }],
    ['resubmit_state', { p_assignment: a1, p_student: s1.id, p_group: null }],
    ['owner_due', { p_assignment: a1, p_student: s1.id, p_group: null }],
    ['guard_submission', {}],
    ['after_resubmission', {}],
    ['submit_assignment_base', { p_assignment: a1, p_files: [], p_answers: [], p_confirmed: null }],
    ['submit_by_qr_base', { p_token: meta.qr_token, p_task: task, p_files: [], p_note: null }],
  ]) ok(failed(await rpc(fn, args, s1.token)) && failed(await rpc(fn, args, t.token)) && failed(await rpc(fn, args)), `internal ${fn} is not callable`);
  console.log(`  info: tag ${tag}`);
} finally {
  await finish('pearson');
}
