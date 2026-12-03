import { useCallback, useEffect, useMemo, useState } from 'react';
import { Download, Search } from 'lucide-react';
import { apiRequest, formatCurrency, formatShortDate, todayIsoDate } from '../lib/api.ts';
import type { ReportsPayload } from '../types/ledger.ts';

interface ReportsViewProps {
  token: string;
}

type ReportSection = 'all' | 'customer_balances' | 'fully_paid' | 'partial';

export function ReportsView({ token }: ReportsViewProps) {
  const [section, setSection] = useState<ReportSection>('all');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [data, setData] = useState<ReportsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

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
    </div>
  );
}
