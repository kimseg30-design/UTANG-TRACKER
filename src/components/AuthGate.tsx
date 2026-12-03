import { useEffect, useState, type FormEvent } from 'react';
import { LockKeyhole, Moon, Sun } from 'lucide-react';
import { apiRequest } from '../lib/api.ts';
import type { AuthUser } from '../types/ledger.ts';

interface AuthGateProps {
  brandName: string;
  isDark: boolean;
  onToggleTheme: () => void;
  onAuthenticated: (token: string, user: AuthUser) => void;
}

export function AuthGate({ brandName, isDark, onToggleTheme, onAuthenticated }: AuthGateProps) {
  const [loadingStatus, setLoadingStatus] = useState(true);
  const [needsAdminSetup, setNeedsAdminSetup] = useState(false);
  const [adminPasscodeConfigured, setAdminPasscodeConfigured] = useState(false);

  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [adminPasscode, setAdminPasscode] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [bootstrapError, setBootstrapError] = useState<string | null>(null);

  async function loadBootstrapStatus() {
    setLoadingStatus(true);
    setBootstrapError(null);
    try {
      const res = await apiRequest<{ needsAdminSetup: boolean; adminPasscodeConfigured: boolean }>(
        '/api/auth/bootstrap-status'
      );
      setNeedsAdminSetup(res.needsAdminSetup);
      setAdminPasscodeConfigured(res.adminPasscodeConfigured);
    } catch (err: unknown) {
      setBootstrapError(
        err instanceof Error ? err.message : 'Unable to reach authentication service.'
      );
    } finally {
      setLoadingStatus(false);
    }
  }

  useEffect(() => {
    void loadBootstrapStatus();
  }, []);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      if (needsAdminSetup) {
        const res = await apiRequest<{ token: string; user: AuthUser }>('/api/auth/bootstrap', {
          method: 'POST',
          body: {
            fullName,
            email,
            password,
            adminPasscode: adminPasscodeConfigured ? adminPasscode : undefined,
          },
        });
        onAuthenticated(res.token, res.user);
      } else {
        const res = await apiRequest<{ token: string; user: AuthUser }>('/api/auth/login', {
          method: 'POST',
          body: { email, password },
        });
        onAuthenticated(res.token, res.user);
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100 flex flex-col">
      <header className="flex items-center justify-between gap-8 px-6 lg:px-10 py-4 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
        <span className="font-display text-lg font-bold tracking-tight whitespace-nowrap shrink-0">
          {brandName}
        </span>
        <div className="flex items-center gap-4 shrink-0">
          <button
            type="button"
            onClick={onToggleTheme}
            aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
            className="inline-flex items-center justify-center w-9 h-9 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            {isDark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
        </div>
      </header>

      <main className="flex-1 grid grid-cols-1 lg:grid-cols-12 max-w-6xl w-full mx-auto px-6 py-12 lg:py-16 gap-12 items-center">
        <section className="lg:col-span-6 space-y-6">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Accounts Receivable · Credit Control · Collection Ledger
          </p>
          <h1
            className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-slate-900 dark:text-white leading-tight"
            style={{ textWrap: 'balance' }}
          >
            Track credit limits, aging invoices, and collections in one ledger.
          </h1>
          <p className="text-base text-slate-600 dark:text-slate-300 leading-relaxed max-w-xl">
            Manage customer credit exposure, record partial or full payments, monitor 30/60/90+ day
            overdue balances, and enforce role-based access across your finance team.
          </p>
          <div className="pt-4 border-t border-slate-200 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-3 gap-6">
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">Aging Analysis</p>
              <p className="mt-1 text-sm font-semibold text-slate-900 dark:text-slate-100">
                0–30 / 31–60 / 90+ Days
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">Access Control</p>
              <p className="mt-1 text-sm font-semibold text-slate-900 dark:text-slate-100">
                Admin · Collector · Viewer
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">Data Storage</p>
              <p className="mt-1 text-sm font-semibold text-slate-900 dark:text-slate-100">
                Supabase PostgreSQL
              </p>
            </div>
          </div>
        </section>

        <section className="lg:col-span-6">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 sm:p-8 max-w-md w-full mx-auto">
            {loadingStatus ? (
              <div className="space-y-4 py-6">
                <div className="h-6 w-44 bg-slate-100 dark:bg-slate-800 rounded animate-pulse" />
                <div className="h-10 w-full bg-slate-100 dark:bg-slate-800 rounded animate-pulse" />
                <div className="h-10 w-full bg-slate-100 dark:bg-slate-800 rounded animate-pulse" />
              </div>
            ) : bootstrapError ? (
              <div className="space-y-4">
                <div className="flex items-center gap-2 text-slate-900 dark:text-white">
                  <LockKeyhole className="w-4 h-4 text-red-600 dark:text-red-400" />
                  <h2 className="font-display text-xl font-semibold">Database Setup Required</h2>
                </div>
                <div
                  role="alert"
                  className="p-3.5 rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 text-sm text-red-700 dark:text-red-300 leading-relaxed"
                >
                  {bootstrapError}
                </div>
                <button
                  type="button"
                  onClick={() => void loadBootstrapStatus()}
                  className="w-full py-2.5 px-4 rounded-lg bg-slate-900 dark:bg-blue-600 text-white text-sm font-medium hover:bg-slate-800 dark:hover:bg-blue-500 transition-colors"
                >
                  Retry Connection
                </button>
              </div>
            ) : (
              <form onSubmit={handleSubmit} className="space-y-5">
                <div className="space-y-1.5">
                  <div className="flex items-center gap-2 text-slate-900 dark:text-white">
                    <LockKeyhole className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                    <h2 className="font-display text-xl font-semibold">
                      {needsAdminSetup ? 'Create Workspace Admin' : `Sign in to ${brandName}`}
                    </h2>
                  </div>
                  <p className="text-sm text-slate-500 dark:text-slate-400">
                    {needsAdminSetup
                      ? 'Set up the primary administrator account to unlock your credit ledger.'
                      : 'Enter your team credentials to access receivables and collections.'}
                  </p>
                </div>

                {error && (
                  <div
                    role="alert"
                    className="p-3 rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 text-sm text-red-700 dark:text-red-300"
                  >
                    {error}
                  </div>
                )}

                {needsAdminSetup && (
                  <div className="space-y-1.5">
                    <label
                      htmlFor="auth-fullname"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                    >
                      Full Name
                    </label>
                    <input
                      id="auth-fullname"
                      type="text"
                      required
                      minLength={2}
                      maxLength={120}
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="Maria Santos"
                      className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
                    />
                  </div>
                )}

                <div className="space-y-1.5">
                  <label
                    htmlFor="auth-email"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                  >
                    Work Email
                  </label>
                  <input
                    id="auth-email"
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="finance@company.com"
                    className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="auth-password"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                  >
                    Password
                  </label>
                  <input
                    id="auth-password"
                    type="password"
                    required
                    minLength={needsAdminSetup ? 8 : 1}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={needsAdminSetup ? 'Minimum 8 characters' : 'Enter password'}
                    className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>

                {needsAdminSetup && adminPasscodeConfigured && (
                  <div className="space-y-1.5">
                    <label
                      htmlFor="auth-passcode"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                    >
                      Server Setup Passcode
                    </label>
                    <input
                      id="auth-passcode"
                      type="password"
                      required
                      value={adminPasscode}
                      onChange={(e) => setAdminPasscode(e.target.value)}
                      placeholder="Required by ADMIN_PASSCODE"
                      className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
                    />
                  </div>
                )}

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full py-2.5 px-4 rounded-lg bg-slate-900 dark:bg-blue-600 text-white text-sm font-medium hover:bg-slate-800 dark:hover:bg-blue-500 disabled:opacity-50 transition-colors"
                >
                  {submitting
                    ? 'Verifying...'
                    : needsAdminSetup
                      ? 'Initialize Admin Account'
                      : 'Sign In'}
                </button>
              </form>
            )}
          </div>
        </section>
      </main>
    </div>
  );
}
