import { Link } from 'wouter';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Columns2, Loader2, SearchCheck } from 'lucide-react';
import { CompareStudentsDialog } from '@/components/assignment/CompareStudentsDialog';
import { useToast } from '@/hooks/use-toast';
import {
  fetchSimilarity,
  KIND_LABEL,
  markAssignmentSimilarityFailed,
  recheckAssignmentSimilarity,
} from '@/lib/similarity';
import { cn } from '@/lib/utils';
import { btn } from '@/components/shared/kit';

/** Assignment page: open similarity pairs + the record of confirmed copies (teacher only). */
export function SimilarityCard({
  assignmentId,
  classId,
  mode,
}: {
  assignmentId: string;
  classId: string;
  mode: 'individual' | 'group';
}) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [compareOpen, setCompareOpen] = useState(false);
  const q = useQuery({ queryKey: ['similarity', assignmentId], queryFn: () => fetchSimilarity(assignmentId), refetchInterval: 5000 });
  const recheck = useMutation({
    mutationFn: async () => {
      try {
        const ok = await recheckAssignmentSimilarity(assignmentId);
        if (!ok) throw new Error('AWJ_SIMILARITY_FAILED');
        return true;
      } catch (error) {
        try {
          await markAssignmentSimilarityFailed(assignmentId);
        } catch (markError) {
          console.error('[AWJ] could not save assignment similarity failure status', {
            assignmentId,
            message: markError instanceof Error ? markError.message : String(markError),
          });
        }
        throw error;
      }
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['similarity', assignmentId] });
      toast({ title: 'اكتملت إعادة الفحص' });
    },
    onError: async () => {
      await queryClient.invalidateQueries({ queryKey: ['similarity', assignmentId] });
      toast({ title: 'تعذّر الفحص', variant: 'destructive' });
    },
  });
  const pairs = q.data?.pairs ?? [];
  const open = pairs.filter((p) => p.status === 'open');
  const confirmed = pairs.filter((p) => p.status === 'confirmed');

  return (
    <section
      data-testid="card-similarity"
      className={cn('rounded-2xl border p-5', open.length || q.data?.failed_count ? 'border-status-red-border bg-status-red-soft' : 'border-card-border bg-card')}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-display text-lg font-semibold">
          {open.length ? `🔴 تشابه يحتاج مراجعة: ${open.length}` : 'فحص التشابه'}
        </h2>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={btn({ variant: 'outline', size: 'sm' })} onClick={() => setCompareOpen(true)}>
            <SearchCheck className="h-4 w-4" /> مقارنة طالبين
          </button>
          <button
            type="button"
            className={btn({ variant: 'outline', size: 'sm' })}
            disabled={recheck.isPending}
            onClick={() => recheck.mutate()}
          >
            {recheck.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Columns2 className="h-4 w-4" />}
            إعادة الفحص
          </button>
          <Link href={`/t/assignments/${assignmentId}/similarity`} data-testid="link-similarity" className={btn({ variant: 'outline', size: 'sm' })}>
            افتح المقارنة
          </Link>
        </div>
      </div>
      {q.isLoading && <p className="mt-3 text-sm text-muted-foreground">جارٍ تحميل نتائج الفحص…</p>}
      {q.isError && <p role="alert" className="mt-3 text-sm text-status-red">تعذّر الفحص؛ أعد المحاولة.</p>}
      {!q.isError && q.data?.pending_count > 0 && (
        <p className="mt-3 text-sm text-muted-foreground">لم يُفحص بعد {q.data.pending_count} تسليمات.</p>
      )}
      {!q.isError && q.data?.failed_count > 0 && (
        <p role="alert" className="mt-3 text-sm text-status-red">تعذّر الفحص في {q.data.failed_count} تسليمات. استخدم «إعادة الفحص».</p>
      )}
      {!q.isError && q.data && pairs.length === 0 && q.data.pending_count === 0 && q.data.failed_count === 0 && (
        <p className="mt-3 text-sm text-muted-foreground">لا يوجد تشابه مسجّل حالياً.</p>
      )}
      {confirmed.length > 0 && (
        <div className="mt-4">
          <p className="text-sm font-medium text-muted-foreground">نسخ مؤكد</p>
          <ul className="mt-2 flex flex-col gap-1.5">
            {confirmed.map((p) => (
              <li key={p.id} data-testid={`confirmed-${p.id}`} className="flex flex-wrap items-center gap-2 text-sm">
                <span dir="auto" className="font-medium">{p.a.name}</span>
                <span className="text-muted-foreground">↔</span>
                <span dir="auto" className="font-medium">{p.b.name}</span>
                <span className="text-muted-foreground">· {KIND_LABEL[p.kind]} {p.score}%</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {pairs.length > 0 && open.length === 0 && confirmed.length === 0 && (
        <p className="mt-2 text-sm text-muted-foreground">كل حالات التشابه رُوجعت.</p>
      )}
      <CompareStudentsDialog
        assignmentId={assignmentId}
        classId={classId}
        mode={mode}
        open={compareOpen}
        onOpenChange={setCompareOpen}
      />
    </section>
  );
}
