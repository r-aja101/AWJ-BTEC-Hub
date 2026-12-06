import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { Link, useLocation } from 'wouter';
import { useQuery } from '@tanstack/react-query';
import * as Drawer from '@radix-ui/react-dialog';
import { House, LogOut, Menu, Plus, School, UserCheck, Users, X, type LucideIcon } from 'lucide-react';
import { useAuth } from '@/contexts/auth';
import { ROLE_LABELS, isActive, type UserRole } from '@/lib/auth';
import { fetchRadar, worstPerOwner } from '@/lib/radar';
import {
  RADAR_CLASS_KEY,
  fetchSchoolMembers,
  fetchTeacherClasses,
  isPendingMember,
  onRadarClassChange,
  schoolMembersKey,
  teacherClassesKey,
} from '@/lib/nav-data';
import { cn } from '@/lib/utils';
import { NewWorkButton } from '@/components/activity/NewWorkDialog';
import { AppLogo } from './AppLogo';
import { DemoBanner } from './DemoBanner';
import { NotificationBell } from './NotificationBell';
import { NavCount, navItemClass } from './kit';

/**
 * Signed-in layout: a right-hand sidebar (RTL) on desktop, a ☰ drawer on phones.
 * Only for approved users on their role pages + "ملفي"; guests, /q, /home and login pages have none.
 */

const PANEL_LABEL: Record<UserRole, string> = { teacher: 'لوحة الأستاذ', student: 'لوحة الطالب', coordinator: 'لوحة المدير' };

function hasSidebar(path: string) {
  return path === '/t' || path.startsWith('/t/') || path.startsWith('/s/') || path === '/coordinator' || path === '/profile';
}

const ShellContext = createContext<{ openDrawer: () => void } | null>(null);
/** Non-null inside the sidebar layout (AppHeader then renders only the phone ☰ bar). */
export const useShell = () => useContext(ShellContext);

export function AppShell({ children }: { children: ReactNode }) {
  const { profile } = useAuth();
  const [location] = useLocation();
  const [drawer, setDrawer] = useState(false);
  const role = isActive(profile) ? profile!.role : null;

  // Navigating (back button, a link in the page) always closes the drawer.
  useEffect(() => setDrawer(false), [location]);

  if (!role || !hasSidebar(location)) {
    return (
      <>
        <DemoBanner />
        {children}
      </>
    );
  }

  return (
    <ShellContext.Provider value={{ openDrawer: () => setDrawer(true) }}>
      <aside
        data-testid="sidebar"
        aria-label="القائمة الرئيسية"
        className="no-print fixed inset-y-0 start-0 z-30 hidden w-64 border-e border-border bg-[hsl(240_32%_4%)] lg:flex"
      >
        <SidebarBody role={role} />
      </aside>

      <Drawer.Root open={drawer} onOpenChange={setDrawer}>
        <Drawer.Portal>
          <Drawer.Overlay className="fixed inset-0 z-50 bg-black/70 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:animate-in data-[state=open]:fade-in-0 lg:hidden" />
          <Drawer.Content
            dir="rtl"
            aria-describedby={undefined}
            data-testid="sidebar-drawer"
            className="fixed inset-y-0 start-0 z-50 flex w-72 max-w-[85vw] border-e border-border bg-[hsl(240_32%_4%)] shadow-2xl duration-300 data-[state=closed]:animate-out data-[state=closed]:slide-out-to-right data-[state=open]:animate-in data-[state=open]:slide-in-from-right lg:hidden"
          >
            <Drawer.Title className="sr-only">القائمة الرئيسية</Drawer.Title>
            <Drawer.Close
              aria-label="إغلاق القائمة"
              data-testid="button-close-drawer"
              className="absolute end-2 top-3 flex h-10 w-10 items-center justify-center rounded-xl text-muted-foreground hover:bg-white/5 hover:text-foreground"
            >
              <X className="h-5 w-5" />
            </Drawer.Close>
            <SidebarBody role={role} onSelect={() => setDrawer(false)} />
          </Drawer.Content>
        </Drawer.Portal>
      </Drawer.Root>

      <div className="lg:ps-64">
        <DemoBanner />
        {children}
      </div>
    </ShellContext.Provider>
  );
}

