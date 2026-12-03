import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { Download, Mail, Search, X } from 'lucide-react';
import { apiRequest, formatCurrency, formatShortDate, todayIsoDate } from '../lib/api.ts';
import type { ReportsPayload, UserRole } from '../types/ledger.ts';

interface ReportsViewProps {
  token: string;
  userRole: UserRole;
}

type ReportSection = 'all' | 'customer_balances' | 'fully_paid' | 'partial';

export function ReportsView({ token, userRole }: ReportsViewProps) {
  const canEmail = userRole === 'admin' || userRole === 'collector';
  const [section, setSection] = useState<ReportSection>('all');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [data, setData] = useState<ReportsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [emailModalOpen, setEmailModalOpen] = useState(false);
  const [emailTo, setEmailTo] = useState('');
  const [emailSection, setEmailSection] = useState<ReportSection>('all');
  const [emailSubject, setEmailSubject] = useState('ClaroAR Credit & Receivable Report');
  const [emailMessage, setEmailMessage] = useState('');
  const [sendingEmail, setSendingEmail] = useState(false);
  const [emailError, setEmailError] = useState<string | null>(null);

  const loadReports = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (fromDate) params.set('from', fromDate);
      if (toDate) params.set('to', toDate);
      const qs = params.toString();
      const res = await apiRequest<ReportsPayload>(`/api/reports${qs ? `?${qs}` : ''}`, {
        token,
      });
      setData(res);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to load reports.');
    } finally {
      setLoading(false);
    }
  }, [token, fromDate, toDate]);

  useEffect(() => {
    void loadReports();
  }, [loadReports]);

  const q = searchQuery.trim().toLowerCase();

  const filteredBalances = useMemo(() => {
    if (!data) return [];
    if (!q) return data.customerBalances;
    return data.customerBalances.filter(
      (r) =>
        r.customerName.toLowerCase().includes(q) || r.customerCode.toLowerCase().includes(q)
    );
  }, [data, q]);

  const filteredFullyPaid = useMemo(() => {
    if (!data) return [];
    if (!q) return data.fullyPaid;
    return data.fullyPaid.filter(
      (r) =>
        r.name.toLowerCase().includes(q) ||
        r.invoiceNumber.toLowerCase().includes(q) ||
        r.customerCode.toLowerCase().includes(q)
    );
  }, [data, q]);

  const filteredPartial = useMemo(() => {
    if (!data) return [];
    if (!q) return data.partial;
    return data.partial.filter(
      (r) =>
        r.name.toLowerCase().includes(q) ||
        r.invoiceNumber.toLowerCase().includes(q) ||
        r.customerCode.toLowerCase().includes(q)
    );
  }, [data, q]);

  async function handleExportSection(targetSection: 'customer_balances' | 'fully_paid' | 'partial') {
    setError(null);
    try {
      const params = new URLSearchParams({ section: targetSection });
      if (fromDate) params.set('from', fromDate);
      if (toDate) params.set('to', toDate);
      const response = await fetch(`/api/reports/export.csv?${params.toString()}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!response.ok) throw new Error('Report export failed.');
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `claroar-${targetSection}-${todayIsoDate()}.csv`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to download report CSV.');
    }
  }

  function openEmailModal() {
    setEmailSection(section);
    setEmailError(null);
    setEmailModalOpen(true);
  }

  async function handleSendEmail(e: FormEvent) {
    e.preventDefault();
    setEmailError(null);
    setNotice(null);
    setSendingEmail(true);
    try {
      const res = await apiRequest<{ ok: boolean; recipient: string }>('/api/reports/email', {
        method: 'POST',
        token,
        body: {
          to: emailTo,
          section: emailSection,
          from: fromDate || undefined,
          toDate: toDate || undefined,
          subject: emailSubject,
          message: emailMessage || undefined,
        },
      });
      setEmailModalOpen(false);
      setEmailMessage('');
      setNotice(`Report sent via email to ${res.recipient}.`);
    } catch (err: unknown) {
      setEmailError(err instanceof Error ? err.message : 'Failed to send report email.');
    } finally {
      setSendingEmail(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* Report Filter Bar */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800/80 rounded-lg w-fit">
          {(
            [
              { id: 'all', label: 'All Reports' },
              { id: 'customer_balances', label: 'Customer Balances' },
              { id: 'fully_paid', label: 'Fully Paid' },
              { id: 'partial', label: 'Partial' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSection(tab.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                section === tab.id
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
            <label htmlFor="report-from" className="whitespace-nowrap">
              From
            </label>
            <input
              id="report-from"
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              className="px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
            />
            <label htmlFor="report-to" className="whitespace-nowrap">
              To
            </label>
            <input
              id="report-to"
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              className="px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
            />
            {(fromDate || toDate) && (
              <button
                type="button"
                onClick={() => {
                  setFromDate('');
                  setToDate('');
                }}
                className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap"
              >
                Reset
              </button>
            )}
          </div>

          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter customer or invoice..."
              className="pl-9 pr-3.5 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 w-56 focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>

          {canEmail && (
            <button
              type="button"
              onClick={openEmailModal}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg bg-slate-900 dark:bg-blue-600 text-white hover:bg-slate-800 dark:hover:bg-blue-500 transition-colors whitespace-nowrap shrink-0"
            >
              <Mail className="w-3.5 h-3.5" />
              Email Report
            </button>
          )}
        </div>
      </div>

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

      {/* Summary Strip */}
      {data && (
        <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Total Amount Credited
            </p>
            <p className="mt-2 font-mono tabular-nums text-xl font-semibold text-slate-900 dark:text-white">
              {formatCurrency(data.totals.totalCredited)}
            </p>
          </div>
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Total Customer Balances
            </p>
            <p className="mt-2 font-mono tabular-nums text-xl font-semibold text-slate-900 dark:text-white">
              {formatCurrency(data.totals.totalOpenBalance)}
            </p>
          </div>
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Total Fully Paid
            </p>
            <p className="mt-2 font-mono tabular-nums text-xl font-semibold text-emerald-700 dark:text-emerald-400">
              {formatCurrency(data.totals.totalFullyPaid)}
            </p>
          </div>
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Partial Collections
            </p>
            <p className="mt-2 font-mono tabular-nums text-xl font-semibold text-amber-700 dark:text-amber-400">
              {formatCurrency(data.totals.totalPartialPaid)}
            </p>
          </div>
        </section>
      )}

      {/* 1. Customer Balances Report */}
      {(section === 'all' || section === 'customer_balances') && (
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-4">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                Customer Balances
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Latest transaction date, total credited amount, and remaining balance per customer
              </p>
            </div>
            <button
              type="button"
              onClick={() => void handleExportSection('customer_balances')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              Export CSV
            </button>
          </div>

          {loading ? (
            <div className="p-6 space-y-2">
              {[0, 1, 2].map((i) => (
                <div key={i} className="h-9 bg-slate-100 dark:bg-slate-800 rounded animate-pulse" />
              ))}
            </div>
          ) : filteredBalances.length === 0 ? (
            <div className="px-6 py-8 text-sm text-slate-500 dark:text-slate-400">
              No customer balances found for the selected filter.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-100 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400">
                    <th className="py-3 px-6">Customer</th>
                    <th className="py-3 px-4">Date</th>
                    <th className="py-3 px-4 text-right">Amount Credit</th>
                    <th className="py-3 px-4 text-right">Paid</th>
                    <th className="py-3 px-6 text-right">Total Balance</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
                  {filteredBalances.map((row) => (
                    <tr key={row.customerId} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                      <td className="py-3 px-6">
                        <div className="font-medium text-slate-900 dark:text-white">
                          {row.customerName}
                        </div>
                        <div className="text-xs font-mono text-slate-500 dark:text-slate-400">
                          {row.customerCode} · {row.openInvoices} open
                        </div>
                      </td>
                      <td className="py-3 px-4 font-mono tabular-nums text-xs text-slate-600 dark:text-slate-300">
                        {formatShortDate(row.date)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                        {formatCurrency(row.amountCredit)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                        {formatCurrency(row.totalPaid)}
                      </td>
                      <td className="py-3 px-6 text-right font-mono tabular-nums font-semibold text-slate-900 dark:text-white">
                        {formatCurrency(row.totalBalance)}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="border-t border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/50 text-sm font-semibold">
                    <td className="py-3 px-6 text-slate-900 dark:text-white">Total</td>
                    <td className="py-3 px-4" />
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-900 dark:text-white">
                      {formatCurrency(
                        filteredBalances.reduce((sum, r) => sum + r.amountCredit, 0)
                      )}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                      {formatCurrency(
                        filteredBalances.reduce((sum, r) => sum + r.totalPaid, 0)
                      )}
                    </td>
                    <td className="py-3 px-6 text-right font-mono tabular-nums text-slate-900 dark:text-white">
                      {formatCurrency(
                        filteredBalances.reduce((sum, r) => sum + r.totalBalance, 0)
                      )}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
        </section>
      )}

      {/* 2. Fully Paid & 3. Partial Reports */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {(section === 'all' || section === 'fully_paid') && (
          <section
            className={`bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden ${
              section === 'fully_paid' ? 'lg:col-span-2' : ''
            }`}
          >
            <div className="px-6 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-4">
              <div>
                <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                  Fully Paid
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Settled receivables · {filteredFullyPaid.length} records
                </p>
              </div>
              <button
                type="button"
                onClick={() => void handleExportSection('fully_paid')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
              >
                <Download className="w-3.5 h-3.5" />
                Export CSV
              </button>
            </div>

            {loading ? (
              <div className="p-6 space-y-2">
                {[0, 1, 2].map((i) => (
                  <div key={i} className="h-9 bg-slate-100 dark:bg-slate-800 rounded animate-pulse" />
                ))}
              </div>
            ) : filteredFullyPaid.length === 0 ? (
              <div className="px-6 py-8 text-sm text-slate-500 dark:text-slate-400">
                No fully paid receivables in this view.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-100 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400">
                      <th className="py-3 px-6">Date</th>
                      <th className="py-3 px-4">Name</th>
                      <th className="py-3 px-6 text-right">Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
                    {filteredFullyPaid.map((row) => (
                      <tr
                        key={row.receivableId}
                        className="hover:bg-slate-50 dark:hover:bg-slate-800/40"
                      >
                        <td className="py-3 px-6 font-mono tabular-nums text-xs text-slate-600 dark:text-slate-300 whitespace-nowrap">
                          {formatShortDate(row.date)}
                        </td>
                        <td className="py-3 px-4">
                          <div className="font-medium text-slate-900 dark:text-white">
                            {row.name}
                          </div>
                          <div className="text-xs font-mono text-slate-500 dark:text-slate-400">
                            {row.invoiceNumber}
                          </div>
                        </td>
                        <td className="py-3 px-6 text-right font-mono tabular-nums font-semibold text-emerald-700 dark:text-emerald-400">
                          {formatCurrency(row.amount)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="border-t border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/50 text-sm font-semibold">
                      <td className="py-3 px-6 text-slate-900 dark:text-white">Total</td>
                      <td className="py-3 px-4" />
                      <td className="py-3 px-6 text-right font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                        {formatCurrency(filteredFullyPaid.reduce((sum, r) => sum + r.amount, 0))}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </section>
        )}

        {(section === 'all' || section === 'partial') && (
          <section
            className={`bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden ${
              section === 'partial' ? 'lg:col-span-2' : ''
            }`}
          >
            <div className="px-6 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-4">
              <div>
                <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                  Partial
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Partially paid receivables · {filteredPartial.length} records
                </p>
              </div>
              <button
                type="button"
                onClick={() => void handleExportSection('partial')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
              >
                <Download className="w-3.5 h-3.5" />
                Export CSV
              </button>
            </div>

            {loading ? (
              <div className="p-6 space-y-2">
                {[0, 1, 2].map((i) => (
                  <div key={i} className="h-9 bg-slate-100 dark:bg-slate-800 rounded animate-pulse" />
                ))}
              </div>
            ) : filteredPartial.length === 0 ? (
              <div className="px-6 py-8 text-sm text-slate-500 dark:text-slate-400">
                No partial payments in this view.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-100 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400">
                      <th className="py-3 px-6">Date</th>
                      <th className="py-3 px-4">Name</th>
                      <th className="py-3 px-6 text-right">Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
                    {filteredPartial.map((row) => (
                      <tr
                        key={row.receivableId}
                        className="hover:bg-slate-50 dark:hover:bg-slate-800/40"
                      >
                        <td className="py-3 px-6 font-mono tabular-nums text-xs text-slate-600 dark:text-slate-300 whitespace-nowrap">
                          {formatShortDate(row.date)}
                        </td>
                        <td className="py-3 px-4">
                          <div className="font-medium text-slate-900 dark:text-white">
                            {row.name}
                          </div>
                          <div className="text-xs font-mono text-slate-500 dark:text-slate-400">
                            {row.invoiceNumber} · Bal {formatCurrency(row.balance)}
                          </div>
                        </td>
                        <td className="py-3 px-6 text-right font-mono tabular-nums font-semibold text-amber-700 dark:text-amber-400">
                          {formatCurrency(row.amount)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="border-t border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/50 text-sm font-semibold">
                      <td className="py-3 px-6 text-slate-900 dark:text-white">Total Paid</td>
                      <td className="py-3 px-4 text-xs font-mono text-slate-500 dark:text-slate-400">
                        Remaining {formatCurrency(filteredPartial.reduce((sum, r) => sum + r.balance, 0))}
                      </td>
                      <td className="py-3 px-6 text-right font-mono tabular-nums text-amber-700 dark:text-amber-400">
                        {formatCurrency(filteredPartial.reduce((sum, r) => sum + r.amount, 0))}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </section>
        )}
      </div>

      {/* Email Report Modal */}
      {emailModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-md w-full p-6">
            <div className="flex items-center justify-between pb-4 border-b border-slate-100 dark:border-slate-800">
              <div>
                <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
                  Send Report via Gmail SMTP
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Sends an HTML summary and attached CSV file
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEmailModalOpen(false)}
                aria-label="Close modal"
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSendEmail} className="mt-4 space-y-4">
              {emailError && (
                <div
                  role="alert"
                  className="p-3 rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-xs text-red-700 dark:text-red-300 leading-relaxed"
                >
                  {emailError}
                </div>
              )}

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Recipient Email
                </label>
                <input
                  type="email"
                  required
                  value={emailTo}
                  onChange={(e) => setEmailTo(e.target.value)}
                  placeholder="recipient@gmail.com"
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                />
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Report Section
                </label>
                <select
                  value={emailSection}
                  onChange={(e) => setEmailSection(e.target.value as ReportSection)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                >
                  <option value="all">All Reports (Balances + Fully Paid + Partial)</option>
                  <option value="customer_balances">Customer Balances Only</option>
                  <option value="fully_paid">Fully Paid Only</option>
                  <option value="partial">Partial Payments Only</option>
                </select>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Subject
                </label>
                <input
                  type="text"
                  required
                  minLength={2}
                  maxLength={160}
                  value={emailSubject}
                  onChange={(e) => setEmailSubject(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                />
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Message Note (Optional)
                </label>
                <textarea
                  rows={2}
                  maxLength={1000}
                  value={emailMessage}
                  onChange={(e) => setEmailMessage(e.target.value)}
                  placeholder="Attached is this period's receivable report."
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                />
              </div>

              <div className="pt-3 flex items-center justify-end gap-3 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setEmailModalOpen(false)}
                  className="px-4 py-2 text-sm font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={sendingEmail}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium rounded-lg bg-slate-900 dark:bg-blue-600 text-white hover:bg-slate-800 disabled:opacity-50"
                >
                  <Mail className="w-4 h-4" />
                  {sendingEmail ? 'Sending...' : 'Send Report'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
