import { supabase, supabaseAnonKey, supabaseUrl } from '@/lib/supabase';
import type { StatusTone } from '@/components/shared';

export const SUBMISSIONS_BUCKET = 'submission-files';
export const MAX_VIDEO_BYTES = 50 * 1024 * 1024;
export const MAX_OTHER_BYTES = 10 * 1024 * 1024;
export const MAX_TEXT_CHARS = 20_000;

export type FileKind = 'image' | 'pdf' | 'word' | 'powerpoint' | 'video';

export const ACCEPT =
  'image/*,application/pdf,.pdf,.doc,.docx,.ppt,.pptx,video/mp4,video/quicktime,.mp4,.mov,' +
  'application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,' +
  'application/vnd.ms-powerpoint,application/vnd.openxmlformats-officedocument.presentationml.presentation';

const BY_EXT: Record<string, { mime: string; kind: FileKind }> = {
  jpg: { mime: 'image/jpeg', kind: 'image' },
  jpeg: { mime: 'image/jpeg', kind: 'image' },
  png: { mime: 'image/png', kind: 'image' },
  webp: { mime: 'image/webp', kind: 'image' },
  gif: { mime: 'image/gif', kind: 'image' },
  heic: { mime: 'image/heic', kind: 'image' },
  heif: { mime: 'image/heif', kind: 'image' },
  pdf: { mime: 'application/pdf', kind: 'pdf' },
  doc: { mime: 'application/msword', kind: 'word' },
  docx: { mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', kind: 'word' },
  ppt: { mime: 'application/vnd.ms-powerpoint', kind: 'powerpoint' },
  pptx: { mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', kind: 'powerpoint' },
  mp4: { mime: 'video/mp4', kind: 'video' },
  mov: { mime: 'video/quicktime', kind: 'video' },
};
const ALLOWED_MIMES = new Set(Object.values(BY_EXT).map((x) => x.mime));

const extOf = (name: string) => (name.includes('.') ? name.split('.').pop()!.toLowerCase() : '');

export function similarityWords(text: string | null | undefined): string[] {
  const normalized = (text ?? '')
    .slice(0, MAX_TEXT_CHARS)
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
  return normalized ? normalized.split(/\s+/) : [];
}

export const similarityWordCount = (text: string | null | undefined) => similarityWords(text).length;

/** Kind + the MIME type we upload with (phones sometimes report an empty or odd type). */
export function classify(file: File): { mime: string; kind: FileKind } | null {
  const type = file.type.toLowerCase();
  if (ALLOWED_MIMES.has(type)) return Object.values(BY_EXT).find((x) => x.mime === type)!;
  return BY_EXT[extOf(file.name)] ?? null;
}

export const KIND_LABELS: Record<FileKind, string> = {
  image: 'صورة',
  pdf: 'PDF',
  word: 'Word',
  powerpoint: 'PowerPoint',
  video: 'فيديو',
};

export function formatSize(bytes: number) {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** Arabic reason a file can't be uploaded, or null when it is fine. */
export function fileProblem(file: Blob, kind: FileKind): string | null {
  if (kind === 'video' && file.size > MAX_VIDEO_BYTES) return 'الفيديو أكبر من 50MB';
  if (kind !== 'video' && file.size > MAX_OTHER_BYTES) return 'الملف أكبر من 10MB';
  return null;
}

/** Shrink photos before upload. Falls back to the original when compression fails (e.g. HEIC). */
export async function compressImage(file: File): Promise<File> {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type) || file.size < 300 * 1024) return file;
  try {
    const { default: imageCompression } = await import('browser-image-compression');
    const out = await imageCompression(file, { maxSizeMB: 1.5, maxWidthOrHeight: 2560, useWebWorker: true, initialQuality: 0.85 });
    return out.size < file.size ? new File([out], file.name, { type: out.type || file.type }) : file;
  } catch {
    return file;
  }
}

export async function sha256Hex(blob: Blob): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Plain text of PDF / .docx files for the similarity check later. Never throws. */
export async function extractText(file: Blob, kind: FileKind, name: string): Promise<string | null> {
  return (await readText(file, kind, name)).text;
}

async function extractDocxText(file: Blob): Promise<string> {
  let mammothMessage = '';
  try {
    const mammoth = await import('mammoth');
    const result = await mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() });
    if (result.value.trim()) return result.value;
  } catch (error) {
    mammothMessage = error instanceof Error ? error.message : String(error);
  }

  const JSZip = (await import('jszip')).default;
  const zip = await JSZip.loadAsync(file);
  const document = zip.file('word/document.xml');
  if (!document) throw new Error(mammothMessage || 'DOCX document.xml is missing');
  const xml = await document.async('string');
  if (mammothMessage) {
    console.warn('[AWJ] mammoth extraction failed; used DOCX XML fallback', { message: mammothMessage });
  } else {
    console.warn('[AWJ] mammoth returned empty text; used DOCX XML fallback');
  }
  return xml
    .replace(/<w:(?:tab|br|cr)\b[^>]*\/?>/g, ' ')
    .replace(/<\/w:p\s*>/g, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (entity, code: string) => {
      if (code === 'amp') return '&';
      if (code === 'lt') return '<';
      if (code === 'gt') return '>';
      if (code === 'quot') return '"';
      if (code === 'apos') return "'";
      const point = code.toLowerCase().startsWith('#x')
        ? Number.parseInt(code.slice(2), 16)
        : Number.parseInt(code.slice(1), 10);
      return Number.isInteger(point) && point >= 0 && point <= 0x10ffff ? String.fromCodePoint(point) : ' ';
    });
}

