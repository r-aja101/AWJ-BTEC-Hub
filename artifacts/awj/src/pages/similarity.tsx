import { useState } from 'react';
import { Link, Redirect, useLocation, useParams, useSearch } from 'wouter';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, CheckCircle2, HelpCircle, Loader2, ShieldAlert } from 'lucide-react';
import { AppHeader, PageShell } from '@/components/shared';
import { SubmittedFiles } from '@/components/submission/SubmittedFiles';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useAuth } from '@/contexts/auth';
import { useToast } from '@/hooks/use-toast';
import { supabase } from '@/lib/supabase';
import { homePathFor, isActive } from '@/lib/auth';
import { formatShort, type SubmissionFile } from '@/lib/submissions';
import {
  askBoth, fetchPairTexts, fetchSimilarity, KIND_LABEL, resolvePair, sharedSegments, similarityErrorMessage, STATUS_LABEL,
  type SimFile, type SimPair, type SimSide,
} from '@/lib/similarity';
import { cn } from '@/lib/utils';
import { EmptyState, ErrorState, LoadingBlock, btn } from '@/components/shared/kit';

const STATUS_TONE = {
  open: 'bg-status-red-soft text-status-red',
  not_copy: 'bg-status-green-soft text-status-green',
  confirmed: 'bg-status-yellow-soft text-status-yellow',
} as const;

const asFile = (f: SimFile): SubmissionFile => ({ ...f, task_id: f.task, sha256: '' });

