import { useRef, useState } from 'react';
import { ChevronDown, FileText, Plus, Trash2, Upload, X } from 'lucide-react';
import { MAX_CHECKS, MAX_FILE_MB, MAX_QUESTIONS, type SubmissionMode } from '@/lib/assignments';
import { cn } from '@/lib/utils';
import { newCheck, type EdCheck, type EditorState, type Errors } from './editor-state';
import { CHECK_KIND_LABELS, FILE_TYPE_LABELS, type CheckFileType, type CheckKind } from '@/lib/precheck';

/** Collapsed "خيارات إضافية": questions, checks, late, file, individual/group. */
export function ExtraOptions({
  state,
  errors,
  open,
  onOpenChange,
  onChange,
  modeLocked = false,
}: {
  modeLocked?: boolean;
  state: EditorState;
  errors: Errors;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onChange: (patch: Partial<EditorState>) => void;
}) {
  const fileInput = useRef<HTMLInputElement>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const shownFile = state.newFile?.name ?? state.file?.name ?? null;
  const summary = [
    state.questions.filter((q) => q.trim()).length && `${state.questions.filter((q) => q.trim()).length} أسئلة فهم`,
    state.checklist.filter((c) => c.value.trim()).length && `${state.checklist.filter((c) => c.value.trim()).length} شروط`,
    state.allowLate && 'يسمح بالتأخير',
    shownFile && 'ملف',
    state.mode === 'group' && 'تسليم بالمجموعة',
  ].filter(Boolean);

  return (
    <section className="rounded-2xl border border-card-border bg-card">
      <button
        type="button"
        onClick={() => onOpenChange(!open)}
        aria-expanded={open}
        data-testid="button-toggle-extras"
        className="flex w-full items-center justify-between gap-3 p-4 text-start sm:p-5"
      >
        <span>
          <span className="font-display font-semibold">خيارات إضافية</span>
          {!open && summary.length > 0 && <span className="ms-2 text-sm text-muted-foreground">({summary.join('، ')})</span>}
        </span>
        <ChevronDown className={cn('h-5 w-5 shrink-0 text-muted-foreground transition-transform', open && 'rotate-180')} />
      </button>

      {open && (
        <div className="flex flex-col gap-6 border-t border-border px-4 pb-5 pt-4 sm:px-5">
          {/* Submission mode */}
          <div>
            <div className="mb-2 text-sm font-medium">التسليم</div>
            <div className="inline-flex rounded-xl border border-border bg-background p-1">
              {(['individual', 'group'] as SubmissionMode[]).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => onChange({ mode: m })}
                  disabled={modeLocked && state.mode !== m}
                  aria-pressed={state.mode === m}
                  data-testid={`button-mode-${m}`}
                  className={cn('h-9 rounded-lg px-4 text-sm transition-colors disabled:cursor-not-allowed disabled:opacity-40', state.mode === m ? 'bg-primary font-semibold text-primary-foreground' : 'text-muted-foreground hover:text-foreground')}
                >
                  {m === 'individual' ? 'فردي' : 'مجموعة'}
                </button>
              ))}
            </div>
            {modeLocked && !errors.mode && <p className="mt-2 text-xs text-muted-foreground">لا تتغير بعد وجود تسليمات</p>}
            {errors.mode && <p data-testid="error-mode" className="mt-2 text-xs text-status-red">{errors.mode}</p>}
          </div>

          {/* Late */}
          <label className="flex cursor-pointer items-center justify-between gap-4">
            <span className="text-sm font-medium">السماح بالتسليم بعد الموعد</span>
            <input
              type="checkbox"
              checked={state.allowLate}
              onChange={(e) => onChange({ allowLate: e.target.checked })}
              data-testid="checkbox-allow-late"
              className="h-5 w-5 cursor-pointer accent-[hsl(var(--primary))]"
            />
          </label>

          {/* Understanding questions */}
          <TextList
            label="أسئلة الفهم"
            hint="يجيب عنها الطالب عند التسليم"
            items={state.questions}
            max={MAX_QUESTIONS}
            prefix="q"
            addLabel="سؤال فهم"
            placeholder="مثال: لماذا اخترت هذا الحل؟"
            errors={errors}
            onChange={(questions) => onChange({ questions })}
          />

          {/* Pre-submit conditions */}
          <ChecksEditor items={state.checklist} errors={errors} onChange={(checklist) => onChange({ checklist })} />

          {/* File */}
          <div>
            <div className="mb-2 text-sm font-medium">ملف الواجب</div>
            <input
              ref={fileInput}
              type="file"
              className="hidden"
              data-testid="input-assignment-file"
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (!f) return;
                if (f.size > MAX_FILE_MB * 1024 * 1024) return setFileError(`الحد الأقصى ${MAX_FILE_MB} ميغابايت`);
                setFileError(null);
                onChange({ newFile: f });
              }}
            />
            {shownFile ? (
              <div className="flex items-center gap-3 rounded-xl border border-border bg-background px-3 py-2">
                <FileText className="h-4 w-4 shrink-0 text-primary" />
                <span data-testid="text-file-name" dir="auto" className="min-w-0 flex-1 truncate text-sm">{shownFile}</span>
                <button
                  type="button"
                  onClick={() => onChange({ newFile: null, file: null })}
                  aria-label="إزالة الملف"
                  data-testid="button-remove-file"
                  className="flex h-8 w-8 items-center justify-center rounded-lg text-muted-foreground hover:text-status-red"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => fileInput.current?.click()}
                data-testid="button-pick-file"
                className="inline-flex h-11 items-center gap-2 rounded-xl border border-dashed border-border px-4 text-sm text-muted-foreground hover:border-primary/60 hover:text-foreground"
              >
                <Upload className="h-4 w-4" />
                اختر ملفاً
              </button>
            )}
            {(fileError || errors.file) && <p data-testid="error-file" className="mt-2 text-xs text-status-red">{fileError || errors.file}</p>}
          </div>
        </div>
      )}
    </section>
  );
}

