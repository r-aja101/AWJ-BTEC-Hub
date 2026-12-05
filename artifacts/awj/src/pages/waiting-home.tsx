import { useEffect, useState, type FormEvent } from 'react';
import { Redirect } from 'wouter';
import { Check, Hourglass, Pencil, X } from 'lucide-react';
import { AppHeader, PageShell } from '@/components/shared';
import { useAuth } from '@/contexts/auth';
import { useToast } from '@/hooks/use-toast';
import { supabase } from '@/lib/supabase';
import { homePathFor, isActive } from '@/lib/auth';
import { cn } from '@/lib/utils';

const REFRESH_MS = 15_000;

/**
 * Home for a signed-in user who is not active yet (pending, rejected or disabled).
 * Re-checks the account every 15s and moves the user to their real home on approval.
 */
export default function WaitingHome() {
  const { profile, school, refreshProfile } = useAuth();

  useEffect(() => {
    const id = window.setInterval(() => void refreshProfile(), REFRESH_MS);
    return () => window.clearInterval(id);
  }, [refreshProfile]);

  if (!profile) return null;
  if (isActive(profile)) return <Redirect to={homePathFor(profile)} replace />;

  const state = profile.disabled ? 'disabled' : profile.approval === 'rejected' ? 'rejected' : 'pending';
  const card = {
    pending: { tone: 'yellow', title: 'حسابك بانتظار موافقة مدير المدرسة', note: 'ستتفعّل صلاحياتك تلقائياً.' },
    rejected: { tone: 'red', title: 'لم يوافق مدير المدرسة على حسابك', note: 'تواصل معه إن كان هذا خطأ.' },
    disabled: { tone: 'red', title: 'حسابك معطّل', note: 'تواصل مع مدير المدرسة.' },
  }[state];

  return (
    <PageShell width="narrow">
      <AppHeader />
      <section className="mt-14 animate-rise">
        <NameEditor />
        <p data-testid="text-school-name" className="mt-2 text-muted-foreground">
          {school?.name}
        </p>
      </section>

      <section
        data-testid={`card-account-${state}`}
        className={cn(
          'mt-10 flex items-start gap-4 rounded-2xl border p-6 animate-rise',
          card.tone === 'yellow' ? 'border-status-yellow-border bg-status-yellow-soft' : 'border-status-red-border bg-status-red-soft',
        )}
        style={{ animationDelay: '80ms' }}
      >
        <span className={cn('mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl', card.tone === 'yellow' ? 'bg-status-yellow/20 text-status-yellow' : 'bg-status-red/20 text-status-red')}>
          <Hourglass className={cn('h-5 w-5', state === 'pending' && 'animate-pulse')} />
        </span>
        <div>
          <h2 className="font-display text-lg font-semibold leading-snug">{card.title}</h2>
          <p className="mt-1 text-sm text-muted-foreground">{card.note}</p>
        </div>
      </section>
    </PageShell>
  );
}

/** "أهلاً، <name>" with an inline pencil to fix the name (the only thing a pending user can change). */
function NameEditor() {
  const { profile, refreshProfile } = useAuth();
  const { toast } = useToast();
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(profile?.full_name ?? '');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function save(e: FormEvent) {
    e.preventDefault();
    if (name.trim().length < 2) return setError('اكتب اسمك');
    setSaving(true);
    const { error: rpcError } = await supabase!.rpc('update_my_name', { p_name: name.trim() });
    setSaving(false);
    if (rpcError) return setError('تعذّر الحفظ');
    await refreshProfile();
    setEditing(false);
    toast({ title: 'تم تعديل الاسم' });
  }

  if (!editing) {
    return (
      <div className="flex items-center gap-3">
        <h1 data-testid="text-welcome" className="font-display text-3xl font-bold">
          أهلاً، {profile?.full_name}
        </h1>
        <button
          type="button"
          onClick={() => {
            setName(profile?.full_name ?? '');
            setError(null);
            setEditing(true);
          }}
          data-testid="button-edit-name"
          aria-label="تعديل الاسم"
          className="flex h-9 w-9 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-card hover:text-foreground"
        >
          <Pencil className="h-4 w-4" />
        </button>
      </div>
    );
  }

  return (
    <form onSubmit={save} className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <input
          autoFocus
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            setError(null);
          }}
          aria-label="الاسم الكامل"
          data-testid="input-edit-name"
          className={cn('h-12 w-full min-w-0 flex-1 rounded-xl border bg-card px-4 text-lg outline-none focus:border-primary', error ? 'border-status-red' : 'border-input')}
        />
        <button type="submit" disabled={saving} data-testid="button-save-name" aria-label="حفظ" className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-primary text-primary-foreground disabled:opacity-60">
          <Check className="h-5 w-5" />
        </button>
        <button type="button" onClick={() => setEditing(false)} data-testid="button-cancel-name" aria-label="إلغاء" className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-border text-muted-foreground">
          <X className="h-5 w-5" />
        </button>
      </div>
      {error && <p className="text-xs text-status-red">{error}</p>}
    </form>
  );
}
