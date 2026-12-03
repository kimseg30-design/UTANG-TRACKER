import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer as createViteServer } from 'vite';
import { z } from 'zod';
import {
  appendAuditLog,
  createCustomer,
  createReceivable,
  createUser,
  createWebhook,
  deleteReceivable,
  deleteWebhook,
  dispatchWebhooksForEvent,
  findUserByEmail,
  getDashboardAnalytics,
  getReportsData,
  getWorkspaceSettings,
  hasAnyAdminUser,
  listAuditLogs,
  listCustomersWithExposure,
  listPaymentsEnriched,
  listReceivablesEnriched,
  listUsers,
  listWebhooks,
  purgeLedgerData,
  recordPayment,
  toggleWebhook,
  updateCustomer,
  updateReceivableStatus,
  updateUserRoleOrStatus,
  updateWorkspaceSettings,
} from './src/server/db.ts';
import {
  hashPassword,
  sanitizeCsvCell,
  signJwt,
  verifyJwt,
  verifyPassword,
  type JwtPayload,
} from './src/server/security.ts';
import { incrementRateLimit } from './src/server/cache.ts';
import { sendReportViaSmtp } from './src/server/mailer.ts';
import type { UserRole } from './src/types/ledger.ts';

interface AuthedRequest extends Request {
  auth?: JwtPayload;
}

const UUID_OR_ID_RE = /^[a-zA-Z0-9_-]{4,128}$/;

function validateIdParam(id: string): boolean {
  return UUID_OR_ID_RE.test(id);
}

async function authRateLimit(req: Request, res: Response, next: NextFunction): Promise<void> {
  const ip = req.ip || req.socket.remoteAddress || 'unknown';
  const result = await incrementRateLimit(`claroar:ratelimit:auth:${ip}`, 60, 20);
  if (!result.allowed) {
    res.status(429).json({ error: 'Too many authentication attempts. Please wait a minute and try again.' });
    return;
  }
  next();
}

function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  const token = header.slice('Bearer '.length).trim();
  const decoded = verifyJwt(token);
  if (!decoded) {
    res.status(401).json({ error: 'Invalid or expired session token.' });
    return;
  }
  req.auth = decoded;
  next();
}

function requireRole(roles: UserRole[]) {
  return (req: AuthedRequest, res: Response, next: NextFunction): void => {
    if (!req.auth) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (!roles.includes(req.auth.role)) {
      res.status(403).json({ error: 'Insufficient permissions for this action.' });
      return;
    }
    next();
  };
}

const bootstrapSchema = z.object({
  email: z.string().trim().email().max(160),
  fullName: z.string().trim().min(2).max(120),
  password: z.string().min(8).max(128),
  adminPasscode: z.string().max(128).optional(),
});

const loginSchema = z.object({
  email: z.string().trim().email().max(160),
  password: z.string().min(1).max(128),
});

const createUserSchema = z.object({
  email: z.string().trim().email().max(160),
  fullName: z.string().trim().min(2).max(120),
  password: z.string().min(8).max(128),
  role: z.enum(['admin', 'collector', 'viewer']),
});

const updateUserSchema = z.object({
  role: z.enum(['admin', 'collector', 'viewer']).optional(),
  isActive: z.boolean().optional(),
});

const customerSchema = z.object({
  code: z.string().trim().min(2).max(24).regex(/^[a-zA-Z0-9_-]+$/),
  name: z.string().trim().min(2).max(140),
  contactPerson: z.string().trim().max(120).default(''),
  email: z.string().trim().email().max(160).or(z.literal('')).default(''),
  phone: z.string().trim().max(40).default(''),
  creditLimit: z.number().finite().min(0).max(1_000_000_000),
  paymentTermsDays: z.number().int().min(0).max(365),
  riskTier: z.enum(['low', 'medium', 'high']).default('low'),
  status: z.enum(['active', 'on_hold', 'suspended']).default('active'),
  notes: z.string().trim().max(1000).default(''),
});

