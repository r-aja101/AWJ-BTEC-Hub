// Live checks for class activities (migration 013): save_activity, structure guards, QR submit with a note,
// activity_board / activity_set_ok / activity_comment, separation from radar colours / recent list / grading, demo seed.
// Run: node tests/activity.security.mjs   (full suite: pnpm --filter @workspace/scripts run rls-test)
import { randomUUID, createHash } from 'node:crypto';
import { ok, failed, rest, rpc, signin, D, newSchool, newMember, storageUpload, finish } from './lib.mjs';

const inHours = (h) => new Date(Date.now() + h * 3600e3).toISOString();
const err = (r) => (typeof r.json === 'object' && r.json?.message) || '';
const sha = (s) => createHash('sha256').update(s).digest('hex');
const act = (id, cls, token, over = {}) =>
  rpc('save_activity', { p_id: id, p_class: cls, p_title: 'تحضير سلطة', p_description: 'صوّر الطبق', p_due: inHours(6), ...over }, token);
async function photo(student, assignment) {
  const body = `photo ${randomUUID()}`;
  const path = `${student.id}/${assignment}/${randomUUID()}.png`;
  await storageUpload('submission-files', path, student.token, body, 'image/png');
  return { path, sha256: sha(body) };
}
const qsubmit = (tk, task, files, token, note) => rpc('submit_by_qr', { p_declared: true, p_token: tk, p_task: task, p_files: files, p_note: note ?? null }, token);

