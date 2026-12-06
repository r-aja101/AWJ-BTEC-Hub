import { useMemo, useRef, useState } from 'react';
import { Link } from 'wouter';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, ClipboardCheck, MessageSquarePlus, Users } from 'lucide-react';
import { StatusBadge, type StatusTone } from '@/components/shared';
import { EmptyState, ErrorState, LoadingBlock, Tag, btn } from '@/components/shared/kit';
import { ImperativeWarning } from '@/components/grading/ImperativeWarning';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { supabase } from '@/lib/supabase';
import type { AssignmentFull } from '@/lib/assignments';
import { fetchSubmissions, formatShort, type Submission } from '@/lib/submissions';
import { SubmittedFiles } from './SubmittedFiles';
import { CheckWarning } from './CheckWarning';
import { GradeLetter } from '@/components/grading/GradeLetter';
import { useToast } from '@/hooks/use-toast';
import { RESULT_LABEL, RESULT_TONE, addNoteToMany, fetchOverview, gradingErrorFrom, gradingErrorMessage, type OverviewItem } from '@/lib/grading';
import { cleanUserText } from '@/lib/text';

interface Owner {
  key: string;
  name: string;
  detail?: string;
}

interface Row extends Owner {
  latest: Submission | undefined;
  history: Submission[];
  status: { tone: StatusTone; label: string };
}