const customerPatchSchema = customerSchema.omit({ code: true }).partial();

const ALLOWED_ATTACHMENT_MIMES = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/webp',
]);

const receivableSchema = z.object({
  invoiceNumber: z.string().trim().min(2).max(40).regex(/^[a-zA-Z0-9_-]+$/),
  customerId: z.string().trim().min(4).max(128),
  description: z.string().trim().max(500).default(''),
  issueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  totalAmount: z.number().finite().positive().max(1_000_000_000),
  attachmentName: z.string().trim().max(180).nullable().optional(),
  attachmentMime: z.string().trim().max(80).nullable().optional(),
  attachmentDataUrl: z.string().max(3_000_000).nullable().optional(),
});

const receivableStatusSchema = z.object({
  status: z.enum(['unpaid', 'disputed']),
});

const paymentSchema = z.object({
  receivableId: z.string().trim().min(4).max(128),
  amount: z.number().finite().positive().max(1_000_000_000),
  paymentDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  method: z.enum(['bank_transfer', 'gcash', 'check', 'cash', 'card']),
  referenceNo: z.string().trim().max(80).default(''),
  notes: z.string().trim().max(500).default(''),
});

const webhookSchema = z.object({
  name: z.string().trim().min(2).max(100),
  targetUrl: z.string().trim().url().max(500),
  eventType: z.enum([
    'receivable.created',
    'receivable.overdue',
    'payment.recorded',
    'credit.limit_exceeded',
  ]),
});

const webhookToggleSchema = z.object({
  isActive: z.boolean(),
});

