// Live checks for fast grading + feedback (milestones 6 + 7): marks, BTEC grade, send, results, bank, groups.
// Run: node tests/grading.security.mjs   (full suite: pnpm --filter @workspace/scripts run rls-test)
import { randomUUID, createHash } from 'node:crypto';
import { tag, ok, failed, rest, rpc, visible, newSchool, newMember, storageUpload, finish } from './lib.mjs';

const PDF = 'application/pdf';
const inHours = (h) => new Date(Date.now() + h * 3600e3).toISOString();
const err = (r) => (typeof r.json === 'object' && r.json?.message) || '';
const sha = (s) => createHash('sha256').update(s).digest('hex');
const save = (id, cls, data, token) => rpc('save_assignment', { p_id: id, p_class: cls, p_data: data, p_publish: true }, token);
const data = (over = {}) => ({
  title: 'واجب التصحيح',
  due_at: inHours(24 * 7),
  allow_late: false,
  submission_mode: 'individual',
  tasks: [
    { letter: 'A', criteria: [
      { level: 'P', code: 'A.P1', description: 'Describe the menu' },
      { level: 'M', code: 'A.M1', description: 'Explain the choices' },
    ] },
    { letter: 'B', criteria: [{ level: 'D', code: 'B.D1', description: 'Evaluate the event' }] },
  ],
  questions: [],
  checklist: [],
  ...over,
});
async function crit(id, token) {
  const a = (await rest(`assignments?select=tasks(id,letter,criteria(id,code))&id=eq.${id}`, token)).json[0];
  const c = Object.fromEntries(a.tasks.flatMap((t) => t.criteria.map((x) => [x.code, x.id])));
  return { tasks: a.tasks.map((t) => t.id), c };
}
async function send(student, assignment, tasks) {
  const files = [];
  for (const task of tasks) {
    const body = `f ${randomUUID()}`;
    const path = `${student.id}/${assignment}/${randomUUID()}.pdf`;
    await storageUpload('submission-files', path, student.token, body, PDF);
    files.push({ task_id: task, path, file_name: 'x.pdf', sha256: sha(body) });
  }
  return rpc('submit_assignment', { p_declared: true, p_assignment: assignment, p_files: files, p_answers: [] }, student.token);
}
const mark = (sub, c, v, token, student = null, note = null) => rpc('set_mark', { p_submission: sub, p_criterion: c, p_verdict: v, p_note: note, p_student: student }, token);
const feedback = (sub, body, token, extra = {}) => rpc('send_feedback', { p_declared: true, p_submission: sub, p_body: body, p_extra: extra }, token);