function TextList({
  label,
  hint,
  items,
  max,
  prefix,
  addLabel,
  placeholder,
  errors,
  onChange,
}: {
  label: string;
  hint: string;
  items: string[];
  max: number;
  prefix: string;
  addLabel: string;
  placeholder: string;
  errors: Errors;
  onChange: (items: string[]) => void;
}) {
  return (
    <div>
      <div className="mb-2 flex items-baseline gap-2">
        <span className="text-sm font-medium">{label}</span>
        <span className="text-xs text-muted-foreground">{hint}</span>
      </div>
      <div className="flex flex-col gap-2">
        {items.map((v, i) => (
          <div key={i}>
            <div className="flex gap-2">
              <input
                value={v}
                onChange={(e) => onChange(items.map((x, j) => (j === i ? e.target.value : x)))}
                placeholder={placeholder}
                aria-label={`${label} ${i + 1}`}
                aria-invalid={!!errors[`${prefix}:${i}`]}
                dir="auto"
                data-testid={`input-${prefix}-${i}`}
                className={cn(
                  'h-11 min-w-0 flex-1 rounded-lg border bg-background px-3 text-sm outline-none focus:border-primary focus:ring-2 focus:ring-primary/25',
                  errors[`${prefix}:${i}`] ? 'border-status-red' : 'border-input',
                )}
              />
              <button
                type="button"
                onClick={() => onChange(items.filter((_, j) => j !== i))}
                aria-label="حذف"
                data-testid={`button-remove-${prefix}-${i}`}
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-status-red-soft hover:text-status-red"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
            {errors[`${prefix}:${i}`] && <p className="mt-1 text-xs text-status-red">{errors[`${prefix}:${i}`]}</p>}
          </div>
        ))}
      </div>
      {items.length < max && (
        <button
          type="button"
          onClick={() => onChange([...items, ''])}
          data-testid={`button-add-${prefix}`}
          className="mt-2 inline-flex h-10 items-center gap-1.5 rounded-lg px-2 text-sm font-medium text-primary hover:bg-primary/10"
        >
          <Plus className="h-4 w-4" />
          {addLabel}
        </button>
      )}
    </div>
  );
}

const FIELD = 'h-11 min-w-0 flex-1 rounded-lg border bg-background px-3 text-sm outline-none focus:border-primary focus:ring-2 focus:ring-primary/25';

