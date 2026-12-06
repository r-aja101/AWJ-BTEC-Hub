import { Suspense, lazy, type ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ErrorBoundary } from '@/components/error-boundary';
import { Toaster } from '@/components/ui/toaster';
import { TooltipProvider } from '@/components/ui/tooltip';
import { AuthProvider } from '@/contexts/auth';
import { GuestOnly, RequireUser } from '@/components/auth/RouteGuards';
import { FullPageSpinner } from '@/components/auth/AuthStates';
import NotFound from '@/pages/not-found';
import Landing from '@/pages/landing';
import Login from '@/pages/login';
import Signup from '@/pages/signup';
import { AppShell } from '@/components/shared/AppSidebar';

// Signed-in pages load on demand: guests (landing / login / signup) never download them.
const WaitingHome = lazy(() => import('@/pages/waiting-home'));
const CoordinatorDashboard = lazy(() => import('@/pages/coordinator-dashboard'));
const CoordinatorUsers = lazy(() => import('@/pages/coordinator'));
const TeacherHome = lazy(() => import('@/pages/teacher-home'));
const StudentJoin = lazy(() => import('@/pages/student-join'));
const StudentClasses = lazy(() => import('@/pages/student-classes'));
const TeacherClass = lazy(() => import('@/pages/teacher-class'));
const AssignmentEditor = lazy(() => import('@/pages/assignment-editor'));
const AssignmentPage = lazy(() => import('@/pages/assignment-view'));
const GradePage = lazy(() => import('@/pages/grade'));
const QrPrint = lazy(() => import('@/pages/qr-print'));
const SimilarityPage = lazy(() => import('@/pages/similarity'));
const QrSubmit = lazy(() => import('@/pages/qr-submit'));
const ActivityPage = lazy(() => import('@/pages/activity'));
const StudentAssignment = lazy(() => import('@/pages/student-assignment'));
const ProfilePage = lazy(() => import('@/pages/profile'));
const TeacherWork = lazy(() => import('@/pages/teacher-work'));
const StudentResults = lazy(() => import('@/pages/student-results'));
const StudentScan = lazy(() => import('@/pages/student-scan'));
const CoordinatorResubmissions = lazy(() => import('@/pages/coordinator-resubmissions'));
const CoordinatorSamples = lazy(() => import('@/pages/coordinator-samples'));
const CoordinatorIssues = lazy(() => import('@/pages/coordinator-issues'));
const IvAssignments = lazy(() => import('@/pages/iv-assignments'));
const IvAssignmentPage = lazy(() => import('@/pages/iv-assignment'));
const IvSamples = lazy(() => import('@/pages/iv-samples'));
const IvSamplePage = lazy(() => import('@/pages/iv-sample'));
const IvSamplePrint = lazy(() => import('@/pages/iv-sample-print'));
const TeacherArchived = lazy(() => import('@/pages/teacher-archived'));
const TeacherAnnouncements = lazy(() => import('@/pages/teacher-announcements'));
const TeacherAnnouncement = lazy(() => import('@/pages/teacher-announcement'));
const StudentAnnouncements = lazy(() => import('@/pages/student-announcements'));
import {
  Route,
  Switch,
  useLocation,
  Router as WouterRouter,
} from 'wouter';

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: true } },
});

