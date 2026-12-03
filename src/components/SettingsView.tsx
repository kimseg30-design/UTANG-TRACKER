import { useEffect, useState, type FormEvent } from 'react';
import { Check, Moon, Sun, Trash2, X } from 'lucide-react';
import { apiRequest } from '../lib/api.ts';
import type { DeleteDataScope, ThemeMode, UserRole, WorkspaceSettings } from '../types/ledger.ts';

interface SettingsViewProps {
  token: string;
  userRole: UserRole;
  brandName: string;
  isDark: boolean;
  onChangeTheme: (mode: ThemeMode) => void;
  onSettingsUpdated: (settings: WorkspaceSettings) => void;
  onDataDeleted: () => Promise<void>;
}

export function SettingsView({
  token,
  userRole,
  brandName,
  isDark,
  onChangeTheme,
  onSettingsUpdated,
  onDataDeleted,
}: SettingsViewProps) {
  const isAdmin = userRole === 'admin';

  const [headerInput, setHeaderInput] = useState(brandName);
  const [savingHeader, setSavingHeader] = useState(false);
  const [savingTheme, setSavingTheme] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [deleteScope, setDeleteScope] = useState<DeleteDataScope>('transactions');
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [confirmWord, setConfirmWord] = useState('');
  const [adminPassword, setAdminPassword] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  useEffect(() => {
    setHeaderInput(brandName);
  }, [brandName]);

  async function handleSaveHeader(e: FormEvent) {
    e.preventDefault();
    if (!isAdmin) return;
    setError(null);
    setNotice(null);
    setSavingHeader(true);
    try {
      const res = await apiRequest<{ settings: WorkspaceSettings }>('/api/settings', {
        method: 'PATCH',
        token,
        body: { brandName: headerInput },
      });
      onSettingsUpdated(res.settings);
      setNotice(`Workspace header updated to "${res.settings.brandName}".`);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to update workspace header.');
    } finally {
      setSavingHeader(false);
    }
  }

  async function handleResetHeader() {
    if (!isAdmin) return;
    setError(null);
    setNotice(null);
    setSavingHeader(true);
    try {
      const res = await apiRequest<{ settings: WorkspaceSettings }>('/api/settings', {
        method: 'PATCH',
        token,
        body: { brandName: 'ClaroAR' },
      });
      onSettingsUpdated(res.settings);
      setHeaderInput(res.settings.brandName);
      setNotice('Workspace header reset to "ClaroAR".');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to reset workspace header.');
    } finally {
      setSavingHeader(false);
    }
  }

  async function handleSelectTheme(mode: ThemeMode) {
    onChangeTheme(mode);
    setError(null);
    setNotice(null);
    if (!isAdmin) {
      setNotice(`Theme switched to ${mode} mode for this session.`);
      return;
    }
    setSavingTheme(true);
    try {
      const res = await apiRequest<{ settings: WorkspaceSettings }>('/api/settings', {
        method: 'PATCH',
        token,
        body: { theme: mode },
      });
      onSettingsUpdated(res.settings);
      setNotice(`Default workspace theme saved as ${mode} mode.`);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Theme applied locally, but server save failed.');
    } finally {
      setSavingTheme(false);
    }
  }

  function openDeleteModal() {
    setConfirmWord('');
    setAdminPassword('');
    setDeleteError(null);
    setDeleteModalOpen(true);
  }

  async function handleDeleteData(e: FormEvent) {
    e.preventDefault();
    setDeleteError(null);
    setNotice(null);
    setDeleting(true);
    try {
      await apiRequest<{ ok: boolean; scope: DeleteDataScope }>('/api/admin/delete-data', {
        method: 'POST',
        token,
        body: {
          scope: deleteScope,
          confirmationText: confirmWord,
          password: adminPassword,
        },
      });
      setDeleteModalOpen(false);
      setConfirmWord('');
      setAdminPassword('');
      await onDataDeleted();
      setNotice(
        deleteScope === 'all_ledger'
          ? 'All customers, receivables, payments, webhooks, and prior logs have been permanently deleted.'
          : 'All receivables and payment transactions have been permanently deleted.'
      );
    } catch (err: unknown) {
      setDeleteError(err instanceof Error ? err.message : 'Failed to delete workspace data.');
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className="space-y-6 max-w-3xl">
      {error && (
        <div
          role="alert"
          className="p-3.5 rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-sm text-red-700 dark:text-red-300"
        >
          {error}
        </div>
      )}

      {notice && (
        <div className="p-3.5 rounded-lg border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/40 text-sm text-emerald-800 dark:text-emerald-300">
          {notice}
        </div>
      )}

      {/* Workspace Header Branding */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
        <div className="space-y-1">
          <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
            Header Branding
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Update the brand title shown in the sidebar, top header bar, sign-in screen, and browser tab · Administrator control
          </p>
        </div>

        {isAdmin ? (
          <form onSubmit={handleSaveHeader} className="space-y-4">
            <div className="space-y-1.5">
              <label
                htmlFor="settings-brand-name"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Header Title
              </label>
              <div className="flex flex-col sm:flex-row gap-3">
                <input
                  id="settings-brand-name"
                  type="text"
                  required
                  minLength={2}
                  maxLength={40}
                  value={headerInput}
                  onChange={(e) => setHeaderInput(e.target.value)}
                  placeholder="ClaroAR"
                  className="flex-1 px-3.5 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="submit"
                    disabled={savingHeader || headerInput.trim().length < 2}
                    className="inline-flex items-center justify-center px-4 py-2 rounded-lg bg-slate-900 dark:bg-blue-600 text-white text-xs font-medium hover:bg-slate-800 dark:hover:bg-blue-500 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
                  >
                    {savingHeader ? 'Saving...' : 'Save Header'}
                  </button>
                  {brandName !== 'ClaroAR' && (
                    <button
                      type="button"
                      disabled={savingHeader}
                      onClick={() => void handleResetHeader()}
                      className="inline-flex items-center justify-center px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
                    >
                      Reset Default
                    </button>
                  )}
                </div>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Current header: <span className="font-medium text-slate-800 dark:text-slate-200">{brandName}</span>
              </p>
            </div>
          </form>
        ) : (
          <p className="text-sm text-slate-600 dark:text-slate-300">
            Current header title: <span className="font-semibold text-slate-900 dark:text-white">{brandName}</span>. Only an administrator can rename the workspace header.
          </p>
        )}
      </section>

      {/* Theme Selection */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
        <div className="space-y-1">
          <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
            Appearance &amp; Theme
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Choose between crisp light surfaces or low-glare dark slate across all ledger views
            {savingTheme ? ' · Saving...' : ''}
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <button
            type="button"
            onClick={() => void handleSelectTheme('light')}
            className={`text-left p-4 rounded-xl border transition-colors flex items-start justify-between gap-3 ${
              !isDark
                ? 'border-blue-600 bg-blue-50/50 dark:bg-blue-950/30'
                : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
            }`}
          >
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
                <Sun className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                <span>Light Mode</span>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Crisp white cards on soft neutral slate canvas
              </p>
            </div>
            {!isDark && <Check className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />}
          </button>

          <button
            type="button"
            onClick={() => void handleSelectTheme('dark')}
            className={`text-left p-4 rounded-xl border transition-colors flex items-start justify-between gap-3 ${
              isDark
                ? 'border-blue-500 bg-blue-950/30'
                : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
            }`}
          >
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
                <Moon className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                <span>Dark Mode</span>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Deep slate workspace optimized for low-light desks
              </p>
            </div>
            {isDark && <Check className="w-4 h-4 text-blue-400 shrink-0 mt-0.5" />}
          </button>
        </div>
      </section>

      {/* Delete Data (Admin Only) */}
      {isAdmin && (
        <section className="bg-white dark:bg-slate-900 border border-red-200 dark:border-red-900/60 rounded-xl p-6 space-y-5">
          <div className="space-y-1">
            <h2 className="font-display text-base font-semibold text-red-700 dark:text-red-400">
              Delete Data
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Permanently clear ledger records from the database · User accounts and header settings are preserved
            </p>
          </div>

          <div className="space-y-3">
            <label className="flex items-start gap-3 p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/40">
              <input
                type="radio"
                name="delete-scope"
                checked={deleteScope === 'transactions'}
                onChange={() => setDeleteScope('transactions')}
                className="mt-1"
              />
              <div>
                <p className="text-sm font-medium text-slate-900 dark:text-white">
                  Delete Receivables &amp; Payments Only
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Clears all invoices and payment records while keeping customer profiles, credit limits, and webhooks intact.
                </p>
              </div>
            </label>

            <label className="flex items-start gap-3 p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/40">
              <input
                type="radio"
                name="delete-scope"
                checked={deleteScope === 'all_ledger'}
                onChange={() => setDeleteScope('all_ledger')}
                className="mt-1"
              />
              <div>
                <p className="text-sm font-medium text-slate-900 dark:text-white">
                  Delete All Ledger Data
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Removes all customers, receivables, payments, webhooks, and previous audit logs for a clean reset.
                </p>
              </div>
            </label>
          </div>

          <div className="pt-1 flex justify-end">
            <button
              type="button"
              onClick={openDeleteModal}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-red-600 text-white text-xs font-medium hover:bg-red-700 transition-colors whitespace-nowrap shrink-0"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Delete Data
            </button>
          </div>
        </section>
      )}

      {/* Confirm Delete Modal */}
      {deleteModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-md w-full p-6">
            <div className="flex items-center justify-between pb-4 border-b border-slate-100 dark:border-slate-800">
              <div>
                <h2 className="font-display text-lg font-semibold text-red-700 dark:text-red-400">
                  Confirm Permanent Deletion
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  This action cannot be undone
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDeleteModalOpen(false)}
                aria-label="Close modal"
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleDeleteData} className="mt-4 space-y-4">
              {deleteError && (
                <div
                  role="alert"
                  className="p-3 rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-xs text-red-700 dark:text-red-300"
                >
                  {deleteError}
                </div>
              )}

              <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                {deleteScope === 'all_ledger'
                  ? 'You are about to permanently delete all customers, receivables, payments, webhooks, and prior audit logs. Team user accounts will remain active.'
                  : 'You are about to permanently delete all receivables and payment transactions. Customer profiles and team accounts will remain intact.'}
              </p>

              <div className="space-y-1.5">
                <label
                  htmlFor="delete-confirm-word"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Type <span className="font-mono font-semibold">DELETE</span> to confirm
                </label>
                <input
                  id="delete-confirm-word"
                  type="text"
                  required
                  value={confirmWord}
                  onChange={(e) => setConfirmWord(e.target.value)}
                  placeholder="DELETE"
                  className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="delete-admin-password"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Administrator Password
                </label>
                <input
                  id="delete-admin-password"
                  type="password"
                  required
                  value={adminPassword}
                  onChange={(e) => setAdminPassword(e.target.value)}
                  placeholder="Verify your password"
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                />
              </div>

              <div className="pt-3 flex items-center justify-end gap-3 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setDeleteModalOpen(false)}
                  className="px-4 py-2 text-sm font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={deleting || confirmWord.trim() !== 'DELETE' || !adminPassword}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium rounded-lg bg-red-600 text-white hover:bg-red-700 disabled:opacity-50"
                >
                  <Trash2 className="w-4 h-4" />
                  {deleting ? 'Deleting...' : 'Confirm Delete'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
