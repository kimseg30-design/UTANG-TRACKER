import nodemailer from 'nodemailer';
import type { ReportsPayload } from '../types/ledger.ts';
import { sanitizeCsvCell } from './security.ts';

export type EmailReportSection = 'all' | 'customer_balances' | 'fully_paid' | 'partial';

function cleanEnv(raw: string | undefined): string {
  return (raw ?? '').trim().replace(/^['"]|['"]$/g, '').trim();
}

export interface ResolvedSmtpConfig {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  pass: string;
  from: string;
  explicitPort: boolean;
  explicitSecure: boolean;
  overriddenWebHost?: string;
}

const GMAIL_OR_SELF_WEB_HOSTS = new Set([
  'localhost',
  '127.0.0.1',
  '0.0.0.0',
  '::1',
  'gmail.com',
  'www.gmail.com',
  'mail.google.com',
  'accounts.google.com',
  'google.com',
  'www.google.com',
]);

const NON_SMTP_WEB_PORTS = new Set([80, 443, 3000, 5173, 8080]);

function isBlockedPrivateSmtpHost(host: string): boolean {
  return (
    /^10\./.test(host) ||
    /^169\.254\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
  );
}

export function parseSmtpConfig(env: Record<string, string | undefined> = process.env): ResolvedSmtpConfig {
  const user = cleanEnv(env.SMTP_USER);
  const pass = cleanEnv(env.SMTP_PASS);

  if (!user || !pass) {
    throw new Error(
      'SMTP is not configured yet. Add SMTP_USER and SMTP_PASS (Gmail App Password) in Settings → Secrets.'
    );
  }

  let hostInput = cleanEnv(env.SMTP_HOST);
  hostInput = hostInput.replace(/^(smtps?|https?):\/\//i, '').split('/')[0] ?? '';

  let embeddedPort: number | undefined;
  const bracketedMatch = hostInput.match(/^\[([^\]]+)\]:(\d+)$/);
  if (bracketedMatch) {
    hostInput = bracketedMatch[1];
    embeddedPort = Number(bracketedMatch[2]);
  } else {
    const hostPortMatch = hostInput.match(/^([^:\s]+):(\d+)$/);
    if (hostPortMatch) {
      hostInput = hostPortMatch[1];
      embeddedPort = Number(hostPortMatch[2]);
    }
  }

  let host = (hostInput || 'smtp.gmail.com').toLowerCase();
  if (isBlockedPrivateSmtpHost(host)) {
    throw new Error(`Invalid SMTP_HOST "${host}". Private/internal network addresses are not permitted.`);
  }

  let overriddenWebHost: string | undefined;
  if (
    GMAIL_OR_SELF_WEB_HOSTS.has(host) ||
    host.endsWith('.run.app') ||
    host.endsWith('.localhost')
  ) {
    overriddenWebHost = embeddedPort ? `${host}:${embeddedPort}` : host;
    host = 'smtp.gmail.com';
  }

  const rawPortStr = cleanEnv(env.SMTP_PORT);
  const explicitPort = Boolean(rawPortStr || embeddedPort) && !overriddenWebHost;
  const parsedPortDigits = rawPortStr ? Number((rawPortStr.match(/\d+/) ?? [])[0]) : embeddedPort;
  const rawPortValid =
    parsedPortDigits && Number.isInteger(parsedPortDigits) && parsedPortDigits >= 1 && parsedPortDigits <= 65535
      ? parsedPortDigits
      : undefined;

  const port =
    overriddenWebHost || !rawPortValid || NON_SMTP_WEB_PORTS.has(rawPortValid)
      ? 465
      : rawPortValid;

  const rawSecure = cleanEnv(env.SMTP_SECURE).toLowerCase();
  const explicitSecure = rawSecure === 'true' || rawSecure === '1' || rawSecure === 'false' || rawSecure === '0';
  const secure =
    rawSecure === 'true' || rawSecure === '1'
      ? true
      : rawSecure === 'false' || rawSecure === '0'
        ? false
        : port === 465;

  const from = cleanEnv(env.SMTP_FROM) || `ClaroAR Reports <${user}>`;

  return { host, port, secure, user, pass, from, explicitPort, explicitSecure, overriddenWebHost };
}

export function isSmtpConfigured(): boolean {
  const user = cleanEnv(process.env.SMTP_USER);
  const pass = cleanEnv(process.env.SMTP_PASS);
  return Boolean(user && pass);
}

export function formatSmtpError(err: unknown, host: string, port: number): Error {
  const errorObj = err instanceof Error ? err : new Error(String(err));
  const code = (errorObj as Error & { code?: string }).code ?? '';
  const msg = errorObj.message || 'Unknown SMTP error';

  if (code === 'EAUTH' || msg.includes('535-5.7.8') || msg.includes('Invalid login')) {
    return new Error(
      'Gmail SMTP authentication failed. Verify SMTP_USER is your Gmail address and SMTP_PASS is a 16-character Google App Password (with 2-Step Verification enabled).'
    );
  }

  if (code === 'EDNS' || code === 'ENOTFOUND' || msg.includes('ENOTFOUND')) {
    return new Error(
      `Could not resolve SMTP_HOST "${host}". For Gmail, set SMTP_HOST to "smtp.gmail.com" or leave it unset.`
    );
  }

  if (
    msg.includes('Greeting never received') ||
    code === 'ETIMEDOUT' ||
    code === 'ECONNECTION' ||
    code === 'ECONNREFUSED' ||
    code === 'ESOCKET'
  ) {
    return new Error(
      `SMTP server (${host}:${port}) did not respond (${msg}). Verify SMTP_HOST ("smtp.gmail.com" for Gmail) and SMTP_PORT (465 or 587) in Settings → Secrets, and ensure outbound SMTP connections are allowed.`
    );
  }

  return errorObj;
}

function shouldRetryWithFallback(err: unknown): boolean {
  const errorObj = err instanceof Error ? err : new Error(String(err));
  const code = (errorObj as Error & { code?: string }).code ?? '';
  const msg = errorObj.message || '';
  if (code === 'EAUTH' || msg.includes('535-5.7.8') || msg.includes('Invalid login')) {
    return false;
  }
  return (
    msg.includes('Greeting never received') ||
    code === 'ETIMEDOUT' ||
    code === 'ECONNECTION' ||
    code === 'ECONNREFUSED' ||
    code === 'ESOCKET' ||
    msg.includes('wrong version number')
  );
}

export function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatPhp(amount: number): string {
  return new Intl.NumberFormat('en-PH', {
    style: 'currency',
    currency: 'PHP',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number.isFinite(amount) ? amount : 0);
}

export function buildReportCsv(report: ReportsPayload, section: EmailReportSection): string {
  const lines: string[] = [];

  if (section === 'all' || section === 'customer_balances') {
    if (section === 'all') lines.push('CUSTOMER BALANCES');
    lines.push(['Customer Code', 'Customer Name', 'Date', 'Amount Credit', 'Total Paid', 'Total Balance'].join(','));
    for (const row of report.customerBalances) {
      lines.push(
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
    if (section === 'all') lines.push('');
  }

  if (section === 'all' || section === 'fully_paid') {
    if (section === 'all') lines.push('FULLY PAID');
    lines.push(['Date', 'Customer Name', 'Invoice Number', 'Amount'].join(','));
    for (const row of report.fullyPaid) {
      lines.push(
        [
          sanitizeCsvCell(row.date),
          sanitizeCsvCell(row.name),
          sanitizeCsvCell(row.invoiceNumber),
          sanitizeCsvCell(row.amount.toFixed(2)),
        ].join(',')
      );
    }
    if (section === 'all') lines.push('');
  }

  if (section === 'all' || section === 'partial') {
    if (section === 'all') lines.push('PARTIAL PAYMENTS');
    lines.push(['Date', 'Customer Name', 'Invoice Number', 'Paid Amount', 'Total Amount', 'Remaining Balance'].join(','));
    for (const row of report.partial) {
      lines.push(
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
  }

  return lines.join('\n');
}

export function buildReportEmailContent(params: {
  report: ReportsPayload;
  section: EmailReportSection;
  dateRangeLabel: string;
  customMessage?: string;
}): { html: string; text: string; csvContent: string; filename: string } {
  const { report, section, dateRangeLabel, customMessage } = params;
  const csvContent = buildReportCsv(report, section);
  const filename = `claroar-report-${section}.csv`;

  const sectionTitle =
    section === 'customer_balances'
      ? 'Customer Balances Report'
      : section === 'fully_paid'
        ? 'Fully Paid Receivables Report'
        : section === 'partial'
          ? 'Partial Payments Report'
          : 'Credit & Receivable Summary Report';

  const safeNote = customMessage?.trim()
    ? `<p style="margin:0 0 16px;padding:12px 14px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;color:#334155;font-size:14px;">${escapeHtml(customMessage.trim())}</p>`
    : '';

  const customerBalancesTable =
    section === 'all' || section === 'customer_balances'
      ? `
      <h2 style="margin:24px 0 8px;font-size:16px;color:#0f172a;">Customer Balances</h2>
      <table style="width:100%;border-collapse:collapse;font-size:13px;">
        <thead>
          <tr style="border-bottom:1px solid #cbd5e1;text-align:left;color:#475569;">
            <th style="padding:8px 6px;">Customer</th>
            <th style="padding:8px 6px;">Date</th>
            <th style="padding:8px 6px;text-align:right;">Amount Credit</th>
            <th style="padding:8px 6px;text-align:right;">Total Balance</th>
          </tr>
        </thead>
        <tbody>
          ${
            report.customerBalances.length === 0
              ? '<tr><td colspan="4" style="padding:10px 6px;color:#64748b;">No customer balance records.</td></tr>'
              : report.customerBalances
                  .map(
                    (r) => `
                <tr style="border-bottom:1px solid #f1f5f9;">
                  <td style="padding:8px 6px;color:#0f172a;">${escapeHtml(r.customerName)} (${escapeHtml(r.customerCode)})</td>
                  <td style="padding:8px 6px;color:#475569;">${escapeHtml(r.date)}</td>
                  <td style="padding:8px 6px;text-align:right;font-family:monospace;">${escapeHtml(formatPhp(r.amountCredit))}</td>
                  <td style="padding:8px 6px;text-align:right;font-family:monospace;font-weight:600;">${escapeHtml(formatPhp(r.totalBalance))}</td>
                </tr>`
                  )
                  .join('')
          }
        </tbody>
      </table>`
      : '';

  const fullyPaidTable =
    section === 'all' || section === 'fully_paid'
      ? `
      <h2 style="margin:24px 0 8px;font-size:16px;color:#0f172a;">Fully Paid</h2>
      <table style="width:100%;border-collapse:collapse;font-size:13px;">
        <thead>
          <tr style="border-bottom:1px solid #cbd5e1;text-align:left;color:#475569;">
            <th style="padding:8px 6px;">Date</th>
            <th style="padding:8px 6px;">Name</th>
            <th style="padding:8px 6px;text-align:right;">Amount</th>
          </tr>
        </thead>
        <tbody>
          ${
            report.fullyPaid.length === 0
              ? '<tr><td colspan="3" style="padding:10px 6px;color:#64748b;">No fully paid records.</td></tr>'
              : report.fullyPaid
                  .map(
                    (r) => `
                <tr style="border-bottom:1px solid #f1f5f9;">
                  <td style="padding:8px 6px;color:#475569;">${escapeHtml(r.date)}</td>
                  <td style="padding:8px 6px;color:#0f172a;">${escapeHtml(r.name)} (${escapeHtml(r.invoiceNumber)})</td>
                  <td style="padding:8px 6px;text-align:right;font-family:monospace;color:#15803d;font-weight:600;">${escapeHtml(formatPhp(r.amount))}</td>
                </tr>`
                  )
                  .join('')
          }
        </tbody>
      </table>`
      : '';

  const partialTable =
    section === 'all' || section === 'partial'
      ? `
      <h2 style="margin:24px 0 8px;font-size:16px;color:#0f172a;">Partial</h2>
      <table style="width:100%;border-collapse:collapse;font-size:13px;">
        <thead>
          <tr style="border-bottom:1px solid #cbd5e1;text-align:left;color:#475569;">
            <th style="padding:8px 6px;">Date</th>
            <th style="padding:8px 6px;">Name</th>
            <th style="padding:8px 6px;text-align:right;">Amount Paid</th>
            <th style="padding:8px 6px;text-align:right;">Balance</th>
          </tr>
        </thead>
        <tbody>
          ${
            report.partial.length === 0
              ? '<tr><td colspan="4" style="padding:10px 6px;color:#64748b;">No partial payment records.</td></tr>'
              : report.partial
                  .map(
                    (r) => `
                <tr style="border-bottom:1px solid #f1f5f9;">
                  <td style="padding:8px 6px;color:#475569;">${escapeHtml(r.date)}</td>
                  <td style="padding:8px 6px;color:#0f172a;">${escapeHtml(r.name)} (${escapeHtml(r.invoiceNumber)})</td>
                  <td style="padding:8px 6px;text-align:right;font-family:monospace;color:#b45309;font-weight:600;">${escapeHtml(formatPhp(r.amount))}</td>
                  <td style="padding:8px 6px;text-align:right;font-family:monospace;color:#475569;">${escapeHtml(formatPhp(r.balance))}</td>
                </tr>`
                  )
                  .join('')
          }
        </tbody>
      </table>`
      : '';

  const html = `
    <div style="font-family:system-ui,-apple-system,sans-serif;max-width:720px;margin:0 auto;padding:24px;color:#0f172a;background:#ffffff;">
      <h1 style="margin:0 0 4px;font-size:20px;color:#0f172a;">ClaroAR — ${escapeHtml(sectionTitle)}</h1>
      <p style="margin:0 0 18px;font-size:13px;color:#64748b;">Period: ${escapeHtml(dateRangeLabel)}</p>
      ${safeNote}
      <div style="display:flex;gap:16px;flex-wrap:wrap;padding:12px 14px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;font-size:13px;">
        <div><strong>Credited:</strong> ${escapeHtml(formatPhp(report.totals.totalCredited))}</div>
        <div><strong>Open Balance:</strong> ${escapeHtml(formatPhp(report.totals.totalOpenBalance))}</div>
        <div><strong>Fully Paid:</strong> ${escapeHtml(formatPhp(report.totals.totalFullyPaid))}</div>
        <div><strong>Partial Paid:</strong> ${escapeHtml(formatPhp(report.totals.totalPartialPaid))}</div>
      </div>
      ${customerBalancesTable}
      ${fullyPaidTable}
      ${partialTable}
      <p style="margin:24px 0 0;font-size:12px;color:#94a3b8;">CSV export attached (${escapeHtml(filename)}).</p>
    </div>
  `;

  const text = [
    `ClaroAR - ${sectionTitle}`,
    `Period: ${dateRangeLabel}`,
    customMessage?.trim() ? `Note: ${customMessage.trim()}` : '',
    `Total Credited: ${formatPhp(report.totals.totalCredited)}`,
    `Total Open Balance: ${formatPhp(report.totals.totalOpenBalance)}`,
    `Total Fully Paid: ${formatPhp(report.totals.totalFullyPaid)}`,
    `Total Partial Paid: ${formatPhp(report.totals.totalPartialPaid)}`,
    '',
    'See attached CSV file for full itemized rows.',
  ]
    .filter(Boolean)
    .join('\n');

  return { html, text, csvContent, filename };
}

export async function sendReportViaSmtp(input: {
  recipientEmail: string;
  subject: string;
  section: EmailReportSection;
  dateRangeLabel: string;
  customMessage?: string;
  report: ReportsPayload;
}): Promise<{ messageId: string }> {
  const cfg = parseSmtpConfig();

  const { html, text, csvContent, filename } = buildReportEmailContent({
    report: input.report,
    section: input.section,
    dateRangeLabel: input.dateRangeLabel,
    customMessage: input.customMessage,
  });

  const mailOptions = {
    from: cfg.from,
    to: input.recipientEmail,
    subject: input.subject.trim() || 'ClaroAR Credit & Receivable Report',
    text,
    html,
    attachments: [
      {
        filename,
        content: csvContent,
        contentType: 'text/csv; charset=utf-8',
      },
    ],
  };

  const attempts: Array<{ port: number; secure: boolean; requireTLS?: boolean }> = [
    {
      port: cfg.port,
      secure: cfg.secure,
      requireTLS: !cfg.secure && cfg.port === 587 ? true : undefined,
    },
  ];

  // If Gmail is the target (or TLS mode wasn't explicitly locked), allow automatic fallback between 465 (SSL) and 587 (STARTTLS)
  if (cfg.host === 'smtp.gmail.com' || cfg.host === 'smtp.googlemail.com') {
    const altPort = cfg.port === 465 ? 587 : 465;
    const altSecure = altPort === 465;
    attempts.push({
      port: altPort,
      secure: altSecure,
      requireTLS: !altSecure ? true : undefined,
    });
  } else if (!cfg.explicitSecure && (cfg.port === 465 || cfg.port === 587)) {
    attempts.push({
      port: cfg.port,
      secure: !cfg.secure,
    });
  }

  let lastError: unknown;
  let lastPort = cfg.port;

  for (const attempt of attempts) {
    lastPort = attempt.port;
    const transporter = nodemailer.createTransport({
      host: cfg.host,
      port: attempt.port,
      secure: attempt.secure,
      requireTLS: attempt.requireTLS,
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 20_000,
      tls: {
        servername: cfg.host,
      },
      auth: { user: cfg.user, pass: cfg.pass },
    });

    try {
      const info = await transporter.sendMail(mailOptions);
      return { messageId: info.messageId };
    } catch (err) {
      lastError = err;
      if (!shouldRetryWithFallback(err)) {
        break;
      }
    }
  }

  throw formatSmtpError(lastError, cfg.host, lastPort);
}
