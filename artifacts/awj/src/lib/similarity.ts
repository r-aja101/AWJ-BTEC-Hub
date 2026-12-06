import { supabase } from '@/lib/supabase';
import { fetchSubmissions, type FileKind } from '@/lib/submissions';

// ---------------------------------------------------------------- dHash (computed while uploading)

/**
 * 9×8 dHash of an image: grey box averages, bit = left cell brighter than its right neighbour,
 * rows top→bottom, MSB first → 16 hex. Same algorithm as scripts/src/demo-files.ts. Never throws.
 */
export async function dhashOf(file: Blob): Promise<string | null> {
  try {
    const bmp = await createImageBitmap(file);
    const W = 144, H = 128; // 16×16 blocks per cell
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bmp, 0, 0, W, H);
    bmp.close();
    const px = ctx.getImageData(0, 0, W, H).data;
    const g: number[] = [];
    for (let cy = 0; cy < 8; cy++) {
      for (let cx = 0; cx < 9; cx++) {
        let sum = 0;
        for (let y = cy * 16; y < cy * 16 + 16; y++) {
          for (let x = cx * 16; x < cx * 16 + 16; x++) {
            const i = (y * W + x) * 4;
            sum += 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
          }
        }
        g.push(sum / 256);
      }
    }
    let hex = '';
    for (let y = 0; y < 8; y++) {
      for (let x = 0; x < 8; x += 4) {
        let n = 0;
        for (let k = 0; k < 4; k++) n = (n << 1) | (g[y * 9 + x + k] > g[y * 9 + x + k + 1] ? 1 : 0);
        hex += n.toString(16);
      }
    }
    return hex;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- pairs (teacher only)

export type SimilarityKind = 'identical' | 'text' | 'image';
export type SimilarityStatus = 'open' | 'not_copy' | 'confirmed';

export interface SimFile {
  id: string;
  path: string;
  file_name: string;
  kind: FileKind;
  mime: string;
  size_bytes: number;
  task: string;
}

export interface SimSide {
  owner: string;
  name: string;
  members: string | null;
  submission_id: string;
  version: number;
  submitted_at: string;
  is_late: boolean;
  /** When this owner first handed in one of the matching files. */
  first_at: string | null;
}

export interface SimPair {
  id: string;
  assignment_id: string;
  kind: SimilarityKind;
  score: number;
  status: SimilarityStatus;
  created_at: string;
  updated_at: string;
  resolved_at: string | null;
  resolved_by_name: string | null;
  a: SimSide;
  b: SimSide;
  matches: { kind: SimilarityKind; score: number; file_a: SimFile; file_b: SimFile }[];
}

export interface SimList {
  mode: 'individual' | 'group';
  pending_count: number;
  failed_count: number;
  pairs: SimPair[];
}

export interface SimilarityStudent {
  id: string;
  name: string;
  group_id: string | null;
}

export interface SimilarityComparison {
  student_a: { id: string; name: string; submission_id: string };
  student_b: { id: string; name: string; submission_id: string };
  score: number;
  kind: SimilarityKind | null;
  file_a: SimFile | null;
  file_b: SimFile | null;
}

export const KIND_LABEL: Record<SimilarityKind, string> = {
  identical: 'متطابق',
  text: 'نص متشابه',
  image: 'صورة شبه متطابقة',
};

export const STATUS_LABEL: Record<SimilarityStatus, string> = {
  open: 'لم يُراجَع',
  not_copy: 'تحققت — ليس نسخاً',
  confirmed: 'نسخ مؤكد',
};

async function call<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase!.rpc(fn, args);
  if (error) throw error;
  return data as T;
}

export const fetchSimilarity = (assignmentId: string) => call<SimList>('similarity_list', { p_assignment: assignmentId });
export const recheckAssignmentSimilarity = (assignmentId: string) =>
  call<boolean>('recheck_assignment_similarity', { p_assignment: assignmentId });
export const markAssignmentSimilarityFailed = (assignmentId: string) =>
  call<void>('mark_assignment_similarity_failed', { p_assignment: assignmentId });
export const compareAssignmentStudents = (assignmentId: string, studentA: string, studentB: string) =>
  call<SimilarityComparison>('compare_assignment_students', {
    p_assignment: assignmentId,
    p_student_a: studentA,
    p_student_b: studentB,
  });

export async function fetchSimilarityStudents(
  assignmentId: string,
  classId: string,
  mode: 'individual' | 'group',
): Promise<SimilarityStudent[]> {
  const [membersResult, submissions] = await Promise.all([
    supabase!.from('class_members')
      .select('student_id,group_id,profiles(full_name)')
      .eq('class_id', classId),
    fetchSubmissions(assignmentId),
  ]);
  if (membersResult.error) throw membersResult.error;
  const members = (membersResult.data ?? []) as unknown as {
    student_id: string;
    group_id: string | null;
    profiles: { full_name: string } | null;
  }[];
  const latest = submissions.filter((submission) => submission.is_latest);
  const submittedStudents = new Set(latest.map((submission) => submission.owner_student).filter((id): id is string => !!id));
  const submittedGroups = new Set(latest.map((submission) => submission.owner_group).filter((id): id is string => !!id));

  return members
    .filter((member) => mode === 'group'
      ? !!member.group_id && submittedGroups.has(member.group_id)
      : submittedStudents.has(member.student_id))
    .map((member) => ({
      id: member.student_id,
      name: member.profiles?.full_name ?? '—',
      group_id: member.group_id,
    }))
    .sort((a, b) => a.name.localeCompare(b.name, 'ar'));
}

