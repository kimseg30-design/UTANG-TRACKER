import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type {
  AgingBucketSummary,
  AuditLog,
  AuthUser,
  Customer,
  CustomerStatus,
  CustomerWithExposure,
  DashboardAnalytics,
  DeleteDataScope,
  Payment,
  PaymentEnriched,
  PaymentMethod,
  Receivable,
  ReceivableEnriched,
  ReceivableStatus,
  ReportsPayload,
  RiskTier,
  StoredUser,
  ThemeMode,
  UserRole,
  WebhookEndpoint,
  WebhookEventType,
  WorkspaceSettings,
} from '../types/ledger.ts';
import { deleteCacheKeys, getCachedJson, setCachedJson } from './cache.ts';
import { buildReportsPayload } from './reports.ts';
import { validateWebhookTargetUrl } from './security.ts';

interface LocalStore {
  users: StoredUser[];
  customers: Customer[];
  receivables: Receivable[];
  payments: Payment[];
  webhooks: WebhookEndpoint[];
  auditLogs: AuditLog[];
  settings?: WorkspaceSettings;
}

const DATA_DIR =
  process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME
    ? path.join(os.tmpdir(), 'claroar-data')
    : path.resolve(process.cwd(), '.data');
const DATA_FILE = path.join(DATA_DIR, 'claroar-store.json');

let supabaseClient: SupabaseClient | null = null;
let supabaseClientSignature = '';
let writeQueue: Promise<void> = Promise.resolve();

const CACHE_KEYS = {
  analytics: 'claroar:analytics',
  reportsAll: 'claroar:reports:all',
  settings: 'claroar:settings',
};

export function invalidateAnalyticsCache(): void {
  void deleteCacheKeys([CACHE_KEYS.analytics, CACHE_KEYS.reportsAll]);
}

export function invalidateSettingsCache(): void {
  void deleteCacheKeys([CACHE_KEYS.settings]);
}

