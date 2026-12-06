export type CriterionLevel = 'P' | 'M' | 'D';
export type CriterionVerb = 'describe' | 'explain' | 'analyse' | 'justify' | 'evaluate';
export type SubmissionMode = 'individual' | 'group';
export type AssignmentStatus = 'draft' | 'published';

export const LEVELS: CriterionLevel[] = ['P', 'M', 'D'];
export const LEVEL_LABELS: Record<CriterionLevel, string> = { P: 'Pass', M: 'Merit', D: 'Distinction' };
export const VERB_LABELS: Record<CriterionVerb, string> = {
  describe: 'يصف',
  explain: 'يشرح',
  analyse: 'يحلل',
  justify: 'يبرر',
  evaluate: 'يقيّم',
};
export const TASK_LETTERS = 'ABCDEFGHIJ';
export const MAX_QUESTIONS = 3;
export const MAX_CHECKS = 10;
export const MAX_FILE_MB = 25;
export const FILES_BUCKET = 'assignment-files';

// ---------------------------------------------------------------- rows (as read from Supabase)

export interface CriterionRow {
  id: string;
  position: number;
  level: CriterionLevel;
  code: string;
  description: string;
  verb: CriterionVerb | null;
}
export interface TaskRow {
  id: string;
  letter: string;
  title: string | null;
  criteria: CriterionRow[];
}
export interface AssignmentRow {
  id: string;
  class_id: string;
  title: string;
  due_at: string | null;
  status: AssignmentStatus;
  /** 019: internal verification before publishing ('pending' / 'changes' while still a draft). */
  iv_state?: 'none' | 'pending' | 'changes' | 'approved';
  iv_note?: string | null;
  allow_late: boolean;
  submission_mode: SubmissionMode;
  file_path: string | null;
  file_name: string | null;
  published_at: string | null;
  created_at: string;
  /** 'activity' = quick class activity (migration 013): one hidden task, no criteria, no grading. */
  kind: 'official' | 'activity';
  description: string | null;
  qr_token: string;
}
export interface AssignmentFull extends AssignmentRow {
  tasks: TaskRow[];
  understanding_questions: { id: string; position: number; question: string }[];
  checklist_items: { position: number; text: string; kind: import('@/lib/precheck').CheckKind; value: string | null }[];
}

export const ASSIGNMENT_FULL_SELECT =
  '*, tasks(id,letter,title,criteria(id,position,level,code,description,verb)), understanding_questions(id,position,question), checklist_items(position,text,kind,value)';

/** Sort nested rows (PostgREST does not order embedded resources by default). */
export function sortAssignment(a: AssignmentFull): AssignmentFull {
  return {
    ...a,
    tasks: [...a.tasks]
      .sort((x, y) => x.letter.localeCompare(y.letter))
      .map((t) => ({ ...t, criteria: [...t.criteria].sort((x, y) => x.position - y.position) })),
    understanding_questions: [...a.understanding_questions].sort((x, y) => x.position - y.position),
    checklist_items: [...a.checklist_items].sort((x, y) => x.position - y.position),
  };
}

// ---------------------------------------------------------------- criterion verbs

const VERB_WORDS: [CriterionVerb, string[]][] = [
  ['describe', ['describe', 'describes', 'describing', 'يصف', 'صف', 'وصف', 'تصف', 'يوصف']],
  ['explain', ['explain', 'explains', 'explaining', 'يشرح', 'اشرح', 'شرح', 'تشرح', 'يفسر', 'فسر']],
  ['analyse', ['analyse', 'analyze', 'analyses', 'analyzes', 'analysing', 'analyzing', 'يحلل', 'حلل', 'تحليل', 'تحلل']],
  ['justify', ['justify', 'justifies', 'justifying', 'يبرر', 'برر', 'تبرير', 'تبرر']],
  ['evaluate', ['evaluate', 'evaluates', 'evaluating', 'assess', 'assesses', 'يقيم', 'قيم', 'تقييم', 'تقيم']],
];
const VERB_LOOKUP = new Map(VERB_WORDS.flatMap(([verb, words]) => words.map((w) => [w, verb] as const)));

function normalizeWord(w: string) {
  return w
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '') // harakat, tatweel
    .replace(/[أإآ]/g, 'ا')
    .replace(/[^\p{L}]/gu, '');
}

/** Guess the command verb from the first words of a criterion ("Explain...", "أن يحلل..."). */
export function inferVerb(text: string): CriterionVerb | null {
  const words = text.trim().split(/\s+/).slice(0, 4);
  for (const raw of words) {
    const verb = VERB_LOOKUP.get(normalizeWord(raw));
    if (verb) return verb;
  }
  return null;
}

// ---------------------------------------------------------------- codes

export const CODE_PATTERN = /^[A-Z0-9.\-]{1,12}$/;
export const autoCode = (letter: string, level: CriterionLevel, n: number) => `${letter}.${level}${n}`;

// ---------------------------------------------------------------- Amman time

const TZ = 'Asia/Amman';

function ammanParts(d: Date) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: TZ,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)!.value;
  return { y: get('year'), mo: get('month'), d: get('day'), h: get('hour'), mi: get('minute'), s: get('second') };
}

/** "YYYY-MM-DDTHH:mm" wall-clock time in Amman for an instant (value for datetime-local). */
export function isoToAmmanLocal(iso: string): string {
  const p = ammanParts(new Date(iso));
  return `${p.y}-${p.mo}-${p.d}T${p.h}:${p.mi}`;
}

/** Amman wall-clock "YYYY-MM-DDTHH:mm" → ISO instant. */
export function ammanLocalToIso(local: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(local);
  if (!m) return null;
  const guess = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
  const p = ammanParts(new Date(guess));
  const asUtc = Date.UTC(+p.y, +p.mo - 1, +p.d, +p.h, +p.mi, +p.s);
  const offset = asUtc - guess; // Amman offset at that moment
  return new Date(guess - offset).toISOString();
}

/** Default deadline: 7 days from now at 11:59 pm Amman time. */
export function defaultDueLocal(): string {
  return `${isoToAmmanLocal(new Date(Date.now() + 7 * 86400e3).toISOString()).slice(0, 10)}T23:59`;
}

export function formatDue(iso: string) {
  return new Intl.DateTimeFormat('ar-JO-u-nu-latn', {
    timeZone: TZ,
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(iso));
}

/** "باقي 3 أيام" / "باقي 5 ساعات" / "انتهى الموعد". */
export function timeLeft(iso: string, now = Date.now()): { text: string; past: boolean; soon: boolean } {
  const ms = new Date(iso).getTime() - now;
  if (ms <= 0) return { text: 'انتهى الموعد', past: true, soon: false };
  const hours = Math.floor(ms / 3600e3);
  if (hours < 1) return { text: `باقي ${Math.max(1, Math.round(ms / 60e3))} دقيقة`, past: false, soon: true };
  if (hours < 48) return { text: `باقي ${hours} ساعة`, past: false, soon: hours < 24 };
  const days = Math.floor(hours / 24);
  return { text: `باقي ${days} ${days <= 10 ? 'أيام' : 'يوماً'}`, past: false, soon: false };
}
