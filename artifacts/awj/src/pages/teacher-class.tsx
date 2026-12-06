import { useEffect, useState } from 'react';
import { Link, Redirect, useParams } from 'wouter';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, Minus, Plus, Shuffle } from 'lucide-react';
import { AssignmentCard } from '@/components/assignment/AssignmentCard';
import { NewWorkButton } from '@/components/activity/NewWorkDialog';
import type { WorkKind } from '@/lib/activities';
import type { AssignmentStatus } from '@/lib/assignments';
import { AppHeader, PageShell } from '@/components/shared';
import { CodeShareCard } from '@/components/shared/CodeShareCard';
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
import { useAuth } from '@/contexts/auth';
import { useToast } from '@/hooks/use-toast';
import { supabase } from '@/lib/supabase';
import { displayLoginId, homePathFor, isActive } from '@/lib/auth';
import { MAX_GROUPS, classJoinLink, suggestedGroupCount, type ClassRow, type GroupRow, type MemberRow } from '@/lib/classes';
import { cn } from '@/lib/utils';
import { EmptyState, ErrorState, LoadingBlock, btn } from '@/components/shared/kit';

const NO_GROUP = '';

async function fetchClass(id: string) {
  const [c, g, m] = await Promise.all([
    supabase!.from('classes').select('*').eq('id', id).maybeSingle<ClassRow>(),
    supabase!.from('groups').select('id,name,position').eq('class_id', id).order('position'),
    supabase!.from('class_members').select('student_id,group_id,joined_at,profiles(full_name,username,email)').eq('class_id', id),
  ]);
  if (c.error) throw c.error;
  if (g.error) throw g.error;
  if (m.error) throw m.error;
  const members = ((m.data ?? []) as unknown as MemberRow[]).sort((a, b) =>
    (a.profiles?.full_name ?? '').localeCompare(b.profiles?.full_name ?? '', 'ar'),
  );
  return { cls: c.data, groups: (g.data ?? []) as GroupRow[], members };
}

