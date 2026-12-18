import { lazy, Suspense } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider, BrandingProvider, RefDataProvider, ToastProvider, useAuth, useRefData } from './state/AppState.jsx';
import { Spinner } from './components/ui.jsx';
import { BrandLoader } from './components/BrandMark.jsx';
import Layout from './components/Layout.jsx';
import Login, { CannotReachServer, ForcePasswordChange } from './pages/Login.jsx';
import Dashboard from './pages/Dashboard.jsx';
import Home from './pages/Home.jsx';
import MyWorkspace from './pages/MyWorkspace.jsx';
import WorkspaceList from './pages/WorkspaceList.jsx';
import Applications, { ApplicationDetail } from './pages/Applications.jsx';
import Meetings from './pages/Meetings.jsx';
import Board from './pages/Board.jsx';
import Projects from './pages/Projects.jsx';
import Todos from './pages/Todos.jsx';
import ProjectDetail from './pages/ProjectDetail.jsx';
import MyTasks from './pages/MyTasks.jsx';
import TeamWork from './pages/TeamWork.jsx';
import PersonWork from './pages/PersonWork.jsx';
import ManagersWork from './pages/ManagersWork.jsx';
import Review from './pages/Review.jsx';
import Team from './pages/Team.jsx';
import BlackMarks from './pages/BlackMarks.jsx';
import Settings from './pages/Settings.jsx';
import Notes from './pages/Notes.jsx';
import FeatureRequests from './pages/FeatureRequests.jsx';
import Recognition from './pages/Recognition.jsx';
import Performance from './pages/Performance.jsx';
import Goals from './pages/Goals.jsx';
import ObjectiveDetail from './pages/ObjectiveDetail.jsx';
import Pipeline from './pages/Pipeline.jsx';
import AccountDetail from './pages/AccountDetail.jsx';
import Attendance from './pages/Attendance.jsx';
import Payroll from './pages/Payroll.jsx';
import Standup from './pages/Standup.jsx';
// email marketing loads only for the people who open it
const Marketing = lazy(() => import('./pages/Marketing.jsx'));
const MarketingCampaign = lazy(() => import('./pages/MarketingCampaign.jsx'));
const MarketingAutomation = lazy(() => import('./pages/MarketingAutomation.jsx'));
const Sales = lazy(() => import('./pages/Sales.jsx'));
const SalesLead = lazy(() => import('./pages/SalesLead.jsx'));
const ShareRecording = lazy(() => import('./pages/ShareRecording.jsx'));
const ShareChat = lazy(() => import('./pages/ShareChat.jsx'));
const PhoneSetup = lazy(() => import('./pages/PhoneSetup.jsx'));
// the company library: /library, /library/s/:spaceId, /library/s/:spaceId/f/:folderId, /library/d/:id
const Library = lazy(() => import('./pages/library/Library.jsx'));
import { AttendanceProvider } from './state/attendance.jsx';
import { CallSessionProvider } from './components/sales/PhoneCall.jsx';

function Protected({ permission, children }) {
  const { can } = useAuth();
  if (permission && !can(permission)) return <Navigate to="/" replace />;
  return children;
}

