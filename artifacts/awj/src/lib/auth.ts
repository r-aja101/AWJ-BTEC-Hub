import type { AuthError } from '@supabase/supabase-js';

export type UserRole = 'coordinator' | 'teacher' | 'student';
export type ApprovalStatus = 'pending' | 'approved' | 'rejected';

export interface Profile {
  id: string;
  school_id: string;
  /** Null until the coordinator approves the user. */
  role: UserRole | null;
  full_name: string;
  username: string | null;
  email: string;
  approval: ApprovalStatus;
  disabled: boolean;
  /** 019: approved teacher with internal-verifier rights (set by the coordinator). */
  is_verifier?: boolean;
  decided_at: string | null;
  created_at: string;
}

export interface School {
  id: string;
  name: string;
  code: string;
  /** The judges' demo school (data rebuilt daily). */
  is_demo: boolean;
}

/** Users may sign in with a username; Supabase Auth needs an email, so we map it.
 *  Must match `login_domain` in migration 003. */
export const LOGIN_EMAIL_DOMAIN = 'users.awj.app';

export const USERNAME_PATTERN = /^[a-z0-9._]{3,30}$/;
export const SCHOOL_CODE_PATTERN = /^[A-Z2-9]{6}$/;
export const MIN_PASSWORD = 6;

export const normalizeUsername = (v: string) => v.trim().toLowerCase();
export const normalizeSchoolCode = (v: string) => v.trim().toUpperCase();
export const usernameToEmail = (username: string) => `${normalizeUsername(username)}@${LOGIN_EMAIL_DOMAIN}`;

export const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** A login identifier containing "@" is an email; anything else is a username. */
export const loginIdToEmail = (id: string) => (id.includes('@') ? id.trim().toLowerCase() : usernameToEmail(id));

export const ROLE_LABELS: Record<UserRole, string> = {
  coordinator: 'المدير',
  teacher: 'أستاذ',
  student: 'طالب',
};

/** Approved and not disabled: the only state in which a user gets any powers. */
export const isActive = (p: Profile | null | undefined) => !!p && p.approval === 'approved' && !p.disabled && !!p.role;

/** What a username-login user typed, or their real email. */
export const displayLoginId = (p: Pick<Profile, 'username' | 'email'>) => p.username ?? p.email;

/** Where each user lands after signing in (and whenever their status changes). */
export function homePathFor(profile: Profile | null | undefined): string {
  if (!profile) return '/login';
  if (!isActive(profile)) return '/home';
  if (profile.role === 'coordinator') return '/coordinator';
  if (profile.role === 'teacher') return '/t';
  return '/s/join';
}

/** Arabic message for Supabase Auth errors. */
export function authErrorMessage(error: AuthError | Error): string {
  const code = 'code' in error ? (error as AuthError).code : undefined;
  const msg = error.message ?? '';
  if (code === 'invalid_credentials' || /invalid login credentials/i.test(msg)) return 'بيانات الدخول غير صحيحة';
  if (code === 'user_already_exists' || code === 'email_exists' || /already registered/i.test(msg)) return 'هذا الحساب مسجّل مسبقاً';
  if (code === 'weak_password' || /password should/i.test(msg)) return `كلمة السر ${MIN_PASSWORD} أحرف على الأقل`;
  if (code === 'email_address_invalid' || /email address .* is invalid/i.test(msg)) return 'الإيميل غير صالح';
  if (code === 'over_request_rate_limit' || code === 'over_email_send_rate_limit' || /rate limit/i.test(msg)) return 'محاولات كثيرة، انتظر قليلاً ثم أعد المحاولة';
  if (code === 'email_not_confirmed') return 'الحساب بانتظار تأكيد الإيميل';
  if (/database error saving new user/i.test(msg)) return 'تعذّر إنشاء الحساب، تأكد من البيانات';
  if (/failed to fetch|network/i.test(msg)) return 'تعذّر الاتصال، تحقق من الإنترنت';
  return 'حدث خطأ غير متوقع، حاول مرة أخرى';
}
