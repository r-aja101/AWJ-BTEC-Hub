// Live security checks for versioned submissions (milestone 4) and editing published assignments.
// Run all: pnpm --filter @workspace/scripts run rls-test
import { randomUUID, createHash } from 'node:crypto';
import { tag, ok, failed, rest, rpc, visible, service, newSchool, newMember, storageUpload, storageDownload, finish, URL_, ANON } from './lib.mjs';

const BUCKET = 'submission-files';
const PDF = 'application/pdf';
const inDays = (d) => new Date(Date.now() + d * 86400e3).toISOString();
const err = (r) => (typeof r.json === 'object' && r.json?.message) || '';
const sha = (s) => createHash('sha256').update(s).digest('hex');
const save = (id, cls, data, publish, token) => rpc('save_assignment', { p_id: id, p_class: cls, p_data: data, p_publish: publish }, token);
const submit = (a, files, answers, token) => rpc('submit_assignment', { p_declared: true, p_assignment: a, p_files: files, p_answers: answers }, token);
const base = (over = {}) => ({
  title: 'واجب التسليم',
  due_at: inDays(7),
  allow_late: false,
  submission_mode: 'individual',
  tasks: [
    { letter: 'A', title: 'الأولى', criteria: [{ level: 'P', code: 'A.P1', description: 'Describe the system' }, { level: 'M', code: 'A.M1', description: 'Explain the system' }] },
    { letter: 'B', title: 'الثانية', criteria: [{ level: 'D', code: 'B.D1', description: 'Evaluate the system' }] },
  ],
  questions: ['لماذا؟'],
  checklist: [],
  ...over,
});
const structure = async (id, token) => {
  const a = (await rest(`assignments?select=id,tasks(id,letter,title,criteria(id,code,level,description,position)),understanding_questions(id,position)&id=eq.${id}`, token)).json[0];
  a.tasks.sort((x, y) => x.letter.localeCompare(y.letter));
  for (const t of a.tasks) t.criteria.sort((x, y) => x.position - y.position);
  return a;
};
/** Edit payload that keeps ids (like the editor does). */
const editPayload = (a, mutate = (x) => x) => base({
  tasks: mutate(a.tasks.map((t) => ({ id: t.id, letter: t.letter, title: t.title, criteria: t.criteria.map((c) => ({ id: c.id, level: c.level, code: c.code, description: c.description })) }))),
});
async function up(student, assignment, name, body = `file ${name}`, type = PDF) {
  const path = `${student.id}/${assignment}/${name}`;
  const r = await storageUpload(BUCKET, path, student.token, body, type);
  return { path, status: r.status, sha: sha(body) };
}
const file = (task, u, extra = {}) => ({ task_id: task, path: u.path, file_name: 'تقرير.pdf', sha256: u.sha, ...extra });
async function storageDelete(path, token) {
  const r = await fetch(`${URL_}/storage/v1/object/${BUCKET}/${path}`, { method: 'DELETE', headers: { apikey: ANON, Authorization: `Bearer ${token}` } });
  await r.text();
  return r.status;
}

