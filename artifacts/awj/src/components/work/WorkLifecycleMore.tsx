import { useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Archive, Trash2 } from 'lucide-react';
import { MoreToggle } from '@/components/shared/MoreToggle';
import { btn, ErrorState } from '@/components/shared/kit';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { useToast } from '@/hooks/use-toast';
import { archiveAssignment, deleteAssignment, fetchWorkActionState } from '@/lib/work-management';
import { FILES_BUCKET } from '@/lib/assignments';
import { supabase } from '@/lib/supabase';

const ARCHIVE_CONFIRMATION = 'عليه تسليمات من الطلاب، لذلك سيُؤرشف: يختفي عن الطلاب والرادار، وتبقى التسليمات والعلامات محفوظة كسجل رسمي.';

export function WorkLifecycleMore({
  id,
  title,
  children,
  testId = 'button-work-more',
  onChanged,
  showMore = true,
}: {
  id: string;
  title: string;
  children?: ReactNode;
  testId?: string;
  onChanged?: (action: 'delete' | 'archive') => void;
  showMore?: boolean;
}) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [confirm, setConfirm] = useState<'delete' | 'archive' | null>(null);
  const [menuOpen, setMenuOpen] = useState(!showMore);
  const state = useQuery({
    queryKey: ['work-action-state', id],
    queryFn: () => fetchWorkActionState(id),
    enabled: menuOpen,
    staleTime: 15_000,
  });
  const mutation = useMutation({
    mutationFn: async (action: 'delete' | 'archive') => {
      if (action === 'archive') {
        await archiveAssignment(id);
        return { storageCleanupFailed: false };
      }
      const path = await deleteAssignment(id);
      if (!path) return { storageCleanupFailed: false };
      let error: unknown;
      try {
        ({ error } = await supabase!.storage.from(FILES_BUCKET).remove([path]));
      } catch (cleanupError) {
        error = cleanupError;
      }
      if (error) console.error('[AWJ] assignment file cleanup failed after delete', error);
      return { storageCleanupFailed: !!error };
    },
    onSuccess: async (result, action) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['work-action-state', id] }),
        queryClient.invalidateQueries({ queryKey: ['teacher-work'] }),
        queryClient.invalidateQueries({ queryKey: ['class-assignments'] }),
        queryClient.invalidateQueries({ queryKey: ['archived-work'] }),
        queryClient.invalidateQueries({ queryKey: ['work-audit'] }),
        queryClient.invalidateQueries({ queryKey: ['assignment', id] }),
        queryClient.invalidateQueries({ queryKey: ['activity', id] }),
        queryClient.invalidateQueries({ queryKey: ['radar'] }),
        queryClient.invalidateQueries({ queryKey: ['radar-recent'] }),
      ]);
      toast({
        title: action === 'delete' ? 'تم حذف المهمة نهائياً' : 'تمت أرشفة المهمة',
        description: result.storageCleanupFailed ? 'تعذّر حذف ملف الواجب من التخزين.' : undefined,
        variant: result.storageCleanupFailed ? 'destructive' : undefined,
      });
      setConfirm(null);
      if (onChanged) onChanged(action);
    },
    onError: (error: Error) => toast({
      title: error.message.includes('AWJ_HAS_SUBMISSIONS')
        ? 'توجد تسليمات؛ أعد فتح المزيد واختر الأرشفة.'
        : 'تعذّر تنفيذ الإجراء، حاول مرة أخرى',
      variant: 'destructive',
    }),
  });

  const isArchived = !!state.data?.archived_at;
  const canDelete = state.data?.submission_count === 0 && !isArchived;
  const canArchive = (state.data?.submission_count ?? 0) > 0 && !isArchived;

  const actions = (
    <>
      {children}
        {state.isLoading && <span data-testid={`text-work-action-loading-${id}`} className="px-3 text-xs text-muted-foreground">جارٍ تحميل الإجراءات</span>}
        {state.isError && <ErrorState message="تعذّر تحميل إجراءات المهمة." onRetry={() => void state.refetch()} />}
        {state.data && isArchived && <span data-testid={`text-work-archived-${id}`} className="px-3 text-xs text-muted-foreground">المهمة مؤرشفة</span>}
        {state.data && canDelete && (
          <button type="button" data-testid={`button-delete-work-${id}`} onClick={() => setConfirm('delete')} className={btn({ variant: 'danger', size: 'sm' })}>
            <Trash2 /> حذف نهائياً
          </button>
        )}
        {state.data && canArchive && (
          <button type="button" data-testid={`button-archive-work-${id}`} onClick={() => setConfirm('archive')} className={btn({ variant: 'outline', size: 'sm' })}>
            <Archive /> أرشفة
          </button>
        )}
    </>
  );

  return (
    <>
      {showMore ? <MoreToggle testId={testId} panelClassName="relative z-20 justify-end" onOpenChange={setMenuOpen}>{actions}</MoreToggle> : <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      <AlertDialog open={!!confirm} onOpenChange={(open) => !open && setConfirm(null)}>
        <AlertDialogContent dir="rtl">
          <AlertDialogHeader>
            <AlertDialogTitle>{confirm === 'archive' ? 'أرشفة المهمة؟' : 'حذف المهمة نهائياً؟'}</AlertDialogTitle>
            <AlertDialogDescription data-testid="text-work-confirmation">
              {confirm === 'archive' ? ARCHIVE_CONFIRMATION : `سيُحذف ${title} نهائياً ولا يمكن استرجاعه.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="gap-2 sm:flex-row-reverse sm:justify-start">
            <AlertDialogAction
              data-testid="button-confirm-work-action"
              onClick={() => confirm && mutation.mutate(confirm)}
              disabled={mutation.isPending}
              className={confirm === 'delete' ? 'bg-status-red text-background hover:bg-status-red/90' : undefined}
            >
              {mutation.isPending ? 'جارٍ التنفيذ' : confirm === 'archive' ? 'أرشف' : 'احذف نهائياً'}
            </AlertDialogAction>
            <AlertDialogCancel data-testid="button-cancel-work-action">إلغاء</AlertDialogCancel>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
