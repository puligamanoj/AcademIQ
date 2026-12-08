import { ArrowRight, BarChart3, CheckCircle2, FileSpreadsheet, FileText, ShieldCheck } from 'lucide-react';
import type { BootstrapStatus } from '../lib/api.ts';

interface LandingPageProps {
  bootstrap: BootstrapStatus | null;
  onNavigate: (page: 'login' | 'register') => void;
}

export function LandingPage({ bootstrap, onNavigate }: LandingPageProps) {
  return (
    <div className="min-h-screen bg-[#F8FAFC] text-[#0F172A] flex flex-col">
      {/* Strict 3-Zone Top Bar Contract */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-6 h-16 flex items-center justify-between gap-8">
          <button
            type="button"
            onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
            className="text-lg font-display font-bold tracking-tight text-[#0C1B3A] whitespace-nowrap shrink-0 cursor-pointer"
          >
            AcademIQ
          </button>

          <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-600">
            <a href="#workflow" className="hover:text-[#0C1B3A] transition-colors whitespace-nowrap shrink-0">
              Workflow
            </a>
            <a href="#evaluation" className="hover:text-[#0C1B3A] transition-colors whitespace-nowrap shrink-0">
              Evaluation Engine
            </a>
            <a href="#reports" className="hover:text-[#0C1B3A] transition-colors whitespace-nowrap shrink-0">
              AI Reports
            </a>
            <a href="#roles" className="hover:text-[#0C1B3A] transition-colors whitespace-nowrap shrink-0">
              Role Access
            </a>
          </nav>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => onNavigate('login')}
              className="px-4 py-2 text-sm font-semibold text-white bg-[#0C1B3A] hover:bg-[#132952] rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Sign In
            </button>
          </div>
        </div>
      </header>

      {/* Hero Section */}
      <section className="bg-[#0C1B3A] text-white border-b border-[#132952]">
        <div className="max-w-7xl mx-auto px-6 py-20 lg:py-24 grid lg:grid-cols-12 gap-12 items-stretch">
          <div className="lg:col-span-7 flex flex-col justify-center">
            <p className="text-xs font-medium tracking-wide text-blue-200 mb-4">
              B.Tech Academic Evaluation Platform · Descriptive Marks · Assignments · Attendance
            </p>
            <h1 className="font-display text-4xl sm:text-5xl font-bold tracking-tight leading-[1.12] text-balance text-white mb-6">
              Verified Student Performance Analytics and AI Academic Reports
            </h1>
            <p className="text-base sm:text-lg text-slate-300 leading-relaxed max-w-2xl mb-9">
              Unify internal descriptive examination sheets, assignment scores, and subject-wise attendance by Hall Ticket Number. Compute transparent weighted evaluations in the backend and generate individualized, downloadable PDF reports powered by Google Gemini.
            </p>

            <div className="flex flex-wrap items-center gap-4">
              <button
                type="button"
                onClick={() => onNavigate('register')}
                className="inline-flex items-center gap-2 px-6 py-3 text-sm font-semibold text-[#0C1B3A] bg-white hover:bg-slate-100 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {bootstrap && !bootstrap.hasTeacher ? 'Set Up Teacher Account' : 'Create Account'}
                <ArrowRight className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => onNavigate('login')}
                className="inline-flex items-center gap-2 px-6 py-3 text-sm font-semibold text-white border border-slate-600 hover:bg-[#132952] rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Faculty & Student Sign In
              </button>
            </div>
          </div>

          {/* Right Panel: Authentic Structured Evaluation Ledger Preview */}
          <div className="lg:col-span-5 bg-[#132952] border border-[#1B3B73] rounded-xl p-6 flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between pb-4 border-b border-[#1B3B73]">
                <span className="text-sm font-semibold text-white">B.Tech CSE · Year III · Sem I · Section III</span>
                <span className="text-xs font-mono text-blue-200 tabular-nums">72 Records Ready</span>
              </div>

              <div className="mt-5 space-y-4">
                <div className="flex items-baseline justify-between border-b border-[#1B3B73]/70 pb-3">
                  <div>
                    <div className="text-sm font-medium text-white">Internal Descriptive-I</div>
                    <div className="text-xs text-slate-300 mt-0.5">DWDM · CN · FLAT · RES · CEAM · EDVC</div>
                  </div>
                  <div className="text-right font-mono text-sm text-blue-200 tabular-nums">50% Weight</div>
                </div>

                <div className="flex items-baseline justify-between border-b border-[#1B3B73]/70 pb-3">
                  <div>
                    <div className="text-sm font-medium text-white">Internal Assignment-I</div>
                    <div className="text-xs text-slate-300 mt-0.5">Preserves multi-assignment history</div>
                  </div>
                  <div className="text-right font-mono text-sm text-blue-200 tabular-nums">20% Weight</div>
                </div>

                <div className="flex items-baseline justify-between border-b border-[#1B3B73]/70 pb-3">
                  <div>
                    <div className="text-sm font-medium text-white">Subject-Wise Attendance</div>
                    <div className="text-xs text-slate-300 mt-0.5">29/06/2026 – 30/09/2026 · Supports additional bracketed attendance</div>
                  </div>
                  <div className="text-right font-mono text-sm text-blue-200 tabular-nums">30% Weight</div>
                </div>
              </div>
            </div>

            <div className="mt-6 pt-4 border-t border-[#1B3B73] grid grid-cols-3 gap-4 text-center">
              <div>
                <div className="font-mono text-xl font-semibold text-white tabular-nums">
                  {bootstrap?.studentCount ?? 0}
                </div>
                <div className="text-xs text-slate-300 mt-0.5">Imported Students</div>
              </div>
              <div>
                <div className="font-mono text-xl font-semibold text-white tabular-nums">
                  {bootstrap?.uploadedFileCount ?? 0}
                </div>
                <div className="text-xs text-slate-300 mt-0.5">Verified Files</div>
              </div>
              <div>
                <div className="font-mono text-xl font-semibold text-white tabular-nums">4</div>
                <div className="text-xs text-slate-300 mt-0.5">Formats Supported</div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 4-Column Metric Strip */}
      <section className="bg-white border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-6 py-8 grid grid-cols-2 lg:grid-cols-4 gap-8">
          <div>
            <div className="font-mono text-2xl font-semibold text-[#0C1B3A] tabular-nums">Hall Ticket ID</div>
            <p className="text-sm text-slate-600 mt-1">Matches students across sheets without relying on row order.</p>
          </div>
          <div>
            <div className="font-mono text-2xl font-semibold text-[#0C1B3A] tabular-nums">Data Integrity</div>
            <p className="text-sm text-slate-600 mt-1">Treats "-" as missing, preserves Absent "A", and adds bracketed attendance cleanly.</p>
          </div>
          <div>
            <div className="font-mono text-2xl font-semibold text-[#0C1B3A] tabular-nums">100% Backend</div>
            <p className="text-sm text-slate-600 mt-1">Exact numerical percentages calculated before AI narrative synthesis.</p>
          </div>
          <div>
            <div className="font-mono text-2xl font-semibold text-[#0C1B3A] tabular-nums">12-Point PDF</div>
            <p className="text-sm text-slate-600 mt-1">Structured individual and class briefings exported to A4 PDF.</p>
          </div>
        </div>
      </section>

      {/* Workflow Section */}
      <section id="workflow" className="max-w-7xl mx-auto px-6 py-20 w-full">
        <div className="max-w-2xl mb-12">
          <h2 className="font-display text-3xl font-bold text-[#0C1B3A] tracking-tight text-balance">
            Built Around Real College Academic Sheets
          </h2>
          <p className="text-slate-600 mt-3 text-base leading-relaxed">
            Import the bundled B.Tech CSE III Year I Semester PDF datasets with full teacher verification, or upload future XLSX, XLS, CSV, and PDF sheets using automatic column detection and mapping.
          </p>
        </div>

        <div className="grid md:grid-cols-3 gap-8">
          <div className="bg-white border border-slate-200 rounded-xl p-6">
            <FileSpreadsheet className="w-5 h-5 text-[#1D4ED8] mb-4" />
            <h3 className="font-display text-lg font-semibold text-[#0C1B3A]">
              01. Flexible Ingestion & Column Mapping
            </h3>
            <p className="text-sm text-slate-600 mt-2 leading-relaxed">
              Automatically recognizes Hall Ticket No, Roll No, Student ID, multi-line headers, subject codes like 23CS3501(DWDM), and overflow PDF columns. Always previews and validates before saving.
            </p>
          </div>

          <div id="evaluation" className="bg-white border border-slate-200 rounded-xl p-6">
            <BarChart3 className="w-5 h-5 text-[#1D4ED8] mb-4" />
            <h3 className="font-display text-lg font-semibold text-[#0C1B3A]">
              02. Combined Evaluation Engine
            </h3>
            <p className="text-sm text-slate-600 mt-2 leading-relaxed">
              Computes descriptive, assignment, and attendance percentages with configurable weights (default 50/20/30). Automatically renormalizes weights and marks reports incomplete when data is missing.
            </p>
          </div>

          <div id="reports" className="bg-white border border-slate-200 rounded-xl p-6">
            <FileText className="w-5 h-5 text-[#1D4ED8] mb-4" />
            <h3 className="font-display text-lg font-semibold text-[#0C1B3A]">
              03. Gemini AI Reports & PDF Export
            </h3>
            <p className="text-sm text-slate-600 mt-2 leading-relaxed">
              Sends strictly verified backend calculations to Google Gemini to produce strengths, risk indicators, subject evaluations, personalized study plans, and class-wide faculty summaries.
            </p>
          </div>
        </div>
      </section>

      {/* Role Access Section */}
      <section id="roles" className="bg-white border-t border-slate-200 py-20">
        <div className="max-w-7xl mx-auto px-6 grid md:grid-cols-2 gap-10">
          <div className="border border-slate-200 rounded-xl p-8">
            <div className="flex items-center gap-2 text-xs font-medium text-[#1D4ED8] mb-2">
              <ShieldCheck className="w-4 h-4" />
              <span>Faculty & Department Administrators</span>
            </div>
            <h3 className="font-display text-2xl font-bold text-[#0C1B3A]">Teacher Portal</h3>
            <ul className="mt-5 space-y-3 text-sm text-slate-700">
              <li className="flex items-start gap-2.5">
                <CheckCircle2 className="w-4 h-4 text-[#1D4ED8] mt-0.5 shrink-0" />
                <span>Import initial 3 PDF datasets with side-by-side preview and Hall Ticket cross-matching.</span>
              </li>
              <li className="flex items-start gap-2.5">
                <CheckCircle2 className="w-4 h-4 text-[#1D4ED8] mt-0.5 shrink-0" />
                <span>Upload future descriptive, assignment, attendance, and student master spreadsheets without renaming columns.</span>
              </li>
              <li className="flex items-start gap-2.5">
                <CheckCircle2 className="w-4 h-4 text-[#1D4ED8] mt-0.5 shrink-0" />
                <span>Configure evaluation weights, audit attendance & score gaps, and generate individual or full-class AI PDF reports.</span>
              </li>
            </ul>
          </div>

          <div className="border border-slate-200 rounded-xl p-8">
            <div className="flex items-center gap-2 text-xs font-medium text-[#1D4ED8] mb-2">
              <ShieldCheck className="w-4 h-4" />
              <span>Hall Ticket Verified Access</span>
            </div>
            <h3 className="font-display text-2xl font-bold text-[#0C1B3A]">Student Portal</h3>
            <ul className="mt-5 space-y-3 text-sm text-slate-700">
              <li className="flex items-start gap-2.5">
                <CheckCircle2 className="w-4 h-4 text-[#1D4ED8] mt-0.5 shrink-0" />
                <span>Register using an existing imported Hall Ticket Number and email address with strict role isolation.</span>
              </li>
              <li className="flex items-start gap-2.5">
                <CheckCircle2 className="w-4 h-4 text-[#1D4ED8] mt-0.5 shrink-0" />
                <span>Review personal descriptive marks, assignment scores, subject-wise attendance, and overall performance score.</span>
              </li>
              <li className="flex items-start gap-2.5">
                <CheckCircle2 className="w-4 h-4 text-[#1D4ED8] mt-0.5 shrink-0" />
                <span>Read personalized AI recommendations, weekly study plans, and download official PDF performance reports.</span>
              </li>
            </ul>
          </div>
        </div>
      </section>

      <footer className="mt-auto border-t border-slate-200 bg-[#F8FAFC]">
        <div className="max-w-7xl mx-auto px-6 py-6 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-slate-500">
          <span>AcademIQ — Student Performance Report Generation System</span>
          <span>Internal Academic Evaluation & Advisory Platform</span>
        </div>
      </footer>
    </div>
  );
}
