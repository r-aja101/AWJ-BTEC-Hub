import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'wouter';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Camera, CheckCircle2, Clock, ImagePlus, Loader2, Plus, Users, X } from 'lucide-react';
import { AppLogo } from '@/components/shared';
import { useAuth } from '@/contexts/auth';
import { supabase } from '@/lib/supabase';
import { homePathFor } from '@/lib/auth';
import { timeLeft } from '@/lib/assignments';
import { qrErrorMessage, qrOpen, submitByQr, type QrInfo, type QrSubmitResult } from '@/lib/qr';
import { DeclarationCheck } from '@/components/shared/DeclarationCheck';
import { STUDENT_DECLARATION } from '@/lib/pearson';
import {
  SUBMISSIONS_BUCKET,
  classify,
  compressImage,
  fetchSubmissions,
  fileProblem,
  newUploadPath,
  sha256Hex,
  uploadErrorMessage,
  uploadWithProgress,
} from '@/lib/submissions';
import { cn } from '@/lib/utils';
import { dhashOf } from '@/lib/similarity';
import {
  markSubmissionSimilarityFailed,
  processSubmissionSimilarity,
} from '@/lib/similarity';
import { btn } from '@/components/shared/kit';

const MAX_PHOTOS = 10;

interface Photo {
  key: string;
  url: string;
  status: 'working' | 'done' | 'error';
  progress: number;
  path?: string;
  sha?: string;
  dhash?: string | null;
  error?: string;
}

/** Scan & submit (/q/:token): phone camera → photos → "سلّم". Mobile-first, minimal. */
export default function QrSubmit() {
  const { token } = useParams<{ token: string }>();
  const info = useQuery({ queryKey: ['qr', token], queryFn: () => qrOpen(token), retry: false, refetchOnWindowFocus: false });

  return (
    <main className="min-h-[100dvh] w-full">
      <div className="mx-auto flex min-h-[100dvh] w-full max-w-md flex-col px-5 py-6">
        <AppLogo size="sm" />
        {info.isError ? (
          <Problem text={qrErrorMessage(info.error.message)} />
        ) : !info.data ? (
          <div className="my-auto flex justify-center"><Loader2 className="h-7 w-7 animate-spin text-primary" aria-label="جارٍ التحميل" /></div>
        ) : (
          <Flow token={token} info={info.data} />
        )}
      </div>
    </main>
  );
}

function Problem({ text }: { text: string }) {
  const { profile } = useAuth();
  return (
    <div className="my-auto py-12 text-center animate-rise" data-testid="qr-error">
      <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-status-red-soft text-2xl">!</div>
      <p className="mt-4 font-display text-xl font-semibold">{text}</p>
      <Link href={profile ? homePathFor(profile) : '/'} className="mt-6 inline-block text-sm text-primary hover:underline">الصفحة الرئيسية</Link>
    </div>
  );
}

