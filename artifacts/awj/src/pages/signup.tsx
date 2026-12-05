import { useEffect, useState, type FormEvent } from 'react';
import { Link, useLocation, useSearch } from 'wouter';
import { ArrowRight, BookOpen, GraduationCap, School as SchoolIcon } from 'lucide-react';
import { FormField } from '@/components/shared/FormField';
import { AuthLayout, FormAlert, SubmitButton } from '@/components/auth/AuthLayout';
import { supabase } from '@/lib/supabase';
import {
  MIN_PASSWORD,
  SCHOOL_CODE_PATTERN,
  USERNAME_PATTERN,
  authErrorMessage,
  normalizeSchoolCode,
  normalizeUsername,
  usernameToEmail,
  type UserRole,
} from '@/lib/auth';
import { cn } from '@/lib/utils';

const ROLE_CARDS: { role: UserRole; title: string; note: string; icon: typeof SchoolIcon }[] = [
  { role: 'teacher', title: 'أستاذ', note: 'بكود المدرسة', icon: BookOpen },
  { role: 'student', title: 'طالب', note: 'بكود المدرسة', icon: GraduationCap },
  { role: 'coordinator', title: 'منسّق BTEC', note: 'أنشئ مدرستك', icon: SchoolIcon },
];

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

type Fields = 'full_name' | 'school_name' | 'school_code' | 'email' | 'username' | 'password';
type Errors = Partial<Record<Fields, string>>;

function isRole(v: string | null): v is UserRole {
  return v === 'teacher' || v === 'student' || v === 'coordinator';
}

export default function Signup() {
  const search = new URLSearchParams(useSearch());
  const [, navigate] = useLocation();
  const roleParam = search.get('role');
  const role = isRole(roleParam) ? roleParam : null;
  const codeParam = search.get('code') ?? '';

  if (!role) {
    return (
      <AuthLayout
        title="حساب جديد"
        subtitle="من أنت؟"
        footer={
          <>
            لديك حساب؟{' '}
            <Link href="/login" data-testid="link-to-login" className="font-medium text-primary hover:underline">
              سجّل دخولك
            </Link>
          </>
        }
      >
        <div className="grid gap-3">
          {ROLE_CARDS.map(({ role: r, title, note, icon: Icon }, i) => (
            <button
              key={r}
              type="button"
              data-testid={`button-role-${r}`}
              onClick={() => navigate(`/signup?role=${r}${codeParam ? `&code=${encodeURIComponent(codeParam)}` : ''}`)}
              className="group flex items-center gap-4 rounded-2xl border border-card-border bg-card p-5 text-start transition-all hover:-translate-y-0.5 hover:border-primary/60 animate-rise"
              style={{ animationDelay: `${i * 60}ms` }}
            >
              <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-accent text-accent-foreground transition-colors group-hover:bg-primary group-hover:text-primary-foreground">
                <Icon className="h-5 w-5" />
              </span>
              <span className="flex flex-col">
                <span className="font-display text-lg font-semibold">{title}</span>
                <span className="text-sm text-muted-foreground">{note}</span>
              </span>
            </button>
          ))}
        </div>
      </AuthLayout>
    );
  }

  return <SignupForm role={role} initialCode={codeParam} />;
}

