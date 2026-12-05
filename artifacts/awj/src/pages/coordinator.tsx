import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Copy, Link2, X } from 'lucide-react';
import { AppHeader, PageShell, StatusBadge } from '@/components/shared';
import { useAuth } from '@/contexts/auth';
import { useToast } from '@/hooks/use-toast';
import { supabase } from '@/lib/supabase';
import type { Profile } from '@/lib/auth';
import { cn } from '@/lib/utils';

type Member = Pick<Profile, 'id' | 'role' | 'full_name' | 'email' | 'approval' | 'created_at'>;

function useSchoolMembers(schoolId: string | undefined) {
  return useQuery({
    queryKey: ['school-members', schoolId],
    enabled: !!schoolId,
    refetchInterval: 20_000,
    queryFn: async () => {
      const { data, error } = await supabase!
        .from('profiles')
        .select('id,role,full_name,email,approval,created_at')
        .eq('school_id', schoolId!)
        .order('created_at', { ascending: false });
      if (error) throw error;
      return data as Member[];
    },
  });
}

export default function CoordinatorHome() {
  const { profile, school } = useAuth();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const members = useSchoolMembers(school?.id);

  const decide = useMutation({
    mutationFn: async ({ id, approve }: { id: string; approve: boolean }) => {
      const { error } = await supabase!.rpc('decide_teacher', { p_teacher: id, p_approve: approve });
      if (error) throw error;
    },
    onSuccess: (_d, v) => {
      toast({ title: v.approve ? 'تمت الموافقة' : 'تم الرفض' });
      void queryClient.invalidateQueries({ queryKey: ['school-members', school?.id] });
    },
    onError: () => toast({ title: 'تعذّر الحفظ، حاول مرة أخرى', variant: 'destructive' }),
  });

  const teachers = (members.data ?? []).filter((m) => m.role === 'teacher');
  const pending = teachers.filter((t) => t.approval === 'pending');
  const approved = teachers.filter((t) => t.approval === 'approved');
  const rejected = teachers.filter((t) => t.approval === 'rejected');
  const studentCount = (members.data ?? []).filter((m) => m.role === 'student').length;

  async function copy(text: string, label: string) {
    try {
      await navigator.clipboard.writeText(text);
      toast({ title: `تم نسخ ${label}` });
    } catch {
      toast({ title: 'تعذّر النسخ', variant: 'destructive' });
    }
  }
  const signupLink = (role: 'teacher' | 'student') =>
    `${window.location.origin}${import.meta.env.BASE_URL}signup?role=${role}&code=${school?.code ?? ''}`;

  return (
    <PageShell>
      <AppHeader />

      <section className="mt-12 animate-rise">
        <h1 className="font-display text-3xl font-bold">أهلاً، {profile?.full_name.split(' ')[0]}</h1>
      </section>

      {/* School code card */}
      <section className="mt-8 rounded-2xl border border-primary/30 bg-gradient-to-bl from-primary/15 via-card to-card p-6 sm:p-8 animate-rise" style={{ animationDelay: '60ms' }}>
        <div className="flex flex-col gap-6 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <div className="text-sm text-muted-foreground">كود {school?.name}</div>
            <div dir="ltr" data-testid="text-school-code" className="mt-2 text-start font-display text-5xl font-bold tracking-[0.25em] text-foreground sm:text-6xl">
              {school?.code}
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <ActionChip onClick={() => copy(school?.code ?? '', 'الكود')} icon={Copy} testId="button-copy-code">
              نسخ الكود
            </ActionChip>
            <ActionChip onClick={() => copy(signupLink('teacher'), 'رابط الأساتذة')} icon={Link2} testId="button-copy-teacher-link">
              رابط للأساتذة
            </ActionChip>
            <ActionChip onClick={() => copy(signupLink('student'), 'رابط الطلاب')} icon={Link2} testId="button-copy-student-link">
              رابط للطلاب
            </ActionChip>
          </div>
        </div>
        <div className="mt-6 flex gap-6 text-sm text-muted-foreground">
          <span>
            <span data-testid="text-teacher-count" className="num font-semibold text-foreground">{approved.length}</span> أستاذ
          </span>
          <span>
            <span data-testid="text-student-count" className="num font-semibold text-foreground">{studentCount}</span> طالب
          </span>
        </div>
      </section>

      {/* Pending requests */}
      <section className="mt-12 animate-rise" style={{ animationDelay: '120ms' }}>
        <div className="mb-4 flex items-center gap-3">
          <h2 className="font-display text-xl font-semibold">طلبات الأساتذة</h2>
          {pending.length > 0 && (
            <span data-testid="text-pending-count" className="num rounded-full bg-status-yellow-soft px-2.5 py-0.5 text-sm font-semibold text-status-yellow">
              {pending.length}
            </span>
          )}
        </div>
        {members.isLoading ? (
          <SkeletonRows />
        ) : pending.length === 0 ? (
          <div data-testid="text-no-pending" className="rounded-2xl border border-dashed border-border p-8 text-center text-muted-foreground">
            لا طلبات جديدة
          </div>
        ) : (
          <ul className="grid gap-3">
            {pending.map((t) => (
              <li key={t.id} data-testid={`row-pending-${t.id}`} className="flex flex-col gap-4 rounded-2xl border border-status-yellow-border bg-card p-5 sm:flex-row sm:items-center sm:justify-between">
                <PersonLine member={t} />
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={decide.isPending}
                    onClick={() => decide.mutate({ id: t.id, approve: true })}
                    data-testid={`button-approve-${t.id}`}
                    className="inline-flex h-11 flex-1 items-center justify-center gap-2 rounded-xl bg-status-green px-5 text-sm font-semibold text-background transition-opacity hover:opacity-90 disabled:opacity-50 sm:flex-none"
                  >
                    <Check className="h-4 w-4" />
                    موافقة
                  </button>
                  <button
                    type="button"
                    disabled={decide.isPending}
                    onClick={() => decide.mutate({ id: t.id, approve: false })}
                    data-testid={`button-reject-${t.id}`}
                    className="inline-flex h-11 items-center justify-center gap-2 rounded-xl border border-status-red-border px-4 text-sm text-status-red transition-colors hover:bg-status-red-soft disabled:opacity-50"
                  >
                    <X className="h-4 w-4" />
                    رفض
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Teachers */}
      {(approved.length > 0 || rejected.length > 0) && (
        <section className="mt-12 animate-rise" style={{ animationDelay: '180ms' }}>
          <h2 className="mb-4 font-display text-xl font-semibold">الأساتذة</h2>
          <ul className="divide-y divide-border rounded-2xl border border-card-border bg-card">
            {[...approved, ...rejected].map((t) => (
              <li key={t.id} data-testid={`row-teacher-${t.id}`} className="flex items-center justify-between gap-4 p-4 sm:px-5">
                <PersonLine member={t} />
                {t.approval === 'approved' ? (
                  <StatusBadge tone="green" label="مقبول" />
                ) : (
                  <button
                    type="button"
                    disabled={decide.isPending}
                    onClick={() => decide.mutate({ id: t.id, approve: true })}
                    data-testid={`button-reapprove-${t.id}`}
                    className="rounded-full border border-status-red-border px-3 py-1 text-xs text-status-red transition-colors hover:border-status-green-border hover:text-status-green"
                  >
                    مرفوض · اقبله
                  </button>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
    </PageShell>
  );
}

function PersonLine({ member }: { member: Member }) {
  return (
    <div className="min-w-0">
      <div className="truncate font-medium">{member.full_name}</div>
      <div dir="ltr" className="truncate text-start text-sm text-muted-foreground">
        {member.email}
      </div>
    </div>
  );
}

function ActionChip({ onClick, icon: Icon, children, testId }: { onClick: () => void; icon: typeof Copy; children: React.ReactNode; testId: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      data-testid={testId}
      className={cn('inline-flex h-10 items-center gap-2 rounded-xl border border-border bg-background/40 px-4 text-sm transition-colors hover:border-primary/60')}
    >
      <Icon className="h-4 w-4" />
      {children}
    </button>
  );
}

function SkeletonRows() {
  return (
    <div className="grid gap-3">
      {[0, 1].map((i) => (
        <div key={i} className="h-20 animate-pulse rounded-2xl bg-card" />
      ))}
    </div>
  );
}
