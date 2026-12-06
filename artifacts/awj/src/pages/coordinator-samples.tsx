import { useEffect, useMemo, useState } from 'react';
import { Link } from 'wouter';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, Loader2, Shuffle } from 'lucide-react';
import { AppHeader, PageShell, StatusBadge } from '@/components/shared';
import { EmptyState, ErrorState, LoadingBlock, PageTitle, Panel, Tag, btn } from '@/components/shared/kit';
import { GradeLetter } from '@/components/grading/GradeLetter';
import { useAuth } from '@/contexts/auth';
import { useToast } from '@/hooks/use-toast';
import {
  SAMPLE_STATUS,
  assignSample,
  autoAssign,
  buildSample,
  downloadSampleZip,
  fetchSamplesOverview,
  ivErrorMessage,
  reasonLabel,
  samplesOverviewKey,
  savePolicy,
  type SamplesOverview, ivLoadError } from '@/lib/iv';

/**
 * "توزيع العينات" (coordinator = lead internal verifier): school policy (approval before publishing, sample
 * ratio 10–40%), sample per assignment, who verifies what, and "نزّل العينة" (ZIP, coordinator only).
 */
export default function CoordinatorSamples() {
  const { school } = useAuth();
  const q = useQuery({ queryKey: samplesOverviewKey(school?.id), enabled: !!school?.id, queryFn: fetchSamplesOverview });

  return (
    <PageShell>
      <AppHeader />
      <PageTitle className="mt-8 animate-rise" title="توزيع العينات" subtitle="العينة تُختار تلقائياً عند اكتمال تصحيح الواجب: تقدير من كل نوع، وعمل كل أستاذ، وكل إعادة تسليم." />
      <div className="mt-8 flex flex-col gap-6 pb-16 animate-rise" style={{ animationDelay: '60ms' }}>
        {q.isError ? (
          <ErrorState message={ivLoadError(q.error)} onRetry={() => void q.refetch()} />
        ) : !q.data ? (
          <LoadingBlock rows={3} height="h-28" />
        ) : (
          <>
            <PolicyPanel d={q.data} />
            {q.data.unsampled.length > 0 && <Unsampled d={q.data} />}
            {q.data.assignments.length === 0 ? (
              <EmptyState icon="🧪" title="لا عينات بعد" hint="تظهر هنا بعد أن يرسل الأستاذ نتائج كل التسليمات في واجب." data-testid="empty-samples" />
            ) : (
              q.data.assignments.map((a) => <AssignmentSample key={a.id} d={q.data!} assignmentId={a.id} />)
            )}
          </>
        )}
      </div>
    </PageShell>
  );
}

function useInvalidate() {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: ['iv-overview'] });
    void qc.invalidateQueries({ queryKey: ['iv-my-samples'] });
  };
}

function PolicyPanel({ d }: { d: SamplesOverview }) {
  const { toast } = useToast();
  const invalidate = useInvalidate();
  const [ivRequired, setIvRequired] = useState(d.policy.iv_required);
  const [pct, setPct] = useState(d.policy.sample_pct);
  useEffect(() => { setIvRequired(d.policy.iv_required); setPct(d.policy.sample_pct); }, [d.policy.iv_required, d.policy.sample_pct]);
  const dirty = ivRequired !== d.policy.iv_required || pct !== d.policy.sample_pct;
  const save = useMutation({
    mutationFn: () => savePolicy({ iv_required: ivRequired, sample_pct: pct }),
    onSuccess: () => { toast({ title: 'تم الحفظ' }); invalidate(); },
    onError: (e) => toast({ title: ivErrorMessage(e), variant: 'destructive' }),
  });

  return (
    <Panel data-testid="panel-policy">
      <h2 className="font-display font-semibold">سياسة المدرسة</h2>
      <label className="mt-4 flex cursor-pointer items-start gap-3">
        <input type="checkbox" checked={ivRequired} onChange={(e) => setIvRequired(e.target.checked)} data-testid="checkbox-iv-required" className="mt-1 h-5 w-5 accent-[hsl(var(--primary))]" />
        <span>
          <span className="font-medium">التحقق قبل النشر، واعتماد التقديرات بعد العينة</span>
          <span className="block text-sm text-muted-foreground">الواجب الرسمي لا يصل للطلاب قبل موافقة مقيّم داخلي، والتقديرات لا تُصدَّر قبل اعتماد العينة.</span>
        </span>
      </label>
      <div className="mt-5">
        <div className="flex items-center justify-between text-sm">
          <span className="font-medium">نسبة العينة</span>
          <span className="num font-semibold text-primary" data-testid="text-sample-pct">{pct}%</span>
        </div>
        <input type="range" min={10} max={40} step={5} value={pct} onChange={(e) => setPct(Number(e.target.value))} data-testid="slider-sample-pct" className="mt-2 w-full accent-[hsl(var(--primary))]" dir="ltr" />
        <div className="flex justify-between text-xs text-muted-foreground" dir="ltr"><span>10%</span><span>40%</span></div>
      </div>
      {dirty && (
        <button type="button" disabled={save.isPending} onClick={() => save.mutate()} data-testid="button-save-policy" className={`${btn({ size: 'sm' })} mt-4`}>
          حفظ
        </button>
      )}
      <div className="mt-4 text-sm text-muted-foreground">
        المقيّمون: {d.verifiers.map((v) => `${v.name}${v.open ? ` (${v.open})` : ''}`).join('، ')}
        {d.verifiers.every((v) => v.role === 'coordinator') && (
          <> · <Link href="/coordinator/users" className="text-primary hover:underline">عيّن مقيّماً داخلياً من صفحة المستخدمين</Link></>
        )}
      </div>
    </Panel>
  );
}