/** Similarity check of one official assignment (/t/assignments/:id/similarity?pair=). Teacher only. */
export default function SimilarityPage() {
  const { id } = useParams<{ id: string }>();
  const search = useSearch();
  const [, navigate] = useLocation();
  const { profile } = useAuth();

  const title = useQuery({
    queryKey: ['assignment-title', id],
    queryFn: async () => {
      const { data, error } = await supabase!.from('assignments').select('id, title, kind').eq('id', id).maybeSingle();
      if (error) throw error;
      return data as { id: string; title: string; kind: string } | null;
    },
  });
  const list = useQuery({
    queryKey: ['similarity', id],
    queryFn: () => fetchSimilarity(id),
    enabled: title.data?.kind === 'official',
    refetchInterval: 5000,
  });

  if (profile && !(isActive(profile) && profile.role === 'teacher')) return <Redirect to={homePathFor(profile)} replace />;
  if (title.isSuccess && !title.data) return <Redirect to="/t" replace />;
  if (title.data?.kind === 'activity') return <Redirect to={`/t/activities/${id}`} replace />;

  const pairs = list.data?.pairs ?? [];
  const wanted = new URLSearchParams(search).get('pair');
  const current = pairs.find((p) => p.id === wanted) ?? pairs.find((p) => p.status === 'open') ?? pairs[0];

  return (
    <PageShell width="wide" className="pb-24">
      <AppHeader />
      <div className="mt-8 animate-rise">
        <Link href={`/t/assignments/${id}`} data-testid="link-back" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
          <ArrowRight className="h-4 w-4" />
          صفحة الواجب
        </Link>
        <h1 className="mt-2 font-display text-2xl font-bold sm:text-3xl">فحص التشابه</h1>
        {title.data && <p dir="auto" className="mt-1 text-sm text-muted-foreground">{title.data.title}</p>}
      </div>

      {list.isLoading || title.isLoading ? (
        <LoadingBlock className="mt-8" height="h-96" />
      ) : list.isError ? (
        <ErrorState className="mt-8" onRetry={() => void list.refetch()} />
      ) : list.data?.failed_count > 0 && pairs.length === 0 ? (
        <EmptyState className="mt-8" icon="⚠️" title="تعذّر الفحص" hint="أعد الفحص من صفحة الواجب." data-testid="empty-similarity-failed" />
      ) : list.data?.pending_count > 0 && pairs.length === 0 ? (
        <EmptyState className="mt-8" icon="⏳" title="لم يُفحص بعد" hint="ستظهر النتيجة بعد اكتمال فحص التسليمات." data-testid="empty-similarity-pending" />
      ) : pairs.length === 0 ? (
        <EmptyState className="mt-8" icon="✅" title="لا يوجد تشابه بين التسليمات." hint="تُقارن كل نسخة جديدة تلقائياً مع تسليمات زملائه." data-testid="empty-similarity" />
      ) : (
        <div className="mt-8 grid gap-6 lg:grid-cols-[18rem_1fr]">
          {(list.data.failed_count > 0 || list.data.pending_count > 0) && (
            <p role="status" className="rounded-xl border border-status-yellow-border bg-status-yellow-soft p-3 text-sm text-status-yellow lg:col-span-2">
              {list.data.failed_count > 0
                ? `تعذّر الفحص في ${list.data.failed_count} تسليمات.`
                : `لم يُفحص بعد ${list.data.pending_count} تسليمات.`}
            </p>
          )}
          <ul className="flex flex-col gap-2" data-testid="list-pairs">
            {pairs.map((p) => (
              <li key={p.id}>
                <button
                  type="button"
                  onClick={() => navigate(`/t/assignments/${id}/similarity?pair=${p.id}`, { replace: true })}
                  data-testid={`button-pair-${p.id}`}
                  className={cn(
                    'w-full rounded-xl border p-3 text-start transition-colors',
                    p.id === current?.id ? 'border-primary bg-primary/10' : 'border-card-border bg-card hover:border-primary/50',
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="num font-display text-xl font-bold">{p.score}%</span>
                    <span className={cn('rounded-md px-2 py-0.5 text-xs font-medium', STATUS_TONE[p.status])}>{STATUS_LABEL[p.status]}</span>
                  </div>
                  <p dir="auto" className="mt-1 truncate text-sm font-medium">{p.a.name} ↔ {p.b.name}</p>
                  <p className="text-xs text-muted-foreground">{KIND_LABEL[p.kind]}</p>
                </button>
              </li>
            ))}
          </ul>
          {current && <PairView key={current.id} pair={current} />}
        </div>
      )}
    </PageShell>
  );
}

function Side({ side, other, label }: { side: SimSide; other: SimSide; label: string }) {
  const first = side.first_at && other.first_at && new Date(side.first_at) < new Date(other.first_at);
  return (
    <div className="min-w-0">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p dir="auto" className="truncate font-display text-lg font-semibold">{side.name}</p>
      {side.members && <p dir="auto" className="truncate text-xs text-muted-foreground">{side.members}</p>}
      <p className="mt-1 text-xs text-muted-foreground">
        نسخة {side.version} · سلّم {formatShort(side.submitted_at)}{side.is_late ? ' · متأخر' : ''}
      </p>
      {first && <span className="mt-1 inline-block rounded-md bg-primary/15 px-2 py-0.5 text-xs font-medium text-primary">سلّم أولاً</span>}
    </div>
  );
}

function PairView({ pair }: { pair: SimPair }) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const hasText = pair.matches.some((m) => m.kind === 'text');
  const texts = useQuery({ queryKey: ['similarity-texts', pair.id], queryFn: () => fetchPairTexts(pair.id), enabled: hasText });

  async function resolve(status: 'not_copy' | 'confirmed') {
    setBusy(status);
    try {
      await resolvePair(pair.id, status);
      await queryClient.invalidateQueries({ queryKey: ['similarity', pair.assignment_id] });
      void queryClient.invalidateQueries({ queryKey: ['radar'] });
      toast({ title: status === 'not_copy' ? 'تم: ليس نسخاً' : 'سُجّل كنسخ مؤكد' });
    } catch (e) {
      toast({ title: similarityErrorMessage((e as { message?: string })?.message), variant: 'destructive' });
    } finally {
      setBusy(null);
    }
  }

  return (
    <section data-testid="pair-view" className="min-w-0 rounded-2xl border border-card-border bg-card p-5">
      <div className="flex flex-wrap items-center gap-3">
        <span className="num font-display text-3xl font-bold">{pair.score}%</span>
        <span className="rounded-md bg-background px-2 py-1 text-sm">{KIND_LABEL[pair.kind]}</span>
        <span className={cn('rounded-md px-2 py-1 text-sm font-medium', STATUS_TONE[pair.status])}>{STATUS_LABEL[pair.status]}</span>
        {pair.resolved_at && pair.status !== 'open' && (
          <span className="text-xs text-muted-foreground">{pair.resolved_by_name} · {formatShort(pair.resolved_at)}</span>
        )}
      </div>

      <div className="mt-5 grid grid-cols-2 gap-4">
        <Side side={pair.a} other={pair.b} label="الطرف الأول" />
        <Side side={pair.b} other={pair.a} label="الطرف الثاني" />
      </div>

      <div className="mt-5 flex flex-col gap-6">
        {pair.matches.map((m, i) => {
          const t = texts.data?.find((x) => x.file_a === m.file_a.id && x.file_b === m.file_b.id);
          return (
            <div key={i} data-testid={`match-${i}`}>
              <div className="mb-2 flex flex-wrap items-center gap-2">
                <span className="rounded-md bg-primary/15 px-2 py-1 text-sm font-semibold text-primary">{m.score}% تشابه</span>
                <span className="text-sm font-medium">
                  المهمة {m.file_a.task}{m.file_b.task !== m.file_a.task ? ` ↔ ${m.file_b.task}` : ''} · {KIND_LABEL[m.kind]}
                </span>
                {m.file_identical && <span className="text-sm text-status-red">ملف مطابق</span>}
              </div>
              {m.kind === 'text' && t?.text_a && t.text_b ? (
                <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                  <Highlighted text={t.text_a} other={t.text_b} />
                  <Highlighted text={t.text_b} other={t.text_a} />
                </div>
              ) : null}
              <div className={cn('grid grid-cols-1 gap-3 md:grid-cols-2', m.kind === 'text' && 'mt-3')}>
                <SubmittedFiles files={[asFile(m.file_a)]} inline={m.kind !== 'text'} />
                <SubmittedFiles files={[asFile(m.file_b)]} inline={m.kind !== 'text'} />
              </div>
            </div>
          );
        })}
      </div>

      <div className="mt-6 flex flex-wrap gap-2 border-t border-border pt-5">
        <button type="button" onClick={() => setAsking(true)} data-testid="button-ask-both"
          className={btn({ variant: 'outline', size: 'md' })}>
          <HelpCircle className="h-4 w-4" />
          اسأل الاثنين
        </button>
        {pair.status !== 'not_copy' && (
          <button type="button" onClick={() => resolve('not_copy')} disabled={!!busy} data-testid="button-not-copy"
            className="inline-flex h-11 items-center gap-2 rounded-xl border border-status-green-border px-4 text-sm font-medium text-status-green hover:bg-status-green-soft disabled:opacity-60">
            {busy === 'not_copy' ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
            تحققت — ليس نسخاً
          </button>
        )}
        {pair.status !== 'confirmed' && (
          <button type="button" onClick={() => resolve('confirmed')} disabled={!!busy} data-testid="button-confirmed"
            className={btn({ variant: 'danger', size: 'md' })}>
            {busy === 'confirmed' ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldAlert className="h-4 w-4" />}
            نسخ مؤكد
          </button>
        )}
      </div>
      <AskDialog pair={pair} open={asking} onClose={() => setAsking(false)} />
    </section>
  );
}

function Highlighted({ text, other }: { text: string; other: string }) {
  const segs = sharedSegments(text, other);
  return (
    <div dir="auto" className="max-h-[50vh] overflow-y-auto whitespace-pre-wrap rounded-xl border border-border bg-background p-3 text-sm leading-7">
      {segs.map((s, i) => (s.shared ? <mark key={i} className="rounded bg-primary/25 text-foreground ring-1 ring-primary/40">{s.text}</mark> : <span key={i}>{s.text}</span>))}
    </div>
  );
}

function AskDialog({ pair, open, onClose }: { pair: SimPair; open: boolean; onClose: () => void }) {
  const { toast } = useToast();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function send() {
    setBusy(true);
    setError(null);
    try {
      await askBoth(pair.id, text);
      toast({ title: 'أُرسل السؤال للطرفين' });
      setText('');
      onClose();
    } catch (e) {
      setError(similarityErrorMessage((e as { message?: string })?.message));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent dir="rtl" className="max-w-md rounded-2xl border-card-border bg-card text-start [&>button]:left-4 [&>button]:right-auto">
        <DialogHeader className="text-start sm:text-start">
          <DialogTitle className="font-display">اسأل الاثنين</DialogTitle>
          <DialogDescription dir="auto">{pair.a.name} · {pair.b.name} — يصلهما كسؤال عادي من المعلم.</DialogDescription>
        </DialogHeader>
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          maxLength={500}
          rows={4}
          dir="auto"
          placeholder="مثال: اشرح لي كيف وصلت لهذا الاستنتاج"
          data-testid="input-ask-both"
          className="w-full rounded-xl border border-input bg-background p-3 text-sm outline-none focus:border-primary focus:ring-2 focus:ring-primary/25"
        />
        {error && <p className="text-sm text-status-red">{error}</p>}
        <button type="button" onClick={send} disabled={busy || text.trim().length < 2} data-testid="button-send-ask-both"
          className={btn({ size: 'lg' })}>
          {busy && <Loader2 className="h-4 w-4 animate-spin" />}
          أرسل
        </button>
      </DialogContent>
    </Dialog>
  );
}
