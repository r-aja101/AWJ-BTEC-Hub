import { useEffect, useMemo, useRef, useState } from 'react';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { ArrowLeftRight, FileSearch, Search, Upload } from 'lucide-react';
import { Panel, Tag, btn } from '@/components/shared/kit';
import { classify, fileProblem, formatSize, KIND_LABELS, MAX_OTHER_BYTES, readText, sha256Hex, signedUrls, type FileKind } from '@/lib/submissions';
import { dhashOf, textShingleHashes } from '@/lib/similarity';
import { supabase } from '@/lib/supabase';

type ComparisonSource = {
  id: string;
  path: string;
  file_name: string;
  mime: string;
  kind: FileKind;
  size_bytes: number;
  sha256: string;
  assignment_title: string;
  class_name: string;
  owner_name: string;
  version: number;
  submitted_at: string;
  task: string;
};

type LocalFingerprint = {
  file_name: string;
  mime: string;
  kind: 'image' | 'pdf' | 'word';
  size_bytes: number;
  sha256: string;
  dhash: string | null;
  shingles: number[];
  unreadable: boolean;
};

type FileChoice =
  | { source: 'submission'; file: ComparisonSource }
  | { source: 'local'; file: File; fingerprint: LocalFingerprint; previewUrl: string };

type SourcePage = { items: ComparisonSource[]; has_more: boolean };
type ComparisonResult = {
  checked: boolean;
  score: number;
  kind: 'identical' | 'text' | 'image' | null;
  reason?: string;
  error?: string;
};

async function fetchSources(search: string, offset: number): Promise<SourcePage> {
  const { data, error } = await supabase!.rpc('similarity_comparison_files', {
    p_search: search || null,
    p_limit: 50,
    p_offset: offset,
  });
  if (error) throw error;
  return data as SourcePage;
}

async function fingerprintLocalFile(file: File): Promise<LocalFingerprint> {
  const detected = classify(file);
  if (!detected || !['image', 'pdf', 'word'].includes(detected.kind)) {
    throw new Error('المسموح للمقارنة: PDF أو Word أو صورة.');
  }
  const sizeMessage = fileProblem(file, detected.kind);
  if (sizeMessage) throw new Error(sizeMessage);

  const sha256 = await sha256Hex(file);
  let dhash: string | null = null;
  let shingles: number[] = [];
  let unreadable = false;
  if (detected.kind === 'image') {
    dhash = await dhashOf(file);
  } else {
    const extracted = await readText(file, detected.kind, file.name);
    unreadable = extracted.unreadable;
    shingles = textShingleHashes(extracted.text?.slice(0, 20_000));
  }

  return {
    file_name: file.name,
    mime: detected.mime,
    kind: detected.kind,
    size_bytes: file.size,
    sha256,
    dhash,
    shingles,
    unreadable,
  };
}

function failureMessage(error: unknown) {
  const value = error as { code?: string; message?: string; details?: string };
  const code = value?.message || value?.code || '';
  if (code === 'AWJ_FORBIDDEN') return 'لا تملك صلاحية الوصول إلى أحد ملفات التسليم المحددة.';
  if (code === 'AWJ_INVALID_FILE' || code === 'AWJ_INVALID_FINGERPRINT') return 'أحد الملفين غير صالح للفحص.';
  if (code === 'AWJ_TEXT_UNAVAILABLE') return 'النص غير كافٍ للفحص.';
  if (code === 'AWJ_IMAGE_UNAVAILABLE') return 'تعذّر إنشاء بصمة صورة صالحة لأحد الملفين.';
  return value?.message || 'حدث خطأ غير معروف.';
}