function Unsampled({ d }: { d: SamplesOverview }) {
  const { toast } = useToast();
  const invalidate = useInvalidate();
  const build = useMutation({
    mutationFn: buildSample,
    onSuccess: (n) => { toast({ title: `اختيرت عينة من ${n}` }); invalidate(); },
    onError: (e) => toast({ title: ivErrorMessage(e), variant: 'destructive' }),
  });
  return (
    <Panel data-testid="panel-unsampled">
      <h2 className="font-display font-semibold">واجبات صُحّح بعضها ولم تُختر عينتها</h2>
      <ul className="mt-3 flex flex-col divide-y divide-border/60">
        {d.unsampled.map((a) => (
          <li key={a.id} className="flex items-center justify-between gap-3 py-2 text-sm">
            <span className="min-w-0 truncate"><span dir="auto">{a.title}</span> · {a.class_name} · <span className="num">{a.graded}</span> مصحّح</span>
            <button type="button" disabled={build.isPending} onClick={() => build.mutate(a.id)} data-testid={`button-build-sample-${a.id}`} className={btn({ variant: 'soft', size: 'sm' })}>
              اختر العينة الآن
            </button>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

function AssignmentSample({ d, assignmentId }: { d: SamplesOverview; assignmentId: string }) {
  const { toast } = useToast();
  const invalidate = useInvalidate();
  const a = d.assignments.find((x) => x.id === assignmentId)!;
  const items = useMemo(() => d.items.filter((x) => x.assignment_id === assignmentId), [d.items, assignmentId]);
  const [zip, setZip] = useState<string | null>(null);
  const assign = useMutation({
    mutationFn: (v: { id: string; verifier: string | null }) => assignSample(v.id, v.verifier),
    onSuccess: invalidate,
    onError: (e) => toast({ title: ivErrorMessage(e), variant: 'destructive' }),
  });
  const auto = useMutation({
    mutationFn: () => autoAssign(assignmentId),
    onSuccess: (n) => { toast({ title: n ? `وُزّعت ${n}` : 'لا يوجد مقيّم متاح لغير المُسندة' }); invalidate(); },
    onError: (e) => toast({ title: ivErrorMessage(e), variant: 'destructive' }),
  });
  const agreed = items.filter((x) => x.status === 'agreed').length;

  async function download() {
    setZip('0');
    try {
      await downloadSampleZip(a.title, items, (n, t) => setZip(`${n}/${t}`));
    } catch {
      toast({ title: 'تعذّر تجهيز الملف المضغوط', variant: 'destructive' });
    } finally {
      setZip(null);
    }
  }

  return (
    <section className="rounded-2xl border border-card-border bg-card" data-testid={`section-sample-${assignmentId}`}>
      <div className="flex flex-wrap items-center justify-between gap-3 p-4 sm:p-5">
        <div className="min-w-0">
          <h2 dir="auto" className="truncate font-display text-lg font-semibold">{a.title}</h2>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
            {a.class_name} · <span className="num">{agreed}/{items.length}</span> موافق
            {a.grades_approved_at ? <Tag tone="green">التقديرات معتمدة</Tag> : <Tag tone="yellow">غير معتمدة بعد</Tag>}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {items.some((x) => x.status === 'open' && !x.verifier_id) && (
            <button type="button" disabled={auto.isPending} onClick={() => auto.mutate()} data-testid={`button-auto-assign-${assignmentId}`} className={btn({ variant: 'outline', size: 'sm' })}>
              <Shuffle />وزّع تلقائياً
            </button>
          )}
          <button type="button" disabled={zip !== null} onClick={download} data-testid={`button-download-sample-${assignmentId}`} className={btn({ variant: 'outline', size: 'sm' })}>
            {zip !== null ? <Loader2 className="animate-spin" /> : <Download />}
            {zip !== null ? zip : 'نزّل العينة'}
          </button>
        </div>
      </div>
      <ul className="divide-y divide-border/60 border-t border-border">
        {items.map((x) => {
          const options = d.verifiers.filter((v) => v.id !== x.teacher_id);
          return (
            <li key={x.submission_id} className="flex flex-col gap-2 p-4 sm:flex-row sm:items-center sm:gap-3" data-testid={`row-distribute-${x.submission_id}`}>
              <div className="flex min-w-0 flex-1 items-center gap-3">
                {x.grade ? <GradeLetter grade={x.grade} size="sm" /> : <span className="w-6 text-center text-muted-foreground">—</span>}
                <Link href={`/quality/samples/${x.submission_id}`} className="min-w-0 truncate font-medium hover:underline" dir="auto">{x.owner}</Link>
                <span className="hidden gap-1 sm:flex">{x.reasons.map((r) => <Tag key={r} tone="muted">{reasonLabel(r)}</Tag>)}</span>
              </div>
              <div className="flex items-center gap-2">
                <select
                  aria-label="المقيّم"
                  value={x.verifier_id ?? ''}
                  disabled={x.status !== 'open' || assign.isPending}
                  onChange={(e) => assign.mutate({ id: x.submission_id, verifier: e.target.value || null })}
                  data-testid={`select-verifier-${x.submission_id}`}
                  className="h-10 min-w-0 flex-1 rounded-xl border border-input bg-background px-3 text-sm outline-none focus:border-primary sm:w-44"
                >
                  <option value="">غير مُسندة</option>
                  {options.map((v) => <option key={v.id} value={v.id}>{v.name}{v.role === 'coordinator' ? ' (أنت)' : ''}</option>)}
                </select>
                <StatusBadge tone={SAMPLE_STATUS[x.status].tone} label={SAMPLE_STATUS[x.status].label} />
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
