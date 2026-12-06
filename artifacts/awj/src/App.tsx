import { type ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ErrorBoundary } from '@/components/error-boundary';
import { Toaster } from '@/components/ui/toaster';
import { TooltipProvider } from '@/components/ui/tooltip';
import { AuthProvider } from '@/contexts/auth';
import { GuestOnly, RequireUser } from '@/components/auth/RouteGuards';
import NotFound from '@/pages/not-found';
import Landing from '@/pages/landing';
import Login from '@/pages/login';
import Signup from '@/pages/signup';
import WaitingHome from '@/pages/waiting-home';
import CoordinatorHome from '@/pages/coordinator';
import TeacherHome from '@/pages/teacher-home';
import StudentJoin from '@/pages/student-join';
import TeacherClass from '@/pages/teacher-class';
import AssignmentEditor from '@/pages/assignment-editor';
import AssignmentPage from '@/pages/assignment-view';
import GradePage from '@/pages/grade';
import QrPrint from '@/pages/qr-print';
import SimilarityPage from '@/pages/similarity';
import QrSubmit from '@/pages/qr-submit';
import ActivityPage from '@/pages/activity';
import StudentAssignment from '@/pages/student-assignment';
import ProfilePage from '@/pages/profile';
import { DemoBanner } from '@/components/shared/DemoBanner';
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
          <RequireUser roles={['coordinator']}><CoordinatorHome /></RequireUser>
        </Route>
        <Route path="/t">
          <RequireUser roles={['teacher']}><TeacherHome /></RequireUser>
        </Route>
        <Route path="/t/classes/:id">
          <RequireUser roles={['teacher']}><TeacherClass /></RequireUser>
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
            <DemoBanner />
            <Router />
          </WouterRouter>
          <Toaster />
        </TooltipProvider>
      </AuthProvider>
    </QueryClientProvider>
  );
}

export default App;
