import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Trash2 } from 'lucide-react';
import { MoreToggle } from '@/components/shared/MoreToggle';
import { btn } from '@/components/shared/kit';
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
import { deleteClassAnnouncement } from '@/lib/work-management';

export function AnnouncementLifecycleMore({
  id,
  title,
  testId = 'button-announcement-more',
  showMore = true,
  onDeleted,
}: {
  id: string;
  title: string;
  testId?: string;
  showMore?: boolean;
  onDeleted?: () => void;
}) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [confirm, setConfirm] = useState(false);
  const remove = useMutation({
    mutationFn: () => deleteClassAnnouncement(id),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['teacher-announcements'] }),
        queryClient.invalidateQueries({ queryKey: ['teacher-announcement', id] }),
        queryClient.invalidateQueries({ queryKey: ['student-announcements'] }),
        queryClient.invalidateQueries({ queryKey: ['work-audit'] }),
      ]);
      setConfirm(false);
      toast({ title: 'تم حذف الإعلان نهائياً' });
      onDeleted?.();
    },
    onError: () => toast({ title: 'تعذّر حذف الإعلان، حاول مرة أخرى', variant: 'destructive' }),
  });

  const action = (
    <button
      type="button"
      onClick={() => setConfirm(true)}
      data-testid={`button-delete-announcement-${id}`}
      className={btn({ variant: 'danger', size: 'sm' })}
    >
      <Trash2 /> حذف نهائياً
    </button>
  );

  return (
    <>
      {showMore
        ? <MoreToggle testId={testId}>{action}</MoreToggle>
        : <div className="flex items-center gap-2">{action}</div>}
      <AlertDialog open={confirm} onOpenChange={(open) => !open && setConfirm(false)}>
        <AlertDialogContent dir="rtl">
          <AlertDialogHeader>
            <AlertDialogTitle>حذف الإعلان نهائياً؟</AlertDialogTitle>
            <AlertDialogDescription data-testid={`text-announcement-confirmation-${id}`}>
              سيُحذف {title} نهائياً ولا يمكن استرجاعه.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="gap-2 sm:flex-row-reverse sm:justify-start">
            <AlertDialogAction
              onClick={() => remove.mutate()}
              disabled={remove.isPending}
              data-testid={`button-confirm-delete-announcement-${id}`}
              className="bg-status-red text-background hover:bg-status-red/90"
            >
              {remove.isPending ? 'جارٍ الحذف' : 'احذف نهائياً'}
            </AlertDialogAction>
            <AlertDialogCancel data-testid={`button-cancel-delete-announcement-${id}`}>إلغاء</AlertDialogCancel>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