/** Teacher's class page: join code, students, automatic groups, move a student by dropdown. */
export default function TeacherClass() {
  const { id } = useParams<{ id: string }>();
  const { profile } = useAuth();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const key = ['class', id];

  const q = useQuery({ queryKey: key, queryFn: () => fetchClass(id), refetchInterval: 15_000 });
  const assignments = useQuery({
    queryKey: ['class-assignments', id],
    queryFn: async () => {
      const { data, error } = await supabase!
        .from('assignments')
        .select('*') // includes iv_state (019) once applied
        .eq('class_id', id)
        .is('archived_at', null)
        .order('created_at', { ascending: false });
      if (error) throw error;
      return data as { id: string; title: string; due_at: string | null; status: AssignmentStatus; kind: WorkKind; iv_state?: 'none' | 'pending' | 'changes' | 'approved' }[];
    },
  });
  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: key });
    void queryClient.invalidateQueries({ queryKey: ['my-classes-teacher'] });
  };

  const [count, setCount] = useState<number | null>(null);
  const [confirming, setConfirming] = useState(false);

  const groups = q.data?.groups ?? [];
  const members = q.data?.members ?? [];
  const groupCount = count ?? (groups.length || suggestedGroupCount(members.length));

  // Reset the picker to the real number after a redistribution.
  useEffect(() => setCount(null), [groups.length]);

  const distribute = useMutation({
    mutationFn: async () => {
      const { error } = await supabase!.rpc('auto_group', { p_class: id, p_count: groupCount });
      if (error) throw error;
    },
    onSuccess: () => {
      toast({ title: `تم التوزيع على ${groupCount} مجموعات` });
      invalidate();
    },
    onError: (e: Error) =>
      toast({
        title: e.message.includes('AWJ_GROUP_SUBMISSIONS')
          ? 'لا يمكن إعادة التوزيع: بعض المجموعات سلّمت واجبات. انقل الطلاب يدوياً.'
          : 'تعذّر التوزيع، حاول مرة أخرى',
        variant: 'destructive',
      }),
  });

  const move = useMutation({
    mutationFn: async ({ student, group }: { student: string; group: string | null }) => {
      const { error } = await supabase!.rpc('move_student', { p_class: id, p_student: student, p_group: group });
      if (error) throw error;
    },
    onSuccess: () => {
      toast({ title: 'تم النقل' });
      invalidate();
    },
    onError: () => toast({ title: 'تعذّر النقل، حاول مرة أخرى', variant: 'destructive' }),
  });

  if (profile && !(isActive(profile) && profile.role === 'teacher')) return <Redirect to={homePathFor(profile)} replace />;
  if (q.isSuccess && !q.data.cls) return <Redirect to="/t" replace />;
  const cls = q.data?.cls;

  const shareText = cls
    ? `انضم لصف ${cls.name} على منصة أوج:\n${classJoinLink(cls.code)}\nكود الصف: ${cls.code}`
    : '';
  const unassigned = members.filter((m) => !m.group_id || !groups.some((g) => g.id === m.group_id));

  function onDistribute() {
    if (groups.length > 0) setConfirming(true);
    else distribute.mutate();
  }

  return (
    <PageShell>
      <AppHeader />
      <div className="mt-10 animate-rise">
        <Link href="/t" data-testid="link-back-classes" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
          <ArrowRight className="h-4 w-4" />
          صفوفي
        </Link>
        {cls ? (
          <>
            <h1 data-testid="text-class-name" className="mt-3 font-display text-3xl font-bold">{cls.name}</h1>
            {cls.unit_name && <p data-testid="text-unit-name" className="mt-1 text-muted-foreground">{cls.unit_name}</p>}
          </>
        ) : (
          <div className="mt-3 h-9 w-48 animate-pulse rounded-lg bg-card" />
        )}
      </div>

      {cls && (
        <div className="mt-8 animate-rise" style={{ animationDelay: '60ms' }}>
          <CodeShareCard label="كود الصف" code={cls.code} link={classJoinLink(cls.code)} shareText={shareText} />
        </div>
      )}

      <section className="mt-10 animate-rise" style={{ animationDelay: '90ms' }}>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-display text-xl font-semibold">الواجبات</h2>
          {cls && <NewWorkButton classes={[{ id: cls.id, name: cls.name }]} classId={cls.id} size="md" />}
        </div>
        {assignments.isLoading ? (
          <LoadingBlock height="h-20" />
        ) : assignments.isError ? (
          <ErrorState onRetry={() => void assignments.refetch()} />
        ) : (assignments.data ?? []).length === 0 ? (
          <EmptyState icon="📋" title="لا واجبات بعد" hint="اضغط «+ جديد» لإنشاء مهمة رسمية بمعايير، أو نشاط صفي سريع." data-testid="text-no-assignments" />
        ) : (
          <div className="grid gap-2 md:grid-cols-2">
            {assignments.data!.map((a) => (
              <AssignmentCard
                key={a.id}
                a={a}
                as="teacher"
                href={a.kind === 'activity' ? `/t/activities/${a.id}` : a.status === 'draft' ? `/t/assignments/${a.id}/edit` : `/t/assignments/${a.id}`}
                editHref={a.status === 'published' && a.kind !== 'activity' ? `/t/assignments/${a.id}/edit` : undefined}
              />
            ))}
          </div>
        )}
      </section>

      <section className="mt-10 animate-rise" style={{ animationDelay: '120ms' }}>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-display text-xl font-semibold">
            الطلاب <span data-testid="text-student-count" className="num text-base text-muted-foreground">({members.length})</span>
          </h2>
          {members.length > 0 && (
            <div className="flex items-center gap-2">
              <div className="flex h-11 items-center rounded-xl border border-border bg-card">
                <button type="button" onClick={() => setCount(Math.max(1, groupCount - 1))} disabled={groupCount <= 1} data-testid="button-groups-minus" aria-label="مجموعات أقل" className="flex h-full w-10 items-center justify-center text-muted-foreground hover:text-foreground disabled:opacity-40">
                  <Minus className="h-4 w-4" />
                </button>
                <span data-testid="text-group-count" className="num min-w-[4.5rem] text-center text-sm">
                  {groupCount} {groupCount === 1 ? 'مجموعة' : groupCount <= 10 ? 'مجموعات' : 'مجموعة'}
                </span>
                <button type="button" onClick={() => setCount(Math.min(MAX_GROUPS, groupCount + 1))} disabled={groupCount >= MAX_GROUPS} data-testid="button-groups-plus" aria-label="مجموعات أكثر" className="flex h-full w-10 items-center justify-center text-muted-foreground hover:text-foreground disabled:opacity-40">
                  <Plus className="h-4 w-4" />
                </button>
              </div>
              <button
                type="button"
                onClick={onDistribute}
                disabled={distribute.isPending}
                data-testid="button-auto-group"
                className={btn({ size: 'md' })}
              >
                <Shuffle className="h-4 w-4" />
                وزّع تلقائياً
              </button>
            </div>
          )}
        </div>

        {q.isLoading ? (
          <LoadingBlock height="h-40" />
        ) : q.isError ? (
          <ErrorState onRetry={() => void q.refetch()} />
        ) : members.length === 0 ? (
          <EmptyState icon="🎒" title="لم ينضم أحد بعد" hint="شارك كود الصف أو رابطه مع طلابك على واتساب." data-testid="text-no-students" />
        ) : groups.length === 0 ? (
          <StudentList members={members} />
        ) : (
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {groups.map((g) => (
              <GroupCard
                key={g.id}
                title={g.name}
                testId={`card-group-${g.position}`}
                members={members.filter((m) => m.group_id === g.id)}
                groups={groups}
                busy={move.isPending}
                onMove={(student, group) => move.mutate({ student, group })}
              />
            ))}
            {unassigned.length > 0 && (
              <GroupCard
                title="بدون مجموعة"
                testId="card-group-none"
                highlight
                members={unassigned}
                groups={groups}
                busy={move.isPending}
                onMove={(student, group) => move.mutate({ student, group })}
              />
            )}
          </div>
        )}
      </section>

      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent dir="rtl">
          <AlertDialogHeader>
            <AlertDialogTitle>إعادة التوزيع؟</AlertDialogTitle>
            <AlertDialogDescription>
              سيتوزّع كل الطلاب من جديد عشوائياً على {groupCount} مجموعات،{' '}
              <strong className="text-status-red">وسيضيع كل نقل يدوي قمت به.</strong>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="gap-2 sm:flex-row-reverse sm:justify-start">
            <AlertDialogAction data-testid="button-confirm-regroup" onClick={() => distribute.mutate()}>
              وزّع
            </AlertDialogAction>
            <AlertDialogCancel data-testid="button-cancel-regroup">إلغاء</AlertDialogCancel>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </PageShell>
  );
}

