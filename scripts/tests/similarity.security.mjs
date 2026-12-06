// Live checks for the similarity check (milestone 10, migration 015): identical / text / image pairs within one
// official assignment, recorded once per owner pair, recomputed on every submission, same-group pairs ignored,
// class activities excluded, teacher-only RPCs (list / texts / resolve / ask), radar 'similar' rule,
// not_copy re-opens only on new evidence, confirmed stays, students see nothing.
// Similarity processing runs after submit via separately authorized RPCs.
// Run: node tests/similarity.security.mjs   (full suite: pnpm --filter @workspace/scripts run rls-test)
import { randomUUID, createHash } from 'node:crypto';
import { tag, ok, failed, rest, rpc, service, newSchool, newMember, storageUpload, finish } from './lib.mjs';

const inHours = (h) => new Date(Date.now() + h * 3600e3).toISOString();
const err = (r) => (typeof r.json === 'object' && r.json?.message) || '';
const sha = (s) => createHash('sha256').update(s).digest('hex');

const TEXT = 'Silver service means the waiter serves food from a platter at the table. Plated service keeps every portion the same because the chef plates in the kitchen. A buffet suits large events because guests serve themselves and fewer staff are needed. I recommend plated service for a hotel restaurant in Aqaba because guests feel looked after.';
const NEAR = TEXT.replace('I recommend plated service', 'The best choice is plated service').replace('in Aqaba', 'in Irbid');
const NEAR2 = NEAR.replace('fewer staff are needed', 'the kitchen needs less staff');
const OTHER = 'Counter service is common in cafes: customers order and pay at a counter and wait for the meal to be called. Tray service is used in hospitals and airlines so each person gets a full meal at once.';
const H = '3c3c7e7e18181818';
const flip = (h, bits) => { let x = BigInt('0x' + h); for (const b of bits) x ^= 1n << BigInt(b); return x.toString(16).padStart(16, '0'); };

async function file(student, assignment, task, kind, { body, text, dhash } = {}) {
  body = body ?? `file ${randomUUID()}`;
  const ext = kind === 'pdf' ? 'pdf' : 'png';
  const path = `${student.id}/${assignment}/${randomUUID()}.${ext}`;
  const up = await storageUpload('submission-files', path, student.token, body, kind === 'pdf' ? 'application/pdf' : 'image/png');
  if (up.status !== 200) throw new Error(`upload failed ${up.status}`);
  return { task_id: task, path, file_name: `f.${ext}`, sha256: sha(body), extracted_text: text ?? null, dhash: dhash ?? null };
}
const textShingleHashes = (text) => {
  if (!text) return [];
  const normalized = text.slice(0, 20_000).toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه')
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const words = normalized ? normalized.split(/\s+/) : [];
  const hashes = new Set();
  const encoder = new TextEncoder();
  for (let i = 0; i + 2 < words.length; i++) {
    let hash = 2166136261;
    for (const byte of encoder.encode(`${words[i]} ${words[i + 1]} ${words[i + 2]}`)) hash = Math.imul(hash ^ byte, 16777619) >>> 0;
    hashes.add(hash | 0);
  }
  return [...hashes];
};
const submitRaw = (s, a, files) =>
  rpc('submit_assignment', { p_declared: true, p_assignment: a, p_files: files, p_answers: [] }, s.token);
const processSimilarity = async (s, result, files) => {
  const fingerprintFiles = files.map((f) => ({
    path: f.path,
    dhash: f.dhash ?? null,
    extracted_text: f.extracted_text ?? null,
    shingles: textShingleHashes(f.extracted_text),
    unreadable: f.unreadable ?? false,
  }));
  const stored = await rpc('store_submission_similarity_data', { p_submission: result.json.id, p_files: fingerprintFiles }, s.token);
  if (stored.status < 200 || stored.status >= 300) throw new Error(`store fingerprints failed (${stored.status}): ${err(stored)}`);
  const refreshed = await rpc('refresh_submission_similarity', { p_submission: result.json.id }, s.token);
  if (refreshed.status < 200 || refreshed.status >= 300) throw new Error(`refresh similarity failed (${refreshed.status}): ${err(refreshed)}`);
};
const submit = async (s, a, files) => {
  const result = await submitRaw(s, a, files);
  if (result.status !== 200) return result;
  await processSimilarity(s, result, files);
  return result;
};
const pairsOf = (a) => service(`similarity_pairs?select=*&assignment_id=eq.${a}`);

