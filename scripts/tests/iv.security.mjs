// Live checks for roles + internal verification (migration 019): is_verifier + role audit, school quality
// policy, approval before publishing (nobody approves their own work), automatic sample + distribution,
// sample decisions (reason + action required), teacher returns, issues, export gate on approved grades,
// storage access for the assigned verifier only, and blocked internal functions / tables.
// Run: node tests/iv.security.mjs   (full suite: pnpm --filter @workspace/scripts run rls-test)
import { randomUUID, createHash } from 'node:crypto';
import { ok, failed, rest, rpc, visible, newSchool, newMember, storageUpload, storageDownload, finish } from './lib.mjs';

const inHours = (h) => new Date(Date.now() + h * 3600e3).toISOString();
const sha = (s) => createHash('sha256').update(s).digest('hex');
const has = (r, code) => failed(r) && JSON.stringify(r.json ?? '').includes(code);

try {
  for (const fn of ['iv_pending_assignments', 'iv_my_samples', 'iv_samples_overview', 'iv_issues', 'role_audit_list', 'quality_policy']) {
    const r = await rpc(fn, {});
    ok(failed(r) || r.json === null, `${fn}: anon gets nothing`);
  }
  for (const fn of ['build_sample', 'iv_distribute', 'iv_item', 'sample_grade', 'iv_assignment_view_base', 'feedback_iv_sample', 'assignments_iv_guard']) {
    ok(failed(await rpc(fn, {})), `${fn}: not callable through the API`);
  }

  const A = await newSchool('ivA', { iv: true });
  const B = await newSchool('ivB', { iv: true });
  const t = await newMember('ivt', A.school, A.token, 'teacher');   // class teacher
  const v = await newMember('ivv', A.school, A.token, 'teacher');   // internal verifier
  const t3 = await newMember('ivt3', A.school, A.token, 'teacher'); // plain teacher
  const studs = [];
  for (let i = 1; i <= 4; i++) studs.push(await newMember(`ivs${i}`, A.school, A.token, 'student'));

  // ---- roles + audit
  ok((await rpc('quality_policy', {}, A.token)).json?.iv_required === true, 'policy: on by default (25%)');
  ok(failed(await rpc('set_verifier', { p_id: v.id, p_on: true }, t.token)), 'set_verifier: teacher blocked');
  ok(has(await rpc('set_verifier', { p_id: studs[0].id, p_on: true }, A.token), 'AWJ_NOT_TEACHER'), 'set_verifier: a student cannot be a verifier');
  ok(!failed(await rpc('set_verifier', { p_id: v.id, p_on: true }, A.token)), 'set_verifier: coordinator makes a teacher a verifier');
  ok(has(await rpc('set_verifier', { p_id: t3.id, p_on: true }, B.token), 'AWJ_NOT_TEACHER'), 'set_verifier: other school\'s coordinator blocked');
  const audit = (await rpc('role_audit_list', {}, A.token)).json ?? [];
  ok(audit.some((r) => r.new?.is_verifier === true && r.actor), 'role audit: verifier change logged with the actor');
  ok(audit.some((r) => r.new?.role === 'teacher' && r.old?.approval === 'pending'), 'role audit: approvals logged');
  ok(failed(await rpc('role_audit_list', {}, t.token)), 'role_audit_list: teacher blocked');
  ok(((await rpc('role_audit_list', {}, B.token)).json ?? []).every((r) => !String(r.user).includes('ivt') && !String(r.user).includes('ivv')), 'role_audit_list: own school only');
  ok(failed(await rpc('set_quality_policy', { p_iv_required: true, p_sample_pct: 25 }, t.token)), 'set_quality_policy: teacher blocked');
  ok(has(await rpc('set_quality_policy', { p_iv_required: true, p_sample_pct: 50 }, A.token), 'AWJ_INVALID_POLICY'), 'set_quality_policy: ratio outside 10–40 refused');
  for (const tb of ['role_audit', 'iv_samples', 'iv_log']) {
    ok((await visible(`${tb}?select=*`, A.token)) === 0, `${tb}: no direct API reads`);
  }
  ok(failed(await rest('profiles?id=eq.' + t3.id, t3.token, { method: 'PATCH', body: JSON.stringify({ is_verifier: true }) })) ||
     !(await rest(`profiles?select=is_verifier&id=eq.${t3.id}`, t3.token)).json?.[0]?.is_verifier, 'profiles: a teacher cannot make himself a verifier');

  // ---- approval before publishing
  const k = (await rpc('create_class', { p_name: 'صف التحقق', p_unit: 'Unit 1' }, t.token)).json;
  for (const s of studs) await rpc('join_class', { p_code: k.code }, s.token);
  const a = randomUUID();
  const data = { title: 'واجب التحقق', due_at: inHours(48), allow_late: false, submission_mode: 'individual',
    tasks: [{ letter: 'A', criteria: [{ level: 'P', code: 'A.P1', description: 'Describe' }] }], questions: [], checklist: [] };
  await rpc('save_assignment', { p_id: a, p_class: k.id, p_publish: true, p_data: data }, t.token);
  const row = (await rest(`assignments?select=status,iv_state&id=eq.${a}`, t.token)).json?.[0];
  ok(row?.status === 'draft' && row.iv_state === 'pending', 'publish with policy on → draft + pending');
  ok((await visible(`assignments?select=id&id=eq.${a}`, studs[0].token)) === 0, 'pending assignment hidden from students');
  ok(((await rpc('iv_pending_assignments', {}, v.token)).json ?? []).some((x) => x.id === a && !x.own), 'iv_pending_assignments: verifier sees it');
  ok(failed(await rpc('iv_pending_assignments', {}, t3.token)), 'iv_pending_assignments: plain teacher blocked');
  ok(failed(await rpc('iv_pending_assignments', {}, studs[0].token)), 'iv_pending_assignments: student blocked');
  ok(failed(await rpc('iv_assignment_view', { p_assignment: a }, B.token)), 'iv_assignment_view: other school blocked');
  ok(failed(await rpc('iv_decide_assignment', { p_assignment: a, p_ok: true }, t.token)), 'iv_decide_assignment: own work refused');
  ok(failed(await rpc('iv_decide_assignment', { p_assignment: a, p_ok: true }, t3.token)), 'iv_decide_assignment: plain teacher refused');
  ok(has(await rpc('iv_decide_assignment', { p_assignment: a, p_ok: false, p_note: '' }, v.token), 'AWJ_NOTE_REQUIRED'), 'return without a note refused');
  ok(!failed(await rpc('iv_decide_assignment', { p_assignment: a, p_ok: false, p_note: 'وضّح معيار A.P1' }, v.token)), 'verifier returns it with a note');
  ok((await rpc('iv_teacher_returns', {}, t.token)).json?.assignments?.some((x) => x.id === a && x.iv_state === 'changes'), 'teacher sees the note');
  ok(has(await rpc('iv_decide_assignment', { p_assignment: a, p_ok: true }, v.token), 'AWJ_NOT_PENDING'), 'cannot approve while it is with the teacher');
  await rpc('save_assignment', { p_id: a, p_class: k.id, p_publish: true, p_data: data }, t.token);
  ok(!failed(await rpc('iv_decide_assignment', { p_assignment: a, p_ok: true }, v.token)), 'verifier approves the resubmitted brief');
  ok((await rest(`assignments?select=status&id=eq.${a}`, t.token)).json?.[0]?.status === 'published', 'approved → published');
  ok((await visible(`assignments?select=id&id=eq.${a}`, studs[0].token)) === 1, 'students see it now');

  // ---- submissions + grading → automatic sample
  const task = (await rest(`tasks?select=id&assignment_id=eq.${a}`, t.token)).json[0].id;
  const crit = (await rest(`criteria?select=id&assignment_id=eq.${a}`, t.token)).json[0].id;
  const subs = [];
  for (const s of studs) {
    const body = `pdf ${randomUUID()}`;
    const path = `${s.id}/${a}/${randomUUID()}.pdf`;
    await storageUpload('submission-files', path, s.token, body, 'application/pdf');
    const id = (await rpc('submit_assignment', { p_declared: true, p_assignment: a, p_files: [{ task_id: task, path, file_name: 'r.pdf', sha256: sha(body) }], p_answers: [] }, s.token)).json?.id;
    subs.push({ id, path });
  }
  ok(subs.every((x) => x.id), 'setup: 4 submissions');
  for (const [i, x] of subs.entries()) {
    await rpc('set_mark', { p_submission: x.id, p_criterion: crit, p_verdict: i < 2 ? 'met' : 'not_met' }, t.token);
    await rpc('send_feedback', { p_declared: true, p_submission: x.id, p_body: 'وصف ما تحقق.' }, t.token);
  }
  const ov = (await rpc('iv_samples_overview', {}, A.token)).json;
  const items = (ov?.items ?? []).filter((x) => x.assignment_id === a);
  ok(items.length >= 2 && ['P', 'U'].every((g) => items.some((x) => x.grade === g)), 'sample: built automatically, ≥1 of each grade');
  ok(items.every((x) => x.verifier_id === v.id), 'sample: auto-assigned to the verifier (never the class teacher)');
  ok(failed(await rpc('iv_samples_overview', {}, v.token)), 'iv_samples_overview: verifier (not coordinator) blocked');
  ok(((await rpc('iv_samples_overview', {}, B.token)).json?.items ?? []).length === 0, 'iv_samples_overview: other school sees nothing');
  ok(((await rpc('iv_my_samples', {}, v.token)).json ?? []).length === items.length, 'iv_my_samples: verifier sees his items');
  ok(failed(await rpc('iv_my_samples', {}, t3.token)), 'iv_my_samples: plain teacher blocked');

  const x0 = items[0].submission_id;
  const x0path = subs.find((x) => x.id === x0).path;
  ok(has(await rpc('iv_assign', { p_submission: x0, p_verifier: t.id }, A.token), 'AWJ_INVALID_VERIFIER'), 'iv_assign: class teacher refused');
  ok(has(await rpc('iv_assign', { p_submission: x0, p_verifier: t3.id }, A.token), 'AWJ_INVALID_VERIFIER'), 'iv_assign: non-verifier refused');
  ok(failed(await rpc('iv_assign', { p_submission: x0, p_verifier: v.id }, v.token)), 'iv_assign: verifier cannot distribute');
  ok(failed(await rpc('iv_auto_assign', { p_assignment: a }, v.token)), 'iv_auto_assign: verifier blocked');
  ok(failed(await rpc('iv_build_sample', { p_assignment: a }, t.token)), 'iv_build_sample: teacher blocked');

  // ---- view + files
  const view = await rpc('iv_sample_view', { p_submission: x0 }, v.token);
  ok(!failed(view) && view.json?.can_decide === true && view.json.files?.length === 1 && view.json.students?.[0]?.marks?.length === 1,
     'iv_sample_view: verifier sees files, marks, feedback and can decide');
  for (const [who, tok] of [['class teacher', t.token], ['plain teacher', t3.token], ['student', studs[0].token], ['other school', B.token]]) {
    ok(failed(await rpc('iv_sample_view', { p_submission: x0 }, tok)), `iv_sample_view: ${who} blocked`);
  }
  ok((await storageDownload('submission-files', x0path, v.token)).status === 200, 'storage: assigned verifier downloads the sampled file');
  ok((await storageDownload('submission-files', x0path, t3.token)).status >= 400, 'storage: plain teacher cannot');
  const notSampled = subs.find((x) => !items.some((y) => y.submission_id === x.id));
  if (notSampled) ok((await storageDownload('submission-files', notSampled.path, v.token)).status >= 400, 'storage: verifier cannot read unsampled work');

  // ---- decisions
  ok(failed(await rpc('iv_decide_sample', { p_submission: x0, p_agree: true }, t.token)), 'iv_decide_sample: class teacher refused');
  ok(has(await rpc('iv_decide_sample', { p_submission: x0, p_agree: false, p_reason: 'الدليل لا يدعم', p_action: '' }, v.token), 'AWJ_REASON_REQUIRED'), 'disagree needs reason + action');
  ok((await rpc('iv_decide_sample', { p_submission: x0, p_agree: false, p_reason: 'الدليل لا يدعم الحكم', p_action: 'راجع حكم A.P1' }, v.token)).json?.status === 'disagreed', 'verifier disagrees');
  ok(has(await rpc('iv_decide_sample', { p_submission: x0, p_agree: true }, v.token), 'AWJ_ALREADY_DECIDED'), 'decided once');
  ok((await rpc('iv_teacher_returns', {}, t.token)).json?.samples?.some((x) => x.submission_id === x0 && x.action), 'teacher sees reason + action');
  ok(failed(await rpc('iv_teacher_returns', {}, studs[0].token)), 'iv_teacher_returns: student blocked');
  ok((await rpc('iv_issues', {}, A.token)).json?.grades?.some((x) => x.submission_id === x0 && !x.closed), 'issues: disagreement listed (open)');
  ok(failed(await rpc('iv_issues', {}, t.token)), 'iv_issues: teacher blocked');
  ok(failed(await rpc('iv_issues', {}, v.token)), 'iv_issues: verifier blocked');

  let exp = (await rpc('assignment_export', { p_assignment: a }, t.token)).json;
  ok(exp && !exp.grades_approved_at && exp.rows.every((r) => r.grade === null && r.grade_pending), 'export: grades hidden until approved');

  // re-grade reopens the item; all agreed → approved
  await rpc('set_mark', { p_submission: x0, p_criterion: crit, p_verdict: 'met' }, t.token);
  await rpc('send_feedback', { p_declared: true, p_submission: x0, p_body: 'وصف ما تحقق بعد المراجعة.' }, t.token);
  ok((await rpc('iv_sample_view', { p_submission: x0 }, v.token)).json?.item?.status === 'open', 'teacher re-grade reopens the item');
  let last;
  for (const it of items) last = (await rpc('iv_decide_sample', { p_submission: it.submission_id, p_agree: true }, v.token)).json;
  ok(last?.grades_approved === true, 'all agreed → grades approved');
  exp = (await rpc('assignment_export', { p_assignment: a }, t.token)).json;
  ok(exp?.grades_approved_at && exp.rows.some((r) => r.grade), 'export: approved grades shown');
  ok((await rpc('iv_issues', {}, A.token)).json?.grades?.find((x) => x.submission_id === x0)?.closed === true, 'issues: disagreement closed after agreement');

  // ---- copy cases
  ok(failed(await rpc('close_copy_case', { p_pair: randomUUID() }, A.token)), 'close_copy_case: unknown pair refused');
  ok(failed(await rpc('close_copy_case', { p_pair: randomUUID() }, t.token)), 'close_copy_case: teacher refused');

  // ---- policy off: publish directly, export not gated
  ok(!failed(await rpc('set_quality_policy', { p_iv_required: false, p_sample_pct: 10 }, A.token)), 'coordinator turns the policy off');
  const a2 = randomUUID();
  await rpc('save_assignment', { p_id: a2, p_class: k.id, p_publish: true, p_data: { ...data, title: 'بلا تحقق' } }, t.token);
  ok((await rest(`assignments?select=status&id=eq.${a2}`, t.token)).json?.[0]?.status === 'published', 'policy off → published directly');

  // ---- ex-verifier loses access
  await rpc('set_quality_policy', { p_iv_required: true, p_sample_pct: 25 }, A.token);
  ok(!failed(await rpc('set_verifier', { p_id: v.id, p_on: false }, A.token)), 'coordinator removes the verifier right');
  ok(failed(await rpc('iv_my_samples', {}, v.token)), 'ex-verifier blocked');
  ok((await storageDownload('submission-files', x0path, v.token)).status >= 400, 'storage: ex-verifier cannot read sampled files');
} catch (e) {
  ok(false, `unexpected error: ${e.message}`);
}
await finish('iv');
