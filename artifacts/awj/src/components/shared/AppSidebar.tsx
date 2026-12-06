import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { Link, useLocation, useSearch } from 'wouter';
import { useQuery } from '@tanstack/react-query';
import * as Drawer from '@radix-ui/react-dialog';
import {
  Award,
  Archive,
  Building2,
  FileCheck2,
  Gavel,
  ShieldCheck,
  ChevronDown,
  ClipboardCheck,
  Columns2,
  FileSpreadsheet,
  House,
  ListChecks,
  LogOut,
  Menu,
  Megaphone,
  Package,
  Plus,
  QrCode,
  RotateCcw,
  ScanLine,
  School,
  UserCheck,
  Users,
  X,
  Zap,
  type LucideIcon,
} from 'lucide-react';
import { useAuth } from '@/contexts/auth';
import { ROLE_LABELS, isActive, type UserRole } from '@/lib/auth';
import { fetchRadar, worstPerOwner } from '@/lib/radar';
import {
  RADAR_CLASS_KEY,
  fetchSchoolMembers,
  fetchTeacherClasses,
  fetchTeacherWork,
  isOfficialPublished,
  isPendingMember,
  onRadarClassChange,
  setRadarClass,
  schoolMembersKey,
  teacherClassesKey,
  teacherWorkKey,
  useWorkCounts,
} from '@/lib/nav-data';
import { fetchResubmissionRequests, resubmissionsKey } from '@/lib/resubmissions';
import { canVerify, fetchMySamples, fetchPendingAssignments, mySamplesKey, pendingAssignmentsKey } from '@/lib/iv';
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
  return path === '/t' || path.startsWith('/t/') || path.startsWith('/s/') || path === '/coordinator' || path.startsWith('/coordinator/') || (path.startsWith('/quality/') && !path.endsWith('/print')) || path === '/profile';
}

const ShellContext = createContext<{ openDrawer: () => void } | null>(null);
/** Non-null inside the sidebar layout (AppHeader then renders only the phone ☰ bar). */
export const useShell = () => useContext(ShellContext);

