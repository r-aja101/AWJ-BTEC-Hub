import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy, Link2, Search } from 'lucide-react';
import { SiWhatsapp } from 'react-icons/si';
import { AppHeader, PageShell } from '@/components/shared';
import { useAuth } from '@/contexts/auth';
import { useToast } from '@/hooks/use-toast';
import { supabase } from '@/lib/supabase';
import { ROLE_LABELS, displayLoginId, type Profile, type UserRole } from '@/lib/auth';
import { cn } from '@/lib/utils';

type Member = Pick<Profile, 'id' | 'role' | 'full_name' | 'username' | 'email' | 'approval' | 'disabled' | 'created_at'>;
type Action =
  | { kind: 'approve'; ids: string[]; role: 'student' | 'teacher' }
  | { kind: 'reject'; id: string }
  | { kind: 'role'; id: string; role: 'student' | 'teacher' }
  | { kind: 'disable'; id: string; disabled: boolean };

const DONE_TEXT: Record<Action['kind'], string> = { approve: 'تم الاعتماد', reject: 'تم الرفض', role: 'تم تغيير الدور', disable: 'تم الحفظ' };

async function runAction(a: Action) {
  const call =
    a.kind === 'approve'
      ? supabase!.rpc('approve_users', { p_ids: a.ids, p_role: a.role })
      : a.kind === 'reject'
        ? supabase!.rpc('reject_user', { p_id: a.id })
        : a.kind === 'role'
          ? supabase!.rpc('set_user_role', { p_id: a.id, p_role: a.role })
          : supabase!.rpc('set_user_disabled', { p_id: a.id, p_disabled: a.disabled });
  const { error } = await call;
  if (error) throw error;
}