/** The phone bar shown at the top of each page (replaces AppHeader inside the layout). */
export function MobileTopBar() {
  const shell = useShell();
  const { profile } = useAuth();
  return (
    <header className="no-print flex items-center justify-between gap-3 lg:hidden">
      <button
        type="button"
        onClick={shell?.openDrawer}
        data-testid="button-open-drawer"
        aria-label="فتح القائمة"
        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-border text-foreground transition-colors hover:border-primary/60"
      >
        <Menu className="h-5 w-5" />
      </button>
      <AppLogo size="sm" />
      {profile?.role === 'student' ? <NotificationBell userId={profile.id} /> : <span className="w-11" aria-hidden />}
    </header>
  );
}

interface NavLinkItem {
  key: string;
  label: string;
  icon: LucideIcon;
  href: string;
  /** Scroll to this element id on the page after navigating. */
  section?: string;
  active?: (path: string) => boolean;
  count?: { value: number | undefined; tone?: 'red' | 'yellow' | 'primary'; label: string };
}
type NavEntry = NavLinkItem | { key: string; render: (onSelect?: () => void) => ReactNode };
interface NavGroup {
  title: string;
  items: NavEntry[];
}

function SidebarBody({ role, onSelect }: { role: UserRole; onSelect?: () => void }) {
  const { profile, school, signOut } = useAuth();
  const [location, navigate] = useLocation();
  const groups = useNavGroups(role);

  function go(item: NavLinkItem) {
    onSelect?.();
    if (location !== item.href) navigate(item.href);
    if (!item.section) {
      window.scrollTo({ top: 0 });
      return;
    }
    // The target may only exist once the page has loaded: try for ~2 seconds.
    let tries = 0;
    const timer = window.setInterval(() => {
      const el = document.getElementById(item.section!);
      if (el || ++tries > 40) {
        window.clearInterval(timer);
        el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    }, 50);
  }

  return (
    <div className="flex min-h-0 w-full flex-col">
      <div className="px-5 pb-4 pt-6">
        <Link href={role === 'teacher' ? '/t' : role === 'student' ? '/s/join' : '/coordinator'} onClick={onSelect} aria-label="الرئيسية">
          <AppLogo size="sm" />
        </Link>
        {school?.name && (
          <div data-testid="sidebar-school" className="mt-4 flex items-center gap-1.5 truncate text-sm font-medium">
            <School className="h-4 w-4 shrink-0 text-muted-foreground" />
            <span className="truncate">{school.name}</span>
          </div>
        )}
        <div data-testid="sidebar-panel" className="mt-0.5 text-xs text-muted-foreground">{PANEL_LABEL[role]}</div>
      </div>

      <nav className="min-h-0 flex-1 overflow-y-auto px-3 pb-4">
        {groups.map((g) => (
          <div key={g.title} className="mt-4 first:mt-0">
            <div className="px-3 pb-1.5 text-[11px] font-semibold tracking-wide text-muted-foreground/70">{g.title}</div>
            <ul className="flex flex-col gap-0.5">
              {g.items.map((item) => (
                <li key={item.key}>
                  {'render' in item ? (
                    item.render(onSelect)
                  ) : (
                    <button
                      type="button"
                      onClick={() => go(item)}
                      data-testid={`nav-${item.key}`}
                      aria-current={item.active?.(location) ? 'page' : undefined}
                      className={navItemClass(!!item.active?.(location))}
                    >
                      <item.icon className="h-[18px] w-[18px] shrink-0" />
                      {item.label}
                      {item.count && <NavCount value={item.count.value} tone={item.count.tone} label={item.count.label} />}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </nav>

      <div className="border-t border-border p-3">
        <div className="flex items-center gap-2">
          <Link
            href="/profile"
            onClick={onSelect}
            data-testid="sidebar-profile"
            title="ملفي"
            className={cn('min-w-0 flex-1 rounded-xl px-3 py-2 leading-tight transition-colors', location === '/profile' ? 'bg-primary/20' : 'hover:bg-white/5')}
          >
            <div className="truncate text-sm font-medium">{profile?.full_name}</div>
            <div className="truncate text-xs text-muted-foreground">{profile?.role ? ROLE_LABELS[profile.role] : ''} · ملفي</div>
          </Link>
          <button
            type="button"
            onClick={() => signOut()}
            data-testid="sidebar-signout"
            aria-label="تسجيل الخروج"
            title="تسجيل الخروج"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-border text-muted-foreground transition-colors hover:border-status-red-border hover:text-status-red"
          >
            <LogOut className="h-4 w-4 -scale-x-100" />
          </button>
        </div>
      </div>
    </div>
  );
}

/** Only pages that exist today. Counters reuse the pages' own queries (same keys). */
function useNavGroups(role: UserRole): NavGroup[] {
  const { profile, school } = useAuth();
  const isTeacher = role === 'teacher';

  // Teacher: classes + the radar of the class picked on /t → red ("يحتاجونك") count.
  const classes = useQuery({
    queryKey: teacherClassesKey(profile?.id),
    enabled: isTeacher && !!profile?.id,
    queryFn: () => fetchTeacherClasses(profile!.id),
  });
  const [picked, setPicked] = useState(() => localStorage.getItem(RADAR_CLASS_KEY));
  useEffect(() => onRadarClassChange(() => setPicked(localStorage.getItem(RADAR_CLASS_KEY))), []);
  const list = classes.data ?? [];
  const radarClass = list.find((c) => c.id === picked)?.id ?? list[0]?.id ?? null;
  const radar = useQuery({
    queryKey: ['radar', radarClass],
    enabled: isTeacher && !!radarClass,
    queryFn: () => fetchRadar(radarClass!),
    refetchInterval: 60_000,
  });
  const red = radar.data ? worstPerOwner(radar.data.rows).red : undefined;

  // Coordinator: pending approvals.
  const members = useQuery({
    queryKey: schoolMembersKey(school?.id),
    enabled: role === 'coordinator' && !!school?.id,
    queryFn: () => fetchSchoolMembers(school!.id),
    refetchInterval: 30_000,
  });
  const pending = members.data?.filter(isPendingMember).length;

  if (role === 'teacher') {
    return [
      {
        title: 'العمل اليومي',
        items: [
          {
            key: 'home',
            label: 'الرئيسية',
            icon: House,
            href: '/t',
            active: (p) => p === '/t' || p.startsWith('/t/assignments') || p.startsWith('/t/activities'),
            count: { value: red, tone: 'red', label: 'يحتاجونك' },
          },
        ],
      },
      {
        title: 'الإعداد',
        items: [
          { key: 'classes', label: 'صفوفي', icon: Users, href: '/t', section: 'my-classes', active: (p) => p.startsWith('/t/classes') },
          {
            key: 'new',
            // The dialog opens over the drawer; the drawer closes once a choice navigates.
            render: () =>
              list.length > 0 ? (
                <NewWorkButton
                  classes={list}
                  classId={radarClass}
                  renderTrigger={(open) => (
                    <button
                      type="button"
                      data-testid="nav-new"
                      onClick={open}
                      className={navItemClass(false)}
                    >
                      <Plus className="h-[18px] w-[18px] shrink-0" />
                      جديد
                    </button>
                  )}
                />
              ) : null,
          },
        ],
      },
    ];
  }

  if (role === 'student') {
    return [
      {
        title: 'دراستي',
        items: [
          { key: 'home', label: 'الرئيسية', icon: House, href: '/s/join', active: (p) => p === '/s/join' || p.startsWith('/s/assignments') },
          { key: 'notifications', render: (onSelect) => (profile ? <NotificationBell userId={profile.id} variant="item" onNavigate={onSelect} /> : null) },
          { key: 'classes', label: 'صفوفي', icon: Users, href: '/s/join', section: 'my-classes' },
        ],
      },
    ];
  }

  return [
    {
      title: 'الإدارة',
      items: [
        { key: 'home', label: 'الرئيسية', icon: House, href: '/coordinator', active: (p) => p === '/coordinator' },
        { key: 'pending', label: 'بانتظار الاعتماد', icon: UserCheck, href: '/coordinator', section: 'pending', count: { value: pending, tone: 'yellow', label: 'طلب' } },
        { key: 'users', label: 'المستخدمون', icon: Users, href: '/coordinator', section: 'users' },
      ],
    },
  ];
}
