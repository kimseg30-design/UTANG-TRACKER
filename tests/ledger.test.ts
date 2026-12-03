import assert from 'node:assert/strict';
import test from 'node:test';
import {
  deleteCacheKeys,
  getCachedJson,
  incrementRateLimit,
  setCachedJson,
} from '../src/server/cache.ts';
import { buildReportsPayload } from '../src/server/reports.ts';
import {
  hashPassword,
  sanitizeCsvCell,
  signJwt,
  validateWebhookTargetUrl,
  verifyJwt,
  verifyPassword,
} from '../src/server/security.ts';
import type {
  CustomerWithExposure,
  PaymentEnriched,
  ReceivableEnriched,
} from '../src/types/ledger.ts';

test('scrypt password hashing verifies matching password and rejects wrong password', () => {
  const hash = hashPassword('StrongPass#2026');
  assert.equal(verifyPassword('StrongPass#2026', hash), true);
  assert.equal(verifyPassword('WrongPass#2026', hash), false);
  assert.equal(verifyPassword('StrongPass#2026', 'malformed-hash'), false);
});

test('JWT signing verifies valid tokens and rejects tampered or expired tokens', () => {
  const token = signJwt(
    { sub: 'u1', email: 'admin@claroar.test', fullName: 'Admin', role: 'admin' },
    60
  );
  const decoded = verifyJwt(token);
  assert.ok(decoded);
  assert.equal(decoded.email, 'admin@claroar.test');
  assert.equal(decoded.role, 'admin');

  const tampered = `${token.slice(0, -2)}xx`;
  assert.equal(verifyJwt(tampered), null);

  const expired = signJwt(
    { sub: 'u1', email: 'admin@claroar.test', fullName: 'Admin', role: 'admin' },
    -10
  );
  assert.equal(verifyJwt(expired), null);
});

test('SSRF webhook validator blocks localhost, metadata, private IPs, and non-HTTP schemes', () => {
  assert.equal(validateWebhookTargetUrl('https://hooks.example.com/ar').ok, true);
  assert.equal(validateWebhookTargetUrl('http://127.0.0.1:8080/hook').ok, false);
  assert.equal(validateWebhookTargetUrl('http://localhost/hook').ok, false);
  assert.equal(validateWebhookTargetUrl('http://169.254.169.254/latest/meta-data').ok, false);
  assert.equal(validateWebhookTargetUrl('http://10.0.0.5/internal').ok, false);
  assert.equal(validateWebhookTargetUrl('http://192.168.1.25/hook').ok, false);
  assert.equal(validateWebhookTargetUrl('ftp://files.example.com/hook').ok, false);
});

test('CSV sanitizer neutralizes spreadsheet formula injection', () => {
  assert.equal(sanitizeCsvCell('=CMD()'), "'=CMD()");
  assert.equal(sanitizeCsvCell('+SUM(A1:A2)'), "'+SUM(A1:A2)");
  assert.equal(sanitizeCsvCell('@HYPERLINK()'), "'@HYPERLINK()");
  assert.equal(sanitizeCsvCell('Acme, Corp.'), '"Acme, Corp."');
});

