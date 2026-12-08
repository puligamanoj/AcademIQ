import {
  BarChart3,
  BookOpenCheck,
  CalendarCheck,
  ClipboardList,
  FileSpreadsheet,
  FileText,
  GraduationCap,
  History,
  LayoutDashboard,
  LogOut,
  Menu,
  Sliders,
  Users,
  X,
} from 'lucide-react';
import { type ReactNode, useState } from 'react';
import type { AuthUser } from '../types/academic.ts';

export type AppPage =
  | 'landing'
  | 'login'
  | 'register'
  | 'teacher-dashboard'
  | 'student-dashboard'
  | 'students'
  | 'upload-descriptive'
  | 'upload-assignments'
  | 'upload-attendance'
  | 'data-preview'
  | 'performance-analysis'
  | 'report-generation'
  | 'report-history'
  | 'student-profile'
  | 'class-analytics';

interface WorkspaceShellProps {
  user: AuthUser;
  currentPage: AppPage;
  breadcrumb: string[];
  primaryAction?: ReactNode;
  onNavigate: (page: AppPage) => void;
  onLogout: () => void;
  children: ReactNode;
}

interface NavGroup {
  label: string;
  items: Array<{
    id: AppPage;
    label: string;
    icon: typeof LayoutDashboard;
  }>;
}

const TEACHER_NAV: NavGroup[] = [
  {
    label: 'Overview',
    items: [
      { id: 'teacher-dashboard', label: 'Teacher Dashboard', icon: LayoutDashboard },
      { id: 'class-analytics', label: 'Class Analytics', icon: BarChart3 },
      { id: 'performance-analysis', label: 'Performance Analysis', icon: Sliders },
      { id: 'students', label: 'Student Management', icon: Users },
    ],
  },
  {
    label: 'Dataset Ingestion',
    items: [
      { id: 'data-preview', label: 'Initial Import & Mapping', icon: FileSpreadsheet },
      { id: 'upload-descriptive', label: 'Descriptive Marks', icon: BookOpenCheck },
      { id: 'upload-assignments', label: 'Assignment Marks', icon: ClipboardList },
      { id: 'upload-attendance', label: 'Attendance Records', icon: CalendarCheck },
    ],
  },
  {
    label: 'AI Reports',
    items: [
      { id: 'report-generation', label: 'AI Report Generator', icon: FileText },
      { id: 'report-history', label: 'Report History', icon: History },
    ],
  },
];

const STUDENT_NAV: NavGroup[] = [
  {
    label: 'Student Portal',
    items: [
      { id: 'student-dashboard', label: 'My Performance', icon: GraduationCap },
      { id: 'report-history', label: 'My Reports', icon: History },
    ],
  },
];

export function WorkspaceShell({
  user,
  currentPage,
  breadcrumb,
  primaryAction,
  onNavigate,
  onLogout,
  children,
}: WorkspaceShellProps) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const groups = user.role === 'teacher' ? TEACHER_NAV : STUDENT_NAV;

  const renderNav = () => (
    <div className="flex flex-col h-full">
      <div className="h-16 px-5 flex items-center justify-between border-b border-[#1B3B73]">
        <button
          type="button"
          onClick={() => {
            onNavigate(user.role === 'teacher' ? 'teacher-dashboard' : 'student-dashboard');
            setMobileOpen(false);
          }}
          className="font-display text-lg font-bold tracking-tight text-white whitespace-nowrap shrink-0 cursor-pointer"
        >
          AcademIQ
        </button>
        <button
          type="button"
          onClick={() => setMobileOpen(false)}
          className="lg:hidden p-1.5 text-slate-300 hover:text-white cursor-pointer"
          aria-label="Close navigation"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      <nav className="flex-1 overflow-y-auto px-3 py-5 space-y-6">
        {groups.map((group) => (
          <div key={group.label}>
            <div className="px-3 mb-2 text-[11px] font-semibold tracking-wide text-slate-400">
              {group.label}
            </div>
            <div className="space-y-0.5">
              {group.items.map((item) => {
                const Icon = item.icon;
                const active =
                  currentPage === item.id ||
                  (item.id === 'students' && currentPage === 'student-profile');
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      onNavigate(item.id);
                      setMobileOpen(false);
                    }}
                    className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap cursor-pointer ${
                      active
                        ? 'bg-[#1B3B73] text-white'
                        : 'text-slate-300 hover:bg-[#132952] hover:text-white'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </nav>

      <div className="p-4 border-t border-[#1B3B73]">
        <div className="text-sm font-semibold text-white truncate">{user.fullName}</div>
        <div className="text-xs text-slate-300 truncate mt-0.5">
          {user.role === 'student' && user.hallTicketNo
            ? `${user.hallTicketNo} · Student`
            : `${user.email} · Faculty`}
        </div>
        <button
          type="button"
          onClick={onLogout}
          className="mt-3 w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium text-slate-200 bg-[#132952] hover:bg-[#1B3B73] rounded-lg transition-colors cursor-pointer"
        >
          <LogOut className="w-3.5 h-3.5" />
          Sign Out
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#F8FAFC] flex">
      {/* Desktop Dark Navy Sidebar */}
      <aside className="hidden lg:block w-64 shrink-0 bg-[#0C1B3A] border-r border-[#132952] sticky top-0 h-screen">
        {renderNav()}
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="w-64 bg-[#0C1B3A] h-full shadow-xl">{renderNav()}</div>
          <div
            className="flex-1 bg-slate-900/50"
            onClick={() => setMobileOpen(false)}
          />
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-20 h-16 bg-white border-b border-slate-200 px-6 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="lg:hidden p-2 -ml-2 text-slate-600 hover:text-[#0C1B3A] cursor-pointer"
              aria-label="Open navigation"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm text-slate-500 truncate">
              {breadcrumb.map((crumb, i) => (
                <span key={crumb} className="flex items-center gap-2 truncate">
                  {i > 0 && <span aria-hidden="true">/</span>}
                  <span
                    className={
                      i === breadcrumb.length - 1
                        ? 'font-semibold text-[#0C1B3A] truncate'
                        : 'truncate'
                    }
                  >
                    {crumb}
                  </span>
                </span>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">{primaryAction}</div>
        </header>

        <main className="flex-1 p-6 lg:p-8 max-w-[1440px] w-full mx-auto">
          {children}
        </main>
      </div>
    </div>
  );
}