export const fetchPairTexts = (pairId: string) =>
  call<{ file_a: string; file_b: string; text_a: string | null; text_b: string | null }[]>('similarity_pair_texts', { p_pair: pairId });
export const resolvePair = (pairId: string, status: 'not_copy' | 'confirmed') =>
  call<SimPair>('similarity_resolve', { p_pair: pairId, p_status: status });
export const askBoth = (pairId: string, question: string) => call<number>('similarity_ask', { p_pair: pairId, p_question: question });

export interface SubmissionSimilarityFile {
  path: string;
  dhash: string | null;
  extracted_text: string | null;
  shingles: number[] | null;
  unreadable: boolean;
}

/** Browser-side FNV-1a hashes of normalized three-word shingles (same as sim_hash in SQL). */
export function textShingleHashes(text: string | null | undefined): number[] {
  if (!text) return [];
  const normalized = text
    .slice(0, 20_000)
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
  if (!normalized) return [];
  const words = normalized.split(/\s+/);
  const hashes = new Set<number>();
  const encoder = new TextEncoder();
  for (let i = 0; i + 2 < words.length; i++) {
    let hash = 2166136261;
    for (const byte of encoder.encode(`${words[i]} ${words[i + 1]} ${words[i + 2]}`)) {
      hash = Math.imul(hash ^ byte, 16777619) >>> 0;
    }
    hashes.add(hash | 0);
  }
  return [...hashes];
}

/** Called only after submit_assignment has committed; a failed comparison cannot undo the submission. */
export async function processSubmissionSimilarityFast(submissionId: string): Promise<boolean> {
  const { data, error } = await supabase!.rpc('refresh_submission_similarity_fast', { p_submission: submissionId });
  if (error) throw error;
  return data as boolean;
}

export async function processSubmissionSimilarity(submissionId: string, files: SubmissionSimilarityFile[] = []) {
  if (files.length) {
    const { error } = await supabase!.rpc('store_submission_similarity_data', {
      p_submission: submissionId,
      p_files: files,
    });
    if (error) throw error;
  }
  const { data, error } = await supabase!.rpc('refresh_submission_similarity', { p_submission: submissionId });
  if (error) throw error;
  if (data !== true) throw new Error('AWJ_SIMILARITY_FAILED');
}

export async function markSubmissionSimilarityFailed(submissionId: string) {
  const { error } = await supabase!.rpc('mark_submission_similarity_failed', { p_submission: submissionId });
  if (error) throw error;
}

// ---------------------------------------------------------------- shared words (same normalization as SQL sim_normalize)

const norm = (w: string) =>
  w
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/[^\p{L}\p{N}]+/gu, '');

/**
 * Splits `text` into segments; `shared` = the word belongs to a 3-word run that also appears in `other`.
 */
export function sharedSegments(text: string, other: string): { text: string; shared: boolean }[] {
  const words = (t: string) => {
    const out: { raw: string; n: string }[] = [];
    for (const raw of t.split(/(\s+)/)) out.push({ raw, n: /\S/.test(raw) ? norm(raw) : '' });
    return out;
  };
  const tri = (list: string[]) => {
    const s = new Set<string>();
    for (let i = 0; i + 2 < list.length; i++) s.add(`${list[i]} ${list[i + 1]} ${list[i + 2]}`);
    return s;
  };
  const otherSet = tri(words(other).map((w) => w.n).filter(Boolean));
  const mine = words(text);
  const idx = mine.map((w, i) => (w.n ? i : -1)).filter((i) => i >= 0);
  const shared = new Set<number>();
  for (let k = 0; k + 2 < idx.length; k++) {
    if (otherSet.has(`${mine[idx[k]].n} ${mine[idx[k + 1]].n} ${mine[idx[k + 2]].n}`)) {
      shared.add(idx[k]).add(idx[k + 1]).add(idx[k + 2]);
    }
  }
  const segs: { text: string; shared: boolean }[] = [];
  mine.forEach((w, i) => {
    // whitespace between two shared words stays highlighted
    const on = shared.has(i) || (!w.n && shared.has(i - 1) && shared.has(i + 1));
    const last = segs[segs.length - 1];
    if (last && last.shared === on) last.text += w.raw;
    else segs.push({ text: w.raw, shared: on });
  });
  return segs;
}

export function similarityErrorMessage(message: string | undefined): string {
  const code = message?.match(/AWJ_[A-Z_]+/)?.[0];
  switch (code) {
    case 'AWJ_INVALID_QUESTION':
      return 'اكتب سؤالاً (من 2 إلى 500 حرف)';
    case 'AWJ_INVALID_TARGET':
      return 'اختر طالبين من تسليمين مختلفين في هذا الواجب';
    case 'AWJ_NOT_SUBMITTED':
      return 'لم يسلّم أحد الطالبين هذا الواجب بعد';
    case 'AWJ_SIMILARITY_FAILED':
      return 'تعذّر الفحص';
    case 'AWJ_FORBIDDEN':
      return 'لا تملك صلاحية على هذا الواجب';
    default:
      return 'تعذّر الحفظ، حاول مرة أخرى';
  }
}
