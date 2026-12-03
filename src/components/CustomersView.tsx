import { useMemo, useState, type FormEvent } from 'react';
import { Edit2, Plus, Search, X } from 'lucide-react';
import { apiRequest, formatCurrency, formatShortDate } from '../lib/api.ts';
import type {
  CustomerStatus,
  CustomerWithExposure,
  ReceivableEnriched,
  RiskTier,
  UserRole,
} from '../types/ledger.ts';

interface CustomersViewProps {
  token: string;
  userRole: UserRole;
  customers: CustomerWithExposure[];
  receivables: ReceivableEnriched[];
  loading: boolean;
  onRefresh: () => Promise<void>;
}

export function CustomersView({
  token,
  userRole,
  customers,
  receivables,
  loading,
  onRefresh,
}: CustomersViewProps) {
  const canWrite = userRole === 'admin' || userRole === 'collector';

  const [statusFilter, setStatusFilter] = useState<'all' | CustomerStatus>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [editingCustomer, setEditingCustomer] = useState<CustomerWithExposure | null>(null);
  const [statementCustomer, setStatementCustomer] = useState<CustomerWithExposure | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Form fields
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [contactPerson, setContactPerson] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [creditLimit, setCreditLimit] = useState('100000');
  const [paymentTermsDays, setPaymentTermsDays] = useState('30');
  const [riskTier, setRiskTier] = useState<RiskTier>('low');
  const [status, setStatus] = useState<CustomerStatus>('active');
  const [notes, setNotes] = useState('');

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return customers.filter((c) => {
      if (statusFilter !== 'all' && c.status !== statusFilter) return false;
      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q) ||
        c.code.toLowerCase().includes(q) ||
        c.contactPerson.toLowerCase().includes(q) ||
        c.email.toLowerCase().includes(q)
      );
    });
  }, [customers, statusFilter, searchQuery]);

  const statementReceivables = useMemo(() => {
    if (!statementCustomer) return [];
    return receivables.filter((r) => r.customerId === statementCustomer.id);
  }, [statementCustomer, receivables]);

  function openNewModal() {
    setEditingCustomer(null);
    setCode(`CUST-${String(customers.length + 101)}`);
    setName('');
    setContactPerson('');
    setEmail('');
    setPhone('');
    setCreditLimit('100000');
    setPaymentTermsDays('30');
    setRiskTier('low');
    setStatus('active');
    setNotes('');
    setError(null);
    setModalOpen(true);
  }

  function openEditModal(c: CustomerWithExposure) {
    setEditingCustomer(c);
    setCode(c.code);
    setName(c.name);
    setContactPerson(c.contactPerson);
    setEmail(c.email);
    setPhone(c.phone);
    setCreditLimit(String(c.creditLimit));
    setPaymentTermsDays(String(c.paymentTermsDays));
    setRiskTier(c.riskTier);
    setStatus(c.status);
    setNotes(c.notes);
    setError(null);
    setModalOpen(true);
  }

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSaving(true);
    try {
      const payload = {
        name,
        contactPerson,
        email,
        phone,
        creditLimit: Number(creditLimit),
        paymentTermsDays: Number(paymentTermsDays),
        riskTier,
        status,
        notes,
      };
      if (editingCustomer) {
        await apiRequest(`/api/customers/${editingCustomer.id}`, {
          method: 'PATCH',
          token,
          body: payload,
        });
      } else {
        await apiRequest('/api/customers', {
          method: 'POST',
          token,
          body: { code, ...payload },
        });
      }
      setModalOpen(false);
      await onRefresh();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to save customer.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800/80 rounded-lg w-fit">
          {(['all', 'active', 'on_hold', 'suspended'] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setStatusFilter(tab)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                statusFilter === tab
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {tab === 'all' ? 'All' : tab === 'on_hold' ? 'On Hold' : tab.charAt(0).toUpperCase() + tab.slice(1)}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-3">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search customer or code..."
              className="pl-9 pr-3.5 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 w-60 focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>

          {canWrite && (
            <button
              type="button"
              onClick={openNewModal}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-lg bg-slate-900 dark:bg-blue-600 text-white hover:bg-slate-800 dark:hover:bg-blue-500 transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Customer
            </button>
          )}
        </div>
      </div>

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        {loading ? (
          <div className="p-6 space-y-3">
            {[0, 1, 2].map((row) => (
              <div key={row} className="h-10 bg-slate-100 dark:bg-slate-800 rounded animate-pulse" />
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="p-10 text-center">
            <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              {customers.length === 0 ? 'No customer accounts added yet' : 'No matching customers'}
            </h3>
            <p className="mt-1.5 text-sm text-slate-500 dark:text-slate-400">
              {customers.length === 0
                ? 'Set up customer profiles with credit limits and net payment terms.'
                : 'Adjust your search query or status filter.'}
            </p>
            {customers.length === 0 && canWrite && (
              <button
                type="button"
                onClick={openNewModal}
                className="mt-5 inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-slate-900 dark:bg-blue-600 text-white text-sm font-medium"
              >
                <Plus className="w-4 h-4" />
                Add First Customer
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-100 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400">
                  <th className="py-3 px-5">Customer</th>
                  <th className="py-3 px-4">Contact</th>
                  <th className="py-3 px-4">Terms / Risk</th>
                  <th className="py-3 px-4 text-right">Credit Limit</th>
                  <th className="py-3 px-4 text-right">Open Balance</th>
                  <th className="py-3 px-4 text-right">Utilization</th>
                  <th className="py-3 px-5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
                {filtered.map((c) => {
                  const overLimit = c.creditLimit > 0 && c.openBalance > c.creditLimit;
                  return (
                    <tr
                      key={c.id}
                      className="hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors"
                    >
                      <td className="py-3 px-5">
                        <div className="font-medium text-slate-900 dark:text-white">{c.name}</div>
                        <div className="text-xs font-mono text-slate-500 dark:text-slate-400">
                          {c.code} · {c.status.replace('_', ' ')}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-600 dark:text-slate-300">
                        <div>{c.contactPerson || '—'}</div>
                        <div className="text-slate-500 dark:text-slate-400">
                          {c.email || c.phone || 'No contact info'}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-xs">
                        <span className="font-mono text-slate-700 dark:text-slate-300">
                          Net {c.paymentTermsDays}d
                        </span>
                        <span className="text-slate-400 mx-1.5">·</span>
                        <span
                          className={
                            c.riskTier === 'high'
                              ? 'text-red-600 dark:text-red-400 font-medium'
                              : c.riskTier === 'medium'
                                ? 'text-amber-700 dark:text-amber-400 font-medium'
                                : 'text-emerald-700 dark:text-emerald-400 font-medium'
                          }
                        >
                          {c.riskTier.charAt(0).toUpperCase() + c.riskTier.slice(1)} risk
                        </span>
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                        {formatCurrency(c.creditLimit)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums font-medium text-slate-900 dark:text-white">
                        {formatCurrency(c.openBalance)}
                      </td>
                      <td
                        className={`py-3 px-4 text-right font-mono tabular-nums font-medium ${
                          overLimit
                            ? 'text-red-600 dark:text-red-400'
                            : c.utilizationPercent >= 80
                              ? 'text-amber-700 dark:text-amber-400'
                              : 'text-slate-700 dark:text-slate-300'
                        }`}
                      >
                        {c.utilizationPercent.toFixed(1)}%
                      </td>
                      <td className="py-3 px-5 text-right">
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setStatementCustomer(c)}
                            className="px-2.5 py-1 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
                          >
                            Statement
                          </button>
                          {canWrite && (
                            <button
                              type="button"
                              onClick={() => openEditModal(c)}
                              aria-label={`Edit ${c.name}`}
                              className="p-1.5 text-slate-400 hover:text-slate-800 dark:hover:text-white"
                            >
                              <Edit2 className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Create/Edit Customer Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-lg w-full p-6 max-h-[92vh] overflow-y-auto">
            <div className="flex items-center justify-between pb-4 border-b border-slate-100 dark:border-slate-800">
              <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
                {editingCustomer ? `Edit ${editingCustomer.name}` : 'Add Customer Account'}
              </h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSave} className="mt-4 space-y-4">
              {error && (
                <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-sm text-red-700 dark:text-red-300">
                  {error}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Account Code
                  </label>
                  <input
                    type="text"
                    required
                    disabled={Boolean(editingCustomer)}
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                    pattern="[a-zA-Z0-9_-]+"
                    className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 disabled:opacity-60"
                  />
                </div>
                <div className="sm:col-span-2 space-y-1.5">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Business / Customer Name
                  </label>
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Metro Hardware Supply Corp."
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Contact Person
                  </label>
                  <input
                    type="text"
                    value={contactPerson}
                    onChange={(e) => setContactPerson(e.target.value)}
                    placeholder="Juan Dela Cruz"
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Billing Email
                  </label>
                  <input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="ap@metrohardware.ph"
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Phone
                  </label>
                  <input
                    type="text"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="+63 917 555 0142"
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Credit Limit (PHP)
                  </label>
                  <input
                    type="number"
                    required
                    min="0"
                    step="0.01"
                    value={creditLimit}
                    onChange={(e) => setCreditLimit(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Terms (Days)
                  </label>
                  <input
                    type="number"
                    required
                    min="0"
                    max="365"
                    value={paymentTermsDays}
                    onChange={(e) => setPaymentTermsDays(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Risk Tier
                  </label>
                  <select
                    value={riskTier}
                    onChange={(e) => setRiskTier(e.target.value as RiskTier)}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  >
                    <option value="low">Low</option>
                    <option value="medium">Medium</option>
                    <option value="high">High</option>
                  </select>
                </div>
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Status
                  </label>
                  <select
                    value={status}
                    onChange={(e) => setStatus(e.target.value as CustomerStatus)}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  >
                    <option value="active">Active</option>
                    <option value="on_hold">On Hold</option>
                    <option value="suspended">Suspended</option>
                  </select>
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Credit Notes
                </label>
                <textarea
                  rows={2}
                  maxLength={1000}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>

              <div className="pt-3 flex items-center justify-end gap-3 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 text-sm font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 text-sm font-medium rounded-lg bg-slate-900 dark:bg-blue-600 text-white hover:bg-slate-800 disabled:opacity-50"
                >
                  {saving ? 'Saving...' : editingCustomer ? 'Update Account' : 'Create Customer'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Statement Drawer */}
      {statementCustomer && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex justify-end">
          <div className="bg-white dark:bg-slate-900 border-l border-slate-200 dark:border-slate-800 w-full max-w-xl h-full p-6 overflow-y-auto space-y-6">
            <div className="flex items-start justify-between pb-4 border-b border-slate-100 dark:border-slate-800">
              <div>
                <p className="text-xs font-mono text-slate-500 dark:text-slate-400">
                  Account Statement · {statementCustomer.code}
                </p>
                <h2 className="font-display text-xl font-semibold text-slate-900 dark:text-white mt-0.5">
                  {statementCustomer.name}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setStatementCustomer(null)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-3 gap-4 pb-4 border-b border-slate-100 dark:border-slate-800">
              <div>
                <p className="text-xs text-slate-500 dark:text-slate-400">Credit Limit</p>
                <p className="font-mono tabular-nums font-semibold text-slate-900 dark:text-white mt-1">
                  {formatCurrency(statementCustomer.creditLimit)}
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-500 dark:text-slate-400">Open Balance</p>
                <p className="font-mono tabular-nums font-semibold text-slate-900 dark:text-white mt-1">
                  {formatCurrency(statementCustomer.openBalance)}
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-500 dark:text-slate-400">Overdue</p>
                <p className="font-mono tabular-nums font-semibold text-red-600 dark:text-red-400 mt-1">
                  {formatCurrency(statementCustomer.overdueBalance)}
                </p>
              </div>
            </div>

            <div className="space-y-3">
              <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                Invoices ({statementReceivables.length})
              </h3>
              {statementReceivables.length === 0 ? (
                <p className="text-sm text-slate-500 dark:text-slate-400">
                  No invoices issued for this customer yet.
                </p>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg">
                  {statementReceivables.map((r) => (
                    <div key={r.id} className="p-3.5 flex items-center justify-between gap-4">
                      <div>
                        <p className="font-mono text-sm font-medium text-slate-900 dark:text-white">
                          {r.invoiceNumber}
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          Due {formatShortDate(r.dueDate)} · {r.effectiveStatus}
                        </p>
                      </div>
                      <div className="text-right font-mono tabular-nums">
                        <p className="text-sm font-semibold text-slate-900 dark:text-white">
                          {formatCurrency(r.balance)}
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          of {formatCurrency(r.totalAmount)}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
