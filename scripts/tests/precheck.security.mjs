// Live checks for the pre-submit check (milestone 8, migration 014): checklist kinds in save_assignment,
// precheck_submission (access, items, nothing written), check_report saved by submit_assignment
// (confirmations, unreadable files, QR keeps confirmations), activities, internals not callable.
// Run: node tests/precheck.security.mjs   (full suite: pnpm --filter @workspace/scripts run rls-test)
import { randomUUID, createHash } from 'node:crypto';
import { tag, ok, failed, rest, rpc, service, signin, D, newSchool, newMember, storageUpload, finish } from './lib.mjs';

const inHours = (h) => new Date(Date.now() + h * 3600e3).toISOString();
const err = (r) => (typeof r.json === 'object' && r.json?.message) || '';
const sha = (s) => createHash('sha256').update(s).digest('hex');
const save = (id, cls, data, token, publish = true) => rpc('save_assignment', { p_id: id, p_class: cls, p_data: data, p_publish: publish }, token);
const data = (over = {}) => ({
  title: 'واجب الفحص',
  due_at: inHours(24 * 3),
  allow_late: false,
  submission_mode: 'individual',
  tasks: [
    { letter: 'A', criteria: [{ level: 'P', code: 'A.P1', description: 'Cook the dish' }] },
    { letter: 'B', criteria: [{ level: 'P', code: 'B.P1', description: 'Plate the dish' }] },
  ],
  questions: ['ماذا تعلمت؟'],
  checklist: [],
  ...over,
});
async function upload(student, assignment, ext, type) {
  const body = `file ${randomUUID()}`;
  const path = `${student.id}/${assignment}/${randomUUID()}.${ext}`;
  await storageUpload('submission-files', path, student.token, body, type);
  return { path, sha256: sha(body) };
}
const item = (rep, k, extra = {}) => rep.items.find((i) => i.k === k && Object.entries(extra).every(([x, v]) => i[x] === v));