try {
  const A = await newSchool('gA');
  const t = await newMember('gt', A.school, A.token, 'teacher');
  const t2 = await newMember('gt2', A.school, A.token, 'teacher');
  const s1 = await newMember('gs1', A.school, A.token, 'student');
  const s2 = await newMember('gs2', A.school, A.token, 'student');
  const s3 = await newMember('gs3', A.school, A.token, 'student');
  const s4 = await newMember('gs4', A.school, A.token, 'student');
  const k1 = (await rpc('create_class', { p_name: 'صف التصحيح' }, t.token)).json;
  const k2 = (await rpc('create_class', { p_name: 'صف آخر' }, t2.token)).json;
  for (const s of [s1, s2, s3]) await rpc('join_class', { p_code: k1.code }, s.token);
  await rpc('join_class', { p_code: k2.code }, s4.token);

  const a1 = randomUUID();
  ok((await save(a1, k1.id, data(), t.token)).status === 200, 'setup: assignment with P/M/D criteria published');
  const x = await crit(a1, t.token);
  const v1 = (await send(s1, a1, x.tasks)).json;
  ok(!!v1?.id, 'setup: student submits v1');
  const sub = v1.id;

  // --- direct table access is closed
  for (const tbl of ['criterion_marks', 'submission_reviews', 'feedback', 'comment_bank']) {
    ok(failed(await rest(`${tbl}?select=*`, t.token)) && failed(await rest(`${tbl}?select=*`, s1.token)), `${tbl}: no direct reads`);
  }
  ok(failed(await rest('feedback', t.token, { method: 'POST', body: JSON.stringify({ submission_id: sub, student_id: s1.id, assignment_id: a1, grade: 'D', result: 'graded', marks: [], body: 'x', sent_by: t.id }) })), 'feedback: no direct inserts');

  // --- overview + access
  const ov = (await rpc('grading_overview', { p_assignment: a1 }, t.token)).json;
  ok(ov.length === 1 && ov[0].submission_id === sub && ov[0].sent === false, 'overview: one latest submission, not sent');
  ok(failed(await rpc('grading_overview', { p_assignment: a1 }, t2.token)) && failed(await rpc('grading_overview', { p_assignment: a1 }, s1.token)) &&
     failed(await rpc('grading_overview', { p_assignment: a1 })), 'overview: other teachers, students and anon blocked');
  ok(failed(await rpc('submission_grading', { p_submission: sub }, t2.token)) && failed(await rpc('submission_grading', { p_submission: sub }, s1.token)), 'submission_grading: only the class teacher');
  ok(failed(await mark(sub, x.c['A.P1'], 'met', t2.token)) && failed(await mark(sub, x.c['A.P1'], 'met', s1.token)) && failed(await mark(sub, x.c['A.P1'], 'met')), 'set_mark: only the class teacher');
  ok(err(await mark(sub, x.c['A.P1'], 'great', t.token)).includes('AWJ_INVALID_VERDICT'), 'set_mark: unknown verdict rejected');
  ok(err(await mark(sub, x.c['A.P1'], 'met', t.token, s1.id)).includes('AWJ_INVALID_TARGET'), 'set_mark: per-student override only in group mode');
  ok(err(await mark(sub, randomUUID(), 'met', t.token)).includes('AWJ_INVALID_CRITERION'), 'set_mark: criterion must belong to the assignment');

  // --- nothing before sending
  ok(err(await feedback(sub, 'نص', t.token)).includes('AWJ_UNMARKED'), 'send: needs at least one verdict');
  await mark(sub, x.c['A.P1'], 'met', t.token, null, 'وصف ممتاز');
  ok((await rpc('my_results', {}, s1.token)).json.length === 0, 'student sees no result before sending');

  // --- send: unmarked count as not achieved, only ⚠️/❌ require revision
  let r = (await feedback(sub, 'أحسنت', t.token)).json;
  ok(r?.[0]?.grade === 'P' && r[0].result === 'graded', 'P met, M/D unmarked: grade P, status graded');
  await mark(sub, x.c['A.M1'], 'met', t.token);
  await mark(sub, x.c['B.D1'], 'met', t.token);
  r = (await feedback(sub, 'ممتاز', t.token)).json;
  ok(r?.[0]?.grade === 'D' && r[0].result === 'graded', 'all met: grade D');
  await mark(sub, x.c['A.M1'], 'partial', t.token);
  r = (await feedback(sub, 'ينقصك الشرح', t.token)).json;
  ok(r?.[0]?.grade === 'P' && r[0].result === 'needs_revision', 'M partial: grade P, needs revision (resend replaces)');
  await mark(sub, x.c['A.M1'], 'met', t.token);
  await mark(sub, x.c['A.P1'], 'not_met', t.token, null, 'وصف ممتاز');
  r = (await feedback(sub, 'لم يتحقق P', t.token)).json;
  ok(r?.[0]?.grade === 'U', 'a P not met: grade U even with M and D met');
  await mark(sub, x.c['A.P1'], 'met', t.token, null, 'وصف ممتاز');
  await mark(sub, x.c['A.M1'], 'partial', t.token);
  await feedback(sub, 'ينقصك الشرح', t.token);

  const res = (await rpc('my_results', {}, s1.token)).json;
  ok(res.length === 1 && res[0].grade === 'P' && res[0].result === 'needs_revision' && res[0].body === 'ينقصك الشرح' && res[0].is_latest === true, 'student sees grade, status and paragraph');
  ok(res[0].marks.find((m) => m.code === 'A.M1')?.verdict === 'partial' && res[0].marks.find((m) => m.code === 'A.P1')?.note === 'وصف ممتاز', 'result carries verdicts and notes');
  ok((await rpc('my_results', {}, s2.token)).json.length === 0 && failed(await rpc('my_results', {}, t.token)) && failed(await rpc('my_results', {})), 'classmates see nothing; teachers and anon cannot call my_results');
  ok(await visible(`notifications?select=id&kind=eq.feedback&assignment_id=eq.${a1}`, s1.token) >= 1 && await visible('notifications?select=id&kind=eq.feedback', s2.token) === 0, 'the student is notified, classmates are not');
  ok(failed(await feedback(sub, 'x', t2.token)) && failed(await feedback(sub, 'x', s1.token)), 'send: only the class teacher');
  ok(err(await feedback(sub, '   ', t.token)).includes('AWJ_INVALID_FEEDBACK'), 'send: empty paragraph rejected');

  // --- comment bank
  const bank = (await rpc('my_comment_bank', {}, t.token)).json;
  ok(bank.length === 8 && bank.some((b) => b.text === 'الجواب غير مرتبط بالمعيار') && !bank.some((b) => b.text === 'اربط جوابك بالمعيار'),
     'bank: 8 descriptive default comments on first use');
  ok(failed(await rpc('my_comment_bank', {}, s1.token)) && failed(await rpc('my_comment_bank', {})), 'bank: students and anon blocked');
  ok((await rpc('set_review_comments', { p_submission: sub, p_comments: [bank[0].text, 'تعليق جديد خاص'] }, t.token)).status < 300, 'teacher picks a bank comment and types a new one');
  const bank2 = (await rpc('my_comment_bank', {}, t.token)).json;
  ok(bank2.length === 9 && bank2.some((b) => b.text === 'تعليق جديد خاص'), 'typed comment saved to the bank');
  ok(!(await rpc('my_comment_bank', {}, t2.token)).json.some((b) => b.text === 'تعليق جديد خاص'), "another teacher's bank does not get it");
  ok(failed(await rpc('set_review_comments', { p_submission: sub, p_comments: ['x'] }, t2.token)), 'set_review_comments: only the class teacher');
  const mine = bank2.find((b) => b.text === 'تعليق جديد خاص');
  await rpc('delete_bank_comment', { p_id: mine.id }, t2.token);
  ok((await rpc('my_comment_bank', {}, t.token)).json.length === 9, "another teacher cannot delete my bank comment");
  await rpc('delete_bank_comment', { p_id: mine.id }, t.token);
  ok((await rpc('my_comment_bank', {}, t.token)).json.length === 8, 'teacher deletes own bank comment');

  // --- same note for several
  ok(failed(await rpc('add_note_to_many', { p_submissions: [sub], p_note: 'ملاحظة' }, t2.token)), 'bulk note: other teachers blocked');
  ok((await rpc('add_note_to_many', { p_submissions: [sub], p_note: 'انتبه للترقيم' }, t.token)).json === 1, 'bulk note added');
  ok((await rpc('my_results', {}, s1.token)).json[0].body.endsWith('انتبه للترقيم'), 'bulk note appended to sent feedback');

  // --- new version: grading moves to it, old result stays visible as not latest
  let radar = (await rpc('class_radar', { p_class: k1.id }, t.token)).json;
  ok(radar.assignments.find((y) => y.id === a1)?.waiting_grade === 0, 'radar: graded submission no longer waiting');
  // Pearson: a new version after the result needs an approved resubmission (see pearson.security.mjs)
  ok(err(await send(s1, a1, x.tasks)).includes('AWJ_RESUBMIT_NOT_ALLOWED'), 'no new version after the result without an approved resubmission');
  const rq = (await rpc('request_resubmission', { p_submission: sub }, t.token)).json;
  ok((await rpc('decide_resubmission', { p_id: rq?.id, p_approve: true }, A.token)).status === 200, 'setup: resubmission requested and approved');
  const v2 = (await send(s1, a1, x.tasks)).json;
  ok(err(await mark(sub, x.c['A.P1'], 'met', t.token)).includes('AWJ_NOT_LATEST'), 'older versions cannot be graded');
  radar = (await rpc('class_radar', { p_class: k1.id }, t.token)).json;
  ok(radar.assignments.find((y) => y.id === a1)?.waiting_grade === 1, 'radar: the new version is waiting for grading');
  const res2 = (await rpc('my_results', { p_assignment: a1 }, s1.token)).json;
  ok(res2.length === 1 && res2[0].is_latest === false, 'student keeps the old result, marked as an older version');
  const ov2 = (await rpc('grading_overview', { p_assignment: a1 }, t.token)).json;
  ok(ov2.length === 1 && ov2[0].submission_id === v2.id && ov2[0].sent === false, 'overview shows only the new version, unsent');

  // --- group mode: one verdict for all, per-student override
  await rpc('auto_group', { p_class: k1.id, p_count: 1 }, t.token);
  const ag = randomUUID();
  await save(ag, k1.id, data({ title: 'واجب جماعي', submission_mode: 'group' }), t.token);
  const xg = await crit(ag, t.token);
  const gs = (await send(s2, ag, xg.tasks)).json;
  ok(!!gs?.id, 'setup: group submission');
  for (const c of Object.values(xg.c)) await mark(gs.id, c, 'met', t.token);
  ok(err(await mark(gs.id, xg.c['B.D1'], 'not_met', t.token, s4.id)).includes('AWJ_INVALID_TARGET'), 'override only for members of the group');
  ok((await mark(gs.id, xg.c['B.D1'], 'not_met', t.token, s3.id, 'لم يشارك في التقييم')).status < 300, 'teacher overrides one criterion for one member');
  const sg = (await rpc('submission_grading', { p_submission: gs.id }, t.token)).json;
  ok(sg.recipients.length === 3 && sg.marks.length === 4, 'grading data: 3 recipients, 3 base marks + 1 override');
  const gr = (await feedback(gs.id, 'عمل جماعي ممتاز', t.token, { [s3.id]: 'ملاحظة خاصة بك' })).json;
  const by = Object.fromEntries(gr.map((y) => [y.student_id, y]));
  ok(by[s1.id]?.grade === 'D' && by[s2.id]?.grade === 'D' && by[s1.id].result === 'graded', 'group verdict applies to every member');
  ok(by[s3.id]?.grade === 'M' && by[s3.id].result === 'needs_revision', 'the overridden member gets their own grade');
  const r3 = (await rpc('my_results', { p_assignment: ag }, s3.token)).json[0];
  const r1 = (await rpc('my_results', { p_assignment: ag }, s1.token)).json[0];
  ok(r3.body.includes('ملاحظة خاصة بك') && !r1.body.includes('ملاحظة خاصة بك'), 'extra text only for that member');
  ok((await rpc('my_results', { p_assignment: ag }, s4.token)).json.length === 0, 'students of other classes see nothing');
  // --- internals are not callable through the API
  for (const [fn, args] of [
    ['apply_feedback', { p_submission: gs.id, p_by: t.id, p_body: 'x', p_extra: {}, p_at: inHours(0) }],
    ['effective_marks', { p_submission: gs.id, p_student: s1.id }],
    ['grading_target', { p_submission: gs.id }],
    ['demo_storage_cleanup', {}],
    ['reset_demo_base', {}],
  ]) ok(failed(await rpc(fn, args, t.token)) && failed(await rpc(fn, args)), `internal ${fn} is not callable`);
  console.log(`  info: tag ${tag}`);
} finally {
  await finish('grading');
}
