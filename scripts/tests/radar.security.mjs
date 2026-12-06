// Live checks for the class radar (milestone 5): colour rules, extensions, reminders/questions, opens.
// Run: node tests/radar.security.mjs   (full suite: pnpm --filter @workspace/scripts run rls-test)
import { randomUUID, createHash } from 'node:crypto';
import { tag, ok, failed, rest, rpc, visible, service, newSchool, newMember, storageUpload, finish } from './lib.mjs';

const PDF = 'application/pdf';
const inHours = (h) => new Date(Date.now() + h * 3600e3).toISOString();
const err = (r) => (typeof r.json === 'object' && r.json?.message) || '';
const sha = (s) => createHash('sha256').update(s).digest('hex');
const save = (id, cls, data, token) => rpc('save_assignment', { p_id: id, p_class: cls, p_data: data, p_publish: true }, token);
const data = (over = {}) => ({
  title: 'واجب الرادار',
  due_at: inHours(24 * 7),
  allow_late: false,
  submission_mode: 'individual',
  tasks: [
    { letter: 'A', criteria: [{ level: 'P', code: 'A.P1', description: 'Describe the system' }] },
    { letter: 'B', criteria: [{ level: 'M', code: 'B.M1', description: 'Explain the system' }] },
  ],
  questions: ['لماذا؟'],
  checklist: [],
  ...over,
});
async function shape(id, token) {
  const a = (await rest(`assignments?select=tasks(id,letter),understanding_questions(id)&id=eq.${id}`, token)).json[0];
  const t = Object.fromEntries(a.tasks.map((x) => [x.letter, x.id]));
  return { A: t.A, B: t.B, q: a.understanding_questions[0]?.id };
}
async function send(student, assignment, tasks, answer, token = student.token) {
  const files = [];
  for (const task of tasks) {
    const body = `f ${randomUUID()}`;
    const path = `${student.id}/${assignment}/${randomUUID()}.pdf`;
    await storageUpload('submission-files', path, token, body, PDF);
    files.push({ task_id: task, path, file_name: 'x.pdf', sha256: sha(body) });
  }
  return rpc('submit_assignment', { p_declared: true, p_assignment: assignment, p_files: files, p_answers: answer }, token);
}
const row = (radar, assignment, owner) => radar.rows.find((r) => r.assignment_id === assignment && (r.owner_student === owner || r.owner_group === owner));
const rule = (radar, assignment, owner) => { const r = row(radar, assignment, owner); return r ? `${r.color}:${r.reason}` : 'missing'; };