/** "شروط الفحص": + أضف شرط → pick a kind → one value field. */
function ChecksEditor({ items, errors, onChange }: { items: EdCheck[]; errors: Errors; onChange: (items: EdCheck[]) => void }) {
  const [picking, setPicking] = useState(false);
  const set = (k: string, value: string) => onChange(items.map((x) => (x.key === k ? { ...x, value } : x)));
  return (
    <div data-testid="section-checks">
      <div className="mb-2 flex items-baseline gap-2">
        <span className="text-sm font-medium">شروط الفحص</span>
        <span className="text-xs text-muted-foreground">تُفحص قبل أن يسلّم الطالب</span>
      </div>
      <div className="flex flex-col gap-2">
        {items.map((c, i) => {
          const err = errors[`c:${c.key}`];
          const cls = cn(FIELD, err ? 'border-status-red' : 'border-input');
          return (
            <div key={c.key}>
              <div className="flex items-center gap-2">
                <span className="w-24 shrink-0 text-xs text-muted-foreground">{CHECK_KIND_LABELS[c.kind]}</span>
                {c.kind === 'confirm' ? (
                  <input value={c.value} onChange={(e) => set(c.key, e.target.value)} placeholder="مثال: أضفت صورة الطبق النهائي" dir="auto"
                    aria-label={`شرط ${i + 1}`} aria-invalid={!!err} data-testid={`input-c-${i}`} className={cls} />
                ) : c.kind === 'file_type' ? (
                  <select value={c.value} onChange={(e) => set(c.key, e.target.value)} aria-label={`شرط ${i + 1}`} data-testid={`input-c-${i}`} className={cls}>
                    {(Object.keys(FILE_TYPE_LABELS) as CheckFileType[]).map((t) => (
                      <option key={t} value={t}>{FILE_TYPE_LABELS[t]} واحد على الأقل</option>
                    ))}
                  </select>
                ) : (
                  <div className="flex min-w-0 flex-1 items-center gap-2">
                    <input value={c.value} onChange={(e) => set(c.key, e.target.value.replace(/[^0-9]/g, ''))} inputMode="numeric" dir="ltr"
                      aria-label={`شرط ${i + 1}`} aria-invalid={!!err} data-testid={`input-c-${i}`} className={cn(cls, 'max-w-28 text-center num')} />
                    <span className="text-sm text-muted-foreground">{c.kind === 'min_files' ? 'ملفات على الأقل' : 'كلمة على الأقل في ملفات PDF/Word'}</span>
                  </div>
                )}
                <button type="button" onClick={() => onChange(items.filter((x) => x.key !== c.key))} aria-label="حذف" data-testid={`button-remove-c-${i}`}
                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-status-red-soft hover:text-status-red">
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
              {err && <p className="mt-1 text-xs text-status-red">{err}</p>}
            </div>
          );
        })}
      </div>
      {items.length < MAX_CHECKS && (
        picking ? (
          <div className="mt-2 flex flex-wrap gap-2" data-testid="check-kind-picker">
            {(Object.keys(CHECK_KIND_LABELS) as CheckKind[]).map((k) => (
              <button key={k} type="button" data-testid={`button-add-check-${k}`}
                onClick={() => { onChange([...items, newCheck(k)]); setPicking(false); }}
                className="h-10 rounded-lg border border-border px-3 text-sm hover:border-primary/60 hover:text-primary">
                {CHECK_KIND_LABELS[k]}
              </button>
            ))}
            <button type="button" onClick={() => setPicking(false)} aria-label="إلغاء" className="flex h-10 w-10 items-center justify-center rounded-lg text-muted-foreground hover:text-foreground">
              <X className="h-4 w-4" />
            </button>
          </div>
        ) : (
          <button type="button" onClick={() => setPicking(true)} data-testid="button-add-c"
            className="mt-2 inline-flex h-10 items-center gap-1.5 rounded-lg px-2 text-sm font-medium text-primary hover:bg-primary/10">
            <Plus className="h-4 w-4" />
            أضف شرط
          </button>
        )
      )}
    </div>
  );
}