export function FileComparisonTool() {
  const [left, setLeft] = useState<FileChoice | null>(null);
  const [right, setRight] = useState<FileChoice | null>(null);
  const [result, setResult] = useState<ComparisonResult | null>(null);
  const [failure, setFailure] = useState('');
  const [busy, setBusy] = useState(false);

  const paths = useMemo(
    () =>
      [left, right]
        .filter((choice): choice is Extract<FileChoice, { source: 'submission' }> => choice?.source === 'submission')
        .map((choice) => choice.file.path),
    [left, right],
  );
  const previews = useQuery({
    queryKey: ['direct-file-comparison-preview', ...paths],
    enabled: !!result?.checked && paths.length > 0,
    queryFn: () => signedUrls(paths),
    retry: false,
  });

  useEffect(
    () => () => {
      if (left?.source === 'local') URL.revokeObjectURL(left.previewUrl);
      if (right?.source === 'local') URL.revokeObjectURL(right.previewUrl);
    },
    [left, right],
  );

  function replaceLeft(next: FileChoice | null) {
    if (left?.source === 'local' && left.previewUrl !== (next?.source === 'local' ? next.previewUrl : null)) {
      URL.revokeObjectURL(left.previewUrl);
    }
    setLeft(next);
    setResult(null);
    setFailure('');
  }

  function replaceRight(next: FileChoice | null) {
    if (right?.source === 'local' && right.previewUrl !== (next?.source === 'local' ? next.previewUrl : null)) {
      URL.revokeObjectURL(right.previewUrl);
    }
    setRight(next);
    setResult(null);
    setFailure('');
  }

  async function compare() {
    if (!left || !right) return;
    setBusy(true);
    setResult(null);
    setFailure('');
    try {
      const { data, error } = await supabase!.rpc('compare_files_now', {
        p_file_a: left.source === 'submission' ? left.file.id : null,
        p_local_a: left.source === 'local' ? left.fingerprint : null,
        p_file_b: right.source === 'submission' ? right.file.id : null,
        p_local_b: right.source === 'local' ? right.fingerprint : null,
      });
      if (error) {
        console.error('[AWJ] file comparison failed', {
          code: error.code,
          message: error.message,
          details: error.details,
        });
        throw error;
      }
      const checked = data as ComparisonResult | null;
      if (!checked?.checked) {
        const reason = checked?.error === 'AWJ_TEXT_UNAVAILABLE'
          ? 'النص غير كافٍ للفحص.'
          : checked?.reason || 'تعذّر إكمال الفحص.';
        console.error('[AWJ] file comparison incomplete', { code: checked?.error, message: reason });
        setFailure(`تعذّر الفحص: ${reason}`);
        return;
      }
      setResult(checked);
    } catch (error) {
      setFailure(`تعذّر الفحص: ${failureMessage(error)}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Panel as="section" className="mb-6 space-y-4" data-testid="file-comparison-tool">
      <div className="flex items-center gap-2">
        <FileSearch className="h-5 w-5 text-primary" />
        <div>
          <h2 className="font-display font-semibold">مقارنة ملفين</h2>
          <p className="text-sm text-muted-foreground">اختر تسليماً من الصفوف المسموح بها أو ملفاً من جهازك.</p>
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <FilePicker title="الملف الأول" value={left} onChange={replaceLeft} />
        <FilePicker title="الملف الثاني" value={right} onChange={replaceRight} />
      </div>

      <button type="button" onClick={() => void compare()} disabled={!left || !right || busy} className={btn({ size: 'md' })}>
        <ArrowLeftRight />
        {busy ? 'جارٍ الفحص…' : 'قارن الآن'}
      </button>

      {failure && (
        <div role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
          {failure}
        </div>
      )}

      {result?.checked && (
        <div className="space-y-3" aria-live="polite">
          {result.score > 0 ? (
            <div className="flex flex-wrap items-center gap-2">
              <Tag tone={result.score === 100 ? 'red' : 'yellow'}>{result.score}% تشابه</Tag>
              <span className="text-sm font-medium">
                {result.kind === 'identical' ? 'ملف مطابق' : result.kind === 'text' ? 'تشابه نصي' : 'تشابه صورة'}
              </span>
            </div>
          ) : (
            <p className="text-sm font-medium">لا يوجد تشابه بعد فحص الملفين.</p>
          )}
          {previews.isError && (
            <p className="text-sm text-destructive">تعذّر فتح أحد الملفين: {failureMessage(previews.error)}</p>
          )}
          <div className="grid gap-3 md:grid-cols-2">
            <FilePreview title="الملف الأول" choice={left} signed={previews.data} />
            <FilePreview title="الملف الثاني" choice={right} signed={previews.data} />
          </div>
        </div>
      )}
    </Panel>
  );
}

function FilePicker({
  title,
  value,
  onChange,
}: {
  title: string;
  value: FileChoice | null;
  onChange: (choice: FileChoice | null) => void;
}) {
  const [mode, setMode] = useState<'submission' | 'local'>('submission');
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState('');
  const [prepError, setPrepError] = useState('');
  const [preparing, setPreparing] = useState(false);
  const localUrl = useRef<string | null>(null);
  const sources = useInfiniteQuery({
    queryKey: ['similarity-comparison-files', search],
    initialPageParam: 0,
    queryFn: ({ pageParam }) => fetchSources(search, pageParam),
    getNextPageParam: (last, all) => (last.has_more ? all.length * 50 : undefined),
    enabled: mode === 'submission',
    retry: false,
  });
  const items = sources.data?.pages.flatMap((page) => page.items) ?? [];

  useEffect(() => {
    return () => {
      if (localUrl.current) URL.revokeObjectURL(localUrl.current);
    };
  }, []);

  function selectMode(next: 'submission' | 'local') {
    if (localUrl.current) URL.revokeObjectURL(localUrl.current);
    localUrl.current = null;
    setMode(next);
    setPrepError('');
    onChange(null);
  }

  async function chooseLocal(file: File | undefined) {
    if (!file) return;
    setPreparing(true);
    setPrepError('');
    try {
      const fingerprint = await fingerprintLocalFile(file);
      if (localUrl.current) URL.revokeObjectURL(localUrl.current);
      const previewUrl = URL.createObjectURL(file);
      localUrl.current = previewUrl;
      onChange({ source: 'local', file, fingerprint, previewUrl });
    } catch (error) {
      console.error('[AWJ] local comparison fingerprint failed', error);
      setPrepError(`تعذّر تجهيز الملف: ${failureMessage(error)}`);
      onChange(null);
    } finally {
      setPreparing(false);
    }
  }

  const selectedId = value?.source === 'submission' ? value.file.id : '';
  const selectedOption = value?.source === 'submission' && !items.some((item) => item.id === value.file.id) ? value.file : null;

  return (
    <div className="space-y-3 rounded-lg border border-border p-3">
      <h3 className="text-sm font-semibold">{title}</h3>
      <div className="flex gap-2">
        <button type="button" className={btn({ variant: mode === 'submission' ? 'primary' : 'outline', size: 'sm' })} onClick={() => selectMode('submission')}>
          من التسليمات
        </button>
        <button type="button" className={btn({ variant: mode === 'local' ? 'primary' : 'outline', size: 'sm' })} onClick={() => selectMode('local')}>
          من الجهاز
        </button>
      </div>

      {mode === 'submission' ? (
        <div className="space-y-2">
          <form
            className="flex gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              onChange(null);
              setSearch(query.trim());
            }}
          >
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="ابحث بالواجب أو الصف أو اسم الملف"
              className="min-w-0 flex-1 rounded-lg border border-border bg-background px-3 py-2 text-sm"
            />
            <button type="submit" aria-label="بحث" className={btn({ variant: 'outline', size: 'sm' })}>
              <Search />
            </button>
          </form>
          <select
            aria-label={title}
            value={selectedId}
            onChange={(event) => {
              const selected = items.find((item) => item.id === event.target.value);
              if (selected) onChange({ source: 'submission', file: selected });
              else onChange(null);
            }}
            className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"
          >
            <option value="">اختر ملف تسليم</option>
            {selectedOption && <option value={selectedOption.id}>{sourceLabel(selectedOption)}</option>}
            {items.map((item) => <option key={item.id} value={item.id}>{sourceLabel(item)}</option>)}
          </select>
          {sources.isError && <p role="alert" className="text-xs text-destructive">تعذّر تحميل التسليمات: {failureMessage(sources.error)}</p>}
          {sources.hasNextPage && (
            <button type="button" onClick={() => void sources.fetchNextPage()} disabled={sources.isFetchingNextPage} className={btn({ variant: 'outline', size: 'sm' })}>
              {sources.isFetchingNextPage ? 'جارٍ التحميل…' : 'ملفات أقدم'}
            </button>
          )}
          {value?.source === 'submission' && <p className="text-xs text-muted-foreground">{sourceLabel(value.file)}</p>}
        </div>
      ) : (
        <div className="space-y-2">
          <label className="flex cursor-pointer items-center justify-center gap-2 rounded-lg border border-dashed border-border px-3 py-4 text-sm hover:border-primary">
            <Upload className="h-4 w-4" />
            <span>{preparing ? 'جارٍ تجهيز الملف…' : value?.source === 'local' ? value.file.name : 'اختر PDF أو Word أو صورة'}</span>
            <input
              type="file"
              accept="image/*,.pdf,.doc,.docx"
              className="sr-only"
              disabled={preparing}
              onChange={(event) => {
                void chooseLocal(event.currentTarget.files?.[0]);
                event.currentTarget.value = '';
              }}
            />
          </label>
          {value?.source === 'local' && (
            <p className="text-xs text-muted-foreground">
              {KIND_LABELS[value.fingerprint.kind]} · {formatSize(value.file.size)} · يبقى الملف على جهازك ولا يُرفع للتسليم.
            </p>
          )}
          {prepError && <p role="alert" className="text-xs text-destructive">{prepError}</p>}
        </div>
      )}
    </div>
  );
}

function sourceLabel(file: ComparisonSource) {
  const date = new Date(file.submitted_at).toLocaleDateString('ar-JO');
  return `${file.assignment_title} · ${file.class_name} · ${file.owner_name} · نسخة ${file.version} · ${file.task} · ${file.file_name} · ${date}`;
}

function FilePreview({
  title,
  choice,
  signed,
}: {
  title: string;
  choice: FileChoice | null;
  signed?: Record<string, string>;
}) {
  if (!choice) return null;
  const isLocal = choice.source === 'local';
  const name = isLocal ? choice.file.name : choice.file.file_name;
  const kind = isLocal ? choice.fingerprint.kind : choice.file.kind;
  const path = isLocal ? null : choice.file.path;
  const url = isLocal ? choice.previewUrl : path ? signed?.[path] : undefined;

  return (
    <div className="overflow-hidden rounded-lg border border-border">
      <div className="flex items-center justify-between gap-2 px-3 py-2">
        <span className="truncate text-sm font-medium">{title}: {name}</span>
        {url && (
          <a href={url} target="_blank" rel="noreferrer" className="shrink-0 text-xs text-primary hover:underline">
            افتح الملف
          </a>
        )}
      </div>
      {url && kind === 'image' && <img src={url} alt={name} className="max-h-[48vh] w-full bg-black/30 object-contain" />}
      {url && kind === 'pdf' && <iframe src={url} title={name} className="h-[48vh] w-full border-t border-border bg-white" />}
      {!url && <div className="px-3 pb-3 text-xs text-muted-foreground">جارٍ تجهيز رابط المعاينة…</div>}
      {url && kind === 'word' && <div className="px-3 pb-3 text-xs text-muted-foreground">افتح الملف لعرض مستند Word.</div>}
    </div>
  );
}
