import { ArrowUpRight, Plus } from 'lucide-react';
import { formatCurrency } from '../lib/api.ts';
import type { DashboardAnalytics } from '../types/ledger.ts';

interface OverviewViewProps {
  analytics: DashboardAnalytics | null;
  loading: boolean;
  canWrite: boolean;
  onCreateCustomer: () => void;
  onCreateReceivable: () => void;
  onNavigateReceivables: (filter?: string) => void;
  onNavigateCustomers: () => void;
}

export function OverviewView({
  analytics,
  loading,
  canWrite,
  onCreateCustomer,
  onCreateReceivable,
  onNavigateReceivables,
  onNavigateCustomers,
}: OverviewViewProps) {
  if (loading || !analytics) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          {[0, 1, 2, 3].map((idx) => (
            <div
              key={idx}
              className="h-28 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 animate-pulse"
            />
          ))}
        </div>
        <div className="h-72 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl animate-pulse" />
      </div>
    );
  }

  const isEmpty =
    analytics.openReceivablesCount === 0 &&
    analytics.activeCustomersCount === 0 &&
    analytics.collectedThisMonth === 0;

  if (isEmpty) {
    return (
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center max-w-2xl mx-auto my-8">
        <h2 className="font-display text-xl font-semibold text-slate-900 dark:text-white">
          Your Credit &amp; Receivable Ledger Is Ready
        </h2>
        <p className="mt-2 text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
          Start by adding your first customer account with a credit limit and payment terms, then
          issue invoices to track aging buckets and incoming payments.
        </p>
        {canWrite && (
          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={onCreateCustomer}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-slate-900 dark:bg-blue-600 text-white text-sm font-medium hover:bg-slate-800 dark:hover:bg-blue-500 transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="w-4 h-4" />
              Add First Customer
            </button>
            <button
              type="button"
              onClick={onCreateReceivable}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-sm font-medium hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
            >
              Create Receivable
            </button>
          </div>
        )}
      </div>
    );
  }

  const maxBucketAmount = Math.max(1, ...analytics.agingBuckets.map((b) => b.amount));
  const maxTrendAmount = Math.max(
    1,
    ...analytics.monthlyCollections.flatMap((m) => [m.billed, m.collected])
  );

  return (
    <div className="space-y-6">
      {/* KPI Strip */}
      <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Total Open Receivables
          </p>
          <p className="mt-2 font-mono tabular-nums text-2xl font-semibold text-slate-900 dark:text-white">
            {formatCurrency(analytics.totalOutstanding)}
          </p>
          <p className="mt-2 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {analytics.openReceivablesCount} open invoices
          </p>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <div className="flex items-center justify-between">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Overdue Exposure</p>
            <button
              type="button"
              onClick={() => onNavigateReceivables('overdue')}
              className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap shrink-0"
            >
              Review <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>
          <p
            className={`mt-2 font-mono tabular-nums text-2xl font-semibold ${
              analytics.totalOverdue > 0
                ? 'text-red-600 dark:text-red-400'
                : 'text-slate-900 dark:text-white'
            }`}
          >
            {formatCurrency(analytics.totalOverdue)}
          </p>
          <p className="mt-2 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {analytics.overdueReceivablesCount} past due ·{' '}
            {analytics.overCreditLimitCount} over credit limit
          </p>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Collected This Month
          </p>
          <p className="mt-2 font-mono tabular-nums text-2xl font-semibold text-emerald-700 dark:text-emerald-400">
            {formatCurrency(analytics.collectedThisMonth)}
          </p>
          <p className="mt-2 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {analytics.collectionRatePercent.toFixed(1)}% lifetime recovery rate
          </p>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <div className="flex items-center justify-between">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Active Credit Accounts</p>
            <button
              type="button"
              onClick={onNavigateCustomers}
              className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap shrink-0"
            >
              Directory <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>
          <p className="mt-2 font-mono tabular-nums text-2xl font-semibold text-slate-900 dark:text-white">
            {analytics.activeCustomersCount}
          </p>
          <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
            Monitored credit lines
          </p>
        </div>
      </section>

      {/* Aging Schedule & 6-Month Billing vs Collections */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-6 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6">
          <div className="flex items-center justify-between pb-4 border-b border-slate-100 dark:border-slate-800">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                Receivable Aging Schedule
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Open balance distribution by days past due
              </p>
            </div>
          </div>

          <div className="mt-5 space-y-4">
            {analytics.agingBuckets.map((bucket) => {
              const widthPct = Math.round((bucket.amount / maxBucketAmount) * 100);
              const barColor =
                bucket.key === 'current'
                  ? 'bg-emerald-600 dark:bg-emerald-500'
                  : bucket.key === '1_30'
                    ? 'bg-amber-500'
                    : 'bg-red-600 dark:bg-red-500';
              return (
                <div key={bucket.key} className="space-y-1.5">
                  <div className="flex items-center justify-between text-sm">
                    <span className="text-slate-700 dark:text-slate-300 font-medium">
                      {bucket.label}
                    </span>
                    <span className="font-mono tabular-nums text-slate-900 dark:text-white">
                      {formatCurrency(bucket.amount)}
                      <span className="ml-2 text-xs text-slate-500 dark:text-slate-400">
                        · {bucket.count}
                      </span>
                    </span>
                  </div>
                  <div className="h-2 w-full bg-slate-100 dark:bg-slate-800 rounded-sm overflow-hidden">
                    <div
                      className={`h-full ${barColor} transition-all duration-200`}
                      style={{ width: `${bucket.amount > 0 ? Math.max(3, widthPct) : 0}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div className="lg:col-span-6 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6">
          <div className="flex items-center justify-between pb-4 border-b border-slate-100 dark:border-slate-800">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                6-Month Billed vs. Collected
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Monthly issuance compared against actual cash collected
              </p>
            </div>
            <div className="flex items-center gap-4 text-xs text-slate-500 dark:text-slate-400">
              <span>Billed (Slate)</span>
              <span>Collected (Blue)</span>
            </div>
          </div>

          <div className="mt-6 grid grid-cols-6 gap-3 items-end h-48 pt-4">
            {analytics.monthlyCollections.map((m) => {
              const billedPct = Math.round((m.billed / maxTrendAmount) * 100);
              const collectedPct = Math.round((m.collected / maxTrendAmount) * 100);
              return (
                <div key={m.month} className="flex flex-col items-center h-full justify-end gap-2">
                  <div className="flex items-end gap-1.5 w-full justify-center h-36">
                    <div
                      title={`Billed: ${formatCurrency(m.billed)}`}
                      className="w-3.5 bg-slate-300 dark:bg-slate-700 rounded-t-sm transition-all"
                      style={{ height: `${m.billed > 0 ? Math.max(6, billedPct) : 2}%` }}
                    />
                    <div
                      title={`Collected: ${formatCurrency(m.collected)}`}
                      className="w-3.5 bg-blue-600 dark:bg-blue-500 rounded-t-sm transition-all"
                      style={{ height: `${m.collected > 0 ? Math.max(6, collectedPct) : 2}%` }}
                    />
                  </div>
                  <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    {m.month}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* Credit Risk & Overdue Watchlist */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Credit Utilization &amp; Risk Watchlist
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Accounts ranked by overdue exposure and credit limit usage
            </p>
          </div>
          <button
            type="button"
            onClick={onNavigateCustomers}
            className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap shrink-0"
          >
            View All Customers
          </button>
        </div>

        {analytics.topRiskCustomers.length === 0 ? (
          <div className="px-6 py-8 text-sm text-slate-500 dark:text-slate-400">
            No accounts currently carrying open credit risk.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-100 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400">
                  <th className="py-3 px-6">Customer</th>
                  <th className="py-3 px-4">Risk / Status</th>
                  <th className="py-3 px-4 text-right">Credit Limit</th>
                  <th className="py-3 px-4 text-right">Open Balance</th>
                  <th className="py-3 px-4 text-right">Overdue</th>
                  <th className="py-3 px-6 text-right">Utilization</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
                {analytics.topRiskCustomers.map((c) => {
                  const overLimit = c.creditLimit > 0 && c.openBalance > c.creditLimit;
                  return (
                    <tr
                      key={c.id}
                      className="hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors"
                    >
                      <td className="py-3 px-6">
                        <div className="font-medium text-slate-900 dark:text-white">{c.name}</div>
                        <div className="text-xs font-mono text-slate-500 dark:text-slate-400">
                          {c.code} · Net {c.paymentTermsDays}d
                        </div>
                      </td>
                      <td className="py-3 px-4 text-xs">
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
                        <span className="text-slate-400 mx-1.5">·</span>
                        <span className="text-slate-600 dark:text-slate-300">
                          {c.status.replace('_', ' ')}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                        {formatCurrency(c.creditLimit)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-900 dark:text-white font-medium">
                        {formatCurrency(c.openBalance)}
                      </td>
                      <td
                        className={`py-3 px-4 text-right font-mono tabular-nums font-medium ${
                          c.overdueBalance > 0
                            ? 'text-red-600 dark:text-red-400'
                            : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        {formatCurrency(c.overdueBalance)}
                      </td>
                      <td
                        className={`py-3 px-6 text-right font-mono tabular-nums font-medium ${
                          overLimit
                            ? 'text-red-600 dark:text-red-400'
                            : c.utilizationPercent >= 80
                              ? 'text-amber-700 dark:text-amber-400'
                              : 'text-slate-700 dark:text-slate-300'
                        }`}
                      >
                        {c.utilizationPercent.toFixed(1)}%
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
