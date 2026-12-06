// Focused check: hard deletion must remain blocked after a real student submission.
import { randomUUID, createHash } from 'node:crypto';
import { ok, failed, rest, rpc, newSchool, newMember, storageUpload, finish } from './lib.mjs';

const inDays = (d) => new Date(Date.now() + d * 86400e3).toISOString();
const errorMessage = (response) => (typeof response.json === 'object' && response.json?.message) || '';

try {
  const school = await newSchool('al');
  const teacher = await newMember('alt', school.school, school.token, 'teacher');
  const student = await newMember('als', school.school, school.token, 'student');
  const cls = (await rpc('create_class', { p_name: 'صف حماية الحذف' }, teacher.token)).json;
  await rpc('join_class', { p_code: cls.code }, student.token);

  const assignmentId = randomUUID();
  const saved = await rpc('save_assignment', {
    p_id: assignmentId,
    p_class: cls.id,
    p_publish: true,
    p_data: {
      title: 'واجب لا يُحذف بعد التسليم',
      due_at: inDays(7),
      allow_late: false,
      submission_mode: 'individual',
      tasks: [{ letter: 'A', title: null, criteria: [{ level: 'P', code: 'A.P1', description: 'Describe the sample' }] }],
      questions: [],
      checklist: [],
    },
  }, teacher.token);
  ok(saved.status === 200, 'setup: assignment published');

  const taskId = (await rest(`tasks?select=id&assignment_id=eq.${assignmentId}`, student.token)).json[0]?.id;
  const body = `lifecycle-check-${randomUUID()}`;
  const path = `${student.id}/${assignmentId}/evidence.pdf`;
  const uploaded = await storageUpload('submission-files', path, student.token, body, 'application/pdf');
  ok(uploaded.status === 200 && taskId, 'setup: student file uploaded');

  const submission = await rpc('submit_assignment', {
    p_declared: true,
    p_assignment: assignmentId,
    p_files: [{
      task_id: taskId,
      path,
      file_name: 'evidence.pdf',
      sha256: createHash('sha256').update(body).digest('hex'),
    }],
    p_answers: [],
  }, student.token);
  ok(submission.status === 200, `setup: student submission created (${errorMessage(submission)})`);

  const deletion = await rpc('delete_assignment', { p_id: assignmentId }, teacher.token);
  ok(
    failed(deletion) && errorMessage(deletion).includes('AWJ_HAS_SUBMISSIONS'),
    'database refuses permanent deletion when any submission exists',
  );
  const stillThere = await rest(`assignments?select=id&id=eq.${assignmentId}`, teacher.token);
  ok(stillThere.json?.length === 1, 'the assignment and its submission record remain intact');
} finally {
  await finish('assignment-lifecycle');
}
