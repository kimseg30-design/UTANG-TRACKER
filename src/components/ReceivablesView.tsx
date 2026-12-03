import { useMemo, useState, type ChangeEvent, type FormEvent } from 'react';
import { Download, FileText, Plus, Search, Trash2, X } from 'lucide-react';
import {
  addDaysIsoDate,
  apiRequest,
  formatCurrency,
  formatShortDate,
  todayIsoDate,
} from '../lib/api.ts';
import type {
  CustomerWithExposure,
  PaymentMethod,
  ReceivableEnriched,
  ReceivableStatus,
  UserRole,
} from '../types/ledger.ts';

interface ReceivablesViewProps {
  token: string;
  userRole: UserRole;
  receivables: ReceivableEnriched[];
  customers: CustomerWithExposure[];
  loading: boolean;
  initialFilter?: string;
  createModalOpen: boolean;
  onOpenCreateModal: () => void;
  onCloseCreateModal: () => void;
  onRefresh: () => Promise<void>;
  onNavigateCustomers: () => void;
}

const STATUS_TABS: Array<{ id: 'all' | ReceivableStatus; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'unpaid', label: 'Unpaid' },
  { id: 'partial', label: 'Partial' },
  { id: 'overdue', label: 'Overdue' },
  { id: 'disputed', label: 'Disputed' },
  { id: 'paid', label: 'Paid' },
];

const PAYMENT_METHODS: Array<{ value: PaymentMethod; label: string }> = [
  { value: 'bank_transfer', label: 'Bank Transfer' },
  { value: 'gcash', label: 'GCash / E-Wallet' },
  { value: 'check', label: 'Check' },
  { value: 'cash', label: 'Cash' },
  { value: 'card', label: 'Card' },
];

