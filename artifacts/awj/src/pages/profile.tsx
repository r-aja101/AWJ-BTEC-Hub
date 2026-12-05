import { useState, type FormEvent, type ReactNode } from 'react';
import { Link } from 'wouter';
import { ArrowRight } from 'lucide-react';
import { AppHeader, PageShell } from '@/components/shared';
import { FormField } from '@/components/shared/FormField';
import { FormAlert, SubmitButton } from '@/components/auth/AuthLayout';
import { useAuth } from '@/contexts/auth';
import { useToast } from '@/hooks/use-toast';
import { supabase } from '@/lib/supabase';
import { MIN_PASSWORD, authErrorMessage, displayLoginId, homePathFor, isActive } from '@/lib/auth';

/** "ملفي": every signed-in user can fix their name and change their password; the coordinator can rename the school. */
export default function ProfilePage() {
  const { profile, school } = useAuth();
  if (!profile) return null;
  const isDemo = !!school?.is_demo;
  const isCoordinator = isActive(profile) && profile.role === 'coordinator';

  return (
    <PageShell width="narrow">
      <AppHeader />
      <div className="mt-10 animate-rise">
        <Link href={homePathFor(profile)} data-testid="link-back-home" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
          <ArrowRight className="h-4 w-4" />
          الرئيسية
        </Link>
        <h1 className="mt-3 font-display text-3xl font-bold">ملفي</h1>
        <p dir="ltr" data-testid="text-login-id" className="mt-1 text-end text-sm text-muted-foreground">
          {displayLoginId(profile)}
        </p>
      </div>
      <div className="mt-8 flex flex-col gap-4 pb-12">
        {isDemo ? (
          <p data-testid="text-demo-readonly" className="rounded-2xl border border-dashed border-border p-5 text-sm text-muted-foreground">
            هذا حساب تجريبي: لا يمكن تغيير الاسم أو كلمة السر.
          </p>
        ) : (
          <>
            <NameCard />
            {isCoordinator && <SchoolNameCard />}
            <PasswordCard />
          </>
        )}
      </div>
    </PageShell>
  );
}

function Card({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="rounded-2xl border border-card-border bg-card/60 p-5 sm:p-6 animate-rise">
      <h2 className="mb-4 font-display text-lg font-semibold">{title}</h2>
      {children}
    </section>
  );
}

/** One text field + save button, backed by a single RPC. */
function SingleFieldCard({ title, label, initial, rpc, arg, max, testId }: {
  title: string;
  label: string;
  initial: string;
  rpc: 'update_my_name' | 'update_school_name';
  arg: string;
  max: number;
  testId: string;
}) {
  const { refreshProfile } = useAuth();
  const { toast } = useToast();
  const [value, setValue] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function save(e: FormEvent) {
    e.preventDefault();
    const v = value.trim();
    if (v.length < 2 || v.length > max) return setError(`من 2 إلى ${max} حرفاً`);
    setSaving(true);
    const { error: rpcError } = await supabase!.rpc(rpc, { [arg]: v });
    setSaving(false);
    if (rpcError) return setError('تعذّر الحفظ، حاول مرة أخرى');
    await refreshProfile();
    toast({ title: 'تم الحفظ' });
  }

  return (
    <Card title={title}>
      <form onSubmit={save} noValidate className="flex flex-col gap-4">
        <FormField
          label={label}
          name={testId}
          value={value}
          onChange={(e) => {
            setValue(e.target.value);
            setError(null);
          }}
          error={error}
          data-testid={`input-${testId}`}
        />
        <SubmitButton loading={saving} disabled={value.trim() === initial} testId={`button-save-${testId}`}>
          حفظ
        </SubmitButton>
      </form>
    </Card>
  );
}

function NameCard() {
  const { profile } = useAuth();
  return <SingleFieldCard title="الاسم" label="الاسم الكامل" initial={profile!.full_name} rpc="update_my_name" arg="p_name" max={80} testId="full-name" />;
}

function SchoolNameCard() {
  const { school } = useAuth();
  if (!school) return null;
  return <SingleFieldCard title="المدرسة" label="اسم المدرسة" initial={school.name} rpc="update_school_name" arg="p_name" max={120} testId="school-name" />;
}

type PwFields = 'current' | 'next' | 'confirm';

function PasswordCard() {
  const { session } = useAuth();
  const { toast } = useToast();
  const empty = { current: '', next: '', confirm: '' };
  const [values, setValues] = useState<Record<PwFields, string>>(empty);
  const [errors, setErrors] = useState<Partial<Record<PwFields, string>>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const set = (k: PwFields) => (e: React.ChangeEvent<HTMLInputElement>) => {
    setValues((v) => ({ ...v, [k]: e.target.value }));
    setErrors((er) => ({ ...er, [k]: undefined }));
    setFormError(null);
  };

  async function save(e: FormEvent) {
    e.preventDefault();
    const er: Partial<Record<PwFields, string>> = {};
    if (!values.current) er.current = 'اكتب كلمة السر الحالية';
    if (values.next.length < MIN_PASSWORD) er.next = `${MIN_PASSWORD} أحرف على الأقل`;
    else if (values.next === values.current) er.next = 'اختر كلمة سر مختلفة عن الحالية';
    if (values.confirm !== values.next) er.confirm = 'غير مطابقة';
    setErrors(er);
    if (Object.keys(er).length || !supabase || !session?.user.email) return;

    setSaving(true);
    // Supabase does not check the old password on update, so confirm it by signing in with it.
    const check = await supabase.auth.signInWithPassword({ email: session.user.email, password: values.current });
    if (check.error) {
      setSaving(false);
      if (/invalid login credentials/i.test(check.error.message) || check.error.code === 'invalid_credentials') {
        setErrors({ current: 'كلمة السر الحالية غير صحيحة' });
      } else setFormError(authErrorMessage(check.error));
      return;
    }
    const { error } = await supabase.auth.updateUser({ password: values.next });
    setSaving(false);
    if (error) return setFormError(error.code === 'same_password' ? 'اختر كلمة سر مختلفة عن الحالية' : authErrorMessage(error));
    setValues(empty);
    toast({ title: 'تم تغيير كلمة السر' });
  }

  return (
    <Card title="تغيير كلمة السر">
      <form onSubmit={save} noValidate className="flex flex-col gap-4">
        <FormField label="كلمة السر الحالية" name="current-password" type="password" ltr autoComplete="current-password" value={values.current} onChange={set('current')} error={errors.current} data-testid="input-current-password" />
        <FormField label="كلمة السر الجديدة" name="new-password" type="password" ltr autoComplete="new-password" value={values.next} onChange={set('next')} error={errors.next} data-testid="input-new-password" />
        <FormField label="تأكيد كلمة السر الجديدة" name="confirm-password" type="password" ltr autoComplete="new-password" value={values.confirm} onChange={set('confirm')} error={errors.confirm} data-testid="input-confirm-password" />
        <FormAlert message={formError} />
        <SubmitButton loading={saving} testId="button-change-password">
          تغيير كلمة السر
        </SubmitButton>
      </form>
    </Card>
  );
}
