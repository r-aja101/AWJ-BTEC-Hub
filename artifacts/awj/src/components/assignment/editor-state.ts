import {
  CODE_PATTERN,
  MAX_CHECKS,
  MAX_QUESTIONS,
  TASK_LETTERS,
  ammanLocalToIso,
  autoCode,
  defaultDueLocal,
  inferVerb,
  isoToAmmanLocal,
  type AssignmentFull,
  type CriterionLevel,
  type CriterionVerb,
  type SubmissionMode,
} from '@/lib/assignments';
import type { CheckKind } from '@/lib/precheck';

export interface EdCriterion {
  key: string;
  /** Saved criterion id (kept across edits so grades/submissions stay linked). */
  id?: string;
  /** Level as saved; locked once students have submitted. */
  savedLevel?: CriterionLevel;
  level: CriterionLevel;
  code: string;
  /** Once the teacher types a code we stop regenerating it. */
  codeEdited: boolean;
  description: string;
  verb: CriterionVerb | null;
  /** Once the teacher picks a verb we stop guessing it from the text. */
  verbEdited: boolean;
}

export interface EdTask {
  key: string;
  id?: string;
  letter: string;
  title: string;
  criteria: EdCriterion[];
}

/** One teacher condition. `value` = the statement for 'confirm', a number, or a file type. */
export interface EdCheck {
  key: string;
  kind: CheckKind;
  value: string;
}

export interface EditorState {
  classId: string;
  title: string;
  dueLocal: string;
  tasks: EdTask[];
  questions: string[];
  checklist: EdCheck[];
  allowLate: boolean;
  mode: SubmissionMode;
  /** File already stored with the draft. */
  file: { path: string; name: string } | null;
  /** File picked but not uploaded yet. */
  newFile: File | null;
}

export type Errors = Record<string, string>;

let seq = 0;
const key = () => `k${++seq}`;

export function newCheck(kind: CheckKind): EdCheck {
  return { key: key(), kind, value: kind === 'min_files' ? '2' : kind === 'min_words' ? '300' : kind === 'file_type' ? 'pdf' : '' };
}

export function newCriterion(level: CriterionLevel = 'P'): EdCriterion {
  return { key: key(), level, code: '', codeEdited: false, description: '', verb: null, verbEdited: false };
}

/** Regenerate automatic codes: A.P1, A.P2, A.M1 ... by level order inside the task. */
export function renumber(task: EdTask): EdTask {
  const counts: Record<CriterionLevel, number> = { P: 0, M: 0, D: 0 };
  return {
    ...task,
    criteria: task.criteria.map((c) => {
      counts[c.level] += 1;
      return c.codeEdited ? c : { ...c, code: autoCode(task.letter, c.level, counts[c.level]) };
    }),
  };
}

/** Letters follow position (A, B, C...); automatic codes follow the letter. */
export function relabel(tasks: EdTask[]): EdTask[] {
  return tasks.map((t, i) => renumber({ ...t, letter: TASK_LETTERS[i] }));
}

export function newTask(index: number): EdTask {
  return renumber({ key: key(), letter: TASK_LETTERS[index], title: '', criteria: [newCriterion('P')] });
}

export function emptyState(classId: string): EditorState {
  return {
    classId,
    title: '',
    dueLocal: defaultDueLocal(),
    tasks: [newTask(0), newTask(1)],
    questions: [],
    checklist: [],
    allowLate: false,
    mode: 'individual',
    file: null,
    newFile: null,
  };
}

export function fromAssignment(a: AssignmentFull): EditorState {
  const tasks: EdTask[] = a.tasks.map((t) => {
    const criteria: EdCriterion[] = t.criteria.map((c) => ({
      key: key(),
      id: c.id,
      savedLevel: c.level,
      level: c.level,
      code: c.code,
      codeEdited: c.code !== '',
      description: c.description,
      verb: c.verb,
      verbEdited: c.verb !== inferVerb(c.description),
    }));
    return { key: key(), id: t.id, letter: t.letter, title: t.title ?? '', criteria: criteria.length ? criteria : [newCriterion('P')] };
  });
  // Saved codes that still match the automatic pattern keep updating automatically.
  const fixed = tasks.map((t) => {
    const auto = renumber({ ...t, criteria: t.criteria.map((c) => ({ ...c, codeEdited: false })) });
    return { ...t, criteria: t.criteria.map((c, i) => (c.code === '' || c.code === auto.criteria[i].code ? { ...auto.criteria[i] } : c)) };
  });
  return {
    classId: a.class_id,
    title: a.title,
    dueLocal: a.due_at ? isoToAmmanLocal(a.due_at) : defaultDueLocal(),
    tasks: fixed.length ? fixed : [newTask(0)],
    questions: a.understanding_questions.map((q) => q.question),
    checklist: a.checklist_items.map((c) => ({ key: key(), kind: c.kind, value: c.kind === 'confirm' ? c.text : (c.value ?? '') })),
    allowLate: a.allow_late,
    mode: a.submission_mode,
    file: a.file_path && a.file_name ? { path: a.file_path, name: a.file_name } : null,
    newFile: null,
  };
}