function Shell() {
  const { ready } = useRefData();
  if (!ready) return <BrandLoader label="Loading your workspace" />;

  return (
    <CallSessionProvider>
    <Layout>
      <Routes>
        <Route path="/" element={<Home />} />
        {/* today's company overview, at its own address whatever the home is */}
        <Route path="/overview" element={<Dashboard />} />
        <Route path="/workspace" element={<MyWorkspace />} />
        <Route path="/workspace/:list" element={<WorkspaceList />} />
        <Route path="/meetings" element={<Meetings />} />
        <Route
          path="/applications"
          element={
            <Protected permission="crm.view">
              <Applications />
            </Protected>
          }
        />
        <Route
          path="/applications/:id"
          element={
            <Protected permission="crm.view">
              <ApplicationDetail />
            </Protected>
          }
        />
        <Route path="/board" element={<Board />} />
        <Route path="/todos" element={<Todos />} />
        <Route path="/projects" element={<Projects />} />
        <Route path="/projects/:id" element={<ProjectDetail />} />
        <Route path="/my-tasks" element={<MyTasks />} />
        {/* Team tasks and Managers: open to everyone; each page asks the server what the viewer may use */}
        <Route path="/my-tasks/team" element={<TeamWork />} />
        <Route path="/my-tasks/team/:userId" element={<PersonWork />} />
        <Route path="/my-tasks/managers" element={<ManagersWork />} />
        <Route path="/review" element={<Review />} />
        <Route
          path="/team"
          element={
            <Protected permission="user.view">
              <Team />
            </Protected>
          }
        />
        <Route
          path="/black-marks"
          element={
            <Protected permission="blackmark.view">
              <BlackMarks />
            </Protected>
          }
        />
        <Route
          path="/notes"
          element={
            <Protected permission="note.use">
              <Notes />
            </Protected>
          }
        />
        <Route
          path="/goals"
          element={
            <Protected permission="okr.view">
              <Goals />
            </Protected>
          }
        />
        <Route
          path="/goals/:id"
          element={
            <Protected permission="okr.view">
              <ObjectiveDetail />
            </Protected>
          }
        />
        <Route
          path="/sales"
          element={
            <Protected permission="crm.view">
              <Suspense fallback={<Spinner label="Opening the sales CRM" />}><Sales /></Suspense>
            </Protected>
          }
        />
        <Route
          path="/sales/leads/:id"
          element={
            <Protected permission="crm.view">
              <Suspense fallback={<Spinner label="Opening the lead" />}><SalesLead /></Suspense>
            </Protected>
          }
        />
        <Route
          path="/sales/share-recording"
          element={
            <Protected permission="crm.activity.log">
              <Suspense fallback={<Spinner label="Opening the shared recording" />}><ShareRecording /></Suspense>
            </Protected>
          }
        />
        <Route
          path="/sales/share-chat"
          element={
            <Protected permission="crm.activity.log">
              <Suspense fallback={<Spinner label="Opening the shared chat" />}><ShareChat /></Suspense>
            </Protected>
          }
        />
        <Route
          path="/phone-setup"
          element={
            <Protected permission="crm.view">
              <Suspense fallback={<Spinner label="Opening phone setup" />}><PhoneSetup /></Suspense>
            </Protected>
          }
        />
        <Route
          path="/pipeline"
          element={
            <Protected permission="crm.view">
              <Pipeline />
            </Protected>
          }
        />
        <Route
          path="/accounts/:id"
          element={
            <Protected permission="crm.view">
              <AccountDetail />
            </Protected>
          }
        />
        <Route path="/attendance" element={<Attendance />} />
        <Route path="/standup" element={<Standup />} />
        <Route
          path="/payroll"
          element={
            <Protected permission="payroll.view">
              <Payroll />
            </Protected>
          }
        />
        <Route
          path="/marketing"
          element={
            <Protected permission="marketing.view">
              <Suspense fallback={<Spinner label="Opening email marketing" />}><Marketing /></Suspense>
            </Protected>
          }
        />
        <Route
          path="/marketing/campaigns/:id"
          element={
            <Protected permission="marketing.view">
              <Suspense fallback={<Spinner label="Opening email marketing" />}><MarketingCampaign /></Suspense>
            </Protected>
          }
        />
        <Route
          path="/marketing/automations/:id"
          element={
            <Protected permission="marketing.view">
              <Suspense fallback={<Spinner label="Opening email marketing" />}><MarketingAutomation /></Suspense>
            </Protected>
          }
        />
        <Route
          path="/library/*"
          element={
            <Protected permission="library.view">
              <Suspense fallback={<Spinner label="Opening the library" />}><Library /></Suspense>
            </Protected>
          }
        />
        <Route path="/recognition" element={<Recognition />} />
        <Route path="/performance" element={<Performance />} />
        <Route path="/performance/:userId" element={<Performance />} />
        <Route
          path="/feature-requests"
          element={
            <Protected permission="feature.request">
              <FeatureRequests />
            </Protected>
          }
        />
        <Route path="/settings" element={<Settings />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Layout>
    </CallSessionProvider>
  );
}

function Gate() {
  const { user, loading, bootError } = useAuth();
  if (loading) return <BrandLoader label="Signing you in" />;
  if (!user && bootError) return <CannotReachServer />;
  if (!user) return <Login />;
  if (user.must_change_password) return <ForcePasswordChange />;
  return (
    <RefDataProvider>
      <AttendanceProvider>
        <Shell />
      </AttendanceProvider>
    </RefDataProvider>
  );
}

export default function App() {
  return (
    <ToastProvider>
      <AuthProvider>
        <BrandingProvider>
          <Gate />
        </BrandingProvider>
      </AuthProvider>
    </ToastProvider>
  );
}