/** Teacher: who submitted what (one row per student, or per group in group mode). */
export function SubmissionsTable({ a }: { a: AssignmentFull }) {
  const isGroup = a.submission_mode === 'group';
  const subs = useQuery({ queryKey: ['submissions', a.id], queryFn: () => fetchSubmissions(a.id), refetchInterval: 30_000 });
  const owners = useQuery({
    queryKey: ['submission-owners', a.class_id, a.submission_mode],
    queryFn: async (): Promise<Owner[]> => {
      const [g, m] = await Promise.all([
        supabase!.from('groups').select('id,name,position').eq('class_id', a.class_id).order('position'),
        supabase!.from('class_members').select('student_id,group_id,profiles(full_name)').eq('class_id', a.class_id),
      ]);
      if (g.error) throw g.error;
      if (m.error) throw m.error;
      const members = (m.data ?? []) as unknown as { student_id: string; group_id: string | null; profiles: { full_name: string } | null }[];
      if (!isGroup) {
        return members
          .map((x) => ({ key: x.student_id, name: x.profiles?.full_name ?? '—' }))
          .sort((x, y) => x.name.localeCompare(y.name, 'ar'));
      }
      return (g.data ?? []).map((grp) => {
        const names = members.filter((x) => x.group_id === grp.id).map((x) => x.profiles?.full_name ?? '—');
        return { key: grp.id as string, name: grp.name as string, detail: names.join('، ') };
      });
    },
  });
  const overview = useQuery({ queryKey: ['grading-overview', a.id], queryFn: () => fetchOverview(a.id), refetchInterval: 30_000 });
  const grading = useMemo(() => new Map((overview.data ?? []).map((x) => [x.submission_id, x])), [overview.data]);
  const [open, setOpen] = useState<string | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [noteOpen, setNoteOpen] = useState(false);

  const rows = useMemo<Row[]>(() => {
    if (!owners.data || !subs.data) return [];
    const byOwner = new Map<string, Submission[]>();
    for (const s of subs.data) {
      const k = (isGroup ? s.owner_group : s.owner_student) ?? '';
      byOwner.set(k, [...(byOwner.get(k) ?? []), s]);
    }
    const list: Row[] = owners.data.map((o) => {
      const history = byOwner.get(o.key) ?? [];
      const latest = history.find((s) => s.is_latest) ?? history[0];
      return { ...o, history, latest, status: statusOf(latest) };
    });
    // Submitted by an owner no longer in the class (left / group removed): still show it.
    for (const [k, history] of byOwner) {
      if (owners.data.some((o) => o.key === k)) continue;
      const latest = history.find((s) => s.is_latest) ?? history[0];
      list.push({ key: k, name: isGroup ? 'مجموعة سابقة' : latest.submitter_name, history, latest, status: statusOf(latest) });
    }
    const order = (r: Row) => (r.latest ? 1 : 0);
    return list.sort((x, y) => order(x) - order(y));
  }, [owners.data, subs.data, isGroup]);

  const submitted = rows.filter((r) => r.latest).length;
  const selected = rows.find((r) => r.key === open);

  if (owners.isError || subs.isError) return <ErrorState message="تعذّر تحميل التسليمات." onRetry={() => { void owners.refetch(); void subs.refetch(); }} />;
  if (!owners.isSuccess || !subs.isSuccess) return <LoadingBlock height="h-48" />;

  function togglePick(id: string, on: boolean) {
    setPicked((p) => {
      const n = new Set(p);
      if (on) n.add(id);
      else n.delete(id);
      return n;
    });
  }

  return (
    <section data-testid="section-submissions" className="rounded-2xl border border-card-border bg-card">
      <div className="flex flex-wrap items-center justify-between gap-3 p-4 sm:p-5">
        <h2 className="font-display text-lg font-semibold">التسليمات</h2>
        {picked.size > 0 && (
          <button
            type="button"
            onClick={() => setNoteOpen(true)}
            data-testid="button-bulk-note"
            className={btn({ variant: 'soft', size: 'sm' })}
          >
            <MessageSquarePlus className="h-4 w-4" />
            ملاحظة لـ <span className="num">{picked.size}</span>
          </button>
        )}
        <span data-testid="text-submitted-count" className="font-display text-lg font-bold">
          سلّم <span className="text-primary">{submitted}</span> من {rows.length}
        </span>
      </div>
      {rows.length === 0 ? (
        <div className="border-t border-border p-4">
          <EmptyState
            icon={isGroup ? '👥' : '🎒'}
            title={isGroup ? 'لا توجد مجموعات في هذا الصف بعد.' : 'لا يوجد طلاب في هذا الصف بعد.'}
            hint={isGroup ? 'وزّع الطلاب على مجموعات من صفحة الصف.' : 'شارك كود الصف مع طلابك من صفحة الصف.'}
            data-testid="empty-submissions"
          />
        </div>
      ) : (
        <>
        {/* Phone: one card per row */}
        <ul className="flex flex-col divide-y divide-border/60 border-t border-border sm:hidden" data-testid="list-submissions-mobile">
          {rows.map((r) => (
            <li key={r.key} data-testid={`card-submission-${r.key}`} className="flex items-start gap-3 p-4">
              {r.latest ? (
                <input
                  type="checkbox"
                  aria-label={`تحديد ${r.name}`}
                  checked={picked.has(r.latest.id)}
                  onChange={(e) => togglePick(r.latest!.id, e.target.checked)}
                  className="mt-1 h-5 w-5 shrink-0 accent-[hsl(var(--primary))]"
                />
              ) : <span className="w-5 shrink-0" />}
              <button type="button" disabled={!r.latest} onClick={() => r.latest && setOpen(r.key)} className="flex min-w-0 flex-1 flex-col gap-2 text-start">
                <span className="flex w-full items-center gap-1">
                  <span dir="auto" className="truncate font-medium">{r.name}</span>
                  {r.latest && <CheckWarning report={r.latest.check_report} testId={`icon-check-m-${r.key}`} />}
                  {r.latest && <ChevronLeft className="ms-auto h-4 w-4 shrink-0 text-muted-foreground" />}
                </span>
                {r.detail && <span className="line-clamp-1 text-xs text-muted-foreground">{r.detail}</span>}
                <span className="flex flex-wrap items-center gap-2">
                  <StatusBadge tone={r.status.tone} label={r.status.label} />
                  {r.latest && <GradingCell g={grading.get(r.latest.id)} />}
                </span>
                {r.latest && (
                  <span className="text-xs text-muted-foreground">
                    <span dir="ltr" className="font-display font-bold text-primary">v{r.latest.version}</span> · {formatShort(r.latest.submitted_at)}
                  </span>
                )}
              </button>
            </li>
          ))}
        </ul>
        <div className="hidden overflow-x-auto border-t border-border sm:block">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-xs text-muted-foreground">
                <th className="w-10 ps-4">
                  <span className="sr-only">تحديد</span>
                </th>
                <th className="px-4 py-2 text-start font-medium">{isGroup ? 'المجموعة' : 'الطالب'}</th>
                <th className="px-4 py-2 text-start font-medium">الحالة</th>
                <th className="px-4 py-2 text-start font-medium">التقييم</th>
                <th className="px-4 py-2 text-start font-medium">النسخة</th>
                <th className="px-4 py-2 text-start font-medium">الوقت</th>
                <th className="w-8" />
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr
                  key={r.key}
                  data-testid={`row-submission-${r.key}`}
                  onClick={() => r.latest && setOpen(r.key)}
                  className={r.latest ? 'cursor-pointer border-t border-border/60 hover:bg-background/40' : 'border-t border-border/60'}
                >
                  <td className="ps-4" onClick={(e) => e.stopPropagation()}>
                    {r.latest && (
                      <input
                        type="checkbox"
                        aria-label={`تحديد ${r.name}`}
                        checked={picked.has(r.latest.id)}
                        onChange={(e) => togglePick(r.latest!.id, e.target.checked)}
                        data-testid={`checkbox-row-${r.key}`}
                        className="h-4 w-4 accent-[hsl(var(--primary))]"
                      />
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-1">
                      <span dir="auto" className="font-medium">{r.name}</span>
                      {r.latest && <CheckWarning report={r.latest.check_report} testId={`icon-check-${r.key}`} />}
                    </div>
                    {r.detail && <div className="mt-0.5 line-clamp-1 text-xs text-muted-foreground">{r.detail}</div>}
                  </td>
                  <td className="px-4 py-3"><StatusBadge tone={r.status.tone} label={r.status.label} /></td>
                  <td className="px-4 py-3">{r.latest && <GradingCell g={grading.get(r.latest.id)} />}</td>
                  <td className="px-4 py-3 font-display font-bold text-primary" dir="ltr">{r.latest ? `v${r.latest.version}` : '—'}</td>
                  <td className="whitespace-nowrap px-4 py-3 text-muted-foreground">{r.latest ? formatShort(r.latest.submitted_at) : '—'}</td>
                  <td className="px-2">{r.latest && <ChevronLeft className="h-4 w-4 text-muted-foreground" />}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        </>
      )}

      <Dialog open={!!selected} onOpenChange={(o) => !o && setOpen(null)}>
        <DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto" dir="rtl">
          {selected?.latest && <SubmissionDetail a={a} row={selected} isGroup={isGroup} />}
        </DialogContent>
      </Dialog>

      <BulkNoteDialog
        open={noteOpen}
        onOpenChange={setNoteOpen}
        ids={[...picked]}
        onDone={() => {
          setPicked(new Set());
          setNoteOpen(false);
        }}
        assignmentId={a.id}
      />
    </section>
  );
}

function GradingCell({ g }: { g: OverviewItem | undefined }) {
  if (!g) return null;
  const again = g.is_resubmission && (
    <Tag tone="primary" data-testid={`badge-resubmission-${g.submission_id}`}>
      إعادة تسليم
    </Tag>
  );
  if (!g.sent)
    return (
      <span className="inline-flex flex-wrap items-center gap-2">
        {again}
        <span className="text-xs text-muted-foreground">ينتظر التصحيح</span>
      </span>
    );
  const first = g.results[0];
  const anyRevision = g.results.some((x) => x.result === 'needs_revision');
  const result = anyRevision ? 'needs_revision' : 'graded';
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      {again}
      {first && <GradeLetter grade={first.grade} size="sm" />}
      <StatusBadge tone={RESULT_TONE[result]} label={RESULT_LABEL[result]} />
    </span>
  );
}

function BulkNoteDialog({ open, onOpenChange, ids, onDone, assignmentId }: { open: boolean; onOpenChange: (o: boolean) => void; ids: string[]; onDone: () => void; assignmentId: string }) {
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const cleanedNote = cleanUserText(note).trim();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg" dir="rtl">
        <DialogTitle className="font-display text-xl">نفس الملاحظة لـ {ids.length}</DialogTitle>
        <p className="text-sm text-muted-foreground">تُضاف لفيدباك كل واحد منهم. من وصله فيدباك سابقاً تُضاف له الآن ويصله تنبيه.</p>
        <textarea
          value={note}
          onChange={(e) => setNote(e.target.value)}
          maxLength={500}
          rows={4}
          dir="auto"
          placeholder="مثال: الصفحات غير مرقّمة"
          data-testid="input-bulk-note"
          className="w-full resize-y rounded-xl border border-input bg-background p-3 text-sm outline-none focus:border-primary"
        />
        <ImperativeWarning text={note} />
        <button
          type="button"
          disabled={busy || !cleanedNote}
          onClick={async () => {
            if (inFlight.current || !cleanedNote) return;
            inFlight.current = true;
            setBusy(true);
            try {
              const n = await addNoteToMany(ids, cleanedNote);
              toast({ title: `حُفظت الملاحظة لـ ${n} تسليماً؛ تُعالج التنبيهات في الخلفية.` });
              setNote('');
              onDone();
              void queryClient.invalidateQueries({ queryKey: ['grading-overview', assignmentId] });
              void queryClient.invalidateQueries({ queryKey: ['grading'] });
            } catch (e) {
              toast({ title: gradingErrorFrom(e), variant: 'destructive' });
            } finally {
              inFlight.current = false;
              setBusy(false);
            }
          }}
          data-testid="button-save-bulk-note"
          className={btn({ size: 'md' })}
        >
          أضف الملاحظة
        </button>
      </DialogContent>
    </Dialog>
  );
}

