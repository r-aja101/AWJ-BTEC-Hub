// Live security checks for assignments (milestone 3): drafts, publishing rules, visibility, files.
// Run all: pnpm --filter @workspace/scripts run rls-test
import { randomUUID } from 'node:crypto';
import { tag, ok, failed, rest, rpc, visible, newSchool, newMember, storageUpload, storageDownload, finish } from './lib.mjs';

const BUCKET = 'assignment-files';
const inDays = (d) => new Date(Date.now() + d * 86400e3).toISOString();
const err = (r) => (typeof r.json === 'object' && r.json?.message) || '';
const sample = (over = {}) => ({
  title: 'واجب الوحدة الرابعة',
  due_at: inDays(7),
  allow_late: false,
  submission_mode: 'individual',
  tasks: [
    { letter: 'A', title: 'المهمة الأولى', criteria: [
      { level: 'P', code: 'A.P1', description: 'Describe the network types', verb: 'describe' },
      { level: 'M', code: 'A.M1', description: 'يشرح أنواع الشبكات', verb: 'explain' },
    ] },
    { letter: 'B', title: null, criteria: [{ level: 'D', code: 'B.D1', description: 'Evaluate the design', verb: 'evaluate' }] },
  ],
  questions: ['لماذا اخترت هذا التصميم؟'],
  checklist: ['أرفق صورة للمخطط'],
  ...over,
});
const nested = 'assignments?select=id,status,title,tasks(letter,criteria(code,level,verb)),understanding_questions(question),checklist_items(text)';

