import { useState, type FormEvent } from 'react';
import { Link } from 'wouter';
import { FormField } from '@/components/shared/FormField';
import { AuthLayout, FormAlert, SubmitButton } from '@/components/auth/AuthLayout';
import { supabase } from '@/lib/supabase';
import { authErrorMessage, loginIdToEmail } from '@/lib/auth';

export default function Login() {
  const [loginId, setLoginId] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<{ loginId?: string; password?: string }>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    const next: typeof errors = {};
    if (!loginId.trim()) next.loginId = 'اكتب الإيميل أو اسم المستخدم';
    if (!password) next.password = 'اكتب كلمة السر';
    setErrors(next);
    setFormError(null);
    if (Object.keys(next).length || !supabase) return;

    setLoading(true);
    const { error } = await supabase.auth.signInWithPassword({ email: loginIdToEmail(loginId), password });
    setLoading(false);
    // On success the auth listener updates the session and GuestOnly redirects home.
    if (error) setFormError(authErrorMessage(error));
  }

  return (
    <AuthLayout
      title="تسجيل الدخول"
      footer={
        <>
          ليس لديك حساب؟{' '}
          <Link href="/signup" data-testid="link-to-signup" className="font-medium text-primary hover:underline">
            أنشئ حساباً
          </Link>
        </>
      }
    >
      <form onSubmit={onSubmit} noValidate className="flex flex-col gap-5">
        <FormField
          label="الإيميل أو اسم المستخدم"
          name="loginId"
          ltr
          autoComplete="username"
          autoCapitalize="none"
          value={loginId}
          onChange={(e) => setLoginId(e.target.value)}
          error={errors.loginId}
          hint="الطالب يكتب اسم المستخدم"
          data-testid="input-login-id"
        />
        <FormField
          label="كلمة السر"
          name="password"
          type="password"
          ltr
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          error={errors.password}
          data-testid="input-password"
        />
        <FormAlert message={formError} />
        <SubmitButton loading={loading} testId="button-login">
          دخول
        </SubmitButton>
      </form>
    </AuthLayout>
  );
}