function SignupForm({ role, initialCode }: { role: UserRole; initialCode: string }) {
  const [, navigate] = useLocation();
  const [values, setValues] = useState<Record<Fields, string>>({
    full_name: '',
    school_name: '',
    school_code: normalizeSchoolCode(initialCode),
    email: '',
    username: '',
    password: '',
  });
  const [errors, setErrors] = useState<Errors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [schoolName, setSchoolName] = useState<string | null>(null);

  const needsCode = role !== 'coordinator';
  const code = normalizeSchoolCode(values.school_code);

  // Live lookup: show the school's name as soon as a full code is typed.
  useEffect(() => {
    setSchoolName(null);
    if (!needsCode || !SCHOOL_CODE_PATTERN.test(code) || !supabase) return;
    let cancelled = false;
    supabase.rpc('school_name_by_code', { p_code: code }).then(({ data }) => {
      if (cancelled) return;
      setSchoolName((data as string | null) ?? null);
      setErrors((e) => ({ ...e, school_code: data ? undefined : 'لا توجد مدرسة بهذا الكود' }));
    });
    return () => {
      cancelled = true;
    };
  }, [code, needsCode]);

  const set = (k: Fields) => (e: React.ChangeEvent<HTMLInputElement>) => {
    setValues((v) => ({ ...v, [k]: e.target.value }));
    setErrors((er) => ({ ...er, [k]: undefined }));
  };

  async function validate(): Promise<Errors> {
    const er: Errors = {};
    if (values.full_name.trim().length < 2) er.full_name = 'اكتب اسمك';
    if (role === 'coordinator' && values.school_name.trim().length < 2) er.school_name = 'اكتب اسم المدرسة';
    if (needsCode) {
      if (!SCHOOL_CODE_PATTERN.test(code)) er.school_code = 'الكود 6 أحرف وأرقام';
      else if (!supabase) er.school_code = 'تعذّر التحقق';
      else {
        const { data } = await supabase.rpc('school_name_by_code', { p_code: code });
        if (!data) er.school_code = 'لا توجد مدرسة بهذا الكود';
      }
    }
    if (role === 'student') {
      const u = normalizeUsername(values.username);
      if (!USERNAME_PATTERN.test(u)) er.username = 'من 3 إلى 30: أحرف إنجليزية أو أرقام أو . _';
      else if (supabase) {
        const { data } = await supabase.rpc('username_available', { p_username: u });
        if (data === false) er.username = 'اسم المستخدم مأخوذ، جرّب غيره';
      }
    } else if (!EMAIL_PATTERN.test(values.email.trim())) {
      er.email = 'اكتب إيميلاً صحيحاً';
    }
    if (values.password.length < MIN_PASSWORD) er.password = `${MIN_PASSWORD} أحرف على الأقل`;
    return er;
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!supabase) return;
    setFormError(null);
    setLoading(true);
    const er = await validate();
    setErrors(er);
    if (Object.keys(er).length) {
      setLoading(false);
      return;
    }

    const email = role === 'student' ? usernameToEmail(values.username) : values.email.trim().toLowerCase();
    const meta: Record<string, string> = { role, full_name: values.full_name.trim() };
    if (role === 'coordinator') meta.school_name = values.school_name.trim();
    else meta.school_code = code;
    if (role === 'student') meta.username = normalizeUsername(values.username);

    const { data, error } = await supabase.auth.signUp({ email, password: values.password, options: { data: meta } });
    setLoading(false);
    if (error) {
      setFormError(authErrorMessage(error));
      return;
    }
    if (!data.session) {
      // Happens only if "Confirm email" is still enabled in Supabase.
      setFormError('تم إنشاء الحساب لكنه بانتظار تأكيد الإيميل. اطلب من المسؤول إطفاء تأكيد الإيميل.');
    }
    // With a session, GuestOnly redirects to the right home automatically.
  }

  const title = role === 'coordinator' ? 'منسّق BTEC' : role === 'teacher' ? 'حساب أستاذ' : 'حساب طالب';
  const subtitle =
    role === 'coordinator' ? 'ستحصل على كود لمدرستك' : role === 'teacher' ? 'بعد التسجيل يوافق المنسّق على حسابك' : 'اطلب كود المدرسة من أستاذك';

  return (
    <AuthLayout
      title={title}
      subtitle={subtitle}
      footer={
        <button type="button" onClick={() => navigate('/signup')} data-testid="button-change-role" className="inline-flex items-center gap-1 hover:text-foreground">
          <ArrowRight className="h-4 w-4" />
          تغيير نوع الحساب
        </button>
      }
    >
      <form onSubmit={onSubmit} noValidate className="flex flex-col gap-5">
        <FormField label="اسمك الكامل" name="full_name" autoComplete="name" value={values.full_name} onChange={set('full_name')} error={errors.full_name} data-testid="input-full-name" />

        {role === 'coordinator' && (
          <FormField label="اسم المدرسة" name="school_name" value={values.school_name} onChange={set('school_name')} error={errors.school_name} data-testid="input-school-name" />
        )}

        {needsCode && (
          <FormField
            label="كود المدرسة"
            name="school_code"
            ltr
            maxLength={6}
            autoCapitalize="characters"
            autoComplete="off"
            className={cn('font-display tracking-[0.3em] uppercase', schoolName && 'border-status-green-border')}
            value={values.school_code}
            onChange={set('school_code')}
            error={errors.school_code}
            hint={schoolName ? <span className="text-status-green">{schoolName}</span> : undefined}
            data-testid="input-school-code"
          />
        )}

        {role === 'student' ? (
          <FormField
            label="اسم المستخدم"
            name="username"
            ltr
            autoCapitalize="none"
            autoComplete="username"
            value={values.username}
            onChange={set('username')}
            error={errors.username}
            hint="بالإنجليزي، تدخل به لاحقاً"
            data-testid="input-username"
          />
        ) : (
          <FormField label="الإيميل" name="email" type="email" ltr autoComplete="email" value={values.email} onChange={set('email')} error={errors.email} data-testid="input-email" />
        )}

        <FormField
          label="كلمة السر"
          name="password"
          type="password"
          ltr
          autoComplete="new-password"
          value={values.password}
          onChange={set('password')}
          error={errors.password}
          data-testid="input-password"
        />

        <FormAlert message={formError} />
        <SubmitButton loading={loading} testId="button-signup">
          إنشاء الحساب
        </SubmitButton>
      </form>
    </AuthLayout>
  );
}