async function startServer(): Promise<void> {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '4mb' }));

  // Basic security headers for API responses
  app.use('/api', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    next();
  });

  // Health & Monitoring Liveness Check
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'claroar-api', timestamp: new Date().toISOString() });
  });

  // 1. Auth & Bootstrap Routes
  app.get('/api/auth/bootstrap-status', async (_req, res, next) => {
    try {
      const hasAdmin = await hasAnyAdminUser();
      const passcodeConfigured = Boolean(process.env.ADMIN_PASSCODE?.trim());
      res.json({
        needsAdminSetup: !hasAdmin,
        adminPasscodeConfigured: passcodeConfigured,
      });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/auth/bootstrap', authRateLimit, async (req, res, next) => {
    try {
      const parsed = bootstrapSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid input.', details: parsed.error.flatten() });
        return;
      }

      const hasAdmin = await hasAnyAdminUser();
      if (hasAdmin) {
        res.status(409).json({ error: 'Workspace administrator has already been configured.' });
        return;
      }

      const envPasscode = process.env.ADMIN_PASSCODE?.trim();
      if (envPasscode && parsed.data.adminPasscode !== envPasscode) {
        res.status(403).json({ error: 'Provided setup passcode does not match server configuration.' });
        return;
      }

      const user = await createUser({
        email: parsed.data.email,
        fullName: parsed.data.fullName,
        passwordHash: hashPassword(parsed.data.password),
        role: 'admin',
      });

      await appendAuditLog({
        actorEmail: user.email,
        actorRole: user.role,
        action: 'auth.bootstrap',
        entityType: 'user',
        entityId: user.id,
        summary: `Initialized workspace admin account (${user.email})`,
      });

      const token = signJwt({
        sub: user.id,
        email: user.email,
        fullName: user.fullName,
        role: user.role,
      });

      res.status(201).json({ token, user });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/auth/login', authRateLimit, async (req, res, next) => {
    try {
      const parsed = loginSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Please provide a valid email and password.' });
        return;
      }

      const existingUser = await findUserByEmail(parsed.data.email);
      const envPasscode = process.env.ADMIN_PASSCODE?.trim();

      if (!existingUser) {
        res.status(401).json({ error: 'Invalid email or password.' });
        return;
      }

      if (!existingUser.isActive) {
        res.status(403).json({ error: 'This account has been deactivated by an administrator.' });
        return;
      }

      const passwordValid = verifyPassword(parsed.data.password, existingUser.passwordHash);
      const passcodeOverrideValid =
        existingUser.role === 'admin' &&
        Boolean(envPasscode) &&
        parsed.data.password === envPasscode;

      if (!passwordValid && !passcodeOverrideValid) {
        res.status(401).json({ error: 'Invalid email or password.' });
        return;
      }

      const token = signJwt({
        sub: existingUser.id,
        email: existingUser.email,
        fullName: existingUser.fullName,
        role: existingUser.role,
      });

      res.json({
        token,
        user: {
          id: existingUser.id,
          email: existingUser.email,
          fullName: existingUser.fullName,
          role: existingUser.role,
          isActive: existingUser.isActive,
          createdAt: existingUser.createdAt,
        },
      });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/auth/me', requireAuth, async (req: AuthedRequest, res, next) => {
    try {
      const user = await findUserByEmail(req.auth!.email);
      if (!user || !user.isActive) {
        res.status(401).json({ error: 'Account not active.' });
        return;
      }
      res.json({
        user: {
          id: user.id,
          email: user.email,
          fullName: user.fullName,
          role: user.role,
          isActive: user.isActive,
          createdAt: user.createdAt,
        },
      });
    } catch (err) {
      next(err);
    }
  });

  // 2. Team & RBAC Management (Admin Only)
  app.get('/api/users', requireAuth, requireRole(['admin']), async (_req, res, next) => {
    try {
      const users = await listUsers();
      res.json({ users });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/users', requireAuth, requireRole(['admin']), async (req: AuthedRequest, res, next) => {
    try {
      const parsed = createUserSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid team member fields.', details: parsed.error.flatten() });
        return;
      }
      const created = await createUser({
        email: parsed.data.email,
        fullName: parsed.data.fullName,
        passwordHash: hashPassword(parsed.data.password),
        role: parsed.data.role,
      });
      await appendAuditLog({
        actorEmail: req.auth!.email,
        actorRole: req.auth!.role,
        action: 'user.created',
        entityType: 'user',
        entityId: created.id,
        summary: `Added ${created.role} account for ${created.email}`,
      });
      res.status(201).json({ user: created });
    } catch (err) {
      next(err);
    }
  });

  app.patch('/api/users/:id', requireAuth, requireRole(['admin']), async (req: AuthedRequest, res, next) => {
    try {
      const id = String(req.params.id ?? '');
      if (!validateIdParam(id)) {
        res.status(400).json({ error: 'Invalid user identifier.' });
        return;
      }
      if (id === req.auth!.sub) {
        res.status(400).json({ error: 'You cannot alter your own active administrator role.' });
        return;
      }
      const parsed = updateUserSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid update payload.' });
        return;
      }
      const updated = await updateUserRoleOrStatus(id, parsed.data);
      await appendAuditLog({
        actorEmail: req.auth!.email,
        actorRole: req.auth!.role,
        action: 'user.updated',
        entityType: 'user',
        entityId: updated.id,
        summary: `Updated ${updated.email} (${updated.role}, ${updated.isActive ? 'active' : 'disabled'})`,
      });
      res.json({ user: updated });
    } catch (err) {
      next(err);
    }
  });

  // 3. Dashboard Analytics
  app.get('/api/analytics', requireAuth, async (_req, res, next) => {
    try {
      const analytics = await getDashboardAnalytics();
      res.json(analytics);
    } catch (err) {
      next(err);
    }
  });

  // 4. Customers & Credit Limits
  app.get('/api/customers', requireAuth, async (_req, res, next) => {
    try {
      const customers = await listCustomersWithExposure();
      res.json({ customers });
    } catch (err) {
      next(err);
    }
  });

  app.post(
    '/api/customers',
    requireAuth,
    requireRole(['admin', 'collector']),
    async (req: AuthedRequest, res, next) => {
      try {
        const parsed = customerSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: 'Invalid customer data.', details: parsed.error.flatten() });
          return;
        }
        const customer = await createCustomer(parsed.data);
        await appendAuditLog({
          actorEmail: req.auth!.email,
          actorRole: req.auth!.role,
          action: 'customer.created',
          entityType: 'customer',
          entityId: customer.id,
          summary: `Created customer ${customer.code} (${customer.name}) with credit limit ${customer.creditLimit.toFixed(2)}`,
        });
        res.status(201).json({ customer });
      } catch (err) {
        next(err);
      }
    }
  );

  app.patch(
    '/api/customers/:id',
    requireAuth,
    requireRole(['admin', 'collector']),
    async (req: AuthedRequest, res, next) => {
      try {
        const id = String(req.params.id ?? '');
        if (!validateIdParam(id)) {
          res.status(400).json({ error: 'Invalid customer identifier.' });
          return;
        }
        const parsed = customerPatchSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: 'Invalid customer update payload.' });
          return;
        }
        const customer = await updateCustomer(id, parsed.data);
        await appendAuditLog({
          actorEmail: req.auth!.email,
          actorRole: req.auth!.role,
          action: 'customer.updated',
          entityType: 'customer',
          entityId: customer.id,
          summary: `Updated credit profile for ${customer.code} (${customer.name})`,
        });
        res.json({ customer });
      } catch (err) {
        next(err);
      }
    }
  );

  // 5. Receivables & Invoices
  app.get('/api/receivables', requireAuth, async (_req, res, next) => {
    try {
      const receivables = await listReceivablesEnriched();
      res.json({ receivables });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/receivables/export.csv', requireAuth, async (_req, res, next) => {
    try {
      const receivables = await listReceivablesEnriched();
      const headers = [
        'Invoice Number',
        'Customer Code',
        'Customer Name',
        'Issue Date',
        'Due Date',
        'Total Amount',
        'Paid Amount',
        'Balance',
        'Days Past Due',
        'Status',
        'Aging Bucket',
        'Description',
      ];
      const rows = receivables.map((r) => [
        sanitizeCsvCell(r.invoiceNumber),
        sanitizeCsvCell(r.customerCode),
        sanitizeCsvCell(r.customerName),
        sanitizeCsvCell(r.issueDate),
        sanitizeCsvCell(r.dueDate),
        sanitizeCsvCell(r.totalAmount.toFixed(2)),
        sanitizeCsvCell(r.paidAmount.toFixed(2)),
        sanitizeCsvCell(r.balance.toFixed(2)),
        sanitizeCsvCell(r.daysPastDue),
        sanitizeCsvCell(r.effectiveStatus),
        sanitizeCsvCell(r.agingBucket),
        sanitizeCsvCell(r.description),
      ]);
      const csv = [headers.join(','), ...rows.map((row) => row.join(','))].join('\n');
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="claroar-receivables.csv"');
      res.send(csv);
    } catch (err) {
      next(err);
    }
  });

  app.post(
    '/api/receivables',
    requireAuth,
    requireRole(['admin', 'collector']),
    async (req: AuthedRequest, res, next) => {
      try {
        const parsed = receivableSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: 'Invalid receivable fields.', details: parsed.error.flatten() });
          return;
        }
        if (parsed.data.dueDate < parsed.data.issueDate) {
          res.status(400).json({ error: 'Due date cannot be earlier than issue date.' });
          return;
        }
        if (parsed.data.attachmentDataUrl) {
          const mime = parsed.data.attachmentMime ?? '';
          if (!ALLOWED_ATTACHMENT_MIMES.has(mime) || !parsed.data.attachmentDataUrl.startsWith(`data:${mime};base64,`)) {
            res.status(400).json({ error: 'Attachment must be a valid PDF, PNG, JPEG, or WebP file under 2MB.' });
            return;
          }
        }

        const result = await createReceivable({
          ...parsed.data,
          createdBy: req.auth!.email,
        });

        await appendAuditLog({
          actorEmail: req.auth!.email,
          actorRole: req.auth!.role,
          action: 'receivable.created',
          entityType: 'receivable',
          entityId: result.receivable.id,
          summary: `Issued ${result.receivable.invoiceNumber} to ${result.customerName} for ${result.receivable.totalAmount.toFixed(2)}`,
        });

        void dispatchWebhooksForEvent('receivable.created', {
          invoiceNumber: result.receivable.invoiceNumber,
          customerName: result.customerName,
          totalAmount: result.receivable.totalAmount,
          dueDate: result.receivable.dueDate,
        });

        if (result.creditLimitExceeded) {
          void dispatchWebhooksForEvent('credit.limit_exceeded', {
            customerId: result.receivable.customerId,
            customerName: result.customerName,
            invoiceNumber: result.receivable.invoiceNumber,
          });
        }

        res.status(201).json(result);
      } catch (err) {
        next(err);
      }
    }
  );

  app.patch(
    '/api/receivables/:id/status',
    requireAuth,
    requireRole(['admin', 'collector']),
    async (req: AuthedRequest, res, next) => {
      try {
        const id = String(req.params.id ?? '');
        if (!validateIdParam(id)) {
          res.status(400).json({ error: 'Invalid receivable identifier.' });
          return;
        }
        const parsed = receivableStatusSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: 'Invalid status update.' });
          return;
        }
        const updated = await updateReceivableStatus(id, parsed.data.status);
        await appendAuditLog({
          actorEmail: req.auth!.email,
          actorRole: req.auth!.role,
          action: 'receivable.status_updated',
          entityType: 'receivable',
          entityId: updated.id,
          summary: `Marked ${updated.invoiceNumber} as ${updated.status}`,
        });
        res.json({ receivable: updated });
      } catch (err) {
        next(err);
      }
    }
  );

  app.delete(
    '/api/receivables/:id',
    requireAuth,
    requireRole(['admin']),
    async (req: AuthedRequest, res, next) => {
      try {
        const id = String(req.params.id ?? '');
        if (!validateIdParam(id)) {
          res.status(400).json({ error: 'Invalid receivable identifier.' });
          return;
        }
        await deleteReceivable(id);
        await appendAuditLog({
          actorEmail: req.auth!.email,
          actorRole: req.auth!.role,
          action: 'receivable.deleted',
          entityType: 'receivable',
          entityId: id,
          summary: `Voided/deleted receivable ${id}`,
        });
        res.json({ ok: true });
      } catch (err) {
        next(err);
      }
    }
  );

  // 6. Payments & Collections
  app.get('/api/payments', requireAuth, async (_req, res, next) => {
    try {
      const payments = await listPaymentsEnriched();
      res.json({ payments });
    } catch (err) {
      next(err);
    }
  });

  app.post(
    '/api/payments',
    requireAuth,
    requireRole(['admin', 'collector']),
    async (req: AuthedRequest, res, next) => {
      try {
        const parsed = paymentSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: 'Invalid payment payload.', details: parsed.error.flatten() });
          return;
        }
        const result = await recordPayment({
          ...parsed.data,
          recordedBy: req.auth!.email,
        });
        await appendAuditLog({
          actorEmail: req.auth!.email,
          actorRole: req.auth!.role,
          action: 'payment.recorded',
          entityType: 'payment',
          entityId: result.payment.id,
          summary: `Recorded ${result.payment.amount.toFixed(2)} (${result.payment.method}) on ${result.receivable.invoiceNumber}`,
        });

        void dispatchWebhooksForEvent('payment.recorded', {
          invoiceNumber: result.receivable.invoiceNumber,
          amount: result.payment.amount,
          method: result.payment.method,
          remainingBalance: result.receivable.balance,
        });

        res.status(201).json(result);
      } catch (err) {
        next(err);
      }
    }
  );

  // 7. Webhooks & Audit Trail
  app.get('/api/webhooks', requireAuth, requireRole(['admin']), async (_req, res, next) => {
    try {
      const webhooks = await listWebhooks();
      res.json({ webhooks });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/webhooks', requireAuth, requireRole(['admin']), async (req: AuthedRequest, res, next) => {
    try {
      const parsed = webhookSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid webhook configuration.', details: parsed.error.flatten() });
        return;
      }
      const webhook = await createWebhook(parsed.data);
      await appendAuditLog({
        actorEmail: req.auth!.email,
        actorRole: req.auth!.role,
        action: 'webhook.created',
        entityType: 'webhook',
        entityId: webhook.id,
        summary: `Configured webhook "${webhook.name}" for ${webhook.eventType}`,
      });
      res.status(201).json({ webhook });
    } catch (err) {
      next(err);
    }
  });

  app.patch('/api/webhooks/:id', requireAuth, requireRole(['admin']), async (req: AuthedRequest, res, next) => {
    try {
      const id = String(req.params.id ?? '');
      if (!validateIdParam(id)) {
        res.status(400).json({ error: 'Invalid webhook identifier.' });
        return;
      }
      const parsed = webhookToggleSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid webhook state.' });
        return;
      }
      const webhook = await toggleWebhook(id, parsed.data.isActive);
      res.json({ webhook });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/webhooks/:id/test', requireAuth, requireRole(['admin']), async (req: AuthedRequest, res, next) => {
    try {
      const id = String(req.params.id ?? '');
      if (!validateIdParam(id)) {
        res.status(400).json({ error: 'Invalid webhook identifier.' });
        return;
      }
      const results = await dispatchWebhooksForEvent(
        'receivable.created',
        { test: true, triggeredBy: req.auth!.email },
        id
      );
      res.json({ results });
    } catch (err) {
      next(err);
    }
  });

  app.delete('/api/webhooks/:id', requireAuth, requireRole(['admin']), async (req: AuthedRequest, res, next) => {
    try {
      const id = String(req.params.id ?? '');
      if (!validateIdParam(id)) {
        res.status(400).json({ error: 'Invalid webhook identifier.' });
        return;
      }
      await deleteWebhook(id);
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/audit-logs', requireAuth, requireRole(['admin', 'collector']), async (_req, res, next) => {
    try {
      const logs = await listAuditLogs(80);
      res.json({ logs });
    } catch (err) {
      next(err);
    }
  });

  // 8. Financial Reports (Customer Balances, Fully Paid, Partial)
  const reportQuerySchema = z.object({
    from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  });

  app.get('/api/reports', requireAuth, async (req, res, next) => {
    try {
      const parsed = reportQuerySchema.safeParse({
        from: typeof req.query.from === 'string' && req.query.from ? req.query.from : undefined,
        to: typeof req.query.to === 'string' && req.query.to ? req.query.to : undefined,
      });
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid date filter format. Expected YYYY-MM-DD.' });
        return;
      }
      const report = await getReportsData(parsed.data);
      res.json(report);
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/reports/export.csv', requireAuth, async (req, res, next) => {
    try {
      const section = typeof req.query.section === 'string' ? req.query.section : 'customer_balances';
      const parsed = reportQuerySchema.safeParse({
        from: typeof req.query.from === 'string' && req.query.from ? req.query.from : undefined,
        to: typeof req.query.to === 'string' && req.query.to ? req.query.to : undefined,
      });
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid date filter format.' });
        return;
      }
      const report = await getReportsData(parsed.data);
      let csvLines: string[] = [];

      if (section === 'fully_paid') {
        csvLines.push(['Date', 'Customer Name', 'Invoice Number', 'Amount'].join(','));
        for (const row of report.fullyPaid) {
          csvLines.push(
            [
              sanitizeCsvCell(row.date),
              sanitizeCsvCell(row.name),
              sanitizeCsvCell(row.invoiceNumber),
              sanitizeCsvCell(row.amount.toFixed(2)),
            ].join(',')
          );
        }
      } else if (section === 'partial') {
        csvLines.push(['Date', 'Customer Name', 'Invoice Number', 'Paid Amount', 'Total Amount', 'Remaining Balance'].join(','));
        for (const row of report.partial) {
          csvLines.push(
            [
              sanitizeCsvCell(row.date),
              sanitizeCsvCell(row.name),
              sanitizeCsvCell(row.invoiceNumber),
              sanitizeCsvCell(row.amount.toFixed(2)),
              sanitizeCsvCell(row.totalAmount.toFixed(2)),
              sanitizeCsvCell(row.balance.toFixed(2)),
            ].join(',')
          );
        }
      } else {
        csvLines.push(['Customer Code', 'Customer Name', 'Date', 'Amount Credit', 'Total Paid', 'Total Balance'].join(','));
        for (const row of report.customerBalances) {
          csvLines.push(
            [
              sanitizeCsvCell(row.customerCode),
              sanitizeCsvCell(row.customerName),
              sanitizeCsvCell(row.date),
              sanitizeCsvCell(row.amountCredit.toFixed(2)),
              sanitizeCsvCell(row.totalPaid.toFixed(2)),
              sanitizeCsvCell(row.totalBalance.toFixed(2)),
            ].join(',')
          );
        }
      }

      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="claroar-report-${section}.csv"`);
      res.send(csvLines.join('\n'));
    } catch (err) {
      next(err);
    }
  });

  const emailReportSchema = z.object({
    to: z.string().trim().email().max(160),
    section: z.enum(['all', 'customer_balances', 'fully_paid', 'partial']).default('all'),
    from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    toDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    subject: z.string().trim().min(2).max(160).default('ClaroAR Credit & Receivable Report'),
    message: z.string().trim().max(1000).optional(),
  });

  app.post(
    '/api/reports/email',
    requireAuth,
    requireRole(['admin', 'collector']),
    async (req: AuthedRequest, res, next) => {
      try {
        const rateCheck = await incrementRateLimit(`claroar:ratelimit:email:${req.auth!.sub}`, 300, 10);
        if (!rateCheck.allowed) {
          res.status(429).json({ error: 'Email rate limit reached. Please wait a few minutes before sending another report.' });
          return;
        }

        const parsed = emailReportSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: 'Please enter a valid recipient email and report options.', details: parsed.error.flatten() });
          return;
        }

        const report = await getReportsData({
          from: parsed.data.from,
          to: parsed.data.toDate,
        });

        const dateRangeLabel =
          parsed.data.from || parsed.data.toDate
            ? `${parsed.data.from ?? 'Beginning'} to ${parsed.data.toDate ?? 'Today'}`
            : 'All Dates';

        const delivery = await sendReportViaSmtp({
          recipientEmail: parsed.data.to,
          subject: parsed.data.subject,
          section: parsed.data.section,
          dateRangeLabel,
          customMessage: parsed.data.message,
          report,
        });

        await appendAuditLog({
          actorEmail: req.auth!.email,
          actorRole: req.auth!.role,
          action: 'report.emailed',
          entityType: 'report',
          entityId: parsed.data.section,
          summary: `Sent ${parsed.data.section} report via SMTP to ${parsed.data.to}`,
        });

        res.json({
          ok: true,
          recipient: parsed.data.to,
          messageId: delivery.messageId,
        });
      } catch (err) {
        next(err);
      }
    }
  );

  // 9. Workspace Settings & Admin Data Deletion
  const updateSettingsSchema = z.object({
    brandName: z.string().trim().min(2).max(40).optional(),
    theme: z.enum(['light', 'dark']).optional(),
  });

  const deleteDataSchema = z.object({
    scope: z.enum(['transactions', 'all_ledger']),
    confirmationText: z.string().trim(),
    password: z.string().min(1).max(128),
  });

  app.get('/api/settings', async (_req, res, next) => {
    try {
      const settings = await getWorkspaceSettings();
      res.json({ settings });
    } catch (err) {
      next(err);
    }
  });

  app.patch(
    '/api/settings',
    requireAuth,
    requireRole(['admin']),
    async (req: AuthedRequest, res, next) => {
      try {
        const parsed = updateSettingsSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({
            error: 'Header name must be 2–40 characters and theme must be light or dark.',
            details: parsed.error.flatten(),
          });
          return;
        }
        if (parsed.data.brandName === undefined && parsed.data.theme === undefined) {
          res.status(400).json({ error: 'Provide at least one setting to update.' });
          return;
        }

        const settings = await updateWorkspaceSettings(parsed.data);
        await appendAuditLog({
          actorEmail: req.auth!.email,
          actorRole: req.auth!.role,
          action: 'settings.updated',
          entityType: 'settings',
          entityId: 'default',
          summary: `Updated workspace settings (Header: "${settings.brandName}", Theme: ${settings.theme})`,
        });

        res.json({ settings });
      } catch (err) {
        next(err);
      }
    }
  );

  app.post(
    '/api/admin/delete-data',
    requireAuth,
    requireRole(['admin']),
    async (req: AuthedRequest, res, next) => {
      try {
        const rateCheck = await incrementRateLimit(
          `claroar:ratelimit:delete-data:${req.auth!.sub}`,
          300,
          5
        );
        if (!rateCheck.allowed) {
          res.status(429).json({ error: 'Too many deletion attempts. Please wait a few minutes.' });
          return;
        }

        const parsed = deleteDataSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: 'Invalid deletion confirmation payload.' });
          return;
        }

        if (parsed.data.confirmationText !== 'DELETE') {
          res.status(400).json({ error: 'Type DELETE in uppercase to confirm data removal.' });
          return;
        }

        const adminUser = await findUserByEmail(req.auth!.email);
        if (!adminUser || !adminUser.isActive) {
          res.status(401).json({ error: 'Administrator session is no longer active.' });
          return;
        }

        const envPasscode = process.env.ADMIN_PASSCODE?.trim();
        const passwordValid = verifyPassword(parsed.data.password, adminUser.passwordHash);
        const passcodeOverrideValid =
          Boolean(envPasscode) && parsed.data.password === envPasscode;

        if (!passwordValid && !passcodeOverrideValid) {
          res.status(403).json({ error: 'Administrator password verification failed.' });
          return;
        }

        await purgeLedgerData(parsed.data.scope);

        await appendAuditLog({
          actorEmail: req.auth!.email,
          actorRole: req.auth!.role,
          action: 'data.purged',
          entityType: 'workspace',
          entityId: parsed.data.scope,
          summary:
            parsed.data.scope === 'all_ledger'
              ? 'Deleted all customers, receivables, payments, webhooks, and prior audit logs'
              : 'Deleted all receivables and payment transactions',
        });

        res.json({ ok: true, scope: parsed.data.scope });
      } catch (err) {
        next(err);
      }
    }
  );

  // Unknown API routes return JSON 404
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  // Centralized error handler
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const message = err instanceof Error ? err.message : 'Internal server error';
    console.error('[API Error]', message);
    const status = message.includes('already exists')
      ? 409
      : message.includes('not found') || message.includes('does not exist')
        ? 404
        : message.includes('SMTP is not configured') || message.includes('did not respond') || message.includes('Could not resolve SMTP_HOST')
          ? 503
          : message.includes('Gmail SMTP authentication failed')
            ? 502
            : message.includes('exceeds') || message.includes('suspended') || message.includes('cannot') || message.includes('Invalid')
              ? 400
              : 500;
    res.status(status).json({ error: message });
  });

  // Vite Dev Middleware or Static Build Serving
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const port = Number(process.env.PORT ?? 3000);
  app.listen(port, '0.0.0.0', () => {
    console.log(`ClaroAR server listening on http://0.0.0.0:${port}`);
  });
}

void startServer();
