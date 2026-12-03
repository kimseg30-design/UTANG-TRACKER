import type {
  CustomerBalanceReportRow,
  CustomerWithExposure,
  PaidReportRow,
  PaymentEnriched,
  ReceivableEnriched,
  ReportsPayload,
} from '../types/ledger.ts';

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function inDateRange(dateStr: string, from?: string, to?: string): boolean {
  const d = dateStr.slice(0, 10);
  if (from && d < from) return false;
  if (to && d > to) return false;
  return true;
}

export function buildReportsPayload(
  customers: CustomerWithExposure[],
  receivables: ReceivableEnriched[],
  payments: PaymentEnriched[],
  filter: { from?: string; to?: string } = {}
): ReportsPayload {
  const { from, to } = filter;
  const hasRange = Boolean(from || to);

  // Map latest payment date per receivable
  const latestPaymentByRec = new Map<string, string>();
  const latestPaymentByCustomer = new Map<string, string>();

  for (const p of payments) {
    const pDate = p.paymentDate.slice(0, 10);
    const prevRec = latestPaymentByRec.get(p.receivableId);
    if (!prevRec || pDate > prevRec) {
      latestPaymentByRec.set(p.receivableId, pDate);
    }
    const prevCust = latestPaymentByCustomer.get(p.customerId);
    if (!prevCust || pDate > prevCust) {
      latestPaymentByCustomer.set(p.customerId, pDate);
    }
  }

  // 1. Customer Balances
  const customerBalances: CustomerBalanceReportRow[] = [];
  for (const cust of customers) {
    const custRecs = receivables.filter(
      (r) => r.customerId === cust.id && (!hasRange || inDateRange(r.issueDate, from, to))
    );
    if (hasRange && custRecs.length === 0) continue;

    let amountCredit = 0;
    let totalPaid = 0;
    let totalBalance = 0;
    let openInvoices = 0;
    let latestDate = latestPaymentByCustomer.get(cust.id) ?? cust.createdAt.slice(0, 10);

    for (const r of custRecs) {
      amountCredit += r.totalAmount;
      totalPaid += r.paidAmount;
      totalBalance += r.balance;
      if (r.balance > 0.005) openInvoices += 1;
      const issueD = r.issueDate.slice(0, 10);
      if (issueD > latestDate) latestDate = issueD;
    }

    customerBalances.push({
      customerId: cust.id,
      customerCode: cust.code,
      customerName: cust.name,
      date: latestDate,
      amountCredit: round2(amountCredit),
      totalPaid: round2(totalPaid),
      totalBalance: round2(totalBalance),
      creditLimit: round2(cust.creditLimit),
      openInvoices,
    });
  }

  customerBalances.sort((a, b) => b.totalBalance - a.totalBalance || a.customerName.localeCompare(b.customerName));

  // 2. Fully Paid & 3. Partial
  const fullyPaid: PaidReportRow[] = [];
  const partial: PaidReportRow[] = [];

  for (const r of receivables) {
    const settlementOrPayDate =
      latestPaymentByRec.get(r.id) ?? r.updatedAt.slice(0, 10) ?? r.issueDate.slice(0, 10);

    if (r.balance <= 0.005 || r.effectiveStatus === 'paid') {
      if (!hasRange || inDateRange(settlementOrPayDate, from, to)) {
        fullyPaid.push({
          receivableId: r.id,
          invoiceNumber: r.invoiceNumber,
          date: settlementOrPayDate,
          name: r.customerName,
          customerCode: r.customerCode,
          amount: round2(r.totalAmount),
          totalAmount: round2(r.totalAmount),
          balance: 0,
        });
      }
    } else if (r.paidAmount > 0.005) {
      if (!hasRange || inDateRange(settlementOrPayDate, from, to)) {
        partial.push({
          receivableId: r.id,
          invoiceNumber: r.invoiceNumber,
          date: settlementOrPayDate,
          name: r.customerName,
          customerCode: r.customerCode,
          amount: round2(r.paidAmount),
          totalAmount: round2(r.totalAmount),
          balance: round2(r.balance),
        });
      }
    }
  }

  fullyPaid.sort((a, b) => b.date.localeCompare(a.date));
  partial.sort((a, b) => b.date.localeCompare(a.date));

  return {
    customerBalances,
    fullyPaid,
    partial,
    totals: {
      totalCredited: round2(customerBalances.reduce((sum, r) => sum + r.amountCredit, 0)),
      totalOpenBalance: round2(customerBalances.reduce((sum, r) => sum + r.totalBalance, 0)),
      totalFullyPaid: round2(fullyPaid.reduce((sum, r) => sum + r.amount, 0)),
      totalPartialPaid: round2(partial.reduce((sum, r) => sum + r.amount, 0)),
      totalPartialRemaining: round2(partial.reduce((sum, r) => sum + r.balance, 0)),
    },
  };
}
