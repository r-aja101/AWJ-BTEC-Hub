import { useEffect, useState, type FormEvent } from 'react';
import { Link, useSearch } from 'wouter';
import { FormField } from '@/components/shared/FormField';
import { AuthLayout, FormAlert, SubmitButton } from '@/components/auth/AuthLayout';
import { supabase } from '@/lib/supabase';
import {
  EMAIL_PATTERN,
  MIN_PASSWORD,
  SCHOOL_CODE_PATTERN,
  USERNAME_PATTERN,
  authErrorMessage,
  loginIdToEmail,
  normalizeSchoolCode,
  normalizeUsername,
} from '@/lib/auth';
import { cn } from '@/lib/utils';

type Fields = 'full_name' | 'login_id' | 'password' | 'school_code' | 'school_name';
type Errors = Partial<Record<Fields, string>>;

/**
 * One signup form for everyone. `mode="school"` (/signup/school) creates a new school
 * instead of joining one; its creator becomes the school's coordinator.
 * After signup the user is signed in immediately; GuestOnly then redirects to their home.
 */
export default function Signup({ mode = 'join' }: { mode?: 'join' | 'school' }) {
  const creatingSchool = mode === 'school';
  const initialCode = new URLSearchParams(useSearch()).get('code') ?? '';
  const [values, setValues] = useState<Record<Fields, string>>({
    full_name: '',
    login_id: '',
    password: '',
    school_code: normalizeSchoolCode(initialCode),
    school_name: '',
  });
  const [errors, setErrors] = useState<Errors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [schoolName, setSchoolName] = useState<string | null>(null);

  const code = normalizeSchoolCode(values.school_code);

  // Show the school's name as soon as a full code is typed.
  useEffect(() => {
    setSchoolName(null);
    if (creatingSchool || !SCHOOL_CODE_PATTERN.test(code) || !supabase) return;
    let cancelled = false;
    supabase.rpc('school_name_by_code', { p_code: code }).then(({ data }) => {
      if (cancelled) return;
      setSchoolName((data as string | null) ?? null);
      setErrors((e) => ({ ...e, school_code: data ? undefined : 'لا توجد مدرسة بهذا الكود' }));
    });
    return () => {
      cancelled = true;
    };
  }, [code, creatingSchool]);

  const set = (k: Fields) => (e: React.ChangeEvent<HTMLInputElement>) => {
    setValues((v) => ({ ...v, [k]: e.target.value }));
    setErrors((er) => ({ ...er, [k]: undefined }));
  };

  async function validate(): Promise<Errors> {
    const er: Errors = {};
    if (values.full_name.trim().length < 2) er.full_name = 'اكتب اسمك';

    const id = values.login_id.trim();
    if (!id) er.login_id = 'اكتب اسم مستخدم أو إيميل';
    else if (id.includes('@')) {
      if (!EMAIL_PATTERN.test(id)) er.login_id = 'الإيميل غير صحيح';
    } else if (!USERNAME_PATTERN.test(normalizeUsername(id))) {
      er.login_id = 'اسم المستخدم: 3 أحرف إنجليزية أو أرقام على الأقل، بدون مسافات';
    } else if (supabase) {
      const { data } = await supabase.rpc('username_available', { p_username: normalizeUsername(id) });
      if (data === false) er.login_id = 'اسم المستخدم مأخوذ، جرّب غيره';
    }

    if (values.password.length < MIN_PASSWORD) er.password = `${MIN_PASSWORD} أحرف على الأقل`;

    if (creatingSchool) {
      if (values.school_name.trim().length < 2) er.school_name = 'اكتب اسم المدرسة';
    } else if (!SCHOOL_CODE_PATTERN.test(code)) {
      er.school_code = 'الكود 6 أحرف وأرقام';
    } else if (supabase) {
      const { data } = await supabase.rpc('school_name_by_code', { p_code: code });
      if (!data) er.school_code = 'لا توجد مدرسة بهذا الكود';
    }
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

    const meta: Record<string, string> = { full_name: values.full_name.trim() };
    if (creatingSchool) meta.school_name = values.school_name.trim();
    else meta.school_code = code;

    const { data, error } = await supabase.auth.signUp({
      email: loginIdToEmail(values.login_id),
      password: values.password,
      options: { data: meta },
    });
    setLoading(false);
    if (error) setFormError(authErrorMessage(error));
    else if (!data.session) setFormError('تم إنشاء الحساب لكن الدخول يحتاج تأكيد الإيميل. أخبر مدير المدرسة.');
  }

  return (
    <AuthLayout
      title={creatingSchool ? 'أنشئ مدرستك' : 'حساب جديد'}
      subtitle={creatingSchool ? 'ستحصل على كود تشاركه مع أساتذتك وطلابك' : undefined}
      footer={
        <div className="flex flex-col items-center gap-3">
          <span>
            لديك حساب؟{' '}
            <Link href="/login" data-testid="link-to-login" className="font-medium text-primary hover:underline">
              سجّل دخولك
            </Link>
          </span>
          {creatingSchool ? (
            <Link href="/signup" data-testid="link-join-school" className="text-xs hover:text-foreground">
              عندي كود مدرسة
            </Link>
          ) : (
            <Link href="/signup/school" data-testid="link-create-school" className="text-xs hover:text-foreground">
              مدير مدرسة؟ أنشئ مدرستك
            </Link>
          )}
        </div>
      }
    >
      <form onSubmit={onSubmit} noValidate className="flex flex-col gap-5">
        <FormField label="الاسم الكامل" name="full_name" autoComplete="name" value={values.full_name} onChange={set('full_name')} error={errors.full_name} data-testid="input-full-name" />
        <FormField
          label="اسم المستخدم أو الإيميل"
          name="login_id"
          ltr
          autoCapitalize="none"
          autoComplete="username"
          value={values.login_id}
          onChange={set('login_id')}
          error={errors.login_id}
          hint="تدخل به لاحقاً"
          data-testid="input-login-id"
        />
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
        {creatingSchool ? (
          <FormField label="اسم المدرسة" name="school_name" value={values.school_name} onChange={set('school_name')} error={errors.school_name} data-testid="input-school-name" />
        ) : (
          <FormField
            label="كود المدرسة"
            name="school_code"
            ltr
            maxLength={6}
            autoCapitalize="characters"
            autoComplete="off"
            className={cn('font-display uppercase tracking-[0.3em]', schoolName && 'border-status-green-border')}
            value={values.school_code}
            onChange={set('school_code')}
            error={errors.school_code}
            hint={schoolName ? <span className="text-status-green">{schoolName}</span> : 'من مدير المدرسة'}
            data-testid="input-school-code"
          />
        )}
        <FormAlert message={formError} />
        <SubmitButton loading={loading} testId="button-signup">
          {creatingSchool ? 'أنشئ المدرسة' : 'إنشاء حساب'}
        </SubmitButton>
      </form>
    </AuthLayout>
  );
}