export interface Payload {
  title: string;
  due_at: string | null;
  allow_late: boolean;
  submission_mode: SubmissionMode;
  file_path: string | null;
  file_name: string | null;
  tasks: {
    id?: string;
    letter: string;
    title: string | null;
    criteria: { id?: string; level: CriterionLevel; code: string; description: string; verb: CriterionVerb | null }[];
  }[];
  questions: string[];
  checklist: { kind: CheckKind; value: string | null; text: string }[];
}

/**
 * Validate for "save draft" or "publish" and build the RPC payload.
 * Blank criteria/questions/checks are dropped. On publish, completely empty tasks are dropped.
 */
export function validate(
  s: EditorState,
  publish: boolean,
  classGroups: number,
  /** Saved deadline of a published assignment: an unchanged (even past) deadline is fine. */
  savedDueLocal: string | null = null,
): { errors: Errors; payload: Payload } {
  const errors: Errors = {};
  if (!s.classId) errors.class = 'اختر الصف';
  const title = s.title.trim();
  if (!title) errors.title = 'اكتب اسم الواجب';
  else if (title.length < 2 || title.length > 120) errors.title = 'من 2 إلى 120 حرفاً';

  const dueIso = s.dueLocal ? ammanLocalToIso(s.dueLocal) : null;
  if (publish) {
    if (!dueIso) errors.due = 'اختر موعد التسليم';
    else if (new Date(dueIso).getTime() <= Date.now() && s.dueLocal !== savedDueLocal) errors.due = 'الموعد يجب أن يكون بعد الآن';
  }

  const seen = new Map<string, string>();
  let total = 0;
  let firstTextKey: string | null = null;
  const tasks: Payload['tasks'] = [];
  for (const t of s.tasks) {
    const criteria: Payload['tasks'][number]['criteria'] = [];
    for (const c of t.criteria) {
      firstTextKey ??= c.key;
      const text = c.description.trim();
      if (!text) continue;
      if (text.length < 2) errors[`text:${c.key}`] = 'النص قصير جداً';
      else if (text.length > 1000) errors[`text:${c.key}`] = 'النص طويل جداً';
      const code = c.code.trim().toUpperCase();
      if (!CODE_PATTERN.test(code)) errors[`code:${c.key}`] = 'كود غير صالح، مثل A.P1';
      else if (seen.has(code)) errors[`code:${c.key}`] = 'الكود مكرر';
      else seen.set(code, c.key);
      criteria.push({ id: c.id, level: c.level, code, description: text, verb: c.verb });
    }
    total += criteria.length;
    const taskTitle = t.title.trim();
    if (taskTitle.length > 200) errors[`task:${t.key}`] = 'العنوان طويل جداً';
    if (publish && criteria.length === 0) {
      if (taskTitle) errors[`task:${t.key}`] = 'أضف معياراً لهذه المهمة أو احذفها';
      continue; // empty task: dropped on publish
    }
    tasks.push({ id: t.id, letter: t.letter, title: taskTitle || null, criteria });
  }
  if (publish && total === 0) errors[firstTextKey ? `text:${firstTextKey}` : 'criteria'] = 'اكتب نص معيار واحد على الأقل';

  const questions: string[] = [];
  s.questions.slice(0, MAX_QUESTIONS).forEach((q, i) => {
    const v = q.trim();
    if (!v) return;
    if (v.length < 2 || v.length > 500) errors[`q:${i}`] = 'من 2 إلى 500 حرف';
    questions.push(v);
  });
  const checklist: Payload['checklist'] = [];
  s.checklist.slice(0, MAX_CHECKS).forEach((c) => {
    const v = c.value.trim();
    if (c.kind === 'confirm') {
      if (!v) return; // blank statement: dropped
      if (v.length < 2 || v.length > 200) errors[`c:${c.key}`] = 'من 2 إلى 200 حرف';
      checklist.push({ kind: 'confirm', value: null, text: v });
      return;
    }
    const n = Number(v);
    if (c.kind === 'min_files' && !(Number.isInteger(n) && n >= 1 && n <= 30)) errors[`c:${c.key}`] = 'رقم من 1 إلى 30';
    else if (c.kind === 'min_words' && !(Number.isInteger(n) && n >= 1 && n <= 20000)) errors[`c:${c.key}`] = 'رقم من 1 إلى 20000';
    else if (c.kind === 'file_type' && !v) errors[`c:${c.key}`] = 'اختر نوع الملف';
    checklist.push({ kind: c.kind, value: c.kind === 'file_type' ? v : String(n), text: '' });
  });

  if (publish && s.mode === 'group' && classGroups === 0) errors.mode = 'وزّع طلاب الصف على مجموعات أولاً';

  return {
    errors,
    payload: {
      title,
      due_at: dueIso,
      allow_late: s.allowLate,
      submission_mode: s.mode,
      file_path: s.file?.path ?? null,
      file_name: s.file?.name ?? null,
      tasks,
      questions,
      checklist,
    },
  };
}

