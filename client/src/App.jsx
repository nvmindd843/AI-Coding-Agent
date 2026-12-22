import { useState } from 'react';
import { Routes, Route, NavLink, Link, useLocation } from 'react-router-dom';
import { useAuth } from './auth.jsx';
import { useTheme, THEMES } from './theme.jsx';
import AuthPage from './pages/AuthPage.jsx';
import Dashboard from './pages/Dashboard.jsx';
import Practice from './pages/Practice.jsx';
import Learn from './pages/Learn.jsx';
import Classes from './pages/Classes.jsx';
import ClassDashboard from './pages/ClassDashboard.jsx';
import ClassStudent from './pages/ClassStudent.jsx';
import { ClassQuizList, QuizEditor, QuizResults, MyQuizzes, TakeQuiz, ReviewQueue } from './pages/ClassQuizzes.jsx';
import AuthorProblem from './pages/AuthorProblem.jsx';
import AssignmentStatus from './pages/AssignmentStatus.jsx';
import ProctorMonitor from './pages/ProctorMonitor.jsx';
import Problems from './pages/Problems.jsx';
import Submissions from './pages/Submissions.jsx';
import SubmissionDetail from './pages/SubmissionDetail.jsx';
import Performance from './pages/Performance.jsx';
import Profile from './pages/Profile.jsx';
import Settings from './pages/Settings.jsx';
import Admin from './pages/Admin.jsx';
import Achievements from './pages/Achievements.jsx';
import AdminDashboard from './pages/AdminDashboard.jsx';
import FacultyDashboard from './pages/FacultyDashboard.jsx';
import { AdminStudents, AdminUserDetail } from './pages/AdminStudents.jsx';
import { AdminClasses, AdminProblems } from './pages/AdminClasses.jsx';
import ErrorBoundary from './ErrorBoundary.jsx';

const THEME_LABEL = { light: 'Light', dark: 'Dark', contrast: 'High contrast' };
const THEME_ICON = { light: '☀', dark: '☽', contrast: '◑' };

/*
 * Role-based access, client side.
 *
 * Each role gets its OWN navigation and its OWN set of routes -- not one app
 * with a few links hidden. A route that is not in the signed-in role's table
 * is simply not mounted, so typing its URL lands on "not available for your
 * role". (The server enforces the same boundaries independently; this is what
 * the person sees, not what protects the data.)
 */