try {
  // ------------------------------------------------ setup
  const A = await newSchool('acA');
  const t = await newMember('act', A.school, A.token, 'teacher');
  const t2 = await newMember('act2', A.school, A.token, 'teacher');
  const s1 = await newMember('acs1', A.school, A.token, 'student');
  const s2 = await newMember('acs2', A.school, A.token, 'student');
  const k1 = (await rpc('create_class', { p_name: 'صف النشاط' }, t.token)).json;
  const k2 = (await rpc('create_class', { p_name: 'صف آخر' }, t2.token)).json;
  for (const s of [s1, s2]) await rpc('join_class', { p_code: k1.code }, s.token);

  // ------------------------------------------------ save_activity
  const a = randomUUID();
  ok((await act(a, k1.id, t.token)).status === 200, 'save_activity: teacher creates an activity in their class');
  const row = (await rest(`assignments?select=kind,status,submission_mode,allow_late,description,qr_token,tasks(id,letter),criteria(id),understanding_questions(id),checklist_items(position)&id=eq.${a}`, t.token)).json[0];
  ok(row?.kind === 'activity' && row.status === 'published' && row.submission_mode === 'individual' && !row.allow_late && row.description === 'صوّر الطبق',
     'activity: published, individual, no late, with description');
  ok(row?.tasks.length === 1 && row.tasks[0].letter === 'A' && row.criteria.length === 0 && row.understanding_questions.length === 0 && row.checklist_items.length === 0,
     'activity: exactly one hidden task, no criteria / questions / checklist');
  ok(failed(await act(randomUUID(), k1.id, s1.token)), 'save_activity: student → refused');
  ok(failed(await act(randomUUID(), k1.id, t2.token)), 'save_activity: teacher of another class → refused');
  ok(failed(await act(randomUUID(), k1.id, undefined)), 'save_activity: anon → refused');
  ok(err(await act(randomUUID(), k1.id, t.token, { p_title: ' x ' })).includes('AWJ_INVALID_TITLE'), 'save_activity: title < 2 → AWJ_INVALID_TITLE');
  ok(err(await act(randomUUID(), k1.id, t.token, { p_due: inHours(-1) })).includes('AWJ_DUE_PAST'), 'save_activity: due in the past → AWJ_DUE_PAST');
  ok(err(await act(randomUUID(), k1.id, t.token, { p_description: 'x'.repeat(501) })).includes('AWJ_INVALID_DESCRIPTION'), 'save_activity: description > 500 → refused');
  ok((await act(a, k1.id, t.token, { p_title: 'تحضير سلطة اليوم', p_due: inHours(8) })).status === 200 &&
     (await rest(`assignments?select=title&id=eq.${a}`, t.token)).json[0]?.title === 'تحضير سلطة اليوم', 'save_activity: teacher edits title / due date');
  ok(failed(await act(a, k1.id, t2.token)), 'save_activity: another teacher cannot edit it');

  // an official assignment cannot be turned into / edited as an activity, and vice versa
  const off = randomUUID();
  await rpc('save_assignment', { p_id: off, p_class: k1.id, p_publish: true, p_data: {
    title: 'واجب رسمي', due_at: inHours(48), allow_late: false, submission_mode: 'individual',
    tasks: [{ letter: 'A', criteria: [{ level: 'P', code: 'A.P1', description: 'Describe' }] }], questions: [], checklist: [] } }, t.token);
  ok(err(await act(off, k1.id, t.token)).includes('AWJ_FORBIDDEN'), 'save_activity on an official assignment → AWJ_FORBIDDEN');
  ok(failed(await rpc('save_assignment', { p_id: a, p_class: k1.id, p_publish: true, p_data: {
    title: 'تحويل', due_at: inHours(48), allow_late: false, submission_mode: 'individual',
    tasks: [{ letter: 'A', criteria: [{ level: 'P', code: 'A.P1', description: 'Describe' }] }], questions: [], checklist: [] } }, t.token)),
     'save_assignment cannot add criteria to an activity');
  const emptyActivity = randomUUID();
  await act(emptyActivity, k1.id, t.token);
  ok((await rpc('delete_assignment', { p_id: emptyActivity }, t.token)).status === 200 &&
      (await rest(`assignments?select=id&id=eq.${emptyActivity}`, t.token)).json.length === 0,
      'activity with no submissions can be permanently deleted');
  ok(failed(await rest(`assignments?id=eq.${a}`, t.token, { method: 'PATCH', body: JSON.stringify({ kind: 'official' }) })) ||
     (await rest(`assignments?select=kind&id=eq.${a}`, t.token)).json[0]?.kind === 'activity', 'teacher cannot flip kind through the API');

  // ------------------------------------------------ QR: student flow without task choice + note
  const o = await rpc('qr_open', { p_token: row.qr_token }, s1.token);
  ok(o.status === 200 && o.json.kind === 'activity' && o.json.tasks.length === 1 && o.json.description === 'صوّر الطبق', 'qr_open: activity, single task, description');
  const task = o.json.tasks[0].id;
  const r1 = await qsubmit(row.qr_token, task, [await photo(s1, a)], s1.token, 'استخدمت الليمون');
  ok(r1.status === 200 && r1.json.version === 1, 'submit_by_qr: student submits a photo with a note');
  ok(err(await qsubmit(row.qr_token, task, [await photo(s1, a)], s1.token, 'x'.repeat(501))).includes('AWJ_INVALID_NOTE'), 'submit_by_qr: note > 500 → AWJ_INVALID_NOTE');
  const r2 = await qsubmit(row.qr_token, task, [await photo(s1, a), await photo(s1, a)], s1.token);
  ok(r2.status === 200 && r2.json.version === 2, 'activity: several versions allowed');
  const mine = (await rpc('assignment_submissions', { p_assignment: a }, s1.token)).json;
  ok(mine.length === 2 && mine.find((x) => x.version === 1)?.note === 'استخدمت الليمون' && mine.find((x) => x.version === 2)?.files.length === 2,
     'student reads own versions with note and files');
  ok(mine.find((x) => x.version === 2)?.files[0].file_name.includes('تحضير سلطة اليوم'), 'activity photo named after student + activity + time');
  ok((await rpc('assignment_submissions', { p_assignment: a }, s2.token)).json.length === 0, 'another student sees nothing of it');

  // ------------------------------------------------ teacher board + quick review
  const b = await rpc('activity_board', { p_assignment: a }, t.token);
  ok(b.status === 200 && b.json.total === 2 && b.json.submitted === 1 && b.json.cards.length === 1 && b.json.cards[0].version === 2 &&
     b.json.missing.length === 1 && b.json.missing[0].student_id === s2.id && b.json.qr_token === row.qr_token, 'activity_board: counter, latest photo per student, who is missing');
  for (const [who, tok] of [['student', s1.token], ['other teacher', t2.token], ['anon', undefined]]) {
    ok(failed(await rpc('activity_board', { p_assignment: a }, tok)), `activity_board: ${who} → refused`);
  }
  ok(failed(await rpc('activity_board', { p_assignment: off }, t.token)), 'activity_board on an official assignment → refused');
  const sub = b.json.cards[0].submission_id;
  ok(!failed(await rpc('activity_set_ok', { p_submission: sub, p_ok: true }, t.token)) &&
     (await rpc('activity_board', { p_assignment: a }, t.token)).json.cards[0].ok === true, 'activity_set_ok: ✅ تمام saved');
  ok(failed(await rpc('activity_set_ok', { p_submission: sub, p_ok: true }, s1.token)), 'activity_set_ok: student → refused');
  ok(failed(await rpc('activity_set_ok', { p_submission: sub, p_ok: true }, t2.token)), 'activity_set_ok: other teacher → refused');
  ok(err(await rpc('activity_comment', { p_submission: sub, p_comment: '  ' }, t.token)).includes('AWJ_INVALID_COMMENT'), 'activity_comment: empty → refused');
  ok(!failed(await rpc('activity_comment', { p_submission: sub, p_comment: 'صوّر من فوق' }, t.token)), 'activity_comment: teacher comments');
  ok(failed(await rpc('activity_comment', { p_submission: sub, p_comment: 'hack' }, s1.token)), 'activity_comment: student → refused');
  ok(failed(await rpc('activity_comment', { p_submission: sub, p_comment: 'hack' }, t2.token)), 'activity_comment: other teacher → refused');
  const notes = (await rest(`notifications?select=kind,body&assignment_id=eq.${a}`, s1.token)).json;
  ok(notes.length === 1 && notes[0].kind === 'activity_comment' && notes[0].body === 'صوّر من فوق', 'student receives the comment as a notification');
  ok((await rest(`notifications?select=id&assignment_id=eq.${a}`, s2.token)).json.length === 0, 'other student gets no notification');
  const rv = (await rpc('assignment_submissions', { p_assignment: a }, s1.token)).json.find((x) => x.version === 2)?.review;
  ok(rv?.ok === true && rv.comment === 'صوّر من فوق', 'student sees ✅ and the comment on their latest version');
  const offRes = await rpc('submit_assignment', { p_declared: true, p_assignment: off, p_files: [{ ...(await photo(s1, off)), file_name: 'plate.png', task_id: (await rest(`tasks?select=id&assignment_id=eq.${off}`, s1.token)).json[0].id }], p_answers: [] }, s1.token);
  const offSub = offRes.json;
  ok(offRes.status === 200 && offSub?.id, `setup: official submission (${err(offRes)})`);
  ok(failed(await rpc('activity_set_ok', { p_submission: offSub.id, p_ok: true }, t.token)) && failed(await rpc('activity_comment', { p_submission: offSub.id, p_comment: 'x' }, t.token)),
     'quick review RPCs refuse official submissions');

  // ------------------------------------------------ activity_reviews: no direct API access
  for (const [who, tok] of [['teacher', t.token], ['student', s1.token]]) {
    const sel = await rest('activity_reviews?select=*', tok);
    ok(failed(sel) || (Array.isArray(sel.json) && sel.json.length === 0), `activity_reviews: ${who} cannot read the table`);
    ok(failed(await rest('activity_reviews', tok, { method: 'POST', body: JSON.stringify({ submission_id: sub, ok: true }) })), `activity_reviews: ${who} cannot insert`);
  }
  for (const [fn, args] of [['activity_target', { p_submission: sub }], ['guard_activity_structure', {}], ['guard_assignment_kind', {}]]) {
    ok(failed(await rpc(fn, args, t.token)), `internal ${fn} is not callable by authenticated`);
  }

  // ------------------------------------------------ separation from official work
  const radar = (await rpc('class_radar', { p_class: k1.id }, t.token)).json;
  ok(!radar.rows.some((r) => r.assignment_id === a) && !radar.assignments.some((x) => x.id === a), 'radar: activity has no colours and is not in the assignments list');
  const line = (radar.activities ?? []).find((x) => x.id === a);
  ok(line && line.submitted === 1 && line.total === 2, 'radar: activities line "سلّم 1 من 2"');
  ok(radar.assignments.some((x) => x.id === off), 'radar: official assignment still listed');
  const recent = (await rpc('class_recent_submissions', { p_class: k1.id, p_limit: 20 }, t.token)).json;
  ok(!recent.some((x) => x.assignment_id === a) && recent.some((x) => x.assignment_id === off), 'recent list: activities excluded, official kept');
  ok(failed(await rpc('send_feedback', { p_declared: true, p_submission: sub, p_text: 'x', p_marks: {} }, t.token)) ||
     (await rest(`notifications?select=id&kind=eq.feedback&assignment_id=eq.${a}`, s1.token)).json.length === 0, 'grading: no feedback can be sent for an activity');

  // ------------------------------------------------ demo seed
  const yazan = await signin(`yazan.demo@${D}`, 'awj-demo-2026');
  const dq = (await rpc('qr_open', { p_token: 'demo-today' }, yazan.token)).json;
  ok(dq?.kind === 'activity' && dq.title === 'تحضير طبق اليوم' && !dq.blocked, 'demo: يزن opens demo-today (activity, open)');
  const rana = await signin(`rana.demo@${D}`, 'awj-demo-2026');
  const db = (await rpc('activity_board', { p_assignment: dq.assignment_id }, rana.token)).json;
  ok(db?.submitted === 10 && db.cards.length === 10 && db.cards.every((c) => c.files.length === 1 && c.files[0].kind === 'image'),
     'demo: 10 photo submissions on "تحضير طبق اليوم"');
  ok(db?.cards.filter((c) => c.ok).length === 4 && db.cards.some((c) => c.comment), 'demo: some ✅ تمام and one comment');
} finally {
  await finish('activity');
}
