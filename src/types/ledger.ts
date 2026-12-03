export type UserRole = 'admin' | 'collector' | 'viewer';
export type RiskTier = 'low' | 'medium' | 'high';
export type CustomerStatus = 'active' | 'on_hold' | 'suspended';
export type ReceivableStatus = 'unpaid' | 'partial' | 'paid' | 'overdue' | 'disputed';
export type PaymentMethod = 'bank_transfer' | 'gcash' | 'check' | 'cash' | 'card';
export type WebhookEventType =
  | 'receivable.created'
  | 'receivable.overdue'
  | 'payment.recorded'
  | 'credit.limit_exceeded';

export interface AuthUser {
  id: string;
  email: string;
  fullName: string;
  role: UserRole;
  isActive: boolean;
  createdAt: string;
}

export interface StoredUser extends AuthUser {
  passwordHash: string;
}

export interface Customer {
  id: string;
  code: string;
  name: string;
  contactPerson: string;
  email: string;
  phone: string;
  creditLimit: number;
  paymentTermsDays: number;
  riskTier: RiskTier;
  status: CustomerStatus;
  notes: string;
  createdAt: string;
  updatedAt: string;
}

export interface CustomerWithExposure extends Customer {
  openBalance: number;
  overdueBalance: number;
  utilizationPercent: number;
  invoiceCount: number;
}

export interface Receivable {
  id: string;
  invoiceNumber: string;
  customerId: string;
  description: string;
  issueDate: string;
  dueDate: string;
  totalAmount: number;
  paidAmount: number;
  balance: number;
  status: ReceivableStatus;
  attachmentName: string | null;
  attachmentMime: string | null;
  attachmentDataUrl: string | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface ReceivableEnriched extends Receivable {
  customerName: string;
  customerCode: string;
  daysPastDue: number;
  effectiveStatus: ReceivableStatus;
  agingBucket: 'current' | '1_30' | '31_60' | '61_90' | '90_plus' | 'settled';
}

export interface Payment {
  id: string;
  receivableId: string;
  customerId: string;
  amount: number;
  paymentDate: string;
  method: PaymentMethod;
  referenceNo: string;
  notes: string;
  recordedBy: string;
  createdAt: string;
}

export interface PaymentEnriched extends Payment {
  invoiceNumber: string;
  customerName: string;
}

export interface WebhookEndpoint {
  id: string;
  name: string;
  targetUrl: string;
  eventType: WebhookEventType;
  isActive: boolean;
  lastTriggeredAt: string | null;
  lastStatus: string | null;
  createdAt: string;
}

export interface AuditLog {
  id: string;
  actorEmail: string;
  actorRole: UserRole;
  action: string;
  entityType: string;
  entityId: string;
  summary: string;
  createdAt: string;
}

export interface AgingBucketSummary {
  key: 'current' | '1_30' | '31_60' | '61_90' | '90_plus';
  label: string;
  amount: number;
  count: number;
}

export interface DashboardAnalytics {
  totalOutstanding: number;
  totalOverdue: number;
  collectedThisMonth: number;
  collectionRatePercent: number;
  activeCustomersCount: number;
  overCreditLimitCount: number;
  openReceivablesCount: number;
  overdueReceivablesCount: number;
  agingBuckets: AgingBucketSummary[];
  monthlyCollections: { month: string; collected: number; billed: number }[];
  topRiskCustomers: CustomerWithExposure[];
}

export interface CustomerBalanceReportRow {
  customerId: string;
  customerCode: string;
  customerName: string;
  date: string;
  amountCredit: number;
  totalPaid: number;
  totalBalance: number;
  creditLimit: number;
  openInvoices: number;
}

export interface PaidReportRow {
  receivableId: string;
  invoiceNumber: string;
  date: string;
  name: string;
  customerCode: string;
  amount: number;
  totalAmount: number;
  balance: number;
}

export interface ReportsPayload {
  customerBalances: CustomerBalanceReportRow[];
  fullyPaid: PaidReportRow[];
  partial: PaidReportRow[];
  totals: {
    totalCredited: number;
    totalOpenBalance: number;
    totalFullyPaid: number;
    totalPartialPaid: number;
    totalPartialRemaining: number;
  };
}

export type ThemeMode = 'light' | 'dark';

export interface WorkspaceSettings {
  brandName: string;
  theme: ThemeMode;
  updatedAt: string;
}

export type DeleteDataScope = 'transactions' | 'all_ledger';