export function AppShell({ children }: { children: ReactNode }) {
  const { profile } = useAuth();
  const [location] = useLocation();
  const [search] = useSearch();
  const [drawer, setDrawer] = useState(false);
  const role = isActive(profile) ? profile!.role : null;

  // Navigating (back button, a link in the page) always closes the drawer.
  useEffect(() => setDrawer(false), [location, search]);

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
  active?: (path: string, search?: string) => boolean;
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
  const [search] = useSearch();
  const groups = useNavGroups(role);
  const { collapsed, toggleGroup } = useCollapsed();

  function go(item: NavLinkItem) {
    onSelect?.();
    if (`${location}${search}` !== item.href) navigate(item.href);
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
        {groups.map((g) => {
          const hasActive = g.items.some((i) => !('render' in i) && i.active?.(location, search));
          const open = hasActive || !collapsed.has(g.title);
          return (
            <div key={g.title} className="mt-3 first:mt-0">
              <button
                type="button"
                onClick={() => !hasActive && toggleGroup(g.title)}
                aria-expanded={open}
                aria-disabled={hasActive || undefined}
                data-testid={`nav-group-${g.title}`}
                className={cn(
                  'flex h-8 w-full items-center justify-between rounded-lg px-3 text-[11px] font-semibold tracking-wide text-muted-foreground/70',
                  !hasActive && 'hover:text-muted-foreground',
                )}
              >
                {g.title}
                <ChevronDown className={cn('h-3.5 w-3.5 transition-transform', !open && 'rotate-90')} />
              </button>
              {open && (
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
                          aria-current={item.active?.(location, search) ? 'page' : undefined}
                          className={navItemClass(!!item.active?.(location, search))}
                        >
                          <item.icon className="h-[18px] w-[18px] shrink-0" />
                          {item.label}
                          {item.count && <NavCount value={item.count.value} tone={item.count.tone} label={item.count.label} />}
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          );
        })}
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

/** Collapsed section titles, remembered per browser. The section of the current page always stays open. */
const COLLAPSED_KEY = 'awj.nav.collapsed';
function useCollapsed() {
  const [collapsed, setCollapsed] = useState<Set<string>>(() => {
    try {
      return new Set(JSON.parse(localStorage.getItem(COLLAPSED_KEY) ?? '[]') as string[]);
    } catch {
      return new Set();
    }
  });
  function toggleGroup(title: string) {
    setCollapsed((s) => {
      const n = new Set(s);
      if (n.has(title)) n.delete(title);
      else n.add(title);
      localStorage.setItem(COLLAPSED_KEY, JSON.stringify([...n]));
      return n;
    });
  }
  return { collapsed, toggleGroup };
}

const exact = (...paths: string[]) => (p: string) => paths.includes(p);

/**
 * One place per feature. Only features that exist today are listed.
 * Add when built (parts 3–4): teacher «الإعلانات», «القضايا», «سجل التعديلات»;
 * student «اعتراضاتي»; coordinator «القضايا», «الاعتراضات», «سجل التعديلات», «سياسات المدرسة».
 */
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
  useEffect(() => {
    if (!isTeacher || !classes.isSuccess) return;
    const saved = localStorage.getItem(RADAR_CLASS_KEY);
    const selected = list.find((c) => c.id === saved)?.id ?? list[0]?.id ?? null;
    setPicked(selected);
    if (selected !== saved) {
      if (selected) setRadarClass(selected);
      else localStorage.removeItem(RADAR_CLASS_KEY);
    }
  }, [classes.isSuccess, isTeacher, list]);
  const radarClass = list.find((c) => c.id === picked)?.id ?? list[0]?.id ?? null;
  const radar = useQuery({
    queryKey: ['radar', radarClass],
    enabled: isTeacher && !!radarClass,
    queryFn: () => fetchRadar(radarClass!),
    refetchInterval: 60_000,
  });
  const red = radar.data ? worstPerOwner(radar.data.rows).red : undefined;

  // Teacher: "waiting for grading" + "open similarity pairs" over all published official work.
  const work = useQuery({ queryKey: teacherWorkKey(profile?.id), enabled: isTeacher && !!profile?.id, queryFn: fetchTeacherWork, refetchInterval: 60_000 });
  const counts = useWorkCounts((work.data ?? []).filter(isOfficialPublished).map((w) => w.id), isTeacher);

  // Coordinator: pending approvals.
  const members = useQuery({
    queryKey: schoolMembersKey(school?.id),
    enabled: role === 'coordinator' && !!school?.id,
    queryFn: () => fetchSchoolMembers(school!.id),
    refetchInterval: 30_000,
  });
  const pending = members.data?.filter(isPendingMember).length;
  // Coordinator: resubmission requests waiting for a decision (same query as the page).
  const resub = useQuery({
    queryKey: resubmissionsKey(school?.id),
    enabled: role === 'coordinator' && !!school?.id,
    queryFn: fetchResubmissionRequests,
    refetchInterval: 60_000,
  });
  const resubPending = resub.data?.filter((r) => r.status === 'pending').length;

  // Internal verification (019): teacher-verifiers and the coordinator.
  const verifier = canVerify(profile);
  const ivPending = useQuery({ queryKey: pendingAssignmentsKey(school?.id), enabled: verifier && !!school?.id, queryFn: fetchPendingAssignments, refetchInterval: 60_000 });
  const ivMine = useQuery({ queryKey: mySamplesKey(profile?.id), enabled: verifier && !!profile?.id, queryFn: fetchMySamples, refetchInterval: 60_000 });
  const qualityItems: NavLinkItem[] = verifier
    ? [
        {
          key: 'iv-assignments',
          label: 'التحقق من الواجبات',
          icon: ShieldCheck,
          href: '/quality/assignments',
          active: (p) => p.startsWith('/quality/assignments'),
          count: { value: ivPending.data?.filter((a) => !a.own).length, tone: 'yellow', label: 'واجب' },
        },
        {
          key: 'iv-samples',
          label: 'عيناتي',
          icon: FileCheck2,
          href: '/quality/samples',
          active: (p) => p.startsWith('/quality/samples'),
          count: { value: ivMine.data?.filter((x) => x.status === 'open').length, tone: 'yellow', label: 'عينة' },
        },
      ]
    : [];

  if (role === 'teacher') {
    return [
      {
        title: 'العمل اليومي',
        items: [
          { key: 'home', label: 'الرئيسية', icon: House, href: '/t', active: exact('/t'), count: { value: red, tone: 'red', label: 'يحتاجونك' } },
          {
            key: 'grade',
            label: 'التصحيح السريع',
            icon: ClipboardCheck,
            href: '/t/grade',
            active: (p) => p === '/t/grade' || /^\/t\/assignments\/[^/]+\/grade$/.test(p),
            count: { value: counts.waitingTotal, tone: 'yellow', label: 'ينتظرون تصحيحك' },
          },
          { key: 'scan', label: 'امسح وسلّم', icon: QrCode, href: '/t/scan', active: (p) => p === '/t/scan' || /^\/t\/assignments\/[^/]+\/qr$/.test(p) },
          { key: 'activities', label: 'الأنشطة الصفية', icon: Zap, href: '/t/activities', active: (p) => p.startsWith('/t/activities') },
        ],
      },
      {
        title: 'الواجبات',
        items: [
          { key: 'all', label: 'كل الواجبات', icon: ListChecks, href: '/t/assignments', active: (p) => p === '/t/assignments' || /^\/t\/assignments\/[^/]+(\/edit)?$/.test(p) },
          { key: 'archived', label: 'الأرشيف', icon: Archive, href: '/t/archived', active: exact('/t/archived') },
          { key: 'announcements', label: 'إعلانات الصفوف', icon: Megaphone, href: '/t/announcements', active: (p) => p.startsWith('/t/announcements') },
          {
            key: 'new',
            // The dialog opens over the drawer; the drawer closes once a choice navigates.
            render: () =>
              list.length > 0 ? (
                <NewWorkButton
                  classes={list}
                  classId={radarClass}
                  renderTrigger={(open) => (
                    <button type="button" data-testid="nav-new" onClick={open} className={navItemClass(false)}>
                      <Plus className="h-[18px] w-[18px] shrink-0" />
                      مهمة جديدة
                    </button>
                  )}
                />
              ) : null,
          },
        ],
      },
      {
        title: 'الصفوف',
        items: [{ key: 'classes', label: 'صفوفي', icon: Users, href: '/t', section: 'my-classes', active: (p) => p.startsWith('/t/classes') }],
      },
      {
        title: 'المصداقية',
        items: [
          {
            key: 'similarity',
            label: 'التشابه',
            icon: Columns2,
            href: '/t/similarity',
            active: (p) => p === '/t/similarity' || /^\/t\/assignments\/[^/]+\/similarity$/.test(p),
            count: { value: counts.openPairsTotal, tone: 'red', label: 'تشابه مفتوح' },
          },
        ],
      },
      ...(qualityItems.length ? [{ title: 'الجودة', items: qualityItems }] : []),
      {
        title: 'التقارير',
        items: [
          { key: 'export', label: 'تصدير العلامات', icon: FileSpreadsheet, href: '/t/export', active: exact('/t/export') },
        ],
      },
    ];
  }

  if (role === 'student') {
    return [
      {
        title: 'دراستي',
        items: [
        { key: 'home', label: 'واجباتي', icon: House, href: '/s/join', active: (p) => p === '/s/join' || p.startsWith('/s/assignments') },
          { key: 'scan', label: 'امسح وسلّم', icon: ScanLine, href: '/s/scan', active: exact('/s/scan') },
          { key: 'results', label: 'نتائجي', icon: Award, href: '/s/results', active: exact('/s/results') },
          { key: 'notifications', render: (onSelect) => (profile ? <NotificationBell userId={profile.id} variant="item" onNavigate={onSelect} /> : null) },
          { key: 'classes', label: 'صفوفي', icon: Users, href: '/s/classes', active: exact('/s/classes') },
          { key: 'announcements', label: 'إعلانات الصفوف', icon: Megaphone, href: '/s/announcements', active: exact('/s/announcements') },
        ],
      },
    ];
  }

  return [
    {
      title: 'الإدارة',
      items: [
        { key: 'home', label: 'الرئيسية', icon: House, href: '/coordinator', active: exact('/coordinator') },
          { key: 'announcements', label: 'إعلانات الصفوف', icon: Megaphone, href: '/t/announcements', active: (p) => p.startsWith('/t/announcements') },
        { key: 'users', label: 'المستخدمون', icon: Users, href: '/coordinator/users', section: 'users', active: (p, s = '') => p === '/coordinator/users' && !new URLSearchParams(s).has('section') },
        { key: 'pending', label: 'بانتظار الاعتماد', icon: UserCheck, href: '/coordinator/users?section=pending', section: 'pending', active: (p, s = '') => p === '/coordinator/users' && new URLSearchParams(s).get('section') === 'pending', count: { value: pending, tone: 'yellow', label: 'طلب' } },
      ],
    },
    {
      title: 'الجودة',
      items: [
        ...qualityItems,
        { key: 'iv-distribute', label: 'توزيع العينات', icon: Package, href: '/coordinator/samples', active: exact('/coordinator/samples') },
        {
          key: 'resubmissions',
          label: 'الموافقة على إعادة التسليم',
          icon: RotateCcw,
          href: '/coordinator/resubmissions',
          active: exact('/coordinator/resubmissions'),
          count: { value: resubPending, tone: 'yellow', label: 'طلب' },
        },
        { key: 'issues', label: 'القضايا', icon: Gavel, href: '/coordinator/issues', active: exact('/coordinator/issues') },
      ],
    },
    {
      title: 'الإعداد',
        items: [{ key: 'school', label: 'بيانات المدرسة وكودها', icon: Building2, href: '/coordinator/users?section=school-code', section: 'school-code', active: (p, s = '') => p === '/coordinator/users' && new URLSearchParams(s).get('section') === 'school-code' }],
    },
  ];
}
