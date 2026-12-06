import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import { SubmittedFiles } from '@/components/submission/SubmittedFiles';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { btn } from '@/components/shared/kit';
import {
  compareAssignmentStudents,
  fetchSimilarityStudents,
  KIND_LABEL,
  similarityErrorMessage,
  type SimFile,
} from '@/lib/similarity';
import type { SubmissionFile } from '@/lib/submissions';

function asSubmissionFile(file: SimFile): SubmissionFile {
  return {
    id: file.id,
    task_id: file.task,
    path: file.path,
    file_name: file.file_name,
    mime: file.mime,
    kind: file.kind,
    size_bytes: file.size_bytes,
    sha256: '',
  };
}

export function CompareStudentsDialog({
  assignmentId,
  classId,
  mode,
  open,
  onOpenChange,
}: {
  assignmentId: string;
  classId: string;
  mode: 'individual' | 'group';
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const students = useQuery({
    queryKey: ['similarity-students', assignmentId, classId, mode],
    queryFn: () => fetchSimilarityStudents(assignmentId, classId, mode),
    enabled: open,
  });
  const [first, setFirst] = useState('');
  const [second, setSecond] = useState('');
  const compare = useMutation({
    mutationFn: () => compareAssignmentStudents(assignmentId, first, second),
  });
  const selectedFirst = students.data?.find((student) => student.id === first);
  const secondOptions = (students.data ?? []).filter((student) =>
    student.id !== first && (mode !== 'group' || student.group_id !== selectedFirst?.group_id),
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent dir="rtl" className="max-w-5xl">
        <DialogHeader>
          <DialogTitle>مقارنة طالبين</DialogTitle>
        </DialogHeader>

        {students.isLoading ? (
          <div className="flex justify-center py-8"><Loader2 className="h-5 w-5 animate-spin" aria-label="جارٍ التحميل" /></div>
        ) : students.isError ? (
          <p role="alert" className="rounded-xl border border-status-red-border bg-status-red-soft p-3 text-sm">تعذّر تحميل قائمة الطلاب.</p>
        ) : (
          <>
            {students.data?.length ? (
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="grid gap-2 text-sm">
                  الطالب الأول
                  <select
                    value={first}
                    onChange={(event) => {
                      setFirst(event.target.value);
                      setSecond('');
                      compare.reset();
                    }}
                    className="h-11 rounded-xl border border-border bg-background px-3"
                  >
                    <option value="">اختر طالباً</option>
                    {students.data.map((student) => <option key={student.id} value={student.id}>{student.name}</option>)}
                  </select>
                </label>
                <label className="grid gap-2 text-sm">
                  الطالب الثاني
                  <select
                    value={second}
                    onChange={(event) => {
                      setSecond(event.target.value);
                      compare.reset();
                    }}
                    className="h-11 rounded-xl border border-border bg-background px-3"
                  >
                    <option value="">اختر طالباً</option>
                    {secondOptions.map((student) => <option key={student.id} value={student.id}>{student.name}</option>)}
                  </select>
                </label>
              </div>
            ) : (
              <p className="rounded-xl border border-border bg-background p-3 text-sm text-muted-foreground">لا يوجد طالبان لديهما تسليمات للمقارنة.</p>
            )}

            <button
              type="button"
              className={btn({ size: 'md' })}
              disabled={!first || !second || compare.isPending}
              onClick={() => compare.mutate()}
            >
              {compare.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
              قارن
            </button>

            {compare.isError && (
              <p role="alert" className="rounded-xl border border-status-red-border bg-status-red-soft p-3 text-sm">
                {similarityErrorMessage(compare.error.message)}
              </p>
            )}
            {compare.data && (
              <div className="space-y-4">
                <div className="rounded-xl border border-border bg-background p-4 text-center">
                  <p className="font-display text-2xl font-bold">{compare.data.score}%</p>
                  <p className="mt-1 text-sm text-muted-foreground">
                    {compare.data.kind ? KIND_LABEL[compare.data.kind] : 'لا يوجد تطابق بين الملفات'}
                  </p>
                </div>
                {compare.data.file_a && compare.data.file_b && (
                  <div className="grid gap-4 sm:grid-cols-2">
                    <section className="min-w-0 space-y-2">
                      <h3 className="text-sm font-semibold" dir="auto">{compare.data.student_a.name}</h3>
                      <SubmittedFiles files={[asSubmissionFile(compare.data.file_a)]} inline />
                    </section>
                    <section className="min-w-0 space-y-2">
                      <h3 className="text-sm font-semibold" dir="auto">{compare.data.student_b.name}</h3>
                      <SubmittedFiles files={[asSubmissionFile(compare.data.file_b)]} inline />
                    </section>
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