function Flow({ token, info }: { token: string; info: QrInfo }) {
  const { profile } = useAuth();
  const [task, setTask] = useState<string | null>(info.task_id ?? (info.tasks.length === 1 ? info.tasks[0].id : null));
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<QrSubmitResult | null>(null);
  const [similarityFailure, setSimilarityFailure] = useState(false);
  const [note, setNote] = useState('');
  const isActivity = info.kind === 'activity';
  // Pearson: official work needs the authenticity declaration (activities are exempt)
  const [declared, setDeclared] = useState(false);
  const camera = useRef<HTMLInputElement>(null);
  const gallery = useRef<HTMLInputElement>(null);
  const removed = useRef(new Set<string>());
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(t);
  }, []);
  // free the previews when leaving
  const urls = useRef<string[]>([]);
  useEffect(() => () => urls.current.forEach((u) => URL.revokeObjectURL(u)), []);

  const left = timeLeft(info.due_at, now);
  const current = info.tasks.find((t) => t.id === task);

  if (info.blocked)
    return <Problem text={qrErrorMessage(info.blocked === 'no_group' ? 'AWJ_NO_GROUP' : info.blocked === 'graded' ? 'AWJ_RESUBMIT_NOT_ALLOWED' : 'AWJ_DEADLINE_PASSED')} />;

  const update = (key: string, patch: Partial<Photo>) => setPhotos((l) => l.map((p) => (p.key === key ? { ...p, ...patch } : p)));

  async function upload(key: string, original: File) {
    try {
      const type = classify(original);
      if (!type || type.kind !== 'image') return update(key, { status: 'error', error: 'ليست صورة' });
      const file = await compressImage(original);
      const problem = fileProblem(file, 'image');
      if (problem) return update(key, { status: 'error', error: problem });
      const path = newUploadPath(profile!.id, info.assignment_id, original.name || 'photo.jpg');
      const [sha, dhash] = await Promise.all([
        sha256Hex(file),
        dhashOf(file),
        uploadWithProgress(path, file, classify(file)?.mime ?? type.mime, (p) => update(key, { progress: p })),
      ]);
      if (removed.current.has(key)) {
        void supabase!.storage.from(SUBMISSIONS_BUCKET).remove([path]);
        return;
      }
      update(key, { status: 'done', progress: 1, path, sha, dhash });
    } catch (cause) {
      console.error('[AWJ] QR photo upload failed', {
        mime: original.type,
        size: original.size,
        message: cause instanceof Error ? cause.message : String(cause),
      });
      update(key, { status: 'error', error: uploadErrorMessage(cause) });
    }
  }

  function add(list: FileList | null) {
    if (!list) return;
    setError(null);
    const files = Array.from(list).slice(0, Math.max(0, MAX_PHOTOS - photos.length));
    const fresh = files.map((f) => {
      const url = URL.createObjectURL(f);
      urls.current.push(url);
      return { photo: { key: crypto.randomUUID(), url, status: 'working' as const, progress: 0 }, file: f };
    });
    setPhotos((l) => [...l, ...fresh.map((x) => x.photo)]);
    for (const { photo, file } of fresh) void upload(photo.key, file);
  }

  function remove(key: string) {
    removed.current.add(key);
    setPhotos((l) => {
      const p = l.find((x) => x.key === key);
      if (p?.path) void supabase!.storage.from(SUBMISSIONS_BUCKET).remove([p.path]);
      return l.filter((x) => x.key !== key);
    });
  }

  async function send() {
    if (!task) return;
    setSending(true);
    setError(null);
    try {
      const ready = photos.filter((p) => p.status === 'done');
      const result = await submitByQr(token, task, ready.map((p) => ({ path: p.path!, sha256: p.sha!, dhash: p.dhash ?? null })), isActivity ? note : undefined, !isActivity && declared);
      setDone(result);
      if (!isActivity) {
        void processSubmissionSimilarity(result.id).catch((cause) => {
          setSimilarityFailure(true);
          console.error('[AWJ] deferred similarity processing failed after QR submission', {
            submissionId: result.id,
            message: cause instanceof Error ? cause.message : String(cause),
          });
          void markSubmissionSimilarityFailed(result.id).catch((markError) => {
            console.error('[AWJ] could not save QR similarity failure status', {
              submissionId: result.id,
              message: markError instanceof Error ? markError.message : String(markError),
            });
          });
        });
      }
    } catch (e) {
      const message = e instanceof Error ? e.message : String((e as { message?: string })?.message ?? '');
      console.error('[AWJ] submit_by_qr failed', { assignmentId: info.assignment_id, message });
      setError(qrErrorMessage(message));
    } finally {
      setSending(false);
    }
  }

  if (done) {
    return (
      <div className="my-auto py-12 text-center animate-rise" data-testid="qr-success">
        <CheckCircle2 className="mx-auto h-16 w-16 text-status-green" />
        <p className="mt-4 font-display text-2xl font-bold" data-version={done.version}>✓ وصل للأستاذ</p>
        {similarityFailure && <p role="alert" className="mt-3 text-sm text-status-red">تعذّر الفحص، لكن تم التسليم بنجاح.</p>}
        {!isActivity && <p className="mt-2 text-muted-foreground">المهمة {done.task_letter}{current?.title ? ` · ${current.title}` : ''}</p>}
        {done.is_late && <p className="mt-2 text-sm text-status-yellow">سُلّم متأخراً</p>}
        {!isActivity && <AnswerNow
          assignmentId={info.assignment_id}
          onSaved={(version) => setDone({ ...done, version })}
          onSimilarityFailure={() => setSimilarityFailure(true)}
        />}
        <Link href={`/s/assignments/${info.assignment_id}`} data-testid="link-open-assignment" className="mt-8 inline-block text-sm text-primary hover:underline">
          {isActivity ? 'افتح النشاط' : 'افتح الواجب'}
        </Link>
      </div>
    );
  }

  const working = photos.some((p) => p.status === 'working');
  const ready = photos.filter((p) => p.status === 'done').length;

  return (
    <div className="mt-6 flex flex-1 flex-col animate-rise">
      <div className="text-xs text-muted-foreground">{info.class_name}</div>
      <h1 dir="auto" data-testid="text-qr-title" className="mt-1 font-display text-2xl font-bold">{info.title}</h1>
      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
        <span className={cn('inline-flex items-center gap-1', left.past ? 'text-status-yellow' : left.soon ? 'text-status-red' : 'text-muted-foreground')}>
          <Clock className="h-4 w-4" />
          {left.past ? 'انتهى الموعد · التسليم متأخر' : left.text}
        </span>
        {info.group_name && (
          <span className="inline-flex items-center gap-1 text-muted-foreground"><Users className="h-4 w-4" />{info.group_name}</span>
        )}
      </div>

      {info.description && <p dir="auto" className="mt-3 text-sm text-foreground/80">{info.description}</p>}

      {/* task choice: preselected by a task QR, big letters for an assignment QR; none for a class activity */}
      {isActivity ? null : info.task_id ? (
        <div className="mt-5 rounded-2xl border border-primary/50 bg-primary/10 px-4 py-3 font-display text-lg font-semibold" data-testid="text-qr-task">
          المهمة {current?.letter}{current?.title ? <span dir="auto" className="font-normal text-muted-foreground"> · {current.title}</span> : null}
        </div>
      ) : (
        <div className="mt-5">
          <div className="mb-2 text-sm text-muted-foreground">اختر المهمة التي تصوّرها</div>
          <div className="grid grid-cols-3 gap-2">
            {info.tasks.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTask(t.id)}
                data-testid={`button-task-${t.letter}`}
                className={cn(
                  'h-20 rounded-2xl border font-display text-3xl font-bold transition-colors',
                  task === t.id ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-card hover:border-primary/60',
                )}
              >
                <span className="block">{t.letter}</span>
                {t.title && <span dir="auto" className="block truncate px-1 text-xs font-normal opacity-80">{t.title}</span>}
              </button>
            ))}
          </div>
        </div>
      )}

      <input ref={camera} type="file" accept="image/*" capture="environment" className="hidden" data-testid="input-camera"
        onChange={(e) => { add(e.target.files); e.target.value = ''; }} />
      <input ref={gallery} type="file" accept="image/*" multiple className="hidden" data-testid="input-gallery"
        onChange={(e) => { add(e.target.files); e.target.value = ''; }} />

      {photos.length === 0 ? (
        <div className="mt-6 flex flex-col items-center gap-3">
          <button
            type="button"
            disabled={!task}
            onClick={() => camera.current?.click()}
            data-testid="button-camera"
            className="flex h-40 w-full flex-col items-center justify-center gap-2 rounded-3xl bg-primary font-display text-2xl font-bold text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-40"
          >
            <Camera className="h-10 w-10" />
            📷 صوّر
          </button>
          <button type="button" disabled={!task} onClick={() => gallery.current?.click()} data-testid="button-gallery"
            className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground disabled:opacity-40">
            <ImagePlus className="h-4 w-4" />
            اختر من المعرض
          </button>
        </div>
      ) : (
        <>
          <div className="mt-6 grid grid-cols-2 gap-2">
            {photos.map((p) => (
              <div key={p.key} className="relative aspect-[3/4] overflow-hidden rounded-2xl border border-card-border bg-card" data-testid="qr-photo">
                <img src={p.url} alt="" className={cn('h-full w-full object-cover', p.status !== 'done' && 'opacity-60')} />
                <button type="button" onClick={() => remove(p.key)} aria-label="احذف الصورة"
                  className="absolute end-1.5 top-1.5 flex h-8 w-8 items-center justify-center rounded-full bg-background/80">
                  <X className="h-4 w-4" />
                </button>
                {p.status === 'working' && (
                  <div className="absolute inset-x-2 bottom-2 h-1.5 overflow-hidden rounded-full bg-background/70">
                    <div className="h-full bg-primary transition-all" style={{ width: `${Math.round(p.progress * 100)}%` }} />
                  </div>
                )}
                {p.status === 'error' && (
                  <div className="absolute inset-x-0 bottom-0 bg-status-red-soft px-2 py-1 text-center text-xs text-status-red">{p.error}</div>
                )}
              </div>
            ))}
            {photos.length < MAX_PHOTOS && (
              <button type="button" onClick={() => camera.current?.click()} data-testid="button-camera-more"
                className="flex aspect-[3/4] flex-col items-center justify-center gap-1 rounded-2xl border border-dashed border-border text-sm text-muted-foreground hover:border-primary/60">
                <Plus className="h-6 w-6" />
                صورة أخرى
              </button>
            )}
          </div>
          {isActivity && (
            <textarea
              value={note}
              onChange={(e) => setNote(e.target.value)}
              maxLength={500}
              rows={2}
              placeholder="تعليق (اختياري)"
              data-testid="input-qr-note"
              className="mt-4 w-full rounded-2xl border border-input bg-card px-4 py-3 text-base outline-none focus:border-primary focus:ring-2 focus:ring-primary/25"
            />
          )}
          {!isActivity && current && current.files > 0 && (
            <p className="mt-3 text-xs text-muted-foreground">تحل محل صور المهمة {current.letter} السابقة، وتبقى ملفات المهام الأخرى كما هي.</p>
          )}
          {error && <p className="mt-3 rounded-xl border border-status-red-border bg-status-red-soft px-3 py-2 text-sm" data-testid="qr-submit-error">{error}</p>}
          <div className="sticky bottom-0 mt-auto bg-background pb-2 pt-4">
            {!isActivity && (
              <DeclarationCheck text={STUDENT_DECLARATION} checked={declared} onChange={setDeclared} className="mb-3 py-2 text-xs" testId="check-qr-declaration" />
            )}
            <button
              type="button"
              onClick={() => void send()}
              disabled={!task || sending || working || ready === 0 || (!isActivity && !declared)}
              data-testid="button-qr-submit"
              className={cn(btn({ size: 'xl' }), 'w-full rounded-2xl font-display text-xl font-bold')}
            >
              {sending ? <Loader2 className="h-5 w-5 animate-spin" /> : null}
              {sending ? 'جارٍ التسليم…' : working ? 'جارٍ رفع الصور…' : 'سلّم'}
            </button>
          </div>
        </>
      )}
    </div>
  );
}