try {
  // --- setup
  const A = await newSchool('sA'), B = await newSchool('sB');
  const t = await newMember('sta', A.school, A.token, 'teacher');
  const t2 = await newMember('sta2', A.school, A.token, 'teacher');
  const s1 = await newMember('ss1', A.school, A.token, 'student');
  const s2 = await newMember('ss2', A.school, A.token, 'student');
  const s3 = await newMember('ss3', A.school, A.token, 'student');
  const s4 = await newMember('ss4', A.school, A.token, 'student');
  const tB = await newMember('stb', B.school, B.token, 'teacher');
  const k1 = (await rpc('create_class', { p_name: 'صف التسليم' }, t.token)).json;
  const k1b = (await rpc('create_class', { p_name: 'صف ثان' }, t.token)).json;
  const k2 = (await rpc('create_class', { p_name: 'صف آخر' }, t2.token)).json;
  for (const s of [s1, s2, s3]) await rpc('join_class', { p_code: k1.code }, s.token);
  await rpc('join_class', { p_code: k2.code }, s4.token);

  const ind = randomUUID();
  ok((await save(ind, k1.id, base(), true, t.token)).status === 200, 'setup: individual assignment published');
  const S = await structure(ind, t.token);
  const [tA, tBk] = S.tasks;
  const q1 = S.understanding_questions[0].id;
  const answers = [{ question_id: q1, answer: 'لأن التصميم أبسط' }];
  const draft = randomUUID();
  await save(draft, k1.id, { title: 'مسودة' }, false, t.token);

  // --- uploads
  const u1 = await up(s1, ind, 'a.pdf');
  ok(u1.status === 200, 'student uploads into own folder for a published assignment of their class');
  ok((await storageUpload(BUCKET, `${s2.id}/${ind}/x.pdf`, s1.token, 'x', PDF)).status >= 400, 'student cannot upload into a classmate folder');
  ok((await up(s4, ind, 'x.pdf')).status >= 400 && (await up(s1, draft, 'x.pdf')).status >= 400, 'no upload for another class or a draft');
  ok((await storageUpload(BUCKET, `${t.id}/${ind}/x.pdf`, t.token, 'x', PDF)).status >= 400 && (await storageUpload(BUCKET, `${s1.id}/${ind}/y.pdf`, undefined, 'x', PDF)).status >= 400, 'teacher and anon cannot upload submission files');
  ok((await up(s1, ind, 'bad.txt', 'plain', 'text/plain')).status >= 400, 'file types outside the allowed list are rejected');

  // --- submit validation
  ok(err(await submit(ind, [], answers, s1.token)).includes('AWJ_NO_FILES'), 'submitting without files is rejected');
  ok(err(await submit(ind, [file(tA.id, u1)], [{ question_id: q1, answer: 'x'.repeat(3001) }], s1.token)).includes('AWJ_ANSWER_TOO_LONG:1'), 'over-long answers are rejected');
  const u2 = await up(s2, ind, 'b.pdf');
  ok(err(await submit(ind, [file(tA.id, u2)], answers, s1.token)).includes('AWJ_INVALID_FILE'), "cannot submit a classmate's file");
  ok(err(await submit(ind, [file(tA.id, { path: `${s1.id}/${ind}/missing.pdf`, sha: u1.sha })], answers, s1.token)).includes('AWJ_INVALID_FILE'), 'file must exist in storage');
  ok(err(await submit(ind, [file(tA.id, u1, { sha256: 'nope' })], answers, s1.token)).includes('AWJ_INVALID_FILE'), 'sha256 must be valid');
  const other = randomUUID();
  await save(other, k1.id, base({ title: 'واجب آخر' }), true, t.token);
  const otherTask = (await structure(other, t.token)).tasks[0].id;
  ok(err(await submit(ind, [file(otherTask, u1)], answers, s1.token)).includes('AWJ_INVALID_TASK'), 'task must belong to the assignment');
  const big = await up(s1, ind, 'big.png', Buffer.alloc(10 * 1024 * 1024 + 10), 'image/png');
  ok(big.status === 200 && err(await submit(ind, [file(tA.id, big)], answers, s1.token)).includes('AWJ_FILE_TOO_LARGE'), 'non-video files over 10MB are rejected');
  ok(failed(await submit(ind, [file(tA.id, u1)], answers, s4.token)) && failed(await submit(ind, [file(tA.id, u1)], answers, t.token)) &&
     failed(await submit(ind, [file(tA.id, u1)], answers)) && failed(await submit(draft, [file(tA.id, u1)], answers, s1.token)), 'other class student, teacher, anon cannot submit; no submitting to drafts');
  ok(failed(await rest('submissions', s1.token, { method: 'POST', body: JSON.stringify({ assignment_id: ind, submitted_by: s1.id, owner_student: s1.id, version: 9 }) })), 'no direct inserts into submissions');

  // --- versions
  const v1 = await submit(ind, [file(tA.id, u1, { extracted_text: 'نص مستخرج من الملف' })], answers, s1.token);
  ok(v1.status === 200 && v1.json.version === 1 && v1.json.is_late === false, 'student submits: version 1, on time');
  const u1b = await up(s1, ind, 'c.pdf');
  const v2 = await submit(ind, [file(tA.id, u1), file(tBk.id, u1b)], answers, s1.token);
  ok(v2.json?.version === 2, 'second submit becomes version 2 (re-using a file from v1 is allowed)');
  const rows = (await rest(`submissions?select=version,is_latest&assignment_id=eq.${ind}&order=version`, t.token)).json;
  ok(rows.length === 2 && rows[0].is_latest === false && rows[1].is_latest === true, 'only the newest version is marked latest');
  ok((await rest(`submission_files?select=extracted_text&submission_id=eq.${v1.json.id}`, t.token)).json[0]?.extracted_text === 'نص مستخرج من الملف', 'extracted text is stored');
  const hist = (await rpc('assignment_submissions', { p_assignment: ind }, s1.token)).json;
  ok(hist.length === 2 && hist[0].version === 2 && hist[0].submitter_name === 'مستخدم ss1' && hist[0].files.length === 2 && hist[0].answers[0].answer === 'لأن التصميم أبسط', 'student history: newest first with files, answers and name');

  // --- who sees what
  ok(await visible(`submissions?select=id&assignment_id=eq.${ind}`, s2.token) === 0 && (await rpc('assignment_submissions', { p_assignment: ind }, s2.token)).json.length === 0 &&
     await visible(`submission_files?select=id&submission_id=eq.${v1.json.id}`, s2.token) === 0, 'classmate does not see an individual submission');
  ok((await rpc('assignment_submissions', { p_assignment: ind }, t.token)).json.length === 2, 'class teacher sees all versions');
  ok(await visible('submissions?select=id', t2.token) === 0 && await visible('submissions?select=id', tB.token) === 0 && await visible('submissions?select=id', A.token) === 0 &&
     await visible('submissions?select=id', s4.token) === 0 && await visible('submissions?select=id') === 0 && await visible('submission_files?select=id') === 0, 'other teachers, coordinator, other class and anon see nothing');
  ok((await storageDownload(BUCKET, u1.path, t.token)).status === 200 && (await storageDownload(BUCKET, u1.path, s1.token)).status === 200, 'teacher and owner can open the submitted file');
  ok((await storageDownload(BUCKET, u1.path, s2.token)).status >= 400 && (await storageDownload(BUCKET, u1.path, t2.token)).status >= 400 && (await storageDownload(BUCKET, u1.path)).status >= 400, 'classmate, other teacher and anon cannot open it');
  await storageDelete(u1.path, s1.token);
  ok((await storageDownload(BUCKET, u1.path, t.token)).status === 200, 'a submitted file cannot be deleted by the student');
  const tmp = await up(s1, ind, 'tmp.pdf');
  await storageDelete(tmp.path, s1.token);
  ok((await storageDownload(BUCKET, tmp.path, s1.token)).status >= 400, 'an uploaded file can be removed before submitting');

  // --- deadline
  const late = randomUUID();
  await save(late, k1.id, base({ title: 'واجب متأخر', questions: [] }), true, t.token);
  const lateTask = (await structure(late, t.token)).tasks[0].id;
  await service(`assignments?id=eq.${late}`, { method: 'PATCH', body: JSON.stringify({ due_at: inDays(-1) }) });
  const ul = await up(s1, late, 'l.pdf');
  ok(err(await submit(late, [file(lateTask, ul)], [], s1.token)).includes('AWJ_DEADLINE_PASSED'), 'submitting after the deadline is locked');
  await service(`assignments?id=eq.${late}`, { method: 'PATCH', body: JSON.stringify({ allow_late: true }) });
  const lr = await submit(late, [file(lateTask, ul)], [], s1.token);
  ok(lr.status === 200 && lr.json.is_late === true, 'with "allow late" the submission is accepted and flagged late');
  const lateS = await structure(late, t.token);
  ok((await save(late, k1.id, { ...editPayload(lateS), title: 'واجب متأخر', questions: [], allow_late: true, due_at: (await rest(`assignments?select=due_at&id=eq.${late}`, t.token)).json[0].due_at }, false, t.token)).status === 200,
     'teacher can edit a published assignment whose (unchanged) deadline has passed');

  // --- groups
  await rpc('auto_group', { p_class: k1.id, p_count: 2 }, t.token);
  const gs = (await rest(`groups?select=id,position&class_id=eq.${k1.id}&order=position`, t.token)).json;
  await rpc('move_student', { p_class: k1.id, p_student: s1.id, p_group: gs[0].id }, t.token);
  await rpc('move_student', { p_class: k1.id, p_student: s2.id, p_group: gs[0].id }, t.token);
  await rpc('move_student', { p_class: k1.id, p_student: s3.id, p_group: gs[1].id }, t.token);
  const grp = randomUUID();
  await save(grp, k1.id, base({ title: 'واجب جماعي', submission_mode: 'group', questions: [] }), true, t.token);
  const gTask = (await structure(grp, t.token)).tasks[0].id;
  const ug1 = await up(s1, grp, 'g1.pdf');
  const g1 = await submit(grp, [file(gTask, ug1)], [], s1.token);
  ok(g1.status === 200 && g1.json.version === 1, 'a group member submits for the group');
  const seenByS2 = (await rpc('assignment_submissions', { p_assignment: grp }, s2.token)).json;
  ok(seenByS2.length === 1 && seenByS2[0].submitter_name === 'مستخدم ss1' && (await storageDownload(BUCKET, ug1.path, s2.token)).status === 200, "the whole group sees it with the submitter's name and can open the file");
  ok((await rpc('assignment_submissions', { p_assignment: grp }, s3.token)).json.length === 0 && (await storageDownload(BUCKET, ug1.path, s3.token)).status >= 400, 'another group sees nothing');
  const g2 = await submit(grp, [file(gTask, ug1)], [], s2.token);
  ok(g2.json?.version === 2, "another member submits version 2 (re-using the group's earlier file)");
  ok(err(await submit(ind, [file(tA.id, ug1)], answers, s2.token)).includes('AWJ_INVALID_FILE'), "a group file cannot be reused in another assignment");
  const ug3 = await up(s3, grp, 'g3.pdf');
  ok((await submit(grp, [file(gTask, ug3)], [], s3.token)).json?.version === 1, 'the other group has its own version count');
  await rpc('move_student', { p_class: k1.id, p_student: s3.id, p_group: null }, t.token);
  ok(err(await submit(grp, [file(gTask, ug3)], [], s3.token)).includes('AWJ_NO_GROUP'), 'a student without a group cannot submit a group assignment');
  ok(err(await rpc('auto_group', { p_class: k1.id, p_count: 3 }, t.token)).includes('AWJ_GROUP_SUBMISSIONS'), 're-distribution is blocked once a group has submitted');

  // --- editing a published assignment after submissions
  const E = await structure(ind, t.token);
  const edited = editPayload(E, (ts) => {
    ts[0].criteria[0].description = 'Describe the whole system in detail';
    ts[0].criteria.push({ level: 'D', code: 'A.D1', description: 'Evaluate the choices' });
    ts[1].title = 'عنوان جديد';
    return ts;
  });
  ok((await save(ind, k1.id, { ...edited, due_at: inDays(10) }, false, t.token)).status === 200, 'after submissions: text, titles, deadline edits and new criteria are allowed');
  const E2 = await structure(ind, t.token);
  ok(E2.tasks[0].id === E.tasks[0].id && E2.tasks[0].criteria[0].id === E.tasks[0].criteria[0].id && E2.tasks[0].criteria.length === 3 &&
     E2.tasks[0].criteria[0].description === 'Describe the whole system in detail', 'tasks and criteria keep their ids across edits');
  ok(err(await save(ind, k1.id, editPayload(E2, (ts) => { ts[0].criteria.splice(1, 1); return ts; }), false, t.token)).includes('AWJ_CRITERION_HAS_SUBMISSIONS:A.M1'), 'deleting a criterion is blocked after submissions');
  ok(err(await save(ind, k1.id, editPayload(E2, (ts) => ts.slice(0, 1)), false, t.token)).includes('AWJ_TASK_HAS_SUBMISSIONS:B'), 'deleting a task is blocked after submissions');
  ok(err(await save(ind, k1.id, editPayload(E2, (ts) => { ts[0].criteria[0].level = 'M'; return ts; }), false, t.token)).includes('AWJ_LOCKED_LEVEL'), 'changing a criterion level is blocked after submissions');
  ok(err(await save(ind, k1.id, { ...editPayload(E2), submission_mode: 'group' }, false, t.token)).includes('AWJ_LOCKED_MODE') &&
     err(await save(ind, k1b.id, editPayload(E2), false, t.token)).includes('AWJ_LOCKED_CLASS'), 'mode and class are locked after submissions');
  ok((await structure(ind, t.token)).tasks[0].criteria.length === 3, 'blocked edits change nothing');
  const O = await structure(other, t.token);
  ok((await save(other, k1.id, editPayload(O, (ts) => { ts[0].criteria.splice(0, 1); return ts.slice(0, 1); }), false, t.token)).status === 200 &&
     (await structure(other, t.token)).tasks.length === 1, 'before any submission everything can be edited, including deletions');
  ok(err(await save(ind, k1.id, editPayload(E2, (ts) => { ts[0].criteria[0].id = O.tasks[0].criteria[1].id; return ts; }), false, t.token)).includes('AWJ_INVALID_CRITERION'), "cannot hijack another assignment's criterion id");

  // --- disabled student
  await rpc('set_user_disabled', { p_id: s1.id, p_disabled: true }, A.token);
  const u9 = await up(s1, ind, 'z.pdf');
  ok(u9.status >= 400 && failed(await submit(ind, [file(tA.id, u1)], answers, s1.token)) && await visible('submissions?select=id', s1.token) === 0, 'disabled student cannot upload, submit or see submissions');
  ok(failed(await rpc('can_see_submission', { p_submission: v1.json.id })) && failed(await rpc('assignment_submissions', { p_assignment: ind })), 'anon cannot call submission functions');
  console.log(`  info: tag ${tag}`);
} finally {
  await finish('submissions');
}