export default function CoordinatorHome() {
  const { profile, school } = useAuth();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [query, setQuery] = useState('');

  const members = useQuery({
    queryKey: ['school-members', school?.id],
    enabled: !!school?.id,
    refetchInterval: 15_000,
    queryFn: async () => {
      const { data, error } = await supabase!
        .from('profiles')
        .select('id,role,full_name,username,email,approval,disabled,created_at')
        .eq('school_id', school!.id)
        .order('created_at', { ascending: false });
      if (error) throw error;
      return data as Member[];
    },
  });

  const act = useMutation({
    mutationFn: runAction,
    onSuccess: (_d, a) => {
      toast({ title: a.kind === 'approve' && a.ids.length > 1 ? `تم اعتماد ${a.ids.length}` : DONE_TEXT[a.kind] });
      if (a.kind === 'approve' || a.kind === 'reject') {
        setSelected((s) => {
          const next = new Set(s);
          (a.kind === 'approve' ? a.ids : [a.id]).forEach((id) => next.delete(id));
          return next;
        });
      }
      void queryClient.invalidateQueries({ queryKey: ['school-members', school?.id] });
    },
    onError: () => toast({ title: 'تعذّر الحفظ، حاول مرة أخرى', variant: 'destructive' }),
  });

  const all = members.data ?? [];
  const pending = all.filter((m) => m.approval === 'pending' && m.role !== 'coordinator');
  const others = all.filter((m) => !(m.approval === 'pending' && m.role !== 'coordinator'));
  const q = query.trim().toLowerCase();
  const filtered = useMemo(
    () => (q ? others.filter((m) => m.full_name.toLowerCase().includes(q) || displayLoginId(m).toLowerCase().includes(q)) : others),
    [others, q],
  );
  const selectedPending = pending.filter((m) => selected.has(m.id)).map((m) => m.id);
  const allSelected = pending.length > 0 && selectedPending.length === pending.length;

  const signupLink = `${window.location.origin}${import.meta.env.BASE_URL}signup?code=${school?.code ?? ''}`;
  const whatsappText = `سجّل في منصة أوج لمدرسة ${school?.name ?? ''}:\n${signupLink}\nكود المدرسة: ${school?.code ?? ''}`;

  async function copy(text: string, label: string) {
    try {
      await navigator.clipboard.writeText(text);
      toast({ title: `تم نسخ ${label}` });
    } catch {
      toast({ title: 'تعذّر النسخ', variant: 'destructive' });
    }
  }

  function toggle(id: string) {
    setSelected((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  return (
    <PageShell>
      <AppHeader />

      {/* Pending — top of the page */}
      <section className="mt-10 animate-rise">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <h1 className="font-display text-2xl font-bold">بانتظار الموافقة</h1>
            <span
              data-testid="text-pending-count"
              className={cn('num rounded-full px-2.5 py-0.5 text-sm font-semibold', pending.length ? 'bg-status-yellow-soft text-status-yellow' : 'bg-muted text-muted-foreground')}
            >
              {pending.length}
            </span>
          </div>
          {pending.length > 1 && (
            <label className="flex cursor-pointer items-center gap-2 text-sm text-muted-foreground">
              <Checkbox checked={allSelected} onChange={() => setSelected(allSelected ? new Set() : new Set(pending.map((m) => m.id)))} testId="checkbox-select-all" />
              تحديد الكل
            </label>
          )}
        </div>

        {members.isLoading ? (
          <SkeletonRows />
        ) : pending.length === 0 ? (
          <div data-testid="text-no-pending" className="rounded-2xl border border-dashed border-border p-8 text-center text-muted-foreground">
            لا طلبات جديدة
          </div>
        ) : (
          <ul className="grid gap-2">
            {pending.map((m) => (
              <li
                key={m.id}
                data-testid={`row-pending-${m.id}`}
                className={cn(
                  'flex flex-col gap-3 rounded-2xl border bg-card p-4 transition-colors sm:flex-row sm:items-center sm:justify-between',
                  selected.has(m.id) ? 'border-primary/60' : 'border-card-border',
                )}
              >
                <label className="flex min-w-0 cursor-pointer items-center gap-3">
                  <Checkbox checked={selected.has(m.id)} onChange={() => toggle(m.id)} testId={`checkbox-${m.id}`} />
                  <PersonLine member={m} />
                </label>
                <div className="flex gap-2">
                  <ActionButton tone="green" disabled={act.isPending} onClick={() => act.mutate({ kind: 'approve', ids: [m.id], role: 'student' })} testId={`button-approve-student-${m.id}`}>
                    طالب
                  </ActionButton>
                  <ActionButton tone="primary" disabled={act.isPending} onClick={() => act.mutate({ kind: 'approve', ids: [m.id], role: 'teacher' })} testId={`button-approve-teacher-${m.id}`}>
                    أستاذ
                  </ActionButton>
                  <ActionButton tone="red" disabled={act.isPending} onClick={() => act.mutate({ kind: 'reject', id: m.id })} testId={`button-reject-${m.id}`}>
                    رفض
                  </ActionButton>
                </div>
              </li>
            ))}
          </ul>
        )}

        {selectedPending.length > 0 && (
          <div className="sticky bottom-4 z-10 mt-4">
            <button
              type="button"
              disabled={act.isPending}
              onClick={() => act.mutate({ kind: 'approve', ids: selectedPending, role: 'student' })}
              data-testid="button-approve-selected-students"
              className="flex h-14 w-full items-center justify-center gap-2 rounded-2xl bg-status-green font-semibold text-background shadow-xl transition-opacity hover:opacity-90 disabled:opacity-60"
            >
              اعتماد المحددين كطلاب <span className="num">({selectedPending.length})</span>
            </button>
          </div>
        )}
      </section>

      {/* School code + signup link */}
      <section className="mt-12 rounded-2xl border border-primary/30 bg-gradient-to-bl from-primary/15 via-card to-card p-6 sm:p-8 animate-rise" style={{ animationDelay: '60ms' }}>
        <div className="text-sm text-muted-foreground">كود {school?.name}</div>
        <div className="mt-2 flex flex-wrap items-center gap-4">
          <div dir="ltr" data-testid="text-school-code" className="font-display text-5xl font-bold tracking-[0.25em] sm:text-6xl">
            {school?.code}
          </div>
          <button type="button" onClick={() => copy(school?.code ?? '', 'الكود')} data-testid="button-copy-code" aria-label="نسخ الكود" className="flex h-11 w-11 items-center justify-center rounded-xl border border-border bg-background/40 transition-colors hover:border-primary/60">
            <Copy className="h-4 w-4" />
          </button>
        </div>
        <div className="mt-6 flex flex-wrap gap-2">
          <button type="button" onClick={() => copy(signupLink, 'رابط التسجيل')} data-testid="button-copy-link" className="inline-flex h-11 items-center gap-2 rounded-xl border border-border bg-background/40 px-4 text-sm transition-colors hover:border-primary/60">
            <Link2 className="h-4 w-4" />
            نسخ رابط التسجيل
          </button>
          <a
            href={`https://wa.me/?text=${encodeURIComponent(whatsappText)}`}
            target="_blank"
            rel="noreferrer"
            data-testid="link-share-whatsapp"
            className="inline-flex h-11 items-center gap-2 rounded-xl bg-[#25D366] px-4 text-sm font-medium text-[#062e16] transition-opacity hover:opacity-90"
          >
            <SiWhatsapp className="h-4 w-4" />
            مشاركة على واتساب
          </a>
        </div>
      </section>

      {/* All users */}
      <section className="mt-12 animate-rise" style={{ animationDelay: '120ms' }}>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-display text-xl font-semibold">
            المستخدمون <span className="num text-base text-muted-foreground">({others.length})</span>
          </h2>
          <div className="relative w-full sm:w-64">
            <Search className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="بحث"
              aria-label="بحث في المستخدمين"
              data-testid="input-search-users"
              className="h-11 w-full rounded-xl border border-input bg-card pr-9 pl-3 text-sm outline-none focus:border-primary"
            />
          </div>
        </div>
        <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-card-border bg-card">
          {filtered.map((m) => (
            <li key={m.id} data-testid={`row-user-${m.id}`} className={cn('flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between sm:px-5', (m.disabled || m.approval === 'rejected') && 'opacity-70')}>
              <div className="flex min-w-0 items-center gap-3">
                <StatusChip member={m} isMe={m.id === profile?.id} />
                <PersonLine member={m} />
              </div>
              <UserActions member={m} isMe={m.id === profile?.id} busy={act.isPending} onAct={(a) => act.mutate(a)} />
            </li>
          ))}
          {filtered.length === 0 && (
            <li data-testid="text-no-users" className="p-6 text-center text-sm text-muted-foreground">
              لا نتائج
            </li>
          )}
        </ul>
      </section>
    </PageShell>
  );
}

function UserActions({ member: m, isMe, busy, onAct }: { member: Member; isMe: boolean; busy: boolean; onAct: (a: Action) => void }) {
  if (m.role === 'coordinator' || isMe) return null;
  if (m.approval === 'rejected') {
    return (
      <div className="flex gap-2">
        <ActionButton tone="green" size="sm" disabled={busy} onClick={() => onAct({ kind: 'approve', ids: [m.id], role: 'student' })} testId={`button-approve-student-${m.id}`}>
          طالب
        </ActionButton>
        <ActionButton tone="primary" size="sm" disabled={busy} onClick={() => onAct({ kind: 'approve', ids: [m.id], role: 'teacher' })} testId={`button-approve-teacher-${m.id}`}>
          أستاذ
        </ActionButton>
      </div>
    );
  }
  const other: 'student' | 'teacher' = m.role === 'teacher' ? 'student' : 'teacher';
  return (
    <div className="flex gap-2">
      {!m.disabled && (
        <ActionButton tone="outline" size="sm" disabled={busy} onClick={() => onAct({ kind: 'role', id: m.id, role: other })} testId={`button-switch-role-${m.id}`}>
          اجعله {ROLE_LABELS[other]}اً
        </ActionButton>
      )}
      <ActionButton
        tone={m.disabled ? 'green' : 'red'}
        size="sm"
        disabled={busy}
        onClick={() => onAct({ kind: 'disable', id: m.id, disabled: !m.disabled })}
        testId={`button-${m.disabled ? 'enable' : 'disable'}-${m.id}`}
      >
        {m.disabled ? 'تفعيل الحساب' : 'تعطيل الحساب'}
      </ActionButton>
    </div>
  );
}

function StatusChip({ member: m, isMe }: { member: Member; isMe: boolean }) {
  const view = m.disabled
    ? { text: 'معطّل', cls: 'bg-status-red-soft text-status-red' }
    : m.approval === 'rejected'
      ? { text: 'مرفوض', cls: 'bg-status-red-soft text-status-red' }
      : m.role === 'coordinator'
        ? { text: isMe ? 'أنت' : ROLE_LABELS.coordinator, cls: 'bg-accent text-accent-foreground' }
        : m.role === 'teacher'
          ? { text: ROLE_LABELS.teacher, cls: 'bg-primary/15 text-primary' }
          : { text: ROLE_LABELS[(m.role ?? 'student') as UserRole], cls: 'bg-status-green-soft text-status-green' };
  return <span data-testid={`chip-status-${m.id}`} className={cn('w-14 shrink-0 rounded-full py-1 text-center text-xs font-medium', view.cls)}>{view.text}</span>;
}

function PersonLine({ member }: { member: Member }) {
  return (
    <div className="min-w-0">
      <div className="truncate font-medium">{member.full_name}</div>
      <div dir="ltr" className="truncate text-end text-sm text-muted-foreground">
        {displayLoginId(member)}
      </div>
    </div>
  );
}

function Checkbox({ checked, onChange, testId }: { checked: boolean; onChange: () => void; testId: string }) {
  return (
    <input
      type="checkbox"
      checked={checked}
      onChange={onChange}
      data-testid={testId}
      className="h-5 w-5 shrink-0 cursor-pointer rounded-md accent-[hsl(var(--primary))]"
    />
  );
}

const TONES = {
  green: 'bg-status-green text-background hover:opacity-90',
  primary: 'bg-primary text-primary-foreground hover:opacity-90',
  red: 'border border-status-red-border text-status-red hover:bg-status-red-soft',
  outline: 'border border-border hover:border-primary/60',
};

function ActionButton({
  tone,
  size = 'md',
  disabled,
  onClick,
  testId,
  children,
}: {
  tone: keyof typeof TONES;
  size?: 'sm' | 'md';
  disabled?: boolean;
  onClick: () => void;
  testId: string;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      data-testid={testId}
      className={cn(
        'inline-flex flex-1 items-center justify-center rounded-xl font-semibold transition-all disabled:opacity-50 sm:flex-none',
        size === 'md' ? 'h-11 px-5 text-sm' : 'h-9 px-3 text-xs',
        TONES[tone],
      )}
    >
      {children}
    </button>
  );
}

function SkeletonRows() {
  return (
    <div className="grid gap-2">
      {[0, 1].map((i) => (
        <div key={i} className="h-[72px] animate-pulse rounded-2xl bg-card" />
      ))}
    </div>
  );
}
