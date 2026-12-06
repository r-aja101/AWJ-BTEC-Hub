import { useState } from 'react';
import { Link, useLocation, useParams } from 'wouter';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, Check, FileText, Undo2 } from 'lucide-react';
import { AppHeader, PageShell } from '@/components/shared';
import { ErrorState, LoadingBlock, Panel, Tag, btn } from '@/components/shared/kit';
import { useToast } from '@/hooks/use-toast';
import { formatShort } from '@/lib/submissions';
import { ivLoadError, assignmentFileUrl, decideAssignment, fetchIvAssignment, ivErrorMessage, type IvAssignment } from '@/lib/iv';

/** One assignment brief for internal verification: tasks, criteria, conditions → approve or return with a note. */
export default function IvAssignmentPage() {
  const { id } = useParams<{ id: string }>();
  const q = useQuery({ queryKey: ['iv-assignment', id], queryFn: () => fetchIvAssignment(id) });

  return (
    <PageShell width="default">
      <AppHeader />
      <div className="mx-auto max-w-3xl pb-24">
        <Link href="/quality/assignments" data-testid="link-back" className="mt-10 inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
          <ArrowRight className="h-4 w-4" />
          التحقق من الواجبات
        </Link>
        {q.isError ? (
          <ErrorState className="mt-6" message={ivLoadError(q.error)} onRetry={() => void q.refetch()} />
        ) : !q.data ? (
          <LoadingBlock rows={3} className="mt-6" height="h-28" />
        ) : (
          <Brief a={q.data} />
        )}
      </div>
    </PageShell>
  );
}

export function BriefBody({ a }: { a: Pick<IvAssignment, 'tasks' | 'file_path' | 'file_name'> & Partial<Pick<IvAssignment, 'questions' | 'checklist'>> }) {
  const [opening, setOpening] = useState(false);
  async function openFile() {
    if (!a.file_path) return;
    setOpening(true);
    try {
      window.open(await assignmentFileUrl(a.file_path), '_blank', 'noopener');
    } finally {
      setOpening(false);
    }
  }
  return (
    <div className="flex flex-col gap-4">
      {a.file_path && (
        <button type="button" onClick={openFile} disabled={opening} data-testid="button-brief-file" className={btn({ variant: 'outline', size: 'sm' })}>
          <FileText />
          <span dir="auto" className="truncate">{a.file_name ?? 'ملف الواجب'}</span>
        </button>
      )}
      {a.tasks.map((t) => (
        <Panel key={t.id} data-testid={`brief-task-${t.letter}`}>
          <h3 className="font-display font-semibold">Task {t.letter}{t.title ? <span dir="auto"> — {t.title}</span> : null}</h3>
          <ul className="mt-3 flex flex-col gap-2 text-sm">
            {t.criteria.map((c) => (
              <li key={c.id} className="flex gap-2">
                <span dir="ltr" className="w-14 shrink-0 font-semibold text-primary">{c.code}</span>
                <span dir="auto">{c.verb ? <b>{c.verb} </b> : null}{c.description}</span>
              </li>
            ))}
          </ul>
        </Panel>
      ))}
      {!!a.questions?.length && (
        <Panel>
          <h3 className="font-display font-semibold">أسئلة الفهم</h3>
          <ol className="mt-2 list-inside list-decimal text-sm">{a.questions.map((x, i) => <li key={i} dir="auto">{x}</li>)}</ol>
        </Panel>
      )}
      {!!a.checklist?.length && (
        <Panel>
          <h3 className="font-display font-semibold">شروط الأستاذ قبل التسليم</h3>
          <ul className="mt-2 list-inside list-disc text-sm">{a.checklist.map((x, i) => <li key={i} dir="auto">{x}</li>)}</ul>
        </Panel>
      )}
    </div>
  );
}

function Brief({ a }: { a: IvAssignment }) {
  const { toast } = useToast();
  const qc = useQueryClient();
  const [, navigate] = useLocation();
  const [returning, setReturning] = useState(false);
  const [note, setNote] = useState('');
  const decide = useMutation({
    mutationFn: (ok: boolean) => decideAssignment(a.id, ok, ok ? null : note.trim()),
    onSuccess: (_d, ok) => {
      toast({ title: ok ? 'تمت الموافقة ونُشر للطلاب' : 'أُعيد للأستاذ مع ملاحظتك' });
      void qc.invalidateQueries({ queryKey: ['iv-pending'] });
      navigate('/quality/assignments');
    },
    onError: (e) => toast({ title: ivErrorMessage(e), variant: 'destructive' }),
  });
  const canDecide = a.iv_state === 'pending' && !a.own;

  return (
    <div className="mt-4 animate-rise">
      <h1 dir="auto" className="font-display text-2xl font-bold sm:text-3xl" data-testid="text-brief-title">{a.title}</h1>
      <p className="mt-1 text-sm text-muted-foreground">
        {a.class_name}{a.unit ? ` · ${a.unit}` : ''} · {a.teacher} · {a.submission_mode === 'group' ? 'جماعي' : 'فردي'}
        {a.due_at ? ` · الموعد ${formatShort(a.due_at)}` : ''}{a.allow_late ? ' · يقبل المتأخر' : ''}
      </p>
      <div className="mt-2 flex flex-wrap gap-2">
        {a.iv_state === 'pending' && <Tag tone="yellow">بانتظار التحقق</Tag>}
        {a.iv_state === 'changes' && <Tag tone="red">أُعيد للتعديل</Tag>}
        {a.iv_state === 'approved' && <Tag tone="green">موافق عليه{a.iv_by ? ` — ${a.iv_by}` : ''}</Tag>}
        {a.own && <Tag tone="muted">عملك — لا يمكنك التحقق منه</Tag>}
      </div>
      {a.iv_note && <p dir="auto" className="mt-3 rounded-xl border border-border bg-card p-3 text-sm">ملاحظة المقيّم: {a.iv_note}</p>}

      <div className="mt-6"><BriefBody a={a} /></div>

      {canDecide && (
        <div className="sticky bottom-4 z-10 mt-6 rounded-2xl border border-card-border bg-card p-4 shadow-xl" data-testid="panel-iv-decide">
          {returning ? (
            <div className="flex flex-col gap-3">
              <textarea
                value={note}
                onChange={(e) => setNote(e.target.value)}
                rows={3}
                maxLength={1000}
                placeholder="ما الذي يجب تعديله؟"
                data-testid="input-iv-note"
                className="w-full rounded-xl border border-input bg-background p-3 text-sm outline-none focus:border-primary"
              />
              <div className="flex gap-2">
                <button type="button" disabled={decide.isPending || note.trim().length < 3} onClick={() => decide.mutate(false)} data-testid="button-iv-return-confirm" className={btn({ variant: 'danger' })}>
                  <Undo2 />أعده للأستاذ
                </button>
                <button type="button" onClick={() => setReturning(false)} className={btn({ variant: 'ghost' })}>إلغاء</button>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap gap-2">
              <button type="button" disabled={decide.isPending} onClick={() => decide.mutate(true)} data-testid="button-iv-approve" className={btn({ variant: 'success', size: 'lg' })}>
                <Check />أوافق وانشر
              </button>
              <button type="button" disabled={decide.isPending} onClick={() => setReturning(true)} data-testid="button-iv-return" className={btn({ variant: 'outline', size: 'lg' })}>
                <Undo2 />يحتاج تعديل
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
