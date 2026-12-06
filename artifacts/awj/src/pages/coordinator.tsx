import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy, Link2, Search } from 'lucide-react';
import { SiWhatsapp } from 'react-icons/si';
import { AppHeader, PageShell } from '@/components/shared';
import { useAuth } from '@/contexts/auth';
import { useToast } from '@/hooks/use-toast';
import { supabase } from '@/lib/supabase';
import { ROLE_LABELS, displayLoginId, type UserRole } from '@/lib/auth';
import { cn } from '@/lib/utils';
import { fetchSchoolMembers, isPendingMember, schoolMembersKey, type SchoolMember } from '@/lib/nav-data';
import { EmptyState, ErrorState, LoadingBlock, btn } from '@/components/shared/kit';
import { Tour, COORDINATOR_TOUR } from '@/components/shared/Tour';
import { fetchRoleAudit, roleAuditKey, roleAuditText } from '@/lib/iv';
import { formatShort } from '@/lib/submissions';

type Member = SchoolMember;
type Action =
  | { kind: 'approve'; ids: string[]; role: 'student' | 'teacher' }
  | { kind: 'reject'; id: string }
  | { kind: 'role'; id: string; role: 'student' | 'teacher' }
  | { kind: 'disable'; id: string; disabled: boolean }
  | { kind: 'verifier'; id: string; on: boolean };

const DONE_TEXT: Record<Action['kind'], string> = { approve: 'تم الاعتماد', reject: 'تم الرفض', role: 'تم تغيير الدور', disable: 'تم الحفظ', verifier: 'تم الحفظ' };

async function runAction(a: Action) {
  const call =
    a.kind === 'approve'
      ? supabase!.rpc('approve_users', { p_ids: a.ids, p_role: a.role })
      : a.kind === 'reject'
        ? supabase!.rpc('reject_user', { p_id: a.id })
        : a.kind === 'role'
          ? supabase!.rpc('set_user_role', { p_id: a.id, p_role: a.role })
          : a.kind === 'verifier'
            ? supabase!.rpc('set_verifier', { p_id: a.id, p_on: a.on })
            : supabase!.rpc('set_user_disabled', { p_id: a.id, p_disabled: a.disabled });
  const { error } = await call;
  if (error) throw error;
}

/** Users page (/coordinator/users): approvals, school code / signup link, all members. */
export default function CoordinatorUsers() {
  const { profile, school } = useAuth();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [query, setQuery] = useState('');

  const members = useQuery({
    queryKey: schoolMembersKey(school?.id),
    enabled: !!school?.id,
    refetchInterval: 15_000,
    queryFn: () => fetchSchoolMembers(school!.id),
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
      void queryClient.invalidateQueries({ queryKey: roleAuditKey(school?.id) });
    },
    onError: () => toast({ title: 'تعذّر الحفظ، حاول مرة أخرى', variant: 'destructive' }),
  });

  const all = members.data ?? [];
  const pending = all.filter(isPendingMember);
  const others = all.filter((m) => !isPendingMember(m));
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
      <section id="pending" className="mt-10 scroll-mt-6 animate-rise">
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
          <LoadingBlock rows={2} height="h-[72px]" />
        ) : members.isError ? (
          <ErrorState onRetry={() => void members.refetch()} />
        ) : pending.length === 0 ? (
          <EmptyState icon="✅" title="لا طلبات جديدة" hint="شارك كود المدرسة أو رابط التسجيل، وكل من يسجّل يظهر هنا لتعتمده." data-testid="text-no-pending" />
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
              className={cn(btn({ variant: 'success', size: 'xl', block: true }), 'rounded-2xl shadow-xl')}
            >
              اعتماد المحددين كطلاب <span className="num">({selectedPending.length})</span>
            </button>
          </div>
        )}
      </section>

      {/* School code + signup link */}
      <section id="school-code" className="mt-12 scroll-mt-6 rounded-2xl border border-primary/30 bg-gradient-to-bl from-primary/15 via-card to-card p-6 sm:p-8 animate-rise" style={{ animationDelay: '60ms' }}>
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
          <button type="button" onClick={() => copy(signupLink, 'رابط التسجيل')} data-testid="button-copy-link" className={btn({ variant: 'outline', size: 'md' })}>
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
      <section id="users" className="mt-12 scroll-mt-6 animate-rise" style={{ animationDelay: '120ms' }}>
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
      <RoleAudit />
      <Tour id="coordinator" steps={COORDINATOR_TOUR} ready={members.isSuccess} />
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
    <div className="flex flex-wrap gap-2">
      {m.role === 'teacher' && !m.disabled && (
        <ActionButton tone={m.is_verifier ? 'outline' : 'primary'} size="sm" disabled={busy} onClick={() => onAct({ kind: 'verifier', id: m.id, on: !m.is_verifier })} testId={`button-verifier-${m.id}`}>
          {m.is_verifier ? 'إلغاء صلاحية التحقق' : 'اجعله مقيّماً داخلياً'}
        </ActionButton>
      )}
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
        : m.role === 'teacher' && m.is_verifier
          ? { text: 'مقيّم', cls: 'bg-primary text-primary-foreground' }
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

const TONES = { green: 'success', primary: 'primary', red: 'danger', outline: 'outline' } as const;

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
      className={cn(btn({ variant: TONES[tone], size }), 'flex-1 sm:flex-none')}
    >
      {children}
    </button>
  );
}


/** "سجل تغييرات الأدوار": every role / approval / disabled / verifier change (role_audit, 019). */
function RoleAudit() {
  const { school } = useAuth();
  const [open, setOpen] = useState(false);
  const q = useQuery({ queryKey: roleAuditKey(school?.id), enabled: open && !!school?.id, queryFn: fetchRoleAudit });
  return (
    <section id="role-audit" className="mt-8 scroll-mt-6 pb-10">
      <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} data-testid="toggle-role-audit" className={btn({ variant: 'ghost', size: 'sm' })}>
        {open ? '▾' : '▸'} سجل تغييرات الأدوار
      </button>
      {open && (
        <div className="mt-3">
          {q.isError ? (
            <ErrorState onRetry={() => void q.refetch()} />
          ) : !q.data ? (
            <LoadingBlock rows={2} height="h-12" />
          ) : q.data.length === 0 ? (
            <p className="text-sm text-muted-foreground" data-testid="text-no-audit">لا تغييرات بعد</p>
          ) : (
            <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-card-border bg-card text-sm" data-testid="list-role-audit">
              {q.data.map((r) => (
                <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
                  <span><span className="font-medium">{r.user}</span> · {roleAuditText(r)}</span>
                  <span className="text-xs text-muted-foreground">{r.actor ?? 'النظام'} · {formatShort(r.at)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
