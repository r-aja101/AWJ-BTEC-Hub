import { useState } from 'react';
import { CalendarClock, Download, FileText, HelpCircle, ListChecks, Users } from 'lucide-react';
import { useToast } from '@/hooks/use-toast';
import { supabase } from '@/lib/supabase';
import { FILES_BUCKET, VERB_LABELS, formatDue, timeLeft, type AssignmentFull, type CriterionLevel } from '@/lib/assignments';
import { cn } from '@/lib/utils';

const LEVEL_CHIP: Record<CriterionLevel, string> = {
  P: 'bg-status-green-soft text-status-green',
  M: 'bg-status-yellow-soft text-status-yellow',
  D: 'bg-primary/15 text-primary',
};

/** Read-only assignment: deadline, tasks + criteria, questions, checks, file. Used by teacher and student. */
export function AssignmentView({
  a,
  renderTaskFooter,
  showQuestions = true,
}: {
  a: AssignmentFull;
  /** Extra content under each task's criteria (student: upload zone / submitted files). */
  renderTaskFooter?: (task: AssignmentFull['tasks'][number]) => React.ReactNode;
  showQuestions?: boolean;
}) {
  const left = a.due_at ? timeLeft(a.due_at) : null;
  return (
    <div className="flex flex-col gap-5">
      <section className="flex flex-wrap items-center gap-x-6 gap-y-3 rounded-2xl border border-card-border bg-card p-4 sm:p-5">
        <div className="flex items-center gap-2">
          <CalendarClock className="h-5 w-5 text-muted-foreground" />
          <span data-testid="text-due">{a.due_at ? formatDue(a.due_at) : 'بدون موعد'}</span>
        </div>
        {left && (
          <span data-testid="text-time-left" className={cn('rounded-full px-3 py-1 text-xs font-medium', left.past ? 'bg-muted text-muted-foreground' : left.soon ? 'bg-status-red-soft text-status-red' : 'bg-status-green-soft text-status-green')}>
            {left.text}
          </span>
        )}
        {a.submission_mode === 'group' && (
          <span className="inline-flex items-center gap-1.5 text-sm text-muted-foreground">
            <Users className="h-4 w-4" /> تسليم بالمجموعة
          </span>
        )}
        {a.allow_late && <span className="text-sm text-muted-foreground">يُقبل التسليم المتأخر</span>}
        {a.file_path && a.file_name && <FileButton path={a.file_path} name={a.file_name} />}
      </section>

      {a.tasks.map((t) => (
        <section key={t.id} data-testid={`view-task-${t.letter}`} className="rounded-2xl border border-card-border bg-card p-4 sm:p-5">
          <div className="flex items-center gap-3">
            <span dir="ltr" className="rounded-lg bg-primary/15 px-2.5 py-1 font-display text-sm font-bold text-primary">Task {t.letter}</span>
            {t.title && <h3 dir="auto" className="font-display font-semibold">{t.title}</h3>}
          </div>
          <ul className="mt-4 flex flex-col divide-y divide-border/60">
            {t.criteria.map((c) => (
              <li key={c.id} data-testid={`view-criterion-${c.code}`} className="flex items-start gap-3 py-3 first:pt-0 last:pb-0">
                <span dir="ltr" className={cn('mt-0.5 shrink-0 rounded-md px-2 py-0.5 font-display text-xs font-bold', LEVEL_CHIP[c.level])}>{c.code}</span>
                <span dir="auto" className="min-w-0 flex-1 text-sm leading-relaxed">{c.description}</span>
                {c.verb && <span className="shrink-0 text-xs text-muted-foreground">{VERB_LABELS[c.verb]}</span>}
              </li>
            ))}
          </ul>
          {renderTaskFooter?.(t)}
        </section>
      ))}

      {showQuestions && a.understanding_questions.length > 0 && (
        <ListCard icon={<HelpCircle className="h-5 w-5 text-primary" />} title="أسئلة الفهم" items={a.understanding_questions.map((q) => q.question)} testId="view-questions" />
      )}
      {a.checklist_items.length > 0 && (
        <ListCard icon={<ListChecks className="h-5 w-5 text-primary" />} title="شروط الفحص" items={a.checklist_items.map((c) => c.text)} testId="view-checklist" />
      )}
    </div>
  );
}

function ListCard({ icon, title, items, testId }: { icon: React.ReactNode; title: string; items: string[]; testId: string }) {
  return (
    <section data-testid={testId} className="rounded-2xl border border-card-border bg-card p-4 sm:p-5">
      <h3 className="flex items-center gap-2 font-display font-semibold">{icon}{title}</h3>
      <ol className="mt-3 flex list-decimal flex-col gap-2 ps-5 text-sm">
        {items.map((x, i) => <li key={i} dir="auto">{x}</li>)}
      </ol>
    </section>
  );
}

function FileButton({ path, name }: { path: string; name: string }) {
  const { toast } = useToast();
  const [loading, setLoading] = useState(false);
  async function open() {
    setLoading(true);
    const { data, error } = await supabase!.storage.from(FILES_BUCKET).createSignedUrl(path, 600, { download: name });
    setLoading(false);
    if (error || !data) {
      toast({ title: 'تعذّر فتح الملف', variant: 'destructive' });
      return;
    }
    window.location.href = data.signedUrl;
  }
  return (
    <button
      type="button"
      onClick={() => void open()}
      disabled={loading}
      data-testid="button-download-file"
      className="inline-flex h-10 items-center gap-2 rounded-xl border border-border px-3 text-sm transition-colors hover:border-primary/60 disabled:opacity-60"
    >
      <FileText className="h-4 w-4 text-primary" />
      <span dir="auto" className="max-w-[12rem] truncate">{name}</span>
      <Download className="h-4 w-4 text-muted-foreground" />
    </button>
  );
}
