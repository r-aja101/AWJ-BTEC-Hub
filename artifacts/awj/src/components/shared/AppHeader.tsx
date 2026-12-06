import { LogOut } from 'lucide-react';
import { Link } from 'wouter';
import { useAuth } from '@/contexts/auth';
import { ROLE_LABELS, isActive } from '@/lib/auth';
import { NotificationBell } from './NotificationBell';
import { AppLogo } from './AppLogo';
import { MobileTopBar, useShell } from './AppSidebar';

/** Top bar for signed-in pages: logo, who you are (opens "ملفي"), sign out. */
export function AppHeader() {
  const { profile, school, signOut } = useAuth();
  // Inside the sidebar layout the sidebar carries logo/name/sign-out; phones get the ☰ bar.
  if (useShell()) return <MobileTopBar />;
  return (
    <header className="flex items-center justify-between gap-4">
      <Link href="/" aria-label="الرئيسية">
        <AppLogo size="sm" />
      </Link>
      <div className="flex min-w-0 items-center gap-2 sm:gap-3">
        {profile && isActive(profile) && profile.role === 'student' && <NotificationBell userId={profile.id} />}
        {profile && (
          <Link
            href="/profile"
            data-testid="link-profile"
            aria-label="ملفي"
            title="ملفي"
            className="min-w-0 max-w-[11rem] rounded-xl px-2 py-1 text-left leading-tight transition-colors hover:bg-card sm:max-w-xs"
            dir="rtl"
          >
            <div data-testid="text-user-name" className="truncate text-sm font-medium">
              {profile.full_name}
            </div>
            <div data-testid="text-user-role" className="truncate text-xs text-muted-foreground">
              {[profile.role && profile.approval === 'approved' ? ROLE_LABELS[profile.role] : null, school?.name]
                .filter(Boolean)
                .join(' · ')}
            </div>
          </Link>
        )}
        <button
          type="button"
          onClick={() => signOut()}
          data-testid="button-signout"
          aria-label="تسجيل الخروج"
          title="تسجيل الخروج"
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-border text-muted-foreground transition-colors hover:border-status-red-border hover:text-status-red"
        >
          <LogOut className="h-4 w-4 -scale-x-100" />
        </button>
      </div>
    </header>
  );
}