function cleanSecretValue(raw: string | undefined): string {
  return (raw ?? '')
    .trim()
    .replace(/^['"]|['"]$/g, '')
    .replace(/^Bearer\s+/i, '')
    .trim();
}

function detectSupabaseKeyKind(key: string): 'publishable' | 'secret' | 'anon_jwt' | 'service_role_jwt' | 'unknown' {
  if (key.startsWith('sb_publishable_')) return 'publishable';
  if (key.startsWith('sb_secret_')) return 'secret';
  const parts = key.split('.');
  if (parts.length === 3 && parts[1]) {
    try {
      const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as {
        role?: string;
      };
      if (payload.role === 'anon') return 'anon_jwt';
      if (payload.role === 'service_role') return 'service_role_jwt';
    } catch {
      return 'unknown';
    }
  }
  return 'unknown';
}

function normalizeSupabaseUrl(raw: string | undefined): string | null {
  const cleaned = cleanSecretValue(raw);
  if (!cleaned) return null;

  const withScheme =
    /^https?:\/\//i.test(cleaned)
      ? cleaned
      : /^[a-z0-9-]+\.supabase\.(co|in)$/i.test(cleaned)
        ? `https://${cleaned}`
        : '';

  if (!withScheme) return null;

  try {
    const parsed = new URL(withScheme);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;

    if (
      (parsed.hostname === 'supabase.com' || parsed.hostname === 'www.supabase.com') &&
      parsed.pathname.includes('/dashboard/project/')
    ) {
      const match = /\/dashboard\/project\/([a-z0-9]+)/i.exec(parsed.pathname);
      if (match?.[1]) {
        return `https://${match[1]}.supabase.co`;
      }
    }

    return parsed.origin;
  } catch {
    return null;
  }
}

export function isSupabaseConfigured(): boolean {
  const url = normalizeSupabaseUrl(process.env.SUPABASE_URL);
  const key = cleanSecretValue(process.env.SUPABASE_SERVICE_ROLE_KEY);
  return Boolean(url && key);
}

function getSupabase(): SupabaseClient {
  const url = normalizeSupabaseUrl(process.env.SUPABASE_URL) ?? '';
  const key = cleanSecretValue(process.env.SUPABASE_SERVICE_ROLE_KEY);
  const signature = `${url}|${key}`;
  if (!supabaseClient || supabaseClientSignature !== signature) {
    supabaseClient = createClient(url, key, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    supabaseClientSignature = signature;
  }
  return supabaseClient;
}

function formatSupabaseError(message: string): Error {
  if (
    message.includes('Could not find the table') ||
    message.includes('does not exist')
  ) {
    return new Error(
      'Supabase database tables are not initialized yet. Please run supabase/schema.sql in your Supabase SQL Editor.'
    );
  }
  if (message.includes('permission denied')) {
    const key = cleanSecretValue(process.env.SUPABASE_SERVICE_ROLE_KEY);
    const kind = detectSupabaseKeyKind(key);
    if (kind === 'anon_jwt' || kind === 'publishable') {
      return new Error(
        'SUPABASE_SERVICE_ROLE_KEY is currently set to your public anon/publishable key. Replace it in Settings → Secrets with your Supabase service_role (or sb_secret_) key from Project Settings → API.'
      );
    }
    if (kind === 'service_role_jwt' || kind === 'secret') {
      return new Error(
        'Supabase denied access on public.users even with a service_role key. Run the GRANT statements at the bottom of supabase/schema.sql in your Supabase SQL Editor.'
      );
    }
    return new Error(
      'Supabase permission denied: verify SUPABASE_SERVICE_ROLE_KEY in Settings → Secrets is your service_role key and run supabase/schema.sql in your Supabase SQL Editor.'
    );
  }
  return new Error(`Supabase query failed: ${message}`);
}

async function readLocalStore(): Promise<LocalStore> {
  try {
    const raw = await fs.readFile(DATA_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Partial<LocalStore>;
    return {
      users: Array.isArray(parsed.users) ? parsed.users : [],
      customers: Array.isArray(parsed.customers) ? parsed.customers : [],
      receivables: Array.isArray(parsed.receivables) ? parsed.receivables : [],
      payments: Array.isArray(parsed.payments) ? parsed.payments : [],
      webhooks: Array.isArray(parsed.webhooks) ? parsed.webhooks : [],
      auditLogs: Array.isArray(parsed.auditLogs) ? parsed.auditLogs : [],
      settings: parsed.settings,
    };
  } catch {
    return {
      users: [],
      customers: [],
      receivables: [],
      payments: [],
      webhooks: [],
      auditLogs: [],
    };
  }
}

async function writeLocalStore(store: LocalStore): Promise<void> {
  await fs.mkdir(DATA_DIR, { recursive: true });
  const tmpFile = `${DATA_FILE}.${crypto.randomUUID()}.tmp`;
  await fs.writeFile(tmpFile, JSON.stringify(store, null, 2), 'utf8');
  await fs.rename(tmpFile, DATA_FILE);
}

async function mutateLocalStore<T>(fn: (store: LocalStore) => Promise<T> | T): Promise<T> {
  let result!: T;
  const run = async () => {
    const store = await readLocalStore();
    result = await fn(store);
    await writeLocalStore(store);
  };
  writeQueue = writeQueue.then(run, run);
  await writeQueue;
  return result;
}

function toAuthUser(u: StoredUser): AuthUser {
  return {
    id: u.id,
    email: u.email,
    fullName: u.fullName,
    role: u.role,
    isActive: u.isActive,
    createdAt: u.createdAt,
  };
}

function mapUserRow(row: Record<string, unknown>): StoredUser {
  return {
    id: String(row.id),
    email: String(row.email),
    fullName: String(row.full_name),
    passwordHash: String(row.password_hash),
    role: String(row.role) as UserRole,
    isActive: Boolean(row.is_active),
    createdAt: String(row.created_at),
  };
}

function mapCustomerRow(row: Record<string, unknown>): Customer {
  return {
    id: String(row.id),
    code: String(row.code),
    name: String(row.name),
    contactPerson: String(row.contact_person ?? ''),
    email: String(row.email ?? ''),
    phone: String(row.phone ?? ''),
    creditLimit: Number(row.credit_limit ?? 0),
    paymentTermsDays: Number(row.payment_terms_days ?? 30),
    riskTier: String(row.risk_tier ?? 'low') as RiskTier,
    status: String(row.status ?? 'active') as CustomerStatus,
    notes: String(row.notes ?? ''),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function mapReceivableRow(row: Record<string, unknown>): Receivable {
  return {
    id: String(row.id),
    invoiceNumber: String(row.invoice_number),
    customerId: String(row.customer_id),
    description: String(row.description ?? ''),
    issueDate: String(row.issue_date),
    dueDate: String(row.due_date),
    totalAmount: Number(row.total_amount ?? 0),
    paidAmount: Number(row.paid_amount ?? 0),
    balance: Number(row.balance ?? 0),
    status: String(row.status ?? 'unpaid') as ReceivableStatus,
    attachmentName: row.attachment_name ? String(row.attachment_name) : null,
    attachmentMime: row.attachment_mime ? String(row.attachment_mime) : null,
    attachmentDataUrl: row.attachment_data_url ? String(row.attachment_data_url) : null,
    createdBy: String(row.created_by ?? ''),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function mapPaymentRow(row: Record<string, unknown>): Payment {
  return {
    id: String(row.id),
    receivableId: String(row.receivable_id),
    customerId: String(row.customer_id),
    amount: Number(row.amount ?? 0),
    paymentDate: String(row.payment_date),
    method: String(row.method) as PaymentMethod,
    referenceNo: String(row.reference_no ?? ''),
    notes: String(row.notes ?? ''),
    recordedBy: String(row.recorded_by ?? ''),
    createdAt: String(row.created_at),
  };
}

function mapWebhookRow(row: Record<string, unknown>): WebhookEndpoint {
  return {
    id: String(row.id),
    name: String(row.name),
    targetUrl: String(row.target_url),
    eventType: String(row.event_type) as WebhookEventType,
    isActive: Boolean(row.is_active),
    lastTriggeredAt: row.last_triggered_at ? String(row.last_triggered_at) : null,
    lastStatus: row.last_status ? String(row.last_status) : null,
    createdAt: String(row.created_at),
  };
}

function mapAuditRow(row: Record<string, unknown>): AuditLog {
  return {
    id: String(row.id),
    actorEmail: String(row.actor_email),
    actorRole: String(row.actor_role) as UserRole,
    action: String(row.action),
    entityType: String(row.entity_type),
    entityId: String(row.entity_id),
    summary: String(row.summary),
    createdAt: String(row.created_at),
  };
}

function todayIsoDate(): string {
  return new Date().toISOString().slice(0, 10);
}

function computeDaysPastDue(dueDate: string, balance: number): number {
  if (balance <= 0.005) return 0;
  const today = new Date(`${todayIsoDate()}T00:00:00Z`).getTime();
  const due = new Date(`${dueDate.slice(0, 10)}T00:00:00Z`).getTime();
  if (Number.isNaN(due)) return 0;
  const diffDays = Math.floor((today - due) / (1000 * 60 * 60 * 24));
  return Math.max(0, diffDays);
}

function computeEffectiveStatus(r: Receivable, daysPastDue: number): ReceivableStatus {
  if (r.balance <= 0.005 || r.status === 'paid') return 'paid';
  if (r.status === 'disputed') return 'disputed';
  if (daysPastDue > 0) return 'overdue';
  if (r.paidAmount > 0) return 'partial';
  return 'unpaid';
}

function computeAgingBucket(
  balance: number,
  daysPastDue: number
): ReceivableEnriched['agingBucket'] {
  if (balance <= 0.005) return 'settled';
  if (daysPastDue <= 0) return 'current';
  if (daysPastDue <= 30) return '1_30';
  if (daysPastDue <= 60) return '31_60';
  if (daysPastDue <= 90) return '61_90';
  return '90_plus';
}

export async function hasAnyAdminUser(): Promise<boolean> {
  if (isSupabaseConfigured()) {
    const sb = getSupabase();
    const { data, error } = await sb
      .from('users')
      .select('id')
      .eq('role', 'admin')
      .limit(1);
    if (error) throw formatSupabaseError(error.message);
    return Boolean(data && data.length > 0);
  }
  const store = await readLocalStore();
  return store.users.some((u) => u.role === 'admin');
}

export async function findUserByEmail(email: string): Promise<StoredUser | null> {
  const normalized = email.trim().toLowerCase();
  if (isSupabaseConfigured()) {
    const sb = getSupabase();
    const { data, error } = await sb
      .from('users')
      .select('*')
      .eq('email', normalized)
      .maybeSingle();
    if (error) throw formatSupabaseError(error.message);
    return data ? mapUserRow(data as Record<string, unknown>) : null;
  }
  const store = await readLocalStore();
  return store.users.find((u) => u.email.toLowerCase() === normalized) ?? null;
}

export async function listUsers(): Promise<AuthUser[]> {
  if (isSupabaseConfigured()) {
    const sb = getSupabase();
    const { data, error } = await sb
      .from('users')
      .select('*')
      .order('created_at', { ascending: false });
    if (error) throw new Error(`Supabase query failed: ${error.message}`);
    return (data ?? []).map((r) => toAuthUser(mapUserRow(r as Record<string, unknown>)));
  }
  const store = await readLocalStore();
  return [...store.users]
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .map(toAuthUser);
}

export async function createUser(input: {
  email: string;
  fullName: string;
  passwordHash: string;
  role: UserRole;
}): Promise<AuthUser> {
  const normalizedEmail = input.email.trim().toLowerCase();
  if (isSupabaseConfigured()) {
    const sb = getSupabase();
    const { data, error } = await sb
      .from('users')
      .insert({
        email: normalizedEmail,
        full_name: input.fullName.trim(),
        password_hash: input.passwordHash,
        role: input.role,
        is_active: true,
      })
      .select('*')
      .single();
    if (error) throw new Error(error.message);
    return toAuthUser(mapUserRow(data as Record<string, unknown>));
  }
  return mutateLocalStore((store) => {
    if (store.users.some((u) => u.email.toLowerCase() === normalizedEmail)) {
      throw new Error('A user with this email already exists.');
    }
    const created: StoredUser = {
      id: crypto.randomUUID(),
      email: normalizedEmail,
      fullName: input.fullName.trim(),
      passwordHash: input.passwordHash,
      role: input.role,
      isActive: true,
      createdAt: new Date().toISOString(),
    };
    store.users.push(created);
    return toAuthUser(created);
  });
}

export async function updateUserRoleOrStatus(
  userId: string,
  patch: { role?: UserRole; isActive?: boolean }
): Promise<AuthUser> {
  if (isSupabaseConfigured()) {
    const sb = getSupabase();
    const updates: Record<string, unknown> = {};
    if (patch.role !== undefined) updates.role = patch.role;
    if (patch.isActive !== undefined) updates.is_active = patch.isActive;
    const { data, error } = await sb
      .from('users')
      .update(updates)
      .eq('id', userId)
      .select('*')
      .single();
    if (error) throw new Error(error.message);
    return toAuthUser(mapUserRow(data as Record<string, unknown>));
  }
  return mutateLocalStore((store) => {
    const user = store.users.find((u) => u.id === userId);
    if (!user) throw new Error('User not found.');
    if (patch.role !== undefined) user.role = patch.role;
    if (patch.isActive !== undefined) user.isActive = patch.isActive;
    return toAuthUser(user);
  });
}

export async function appendAuditLog(entry: {
  actorEmail: string;
  actorRole: UserRole;
  action: string;
  entityType: string;
  entityId: string;
  summary: string;
}): Promise<void> {
  if (isSupabaseConfigured()) {
    const sb = getSupabase();
    await sb.from('audit_logs').insert({
      actor_email: entry.actorEmail,
      actor_role: entry.actorRole,
      action: entry.action,
      entity_type: entry.entityType,
      entity_id: entry.entityId,
      summary: entry.summary,
    });
    return;
  }
  await mutateLocalStore((store) => {
    store.auditLogs.unshift({
      id: crypto.randomUUID(),
      actorEmail: entry.actorEmail,
      actorRole: entry.actorRole,
      action: entry.action,
      entityType: entry.entityType,
      entityId: entry.entityId,
      summary: entry.summary,
      createdAt: new Date().toISOString(),
    });
    if (store.auditLogs.length > 500) {
      store.auditLogs = store.auditLogs.slice(0, 500);
    }
  });
}

export async function listAuditLogs(limit = 60): Promise<AuditLog[]> {
  if (isSupabaseConfigured()) {
    const sb = getSupabase();
    const { data, error } = await sb
      .from('audit_logs')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(limit);
    if (error) throw new Error(error.message);
    return (data ?? []).map((r) => mapAuditRow(r as Record<string, unknown>));
  }
  const store = await readLocalStore();
  return store.auditLogs.slice(0, limit);
}

async function fetchRawLedgerData(): Promise<{
  customers: Customer[];
  receivables: Receivable[];
  payments: Payment[];
}> {
  if (isSupabaseConfigured()) {
    const sb = getSupabase();
    const [custRes, recRes, payRes] = await Promise.all([
      sb.from('customers').select('*').order('name', { ascending: true }),
      sb.from('receivables').select('*').order('due_date', { ascending: true }),
      sb.from('payments').select('*').order('payment_date', { ascending: false }),
    ]);
    if (custRes.error) throw new Error(custRes.error.message);
    if (recRes.error) throw new Error(recRes.error.message);
    if (payRes.error) throw new Error(payRes.error.message);
    return {
      customers: (custRes.data ?? []).map((r) => mapCustomerRow(r as Record<string, unknown>)),
      receivables: (recRes.data ?? []).map((r) => mapReceivableRow(r as Record<string, unknown>)),
      payments: (payRes.data ?? []).map((r) => mapPaymentRow(r as Record<string, unknown>)),
    };
  }
  const store = await readLocalStore();
  return {
    customers: store.customers,
    receivables: store.receivables,
    payments: store.payments,
  };
}

export async function listCustomersWithExposure(): Promise<CustomerWithExposure[]> {
  const { customers, receivables } = await fetchRawLedgerData();
  return customers
    .map((c) => {
      const custRecs = receivables.filter((r) => r.customerId === c.id);
      let openBalance = 0;
      let overdueBalance = 0;
      for (const r of custRecs) {
        if (r.balance > 0.005) {
          openBalance += r.balance;
          const dpd = computeDaysPastDue(r.dueDate, r.balance);
          if (dpd > 0) overdueBalance += r.balance;
        }
      }
      const utilizationPercent =
        c.creditLimit > 0 ? Math.round((openBalance / c.creditLimit) * 1000) / 10 : openBalance > 0 ? 100 : 0;
      return {
        ...c,
        openBalance: Math.round(openBalance * 100) / 100,
        overdueBalance: Math.round(overdueBalance * 100) / 100,
        utilizationPercent,
        invoiceCount: custRecs.length,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

export async function createCustomer(input: {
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
}): Promise<Customer> {
  invalidateAnalyticsCache();
  const code = input.code.trim().toUpperCase();
  if (isSupabaseConfigured()) {
    const sb = getSupabase();
    const { data, error } = await sb
      .from('customers')
      .insert({
        code,
        name: input.name.trim(),
        contact_person: input.contactPerson.trim(),
        email: input.email.trim(),
        phone: input.phone.trim(),
        credit_limit: input.creditLimit,
        payment_terms_days: input.paymentTermsDays,
        risk_tier: input.riskTier,
        status: input.status,
        notes: input.notes.trim(),
      })
      .select('*')
      .single();
    if (error) throw new Error(error.message);
    return mapCustomerRow(data as Record<string, unknown>);
  }
  return mutateLocalStore((store) => {
    if (store.customers.some((c) => c.code.toUpperCase() === code)) {
      throw new Error(`Customer code ${code} already exists.`);
    }
    const now = new Date().toISOString();
    const created: Customer = {
      id: crypto.randomUUID(),
      code,
      name: input.name.trim(),
      contactPerson: input.contactPerson.trim(),
      email: input.email.trim(),
      phone: input.phone.trim(),
      creditLimit: input.creditLimit,
      paymentTermsDays: input.paymentTermsDays,
      riskTier: input.riskTier,
      status: input.status,
      notes: input.notes.trim(),
      createdAt: now,
      updatedAt: now,
    };
    store.customers.push(created);
    return created;
  });
}

export async function updateCustomer(
  id: string,
  patch: Partial<{
    name: string;
    contactPerson: string;
    email: string;
    phone: string;
    creditLimit: number;
    paymentTermsDays: number;
    riskTier: RiskTier;
    status: CustomerStatus;
    notes: string;
  }>
): Promise<Customer> {
  invalidateAnalyticsCache();
  if (isSupabaseConfigured()) {
    const sb = getSupabase();
    const updates: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if (patch.name !== undefined) updates.name = patch.name.trim();
    if (patch.contactPerson !== undefined) updates.contact_person = patch.contactPerson.trim();
    if (patch.email !== undefined) updates.email = patch.email.trim();
    if (patch.phone !== undefined) updates.phone = patch.phone.trim();
    if (patch.creditLimit !== undefined) updates.credit_limit = patch.creditLimit;
    if (patch.paymentTermsDays !== undefined) updates.payment_terms_days = patch.paymentTermsDays;
    if (patch.riskTier !== undefined) updates.risk_tier = patch.riskTier;
    if (patch.status !== undefined) updates.status = patch.status;
    if (patch.notes !== undefined) updates.notes = patch.notes.trim();
    const { data, error } = await sb
      .from('customers')
      .update(updates)
      .eq('id', id)
      .select('*')
      .single();
    if (error) throw new Error(error.message);
    return mapCustomerRow(data as Record<string, unknown>);
  }
  return mutateLocalStore((store) => {
    const cust = store.customers.find((c) => c.id === id);
    if (!cust) throw new Error('Customer not found.');
    if (patch.name !== undefined) cust.name = patch.name.trim();
    if (patch.contactPerson !== undefined) cust.contactPerson = patch.contactPerson.trim();
    if (patch.email !== undefined) cust.email = patch.email.trim();
    if (patch.phone !== undefined) cust.phone = patch.phone.trim();
    if (patch.creditLimit !== undefined) cust.creditLimit = patch.creditLimit;
    if (patch.paymentTermsDays !== undefined) cust.paymentTermsDays = patch.paymentTermsDays;
    if (patch.riskTier !== undefined) cust.riskTier = patch.riskTier;
    if (patch.status !== undefined) cust.status = patch.status;
    if (patch.notes !== undefined) cust.notes = patch.notes.trim();
    cust.updatedAt = new Date().toISOString();
    return cust;
  });
}

export async function listReceivablesEnriched(): Promise<ReceivableEnriched[]> {
  const { customers, receivables } = await fetchRawLedgerData();
  const customerMap = new Map(customers.map((c) => [c.id, c]));
  return receivables
    .map((r) => {
      const cust = customerMap.get(r.customerId);
      const daysPastDue = computeDaysPastDue(r.dueDate, r.balance);
      const effectiveStatus = computeEffectiveStatus(r, daysPastDue);
      const agingBucket = computeAgingBucket(r.balance, daysPastDue);
      return {
        ...r,
        customerName: cust?.name ?? 'Unknown Customer',
        customerCode: cust?.code ?? '—',
        daysPastDue,
        effectiveStatus,
        agingBucket,
      };
    })
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate));
}

export async function createReceivable(input: {
  invoiceNumber: string;
  customerId: string;
  description: string;
  issueDate: string;
  dueDate: string;
  totalAmount: number;
  attachmentName?: string | null;
  attachmentMime?: string | null;
  attachmentDataUrl?: string | null;
  createdBy: string;
}): Promise<{ receivable: Receivable; creditLimitExceeded: boolean; customerName: string }> {
  invalidateAnalyticsCache();
  const invoiceNumber = input.invoiceNumber.trim().toUpperCase();
  const customers = await listCustomersWithExposure();
  const customer = customers.find((c) => c.id === input.customerId);
  if (!customer) throw new Error('Referenced customer does not exist.');
  if (customer.status === 'suspended') {
    throw new Error('Cannot issue new receivables for a suspended customer account.');
  }
  const projectedBalance = customer.openBalance + input.totalAmount;
  const creditLimitExceeded = customer.creditLimit > 0 && projectedBalance > customer.creditLimit;

  if (isSupabaseConfigured()) {
    const sb = getSupabase();
    const { data, error } = await sb
      .from('receivables')
      .insert({
        invoice_number: invoiceNumber,
        customer_id: input.customerId,
        description: input.description.trim(),
        issue_date: input.issueDate,
        due_date: input.dueDate,
        total_amount: input.totalAmount,
        paid_amount: 0,
        balance: input.totalAmount,
        status: 'unpaid',
        attachment_name: input.attachmentName ?? null,
        attachment_mime: input.attachmentMime ?? null,
        attachment_data_url: input.attachmentDataUrl ?? null,
        created_by: input.createdBy,
      })
      .select('*')
      .single();
    if (error) throw new Error(error.message);
    return {
      receivable: mapReceivableRow(data as Record<string, unknown>),
      creditLimitExceeded,
      customerName: customer.name,
    };
  }

  const created = await mutateLocalStore((store) => {
    if (store.receivables.some((r) => r.invoiceNumber.toUpperCase() === invoiceNumber)) {
      throw new Error(`Invoice ${invoiceNumber} already exists.`);
    }
    const now = new Date().toISOString();
    const rec: Receivable = {
      id: crypto.randomUUID(),
      invoiceNumber,
      customerId: input.customerId,
      description: input.description.trim(),
      issueDate: input.issueDate,
      dueDate: input.dueDate,
      totalAmount: input.totalAmount,
      paidAmount: 0,
      balance: input.totalAmount,
      status: 'unpaid',
      attachmentName: input.attachmentName ?? null,
      attachmentMime: input.attachmentMime ?? null,
      attachmentDataUrl: input.attachmentDataUrl ?? null,
      createdBy: input.createdBy,
      createdAt: now,
      updatedAt: now,
    };
    store.receivables.push(rec);
    return rec;
  });

  return {
    receivable: created,
    creditLimitExceeded,
    customerName: customer.name,
  };
}

export async function updateReceivableStatus(
  id: string,
  status: 'unpaid' | 'disputed'
): Promise<Receivable> {
  invalidateAnalyticsCache();
  if (isSupabaseConfigured()) {
    const sb = getSupabase();
    const { data: existing, error: fetchErr } = await sb
      .from('receivables')
      .select('*')
      .eq('id', id)
      .single();
    if (fetchErr || !existing) throw new Error('Receivable not found.');
    const rec = mapReceivableRow(existing as Record<string, unknown>);
    if (rec.balance <= 0.005) throw new Error('Settled invoices cannot be modified.');
    const nextStatus: ReceivableStatus =
      status === 'disputed' ? 'disputed' : rec.paidAmount > 0 ? 'partial' : 'unpaid';
    const { data, error } = await sb
      .from('receivables')
      .update({ status: nextStatus, updated_at: new Date().toISOString() })
      .eq('id', id)
      .select('*')
      .single();
    if (error) throw new Error(error.message);
    return mapReceivableRow(data as Record<string, unknown>);
  }
  return mutateLocalStore((store) => {
    const rec = store.receivables.find((r) => r.id === id);
    if (!rec) throw new Error('Receivable not found.');
    if (rec.balance <= 0.005) throw new Error('Settled invoices cannot be modified.');
    rec.status = status === 'disputed' ? 'disputed' : rec.paidAmount > 0 ? 'partial' : 'unpaid';
    rec.updatedAt = new Date().toISOString();
    return rec;
  });
}

export async function deleteReceivable(id: string): Promise<void> {
  invalidateAnalyticsCache();
  if (isSupabaseConfigured()) {
    const sb = getSupabase();
    const { error } = await sb.from('receivables').delete().eq('id', id);
    if (error) throw new Error(error.message);
    return;
  }
  await mutateLocalStore((store) => {
    const exists = store.receivables.some((r) => r.id === id);
    if (!exists) throw new Error('Receivable not found.');
    store.receivables = store.receivables.filter((r) => r.id !== id);
    store.payments = store.payments.filter((p) => p.receivableId !== id);
  });
}

export async function listPaymentsEnriched(): Promise<PaymentEnriched[]> {
  const { customers, receivables, payments } = await fetchRawLedgerData();
  const custMap = new Map(customers.map((c) => [c.id, c]));
  const recMap = new Map(receivables.map((r) => [r.id, r]));
  return payments
    .map((p) => ({
      ...p,
      invoiceNumber: recMap.get(p.receivableId)?.invoiceNumber ?? '—',
      customerName: custMap.get(p.customerId)?.name ?? 'Unknown Customer',
    }))
    .sort((a, b) => b.paymentDate.localeCompare(a.paymentDate) || b.createdAt.localeCompare(a.createdAt));
}

export async function recordPayment(input: {
  receivableId: string;
  amount: number;
  paymentDate: string;
  method: PaymentMethod;
  referenceNo: string;
  notes: string;
  recordedBy: string;
}): Promise<{ payment: Payment; receivable: Receivable }> {
  invalidateAnalyticsCache();
  if (isSupabaseConfigured()) {
    const sb = getSupabase();
    const { data: recRow, error: recErr } = await sb
      .from('receivables')
      .select('*')
      .eq('id', input.receivableId)
      .single();
    if (recErr || !recRow) throw new Error('Receivable not found.');
    const rec = mapReceivableRow(recRow as Record<string, unknown>);
    if (input.amount > rec.balance + 0.01) {
      throw new Error(`Payment amount exceeds remaining balance (${rec.balance.toFixed(2)}).`);
    }
    const newPaid = Math.round((rec.paidAmount + input.amount) * 100) / 100;
    const newBalance = Math.max(0, Math.round((rec.totalAmount - newPaid) * 100) / 100);
    const nextStatus: ReceivableStatus = newBalance <= 0.005 ? 'paid' : 'partial';

    const { data: payRow, error: payErr } = await sb
      .from('payments')
      .insert({
        receivable_id: rec.id,
        customer_id: rec.customerId,
        amount: input.amount,
        payment_date: input.paymentDate,
        method: input.method,
        reference_no: input.referenceNo.trim(),
        notes: input.notes.trim(),
        recorded_by: input.recordedBy,
      })
      .select('*')
      .single();
    if (payErr) throw new Error(payErr.message);

    const { data: updatedRec, error: updErr } = await sb
      .from('receivables')
      .update({
        paid_amount: newPaid,
        balance: newBalance,
        status: nextStatus,
        updated_at: new Date().toISOString(),
      })
      .eq('id', rec.id)
      .select('*')
      .single();
    if (updErr) throw new Error(updErr.message);

    return {
      payment: mapPaymentRow(payRow as Record<string, unknown>),
      receivable: mapReceivableRow(updatedRec as Record<string, unknown>),
    };
  }

  return mutateLocalStore((store) => {
    const rec = store.receivables.find((r) => r.id === input.receivableId);
    if (!rec) throw new Error('Receivable not found.');
    if (input.amount > rec.balance + 0.01) {
      throw new Error(`Payment amount exceeds remaining balance (${rec.balance.toFixed(2)}).`);
    }
    const newPaid = Math.round((rec.paidAmount + input.amount) * 100) / 100;
    const newBalance = Math.max(0, Math.round((rec.totalAmount - newPaid) * 100) / 100);
    rec.paidAmount = newPaid;
    rec.balance = newBalance;
    rec.status = newBalance <= 0.005 ? 'paid' : 'partial';
    rec.updatedAt = new Date().toISOString();

    const payment: Payment = {
      id: crypto.randomUUID(),
      receivableId: rec.id,
      customerId: rec.customerId,
      amount: input.amount,
      paymentDate: input.paymentDate,
      method: input.method,
      referenceNo: input.referenceNo.trim(),
      notes: input.notes.trim(),
      recordedBy: input.recordedBy,
      createdAt: new Date().toISOString(),
    };
    store.payments.unshift(payment);
    return { payment, receivable: rec };
  });
}

export async function listWebhooks(): Promise<WebhookEndpoint[]> {
  if (isSupabaseConfigured()) {
    const sb = getSupabase();
    const { data, error } = await sb
      .from('webhooks')
      .select('*')
      .order('created_at', { ascending: false });
    if (error) throw new Error(error.message);
    return (data ?? []).map((r) => mapWebhookRow(r as Record<string, unknown>));
  }
  const store = await readLocalStore();
  return store.webhooks;
}

export async function createWebhook(input: {
  name: string;
  targetUrl: string;
  eventType: WebhookEventType;
}): Promise<WebhookEndpoint> {
  const urlCheck = validateWebhookTargetUrl(input.targetUrl);
  if (!urlCheck.ok) {
    throw new Error(urlCheck.error);
  }
  if (isSupabaseConfigured()) {
    const sb = getSupabase();
    const { data, error } = await sb
      .from('webhooks')
      .insert({
        name: input.name.trim(),
        target_url: urlCheck.url,
        event_type: input.eventType,
        is_active: true,
      })
      .select('*')
      .single();
    if (error) throw new Error(error.message);
    return mapWebhookRow(data as Record<string, unknown>);
  }
  return mutateLocalStore((store) => {
    const created: WebhookEndpoint = {
      id: crypto.randomUUID(),
      name: input.name.trim(),
      targetUrl: urlCheck.url,
      eventType: input.eventType,
      isActive: true,
      lastTriggeredAt: null,
      lastStatus: null,
      createdAt: new Date().toISOString(),
    };
    store.webhooks.unshift(created);
    return created;
  });
}

export async function toggleWebhook(id: string, isActive: boolean): Promise<WebhookEndpoint> {
  if (isSupabaseConfigured()) {
    const sb = getSupabase();
    const { data, error } = await sb
      .from('webhooks')
      .update({ is_active: isActive })
      .eq('id', id)
      .select('*')
      .single();
    if (error) throw new Error(error.message);
    return mapWebhookRow(data as Record<string, unknown>);
  }
  return mutateLocalStore((store) => {
    const hook = store.webhooks.find((w) => w.id === id);
    if (!hook) throw new Error('Webhook not found.');
    hook.isActive = isActive;
    return hook;
  });
}

export async function deleteWebhook(id: string): Promise<void> {
  if (isSupabaseConfigured()) {
    const sb = getSupabase();
    const { error } = await sb.from('webhooks').delete().eq('id', id);
    if (error) throw new Error(error.message);
    return;
  }
  await mutateLocalStore((store) => {
    store.webhooks = store.webhooks.filter((w) => w.id !== id);
  });
}

async function updateWebhookDeliveryStatus(
  id: string,
  statusText: string
): Promise<void> {
  const now = new Date().toISOString();
  if (isSupabaseConfigured()) {
    const sb = getSupabase();
    await sb
      .from('webhooks')
      .update({ last_triggered_at: now, last_status: statusText })
      .eq('id', id);
    return;
  }
  await mutateLocalStore((store) => {
    const hook = store.webhooks.find((w) => w.id === id);
    if (hook) {
      hook.lastTriggeredAt = now;
      hook.lastStatus = statusText;
    }
  });
}

export async function dispatchWebhooksForEvent(
  eventType: WebhookEventType,
  payload: Record<string, unknown>,
  specificWebhookId?: string
): Promise<Array<{ id: string; status: string }>> {
  const hooks = await listWebhooks();
  const targets = hooks.filter((h) =>
    specificWebhookId ? h.id === specificWebhookId : h.isActive && h.eventType === eventType
  );
  const results: Array<{ id: string; status: string }> = [];

  for (const hook of targets) {
    const check = validateWebhookTargetUrl(hook.targetUrl);
    if (!check.ok) {
      await updateWebhookDeliveryStatus(hook.id, `Blocked: ${check.error}`);
      results.push({ id: hook.id, status: `Blocked: ${check.error}` });
      continue;
    }
    try {
      const response = await fetch(check.url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-ClaroAR-Event': eventType,
        },
        body: JSON.stringify({
          event: eventType,
          timestamp: new Date().toISOString(),
          data: payload,
        }),
        signal: AbortSignal.timeout(5000),
      });
      const statusText = `HTTP ${response.status}`;
      await updateWebhookDeliveryStatus(hook.id, statusText);
      results.push({ id: hook.id, status: statusText });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Delivery failed';
      const statusText = `Failed (${msg.slice(0, 60)})`;
      await updateWebhookDeliveryStatus(hook.id, statusText);
      results.push({ id: hook.id, status: statusText });
    }
  }
  return results;
}

export async function getDashboardAnalytics(): Promise<DashboardAnalytics> {
  const cached = await getCachedJson<DashboardAnalytics>(CACHE_KEYS.analytics);
  if (cached) {
    return cached;
  }

  const [customers, receivables, payments] = await Promise.all([
    listCustomersWithExposure(),
    listReceivablesEnriched(),
    listPaymentsEnriched(),
  ]);

  let totalOutstanding = 0;
  let totalOverdue = 0;
  let openReceivablesCount = 0;
  let overdueReceivablesCount = 0;
  let totalBilledAllTime = 0;
  let totalPaidAllTime = 0;

  const bucketMap: Record<AgingBucketSummary['key'], AgingBucketSummary> = {
    current: { key: 'current', label: 'Current (Not Due)', amount: 0, count: 0 },
    '1_30': { key: '1_30', label: '1–30 Days Past Due', amount: 0, count: 0 },
    '31_60': { key: '31_60', label: '31–60 Days Past Due', amount: 0, count: 0 },
    '61_90': { key: '61_90', label: '61–90 Days Past Due', amount: 0, count: 0 },
    '90_plus': { key: '90_plus', label: '90+ Days Past Due', amount: 0, count: 0 },
  };

  for (const r of receivables) {
    totalBilledAllTime += r.totalAmount;
    totalPaidAllTime += r.paidAmount;
    if (r.balance > 0.005) {
      openReceivablesCount += 1;
      totalOutstanding += r.balance;
      if (r.effectiveStatus === 'overdue') {
        totalOverdue += r.balance;
        overdueReceivablesCount += 1;
      }
      if (r.agingBucket !== 'settled') {
        bucketMap[r.agingBucket].amount += r.balance;
        bucketMap[r.agingBucket].count += 1;
      }
    }
  }

  const currentMonthPrefix = new Date().toISOString().slice(0, 7);
  const collectedThisMonth = payments
    .filter((p) => p.paymentDate.startsWith(currentMonthPrefix))
    .reduce((acc, p) => acc + p.amount, 0);

  const collectionRatePercent =
    totalBilledAllTime > 0
      ? Math.round((totalPaidAllTime / totalBilledAllTime) * 1000) / 10
      : 0;

  // Build 6-month trend ending current month
  const now = new Date();
  const monthlyMap = new Map<string, { month: string; collected: number; billed: number }>();
  for (let i = 5; i >= 0; i -= 1) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    const ym = d.toISOString().slice(0, 7);
    const label = d.toLocaleString('en-US', { month: 'short', year: '2-digit', timeZone: 'UTC' });
    monthlyMap.set(ym, { month: label, collected: 0, billed: 0 });
  }
  for (const r of receivables) {
    const ym = r.issueDate.slice(0, 7);
    const entry = monthlyMap.get(ym);
    if (entry) entry.billed = Math.round((entry.billed + r.totalAmount) * 100) / 100;
  }
  for (const p of payments) {
    const ym = p.paymentDate.slice(0, 7);
    const entry = monthlyMap.get(ym);
    if (entry) entry.collected = Math.round((entry.collected + p.amount) * 100) / 100;
  }

  const agingBuckets = Object.values(bucketMap).map((b) => ({
    ...b,
    amount: Math.round(b.amount * 100) / 100,
  }));

  const topRiskCustomers = [...customers]
    .filter((c) => c.openBalance > 0 || c.riskTier === 'high' || c.status !== 'active')
    .sort((a, b) => b.overdueBalance - a.overdueBalance || b.utilizationPercent - a.utilizationPercent)
    .slice(0, 5);

  const result: DashboardAnalytics = {
    totalOutstanding: Math.round(totalOutstanding * 100) / 100,
    totalOverdue: Math.round(totalOverdue * 100) / 100,
    collectedThisMonth: Math.round(collectedThisMonth * 100) / 100,
    collectionRatePercent,
    activeCustomersCount: customers.filter((c) => c.status === 'active').length,
    overCreditLimitCount: customers.filter(
      (c) => c.creditLimit > 0 && c.openBalance > c.creditLimit
    ).length,
    openReceivablesCount,
    overdueReceivablesCount,
    agingBuckets,
    monthlyCollections: Array.from(monthlyMap.values()),
    topRiskCustomers,
  };

  await setCachedJson(CACHE_KEYS.analytics, result, 60);

  return result;
}

export async function getReportsData(filter: { from?: string; to?: string } = {}): Promise<ReportsPayload> {
  const isUnfiltered = !filter.from && !filter.to;
  if (isUnfiltered) {
    const cached = await getCachedJson<ReportsPayload>(CACHE_KEYS.reportsAll);
    if (cached) return cached;
  }

  const [customers, receivables, payments] = await Promise.all([
    listCustomersWithExposure(),
    listReceivablesEnriched(),
    listPaymentsEnriched(),
  ]);
  const payload = buildReportsPayload(customers, receivables, payments, filter);
  if (isUnfiltered) {
    await setCachedJson(CACHE_KEYS.reportsAll, payload, 60);
  }
  return payload;
}

const DEFAULT_WORKSPACE_SETTINGS: WorkspaceSettings = {
  brandName: 'ClaroAR',
  theme: 'light',
  updatedAt: new Date(0).toISOString(),
};

function isMissingTableError(message: string): boolean {
  return (
    message.includes('Could not find the table') ||
    message.includes('does not exist') ||
    message.includes('workspace_settings')
  );
}

export async function getWorkspaceSettings(): Promise<WorkspaceSettings> {
  const cached = await getCachedJson<WorkspaceSettings>(CACHE_KEYS.settings);
  if (cached && cached.brandName) {
    return cached;
  }

  let resolved: WorkspaceSettings | null = null;
  if (isSupabaseConfigured()) {
    const sb = getSupabase();
    const { data, error } = await sb
      .from('workspace_settings')
      .select('brand_name, theme, updated_at')
      .eq('id', 'default')
      .maybeSingle();

    if (!error && data) {
      resolved = {
        brandName: String((data as Record<string, unknown>).brand_name || 'ClaroAR'),
        theme: (data as Record<string, unknown>).theme === 'dark' ? 'dark' : 'light',
        updatedAt: String((data as Record<string, unknown>).updated_at || new Date().toISOString()),
      };
    } else if (error && !isMissingTableError(error.message)) {
      throw formatSupabaseError(error.message);
    }
  }

  if (!resolved) {
    const store = await readLocalStore();
    resolved = store.settings ?? DEFAULT_WORKSPACE_SETTINGS;
  }

  await setCachedJson(CACHE_KEYS.settings, resolved, 120);
  return resolved;
}

export async function updateWorkspaceSettings(patch: {
  brandName?: string;
  theme?: ThemeMode;
}): Promise<WorkspaceSettings> {
  const current = await getWorkspaceSettings();
  const next: WorkspaceSettings = {
    brandName:
      patch.brandName !== undefined ? patch.brandName.trim() || 'ClaroAR' : current.brandName,
    theme: patch.theme !== undefined ? patch.theme : current.theme,
    updatedAt: new Date().toISOString(),
  };

  invalidateSettingsCache();

  if (isSupabaseConfigured()) {
    const sb = getSupabase();
    const { data, error } = await sb
      .from('workspace_settings')
      .upsert(
        {
          id: 'default',
          brand_name: next.brandName,
          theme: next.theme,
          updated_at: next.updatedAt,
        },
        { onConflict: 'id' }
      )
      .select('brand_name, theme, updated_at')
      .single();

    if (!error && data) {
      const saved: WorkspaceSettings = {
        brandName: String((data as Record<string, unknown>).brand_name || next.brandName),
        theme: (data as Record<string, unknown>).theme === 'dark' ? 'dark' : 'light',
        updatedAt: String((data as Record<string, unknown>).updated_at || next.updatedAt),
      };
      await setCachedJson(CACHE_KEYS.settings, saved, 120);
      return saved;
    }

    if (error && !isMissingTableError(error.message)) {
      throw formatSupabaseError(error.message);
    }
  }

  await mutateLocalStore((store) => {
    store.settings = next;
  });
  await setCachedJson(CACHE_KEYS.settings, next, 120);
  return next;
}

export async function purgeLedgerData(scope: DeleteDataScope): Promise<{ scope: DeleteDataScope }> {
  invalidateAnalyticsCache();

  if (isSupabaseConfigured()) {
    const sb = getSupabase();

    // Delete in foreign-key-safe order: payments -> receivables -> (customers, webhooks, audit_logs)
    const payDel = await sb.from('payments').delete().not('id', 'is', null);
    if (payDel.error) throw formatSupabaseError(payDel.error.message);

    const recDel = await sb.from('receivables').delete().not('id', 'is', null);
    if (recDel.error) throw formatSupabaseError(recDel.error.message);

    if (scope === 'all_ledger') {
      const custDel = await sb.from('customers').delete().not('id', 'is', null);
      if (custDel.error) throw formatSupabaseError(custDel.error.message);

      const hookDel = await sb.from('webhooks').delete().not('id', 'is', null);
      if (hookDel.error) throw formatSupabaseError(hookDel.error.message);

      const logDel = await sb.from('audit_logs').delete().not('id', 'is', null);
      if (logDel.error) throw formatSupabaseError(logDel.error.message);
    }

    return { scope };
  }

  await mutateLocalStore((store) => {
    store.payments = [];
    store.receivables = [];
    if (scope === 'all_ledger') {
      store.customers = [];
      store.webhooks = [];
      store.auditLogs = [];
    }
  });

  return { scope };
}

