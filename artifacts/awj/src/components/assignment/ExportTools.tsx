import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { useToast } from '@/hooks/use-toast';
import { exportAssignment, fetchExport } from '@/lib/export';
import { btn } from '@/components/shared/kit';

const toolBtn = btn({ variant: 'outline', size: 'sm' });

/**
 * "📥 نزّل العلامات (Excel)" (official work only): on the assignment page and per row on /t/export.
 * While the school's internal verification is on, grades appear only once they are approved ("معتمدة").
 */
export function ExportTools({ assignmentId }: { assignmentId: string }) {
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);

  async function excel() {
    setBusy(true);
    try {
      const d = await fetchExport(assignmentId);
      await exportAssignment(d);
      if (d.iv_required && !d.grades_approved_at && d.rows.some((r) => r.grade_pending)) {
        toast({ title: 'التقديرات لم تُعتمد بعد', description: 'تظهر في الملف بعد موافقة التحقق الداخلي.' });
      }
    } catch {
      toast({ title: 'تعذّر التصدير، حاول مرة أخرى', variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <button type="button" onClick={excel} disabled={busy} data-testid="button-export-excel" className={toolBtn}>
      {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
      📥 نزّل العلامات (Excel)
    </button>
  );
}
