// Live security checks for classes, groups and joining by class code (milestone 2).
// Run all: pnpm --filter @workspace/scripts run rls-test
import { tag, ok, failed, rest, rpc, visible, newSchool, newMember, finish } from './lib.mjs';

try {
  // --- setup: school A (2 teachers, 7 students, 1 pending, 1 coordinator) and school B
  const A = await newSchool('cA'), B = await newSchool('cB');
  const tA = await newMember('ta', A.school, A.token, 'teacher');
  const tA2 = await newMember('ta2', A.school, A.token, 'teacher');
  const st = [];
  for (let i = 0; i < 7; i++) st.push(await newMember(`sa${i}`, A.school, A.token, 'student'));
  const pend = await newMember('pa', A.school, A.token, null);
  const tB = await newMember('tb', B.school, B.token, 'teacher');
  const sB = await newMember('sb', B.school, B.token, 'student');

  // --- create class
  const c1 = await rpc('create_class', { p_name: 'الحادي عشر أ', p_unit: null }, tA.token);
  const k1 = c1.json;
  ok(c1.status === 200 && /^[A-Z2-9]{6}$/.test(k1.code) && k1.unit_name === null && k1.school_id === A.school.id, 'teacher creates a class with name only and gets a 6-char code');
  const k2 = (await rpc('create_class', { p_name: 'الثاني عشر', p_unit: 'Unit 4: Programming' }, tA.token)).json;
  ok(k2.unit_name === 'Unit 4: Programming' && k2.code !== k1.code, 'optional unit name is stored; codes are unique');
  const kB = (await rpc('create_class', { p_name: 'صف مدرسة ب' }, tB.token)).json;
  ok(failed(await rpc('create_class', { p_name: 'x' }, tA.token)), 'too-short class name rejected');
  ok(failed(await rpc('create_class', { p_name: 'صف' }, st[0].token)) && failed(await rpc('create_class', { p_name: 'صف' }, A.token)) &&
     failed(await rpc('create_class', { p_name: 'صف' }, pend.token)) && failed(await rpc('create_class', { p_name: 'صف' })), 'student, coordinator, pending user and anon cannot create classes');
  const direct = await rest('classes', st[0].token, { method: 'POST', body: JSON.stringify({ school_id: A.school.id, teacher_id: st[0].id, name: 'صف مزور', code: 'ABCDEF' }) });
  ok(failed(direct), 'nobody can insert classes directly');

  // --- join by code
  const j = await rpc('join_class', { p_code: k1.code.toLowerCase() + ' ' }, st[0].token);
  ok(j.status === 200 && j.json.class_name === 'الحادي عشر أ' && j.json.teacher_name === 'مستخدم ta' && j.json.already_member === false, 'student joins by code (case/space-insensitive) and gets class + teacher name');
  ok((await rpc('join_class', { p_code: k1.code }, st[0].token)).json.already_member === true, 're-joining is harmless and says already member');
  for (let i = 1; i < 7; i++) await rpc('join_class', { p_code: k1.code }, st[i].token);
  ok(failed(await rpc('join_class', { p_code: 'ZZZZZZ' }, st[1].token)), 'wrong code rejected');
  ok(failed(await rpc('join_class', { p_code: kB.code }, st[1].token)), 'student cannot join a class of another school');
  ok(failed(await rpc('join_class', { p_code: k1.code }, sB.token)), 'student of another school cannot join with a leaked code');
  ok(failed(await rpc('join_class', { p_code: k1.code }, pend.token)) && failed(await rpc('join_class', { p_code: k1.code }, tA2.token)) && failed(await rpc('join_class', { p_code: k1.code })), 'pending user, teacher and anon cannot join');
  ok(failed(await rest('class_members', st[0].token, { method: 'POST', body: JSON.stringify({ class_id: k2.id, student_id: st[0].id }) })), 'student cannot insert a membership directly');

  // --- what each person sees
  ok(await visible('classes?select=id', tA.token) === 2, 'teacher sees own 2 classes');
  ok(await visible(`class_members?select=student_id&class_id=eq.${k1.id}`, tA.token) === 7, 'teacher sees all 7 members of own class');
  const roster = (await rest(`class_members?select=student_id,profiles(full_name)&class_id=eq.${k1.id}`, tA.token)).json;
  ok(roster.every((r) => r.profiles?.full_name), 'teacher sees names of students in own class');
  ok(await visible(`profiles?select=id&id=eq.${pend.id}`, tA.token) === 0, 'teacher cannot see a student who is not in their classes');
  ok(await visible('classes?select=id', tA2.token) === 0 && await visible(`class_members?select=student_id&class_id=eq.${k1.id}`, tA2.token) === 0 &&
     await visible(`profiles?select=id&id=eq.${st[0].id}`, tA2.token) === 0, 'another teacher of the same school sees nothing of it');
  ok(await visible('classes?select=id', tB.token) === 1 && await visible(`classes?select=id&id=eq.${k1.id}`, tB.token) === 0 &&
     await visible(`class_members?select=student_id&class_id=eq.${k1.id}`, tB.token) === 0, 'teacher of another school sees nothing of it');
  ok(await visible('classes?select=id', A.token) === 0 && await visible('classes?select=id', B.token) === 0, 'coordinators do not read class data');
  ok(await visible('classes?select=id', st[0].token) === 1 && await visible('class_members?select=student_id', st[0].token) === 1, 'student sees only own class and own membership');
  ok(await visible('profiles?select=id', st[0].token) === 1, 'student sees no other profiles (not classmates, not teacher)');
  const mine = (await rpc('my_classes', {}, st[0].token)).json;
  ok(mine.length === 1 && mine[0].class_name === 'الحادي عشر أ' && mine[0].teacher_name === 'مستخدم ta' && mine[0].group_name === null, 'my_classes gives class + teacher name, no group yet');
  ok(await visible('classes?select=id', pend.token) === 0 && (await rpc('my_classes', {}, pend.token)).json.length === 0, 'pending user sees no classes');
  for (const t of [undefined]) ok(await visible('classes?select=id', t) === 0 && await visible('class_members?select=student_id', t) === 0 && await visible('groups?select=id', t) === 0, 'anon sees no classes, members or groups');

  // --- automatic groups
  const placed = await rpc('auto_group', { p_class: k1.id, p_count: 3 }, tA.token);
  ok(placed.json === 7, 'auto_group places all 7 students');
  const groups = (await rest(`groups?select=id,name,position&class_id=eq.${k1.id}&order=position`, tA.token)).json;
  const members = (await rest(`class_members?select=student_id,group_id&class_id=eq.${k1.id}`, tA.token)).json;
  const sizes = groups.map((g) => members.filter((m) => m.group_id === g.id).length).sort();
  ok(groups.length === 3 && groups[0].name === 'المجموعة 1' && JSON.stringify(sizes) === '[2,2,3]', 'groups are balanced (3/2/2) and named المجموعة 1..3');
  ok((await rpc('auto_group', { p_class: k1.id, p_count: 2 }, tA.token)).json === 7 && await visible(`groups?select=id&class_id=eq.${k1.id}`, tA.token) === 2, 're-distributing replaces the groups');
  // Late joiner goes to the smallest group (4/3 -> 4/4).
  const late = await newMember('salate', A.school, A.token, 'student');
  const lj = (await rpc('join_class', { p_code: k1.code }, late.token)).json;
  const sizesAfter = await (async () => {
    const gs = (await rest(`groups?select=id,name&class_id=eq.${k1.id}`, tA.token)).json;
    const ms = (await rest(`class_members?select=student_id,group_id&class_id=eq.${k1.id}`, tA.token)).json;
    return { gs, ms, sizes: gs.map((g) => ms.filter((m) => m.group_id === g.id).length).sort() };
  })();
  const lateGroup = sizesAfter.ms.find((m) => m.student_id === late.id)?.group_id;
  ok(JSON.stringify(sizesAfter.sizes) === '[4,4]' && lateGroup && lj.group_name === sizesAfter.gs.find((g) => g.id === lateGroup).name, 'late joiner is placed in the smallest group and told its name');
  const k3 = (await rpc('create_class', { p_name: 'صف بلا مجموعات' }, tA.token)).json;
  const nj = (await rpc('join_class', { p_code: k3.code }, late.token)).json;
  ok(nj.group_name === null && (await rest(`class_members?select=group_id&class_id=eq.${k3.id}`, tA.token)).json[0].group_id === null, 'joining a class without groups leaves the student without a group');
  ok(failed(await rpc('auto_group', { p_class: k1.id, p_count: 0 }, tA.token)) && failed(await rpc('auto_group', { p_class: k1.id, p_count: 21 }, tA.token)), 'group count must be 1..20');
  ok(failed(await rpc('auto_group', { p_class: k1.id, p_count: 2 }, tA2.token)) && failed(await rpc('auto_group', { p_class: k1.id, p_count: 2 }, tB.token)) &&
     failed(await rpc('auto_group', { p_class: k1.id, p_count: 2 }, st[0].token)) && failed(await rpc('auto_group', { p_class: k1.id, p_count: 2 }, A.token)), 'only the class teacher can distribute');

  // --- moving a student
  const g2 = (await rest(`groups?select=id,position&class_id=eq.${k1.id}&order=position`, tA.token)).json;
  const s0group = (await rest(`class_members?select=group_id&class_id=eq.${k1.id}&student_id=eq.${st[0].id}`, tA.token)).json[0].group_id;
  const target = g2.find((g) => g.id !== s0group).id;
  ok((await rpc('move_student', { p_class: k1.id, p_student: st[0].id, p_group: target }, tA.token)).status === 204 &&
     (await rest(`class_members?select=group_id&class_id=eq.${k1.id}&student_id=eq.${st[0].id}`, tA.token)).json[0].group_id === target, 'teacher moves a student to another group');
  ok((await rpc('move_student', { p_class: k1.id, p_student: st[1].id, p_group: null }, tA.token)).status === 204, 'teacher can leave a student without a group');
  await rpc('auto_group', { p_class: k2.id, p_count: 2 }, tA.token);
  const otherClassGroup = (await rest(`groups?select=id&class_id=eq.${k2.id}`, tA.token)).json[0].id;
  ok(failed(await rpc('move_student', { p_class: k1.id, p_student: st[0].id, p_group: otherClassGroup }, tA.token)), 'cannot move into a group of another class');
  ok(failed(await rpc('move_student', { p_class: k1.id, p_student: pend.id, p_group: target }, tA.token)), 'cannot move someone who is not in the class');
  ok(failed(await rpc('move_student', { p_class: k1.id, p_student: st[2].id, p_group: target }, tA2.token)) && failed(await rpc('move_student', { p_class: k1.id, p_student: st[2].id, p_group: target }, st[2].token)), 'other teacher / student cannot move students');
  const patch = await rest(`class_members?class_id=eq.${k1.id}&student_id=eq.${st[2].id}`, st[2].token, { method: 'PATCH', body: JSON.stringify({ group_id: target }), headers: { Prefer: 'return=representation' } });
  ok(failed(patch) || patch.json.length === 0, 'student cannot change own group directly');

  // --- student sees only own group
  ok(await visible('groups?select=id', st[0].token) === 1 && (await rest('groups?select=id', st[0].token)).json[0].id === target, 'student sees only own group');
  ok((await rpc('my_classes', {}, st[0].token)).json[0].group_name?.startsWith('المجموعة'), 'my_classes shows the group name');
  ok(await visible('groups?select=id', st[1].token) === 0, 'student without a group sees no groups');

  // --- disabled / role-changed users lose access
  await rpc('set_user_disabled', { p_id: st[3].id, p_disabled: true }, A.token);
  ok(await visible('classes?select=id', st[3].token) === 0 && await visible('class_members?select=student_id', st[3].token) === 0 &&
     (await rpc('my_classes', {}, st[3].token)).json.length === 0 && failed(await rpc('join_class', { p_code: k2.code }, st[3].token)), 'disabled student sees nothing and cannot join');
  await rpc('set_user_disabled', { p_id: tA.id, p_disabled: true }, A.token);
  ok(await visible('classes?select=id', tA.token) === 0 && failed(await rpc('auto_group', { p_class: k1.id, p_count: 2 }, tA.token)), 'disabled teacher sees nothing and cannot manage the class');
  await rpc('set_user_disabled', { p_id: tA.id, p_disabled: false }, A.token);
  ok(await visible('classes?select=id', tA.token) === 3, 're-enabled teacher sees classes again');

  ok(failed(await rpc('teaches_class', { p_class: k1.id })) && failed(await rpc('my_classes', {})), 'anon cannot call class functions');
} finally {
  await finish('classes');
}