/**
 * Text of a PDF / DOCX. `unreadable` = the file could not be opened at all (broken / not really a PDF or DOCX);
 * a PDF that opens but has no text (scanned) is fine.
 */
export async function readText(file: Blob, kind: FileKind, name: string): Promise<{ text: string | null; unreadable: boolean }> {
  try {
    let text = '';
    if (kind === 'pdf') {
      const pdfjs = await import('pdfjs-dist');
      const workerUrl = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
      pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
      const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
      const doc = await task.promise;
      const pages = Math.min(doc.numPages, 200);
      for (let i = 1; i <= pages && text.length < MAX_TEXT_CHARS; i++) {
        const content = await (await doc.getPage(i)).getTextContent();
        text += content.items.map((it) => ('str' in it ? it.str : '')).join(' ') + '\n';
      }
      void task.destroy();
    } else if (kind === 'word' && extOf(name) === 'docx') {
      text = await extractDocxText(file);
    } else {
      return { text: null, unreadable: false };
    }
    text = text.replace(/\s+\n/g, '\n').trim();
    return { text: text ? text.slice(0, MAX_TEXT_CHARS) : null, unreadable: false };
  } catch (error) {
    console.warn('[AWJ] file text extraction failed; upload remains available', {
      kind,
      extension: extOf(name),
      message: error instanceof Error ? error.message : String(error),
    });
    return { text: null, unreadable: true };
  }
}

/** Arabic explanation for an upload error while keeping the original cause in console logs. */
export function uploadErrorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error ?? '');
  if (/STORAGE_UPLOAD_NETWORK|failed to fetch|network/i.test(message)) return 'تعذّر الاتصال بالتخزين. تحقق من الإنترنت وحاول مجدداً.';
  if (/HTTP_413|payload too large|file too large/i.test(message)) return 'الملف أكبر من الحد المسموح: 10MB، أو 50MB للفيديو.';
  if (/HTTP_401|expired|invalid jwt/i.test(message)) return 'انتهت جلسة الدخول. سجّل الدخول مجدداً ثم أعد رفع الملف.';
  if (/HTTP_403|row-level security|not authorized|forbidden/i.test(message)) return 'لا يملك حسابك صلاحية رفع هذا الملف لهذا الواجب. أعد فتح الواجب أو تواصل مع الأستاذ.';
  if (/HTTP_415|mime type|unsupported.*type|not allowed/i.test(message)) return 'صيغة الملف غير مسموحة في التخزين. اختر PDF أو Word أو PowerPoint أو صورة أو فيديو.';
  const status = message.match(/STORAGE_UPLOAD_HTTP_(\d{3})/)?.[1];
  if (status) return `رفض التخزين الملف (HTTP ${status}). تحقق من حجمه وصيغته ثم أعد المحاولة.`;
  return 'تعذّر تجهيز الملف أو رفعه. أعد المحاولة؛ سُجّل السبب التقني في وحدة تحكم المتصفح.';
}

/** Upload with progress (supabase-js has no progress events). Resolves when stored. */
export async function uploadWithProgress(path: string, file: Blob, contentType: string, onProgress: (ratio: number) => void): Promise<void> {
  const { data } = await supabase!.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new Error('not signed in');
  await new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `${supabaseUrl}/storage/v1/object/${SUBMISSIONS_BUCKET}/${path.split('/').map(encodeURIComponent).join('/')}`);
    xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    xhr.setRequestHeader('apikey', supabaseAnonKey);
    xhr.setRequestHeader('Content-Type', contentType);
    xhr.setRequestHeader('x-upsert', 'false');
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) return resolve();
      let detail = '';
      try {
        const body = JSON.parse(xhr.responseText) as { message?: string; error?: string };
        detail = body.message ?? body.error ?? '';
      } catch {
        detail = xhr.responseText.slice(0, 240);
      }
      reject(new Error(`STORAGE_UPLOAD_HTTP_${xhr.status}${detail ? `: ${detail}` : ''}`));
    };
    xhr.onerror = () => reject(new Error('STORAGE_UPLOAD_NETWORK'));
    xhr.send(file);
  });
}

export function newUploadPath(userId: string, assignmentId: string, fileName: string) {
  const ext = extOf(fileName);
  return `${userId}/${assignmentId}/${crypto.randomUUID()}${/^[a-z0-9]{1,5}$/.test(ext) ? `.${ext}` : ''}`;
}

