-- ClaroAR — Credit & Receivable Tracker PostgreSQL Schema for Supabase
-- Run this script in your Supabase SQL Editor to provision tables, constraints, and indexes.

create extension if not exists "pgcrypto";

-- 1. Users & Role-Based Access Control (RBAC)
create table if not exists public.users (
  id uuid primary key default gen_random_uuid(),
  email text not null unique,
  full_name text not null,
  password_hash text not null,
  role text not null check (role in ('admin', 'collector', 'viewer')),
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

-- 2. Customers & Credit Limits
create table if not exists public.customers (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  name text not null,
  contact_person text not null default '',
  email text not null default '',
  phone text not null default '',
  credit_limit numeric(14, 2) not null default 0 check (credit_limit >= 0),
  payment_terms_days integer not null default 30 check (payment_terms_days >= 0 and payment_terms_days <= 365),
  risk_tier text not null default 'low' check (risk_tier in ('low', 'medium', 'high')),
  status text not null default 'active' check (status in ('active', 'on_hold', 'suspended')),
  notes text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 3. Accounts Receivable / Invoices
create table if not exists public.receivables (
  id uuid primary key default gen_random_uuid(),
  invoice_number text not null unique,
  customer_id uuid not null references public.customers(id) on delete restrict,
  description text not null default '',
  issue_date date not null,
  due_date date not null,
  total_amount numeric(14, 2) not null check (total_amount > 0),
  paid_amount numeric(14, 2) not null default 0 check (paid_amount >= 0),
  balance numeric(14, 2) not null check (balance >= 0),
  status text not null default 'unpaid' check (status in ('unpaid', 'partial', 'paid', 'overdue', 'disputed')),
  attachment_name text,
  attachment_mime text,
  attachment_data_url text,
  created_by text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 4. Payments & Collections
create table if not exists public.payments (
  id uuid primary key default gen_random_uuid(),
  receivable_id uuid not null references public.receivables(id) on delete cascade,
  customer_id uuid not null references public.customers(id) on delete restrict,
  amount numeric(14, 2) not null check (amount > 0),
  payment_date date not null,
  method text not null check (method in ('bank_transfer', 'gcash', 'check', 'cash', 'card')),
  reference_no text not null default '',
  notes text not null default '',
  recorded_by text not null,
  created_at timestamptz not null default now()
);

-- 5. Outbound Webhooks / Automations
create table if not exists public.webhooks (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  target_url text not null,
  event_type text not null check (event_type in ('receivable.created', 'receivable.overdue', 'payment.recorded', 'credit.limit_exceeded')),
  is_active boolean not null default true,
  last_triggered_at timestamptz,
  last_status text,
  created_at timestamptz not null default now()
);

-- 6. Audit & Monitoring Logs
create table if not exists public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  actor_email text not null,
  actor_role text not null,
  action text not null,
  entity_type text not null,
  entity_id text not null,
  summary text not null,
  created_at timestamptz not null default now()
);

-- 7. Workspace Settings (Header Branding & Theme)
create table if not exists public.workspace_settings (
  id text primary key default 'default',
  brand_name text not null default 'ClaroAR',
  theme text not null default 'light' check (theme in ('light', 'dark')),
  updated_at timestamptz not null default now()
);

-- Indexes for fast ledger filtering & aging queries
create index if not exists idx_receivables_customer_id on public.receivables(customer_id);
create index if not exists idx_receivables_due_date on public.receivables(due_date);
create index if not exists idx_receivables_status on public.receivables(status);
create index if not exists idx_payments_receivable_id on public.payments(receivable_id);
create index if not exists idx_payments_customer_id on public.payments(customer_id);
create index if not exists idx_audit_logs_created_at on public.audit_logs(created_at desc);

-- Enable Row-Level Security (backend connects with service role key; anon access stays locked down)
alter table public.users enable row level security;
alter table public.customers enable row level security;
alter table public.receivables enable row level security;
alter table public.payments enable row level security;
alter table public.webhooks enable row level security;
alter table public.audit_logs enable row level security;
alter table public.workspace_settings enable row level security;

grant usage on schema public to service_role;
grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;