test('buildReportsPayload computes Customer Balances, Fully Paid, and Partial totals accurately', () => {
  const customers: CustomerWithExposure[] = [
    {
      id: 'c1',
      code: 'CUST-101',
      name: 'Alpha Builders',
      contactPerson: 'Ana',
      email: 'ana@alpha.ph',
      phone: '',
      creditLimit: 50000,
      paymentTermsDays: 30,
      riskTier: 'low',
      status: 'active',
      notes: '',
      createdAt: '2026-10-01T00:00:00Z',
      updatedAt: '2026-10-01T00:00:00Z',
      openBalance: 4000,
      overdueBalance: 0,
      utilizationPercent: 8,
      invoiceCount: 2,
    },
    {
      id: 'c2',
      code: 'CUST-102',
      name: 'Beta Logistics',
      contactPerson: 'Ben',
      email: 'ben@beta.ph',
      phone: '',
      creditLimit: 25000,
      paymentTermsDays: 15,
      riskTier: 'medium',
      status: 'active',
      notes: '',
      createdAt: '2026-10-02T00:00:00Z',
      updatedAt: '2026-10-02T00:00:00Z',
      openBalance: 5000,
      overdueBalance: 5000,
      utilizationPercent: 20,
      invoiceCount: 1,
    },
  ];

  const receivables: ReceivableEnriched[] = [
    {
      id: 'r1',
      invoiceNumber: 'INV-001',
      customerId: 'c1',
      description: 'Cement order',
      issueDate: '2026-10-05',
      dueDate: '2026-11-04',
      totalAmount: 10000,
      paidAmount: 10000,
      balance: 0,
      status: 'paid',
      attachmentName: null,
      attachmentMime: null,
      attachmentDataUrl: null,
      createdBy: 'admin@claroar.test',
      createdAt: '2026-10-05T00:00:00Z',
      updatedAt: '2026-10-20T00:00:00Z',
      customerName: 'Alpha Builders',
      customerCode: 'CUST-101',
      daysPastDue: 0,
      effectiveStatus: 'paid',
      agingBucket: 'settled',
    },
    {
      id: 'r2',
      invoiceNumber: 'INV-002',
      customerId: 'c1',
      description: 'Steel rods',
      issueDate: '2026-11-01',
      dueDate: '2026-12-15',
      totalAmount: 10000,
      paidAmount: 6000,
      balance: 4000,
      status: 'partial',
      attachmentName: null,
      attachmentMime: null,
      attachmentDataUrl: null,
      createdBy: 'admin@claroar.test',
      createdAt: '2026-11-01T00:00:00Z',
      updatedAt: '2026-11-18T00:00:00Z',
      customerName: 'Alpha Builders',
      customerCode: 'CUST-101',
      daysPastDue: 0,
      effectiveStatus: 'partial',
      agingBucket: 'current',
    },
    {
      id: 'r3',
      invoiceNumber: 'INV-003',
      customerId: 'c2',
      description: 'Freight billing',
      issueDate: '2026-10-10',
      dueDate: '2026-10-25',
      totalAmount: 5000,
      paidAmount: 0,
      balance: 5000,
      status: 'unpaid',
      attachmentName: null,
      attachmentMime: null,
      attachmentDataUrl: null,
      createdBy: 'admin@claroar.test',
      createdAt: '2026-10-10T00:00:00Z',
      updatedAt: '2026-10-10T00:00:00Z',
      customerName: 'Beta Logistics',
      customerCode: 'CUST-102',
      daysPastDue: 38,
      effectiveStatus: 'overdue',
      agingBucket: '31_60',
    },
  ];

  const payments: PaymentEnriched[] = [
    {
      id: 'p1',
      receivableId: 'r1',
      customerId: 'c1',
      amount: 10000,
      paymentDate: '2026-10-20',
      method: 'bank_transfer',
      referenceNo: 'BT-101',
      notes: '',
      recordedBy: 'admin@claroar.test',
      createdAt: '2026-10-20T00:00:00Z',
      invoiceNumber: 'INV-001',
      customerName: 'Alpha Builders',
    },
    {
      id: 'p2',
      receivableId: 'r2',
      customerId: 'c1',
      amount: 6000,
      paymentDate: '2026-11-18',
      method: 'gcash',
      referenceNo: 'GC-202',
      notes: '',
      recordedBy: 'admin@claroar.test',
      createdAt: '2026-11-18T00:00:00Z',
      invoiceNumber: 'INV-002',
      customerName: 'Alpha Builders',
    },
  ];

  const report = buildReportsPayload(customers, receivables, payments);

  assert.equal(report.customerBalances.length, 2);
  assert.equal(report.totals.totalCredited, 25000);
  assert.equal(report.totals.totalOpenBalance, 9000);
  assert.equal(report.fullyPaid.length, 1);
  assert.equal(report.fullyPaid[0]?.name, 'Alpha Builders');
  assert.equal(report.fullyPaid[0]?.date, '2026-10-20');
  assert.equal(report.fullyPaid[0]?.amount, 10000);

  assert.equal(report.partial.length, 1);
  assert.equal(report.partial[0]?.name, 'Alpha Builders');
  assert.equal(report.partial[0]?.date, '2026-11-18');
  assert.equal(report.partial[0]?.amount, 6000);
  assert.equal(report.partial[0]?.balance, 4000);
});

test('cache helpers store, retrieve, invalidate, and enforce rate limits', async () => {
  await setCachedJson('test:key', { total: 42 }, 30);
  const hit = await getCachedJson<{ total: number }>('test:key');
  assert.deepEqual(hit, { total: 42 });

  await deleteCacheKeys(['test:key']);
  const miss = await getCachedJson<{ total: number }>('test:key');
  assert.equal(miss, null);

  const r1 = await incrementRateLimit('test:rl:ip1', 60, 2);
  const r2 = await incrementRateLimit('test:rl:ip1', 60, 2);
  const r3 = await incrementRateLimit('test:rl:ip1', 60, 2);
  assert.equal(r1.allowed, true);
  assert.equal(r2.allowed, true);
  assert.equal(r3.allowed, false);
});