/**
 * Official work only: an understanding question left blank in the latest version →
 * "باقي عليك سؤال فهم — جاوب الآن" (optional). Saving = a new version with the same files.
 */
function AnswerNow({
  assignmentId,
  onSaved,
  onSimilarityFailure,
}: {
  assignmentId: string;
  onSaved: (version: number) => void;
  onSimilarityFailure: () => void;
}) {
  const queryClient = useQueryClient();
  const subs = useQuery({ queryKey: ['submissions', assignmentId], queryFn: () => fetchSubmissions(assignmentId) });
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const latest = subs.data?.find((x) => x.is_latest);
  const blank = (latest?.answers ?? []).filter((x) => !x.answer.trim());
  if (!latest || blank.length === 0) return null;

  async function save() {
    if (!latest) return;
    setSaving(true);
    setError(null);
    const { data, error: e } = await supabase!.rpc('submit_assignment', {
      p_assignment: assignmentId,
      p_files: latest.files.map((f) => ({ task_id: f.task_id, path: f.path, file_name: f.file_name, sha256: f.sha256 })),
      p_answers: latest.answers.map((x) => ({ question_id: x.question_id, answer: (draft[x.question_id] ?? x.answer).trim() })),
      // p_confirmed omitted: the previous version's confirmations are kept
      // shown only right after a declared submission of this work, in the same flow
      p_declared: true,
    });
    setSaving(false);
    if (e) return setError(qrErrorMessage(e.message));
    void processSubmissionSimilarity((data as { id: string }).id).catch((cause) => {
      const submissionId = (data as { id: string }).id;
      onSimilarityFailure();
      console.error('[AWJ] deferred similarity processing failed after answer update', {
        submissionId,
        assignmentId,
        message: cause instanceof Error ? cause.message : String(cause),
      });
      void markSubmissionSimilarityFailed(submissionId).catch((markError) => {
        console.error('[AWJ] could not save answer-update similarity failure status', {
          submissionId,
          message: markError instanceof Error ? markError.message : String(markError),
        });
      });
    });
    setOpen(false);
    setDraft({});
    onSaved((data as { version: number }).version);
    await queryClient.invalidateQueries({ queryKey: ['submissions', assignmentId] });
  }

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        data-testid="button-answer-now"
        className="mt-6 inline-flex min-h-11 items-center justify-center rounded-xl border border-status-yellow-border bg-status-yellow-soft px-4 text-sm font-semibold text-status-yellow"
      >
        {blank.length === 1 ? 'باقي عليك سؤال فهم' : `باقي عليك ${blank.length} أسئلة فهم`} — جاوب الآن
      </button>
    );
  }
  const filled = blank.some((q) => (draft[q.question_id] ?? '').trim());
  return (
    <div className="mt-6 flex flex-col gap-4 text-start" data-testid="form-answer-now">
      {blank.map((q) => (
        <label key={q.question_id} className="flex flex-col gap-2">
          <span dir="auto" className="text-sm font-medium">{q.position}. {q.question}</span>
          <textarea
            value={draft[q.question_id] ?? ''}
            onChange={(e) => setDraft((d) => ({ ...d, [q.question_id]: e.target.value }))}
            maxLength={3000}
            rows={3}
            dir="auto"
            data-testid={`input-answer-now-${q.position}`}
            className="rounded-xl border border-input bg-background px-3 py-2 text-sm outline-none focus:border-primary focus:ring-2 focus:ring-primary/25"
          />
        </label>
      ))}
      {error && <p className="text-sm text-status-red">{error}</p>}
      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => void save()}
          disabled={saving || !filled}
          data-testid="button-save-answers"
          className={cn(btn({ size: 'lg' }), 'flex-1')}
        >
          {saving && <Loader2 className="h-4 w-4 animate-spin" />}
          احفظ الجواب
        </button>
        <button type="button" onClick={() => setOpen(false)} disabled={saving} className={btn({ variant: 'outline', size: 'lg' })}>
          لاحقاً
        </button>
      </div>
    </div>
  );
}
