import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useToast } from '@/hooks/use-toast';
import { autoSample, exportAssignment, exportSample, fetchExport, isBorderline, SAMPLE_LINK_DAYS } from '@/lib/export';
import { cn } from '@/lib/utils';
import { btn } from '@/components/shared/kit';

const toolBtn = btn({ variant: 'outline', size: 'sm' });

/**
 * "📥 تصدير Excel" + "📦 عينة للمقيّم" (official work only): on the assignment page, and one of them
 * per row on the report pages (/t/export, /t/sample) via `only`.
 */
export function ExportTools({ assignmentId, only }: { assignmentId: string; only?: 'excel' | 'sample' }) {
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  const [sampleOpen, setSampleOpen] = useState(false);

  async function excel() {
    setBusy(true);
    try {
      await exportAssignment(await fetchExport(assignmentId));
    } catch {
      toast({ title: 'تعذّر التصدير، حاول مرة أخرى', variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      {only !== 'sample' && (
        <button type="button" onClick={excel} disabled={busy} data-testid="button-export-excel" className={toolBtn}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
          📥 نزّل العلامات (Excel)
        </button>
      )}
      {only !== 'excel' && (
        <button type="button" onClick={() => setSampleOpen(true)} data-testid="button-export-sample" className={toolBtn}>
          📦 عينة للمقيّم
        </button>
      )}
      <Dialog open={sampleOpen} onOpenChange={setSampleOpen}>
        <DialogContent dir="rtl" className="max-w-md rounded-2xl border-card-border bg-card text-start [&>button]:left-4 [&>button]:right-auto">
          <DialogHeader className="text-start sm:text-start">
            <DialogTitle className="font-display">📦 عينة للمقيّم</DialogTitle>
            <DialogDescription>
              اخترنا طالباً من كل تقدير وطالباً على الحدّ. عدّل الاختيار (6 كحد أقصى). روابط الملفات صالحة {SAMPLE_LINK_DAYS} أيام.
            </DialogDescription>
          </DialogHeader>
          {sampleOpen && <SampleForm assignmentId={assignmentId} onDone={() => setSampleOpen(false)} />}
        </DialogContent>
      </Dialog>
    </>
  );
}

const GRADE_TONE: Record<string, string> = {
  D: 'bg-primary/15 text-primary',
  M: 'bg-status-green-soft text-status-green',
  P: 'bg-status-yellow-soft text-status-yellow',
  U: 'bg-status-red-soft text-status-red',
};

function SampleForm({ assignmentId, onDone }: { assignmentId: string; onDone: () => void }) {
  const { toast } = useToast();
  const q = useQuery({ queryKey: ['assignment-export', assignmentId], queryFn: () => fetchExport(assignmentId), staleTime: 0 });
  const [picked, setPicked] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);

  if (q.isLoading) return <div className="h-40 animate-pulse rounded-xl bg-background" />;
  if (q.isError || !q.data) return <p className="text-sm text-status-red">تعذّر تحميل البيانات</p>;
  const d = q.data;
  const graded = d.rows.filter((r) => r.grade);
  const sel = picked ?? autoSample(d.rows);
  if (graded.length === 0) return <p className="text-sm text-muted-foreground">لا يوجد طلاب عليهم أحكام بعد.</p>;

  const toggle = (id: string) =>
    setPicked(sel.includes(id) ? sel.filter((x) => x !== id) : sel.length >= 6 ? sel : [...sel, id]);

  async function download() {
    setBusy(true);
    try {
      await exportSample(d, sel);
      onDone();
    } catch {
      toast({ title: 'تعذّر إنشاء العينة، حاول مرة أخرى', variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <ul className="flex max-h-[50vh] flex-col gap-1 overflow-y-auto">
        {graded.map((r) => {
          const on = sel.includes(r.student_id);
          return (
            <li key={r.student_id}>
              <label
                className={cn(
                  'flex cursor-pointer items-center gap-3 rounded-xl border px-3 py-2 text-sm transition-colors',
                  on ? 'border-primary/60 bg-primary/5' : 'border-border',
                  !on && sel.length >= 6 && 'opacity-50',
                )}
              >
                <input
                  type="checkbox"
                  checked={on}
                  disabled={!on && sel.length >= 6}
                  onChange={() => toggle(r.student_id)}
                  data-testid={`checkbox-sample-${r.student_id}`}
                  className="h-4 w-4 accent-[hsl(var(--primary))]"
                />
                <span dir="auto" className="min-w-0 flex-1 truncate">{r.name}</span>
                {isBorderline(r) && <span className="text-xs text-muted-foreground">على الحدّ</span>}
                <span className={cn('rounded-md px-2 py-0.5 text-xs font-bold', GRADE_TONE[r.grade!])}>{r.grade}</span>
              </label>
            </li>
          );
        })}
      </ul>
      <button
        type="button"
        onClick={download}
        disabled={busy || sel.length === 0}
        data-testid="button-download-sample"
        className={btn({ size: 'lg' })}
      >
        {busy && <Loader2 className="h-4 w-4 animate-spin" />}
        تحميل العينة ({sel.length})
      </button>
    </div>
  );
}