function StudentList({ members }: { members: MemberRow[] }) {
  return (
    <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-card-border bg-card">
      {members.map((m) => (
        <li key={m.student_id} data-testid={`row-student-${m.student_id}`} className="flex items-center justify-between gap-3 px-5 py-3">
          <span className="truncate font-medium">{m.profiles?.full_name}</span>
          {m.profiles && (
            <span dir="ltr" className="truncate text-sm text-muted-foreground">{displayLoginId(m.profiles)}</span>
          )}
        </li>
      ))}
    </ul>
  );
}

function GroupCard({
  title,
  members,
  groups,
  busy,
  highlight,
  testId,
  onMove,
}: {
  title: string;
  members: MemberRow[];
  groups: GroupRow[];
  busy: boolean;
  highlight?: boolean;
  testId: string;
  onMove: (student: string, group: string | null) => void;
}) {
  return (
    <section data-testid={testId} className={cn('rounded-2xl border bg-card p-4', highlight ? 'border-status-yellow-border' : 'border-card-border')}>
      <div className="mb-2 flex items-center justify-between">
        <h3 className="font-display font-semibold">{title}</h3>
        <span className="num text-sm text-muted-foreground">{members.length}</span>
      </div>
      {members.length === 0 ? (
        <p className="py-3 text-sm text-muted-foreground">فارغة</p>
      ) : (
        <ul className="flex flex-col">
          {members.map((m) => (
            <li key={m.student_id} className="flex items-center justify-between gap-2 border-t border-border/60 py-2 first:border-t-0">
              <span className="min-w-0 truncate text-sm font-medium">{m.profiles?.full_name}</span>
              <select
                value={m.group_id ?? NO_GROUP}
                disabled={busy}
                onChange={(e) => onMove(m.student_id, e.target.value || null)}
                aria-label={`نقل ${m.profiles?.full_name ?? ''} إلى مجموعة`}
                data-testid={`select-group-${m.student_id}`}
                className="h-9 shrink-0 cursor-pointer rounded-lg border border-input bg-background px-2 text-xs outline-none focus:border-primary disabled:opacity-60"
              >
                {groups.map((g) => (
                  <option key={g.id} value={g.id}>{g.name}</option>
                ))}
                <option value={NO_GROUP}>بدون مجموعة</option>
              </select>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