export async function signedUrls(paths: string[], download = false): Promise<Record<string, string>> {
  if (paths.length === 0) return {};
  const { data, error } = await supabase!.storage.from(SUBMISSIONS_BUCKET).createSignedUrls(paths, 3600, download ? { download: true } : undefined);
  if (error) throw error;
  const out: Record<string, string> = {};
  for (const d of data ?? []) if (d.path && d.signedUrl) out[d.path] = d.signedUrl;
  return out;
}

// ---------------------------------------------------------------- rows

export interface SubmissionFile {
  id: string;
  task_id: string;
  path: string;
  file_name: string;
  mime: string;
  kind: FileKind;
  size_bytes: number;
  sha256: string;
  covers_all_tasks?: boolean;
}

export interface SubmissionAnswer {
  question_id: string;
  position: number;
  question: string;
  answer: string;
}

/** Row of the assignment_submissions RPC. */
export interface Submission {
  id: string;
  version: number;
  is_latest: boolean;
  is_late: boolean;
  submitted_at: string;
  submitted_by: string;
  submitter_name: string;
  owner_student: string | null;
  owner_group: string | null;
  answers: SubmissionAnswer[];
  files: SubmissionFile[];
  comprehensive_file_confirmed?: boolean;
  source?: 'web' | 'qr';
  /** Pre-submit check saved with the version (official work; null before milestone 8). */
  check_report?: import('@/lib/precheck').CheckReport | null;
  /** Student's short comment (scan & submit). */
  note?: string | null;
  /** Class activities only: the teacher's quick reaction. */
  review?: { ok: boolean; comment: string | null; updated_at: string } | null;
}

export async function fetchSubmissions(assignmentId: string): Promise<Submission[]> {
  const { data, error } = await supabase!.rpc('assignment_submissions', { p_assignment: assignmentId });
  if (error) throw error;
  return ((data ?? []) as Submission[]).sort((a, b) => b.version - a.version || b.submitted_at.localeCompare(a.submitted_at));
}

export function formatShort(iso: string) {
  return new Intl.DateTimeFormat('ar-JO-u-nu-latn', {
    timeZone: 'Asia/Amman',
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(iso));
}

/** Student-facing status of one assignment. */
export function studentStatus(
  dueAt: string,
  allowLate: boolean,
  latest: { version: number; is_late: boolean } | undefined,
  now = Date.now(),
): { tone: StatusTone; label: string } {
  if (latest) return latest.is_late ? { tone: 'yellow', label: 'سلّمت متأخراً' } : { tone: 'green', label: 'سلّمت' };
  if (new Date(dueAt).getTime() > now) return { tone: 'red', label: 'سلّم قبل الموعد' };
  return allowLate ? { tone: 'yellow', label: 'سلّم الآن (متأخر)' } : { tone: 'red', label: 'لم تسلّم' };
}

/** Arabic message for submit_assignment errors. */
export function submitErrorMessage(message: string): { field?: string; text: string } {
  const m = message.match(/AWJ_[A-Z_]+(:\S+)?/)?.[0] ?? '';
  const [code, arg] = m.split(':');
  switch (code) {
    case 'AWJ_DEADLINE_PASSED':
      return { text: 'انتهى موعد التسليم' };
    case 'AWJ_NO_FILES':
      return { text: 'ارفع ملفاً واحداً على الأقل' };
    case 'AWJ_MISSING_ANSWER':
      return { field: `q:${arg}`, text: 'أجب عن هذا السؤال' };
    case 'AWJ_ANSWER_TOO_LONG':
      return { field: `q:${arg}`, text: 'الجواب طويل جداً' };
    case 'AWJ_NO_GROUP':
      return { text: 'أنت لست في مجموعة بعد. تواصل مع أستاذك.' };
    case 'AWJ_FILE_TOO_LARGE':
      return { text: 'أحد الملفات أكبر من المسموح' };
    case 'AWJ_INVALID_FILE_TYPE':
      return { text: 'نوع أحد الملفات غير مسموح' };
    case 'AWJ_INVALID_FILE':
    case 'AWJ_INVALID_TASK':
      return { text: 'أحد الملفات لم يُرفع بشكل صحيح، احذفه وارفعه مرة أخرى' };
    case 'AWJ_FORBIDDEN':
      return { text: 'لا يمكنك التسليم على هذا الواجب' };
    case 'AWJ_DECLARATION_REQUIRED':
      return { text: 'أقرّ بأن العمل من إنتاجك قبل التسليم' };
    case 'AWJ_RESUBMIT_NOT_ALLOWED':
      return { text: 'تم تقييم عملك، ولا يمكن التسليم مرة أخرى إلا بموافقة على إعادة التسليم' };
    default:
      if (/network|failed to fetch|timeout/i.test(message)) return { text: 'انقطع الاتصال أثناء التسليم. تحقق من الإنترنت ثم أعد المحاولة.' };
      return { text: 'رفض الخادم حفظ التسليم. أُسجل السبب التقني في وحدة تحكم المتصفح؛ أرسل الرمز للأستاذ إذا تكرر.' };
  }
}
