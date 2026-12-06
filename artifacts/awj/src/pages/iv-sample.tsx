import { useState } from 'react';
import { Link, useParams } from 'wouter';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, Check, Printer, X } from 'lucide-react';
import { AppHeader, PageShell, StatusBadge } from '@/components/shared';
import { ErrorState, LoadingBlock, Panel, Tag, btn } from '@/components/shared/kit';
import { GradeLetter } from '@/components/grading/GradeLetter';
import { SubmittedFiles } from '@/components/submission/SubmittedFiles';
import { useToast } from '@/hooks/use-toast';
import { VERDICT_LABEL, VERDICT_TONE } from '@/lib/grading';
import { formatShort, type SubmissionFile } from '@/lib/submissions';
import { ivLoadError, LOG_LABEL, SAMPLE_STATUS, decideSample, fetchSampleView, ivErrorMessage, reasonLabel, sampleViewKey, type SampleView } from '@/lib/iv';
import { BriefBody } from './iv-assignment';

/**
 * One sampled submission (verifier / coordinator): the brief and criteria, the original files as handed in,
 * the teacher's verdicts, feedback and declarations → "أوافق على التقييم" / "لا أوافق" (reason + action).
 */
export default function IvSamplePage() {
  const { id } = useParams<{ id: string }>();
  const q = useQuery({ queryKey: sampleViewKey(id), queryFn: () => fetchSampleView(id) });

  return (
    <PageShell width="default">
      <AppHeader />
      <div className="mx-auto max-w-4xl pb-24">
        <div className="mt-10 flex items-center justify-between gap-3">
          <Link href="/quality/samples" data-testid="link-back" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
            <ArrowRight className="h-4 w-4" />
            عيناتي
          </Link>
          {q.data && (
            <a href={`${import.meta.env.BASE_URL}quality/samples/${id}/print`} target="_blank" rel="noreferrer" data-testid="link-print-form" className={btn({ variant: 'outline', size: 'sm' })}>
              <Printer />نموذج التحقق
            </a>
          )}
        </div>
        {q.isError ? (
          <ErrorState className="mt-6" message={ivLoadError(q.error)} onRetry={() => void q.refetch()} />
        ) : !q.data ? (
          <LoadingBlock rows={4} className="mt-6" height="h-28" />
        ) : (
          <Body v={q.data} />
        )}
      </div>
    </PageShell>
  );
}

function Body({ v }: { v: SampleView }) {
  const [briefOpen, setBriefOpen] = useState(false);
  const files: SubmissionFile[] = v.files.map((f) => ({ ...f, task_id: f.task, sha256: '' }));
  const answers = (v.answers ?? []).filter((a) => a.question);

  return (
    <div className="mt-4 flex flex-col gap-5 animate-rise">
      <div>
        <div className="flex flex-wrap items-center gap-3">
          {v.item.grade && <GradeLetter grade={v.item.grade} />}
          <h1 dir="auto" className="font-display text-2xl font-bold" data-testid="text-sample-owner">{v.item.owner}</h1>
          <StatusBadge tone={SAMPLE_STATUS[v.item.status].tone} label={SAMPLE_STATUS[v.item.status].label} />
        </div>
        <p className="mt-1 text-sm text-muted-foreground">
          <span dir="auto">{v.assignment.title}</span> · {v.assignment.class_name} · {v.assignment.teacher} · النسخة {v.item.version}
        </p>
        <div className="mt-2 flex flex-wrap gap-2">
          {v.item.reasons.map((r) => <Tag key={r} tone="muted">{reasonLabel(r)}</Tag>)}
          {v.item.is_resubmission && <Tag tone="primary">إعادة تسليم</Tag>}
          {v.is_late && <Tag tone="yellow">متأخر</Tag>}
          {v.source === 'qr' && <Tag tone="muted">📱 امسح وسلّم</Tag>}
        </div>
      </div>

      <Panel>
        <button type="button" onClick={() => setBriefOpen((x) => !x)} aria-expanded={briefOpen} data-testid="toggle-brief" className="flex w-full items-center justify-between font-display font-semibold">
          نص الواجب ومعاييره <span className="text-muted-foreground">{briefOpen ? '▾' : '▸'}</span>
        </button>
        {briefOpen && <div className="mt-4"><BriefBody a={v.assignment} /></div>}
      </Panel>

      <Panel data-testid="panel-sample-files">
        <h2 className="mb-3 font-display font-semibold">الملفات كما سلّمها {v.item.is_group ? 'الفريق' : 'الطالب'}</h2>
        <SubmittedFiles files={files} inline />
        <p className="mt-3 text-xs text-muted-foreground">
          سُلّم {formatShort(v.submitted_at)}{v.submitter ? ` · بواسطة ${v.submitter}` : ''} · إقرار الأصالة: {v.declared_at ? formatShort(v.declared_at) : 'لا يوجد'}
          {v.comprehensive_file_confirmed && ' · أكد الطالب أن الملف يشمل كل المهام'}
        </p>
      </Panel>

      {answers.length > 0 && (
        <Panel>
          <h2 className="mb-3 font-display font-semibold">أسئلة الفهم</h2>
          <ul className="flex flex-col gap-3 text-sm">
            {answers.map((a, i) => (
              <li key={i}><div dir="auto" className="text-muted-foreground">{a.question}</div><div dir="auto" className="mt-1">{a.answer || '—'}</div></li>
            ))}
          </ul>
        </Panel>
      )}

      {v.students.map((s) => (
        <Panel key={s.student_id} data-testid={`panel-student-${s.student_id}`}>
          <div className="mb-3 flex items-center justify-between gap-2">
            <h2 className="font-display font-semibold">أحكام الأستاذ{v.students.length > 1 ? ` — ${s.name}` : ''}</h2>
            {s.feedback?.grade && <GradeLetter grade={s.feedback.grade} size="sm" />}
          </div>
          <ul className="flex flex-col gap-2 text-sm">
            {s.marks.map((m) => (
              <li key={m.criterion_id} className="flex items-start gap-2">
                <span dir="ltr" className="w-14 shrink-0 font-semibold text-primary">{m.code}</span>
                <span className="min-w-0 flex-1" dir="auto">{m.description}{m.note && <span className="block text-xs text-muted-foreground">{m.note}</span>}</span>
                {m.verdict ? <StatusBadge tone={VERDICT_TONE[m.verdict]} label={VERDICT_LABEL[m.verdict]} /> : <span className="text-xs text-muted-foreground">—</span>}
              </li>
            ))}
          </ul>
          {s.feedback && (
            <div className="mt-4 rounded-xl border border-border bg-background p-3 text-sm">
              <div className="mb-1 text-xs text-muted-foreground">الفيدباك المرسل · {formatShort(s.feedback.sent_at)}{s.feedback.sent_by ? ` · ${s.feedback.sent_by}` : ''}</div>
              <p dir="auto" className="whitespace-pre-line">{s.feedback.body}</p>
              <div className="mt-2 text-xs text-muted-foreground">تأكيد الأستاذ للأصالة: {s.feedback.teacher_declared_at ? formatShort(s.feedback.teacher_declared_at) : 'لا يوجد'}</div>
            </div>
          )}
        </Panel>
      ))}

      {v.item.status !== 'open' && (
        <Panel tone={v.item.status === 'agreed' ? 'green' : 'red'} data-testid="panel-sample-decision">
          <div className="font-semibold">{v.item.status === 'agreed' ? 'أوافق على التقييم' : 'لا أوافق'} · {v.item.decided_by} · {v.item.decided_at && formatShort(v.item.decided_at)}</div>
          {v.item.reason && <p dir="auto" className="mt-1 text-sm">السبب: {v.item.reason}</p>}
          {v.item.action && <p dir="auto" className="mt-1 text-sm">الإجراء المطلوب: {v.item.action}</p>}
        </Panel>
      )}

      {v.log.length > 0 && (
        <details className="text-sm text-muted-foreground">
          <summary className="cursor-pointer">السجل</summary>
          <ul className="mt-2 flex flex-col gap-1">
            {v.log.map((l, i) => <li key={i}>{formatShort(l.at)} · {LOG_LABEL[l.action] ?? l.action}{l.actor ? ` · ${l.actor}` : ''}</li>)}
          </ul>
        </details>
      )}

      {v.can_decide && v.item.status === 'open' && <Decide id={v.item.submission_id} />}
      {!v.can_decide && v.item.status === 'open' && (
        <p className="text-sm text-muted-foreground" data-testid="text-cannot-decide">للعرض فقط: لا يمكنك التحقق من عمل صفك أو تقييمك.</p>
      )}
    </div>
  );
}