export function ReceivablesView({
  token,
  userRole,
  receivables,
  customers,
  loading,
  initialFilter,
  createModalOpen,
  onOpenCreateModal,
  onCloseCreateModal,
  onRefresh,
  onNavigateCustomers,
}: ReceivablesViewProps) {
  const canWrite = userRole === 'admin' || userRole === 'collector';
  const isAdmin = userRole === 'admin';

  const [statusFilter, setStatusFilter] = useState<'all' | ReceivableStatus>(
    (initialFilter as 'all' | ReceivableStatus) || 'all'
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  // Create receivable form state
  const [invoiceNumber, setInvoiceNumber] = useState(() => `INV-${Date.now().toString().slice(-6)}`);
  const [customerId, setCustomerId] = useState('');
  const [description, setDescription] = useState('');
  const [issueDate, setIssueDate] = useState(() => todayIsoDate());
  const [dueDate, setDueDate] = useState(() => addDaysIsoDate(todayIsoDate(), 30));
  const [totalAmount, setTotalAmount] = useState('');
  const [attachmentName, setAttachmentName] = useState<string | null>(null);
  const [attachmentMime, setAttachmentMime] = useState<string | null>(null);
  const [attachmentDataUrl, setAttachmentDataUrl] = useState<string | null>(null);
  const [submittingCreate, setSubmittingCreate] = useState(false);

  // Payment modal state
  const [payingReceivable, setPayingReceivable] = useState<ReceivableEnriched | null>(null);
  const [payAmount, setPayAmount] = useState('');
  const [payDate, setPayDate] = useState(() => todayIsoDate());
  const [payMethod, setPayMethod] = useState<PaymentMethod>('bank_transfer');
  const [payRef, setPayRef] = useState('');
  const [payNotes, setPayNotes] = useState('');
  const [submittingPayment, setSubmittingPayment] = useState(false);

  // Attachment preview state
  const [previewReceivable, setPreviewReceivable] = useState<ReceivableEnriched | null>(null);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return receivables.filter((r) => {
      if (statusFilter !== 'all' && r.effectiveStatus !== statusFilter) return false;
      if (!q) return true;
      return (
        r.invoiceNumber.toLowerCase().includes(q) ||
        r.customerName.toLowerCase().includes(q) ||
        r.customerCode.toLowerCase().includes(q) ||
        r.description.toLowerCase().includes(q)
      );
    });
  }, [receivables, statusFilter, searchQuery]);

  function handleSelectCustomer(id: string) {
    setCustomerId(id);
    const cust = customers.find((c) => c.id === id);
    if (cust) {
      setDueDate(addDaysIsoDate(issueDate, cust.paymentTermsDays));
    }
  }

  function handleIssueDateChange(val: string) {
    setIssueDate(val);
    const cust = customers.find((c) => c.id === customerId);
    if (cust && val) {
      setDueDate(addDaysIsoDate(val, cust.paymentTermsDays));
    }
  }

  function handleFileUpload(e: ChangeEvent<HTMLInputElement>) {
    setActionError(null);
    const file = e.target.files?.[0];
    if (!file) {
      setAttachmentName(null);
      setAttachmentMime(null);
      setAttachmentDataUrl(null);
      return;
    }
    const allowed = ['application/pdf', 'image/png', 'image/jpeg', 'image/webp'];
    if (!allowed.includes(file.type)) {
      setActionError('Only PDF, PNG, JPEG, or WebP attachments are supported.');
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      setActionError('Attachment exceeds the 2MB limit.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setAttachmentName(file.name);
      setAttachmentMime(file.type);
      setAttachmentDataUrl(typeof reader.result === 'string' ? reader.result : null);
    };
    reader.readAsDataURL(file);
  }

  async function handleCreateSubmit(e: FormEvent) {
    e.preventDefault();
    setActionError(null);
    setActionSuccess(null);
    setSubmittingCreate(true);
    try {
      const parsedAmount = Number(totalAmount);
      const res = await apiRequest<{ creditLimitExceeded: boolean; customerName: string }>(
        '/api/receivables',
        {
          method: 'POST',
          token,
          body: {
            invoiceNumber,
            customerId,
            description,
            issueDate,
            dueDate,
            totalAmount: parsedAmount,
            attachmentName,
            attachmentMime,
            attachmentDataUrl,
          },
        }
      );
      setInvoiceNumber(`INV-${Date.now().toString().slice(-6)}`);
      setDescription('');
      setTotalAmount('');
      setAttachmentName(null);
      setAttachmentMime(null);
      setAttachmentDataUrl(null);
      onCloseCreateModal();
      await onRefresh();
      setActionSuccess(
        res.creditLimitExceeded
          ? `Receivable created. Note: ${res.customerName} has exceeded their configured credit limit.`
          : 'Receivable created and added to the ledger.'
      );
    } catch (err: unknown) {
      setActionError(err instanceof Error ? err.message : 'Failed to create receivable.');
    } finally {
      setSubmittingCreate(false);
    }
  }

  function openPaymentModal(rec: ReceivableEnriched) {
    setPayingReceivable(rec);
    setPayAmount(rec.balance.toFixed(2));
    setPayDate(todayIsoDate());
    setPayMethod('bank_transfer');
    setPayRef('');
    setPayNotes('');
    setActionError(null);
  }

  async function handlePaymentSubmit(e: FormEvent) {
    e.preventDefault();
    if (!payingReceivable) return;
    setActionError(null);
    setActionSuccess(null);
    setSubmittingPayment(true);
    try {
      await apiRequest('/api/payments', {
        method: 'POST',
        token,
        body: {
          receivableId: payingReceivable.id,
          amount: Number(payAmount),
          paymentDate: payDate,
          method: payMethod,
          referenceNo: payRef,
          notes: payNotes,
        },
      });
      setPayingReceivable(null);
      await onRefresh();
      setActionSuccess('Payment recorded and receivable balance updated.');
    } catch (err: unknown) {
      setActionError(err instanceof Error ? err.message : 'Failed to record payment.');
    } finally {
      setSubmittingPayment(false);
    }
  }

  async function handleToggleDispute(rec: ReceivableEnriched) {
    setActionError(null);
    try {
      const nextStatus = rec.effectiveStatus === 'disputed' ? 'unpaid' : 'disputed';
      await apiRequest(`/api/receivables/${rec.id}/status`, {
        method: 'PATCH',
        token,
        body: { status: nextStatus },
      });
      await onRefresh();
    } catch (err: unknown) {
      setActionError(err instanceof Error ? err.message : 'Failed to update status.');
    }
  }

  async function handleDeleteReceivable(rec: ReceivableEnriched) {
    setActionError(null);
    try {
      await apiRequest(`/api/receivables/${rec.id}`, {
        method: 'DELETE',
        token,
      });
      await onRefresh();
      setActionSuccess(`Removed invoice ${rec.invoiceNumber}.`);
    } catch (err: unknown) {
      setActionError(err instanceof Error ? err.message : 'Failed to remove invoice.');
    }
  }

  async function handleExportCsv() {
    setActionError(null);
    try {
      const response = await fetch('/api/receivables/export.csv', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!response.ok) throw new Error('CSV export failed.');
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `claroar-receivables-${todayIsoDate()}.csv`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch (err: unknown) {
      setActionError(err instanceof Error ? err.message : 'Could not export CSV.');
    }
  }

  return (
    <div className="space-y-5">
      {/* Toolbar */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800/80 rounded-lg w-fit">
          {STATUS_TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setStatusFilter(tab.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                statusFilter === tab.id
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search invoice or customer..."
              className="pl-9 pr-3.5 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 w-64 focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>

          <button
            type="button"
            onClick={handleExportCsv}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            Export CSV
          </button>

          {canWrite && (
            <button
              type="button"
              onClick={onOpenCreateModal}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-lg bg-slate-900 dark:bg-blue-600 text-white hover:bg-slate-800 dark:hover:bg-blue-500 transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              New Receivable
            </button>
          )}
        </div>
      </div>

      {actionError && (
        <div
          role="alert"
          className="p-3 rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 text-sm text-red-700 dark:text-red-300"
        >
          {actionError}
        </div>
      )}

      {actionSuccess && (
        <div className="p-3 rounded-lg border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/40 text-sm text-emerald-800 dark:text-emerald-300">
          {actionSuccess}
        </div>
      )}

      {/* Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        {loading ? (
          <div className="p-6 space-y-3">
            {[0, 1, 2, 3].map((row) => (
              <div key={row} className="h-10 bg-slate-100 dark:bg-slate-800 rounded animate-pulse" />
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="p-10 text-center">
            <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              {receivables.length === 0
                ? 'No receivables logged yet'
                : 'No receivables match this filter'}
            </h3>
            <p className="mt-1.5 text-sm text-slate-500 dark:text-slate-400">
              {receivables.length === 0
                ? customers.length === 0
                  ? 'Add a customer account first before issuing invoices.'
                  : 'Create an invoice to track due dates, partial payments, and overdue aging.'
                : 'Try clearing your search or switching status filters.'}
            </p>
            {receivables.length === 0 && canWrite && (
              <div className="mt-5">
                {customers.length === 0 ? (
                  <button
                    type="button"
                    onClick={onNavigateCustomers}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-slate-900 dark:bg-blue-600 text-white text-sm font-medium hover:bg-slate-800 transition-colors"
                  >
                    Add First Customer
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={onOpenCreateModal}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-slate-900 dark:bg-blue-600 text-white text-sm font-medium hover:bg-slate-800 transition-colors"
                  >
                    <Plus className="w-4 h-4" />
                    Issue First Invoice
                  </button>
                )}
              </div>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-100 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400">
                  <th className="py-3 px-5">Invoice</th>
                  <th className="py-3 px-4">Customer</th>
                  <th className="py-3 px-4">Issue / Due Date</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Total</th>
                  <th className="py-3 px-4 text-right">Balance</th>
                  <th className="py-3 px-5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
                {filtered.map((rec) => {
                  const statusColor =
                    rec.effectiveStatus === 'paid'
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : rec.effectiveStatus === 'overdue'
                        ? 'text-red-600 dark:text-red-400'
                        : rec.effectiveStatus === 'partial' || rec.effectiveStatus === 'disputed'
                          ? 'text-amber-700 dark:text-amber-400'
                          : 'text-slate-700 dark:text-slate-300';

                  return (
                    <tr
                      key={rec.id}
                      className="hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors"
                    >
                      <td className="py-3 px-5">
                        <div className="flex items-center gap-2">
                          <span className="font-mono font-medium text-slate-900 dark:text-white">
                            {rec.invoiceNumber}
                          </span>
                          {rec.attachmentDataUrl && (
                            <button
                              type="button"
                              onClick={() => setPreviewReceivable(rec)}
                              title={rec.attachmentName ?? 'View attachment'}
                              className="text-blue-600 dark:text-blue-400 hover:text-blue-700"
                            >
                              <FileText className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                        {rec.description && (
                          <p className="text-xs text-slate-500 dark:text-slate-400 truncate max-w-xs">
                            {rec.description}
                          </p>
                        )}
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-medium text-slate-900 dark:text-white">
                          {rec.customerName}
                        </div>
                        <div className="text-xs font-mono text-slate-500 dark:text-slate-400">
                          {rec.customerCode}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-xs font-mono tabular-nums text-slate-600 dark:text-slate-300">
                        <div>Issued {formatShortDate(rec.issueDate)}</div>
                        <div className="text-slate-500 dark:text-slate-400">
                          Due {formatShortDate(rec.dueDate)}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-xs">
                        <span className={`font-semibold ${statusColor}`}>
                          {rec.effectiveStatus.charAt(0).toUpperCase() + rec.effectiveStatus.slice(1)}
                        </span>
                        {rec.daysPastDue > 0 && rec.balance > 0 && (
                          <span className="text-red-600 dark:text-red-400 font-mono tabular-nums">
                            {' '}
                            · {rec.daysPastDue}d overdue
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                        {formatCurrency(rec.totalAmount)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-slate-900 dark:text-white">
                        {formatCurrency(rec.balance)}
                      </td>
                      <td className="py-3 px-5 text-right">
                        <div className="inline-flex items-center gap-2 justify-end">
                          {canWrite && rec.balance > 0.005 && (
                            <>
                              <button
                                type="button"
                                onClick={() => openPaymentModal(rec)}
                                className="px-2.5 py-1 text-xs font-medium rounded-md bg-slate-900 dark:bg-blue-600 text-white hover:bg-slate-800 dark:hover:bg-blue-500 transition-colors whitespace-nowrap shrink-0"
                              >
                                Record Payment
                              </button>
                              <button
                                type="button"
                                onClick={() => handleToggleDispute(rec)}
                                className="px-2.5 py-1 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
                              >
                                {rec.effectiveStatus === 'disputed' ? 'Clear Dispute' : 'Dispute'}
                              </button>
                            </>
                          )}
                          {isAdmin && (
                            <button
                              type="button"
                              onClick={() => handleDeleteReceivable(rec)}
                              aria-label={`Delete ${rec.invoiceNumber}`}
                              className="p-1.5 text-slate-400 hover:text-red-600 dark:hover:text-red-400 transition-colors"
                            >
                              <Trash2 className="w-4 h-4" />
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

      {/* Create Receivable Modal */}
      {createModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-lg w-full p-6 max-h-[92vh] overflow-y-auto">
            <div className="flex items-center justify-between pb-4 border-b border-slate-100 dark:border-slate-800">
              <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
                Issue New Receivable
              </h2>
              <button
                type="button"
                onClick={onCloseCreateModal}
                aria-label="Close modal"
                className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {customers.length === 0 ? (
              <div className="py-6 space-y-4">
                <p className="text-sm text-slate-600 dark:text-slate-300">
                  You need at least one active customer account before creating a receivable.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    onCloseCreateModal();
                    onNavigateCustomers();
                  }}
                  className="px-4 py-2 rounded-lg bg-slate-900 dark:bg-blue-600 text-white text-sm font-medium"
                >
                  Go to Customers
                </button>
              </div>
            ) : (
              <form onSubmit={handleCreateSubmit} className="mt-4 space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                      Customer Account
                    </label>
                    <select
                      required
                      value={customerId}
                      onChange={(e) => handleSelectCustomer(e.target.value)}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                    >
                      <option value="">Select customer...</option>
                      {customers
                        .filter((c) => c.status !== 'suspended')
                        .map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.code} — {c.name}
                          </option>
                        ))}
                    </select>
                  </div>

                  <div className="space-y-1.5">
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                      Invoice Number
                    </label>
                    <input
                      type="text"
                      required
                      value={invoiceNumber}
                      onChange={(e) => setInvoiceNumber(e.target.value)}
                      pattern="[a-zA-Z0-9_-]+"
                      className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div className="space-y-1.5">
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                      Amount (PHP)
                    </label>
                    <input
                      type="number"
                      required
                      min="0.01"
                      step="0.01"
                      value={totalAmount}
                      onChange={(e) => setTotalAmount(e.target.value)}
                      placeholder="15000.00"
                      className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                      Issue Date
                    </label>
                    <input
                      type="date"
                      required
                      value={issueDate}
                      onChange={(e) => handleIssueDateChange(e.target.value)}
                      className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                      Due Date
                    </label>
                    <input
                      type="date"
                      required
                      value={dueDate}
                      onChange={(e) => setDueDate(e.target.value)}
                      className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Description / PO Reference
                  </label>
                  <input
                    type="text"
                    maxLength={500}
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="Q4 Wholesale Delivery — PO #8821"
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Supporting Document (Optional · PDF/PNG/JPG max 2MB)
                  </label>
                  <input
                    type="file"
                    accept="application/pdf,image/png,image/jpeg,image/webp"
                    onChange={handleFileUpload}
                    className="block w-full text-xs text-slate-500 file:mr-3 file:py-1.5 file:px-3 file:rounded-md file:border file:border-slate-200 dark:file:border-slate-700 file:text-xs file:font-medium file:bg-slate-50 dark:file:bg-slate-800 file:text-slate-700 dark:file:text-slate-200"
                  />
                  {attachmentName && (
                    <p className="text-xs text-emerald-700 dark:text-emerald-400">
                      Attached: {attachmentName}
                    </p>
                  )}
                </div>

                <div className="pt-3 flex items-center justify-end gap-3 border-t border-slate-100 dark:border-slate-800">
                  <button
                    type="button"
                    onClick={onCloseCreateModal}
                    className="px-4 py-2 text-sm font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={submittingCreate}
                    className="px-4 py-2 text-sm font-medium rounded-lg bg-slate-900 dark:bg-blue-600 text-white hover:bg-slate-800 disabled:opacity-50"
                  >
                    {submittingCreate ? 'Saving...' : 'Issue Receivable'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {/* Record Payment Modal */}
      {payingReceivable && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-md w-full p-6">
            <div className="flex items-center justify-between pb-4 border-b border-slate-100 dark:border-slate-800">
              <div>
                <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
                  Record Payment
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 font-mono">
                  {payingReceivable.invoiceNumber} · Remaining {formatCurrency(payingReceivable.balance)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPayingReceivable(null)}
                aria-label="Close modal"
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handlePaymentSubmit} className="mt-4 space-y-4">
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Amount Paid (PHP)
                  </label>
                  <input
                    type="number"
                    required
                    min="0.01"
                    max={payingReceivable.balance}
                    step="0.01"
                    value={payAmount}
                    onChange={(e) => setPayAmount(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Payment Date
                  </label>
                  <input
                    type="date"
                    required
                    value={payDate}
                    onChange={(e) => setPayDate(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Method
                  </label>
                  <select
                    value={payMethod}
                    onChange={(e) => setPayMethod(e.target.value as PaymentMethod)}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                  >
                    {PAYMENT_METHODS.map((m) => (
                      <option key={m.value} value={m.value}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Reference No.
                  </label>
                  <input
                    type="text"
                    maxLength={80}
                    value={payRef}
                    onChange={(e) => setPayRef(e.target.value)}
                    placeholder="OR-10429 / Txn ID"
                    className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Notes
                </label>
                <input
                  type="text"
                  maxLength={500}
                  value={payNotes}
                  onChange={(e) => setPayNotes(e.target.value)}
                  placeholder="Optional remittance note"
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                />
              </div>

              <div className="pt-3 flex items-center justify-end gap-3 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setPayingReceivable(null)}
                  className="px-4 py-2 text-sm font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submittingPayment}
                  className="px-4 py-2 text-sm font-medium rounded-lg bg-slate-900 dark:bg-blue-600 text-white hover:bg-slate-800 disabled:opacity-50"
                >
                  {submittingPayment ? 'Recording...' : 'Confirm Payment'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Safe Attachment Preview Modal */}
      {previewReceivable && previewReceivable.attachmentDataUrl && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-3xl w-full p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <div>
                <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                  {previewReceivable.attachmentName ?? previewReceivable.invoiceNumber}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 font-mono">
                  {previewReceivable.invoiceNumber} · {previewReceivable.customerName}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPreviewReceivable(null)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="max-h-[70vh] overflow-auto bg-slate-50 dark:bg-slate-950 rounded-lg border border-slate-200 dark:border-slate-800 flex items-center justify-center p-4">
              {previewReceivable.attachmentMime === 'application/pdf' ? (
                <iframe
                  title="Invoice PDF Attachment"
                  src={previewReceivable.attachmentDataUrl}
                  className="w-full h-[62vh] rounded"
                />
              ) : (
                <img
                  src={previewReceivable.attachmentDataUrl}
                  alt={previewReceivable.attachmentName ?? 'Invoice attachment'}
                  className="max-h-[62vh] object-contain rounded"
                />
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