/** Turn an 'AWJ_*' error from save_assignment into a field error. */
export function serverError(message: string, s: EditorState): Errors {
  const [code, arg] = (message.match(/AWJ_[A-Z_]+(:[^\s"]*)?/)?.[0] ?? '').split(':');
  const findCrit = (c: string) => s.tasks.flatMap((t) => t.criteria).find((x) => x.code.trim().toUpperCase() === c);
  switch (code) {
    case 'AWJ_INVALID_TITLE':
      return { title: 'اكتب اسم الواجب' };
    case 'AWJ_INVALID_DUE':
      return { due: 'اختر موعد التسليم' };
    case 'AWJ_DUE_PAST':
      return { due: 'الموعد يجب أن يكون بعد الآن' };
    case 'AWJ_NO_GROUPS':
      return { mode: 'وزّع طلاب الصف على مجموعات أولاً' };
    case 'AWJ_INVALID_FILE':
      return { file: 'تعذّر حفظ الملف، اختره مرة أخرى' };
    case 'AWJ_DUPLICATE_CODE': {
      const c = arg && findCrit(arg);
      return c ? { [`code:${c.key}`]: 'الكود مكرر' } : { form: 'يوجد كود معيار مكرر' };
    }
    case 'AWJ_INVALID_CODE': {
      const c = arg && findCrit(arg);
      return c ? { [`code:${c.key}`]: 'كود غير صالح، مثل A.P1' } : { form: 'يوجد كود معيار غير صالح' };
    }
    case 'AWJ_EMPTY_TASK': {
      const t = s.tasks.find((x) => x.letter === arg);
      return t ? { [`task:${t.key}`]: 'أضف معياراً لهذه المهمة أو احذفها' } : { form: 'كل مهمة تحتاج معياراً' };
    }
    case 'AWJ_NO_CRITERIA':
      return { criteria: 'اكتب نص معيار واحد على الأقل' };
    case 'AWJ_ALREADY_PUBLISHED':
      return { form: 'هذا الواجب منشور مسبقاً' };
    case 'AWJ_TASK_HAS_SUBMISSIONS': {
      const t = s.tasks.find((x) => x.letter === arg);
      return { form: `لا يمكن حذف المهمة ${arg ?? ''}: عليها تسليمات من الطلاب`, ...(t ? { [`task:${t.key}`]: 'عليها تسليمات، لا يمكن حذفها' } : {}) };
    }
    case 'AWJ_CRITERION_HAS_SUBMISSIONS':
      return { form: `لا يمكن حذف المعيار ${arg ?? ''}: عليه تسليمات من الطلاب` };
    case 'AWJ_LOCKED_LEVEL': {
      const c = arg && findCrit(arg);
      return c ? { [`code:${c.key}`]: 'لا يمكن تغيير المستوى بعد وجود تسليمات' } : { form: 'لا يمكن تغيير مستوى معيار بعد وجود تسليمات' };
    }
    case 'AWJ_LOCKED_MODE':
      return { mode: 'لا يمكن تغيير طريقة التسليم بعد وجود تسليمات' };
    case 'AWJ_LOCKED_CLASS':
      return { class: 'لا يمكن نقل الواجب لصف آخر بعد وجود تسليمات' };
    default:
      return { form: 'تعذّر الحفظ، حاول مرة أخرى' };
  }
}