function Decide({ id }: { id: string }) {
  const { toast } = useToast();
  const qc = useQueryClient();
  const [no, setNo] = useState(false);
  const [reason, setReason] = useState('');
  const [action, setAction] = useState('');
  const m = useMutation({
    mutationFn: (agree: boolean) => decideSample(id, agree, agree ? null : reason.trim(), agree ? null : action.trim()),
    onSuccess: (r) => {
      toast({ title: r.status === 'agreed' ? (r.grades_approved ? 'تمت الموافقة، واعتُمدت تقديرات الواجب' : 'تمت الموافقة') : 'أُعيد للأستاذ مع السبب والإجراء' });
      void qc.invalidateQueries({ queryKey: sampleViewKey(id) });
      void qc.invalidateQueries({ queryKey: ['iv-my-samples'] });
      void qc.invalidateQueries({ queryKey: ['iv-overview'] });
      void qc.invalidateQueries({ queryKey: ['iv-issues'] });
    },
    onError: (e) => toast({ title: ivErrorMessage(e), variant: 'destructive' }),
  });
  const field = 'w-full rounded-xl border border-input bg-background p-3 text-sm outline-none focus:border-primary';

  return (
    <div className="sticky bottom-4 z-10 rounded-2xl border border-card-border bg-card p-4 shadow-xl" data-testid="panel-sample-decide">
      {no ? (
        <div className="flex flex-col gap-3">
          <textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={2} maxLength={1000} placeholder="السبب: أي حكم لا يدعمه الدليل؟" data-testid="input-sample-reason" className={field} />
          <textarea value={action} onChange={(e) => setAction(e.target.value)} rows={2} maxLength={1000} placeholder="الإجراء المطلوب من الأستاذ" data-testid="input-sample-action" className={field} />
          <div className="flex gap-2">
            <button type="button" disabled={m.isPending || reason.trim().length < 3 || action.trim().length < 3} onClick={() => m.mutate(false)} data-testid="button-sample-disagree-confirm" className={btn({ variant: 'danger' })}>
              <X />أرسل للأستاذ
            </button>
            <button type="button" onClick={() => setNo(false)} className={btn({ variant: 'ghost' })}>إلغاء</button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={m.isPending} onClick={() => m.mutate(true)} data-testid="button-sample-agree" className={btn({ variant: 'success', size: 'lg' })}>
            <Check />أوافق على التقييم
          </button>
          <button type="button" disabled={m.isPending} onClick={() => setNo(true)} data-testid="button-sample-disagree" className={btn({ variant: 'outline', size: 'lg' })}>
            <X />لا أوافق
          </button>
        </div>
      )}
    </div>
  );
}
