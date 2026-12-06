import { Users } from 'lucide-react';
import { SubmittedFiles } from '@/components/submission/SubmittedFiles';
import { CheckWarning } from '@/components/submission/CheckWarning';
import type { AssignmentFull } from '@/lib/assignments';
import { formatShort, type Submission } from '@/lib/submissions';

/** Right side of the grading screen: the student's work (images / PDFs inline) + answers. */
export function WorkPanel({ a, s, isGroup }: { a: AssignmentFull; s: Submission; isGroup: boolean }) {
  return (
    <div className="flex flex-col gap-5">
      <p className="text-sm text-muted-foreground">
        <span className="font-display font-bold text-primary" dir="ltr">v{s.version}</span> · {formatShort(s.submitted_at)}
        {s.is_late && <span className="text-status-yellow"> · متأخر</span>}
        {isGroup && (
          <span className="inline-flex items-center gap-1"> · <Users className="h-3.5 w-3.5" /> سلّمها {s.submitter_name}</span>
        )}
        {' '}<CheckWarning report={s.check_report} testId="icon-check-grade" />
      </p>
      {a.tasks.map((t) => {
        const files = s.files.filter((f) => f.task_id === t.id || f.covers_all_tasks);
        return (
          <section key={t.id} data-testid={`work-task-${t.letter}`}>
            <h3 className="mb-2 font-display font-semibold">
              Task {t.letter}
              {t.title && <span dir="auto" className="ms-2 text-sm font-normal text-muted-foreground">{t.title}</span>}
            </h3>
            {files.length ? (
              <SubmittedFiles files={files} inline />
            ) : (
              <p className="rounded-xl border border-dashed border-status-yellow-border p-3 text-sm text-status-yellow">لا ملفات لهذه المهمة</p>
            )}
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
                {x.answer ? (
                  <p dir="auto" className="mt-1 whitespace-pre-wrap text-sm text-muted-foreground">{x.answer}</p>
                ) : (
                  <p className="mt-1 text-sm text-status-red">لم يُجب</p>
                )}
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
