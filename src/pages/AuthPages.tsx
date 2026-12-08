import { ArrowLeft, KeyRound, ShieldCheck, UserPlus } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { api, type BootstrapStatus, setAuthToken } from '../lib/api.ts';
import type { AuthUser } from '../types/academic.ts';

interface AuthPagesProps {
  mode: 'login' | 'register';
  bootstrap: BootstrapStatus | null;
  onSwitchMode: (mode: 'login' | 'register') => void;
  onBackToLanding: () => void;
  onAuthenticated: (user: AuthUser) => void;
}

export function AuthPages({
  mode,
  bootstrap,
  onSwitchMode,
  onBackToLanding,
  onAuthenticated,
}: AuthPagesProps) {
  const [registerRole, setRegisterRole] = useState<'teacher' | 'student'>(
    bootstrap && !bootstrap.hasTeacher ? 'teacher' : 'student'
  );
  const [identifier, setIdentifier] = useState('');
  const [email, setEmail] = useState('');
  const [fullName, setFullName] = useState('');
  const [hallTicketNo, setHallTicketNo] = useState('');
  const [department, setDepartment] = useState('COMPUTER SCIENCE AND ENGINEERING');
  const [inviteCode, setInviteCode] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleLogin = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await api.login({ identifier, password });
      setAuthToken(res.token);
      onAuthenticated(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign in.');
    } finally {
      setLoading(false);
    }
  };

  const handleRegister = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    setLoading(true);
    try {
      if (registerRole === 'teacher') {
        const res = await api.registerTeacher({
          fullName,
          email,
          password,
          department,
          inviteCode: inviteCode || undefined,
        });
        setAuthToken(res.token);
        onAuthenticated(res.user);
      } else {
        const res = await api.registerStudent({
          hallTicketNo: hallTicketNo.trim().toUpperCase(),
          email,
          password,
          fullName: fullName || undefined,
        });
        setAuthToken(res.token);
        onAuthenticated(res.user);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Registration failed.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F8FAFC] grid lg:grid-cols-12">
      {/* Left Institutional Brand Column */}
      <div className="hidden lg:flex lg:col-span-5 bg-[#0C1B3A] text-white p-12 flex-col justify-between">
        <div>
          <button
            type="button"
            onClick={onBackToLanding}
            className="inline-flex items-center gap-2 text-xs font-medium text-blue-200 hover:text-white transition-colors cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Back to Overview
          </button>

          <div className="mt-14">
            <div className="font-display text-2xl font-bold tracking-tight">AcademIQ</div>
            <h1 className="font-display text-3xl font-bold mt-6 leading-tight text-balance">
              Role-Protected Academic Performance & Report Portal
            </h1>
            <p className="text-sm text-slate-300 mt-4 leading-relaxed">
              Teachers manage datasets, verify column mappings, configure evaluation weights, and generate Gemini AI reports. Students sign in with their verified Hall Ticket Number to access only their own records.
            </p>
          </div>
        </div>

        <div className="border-t border-[#1B3B73] pt-6 space-y-2.5 text-xs text-slate-300">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-blue-300 shrink-0" />
            <span>Bcrypt password hashing and JWT role-based route protection</span>
          </div>
          <div className="flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-blue-300 shrink-0" />
            <span>Students cannot self-register as faculty or view peer records</span>
          </div>
        </div>
      </div>

      {/* Right Form Column */}
      <div className="lg:col-span-7 flex flex-col justify-center px-6 py-12 sm:px-12">
        <div className="max-w-md w-full mx-auto">
          <button
            type="button"
            onClick={onBackToLanding}
            className="lg:hidden inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-[#0C1B3A] mb-6 cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Back to Overview
          </button>

          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg mb-8">
            <button
              type="button"
              onClick={() => {
                setError(null);
                onSwitchMode('login');
              }}
              className={`flex-1 py-2 text-sm font-medium rounded-md transition-colors cursor-pointer ${
                mode === 'login'
                  ? 'bg-white text-[#0C1B3A] shadow-sm'
                  : 'text-slate-600 hover:text-[#0C1B3A]'
              }`}
            >
              Sign In
            </button>
            <button
              type="button"
              onClick={() => {
                setError(null);
                onSwitchMode('register');
              }}
              className={`flex-1 py-2 text-sm font-medium rounded-md transition-colors cursor-pointer ${
                mode === 'register'
                  ? 'bg-white text-[#0C1B3A] shadow-sm'
                  : 'text-slate-600 hover:text-[#0C1B3A]'
              }`}
            >
              Register Account
            </button>
          </div>

          {bootstrap && !bootstrap.hasTeacher && (
            <div className="mb-6 p-4 bg-blue-50 border border-blue-200 rounded-lg text-sm text-[#0C1B3A]">
              <div className="font-semibold">Initial Administrator Teacher Setup</div>
              <p className="text-xs text-slate-700 mt-1">
                No faculty accounts exist yet. Create the first teacher account to unlock dataset import, student management, and AI report generation.
              </p>
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="mb-6 p-3.5 bg-red-50 border border-red-200 rounded-lg text-sm text-red-800"
            >
              {error}
            </div>
          )}

          {mode === 'login' ? (
            <form onSubmit={handleLogin} className="space-y-5">
              <div>
                <h2 className="font-display text-2xl font-bold text-[#0C1B3A]">
                  Sign in to AcademIQ
                </h2>
                <p className="text-sm text-slate-600 mt-1">
                  Enter your faculty email, student email, or Hall Ticket Number.
                </p>
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">
                  Email or Hall Ticket Number
                </label>
                <input
                  type="text"
                  required
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  placeholder="faculty@college.edu or 24501A05D3"
                  className="w-full px-3.5 py-2.5 bg-white border border-slate-300 rounded-lg text-sm text-[#0F172A] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/30 focus:border-[#1D4ED8]"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">
                  Password
                </label>
                <input
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter your password"
                  className="w-full px-3.5 py-2.5 bg-white border border-slate-300 rounded-lg text-sm text-[#0F172A] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/30 focus:border-[#1D4ED8]"
                />
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full py-2.5 px-4 bg-[#0C1B3A] hover:bg-[#132952] disabled:opacity-60 text-white text-sm font-semibold rounded-lg transition-colors cursor-pointer"
              >
                {loading ? 'Signing in...' : 'Sign In'}
              </button>
            </form>
          ) : (
            <form onSubmit={handleRegister} className="space-y-4">
              <div>
                <h2 className="font-display text-2xl font-bold text-[#0C1B3A]">
                  Create an Account
                </h2>
                <p className="text-sm text-slate-600 mt-1">
                  Select your institutional role to register.
                </p>
              </div>

              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    setRegisterRole('teacher');
                  }}
                  className={`flex-1 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                    registerRole === 'teacher'
                      ? 'bg-[#0C1B3A] text-white'
                      : 'text-slate-600 hover:text-[#0C1B3A]'
                  }`}
                >
                  Teacher / Faculty
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    setRegisterRole('student');
                  }}
                  className={`flex-1 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                    registerRole === 'student'
                      ? 'bg-[#0C1B3A] text-white'
                      : 'text-slate-600 hover:text-[#0C1B3A]'
                  }`}
                >
                  Student (Hall Ticket Verified)
                </button>
              </div>

              {registerRole === 'student' && (
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">
                    Hall Ticket Number
                  </label>
                  <input
                    type="text"
                    required
                    value={hallTicketNo}
                    onChange={(e) => setHallTicketNo(e.target.value.toUpperCase())}
                    placeholder="e.g. 24501A05D3"
                    className="w-full px-3.5 py-2 bg-white border border-slate-300 rounded-lg text-sm font-mono uppercase focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/30 focus:border-[#1D4ED8]"
                  />
                  <p className="text-xs text-slate-500 mt-1">
                    Validated directly against student records imported by your faculty.
                  </p>
                </div>
              )}

              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">
                  {registerRole === 'teacher' ? 'Full Name' : 'Full Name (Optional)'}
                </label>
                <input
                  type="text"
                  required={registerRole === 'teacher'}
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder={registerRole === 'teacher' ? 'Dr. / Prof. Full Name' : 'Optional student name'}
                  className="w-full px-3.5 py-2 bg-white border border-slate-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/30 focus:border-[#1D4ED8]"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">
                  Email Address
                </label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@college.edu"
                  className="w-full px-3.5 py-2 bg-white border border-slate-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/30 focus:border-[#1D4ED8]"
                />
              </div>

              {registerRole === 'teacher' && (
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">
                    Department
                  </label>
                  <input
                    type="text"
                    value={department}
                    onChange={(e) => setDepartment(e.target.value)}
                    className="w-full px-3.5 py-2 bg-white border border-slate-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/30 focus:border-[#1D4ED8]"
                  />
                </div>
              )}

              {registerRole === 'teacher' && bootstrap?.hasTeacher && (
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">
                    Faculty Invite Code
                  </label>
                  <input
                    type="password"
                    required
                    value={inviteCode}
                    onChange={(e) => setInviteCode(e.target.value)}
                    placeholder="Required after initial teacher setup"
                    className="w-full px-3.5 py-2 bg-white border border-slate-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/30 focus:border-[#1D4ED8]"
                  />
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">
                    Password
                  </label>
                  <input
                    type="password"
                    required
                    minLength={8}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Min. 8 chars"
                    className="w-full px-3.5 py-2 bg-white border border-slate-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/30 focus:border-[#1D4ED8]"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">
                    Confirm
                  </label>
                  <input
                    type="password"
                    required
                    minLength={8}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Repeat password"
                    className="w-full px-3.5 py-2 bg-white border border-slate-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/30 focus:border-[#1D4ED8]"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 bg-[#0C1B3A] hover:bg-[#132952] disabled:opacity-60 text-white text-sm font-semibold rounded-lg transition-colors cursor-pointer"
              >
                <UserPlus className="w-4 h-4" />
                {loading
                  ? 'Creating account...'
                  : registerRole === 'teacher'
                  ? 'Register Teacher Account'
                  : 'Register Student Account'}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
