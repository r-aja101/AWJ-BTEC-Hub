import { Plus, Trash2 } from 'lucide-react';
import { LEVELS, VERB_LABELS, inferVerb, type CriterionLevel, type CriterionVerb } from '@/lib/assignments';
import { cn } from '@/lib/utils';
import { newCriterion, renumber, type EdCriterion, type EdTask, type Errors } from './editor-state';

const MAX_CRITERIA = 30;

const LEVEL_TONE: Record<CriterionLevel, string> = {
  P: 'text-status-green',
  M: 'text-status-yellow',
  D: 'text-primary',
};

const controlBase =
  'h-11 rounded-lg border bg-background px-2 text-sm outline-none transition-colors focus:border-primary focus:ring-2 focus:ring-primary/25';

/** One task: optional title, criteria rows, "+ أضف معيار". */
export function TaskEditor({
  task,
  errors,
  canRemove,
  locked = false,
  onChange,
  onRemove,
  onBlocked,
}: {
  task: EdTask;
  errors: Errors;
  canRemove: boolean;
  /** Students already submitted: saved tasks/criteria can't be deleted, saved levels can't change. */
  locked?: boolean;
  onChange: (t: EdTask) => void;
  onRemove: () => void;
  onBlocked?: (message: string) => void;
}) {
  const taskError = errors[`task:${task.key}`];
  const set = (criteria: EdCriterion[]) => onChange(renumber({ ...task, criteria }));

  return (
    <section data-testid={`card-task-${task.letter}`} className={cn('rounded-2xl border bg-card p-4 sm:p-5', taskError ? 'border-status-red-border' : 'border-card-border')}>
      <div className="flex items-center gap-3">
        <span dir="ltr" className="shrink-0 rounded-lg bg-primary/15 px-2.5 py-1 font-display text-sm font-bold text-primary">
          Task {task.letter}
        </span>
        <input
          value={task.title}
          onChange={(e) => onChange({ ...task, title: e.target.value })}
          placeholder="عنوان المهمة (اختياري)"
          aria-label={`عنوان المهمة ${task.letter}`}
          aria-invalid={!!taskError}
          dir="auto"
          data-testid={`input-task-title-${task.letter}`}
          className="h-10 min-w-0 flex-1 border-b border-transparent bg-transparent px-1 text-base outline-none placeholder:text-muted-foreground/60 focus:border-primary"
        />
        {canRemove && (
          <button
            type="button"
            onClick={() => (locked && task.id ? onBlocked?.(`لا يمكن حذف Task ${task.letter}: عليها تسليمات من الطلاب`) : onRemove())}
            aria-label={`حذف المهمة ${task.letter}`}
            data-testid={`button-remove-task-${task.letter}`}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-status-red-soft hover:text-status-red"
          >
            <Trash2 className="h-4 w-4" />
          </button>
        )}
      </div>
      {taskError && <p data-testid={`error-task-${task.letter}`} className="mt-2 text-xs text-status-red">{taskError}</p>}

      <div className="mt-4 flex flex-col gap-3">
        {task.criteria.map((c) => (
          <CriterionRow
            key={c.key}
            c={c}
            errors={errors}
            levelLocked={locked && !!c.id}
            onChange={(next) => set(task.criteria.map((x) => (x.key === c.key ? next : x)))}
            onRemove={() =>
              locked && c.id
                ? onBlocked?.(`لا يمكن حذف المعيار ${c.code}: عليه تسليمات من الطلاب`)
                : set(task.criteria.filter((x) => x.key !== c.key))
            }
          />
        ))}
      </div>

      {task.criteria.length < MAX_CRITERIA && (
        <button
          type="button"
          onClick={() => {
            const last = task.criteria[task.criteria.length - 1]?.level ?? 'P';
            set([...task.criteria, newCriterion(last)]);
          }}
          data-testid={`button-add-criterion-${task.letter}`}
          className="mt-3 inline-flex h-10 items-center gap-1.5 rounded-lg px-2 text-sm font-medium text-primary hover:bg-primary/10"
        >
          <Plus className="h-4 w-4" />
          أضف معيار
        </button>
      )}
    </section>
  );
}

function CriterionRow({
  c,
  errors,
  levelLocked,
  onChange,
  onRemove,
}: {
  c: EdCriterion;
  errors: Errors;
  levelLocked: boolean;
  onChange: (c: EdCriterion) => void;
  onRemove: () => void;
}) {
  const codeError = errors[`code:${c.key}`];
  const textError = errors[`text:${c.key}`];
  return (
    <div data-testid={`row-criterion-${c.code || c.key}`}>
      <div className="flex flex-wrap items-start gap-2 sm:flex-nowrap">
        <select
          value={c.level}
          onChange={(e) => onChange({ ...c, level: e.target.value as CriterionLevel })}
          aria-label="المستوى"
          disabled={levelLocked}
          title={levelLocked ? 'لا يتغير المستوى بعد وجود تسليمات' : undefined}
          data-testid={`select-level-${c.key}`}
          className={cn(controlBase, 'w-16 shrink-0 cursor-pointer text-center font-display font-bold disabled:cursor-not-allowed disabled:opacity-70', LEVEL_TONE[c.level], 'border-input')}
        >
          {LEVELS.map((l) => (
            <option key={l} value={l}>{l}</option>
          ))}
        </select>
        <input
          value={c.code}
          onChange={(e) => onChange({ ...c, code: e.target.value.toUpperCase(), codeEdited: true })}
          aria-label="كود المعيار"
          aria-invalid={!!codeError}
          dir="ltr"
          maxLength={12}
          data-testid={`input-code-${c.key}`}
          className={cn(controlBase, 'w-24 shrink-0 text-center font-display', codeError ? 'border-status-red' : 'border-input')}
        />
        <input
          value={c.description}
          onChange={(e) => {
            const description = e.target.value;
            onChange({ ...c, description, verb: c.verbEdited ? c.verb : inferVerb(description) });
          }}
          placeholder="نص المعيار، مثل: Explain how…"
          aria-label="نص المعيار"
          aria-invalid={!!textError}
          dir="auto"
          data-testid={`input-criterion-${c.key}`}
          className={cn(controlBase, 'order-last w-full px-3 sm:order-none sm:w-auto sm:min-w-0 sm:flex-1', textError ? 'border-status-red' : 'border-input')}
        />
        <select
          value={c.verb ?? ''}
          onChange={(e) => onChange({ ...c, verb: (e.target.value || null) as CriterionVerb | null, verbEdited: true })}
          aria-label="فعل المعيار"
          title="فعل المعيار"
          data-testid={`select-verb-${c.key}`}
          className={cn(controlBase, 'ms-auto w-[5.5rem] shrink-0 cursor-pointer border-input text-xs sm:ms-0', !c.verb && 'text-muted-foreground')}
        >
          <option value="">الفعل؟</option>
          {(Object.keys(VERB_LABELS) as CriterionVerb[]).map((v) => (
            <option key={v} value={v}>{VERB_LABELS[v]}</option>
          ))}
        </select>
        <button
          type="button"
          onClick={onRemove}
          aria-label="حذف المعيار"
          data-testid={`button-remove-criterion-${c.key}`}
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-status-red-soft hover:text-status-red"
        >
          <Trash2 className="h-4 w-4" />
        </button>
      </div>
      {(codeError || textError) && (
        <p data-testid={`error-criterion-${c.key}`} className="mt-1 text-xs text-status-red">
          {[codeError, textError].filter(Boolean).join(' · ')}
        </p>
      )}
    </div>
  );
}