const ROLE_CONFIG = {
  student: {
    label: 'Student',
    nav: [
      { to: '/', label: 'Dashboard', icon: '▤', end: true },
      { to: '/learn', label: 'Learn', icon: '◈' },
      { to: '/practice', label: 'Practice', icon: '▶' },
      { to: '/problems', label: 'Problems', icon: '❑' },
      { to: '/submissions', label: 'Submissions', icon: '↻' },
      { to: '/performance', label: 'Performance', icon: '◫' },
      { to: '/goals', label: 'Goals', icon: '★' },
      { to: '/classes', label: 'My classes', icon: '◧' },
      { to: '/quizzes', label: 'Class quizzes', icon: '☑' },
      { to: '/profile', label: 'Profile', icon: '◍' },
      { to: '/settings', label: 'Settings', icon: '⚙' },
    ],
    routes: [
      ['/', <Dashboard />],
      ['/learn', <Learn />],
      ['/practice', <Practice />],
      ['/practice/:questionId', <Practice />],
      ['/problems', <Problems />],
      // Solving a problem opened from the Problems list keeps that section
      // highlighted, instead of appearing to redirect into Practice.
      // A static segment outranks the :questionId route in React Router,
      // so /problems/new reaches the generator rather than being read as an id.
      ['/problems/new', <Practice scope="problems" />],
      ['/problems/:questionId', <Practice scope="problems" />],
      ['/submissions', <Submissions />],
      ['/submissions/:id', <SubmissionDetail />],
      ['/performance', <Performance />],
      ['/goals', <Achievements />],
      ['/classes', <Classes />],
      ['/quizzes', <MyQuizzes />],
      ['/quizzes/:classId/:quizId', <TakeQuiz />],
      ['/profile', <Profile />],
      ['/settings', <Settings />],
    ],
  },

  instructor: {
    label: 'Faculty',
    nav: [
      { to: '/', label: 'Overview', icon: '▤', end: true },
      { to: '/classes', label: 'My classes', icon: '◧' },
      { to: '/faculty/students', label: 'My students', icon: '◍' },
      { to: '/faculty/review', label: 'AI review', icon: '⚖' },
      { to: '/author', label: 'Problems', icon: '✎' },
      { to: '/settings', label: 'Settings', icon: '⚙' },
    ],
    routes: [
      ['/', <FacultyDashboard />],
      ['/classes', <Classes />],
      ['/classes/:id', <ClassDashboard />],
      ['/classes/:id/students/:userId', <ClassStudent />],
      ['/classes/:id/assignments/:questionId', <AssignmentStatus />],
      ['/classes/:id/quizzes', <ClassQuizList />],
      ['/classes/:id/quizzes/new', <QuizEditor />],
      ['/classes/:id/quizzes/:quizId', <QuizResults />],
      ['/classes/:id/quizzes/:quizId/proctor', <ProctorMonitor kind="quiz" />],
      ['/classes/:id/assignments/:questionId/proctor', <ProctorMonitor kind="assignment" />],
      ['/classes/:id/quizzes/:quizId/edit', <QuizEditor />],
      ['/faculty/review', <ReviewQueue />],
      ['/faculty/students', <AdminStudents scope="faculty" />],
      ['/faculty/students/:id', <AdminUserDetail scope="faculty" />],
      ['/author', <AuthorProblem />],
      ['/practice/:questionId', <Practice />], // preview a problem
      ['/settings', <Settings />],
    ],
  },

  admin: {
    label: 'Administrator',
    nav: [
      { to: '/', label: 'Overview', icon: '▤', end: true },
      { to: '/admin/students', label: 'Students', icon: '◍' },
      { to: '/classes', label: 'Classes', icon: '◧' },
      { to: '/faculty/review', label: 'AI review', icon: '⚖' },
      { to: '/admin/problems', label: 'Problems', icon: '❑' },
      { to: '/author', label: 'Author', icon: '✎' },
      { to: '/admin', label: 'Accounts & platform', icon: '◆', end: true },
      { to: '/settings', label: 'Settings', icon: '⚙' },
    ],
    routes: [
      ['/', <AdminDashboard />],
      ['/admin', <Admin />],
      ['/admin/students', <AdminStudents scope="admin" />],
      ['/admin/users/:id', <AdminUserDetail scope="admin" />],
      ['/admin/problems', <AdminProblems />],
      // An admin can write problems too: the server has always allowed it
      // (requireInstructor admits admins), only the route was missing.
      ['/author', <AuthorProblem />],
      ['/classes', <AdminClasses />],
      ['/classes/:id', <ClassDashboard />],
      ['/classes/:id/students/:userId', <ClassStudent />],
      ['/classes/:id/assignments/:questionId', <AssignmentStatus />],
      ['/classes/:id/quizzes', <ClassQuizList />],
      ['/classes/:id/quizzes/new', <QuizEditor />],
      ['/classes/:id/quizzes/:quizId', <QuizResults />],
      ['/classes/:id/quizzes/:quizId/proctor', <ProctorMonitor kind="quiz" />],
      ['/classes/:id/assignments/:questionId/proctor', <ProctorMonitor kind="assignment" />],
      ['/classes/:id/quizzes/:quizId/edit', <QuizEditor />],
      ['/faculty/review', <ReviewQueue />],
      ['/practice/:questionId', <Practice />], // preview a problem
      ['/settings', <Settings />],
    ],
  },
};