try {
  // ------------------------------------------------ internals
  for (const [fn, args] of [
    ['check_report', { p_assignment: randomUUID(), p_files: [], p_answers: [], p_confirmed: [], p_late: false }],
    ['refresh_check_report', { p_submission: randomUUID(), p_confirmed: [] }],
    ['word_count', { p_text: 'a b' }],
  ]) ok(failed(await rpc(fn, args)), `internal ${fn} is not callable by anon`);
  ok(failed(await rpc('precheck_submission', { p_assignment: randomUUID(), p_files: [] })), 'precheck_submission: anon blocked');

  // ------------------------------------------------ setup
  const A = await newSchool('pcA');
  const t = await newMember('pct', A.school, A.token, 'teacher');
  const s1 = await newMember('pcs1', A.school, A.token, 'student');
  const s2 = await newMember('pcs2', A.school, A.token, 'student'); // other class
  const k1 = (await rpc('create_class', { p_name: 'صف الفحص' }, t.token)).json;
  const k2 = (await rpc('create_class', { p_name: 'صف آخر' }, t.token)).json;
  await rpc('join_class', { p_code: k1.code }, s1.token);
  await rpc('join_class', { p_code: k2.code }, s2.token);

  // ------------------------------------------------ save_assignment: checklist kinds
  const a1 = randomUUID();
  const checks = [
    'كتبت اسمي على كل ملف', // legacy string → confirm
    { kind: 'confirm', text: 'أضفت صورة الطبق النهائي' },
    { kind: 'file_type', value: 'pdf' },
    { kind: 'min_files', value: '3' },
    { kind: 'min_words', value: '10' },
  ];
  ok((await save(a1, k1.id, data({ checklist: checks }), t.token)).status === 200, 'save_assignment: legacy strings + typed conditions accepted');
  const saved = (await rest(`checklist_items?select=position,kind,value,text&assignment_id=eq.${a1}&order=position`, s1.token)).json;
  ok(saved.length === 5 && saved[0].kind === 'confirm' && saved[0].value === null && saved[1].text === 'أضفت صورة الطبق النهائي'
     && saved[2].kind === 'file_type' && saved[2].value === 'pdf' && saved[2].text === 'ملف PDF واحد على الأقل'
     && saved[3].value === '3' && saved[4].kind === 'min_words',
     'checklist_items: kind/value stored; server writes the text of typed conditions; student can read them');
  for (const [bad, label] of [
    [{ kind: 'min_files', value: '0' }, 'min_files 0'],
    [{ kind: 'min_files', value: '31' }, 'min_files 31'],
    [{ kind: 'min_words', value: 'abc' }, 'min_words not a number'],
    [{ kind: 'file_type', value: 'exe' }, 'file_type exe'],
    [{ kind: 'file_type' }, 'file_type without value'],
    [{ kind: 'nope', value: '1' }, 'unknown kind'],
    [{ kind: 'confirm', text: 'x' }, 'confirm text too short'],
    [42, 'a number'],
  ]) ok(err(await save(a1, k1.id, data({ checklist: [bad] }), t.token)).includes('AWJ_INVALID_CHECK'), `save_assignment: ${label} → AWJ_INVALID_CHECK`);
  ok((await rest(`checklist_items?select=position&assignment_id=eq.${a1}`, t.token)).json.length === 5, 'a rejected save leaves the conditions unchanged');
  ok(failed(await rest('checklist_items', t.token, { method: 'POST', body: JSON.stringify({ assignment_id: a1, position: 9, text: 'x', kind: 'confirm' }) })),
     'checklist_items: no direct insert');

  const tasks = (await rest(`tasks?select=id,letter&assignment_id=eq.${a1}&order=letter`, s1.token)).json;
  const [tA, tB] = tasks;
  const qid = (await rest(`understanding_questions?select=id&assignment_id=eq.${a1}`, s1.token)).json[0].id;

  // ------------------------------------------------ precheck_submission
  const img = await upload(s1, a1, 'png', 'image/png');
  const f1 = { task_id: tA.id, path: img.path, file_name: 'dish.png', sha256: img.sha256 };
  let r = await rpc('precheck_submission', { p_assignment: a1, p_files: [f1], p_answers: [{ question_id: qid, answer: 'قصير' }] }, s1.token);
  ok(r.status === 200 && r.json.ok === false && r.json.late === false && r.json.due_at, 'precheck: returns a report with due_at/late');
  ok(item(r.json, 'task', { letter: 'A' })?.ok === true && item(r.json, 'task', { letter: 'B' })?.ok === false, 'precheck: Task B without a file → ⚠️');
  ok(item(r.json, 'answer', { position: 1 })?.ok === false && item(r.json, 'answer', { position: 1 }).words === 1, 'precheck: a 1-word answer → ⚠️ (short)');
  ok(item(r.json, 'rule', { position: 1 })?.ok === false && item(r.json, 'rule', { position: 2 })?.ok === false, 'precheck: confirm items come back unticked');
  ok(item(r.json, 'rule', { position: 3 })?.ok === false && item(r.json, 'rule', { position: 4 }).actual === 1, 'precheck: no PDF → ⚠️; 1 of 3 files');
  ok(item(r.json, 'due')?.ok === true && item(r.json, 'files')?.ok === true, 'precheck: deadline ok; files open');
  ok((await service(`submissions?select=id&assignment_id=eq.${a1}`)).length === 0, 'precheck: nothing is written');

  ok(err(await rpc('precheck_submission', { p_assignment: a1, p_files: [f1] }, s2.token)).includes('AWJ_FORBIDDEN'), 'precheck: student of another class → AWJ_FORBIDDEN');
  ok(err(await rpc('precheck_submission', { p_assignment: a1, p_files: [f1] }, t.token)).length > 0, 'precheck: the teacher (not a student of the class) is refused');
  const otherPath = `${s2.id}/${a1}/${randomUUID()}.png`;
  ok(err(await rpc('precheck_submission', { p_assignment: a1, p_files: [{ ...f1, path: otherPath }] }, s1.token)).includes('AWJ_INVALID_FILE'),
     "precheck: another student's path → AWJ_INVALID_FILE");
  ok(err(await rpc('precheck_submission', { p_assignment: a1, p_files: [{ ...f1, task_id: randomUUID() }] }, s1.token)).includes('AWJ_INVALID_TASK'),
     'precheck: foreign task → AWJ_INVALID_TASK');

  // all green: PDF with ≥10 words, 3 files, answer ≥5 words
  const pdf = await upload(s1, a1, 'pdf', 'application/pdf');
  const img2 = await upload(s1, a1, 'png', 'image/png');
  const words = 'هذه قائمة الطعام المسعرة لثلاثة أطباق مع تكلفة كل طبق بالتفصيل';
  const files = [f1, { task_id: tB.id, path: pdf.path, file_name: 'menu.pdf', sha256: pdf.sha256, extracted_text: words },
                 { task_id: tB.id, path: img2.path, file_name: 'plate.png', sha256: img2.sha256 }];
  const goodAnswer = [{ question_id: qid, answer: 'تعلمت كيف أقدّم الطبق بشكل جميل' }];
  r = await rpc('precheck_submission', { p_assignment: a1, p_files: files, p_answers: goodAnswer }, s1.token);
  ok(r.json.items.filter((i) => !i.ok).every((i) => i.k === 'rule' && i.type === 'confirm'), 'precheck: everything ✅ except the confirm items');
  ok(item(r.json, 'rule', { position: 5 }).actual === 11, 'precheck: min_words counts the PDF text (11 words)');

  // ------------------------------------------------ file kinds: image, PDF, Word, PowerPoint, video
  const aKinds = randomUUID();
  const kinds = ['image', 'pdf', 'word', 'powerpoint', 'video'];
  ok((await save(aKinds, k1.id, data({
    title: 'أنواع الملفات',
    questions: [],
    checklist: kinds.map((value) => ({ kind: 'file_type', value })),
  }), t.token)).status === 200, 'setup: file-type checks for every supported kind');
  const kindTask = (await rest(`tasks?select=id&assignment_id=eq.${aKinds}`, s1.token)).json[0].id;
  const typeFixtures = [
    ['png', 'image/png'],
    ['pdf', 'application/pdf'],
    ['docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
    ['pptx', 'application/vnd.openxmlformats-officedocument.presentationml.presentation'],
    ['mp4', 'video/mp4'],
  ];
  const kindFiles = [];
  for (const [ext, mime] of typeFixtures) {
    const uploaded = await upload(s1, aKinds, ext, mime);
    kindFiles.push({ task_id: kindTask, path: uploaded.path, file_name: `file.${ext}`, sha256: uploaded.sha256 });
  }
  r = await rpc('precheck_submission', { p_assignment: aKinds, p_files: kindFiles, p_answers: [] }, s1.token);
  ok(r.status === 200 && kinds.every((kind, index) => item(r.json, 'rule', { position: index + 1 })?.ok),
    'precheck: image, PDF, Word, PowerPoint and video MIME kinds are recognized');

  // ------------------------------------------------ submit_assignment saves the report
  r = await rpc('submit_assignment', { p_declared: true, p_assignment: a1, p_files: files, p_answers: goodAnswer, p_confirmed: [1, 2] }, s1.token);
  ok(r.json?.version === 1, 'submit: v1 with p_confirmed');
  let v = (await rpc('assignment_submissions', { p_assignment: a1 }, t.token)).json.find((x) => x.version === 1);
  ok(v.check_report?.ok === true && JSON.stringify(v.check_report.confirmed) === '[1,2]', 'v1: check_report ok, confirmations [1,2] (teacher sees it)');

  // v2: drop a confirmation + a broken PDF (unreadable) → ⚠️ saved
  const bad = await upload(s1, a1, 'pdf', 'application/pdf');
  r = await rpc('submit_assignment', { p_declared: true,
    p_assignment: a1,
    p_files: [...files, { task_id: tB.id, path: bad.path, file_name: 'broken.pdf', sha256: bad.sha256, unreadable: true }],
    p_answers: goodAnswer, p_confirmed: [1],
  }, s1.token);
  v = (await rpc('assignment_submissions', { p_assignment: a1 }, s1.token)).json.find((x) => x.version === 2);
  ok(v.check_report?.ok === false && item(v.check_report, 'rule', { position: 2 }).ok === false
     && JSON.stringify(item(v.check_report, 'files').broken) === '["broken.pdf"]', 'v2: missing confirmation + "broken.pdf لا يُفتح" saved in check_report');
  ok((await service(`submission_files?select=unreadable&path=eq.${encodeURIComponent(bad.path)}`))[0]?.unreadable === true, 'v2: submission_files.unreadable stored');

  // v3: same files reused without flags → the unreadable flag is carried; p_confirmed omitted → v2's confirmations kept
  r = await rpc('submit_assignment', { p_declared: true,
    p_assignment: a1,
    p_files: [...files.map(({ extracted_text, ...f }) => f), { task_id: tB.id, path: bad.path, file_name: 'broken.pdf', sha256: bad.sha256 }],
    p_answers: goodAnswer,
  }, s1.token);
  v = (await rpc('assignment_submissions', { p_assignment: a1 }, s1.token)).json.find((x) => x.version === 3);
  ok(item(v.check_report, 'files').ok === false && item(v.check_report, 'rule', { position: 5 }).actual === 11,
     'v3: reused files keep their unreadable flag and extracted text');
  ok(JSON.stringify(v.check_report.confirmed) === '[1]', 'v3: without p_confirmed (QR path) the previous confirmations are kept');

  // QR (submit_by_qr → submit_assignment with 3 args) still works and keeps the confirmations
  const tok = (await rest(`tasks?select=qr_token&id=eq.${tA.id}`, s1.token)).json[0].qr_token;
  const ph = await upload(s1, a1, 'png', 'image/png');
  r = await rpc('submit_by_qr', { p_declared: true, p_token: tok, p_task: tA.id, p_files: [ph] }, s1.token);
  ok(r.json?.version === 4, 'submit_by_qr: v4 still works');
  v = (await rpc('assignment_submissions', { p_assignment: a1 }, s1.token)).json.find((x) => x.version === 4);
  ok(v.check_report && JSON.stringify(v.check_report.confirmed) === '[1]', 'v4 (QR): report saved, confirmations kept');

  // ------------------------------------------------ activities: same precheck, without storing official check reports
  const act = randomUUID();
  ok((await rpc('save_activity', { p_id: act, p_class: k1.id, p_title: 'نشاط', p_description: null, p_due: inHours(6) }, t.token)).status === 200, 'setup: activity');
  const actTask = (await rest(`tasks?select=id&assignment_id=eq.${act}`, s1.token)).json[0].id;
  const aph = await upload(s1, act, 'png', 'image/png');
  r = await rpc('precheck_submission', { p_assignment: act, p_files: [{ task_id: actTask, path: aph.path, file_name: 'x.png' }] }, s1.token);
  ok(r.status === 200 && r.json.ok === true && item(r.json, 'task', { letter: 'A' })?.ok,
    'precheck: an enrolled student can check a class activity');
  r = await rpc('submit_assignment', { p_declared: true, p_assignment: act, p_files: [{ task_id: actTask, path: aph.path, file_name: 'x.png', sha256: aph.sha256 }] }, s1.token);
  v = (await rpc('assignment_submissions', { p_assignment: act }, s1.token)).json[0];
  ok(r.status === 200 && v.check_report === null, 'activity submission: no official check_report is stored');
  ok(err(await save(act, k1.id, data({ checklist: [{ kind: 'file_type', value: 'pdf' }] }), t.token)).length > 0, 'activity: conditions cannot be added through save_assignment');

  // ------------------------------------------------ late: ⚠️ deadline in the report
  const a2 = randomUUID();
  await save(a2, k1.id, data({ title: 'متأخر', allow_late: true, questions: [] }), t.token);
  await service(`assignments?id=eq.${a2}`, { method: 'PATCH', body: JSON.stringify({ due_at: inHours(-2) }) });
  const t2 = (await rest(`tasks?select=id&assignment_id=eq.${a2}&order=letter`, s1.token)).json;
  const lp = await upload(s1, a2, 'png', 'image/png');
  r = await rpc('precheck_submission', { p_assignment: a2, p_files: [{ task_id: t2[0].id, path: lp.path, file_name: 'l.png' }] }, s1.token);
  ok(r.json?.late === true && item(r.json, 'due').ok === false, 'precheck: past deadline (late allowed) → ⚠️ "سيُعلَّم متأخراً"');

  // ------------------------------------------------ demo
  const rana = await signin(`rana.demo@${D}`, 'awj-demo-2026');
  const demoA = (await rest('assignments?select=id,checklist_items(position,kind,value,text)&submission_mode=eq.individual&kind=eq.official', rana.token)).json[0];
  const ck = demoA.checklist_items.sort((x, y) => x.position - y.position);
  ok(ck.length === 4 && ck[2].text === 'أضفت صورة الطبق النهائي' && ck[3].kind === 'file_type' && ck[3].value === 'pdf', 'demo: individual assignment has the 2 new conditions');
  const demoSubs = (await rpc('assignment_submissions', { p_assignment: demoA.id }, rana.token)).json.filter((x) => x.is_latest);
  ok(demoSubs.length > 0 && demoSubs.every((x) => x.check_report), 'demo: every latest submission has a saved report');
  ok(demoSubs.some((x) => x.check_report.ok) && demoSubs.some((x) => !x.check_report.ok), 'demo: a mix of clean reports and ⚠️');
  void tag;
} finally {
  await finish('precheck');
}
