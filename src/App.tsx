/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { FileSpreadsheet, Sparkles } from 'lucide-react';
import { useEffect, useState } from 'react';
import { type AppPage, WorkspaceShell } from './components/WorkspaceShell.tsx';
import { api, type BootstrapStatus, setAuthToken } from './lib/api.ts';
import { AIReportGenerationPage, ReportHistoryPage } from './pages/AIReportsPages.tsx';
import { AuthPages } from './pages/AuthPages.tsx';
import { ClassAnalyticsPage } from './pages/ClassAnalyticsPage.tsx';
import { DataImportPages } from './pages/DataImportPages.tsx';
import { LandingPage } from './pages/LandingPage.tsx';
import { PerformanceAnalysisPage } from './pages/PerformanceAnalysisPage.tsx';
import { StudentManagementPage } from './pages/StudentManagementPage.tsx';
import { StudentProfileAndDashboardPage } from './pages/StudentProfileAndDashboardPage.tsx';
import { TeacherDashboardPage } from './pages/TeacherDashboardPage.tsx';
import type { AuthUser } from './types/academic.ts';

export default function App() {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [bootstrap, setBootstrap] = useState<BootstrapStatus | null>(null);
  const [page, setPage] = useState<AppPage>('landing');
  const [selectedStudentHt, setSelectedStudentHt] = useState<string>('');
  const [refreshTick, setRefreshTick] = useState(0);

  const loadBootstrap = () => {
    api
      .getBootstrapStatus()
      .then((res) => setBootstrap(res))
      .catch(() => {});
  };

  useEffect(() => {
    loadBootstrap();
  }, [refreshTick]);

  const handleAuthenticated = (authUser: AuthUser) => {
    setUser(authUser);
    setPage(authUser.role === 'teacher' ? 'teacher-dashboard' : 'student-dashboard');
    loadBootstrap();
  };

  const handleLogout = () => {
    setAuthToken(null);
    setUser(null);
    setSelectedStudentHt('');
    setPage('landing');
  };

  const handleOpenStudent = (hallTicketNo: string) => {
    setSelectedStudentHt(hallTicketNo);
    setPage('student-profile');
  };

  // Unauthenticated routes: Landing, Login, Registration
  if (!user) {
    if (page === 'login' || page === 'register') {
      return (
        <AuthPages
          mode={page}
          bootstrap={bootstrap}
          onSwitchMode={(m) => setPage(m)}
          onBackToLanding={() => setPage('landing')}
          onAuthenticated={handleAuthenticated}
        />
      );
    }
    return <LandingPage bootstrap={bootstrap} onNavigate={(p) => setPage(p)} />;
  }

  // Enforce role isolation on client navigation (backed by strict server authorization)
  const effectivePage: AppPage =
    user.role === 'student'
      ? page === 'report-history'
        ? 'report-history'
        : 'student-dashboard'
      : page === 'landing' || page === 'login' || page === 'register' || page === 'student-dashboard'
      ? 'teacher-dashboard'
      : page;

  const getBreadcrumb = (): string[] => {
    switch (effectivePage) {
      case 'teacher-dashboard':
        return ['Faculty Workspace', 'Teacher Dashboard'];
      case 'student-dashboard':
        return ['Student Portal', user.hallTicketNo || 'My Performance'];
      case 'students':
        return ['Faculty Workspace', 'Student Management'];
      case 'student-profile':
        return ['Faculty Workspace', 'Students', selectedStudentHt || 'Profile'];
      case 'data-preview':
        return ['Dataset Ingestion', 'Initial Import & Column Mapping'];
      case 'upload-descriptive':
        return ['Dataset Ingestion', 'Descriptive Marks Upload'];
      case 'upload-assignments':
        return ['Dataset Ingestion', 'Assignment Marks Upload'];
      case 'upload-attendance':
        return ['Dataset Ingestion', 'Attendance Upload'];
      case 'performance-analysis':
        return ['Analytics', 'Performance Evaluation & Audit'];
      case 'class-analytics':
        return ['Analytics', 'Class-Wise Analytics'];
      case 'report-generation':
        return ['AI Reports', 'Report Generator'];
      case 'report-history':
        return [user.role === 'teacher' ? 'AI Reports' : 'Student Portal', 'Report History'];
      default:
        return ['AcademIQ'];
    }
  };

  const primaryAction =
    user.role === 'teacher' ? (
      effectivePage === 'teacher-dashboard' ? (
        <button
          type="button"
          onClick={() => setPage('data-preview')}
          className="inline-flex items-center gap-2 px-3.5 py-2 bg-[#0C1B3A] hover:bg-[#132952] text-white text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <FileSpreadsheet className="w-3.5 h-3.5" />
          Import Datasets
        </button>
      ) : effectivePage !== 'report-generation' ? (
        <button
          type="button"
          onClick={() => setPage('report-generation')}
          className="inline-flex items-center gap-2 px-3.5 py-2 bg-[#0C1B3A] hover:bg-[#132952] text-white text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Sparkles className="w-3.5 h-3.5" />
          AI Reports
        </button>
      ) : null
    ) : null;

  return (
    <WorkspaceShell
      user={user}
      currentPage={effectivePage}
      breadcrumb={getBreadcrumb()}
      primaryAction={primaryAction}
      onNavigate={(p) => setPage(p)}
      onLogout={handleLogout}
    >
      {effectivePage === 'teacher-dashboard' && (
        <TeacherDashboardPage
          key={refreshTick}
          onOpenStudent={handleOpenStudent}
          onNavigate={(p) => setPage(p)}
        />
      )}

      {effectivePage === 'student-dashboard' && user.hallTicketNo && (
        <StudentProfileAndDashboardPage
          hallTicketNo={user.hallTicketNo}
          viewerRole="student"
        />
      )}

      {effectivePage === 'student-profile' && selectedStudentHt && (
        <StudentProfileAndDashboardPage
          hallTicketNo={selectedStudentHt}
          viewerRole="teacher"
          onBack={() => setPage('teacher-dashboard')}
        />
      )}

      {effectivePage === 'students' && (
        <StudentManagementPage
          key={refreshTick}
          onOpenStudent={handleOpenStudent}
          onStudentsChanged={() => {
            setRefreshTick((t) => t + 1);
            loadBootstrap();
          }}
        />
      )}

      {(effectivePage === 'data-preview' ||
        effectivePage === 'upload-descriptive' ||
        effectivePage === 'upload-assignments' ||
        effectivePage === 'upload-attendance') && (
        <DataImportPages
          mode={effectivePage}
          onImportComplete={() => {
            setRefreshTick((t) => t + 1);
            loadBootstrap();
          }}
          onNavigate={(p) => setPage(p)}
        />
      )}

      {effectivePage === 'performance-analysis' && (
        <PerformanceAnalysisPage key={refreshTick} onOpenStudent={handleOpenStudent} />
      )}

      {effectivePage === 'class-analytics' && (
        <ClassAnalyticsPage key={refreshTick} onOpenStudent={handleOpenStudent} />
      )}

      {effectivePage === 'report-generation' && (
        <AIReportGenerationPage key={refreshTick} onOpenStudent={handleOpenStudent} />
      )}

      {effectivePage === 'report-history' && (
        <ReportHistoryPage viewerRole={user.role} />
      )}
    </WorkspaceShell>
  );
}