function Sidebar({ config }) {
  const { user, signOut } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const nextTheme = THEMES[(THEMES.indexOf(theme) + 1) % THEMES.length];
  return (
    <nav className="sidebar" aria-label="Main">
      <div className="brand">
        <span className="dot" />
        AI Coding Agent
      </div>
      <div className="role-badge" aria-label={`Signed in as ${config.label}`}>{config.label}</div>

      {config.nav.map((item) => (
        <NavLink
          key={item.to}
          to={item.to}
          end={item.end}
          className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}
        >
          <span className="ico">{item.icon}</span>
          {item.label}
        </NavLink>
      ))}

      <div className="sidebar-foot">
        <div className="sidebar-user-info" style={{ padding: '0 10px 10px' }}>
          <div style={{ fontWeight: 600 }}>{user?.displayName}</div>
          <div style={{ color: 'var(--text-faint)', fontSize: 12 }}>
            {user?.role === 'student' ? `${user.skillLevel} · ` : ''}{user?.email}
          </div>
        </div>
        <button
          className="ghost sm"
          style={{ width: '100%', marginBottom: 6 }}
          onClick={toggleTheme}
          title={`Theme: ${THEME_LABEL[theme]}. Click to change.`}
          aria-label={`Theme: ${THEME_LABEL[theme]}. Activate to switch to ${THEME_LABEL[nextTheme]}.`}
        >
          {THEME_ICON[theme]} {THEME_LABEL[theme]}
        </button>
        <button className="ghost sm" style={{ width: '100%' }} onClick={signOut}>
          Sign out
        </button>
      </div>
    </nav>
  );
}

/** Shown for any URL that is not part of the signed-in role's application. */
function NotAvailable({ config }) {
  const location = useLocation();
  return (
    <div className="page">
      <div className="card" role="alert" style={{ maxWidth: 560 }}>
        <h3>This page isn't available for your role</h3>
        <div className="card-sub">
          <code>{location.pathname}</code> belongs to a different part of the platform than the {config.label.toLowerCase()} workspace.
        </div>
        <Link to="/">Go to your {config.label.toLowerCase()} home</Link>
      </div>
    </div>
  );
}

export default function App() {
  const { user, loading } = useAuth();
  const location = useLocation();

  if (loading) {
    return (
      <div className="auth-page">
        <span className="spin" />
      </div>
    );
  }

  if (!user) return <AuthPage />;

  const config = ROLE_CONFIG[user.role] ?? ROLE_CONFIG.student;

  return (
    <div className="shell">
      <a className="skip-link" href="#main-content">Skip to main content</a>
      <Sidebar config={config} />
      <main className="main" id="main-content" tabIndex={-1} key={location.pathname}>
        <TwoFactorNudge user={user} />
        <ErrorBoundary key={location.pathname}>
          <Routes>
            {config.routes.map(([path, element]) => <Route key={path} path={path} element={element} />)}
            <Route path="*" element={<NotAvailable config={config} />} />
          </Routes>
        </ErrorBoundary>
      </main>
    </div>
  );
}

/** Faculty and administrators are asked once per session to turn on two-factor sign-in. */
function TwoFactorNudge({ user }) {
  const [hidden, setHidden] = useState(() => sessionStorage.getItem('aca.2fa.nudge') === '1');
  const staff = user?.role === 'instructor' || user?.role === 'admin';
  if (!staff || user.twoFactorEnabled || hidden) return null;
  return (
    <div className="alert warn" role="status" style={{ margin: '14px 28px 0', display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
      <span style={{ flex: 1 }}>
        Your {user.role === 'admin' ? 'administrator' : 'faculty'} account can see student data. Protect it with two-factor sign-in.
      </span>
      <Link to="/settings">Set it up</Link>
      <button className="ghost sm" onClick={() => { sessionStorage.setItem('aca.2fa.nudge', '1'); setHidden(true); }}>Dismiss</button>
    </div>
  );
}
