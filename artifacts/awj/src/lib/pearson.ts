/**
 * Pearson rules shown in the UI (the database enforces the rest).
 * After assessment, feedback must not tell the learner how to improve: a sentence that starts
 * with an imperative ("أضف…"، "وضّح…"، "يجب…") gets a warning. Activities are exempt.
 */
export const PEARSON_IMPERATIVE_WARNING = 'قواعد Pearson تمنع توجيه الطالب لكيفية التحسين بعد التقييم';

export const STUDENT_DECLARATION =
  'أقرّ بأن هذا العمل من إنتاجي، وذكرت بوضوح أي مصادر وأي أدوات ذكاء اصطناعي استخدمتها، وأفهم أن الإقرار الكاذب يُعد غشاً.';
export const TEACHER_DECLARATION = 'أؤكد أن هذا العمل أصيل ومن إنتاج الطالب.';

/** Without diacritics/tatweel, with the hamza forms of alef unified. */
function normalize(s: string) {
  return s
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .trim();
}

// Imperatives and "you should" openers teachers commonly write (normalized). Words that are also
// common nouns/adjectives (غير، بين، صف، قيم) are left out on purpose.
const WORDS = new Set(
  [
    'اضف', 'اربط', 'وضح', 'استخدم', 'قارن', 'اذكر', 'اشرح', 'حاول', 'راجع', 'انتبه', 'ركز', 'عدل', 'اعد', 'اكتب',
    'حسن', 'تاكد', 'ابحث', 'قدم', 'برر', 'اكمل', 'صحح', 'استمر', 'تجنب', 'حلل', 'فكر', 'اقرا', 'ارفق', 'ادرج',
    'حدد', 'نظم', 'رتب', 'ناقش', 'وسع', 'طور', 'ادعم', 'اجعل', 'ابدا', 'احرص', 'اهتم', 'تذكر', 'استعن', 'اعتمد',
    'زد', 'قلل', 'خذ', 'لاحظ', 'اختصر', 'فصل', 'بسط', 'اختر', 'استبدل', 'احذف', 'غير', 'يجب', 'عليك', 'ينبغي', 'لازم',
    'يفضل', 'يستحسن', 'نوصي', 'انصحك', 'حاولي', 'اضيفي', 'وضحي', 'اشرحي', 'اذكري',
  ].map(normalize),
);
WORDS.delete('غير'); // "غير مرتبط" is descriptive
const PHRASES = ['لا تنس', 'لا تنسي', 'من الافضل', 'الافضل ان', 'في المرة القادمة', 'المرة القادمة', 'كان عليك', 'كان يجب', 'من المهم ان'].map(normalize);

/** True when one of the sentences starts with an imperative / an instruction to the learner. */
export function startsWithImperative(text: string): boolean {
  return text
    .split(/[\n.!؟?؛;:]+/)
    .map((x) => normalize(x).replace(/^[\s\-–—•*«»"'()\d]+/, ''))
    .filter(Boolean)
    .some((seg) => {
      if (PHRASES.some((p) => seg === p || seg.startsWith(`${p} `))) return true;
      const first = seg.split(/\s+/)[0].replace(/[،,]$/, '');
      if (WORDS.has(first)) return true;
      // "ويجب…" / "فأضف…"
      return /^[وف]/.test(first) && WORDS.has(first.slice(1));
    });
}