function Router() {
  return (
    <RoutedErrorBoundary>
      <Suspense fallback={<FullPageSpinner />}>
      <Switch>
        <Route path="/">
          <GuestOnly><Landing /></GuestOnly>
        </Route>
        <Route path="/login">
          <GuestOnly><Login /></GuestOnly>
        </Route>
        <Route path="/signup">
          <GuestOnly><Signup /></GuestOnly>
        </Route>
        <Route path="/signup/school">
          <GuestOnly><Signup mode="school" /></GuestOnly>
        </Route>
        <Route path="/home">
          <RequireUser><WaitingHome /></RequireUser>
        </Route>
        <Route path="/profile">
          <RequireUser><ProfilePage /></RequireUser>
        </Route>
        <Route path="/coordinator">
          <RequireUser roles={['coordinator']}><CoordinatorDashboard /></RequireUser>
        </Route>
        <Route path="/coordinator/users">
          <RequireUser roles={['coordinator']}><CoordinatorUsers /></RequireUser>
        </Route>
        <Route path="/coordinator/resubmissions">
          <RequireUser roles={['coordinator']}><CoordinatorResubmissions /></RequireUser>
        </Route>
        <Route path="/coordinator/samples">
          <RequireUser roles={['coordinator']}><CoordinatorSamples /></RequireUser>
        </Route>
        <Route path="/coordinator/issues">
          <RequireUser roles={['coordinator']}><CoordinatorIssues /></RequireUser>
        </Route>
        {/* Internal verification (019): teacher-verifiers + coordinator; the DB answers AWJ_FORBIDDEN to others. */}
        <Route path="/quality/assignments">
          <RequireUser roles={['teacher', 'coordinator']}><IvAssignments /></RequireUser>
        </Route>
        <Route path="/quality/assignments/:id">
          <RequireUser roles={['teacher', 'coordinator']}><IvAssignmentPage /></RequireUser>
        </Route>
        <Route path="/quality/samples">
          <RequireUser roles={['teacher', 'coordinator']}><IvSamples /></RequireUser>
        </Route>
        <Route path="/quality/samples/:id/print">
          <RequireUser roles={['teacher', 'coordinator']}><IvSamplePrint /></RequireUser>
        </Route>
        <Route path="/quality/samples/:id">
          <RequireUser roles={['teacher', 'coordinator']}><IvSamplePage /></RequireUser>
        </Route>
        <Route path="/t">
          <RequireUser roles={['teacher']}><TeacherHome /></RequireUser>
        </Route>
        <Route path="/t/classes/:id">
          <RequireUser roles={['teacher']}><TeacherClass /></RequireUser>
        </Route>
        {/* Sidebar destinations (pick an assignment, then the existing page does the work) */}
        <Route path="/t/assignments">
          <RequireUser roles={['teacher']}><TeacherWork mode="all" /></RequireUser>
        </Route>
        <Route path="/t/archived">
          <RequireUser roles={['teacher']}><TeacherArchived /></RequireUser>
        </Route>
        <Route path="/t/announcements">
          <RequireUser roles={['teacher', 'coordinator']}><TeacherAnnouncements /></RequireUser>
        </Route>
        <Route path="/t/announcements/:id">
          <RequireUser roles={['teacher', 'coordinator']}><TeacherAnnouncement /></RequireUser>
        </Route>
        <Route path="/t/activities">
          <RequireUser roles={['teacher']}><TeacherWork mode="activities" /></RequireUser>
        </Route>
        <Route path="/t/grade">
          <RequireUser roles={['teacher']}><TeacherWork mode="grade" /></RequireUser>
        </Route>
        <Route path="/t/scan">
          <RequireUser roles={['teacher']}><TeacherWork mode="scan" /></RequireUser>
        </Route>
        <Route path="/t/similarity">
          <RequireUser roles={['teacher']}><TeacherWork mode="similarity" /></RequireUser>
        </Route>
        <Route path="/t/export">
          <RequireUser roles={['teacher']}><TeacherWork mode="export" /></RequireUser>
        </Route>
        <Route path="/s/results">
          <RequireUser roles={['student']}><StudentResults /></RequireUser>
        </Route>
        <Route path="/s/announcements">
          <RequireUser roles={['student']}><StudentAnnouncements /></RequireUser>
        </Route>
        <Route path="/s/classes">
          <RequireUser roles={['student']}><StudentClasses /></RequireUser>
        </Route>
        <Route path="/s/scan">
          <RequireUser roles={['student']}><StudentScan /></RequireUser>
        </Route>
        <Route path="/t/assignments/new">
          <RequireUser roles={['teacher']}><AssignmentEditor /></RequireUser>
        </Route>
        <Route path="/t/assignments/:id/edit">
          <RequireUser roles={['teacher']}><AssignmentEditor /></RequireUser>
        </Route>
        <Route path="/t/assignments/:id/grade">
          <RequireUser roles={['teacher']}><GradePage /></RequireUser>
        </Route>
        <Route path="/t/assignments/:id/similarity">
          <RequireUser roles={['teacher']}><SimilarityPage /></RequireUser>
        </Route>
        <Route path="/t/assignments/:id/qr">
          <RequireUser roles={['teacher']}><QrPrint /></RequireUser>
        </Route>
        <Route path="/t/assignments/:id">
          <RequireUser roles={['teacher']}><AssignmentPage /></RequireUser>
        </Route>
        <Route path="/t/activities/:id">
          <RequireUser roles={['teacher']}><ActivityPage /></RequireUser>
        </Route>
        <Route path="/s/assignments/:id">
          <RequireUser roles={['student']}><StudentAssignment /></RequireUser>
        </Route>
        <Route path="/q/:token">
          <RequireUser><QrSubmit /></RequireUser>
        </Route>
        <Route path="/s/join">
          <RequireUser roles={['student']}><StudentJoin /></RequireUser>
        </Route>
        <Route component={NotFound} />
      </Switch>
      </Suspense>
    </RoutedErrorBoundary>
  );
}

function RoutedErrorBoundary({ children }: { children: ReactNode }) {
  const [location] = useLocation();
  return <ErrorBoundary resetKey={location}>{children}</ErrorBoundary>;
}

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <TooltipProvider>
          <WouterRouter base={import.meta.env.BASE_URL.replace(/\/$/, '')}>
            <AppShell>
              <Router />
            </AppShell>
          </WouterRouter>
          <Toaster />
        </TooltipProvider>
      </AuthProvider>
    </QueryClientProvider>
  );
}

export default App;