try {
  // --- setup
  const A = await newSchool('aA'), B = await newSchool('aB');
  const tA = await newMember('ata', A.school, A.token, 'teacher');
  const tA2 = await newMember('ata2', A.school, A.token, 'teacher');
  const s1 = await newMember('as1', A.school, A.token, 'student');
  const s2 = await newMember('as2', A.school, A.token, 'student');
  const pend = await newMember('apend', A.school, A.token, null);
  const tB = await newMember('atb', B.school, B.token, 'teacher');
  const k1 = (await rpc('create_class', { p_name: 'صف الواجبات' }, tA.token)).json;
  const k2 = (await rpc('create_class', { p_name: 'صف آخر' }, tA2.token)).json;
  await rpc('join_class', { p_code: k1.code }, s1.token);
  await rpc('join_class', { p_code: k2.code }, s2.token);

  // --- drafts
  const d1 = randomUUID();
  const save = (id, cls, data, publish, token) => rpc('save_assignment', { p_id: id, p_class: cls, p_data: data, p_publish: publish }, token);
  const r1 = await save(d1, k1.id, { title: 'مسودة', tasks: [{ letter: 'A', title: null, criteria: [] }] }, false, tA.token);
  ok(r1.status === 200 && r1.json === d1, 'teacher saves a draft with only a title');
  ok(failed(await save(randomUUID(), k1.id, { title: '' }, false, tA.token)) && err(await save(randomUUID(), k1.id, { title: 'x' }, false, tA.token)).includes('AWJ_INVALID_TITLE'), 'draft without a title is rejected');
  ok((await save(d1, k1.id, sample({ due_at: null }), false, tA.token)).status === 200, 'teacher updates the draft (tasks, criteria, questions, checklist)');
  const back = (await rest(`${nested}&id=eq.${d1}`, tA.token)).json[0];
  ok(back.status === 'draft' && back.tasks.length === 2 && back.tasks.flatMap((t) => t.criteria).length === 3 && back.understanding_questions.length === 1 && back.checklist_items.length === 1, 'teacher reads the full draft back');
  ok(await visible(`assignments?select=id&id=eq.${d1}`, s1.token) === 0 && await visible(`tasks?select=id&assignment_id=eq.${d1}`, s1.token) === 0 && await visible(`criteria?select=id&assignment_id=eq.${d1}`, s1.token) === 0 &&
     await visible(`understanding_questions?select=id&assignment_id=eq.${d1}`, s1.token) === 0, 'student in the class cannot see a draft');

  // --- publishing rules
  const pub = (data) => save(d1, k1.id, data, true, tA.token);
  ok(err(await pub(sample({ due_at: null }))).includes('AWJ_INVALID_DUE'), 'publish without due date rejected');
  ok(err(await pub(sample({ due_at: inDays(-1) }))).includes('AWJ_DUE_PAST'), 'publish with past due date rejected');
  ok(err(await pub(sample({ tasks: [{ letter: 'A', title: null, criteria: [] }] }))).includes('AWJ_NO_CRITERIA') || err(await pub(sample({ tasks: [{ letter: 'A', title: null, criteria: [] }] }))).includes('AWJ_EMPTY_TASK'), 'publish without any criterion rejected');
  ok(err(await pub(sample({ tasks: [{ letter: 'A', criteria: [{ level: 'P', code: 'A.P1', description: 'Describe x' }] }, { letter: 'B', criteria: [] }] }))).includes('AWJ_EMPTY_TASK:B'), 'publish with an empty task rejected');
  ok(err(await pub(sample({ tasks: [{ letter: 'A', criteria: [{ level: 'P', code: 'A.P1', description: 'Describe x' }, { level: 'P', code: 'a.p1', description: 'Describe y' }] }] }))).includes('AWJ_DUPLICATE_CODE:A.P1'), 'duplicate criterion code rejected');
  ok(err(await pub(sample({ tasks: [{ letter: 'A', criteria: [{ level: 'X', code: 'A.X1', description: 'Describe x' }] }] }))).includes('AWJ_INVALID_LEVEL'), 'invalid level rejected');
  ok(err(await pub(sample({ submission_mode: 'group' }))).includes('AWJ_NO_GROUPS'), 'group mode needs groups in the class');
  ok(err(await pub(sample({ questions: ['1?', 'سؤال ثاني', 'سؤال ثالث', 'سؤال رابع'] }))).includes('AWJ_'), 'more than 3 understanding questions rejected');
  ok((await rest(`assignments?select=status&id=eq.${d1}`, tA.token)).json[0].status === 'draft' && (await rest(`${nested}&id=eq.${d1}`, tA.token)).json[0].tasks.length === 2, 'failed publish attempts change nothing');

  // --- other people cannot write
  ok(failed(await save(d1, k1.id, sample(), true, tA2.token)) && failed(await save(d1, k2.id, sample(), false, tA2.token)), 'another teacher cannot overwrite or move the draft');
  ok(failed(await save(randomUUID(), k1.id, sample(), false, tA2.token)) && failed(await save(randomUUID(), k1.id, sample(), false, tB.token)), 'teachers cannot create assignments in a class they do not teach');
  ok(failed(await save(randomUUID(), k1.id, sample(), false, s1.token)) && failed(await save(randomUUID(), k1.id, sample(), false, A.token)) && failed(await save(randomUUID(), k1.id, sample(), false)), 'student, coordinator and anon cannot save assignments');
  ok(failed(await rest('assignments', tA.token, { method: 'POST', body: JSON.stringify({ class_id: k1.id, created_by: tA.id, title: 'مباشر' }) })) &&
     failed(await rest('criteria', tA.token, { method: 'POST', body: JSON.stringify({ task_id: randomUUID(), assignment_id: d1, position: 1, level: 'P', code: 'Z1', description: 'xx' }) })), 'no direct table writes, even for the teacher');

  // --- file: upload before first save, only in own folder
  const fileOk = `${tA.id}/${d1}/brief.txt`;
  ok((await storageUpload(BUCKET, fileOk, tA.token, 'brief')).status === 200, 'teacher uploads the assignment file to own folder');
  ok((await storageUpload(BUCKET, `${tA2.id}/${d1}/x.txt`, tA.token)).status >= 400, 'teacher cannot upload into another teacher folder');
  ok((await storageUpload(BUCKET, `${s1.id}/${d1}/x.txt`, s1.token)).status >= 400 && (await storageUpload(BUCKET, `${tA.id}/${d1}/y.txt`)).status >= 400, 'student and anon cannot upload');
  ok(err(await save(d1, k1.id, sample({ file_path: `${tA.id}/${d1}/missing.txt`, file_name: 'x.txt' }), false, tA.token)).includes('AWJ_INVALID_FILE') &&
     err(await save(d1, k1.id, sample({ file_path: `${tA.id}/${randomUUID()}/brief.txt`, file_name: 'x.txt' }), false, tA.token)).includes('AWJ_INVALID_FILE'), 'file must exist and belong to this assignment folder');
  ok((await save(d1, k1.id, sample({ file_path: fileOk, file_name: 'ملف الواجب.txt' }), false, tA.token)).status === 200, 'draft saved with the file');
  ok((await storageDownload(BUCKET, fileOk, s1.token)).status >= 400, 'student cannot download the file of a draft');

  // --- publish
  const p = await pub(sample({ file_path: fileOk, file_name: 'ملف الواجب.txt' }));
  ok(p.status === 200, 'valid assignment is published');
  const seen = (await rest(`${nested}&id=eq.${d1}`, s1.token)).json[0];
  ok(seen?.status === 'published' && seen.tasks.length === 2 && seen.tasks.flatMap((t) => t.criteria).length === 3 && seen.understanding_questions.length === 1 && seen.checklist_items.length === 1, 'student in the class sees the published assignment with tasks, criteria, questions and checklist');
  const dl = await storageDownload(BUCKET, fileOk, s1.token);
  ok(dl.status === 200 && dl.text === 'brief', 'student in the class downloads the file');
  ok(await visible(`assignments?select=id&id=eq.${d1}`, s2.token) === 0 && await visible(`criteria?select=id&assignment_id=eq.${d1}`, s2.token) === 0 && (await storageDownload(BUCKET, fileOk, s2.token)).status >= 400, 'student of another class sees nothing and cannot download');
  ok(await visible(`assignments?select=id&id=eq.${d1}`, tA2.token) === 0 && await visible(`tasks?select=id&assignment_id=eq.${d1}`, tA2.token) === 0 && (await storageDownload(BUCKET, fileOk, tA2.token)).status >= 400, 'another teacher of the same school sees nothing');
  ok(await visible(`assignments?select=id&id=eq.${d1}`, tB.token) === 0 && await visible(`assignments?select=id&id=eq.${d1}`, A.token) === 0, 'other-school teacher and coordinator see nothing');
  ok(await visible('assignments?select=id', pend.token) === 0 && await visible('assignments?select=id') === 0 && await visible('criteria?select=id') === 0 && (await storageDownload(BUCKET, fileOk)).status >= 400, 'pending user and anon see nothing');

  // --- published assignments are locked
  const publishedDelete = randomUUID();
  ok((await save(publishedDelete, k1.id, sample({ title: 'واجب منشور بلا تسليمات' }), true, tA.token)).status === 200 &&
     (await rpc('delete_assignment', { p_id: publishedDelete }, tA.token)).status === 200 &&
     await visible(`assignments?select=id&id=eq.${publishedDelete}`, tA.token) === 0,
     'published assignment with no submissions can be permanently deleted');
  const fileArgs = { file_path: fileOk, file_name: 'ملف الواجب.txt' };
  ok((await save(d1, k1.id, sample({ ...fileArgs, title: 'عنوان معدّل' }), false, tA.token)).status === 200 &&
     (await rest(`assignments?select=status,title&id=eq.${d1}`, s1.token)).json[0]?.status === 'published', 'published assignment can be edited (no submissions yet) and stays published');
  ok(err(await save(d1, k1.id, sample({ ...fileArgs, tasks: [] }), false, tA.token)).includes('AWJ_NO_CRITERIA') &&
     err(await save(d1, k1.id, sample({ ...fileArgs, due_at: inDays(-1) }), false, tA.token)).includes('AWJ_DUE_PAST'), 'an edited published assignment must stay publishable');
  ok(failed(await save(d1, k1.id, sample(fileArgs), false, tA2.token)), 'another teacher cannot edit the published assignment');

  // --- group mode works once the class has groups
  await rpc('auto_group', { p_class: k1.id, p_count: 1 }, tA.token);
  const g1 = randomUUID();
  ok((await save(g1, k1.id, sample({ submission_mode: 'group' }), true, tA.token)).status === 200, 'group-mode assignment publishes once groups exist');

  // --- delete a draft
  const d2 = randomUUID();
  await save(d2, k1.id, { title: 'مسودة للحذف' }, false, tA.token);
  ok(failed(await rpc('delete_assignment', { p_id: d2 }, tA2.token)) && failed(await rpc('delete_assignment', { p_id: d2 }, s1.token)), 'others cannot delete the draft');
  ok((await rpc('delete_assignment', { p_id: d2 }, tA.token)).status === 200 && await visible(`assignments?select=id&id=eq.${d2}`, tA.token) === 0, 'teacher deletes own draft');

  // --- disabled users
  await rpc('set_user_disabled', { p_id: tA.id, p_disabled: true }, A.token);
  ok(failed(await save(randomUUID(), k1.id, sample(), false, tA.token)) && await visible('assignments?select=id', tA.token) === 0, 'disabled teacher cannot save or see assignments');
  const dis = await rpc('set_user_disabled', { p_id: s1.id, p_disabled: true }, A.token);
  ok(dis.status < 300, `coordinator disables the student (${dis.status})`);
  ok(await visible('assignments?select=id', s1.token) === 0, 'disabled student sees no assignments');
  const disDl = await storageDownload(BUCKET, fileOk, s1.token);
  ok(disDl.status >= 400, `disabled student cannot download (${disDl.status})`);
  ok(failed(await rpc('can_see_assignment', { p_assignment: d1 })), 'anon cannot call helper functions');
  console.log(`  info: tag ${tag}`);
} finally {
  await finish('assignments');
}
