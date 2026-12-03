import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Plus, Send, Trash2 } from 'lucide-react';
import { apiRequest, formatShortDate } from '../lib/api.ts';
import type {
  AuditLog,
  AuthUser,
  UserRole,
  WebhookEndpoint,
  WebhookEventType,
} from '../types/ledger.ts';

interface AdminViewProps {
  token: string;
  currentUser: AuthUser;
}

const EVENT_TYPES: Array<{ value: WebhookEventType; label: string }> = [
  { value: 'receivable.created', label: 'Receivable Issued' },
  { value: 'payment.recorded', label: 'Payment Recorded' },
  { value: 'credit.limit_exceeded', label: 'Credit Limit Exceeded' },
  { value: 'receivable.overdue', label: 'Receivable Overdue' },
];

export function AdminView({ token, currentUser }: AdminViewProps) {
  const isAdmin = currentUser.role === 'admin';
  const [users, setUsers] = useState<AuthUser[]>([]);
  const [webhooks, setWebhooks] = useState<WebhookEndpoint[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // New Team User state
  const [newFullName, setNewFullName] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newRole, setNewRole] = useState<UserRole>('collector');
  const [creatingUser, setCreatingUser] = useState(false);

  // New Webhook state
  const [hookName, setHookName] = useState('');
  const [hookUrl, setHookUrl] = useState('');
  const [hookEvent, setHookEvent] = useState<WebhookEventType>('payment.recorded');
  const [creatingHook, setCreatingHook] = useState(false);

  const loadAdminData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const logsRes = await apiRequest<{ logs: AuditLog[] }>('/api/audit-logs', { token });
      setAuditLogs(logsRes.logs);

      if (isAdmin) {
        const [usersRes, hooksRes] = await Promise.all([
          apiRequest<{ users: AuthUser[] }>('/api/users', { token }),
          apiRequest<{ webhooks: WebhookEndpoint[] }>('/api/webhooks', { token }),
        ]);
        setUsers(usersRes.users);
        setWebhooks(hooksRes.webhooks);
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load governance data.');
    } finally {
      setLoading(false);
    }
  }, [token, isAdmin]);

  useEffect(() => {
    void loadAdminData();
  }, [loadAdminData]);

  async function handleAddUser(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setCreatingUser(true);
    try {
      await apiRequest('/api/users', {
        method: 'POST',
        token,
        body: {
          fullName: newFullName,
          email: newEmail,
          password: newPassword,
          role: newRole,
        },
      });
      setNewFullName('');
      setNewEmail('');
      setNewPassword('');
      setNotice('Team member added.');
      await loadAdminData();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not add team member.');
    } finally {
      setCreatingUser(false);
    }
  }

  async function handleToggleUser(u: AuthUser) {
    setError(null);
    try {
      await apiRequest(`/api/users/${u.id}`, {
        method: 'PATCH',
        token,
        body: { isActive: !u.isActive },
      });
      await loadAdminData();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not update user.');
    }
  }

  async function handleAddWebhook(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setCreatingHook(true);
    try {
      await apiRequest('/api/webhooks', {
        method: 'POST',
        token,
        body: {
          name: hookName,
          targetUrl: hookUrl,
          eventType: hookEvent,
        },
      });
      setHookName('');
      setHookUrl('');
      setNotice('Webhook endpoint registered.');
      await loadAdminData();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not register webhook.');
    } finally {
      setCreatingHook(false);
    }
  }

  async function handleTestWebhook(id: string) {
    setError(null);
    setNotice(null);
    try {
      const res = await apiRequest<{ results: Array<{ id: string; status: string }> }>(
        `/api/webhooks/${id}/test`,
        { method: 'POST', token }
      );
      setNotice(`Test delivery result: ${res.results[0]?.status ?? 'Dispatched'}`);
      await loadAdminData();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Webhook test failed.');
    }
  }

  async function handleDeleteWebhook(id: string) {
    setError(null);
    try {
      await apiRequest(`/api/webhooks/${id}`, { method: 'DELETE', token });
      await loadAdminData();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not remove webhook.');
    }
  }

  return (
    <div className="space-y-8">
      {error && (
        <div
          role="alert"
          className="p-3 rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-sm text-red-700 dark:text-red-300"
        >
          {error}
        </div>
      )}
      {notice && (
        <div className="p-3 rounded-lg border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/40 text-sm text-emerald-800 dark:text-emerald-300">
          {notice}
        </div>
      )}

      {isAdmin && (
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Team & RBAC */}
          <div className="lg:col-span-6 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                Team &amp; Role-Based Access Control
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Assign Admin, Collector, or read-only Viewer permissions
              </p>
            </div>

            <form onSubmit={handleAddUser} className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
              <input
                type="text"
                required
                minLength={2}
                placeholder="Full name"
                value={newFullName}
                onChange={(e) => setNewFullName(e.target.value)}
                className="px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
              <input
                type="email"
                required
                placeholder="Work email"
                value={newEmail}
                onChange={(e) => setNewEmail(e.target.value)}
                className="px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
              <input
                type="password"
                required
                minLength={8}
                placeholder="Initial password (min 8 chars)"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
              <div className="flex gap-2">
                <select
                  value={newRole}
                  onChange={(e) => setNewRole(e.target.value as UserRole)}
                  className="flex-1 px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  <option value="collector">Collector</option>
                  <option value="viewer">Viewer</option>
                  <option value="admin">Admin</option>
                </select>
                <button
                  type="submit"
                  disabled={creatingUser}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg bg-slate-900 dark:bg-blue-600 text-white hover:bg-slate-800 whitespace-nowrap shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add User
                </button>
              </div>
            </form>

            <div className="divide-y divide-slate-100 dark:divide-slate-800 border-t border-slate-100 dark:border-slate-800 pt-2">
              {users.map((u) => (
                <div key={u.id} className="py-3 flex items-center justify-between gap-4">
                  <div>
                    <div className="text-sm font-medium text-slate-900 dark:text-white">
                      {u.fullName}
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400">
                      {u.email} · <span className="font-medium">{u.role}</span> ·{' '}
                      {u.isActive ? 'Active' : 'Disabled'}
                    </div>
                  </div>
                  {u.id !== currentUser.id && (
                    <button
                      type="button"
                      onClick={() => handleToggleUser(u)}
                      className="px-2.5 py-1 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
                    >
                      {u.isActive ? 'Disable' : 'Activate'}
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>

          {/* Webhooks */}
          <div className="lg:col-span-6 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                Outbound Webhooks &amp; Automations
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Notify Slack, ERP, or billing tools on payment and credit limit events
              </p>
            </div>

            <form onSubmit={handleAddWebhook} className="space-y-3 pt-2">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input
                  type="text"
                  required
                  placeholder="Webhook name (e.g. Finance Slack)"
                  value={hookName}
                  onChange={(e) => setHookName(e.target.value)}
                  className="px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
                <select
                  value={hookEvent}
                  onChange={(e) => setHookEvent(e.target.value as WebhookEventType)}
                  className="px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  {EVENT_TYPES.map((ev) => (
                    <option key={ev.value} value={ev.value}>
                      {ev.label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex gap-2">
                <input
                  type="url"
                  required
                  placeholder="https://hooks.example.com/receivables"
                  value={hookUrl}
                  onChange={(e) => setHookUrl(e.target.value)}
                  className="flex-1 px-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
                <button
                  type="submit"
                  disabled={creatingHook}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg bg-slate-900 dark:bg-blue-600 text-white hover:bg-slate-800 whitespace-nowrap shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add Hook
                </button>
              </div>
            </form>

            {webhooks.length === 0 ? (
              <p className="text-sm text-slate-500 dark:text-slate-400 pt-2 border-t border-slate-100 dark:border-slate-800">
                No outbound webhook endpoints configured yet.
              </p>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800 border-t border-slate-100 dark:border-slate-800 pt-2">
                {webhooks.map((w) => (
                  <div key={w.id} className="py-3 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-slate-900 dark:text-white truncate">
                        {w.name}
                      </div>
                      <div className="text-xs font-mono text-slate-500 dark:text-slate-400 truncate">
                        {w.eventType} · {w.targetUrl}
                      </div>
                      {w.lastStatus && (
                        <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                          Last delivery: {w.lastStatus}
                        </div>
                      )}
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleTestWebhook(w.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                      >
                        <Send className="w-3 h-3" />
                        Test
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteWebhook(w.id)}
                        aria-label={`Remove ${w.name}`}
                        className="p-1.5 text-slate-400 hover:text-red-600"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      )}

      {/* Audit Trail */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-100 dark:border-slate-800">
          <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
            Activity &amp; Audit Trail
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Server-recorded ledger mutations, credit updates, and access changes
          </p>
        </div>

        {loading ? (
          <div className="p-6 space-y-2">
            {[0, 1, 2].map((i) => (
              <div key={i} className="h-9 bg-slate-100 dark:bg-slate-800 rounded animate-pulse" />
            ))}
          </div>
        ) : auditLogs.length === 0 ? (
          <div className="p-6 text-sm text-slate-500 dark:text-slate-400">
            No audit records recorded yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-100 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400">
                  <th className="py-3 px-6">Timestamp</th>
                  <th className="py-3 px-4">Actor</th>
                  <th className="py-3 px-4">Action</th>
                  <th className="py-3 px-6">Summary</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
                {auditLogs.map((log) => (
                  <tr key={log.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="py-2.5 px-6 font-mono text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">
                      {formatShortDate(log.createdAt)}
                    </td>
                    <td className="py-2.5 px-4 text-xs text-slate-700 dark:text-slate-300 whitespace-nowrap">
                      {log.actorEmail} · {log.actorRole}
                    </td>
                    <td className="py-2.5 px-4 font-mono text-xs text-slate-700 dark:text-slate-300 whitespace-nowrap">
                      {log.action}
                    </td>
                    <td className="py-2.5 px-6 text-xs text-slate-600 dark:text-slate-300">
                      {log.summary}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