function statusOf(latest: Submission | undefined): { tone: StatusTone; label: string } {
  if (!latest) return { tone: 'red', label: 'لم يسلّم' };
  return latest.is_late ? { tone: 'yellow', label: 'متأخر' } : { tone: 'green', label: 'سلّم' };
}

function SubmissionDetail({ a, row, isGroup }: { a: AssignmentFull; row: Row; isGroup: boolean }) {
  const [versionId, setVersionId] = useState(row.latest!.id);
  const s = row.history.find((x) => x.id === versionId) ?? row.latest!;
  return (
    <div className="flex flex-col gap-5">
      <div>
        <div className="flex flex-wrap items-center justify-between gap-2 pe-8">
          <DialogTitle className="font-display text-xl">{row.name}</DialogTitle>
          <Link
            href={`/t/assignments/${a.id}/grade?s=${row.latest!.id}`}
            data-testid="link-grade-this"
            className={btn({ size: 'sm' })}
          >
            <ClipboardCheck className="h-4 w-4" />
            صحّح
          </Link>
        </div>
        <p className="mt-1 text-sm text-muted-foreground">
          {s.source === 'qr' && <span title="من المشغل">📱 </span>}<span dir="ltr">v{s.version}</span> · {formatShort(s.submitted_at)}
          {s.is_late && <span className="text-status-yellow"> · متأخر</span>}
          {isGroup && (
            <span className="inline-flex items-center gap-1"> · <Users className="h-3.5 w-3.5" /> سلّمها {s.submitter_name}</span>
          )}
          {s.comprehensive_file_confirmed && <span> · أكد شمول الملف لجميع المهام</span>}
          {' '}<CheckWarning report={s.check_report} testId="icon-check-detail" />
        </p>
        {row.history.length > 1 && (
          <div className="mt-3 flex flex-wrap gap-2">
            {row.history.map((v) => (
              <button
                key={v.id}
                type="button"
                onClick={() => setVersionId(v.id)}
                data-testid={`button-version-${v.version}`}
                className={
                  v.id === s.id
                    ? btn({ size: 'sm' })
                    : btn({ variant: 'outline', size: 'sm' })
                }
              >
                v{v.version}
              </button>
            ))}
          </div>
        )}
      </div>

      {a.tasks.map((t) => {
        const files = s.files.filter((f) => f.task_id === t.id || f.covers_all_tasks);
        return (
          <section key={t.id}>
            <h3 className="mb-2 font-display font-semibold">
              Task {t.letter}
              {t.title && <span dir="auto" className="ms-2 text-sm font-normal text-muted-foreground">{t.title}</span>}
            </h3>
            {files.length ? <SubmittedFiles files={files} inline /> : <p className="text-sm text-muted-foreground">لا ملفات لهذه المهمة</p>}
          </section>
        );
      })}

      {s.answers.length > 0 && (
        <section>
          <h3 className="mb-2 font-display font-semibold">أسئلة الفهم</h3>
          <div className="flex flex-col gap-3">
            {s.answers.map((x) => (
              <div key={x.question_id} className="rounded-xl border border-border bg-background p-3">
                <div dir="auto" className="text-sm font-medium">{x.position}. {x.question}</div>
                <p dir="auto" className="mt-1 whitespace-pre-wrap text-sm text-muted-foreground">{x.answer}</p>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