try {
  // ------------------------------------------------ internals / anon
  for (const [fn, args] of [
    ['refresh_similarity', { p_assignment: randomUUID(), p_submission: null }],
    ['store_submission_similarity_data', { p_submission: randomUUID(), p_files: [] }],
    ['refresh_submission_similarity', { p_submission: randomUUID() }],
    ['sim_matches', { p_a: randomUUID(), p_b: randomUUID() }],
    ['sim_shingles', { p_text: 'a b c d' }],
    ['sim_normalize', { p_text: 'a' }],
    ['sim_hamming', { p_a: H, p_b: H }],
    ['owner_name', { p_owner: randomUUID() }],
    ['sim_pair_for_teacher', { p_pair: randomUUID() }],
  ]) ok(failed(await rpc(fn, args)), `internal ${fn} is not callable by anon`);
  for (const [fn, args] of [
    ['similarity_list', { p_assignment: randomUUID() }],
    ['similarity_pair_texts', { p_pair: randomUUID() }],
    ['similarity_resolve', { p_pair: randomUUID(), p_status: 'not_copy' }],
    ['similarity_ask', { p_pair: randomUUID(), p_question: 'سؤال' }],
  ]) ok(failed(await rpc(fn, args)), `${fn}: anon blocked`);
  ok(failed(await rest('similarity_pairs?select=id', null)), 'similarity_pairs: anon has no access');

  // ------------------------------------------------ setup
  const A = await newSchool('smA');
  const t = await newMember('smt', A.school, A.token, 'teacher');
  const t2 = await newMember('smt2', A.school, A.token, 'teacher'); // same school, not this class
  const st = [];
  for (let i = 1; i <= 5; i++) st.push(await newMember(`sms${i}`, A.school, A.token, 'student'));
  const [s1, s2, s3, s4, s5] = st;
  const k1 = (await rpc('create_class', { p_name: 'صف التشابه' }, t.token)).json;
  for (const s of st) await rpc('join_class', { p_code: k1.code }, s.token);

  const a1 = randomUUID();
  ok((await rpc('save_assignment', { p_id: a1, p_class: k1.id, p_publish: true, p_data: {
    title: 'واجب التشابه', due_at: inHours(72), allow_late: false, submission_mode: 'individual',
    tasks: [{ letter: 'A', criteria: [{ level: 'P', code: 'A.P1', description: 'Describe service' }] },
            { letter: 'B', criteria: [{ level: 'P', code: 'B.P1', description: 'Photo of the dish' }] }],
    questions: [], checklist: [] } }, t.token)).status === 200, 'setup: official assignment published');
  const tasks = (await rest(`tasks?select=id,letter&assignment_id=eq.${a1}&order=letter`, t.token)).json;
  const [tA, tB] = [tasks[0].id, tasks[1].id];

  // ------------------------------------------------ submissions
  const shared = `same bytes ${randomUUID()}`;
  const img1 = await file(s1, a1, tB, 'image', { dhash: H });
  const s1Files = [await file(s1, a1, tA, 'pdf', { body: shared, text: TEXT }), img1];
  const s1v1 = await submitRaw(s1, a1, s1Files);
  ok(s1v1.status === 200, 's1 submits PDF + image (with dHash)');
  ok((await pairsOf(a1)).length === 0, 'submission commits before similarity comparison runs');
  ok(failed(await rpc('store_submission_similarity_data', { p_submission: s1v1.json.id, p_files: [] }, s2.token))
     && failed(await rpc('refresh_submission_similarity', { p_submission: s1v1.json.id }, s2.token)),
     'another student cannot store fingerprints or refresh this submission');
  await processSimilarity(s1, s1v1, s1Files);
  ok((await service(`submission_files?select=dhash&path=eq.${img1.path}`))[0]?.dhash === H, 'submit_assignment stores the browser dHash of an image');
  const bad = await file(s5, a1, tB, 'image', { dhash: 'not-a-hash' });
  const longText = Array.from({ length: 6000 }, (_, i) => `word${String(i).padStart(5, '0')}`).join(' ');
  const longDoc = await file(s5, a1, tA, 'pdf', { text: longText });
  const otherDoc = await file(s5, a1, tA, 'pdf', { text: OTHER });
  ok((await submit(s5, a1, [otherDoc, longDoc, bad])).status === 200, 's5 submits unrelated work (invalid dHash string)');
  const storedLongDoc = (await service(`submission_files?select=extracted_text,shingles&path=eq.${longDoc.path}`))[0];
  ok(storedLongDoc?.extracted_text?.length === 20000 && storedLongDoc.shingles.length > 1000 && storedLongDoc.shingles.length <= 7000,
    'long text is capped at 20,000 characters and stored as bounded hashes');
  ok((await service(`submission_files?select=dhash&path=eq.${bad.path}`))[0]?.dhash === null, 'an invalid dHash is ignored (stored as null)');
  ok((await pairsOf(a1)).length === 0, 'no pair for unrelated work');

  await submit(s2, a1, [await file(s2, a1, tA, 'pdf', { body: shared, text: TEXT })]);
  let pairs = await pairsOf(a1);
  ok(pairs.length === 1 && pairs[0].kind === 'identical' && pairs[0].score === 100 && pairs[0].status === 'open', 'same sha256 → one "identical" pair at 100%');
  ok(pairs.length === 1 && pairs[0].owner_a < pairs[0].owner_b, 'pair recorded once (owner_a < owner_b)');

  await submit(s3, a1, [await file(s3, a1, tA, 'pdf', { text: NEAR })]);
  pairs = await pairsOf(a1);
  const textPairs = pairs.filter((p) => p.kind === 'text');
  ok(textPairs.length === 2 && textPairs.every((p) => p.score > 60 && p.score < 100), `reworded text → "text" pairs with both s1 and s2 (${textPairs.map((p) => p.score).join(', ')}%)`);

  const img4 = await file(s4, a1, tB, 'image', { dhash: flip(H, [1, 9, 40]) });
  await submit(s4, a1, [await file(s4, a1, tA, 'pdf', { text: OTHER.replace('cafes', 'bakeries') }), img4]);
  pairs = await pairsOf(a1);
  const imgPair = pairs.find((p) => p.kind === 'image');
  ok(imgPair && imgPair.score === Math.round((64 - 3) / 64 * 100), 'dHash distance 3 → "image" pair (95%)');
  const s4s5 = pairs.find((p) => [p.owner_a, p.owner_b].sort().join() === [s4.id, s5.id].sort().join());
  ok(s4s5?.kind === 'text', 's4 ↔ s5 near-identical texts also caught (OTHER vs one-word change)');

  const far = await file(s5, a1, tB, 'image', { dhash: flip(H, [0, 1, 2, 3, 4, 5, 6, 7]) });
  await submit(s5, a1, [await file(s5, a1, tA, 'pdf', { text: OTHER }), far]);
  ok(!(await pairsOf(a1)).some((p) => p.kind === 'image' && [p.owner_a, p.owner_b].includes(s5.id)), 'dHash distance 8 → no image pair');

  // ------------------------------------------------ students see nothing
  for (const s of [s1, s3]) {
    const r = await rest('similarity_pairs?select=id', s.token);
    ok(failed(r) || (Array.isArray(r.json) && r.json.length === 0), 'similarity_pairs: student cannot read');
    ok(failed(await rpc('similarity_list', { p_assignment: a1 }, s.token)), 'similarity_list: student blocked');
  }
  ok(failed(await rpc('similarity_resolve', { p_pair: pairs[0].id, p_status: 'not_copy' }, s1.token)), 'similarity_resolve: student blocked');
  ok(failed(await rpc('similarity_ask', { p_pair: pairs[0].id, p_question: 'لماذا؟' }, s1.token)), 'similarity_ask: student blocked');
  ok(failed(await rest('similarity_pairs', t.token, { method: 'POST', body: JSON.stringify({}) })), 'similarity_pairs: no direct insert (teacher)');

  // ------------------------------------------------ other teacher / coordinator blocked
  for (const [who, tok] of [['other teacher', t2.token], ['coordinator', A.token]]) {
    ok(failed(await rpc('similarity_list', { p_assignment: a1 }, tok)) && failed(await rpc('similarity_pair_texts', { p_pair: pairs[0].id }, tok)) &&
       failed(await rpc('similarity_resolve', { p_pair: pairs[0].id, p_status: 'confirmed' }, tok)) &&
       failed(await rpc('similarity_ask', { p_pair: pairs[0].id, p_question: 'سؤال' }, tok)), `${who}: every similarity RPC blocked`);
  }

  // ------------------------------------------------ teacher list + radar
  const list = (await rpc('similarity_list', { p_assignment: a1 }, t.token)).json;
  ok(list?.mode === 'individual' && list.pairs.length === pairs.length, 'similarity_list returns every pair');
  ok(list.pairs.every((p, i) => i === 0 || list.pairs[i - 1].score >= p.score), 'pairs sorted by percentage (highest first)');
  const ident = list.pairs.find((p) => p.kind === 'identical');
  ok(ident.a.name && ident.b.name && ident.a.first_at && ident.matches[0].file_a.path && ident.matches[0].file_a.task === 'A', 'pair has names, first submit time and file details');
  const firstSide = [ident.a, ident.b].find((x) => x.owner === s1.id);
  const secondSide = [ident.a, ident.b].find((x) => x.owner === s2.id);
  ok(new Date(firstSide.first_at) < new Date(secondSide.first_at), 'first_at shows who handed in the file first');

  let radar = (await rpc('class_radar', { p_class: k1.id }, t.token)).json;
  const row = (s) => radar.rows.find((r) => r.owner_student === s.id && r.assignment_id === a1);
  ok(row(s1)?.color === 'red' && row(s1).reason === 'similar' && row(s1).similar?.score === 100 && row(s1).similar.with === 'مستخدم sms2',
     'radar: s1 red "similar" with the highest open pair (100%, partner name)');
  ok(row(s3)?.reason === 'similar' && row(s3).similar.score < 100, 'radar: s3 red "similar" (text pair)');

  // ------------------------------------------------ texts
  const textPair = list.pairs.find((p) => p.kind === 'text' && [p.a.owner, p.b.owner].includes(s1.id) && [p.a.owner, p.b.owner].includes(s3.id));
  const texts = (await rpc('similarity_pair_texts', { p_pair: textPair.id }, t.token)).json;
  ok(texts.length === 1 && [texts[0].text_a, texts[0].text_b].sort().join('|') === [TEXT, NEAR].sort().join('|'), 'similarity_pair_texts: both extracted texts');

  // ------------------------------------------------ resolve: not_copy
  ok(err(await rpc('similarity_resolve', { p_pair: textPair.id, p_status: 'open' }, t.token)).includes('AWJ_INVALID_STATUS'), 'resolve: only not_copy / confirmed');
  const nc = await rpc('similarity_resolve', { p_pair: textPair.id, p_status: 'not_copy' }, t.token);
  ok(nc.status === 200 && nc.json.status === 'not_copy' && nc.json.resolved_by_name, '"تحققت — ليس نسخاً" closes the pair');
  const s3Files = (await service(`submission_files?select=task_id,path,file_name,sha256,extracted_text&submission_id=eq.${textPair.a.owner === s3.id ? textPair.a.submission_id : textPair.b.submission_id}`));
  await submit(s3, a1, s3Files);
  let p13 = (await pairsOf(a1)).find((p) => p.id === textPair.id);
  ok(p13?.status === 'not_copy', 'new version with the SAME files → stays "not copy"');
  await submit(s3, a1, [await file(s3, a1, tA, 'pdf', { text: NEAR2 })]);
  p13 = (await pairsOf(a1)).find((p) => p.id === textPair.id);
  ok(p13?.status === 'open' && p13.resolved_by === null, 'a NEW matching file re-opens a "not copy" pair');

  // ------------------------------------------------ resolve: confirmed (frozen record)
  const cf = await rpc('similarity_resolve', { p_pair: ident.id, p_status: 'confirmed' }, t.token);
  ok(cf.json?.status === 'confirmed', '"نسخ مؤكد" records the pair');
  await submit(s2, a1, [await file(s2, a1, tA, 'pdf', { text: 'Completely new text written by the second student about tray service in hospitals and flights.' })]);
  const kept = (await pairsOf(a1)).find((p) => p.id === ident.id);
  ok(kept?.status === 'confirmed' && kept.score === 100, 'a confirmed copy stays recorded after a new version');
  radar = (await rpc('class_radar', { p_class: k1.id }, t.token)).json;
  ok(row(s2)?.reason !== 'similar', 'radar: a confirmed pair is no longer red');

  // ------------------------------------------------ no match any more → open pair removed
  await submit(s4, a1, [await file(s4, a1, tA, 'pdf', { text: 'Gueridon service: the waiter finishes the dish on a trolley next to the guest, carving or flambeing it.' })]);
  ok(!(await pairsOf(a1)).some((p) => [p.owner_a, p.owner_b].includes(s4.id)), 'open pairs disappear when the new version no longer matches');

  // ------------------------------------------------ ask both
  ok(err(await rpc('similarity_ask', { p_pair: textPair.id, p_question: 'x' }, t.token)).includes('AWJ_INVALID_QUESTION'), 'ask: question too short rejected');
  const q = 'اشرح لي كيف كتبت الاستنتاج';
  const asked = await rpc('similarity_ask', { p_pair: textPair.id, p_question: q }, t.token);
  ok(asked.json === 2, 'ask: one question to both sides');
  for (const s of [s1, s3]) {
    const n = (await rest(`notifications?select=kind,body&assignment_id=eq.${a1}&kind=eq.question`, s.token)).json;
    ok(n.length === 1 && n[0].body === q, 'student receives the question only (no similarity wording)');
  }
  ok((await rest(`notifications?select=id&assignment_id=eq.${a1}&kind=eq.question`, s5.token)).json.length === 0, 'other students get nothing');

  // ------------------------------------------------ same group ignored (individual mode)
  const k2 = (await rpc('create_class', { p_name: 'صف المجموعة' }, t.token)).json;
  for (const s of [s1, s2]) await rpc('join_class', { p_code: k2.code }, s.token);
  await rpc('auto_group', { p_class: k2.id, p_count: 1 }, t.token);
  const a2 = randomUUID();
  await rpc('save_assignment', { p_id: a2, p_class: k2.id, p_publish: true, p_data: {
    title: 'فردي داخل مجموعة', due_at: inHours(72), allow_late: false, submission_mode: 'individual',
    tasks: [{ letter: 'A', criteria: [{ level: 'P', code: 'A.P1', description: 'Describe service' }] }], questions: [], checklist: [] } }, t.token);
  const tA2 = (await rest(`tasks?select=id&assignment_id=eq.${a2}`, t.token)).json[0].id;
  const same = `group bytes ${randomUUID()}`;
  await submit(s1, a2, [await file(s1, a2, tA2, 'pdf', { body: same, text: TEXT })]);
  await submit(s2, a2, [await file(s2, a2, tA2, 'pdf', { body: same, text: TEXT })]);
  ok((await pairsOf(a2)).length === 0, 'members of the same group are never compared');

  // ------------------------------------------------ class activity excluded
  const act = randomUUID();
  ok((await rpc('save_activity', { p_id: act, p_class: k1.id, p_title: 'نشاط', p_description: null, p_due: inHours(6) }, t.token)).status === 200, 'setup: class activity');
  const tAct = (await rest(`tasks?select=id&assignment_id=eq.${act}`, t.token)).json[0].id;
  const actBytes = `act ${randomUUID()}`;
  await submitRaw(s1, act, [await file(s1, act, tAct, 'image', { body: actBytes, dhash: H })]);
  await submitRaw(s2, act, [await file(s2, act, tAct, 'image', { body: actBytes, dhash: H })]);
  ok((await pairsOf(act)).length === 0, 'class activities: no similarity pairs');
  ok(failed(await rpc('similarity_list', { p_assignment: act }, t.token)), 'similarity_list refuses a class activity');
} catch (e) {
  ok(false, `unexpected error: ${e.message}`);
}
await finish('similarity');
