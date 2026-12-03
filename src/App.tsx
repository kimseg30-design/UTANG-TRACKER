/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useState } from 'react';
import {
  BarChart3,
  CreditCard,
  FileSpreadsheet,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  Plus,
  Settings,
  ShieldCheck,
  Sun,
  Users,
  X,
} from 'lucide-react';
import { AdminView } from './components/AdminView.tsx';
import { AuthGate } from './components/AuthGate.tsx';
import { CustomersView } from './components/CustomersView.tsx';
import { OverviewView } from './components/OverviewView.tsx';
import { PaymentsView } from './components/PaymentsView.tsx';
import { ReceivablesView } from './components/ReceivablesView.tsx';
import { ReportsView } from './components/ReportsView.tsx';
import { SettingsView } from './components/SettingsView.tsx';
import { ApiError, apiRequest } from './lib/api.ts';
import type {
  AuthUser,
  CustomerWithExposure,
  DashboardAnalytics,
  PaymentEnriched,
  ReceivableEnriched,
  ThemeMode,
  WorkspaceSettings,
} from './types/ledger.ts';

type WorkspaceTab =
  | 'overview'
  | 'receivables'
  | 'customers'
  | 'payments'
  | 'reports'
  | 'governance'
  | 'settings';

const TAB_LABELS: Record<WorkspaceTab, string> = {
  overview: 'Overview',
  receivables: 'Receivables',
  customers: 'Customers & Credit',
  payments: 'Payments',
  reports: 'Reports',
  governance: 'Team & Automations',
  settings: 'Settings',
};

