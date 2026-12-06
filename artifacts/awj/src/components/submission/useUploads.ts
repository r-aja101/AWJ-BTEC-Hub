import { useCallback, useRef, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { dhashOf } from '@/lib/similarity';
import {
  SUBMISSIONS_BUCKET,
  classify,
  compressImage,
  readText,
  uploadErrorMessage,
  fileProblem,
  newUploadPath,
  sha256Hex,
  uploadWithProgress,
  type FileKind,
  type SubmissionFile,
} from '@/lib/submissions';

export interface UploadItem {
  key: string;
  taskId: string;
  name: string;
  kind: FileKind | null;
  size: number;
  status: 'working' | 'done' | 'error';
  stage: 'prepare' | 'upload';
  progress: number;
  error?: string;
  path?: string;
  sha?: string;
  text?: string | null;
  /** Image fingerprint for the similarity check (null when the browser could not read it). */
  dhash?: string | null;
  /** PDF/Word the browser could not open ("هذا الملف لا يُفتح"); undefined for reused files (the DB knows). */
  unreadable?: boolean;
  /** Already part of an earlier version (kept when submitting a new version). */
  reused: boolean;
}

let seq = 0;

/** Upload queue for one assignment: compress → hash + extract text → upload with progress. */
export function useUploads(userId: string, assignmentId: string) {
  const [items, setItems] = useState<UploadItem[]>([]);
  const removed = useRef(new Set<string>());

  const update = useCallback((key: string, patch: Partial<UploadItem>) => {
    setItems((list) => list.map((x) => (x.key === key ? { ...x, ...patch } : x)));
  }, []);

  const process = useCallback(
    async (key: string, original: File) => {
      const type = classify(original);
      if (!type) return update(key, { status: 'error', error: 'نوع الملف غير مسموح' });
      try {
        const file = type.kind === 'image' ? await compressImage(original) : original;
        const problem = fileProblem(file, type.kind);
        if (problem) return update(key, { status: 'error', error: problem, size: file.size });
        update(key, { size: file.size, stage: 'upload' });

        const path = newUploadPath(userId, assignmentId, original.name);
        const [sha, dhash] = await Promise.all([
          sha256Hex(file),
          type.kind === 'image'
            ? dhashOf(file).catch((error) => {
                console.warn('[AWJ] image fingerprint failed; upload continues', {
                  message: error instanceof Error ? error.message : String(error),
                });
                return null;
              })
            : Promise.resolve(null),
        ]);
        await uploadWithProgress(path, file, classify(file)?.mime ?? type.mime, (p) => update(key, { progress: p }));
        if (removed.current.has(key)) {
          void supabase!.storage.from(SUBMISSIONS_BUCKET).remove([path]);
          return;
        }
        update(key, {
          status: 'done',
          progress: 1,
          path,
          sha,
          text: null,
          unreadable: type.kind === 'pdf' || type.kind === 'word' ? false : undefined,
          dhash,
        });
        if (type.kind === 'pdf' || type.kind === 'word') {
          void readText(file, type.kind, original.name)
            .then((read) => {
              if (!removed.current.has(key)) update(key, { text: read.text, unreadable: read.unreadable });
            })
            .catch((error) => {
              console.warn('[AWJ] file text extraction failed; submission is unaffected', {
                kind: type.kind,
                message: error instanceof Error ? error.message : String(error),
              });
            });
        }
      } catch (error) {
        console.error('[AWJ] file upload failed', {
          mime: type.mime,
          size: original.size,
          message: error instanceof Error ? error.message : String(error),
        });
        update(key, { status: 'error', error: uploadErrorMessage(error) });
      }
    },
    [assignmentId, update, userId],
  );

  const add = useCallback(
    (taskId: string, files: FileList | File[]) => {
      const fresh = Array.from(files).map((f) => {
        const item: UploadItem = {
          key: `u${++seq}`,
          taskId,
          name: f.name,
          kind: classify(f)?.kind ?? null,
          size: f.size,
          status: 'working',
          stage: 'prepare',
          progress: 0,
          reused: false,
        };
        return { item, file: f };
      });
      setItems((list) => [...list, ...fresh.map((x) => x.item)]);
      for (const { item, file } of fresh) void process(item.key, file);
    },
    [process],
  );

  const remove = useCallback((key: string) => {
    removed.current.add(key);
    setItems((list) => {
      const it = list.find((x) => x.key === key);
      // Free storage for fresh uploads; files of earlier versions stay (they are part of history).
      if (it?.path && !it.reused) void supabase!.storage.from(SUBMISSIONS_BUCKET).remove([it.path]);
      return list.filter((x) => x.key !== key);
    });
  }, []);

  /** Start a new version from the files of an earlier one. */
  const reset = useCallback((files: SubmissionFile[] = []) => {
    setItems(
      files.map((f) => ({
        key: `u${++seq}`,
        taskId: f.task_id,
        name: f.file_name,
        kind: f.kind,
        size: f.size_bytes,
        status: 'done',
        stage: 'upload',
        progress: 1,
        path: f.path,
        sha: f.sha256,
        text: null,
        reused: true,
      })),
    );
  }, []);

  return { items, add, remove, reset };
}