try {
  const A = await newSchool('rA');
  const B = await newSchool('rB');
  const t = await newMember('rt', A.school, A.token, 'teacher');
  const t2 = await newMember('rt2', A.school, A.token, 'teacher');
  const s1 = await newMember('rs1', A.school, A.token, 'student');
  const s2 = await newMember('rs2', A.school, A.token, 'student');
  const s3 = await newMember('rs3', A.school, A.token, 'student');
  const s4 = await newMember('rs4', A.school, A.token, 'student');
  const k1 = (await rpc('create_class', { p_name: 'صف الرادار' }, t.token)).json;
  const k2 = (await rpc('create_class', { p_name: 'صف آخر' }, t2.token)).json;
  for (const s of [s1, s2, s3]) await rpc('join_class', { p_code: k1.code }, s.token);
  await rpc('join_class', { p_code: k2.code }, s4.token);

  // a1: due in 24h. s1: only task A (yellow missing task), s2: blank answer (red), s3: nothing (red due)
  const a1 = randomUUID();
  ok((await save(a1, k1.id, data({ due_at: inHours(24) }), t.token)).status === 200, 'setup: assignment due in 24h published');
  const x1 = await shape(a1, t.token);
  ok((await send(s1, a1, [x1.A], [{ question_id: x1.q, answer: 'جواب' }])).status === 200, 'student submits with only one task file');
  const blank = await send(s2, a1, [x1.A, x1.B], []);
  ok(blank.status === 200, 'understanding answers are optional now (blank submit accepted)');
  ok((await rpc('assignment_submissions', { p_assignment: a1 }, s2.token)).json[0]?.answers?.[0]?.answer === '', 'a blank answer is stored as empty in the snapshot');

  // a2: due in 7 days but published 4 days ago. s3 never opened (red), s1 opened (pending), s2 complete (green)
  const a2 = randomUUID();
  await save(a2, k1.id, data({ title: 'واجب قديم', questions: [] }), t.token);
  await service(`assignments?id=eq.${a2}`, { method: 'PATCH', body: JSON.stringify({ published_at: inHours(-96) }) });
  await service(`class_members?class_id=eq.${k1.id}`, { method: 'PATCH', body: JSON.stringify({ joined_at: inHours(-120) }) });
  const x2 = await shape(a2, t.token);
  ok((await rpc('mark_assignment_opened', { p_assignment: a2 }, s1.token)).status < 300, 'student marks the assignment as opened');
  await send(s2, a2, [x2.A, x2.B], []);

  // a3: deadline passed, late allowed: s1 submits late (yellow)
  const a3 = randomUUID();
  await save(a3, k1.id, data({ title: 'واجب متأخر', questions: [], allow_late: true }), t.token);
  await service(`assignments?id=eq.${a3}`, { method: 'PATCH', body: JSON.stringify({ due_at: inHours(-2) }) });
  const x3 = await shape(a3, t.token);
  ok((await send(s1, a3, [x3.A, x3.B], [])).json?.is_late === true, 'late submission accepted when allowed');

  let radar = (await rpc('class_radar', { p_class: k1.id }, t.token)).json;
  ok(rule(radar, a1, s3.id) === 'red:due', 'red: not submitted and due within 48h');
  ok(rule(radar, a1, s2.id) === 'red:no_answer', 'red: submitted but an understanding question is blank');
  ok(rule(radar, a2, s3.id) === 'red:not_opened', 'red: not opened for 3 days and not submitted');
  ok(rule(radar, a3, s1.id) === 'yellow:late', 'yellow: submitted late');
  const m = row(radar, a1, s1.id);
  ok(rule(radar, a1, s1.id) === 'yellow:missing_task' && m.missing_tasks.join() === 'B', 'yellow: a task has no file');
  ok(rule(radar, a2, s2.id) === 'green:complete' && row(radar, a2, s2.id).waiting_grade === true, 'green: complete and on time (waiting for grading)');
  ok(rule(radar, a2, s1.id) === 'none:pending', 'opened recently with time left: not listed');
  ok(rule(radar, a3, s2.id) === 'red:due', 'deadline passed and nothing submitted: red');
  const sum = radar.assignments.find((x) => x.id === a1);
  ok(sum.total === 3 && sum.submitted === 2 && sum.waiting_grade === 2, 'assignment summary: submitted 2 of 3, 2 waiting for grading');
  ok(radar.rows.findIndex((r) => r.color === 'yellow') > radar.rows.findLastIndex((r) => r.color === 'red'), 'rows are ordered red, yellow, green');

  // --- access
  ok(failed(await rpc('class_radar', { p_class: k1.id }, t2.token)) && failed(await rpc('class_radar', { p_class: k1.id }, s1.token)) &&
     failed(await rpc('class_radar', { p_class: k1.id }, A.token)) && failed(await rpc('class_radar', { p_class: k1.id })), 'only the class teacher can read the radar');
  const recent = (await rpc('class_recent_submissions', { p_class: k1.id }, t.token)).json;
  ok(recent.length === 4 && recent[0].submitted_at >= recent[1].submitted_at && recent[0].submitter_name, 'teacher gets latest submissions, newest first');
  ok(failed(await rpc('class_recent_submissions', { p_class: k1.id }, t2.token)) && failed(await rpc('class_recent_submissions', { p_class: k1.id }, s1.token)), 'others cannot read latest submissions');
  ok((await rpc('class_recent_submissions', { p_class: k1.id }, A.token)).status === 200, 'coordinator reads recent submissions in own school');
  ok(failed(await rpc('class_recent_submissions', { p_class: k1.id }, B.token)), 'other-school coordinator cannot read recent submissions');
  ok(!failed(await rpc('set_verifier', { p_id: t.id, p_on: true }, A.token)) &&
     (await rpc('class_recent_submissions', { p_class: k1.id }, t.token)).status === 200,
     'internal verifier who teaches the class can read recent submissions');
  ok(!failed(await rpc('set_verifier', { p_id: t2.id, p_on: true }, A.token)) &&
     failed(await rpc('class_recent_submissions', { p_class: k1.id }, t2.token)),
     'internal verifier who does not teach the class is blocked');
  ok(await visible(`assignment_opens?select=student_id&assignment_id=eq.${a2}`, t.token) === 1 && await visible('assignment_opens?select=student_id', s2.token) === 0 &&
     await visible('assignment_opens?select=student_id', t2.token) === 0, 'opens: teacher sees them, classmates and other teachers do not');
  ok(failed(await rpc('mark_assignment_opened', { p_assignment: a2 }, s4.token)) && failed(await rpc('mark_assignment_opened', { p_assignment: a2 }, t.token)), 'students of other classes and teachers cannot mark opens');

  // --- extensions
  ok(err(await rpc('extend_deadline', { p_assignment: a1, p_due: inHours(12), p_student: s3.id }, t.token)).includes('AWJ_INVALID_DUE'), 'extension must be after the original deadline');
  ok(err(await rpc('extend_deadline', { p_assignment: a1, p_due: inHours(72), p_student: s4.id }, t.token)).includes('AWJ_INVALID_TARGET'), 'cannot extend for a student outside the class');
  ok(failed(await rpc('extend_deadline', { p_assignment: a1, p_due: inHours(72), p_student: s3.id }, t2.token)) && failed(await rpc('extend_deadline', { p_assignment: a1, p_due: inHours(72), p_student: s3.id }, s3.token)), 'other teachers and students cannot extend');
  ok((await rpc('extend_deadline', { p_assignment: a1, p_due: inHours(24 * 5), p_student: s3.id }, t.token)).status === 200, 'teacher extends the deadline for one student');
  radar = (await rpc('class_radar', { p_class: k1.id }, t.token)).json;
  ok(rule(radar, a1, s3.id) === 'none:pending' && row(radar, a1, s3.id).extended === true, 'the extended student is no longer red');
  ok(await visible(`deadline_extensions?select=id&assignment_id=eq.${a1}`, s3.token) === 1 && await visible(`deadline_extensions?select=id&assignment_id=eq.${a1}`, s1.token) === 0, 'the student sees own extension, classmates do not');
  ok(failed(await rest('deadline_extensions', s3.token, { method: 'POST', body: JSON.stringify({ assignment_id: a1, owner_student: s3.id, due_at: inHours(500), created_by: s3.id }) })), 'no direct writes to extensions');
  await rpc('extend_deadline', { p_assignment: a3, p_due: inHours(48), p_student: s2.id }, t.token);
  await service(`assignments?id=eq.${a3}`, { method: 'PATCH', body: JSON.stringify({ allow_late: false }) });
  ok((await send(s2, a3, [x3.A, x3.B], [])).json?.is_late === false, 'with an extension the student submits on time after the original deadline');
  ok(err(await send(s3, a3, [x3.A], [])).includes('AWJ_DEADLINE_PASSED'), 'without an extension the deadline still locks');

  // --- reminders and questions
  ok((await rpc('remind_owner', { p_assignment: a1, p_student: s3.id }, t.token)).json === 1, 'teacher sends a reminder');
  ok((await rpc('ask_owner', { p_assignment: a1, p_student: s3.id, p_question: 'لماذا اخترت هذا الحل؟' }, t.token)).json === 1, 'teacher asks a question');
  ok(err(await rpc('ask_owner', { p_assignment: a1, p_student: s3.id, p_question: ' ' }, t.token)).includes('AWJ_INVALID_QUESTION'), 'empty question rejected');
  ok(failed(await rpc('remind_owner', { p_assignment: a1, p_student: s3.id }, t2.token)) && failed(await rpc('remind_owner', { p_assignment: a1, p_student: s3.id }, s1.token)) &&
     failed(await rpc('remind_owner', { p_assignment: a1, p_student: s3.id })), 'other teachers, students and anon cannot send');
  const n3 = (await rest('notifications?select=id,kind,body,read_at&order=created_at', s3.token)).json;
  ok(n3.length === 3 && n3.map((x) => x.kind).sort().join() === 'extension,question,reminder', 'the student receives extension, reminder and question');
  ok(await visible('notifications?select=id', s1.token) === 0 && await visible('notifications?select=id', t2.token) === 0 && await visible('notifications?select=id') === 0, "classmates, other teachers and anon don't see them");
  ok(await visible(`notifications?select=id&assignment_id=eq.${a1}`, t.token) >= 3, 'the sending teacher sees what was sent');
  ok((await rpc('mark_notifications_read', { p_ids: [n3[0].id] }, s1.token)).json === 0, "cannot mark someone else's notification as read");
  ok((await rpc('mark_notifications_read', {}, s3.token)).json === 3 && (await rest('notifications?select=read_at&read_at=is.null', s3.token)).json.length === 0, 'student marks all as read');
  ok(failed(await rest('notifications', t.token, { method: 'POST', body: JSON.stringify({ recipient_id: s3.id, kind: 'reminder', assignment_id: a1, created_by: t.id }) })), 'no direct inserts into notifications');

  // --- group mode
  await rpc('auto_group', { p_class: k1.id, p_count: 1 }, t.token);
  const g = (await rest(`groups?select=id&class_id=eq.${k1.id}`, t.token)).json[0].id;
  const ag = randomUUID();
  await save(ag, k1.id, data({ title: 'واجب جماعي', submission_mode: 'group', questions: [], due_at: inHours(10) }), t.token);
  radar = (await rpc('class_radar', { p_class: k1.id }, t.token)).json;
  const gr = row(radar, ag, g);
  ok(gr && gr.color === 'red' && gr.members.split('، ').length === 3, 'group mode: one radar row per group with its members');
  ok(err(await rpc('extend_deadline', { p_assignment: ag, p_due: inHours(48), p_student: s1.id }, t.token)).includes('AWJ_INVALID_TARGET'), 'group assignments are extended per group');
  ok((await rpc('extend_deadline', { p_assignment: ag, p_due: inHours(48), p_group: g }, t.token)).status === 200 &&
     await visible(`deadline_extensions?select=id&assignment_id=eq.${ag}`, s2.token) === 1, 'group extension: every member sees it');
  ok((await rpc('remind_owner', { p_assignment: ag, p_group: g }, t.token)).json === 3 && await visible(`notifications?select=id&assignment_id=eq.${ag}&kind=eq.reminder`, s1.token) === 1, 'reminding a group notifies each member');

  // --- disabled student disappears from the radar
  await rpc('set_user_disabled', { p_id: s3.id, p_disabled: true }, A.token);
  radar = (await rpc('class_radar', { p_class: k1.id }, t.token)).json;
  ok(!radar.rows.some((r) => r.owner_student === s3.id) && await visible('notifications?select=id', s3.token) === 0, 'disabled student: not on the radar and sees no notifications');
  console.log(`  info: tag ${tag}`);
} finally {
  await finish('radar');
}