export default function App() {
  const [brandName, setBrandName] = useState('ClaroAR');
  const [isDark, setIsDark] = useState<boolean>(() => {
    try {
      return localStorage.getItem('claroar_theme') === 'dark';
    } catch {
      return false;
    }
  });
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<AuthUser | null>(null);

  const [activeTab, setActiveTab] = useState<WorkspaceTab>('overview');
  const [receivablesFilter, setReceivablesFilter] = useState<string>('all');
  const [createReceivableOpen, setCreateReceivableOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [analytics, setAnalytics] = useState<DashboardAnalytics | null>(null);
  const [customers, setCustomers] = useState<CustomerWithExposure[]>([]);
  const [receivables, setReceivables] = useState<ReceivableEnriched[]>([]);
  const [payments, setPayments] = useState<PaymentEnriched[]>([]);
  const [loadingData, setLoadingData] = useState(false);
  const [dataError, setDataError] = useState<string | null>(null);

  const applyTheme = useCallback((mode: ThemeMode) => {
    setIsDark(mode === 'dark');
    try {
      localStorage.setItem('claroar_theme', mode);
    } catch {
      // Ignore storage access restriction
    }
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', isDark);
  }, [isDark]);

  useEffect(() => {
    document.title = `${brandName} — Credit & Receivable Tracker`;
  }, [brandName]);

  useEffect(() => {
    let active = true;
    apiRequest<{ settings: WorkspaceSettings }>('/api/settings')
      .then((res) => {
        if (!active || !res.settings) return;
        setBrandName(res.settings.brandName || 'ClaroAR');
        try {
          if (!localStorage.getItem('claroar_theme')) {
            setIsDark(res.settings.theme === 'dark');
          }
        } catch {
          setIsDark(res.settings.theme === 'dark');
        }
      })
      .catch(() => {
        // Keep defaults if settings fetch fails
      });
    return () => {
      active = false;
    };
  }, []);

  const handleSignOut = useCallback(() => {
    setToken(null);
    setUser(null);
    setAnalytics(null);
    setCustomers([]);
    setReceivables([]);
    setPayments([]);
    setActiveTab('overview');
  }, []);

  const refreshAllData = useCallback(async () => {
    if (!token) return;
    setLoadingData(true);
    setDataError(null);
    try {
      const [analyticsRes, custRes, recRes, payRes] = await Promise.all([
        apiRequest<DashboardAnalytics>('/api/analytics', { token }),
        apiRequest<{ customers: CustomerWithExposure[] }>('/api/customers', { token }),
        apiRequest<{ receivables: ReceivableEnriched[] }>('/api/receivables', { token }),
        apiRequest<{ payments: PaymentEnriched[] }>('/api/payments', { token }),
      ]);
      setAnalytics(analyticsRes);
      setCustomers(custRes.customers);
      setReceivables(recRes.receivables);
      setPayments(payRes.payments);
    } catch (err: unknown) {
      if (err instanceof ApiError && err.status === 401) {
        handleSignOut();
        return;
      }
      setDataError(err instanceof Error ? err.message : 'Unable to load ledger data.');
    } finally {
      setLoadingData(false);
    }
  }, [token, handleSignOut]);

  useEffect(() => {
    if (token) {
      void refreshAllData();
    }
  }, [token, refreshAllData]);

  if (!token || !user) {
    return (
      <AuthGate
        brandName={brandName}
        isDark={isDark}
        onToggleTheme={() => applyTheme(isDark ? 'light' : 'dark')}
        onAuthenticated={(newToken, newUser) => {
          setToken(newToken);
          setUser(newUser);
        }}
      />
    );
  }

  const canWrite = user.role === 'admin' || user.role === 'collector';

  const navItems: Array<{ id: WorkspaceTab; label: string; icon: typeof LayoutDashboard }> = [
    { id: 'overview', label: 'Overview', icon: LayoutDashboard },
    { id: 'receivables', label: 'Receivables', icon: FileSpreadsheet },
    { id: 'customers', label: 'Customers', icon: Users },
    { id: 'payments', label: 'Payments', icon: CreditCard },
    { id: 'reports', label: 'Reports', icon: BarChart3 },
  ];

  if (canWrite) {
    navItems.push({ id: 'governance', label: 'Team & Webhooks', icon: ShieldCheck });
  }
  navItems.push({ id: 'settings', label: 'Settings', icon: Settings });

  function selectTab(tab: WorkspaceTab) {
    setActiveTab(tab);
    setMobileMenuOpen(false);
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100 flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:flex-col w-64 shrink-0 border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
        <div className="px-6 py-5 border-b border-slate-100 dark:border-slate-800">
          <span className="font-display text-lg font-bold tracking-tight text-slate-900 dark:text-white truncate block">
            {brandName}
          </span>
        </div>

        <nav className="flex-1 px-3 py-4 space-y-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => selectTab(item.id)}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-slate-900 text-white dark:bg-blue-600'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-100 dark:border-slate-800 space-y-3">
          <div>
            <p className="text-sm font-medium text-slate-900 dark:text-white truncate">
              {user.fullName}
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
              {user.email} · {user.role}
            </p>
          </div>
          <button
            type="button"
            onClick={handleSignOut}
            className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign Out
          </button>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden bg-slate-950/50 flex">
          <aside className="w-64 bg-white dark:bg-slate-900 h-full border-r border-slate-200 dark:border-slate-800 flex flex-col">
            <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
              <span className="font-display text-lg font-bold truncate">{brandName}</span>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                aria-label="Close navigation"
                className="p-1 text-slate-500"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <nav className="flex-1 px-3 py-4 space-y-1">
              {navItems.map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => selectTab(item.id)}
                    className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors ${
                      active
                        ? 'bg-slate-900 text-white dark:bg-blue-600'
                        : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>
            <div className="p-4 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={handleSignOut}
                className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium"
              >
                <LogOut className="w-3.5 h-3.5" />
                Sign Out
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-5 lg:px-8 py-3.5 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation"
              className="lg:hidden p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300"
            >
              <Menu className="w-4 h-4" />
            </button>
            <div className="flex items-center gap-2 text-sm truncate">
              <span className="text-slate-500 dark:text-slate-400 truncate max-w-[180px]">{brandName}</span>
              <span className="text-slate-400">/</span>
              <h1 className="font-display font-semibold text-slate-900 dark:text-white truncate">
                {TAB_LABELS[activeTab]}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => applyTheme(isDark ? 'light' : 'dark')}
              aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
              className="inline-flex items-center justify-center w-9 h-9 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            >
              {isDark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>

            {canWrite && (
              <button
                type="button"
                onClick={() => {
                  setActiveTab('receivables');
                  setCreateReceivableOpen(true);
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-slate-900 dark:bg-blue-600 text-white text-xs font-medium hover:bg-slate-800 dark:hover:bg-blue-500 transition-colors whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                New Receivable
              </button>
            )}
          </div>
        </header>

        <main className="flex-1 p-5 lg:p-8 max-w-7xl w-full mx-auto">
          {dataError && (
            <div
              role="alert"
              className="mb-6 p-3.5 rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-sm text-red-700 dark:text-red-300"
            >
              {dataError}
            </div>
          )}

          {activeTab === 'overview' && (
            <OverviewView
              analytics={analytics}
              loading={loadingData && !analytics}
              canWrite={canWrite}
              onCreateCustomer={() => setActiveTab('customers')}
              onCreateReceivable={() => {
                setActiveTab('receivables');
                setCreateReceivableOpen(true);
              }}
              onNavigateReceivables={(filter) => {
                setReceivablesFilter(filter || 'all');
                setActiveTab('receivables');
              }}
              onNavigateCustomers={() => setActiveTab('customers')}
            />
          )}

          {activeTab === 'receivables' && (
            <ReceivablesView
              token={token}
              userRole={user.role}
              receivables={receivables}
              customers={customers}
              loading={loadingData && receivables.length === 0}
              initialFilter={receivablesFilter}
              createModalOpen={createReceivableOpen}
              onOpenCreateModal={() => setCreateReceivableOpen(true)}
              onCloseCreateModal={() => setCreateReceivableOpen(false)}
              onRefresh={refreshAllData}
              onNavigateCustomers={() => setActiveTab('customers')}
            />
          )}

          {activeTab === 'customers' && (
            <CustomersView
              token={token}
              userRole={user.role}
              customers={customers}
              receivables={receivables}
              loading={loadingData && customers.length === 0}
              onRefresh={refreshAllData}
            />
          )}

          {activeTab === 'payments' && (
            <PaymentsView payments={payments} loading={loadingData && payments.length === 0} />
          )}

          {activeTab === 'reports' && <ReportsView token={token} userRole={user.role} />}

          {activeTab === 'governance' && canWrite && (
            <AdminView token={token} currentUser={user} />
          )}

          {activeTab === 'settings' && (
            <SettingsView
              token={token}
              userRole={user.role}
              brandName={brandName}
              isDark={isDark}
              onChangeTheme={applyTheme}
              onSettingsUpdated={(updated) => {
                setBrandName(updated.brandName);
                applyTheme(updated.theme);
              }}
              onDataDeleted={refreshAllData}
            />
          )}
        </main>
      </div>
    </div>
  );
}
