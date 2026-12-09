import { BusinessSettings, formatINR } from '../../shared/types';

/**
 * Normalizes Indian / international phone numbers for https://wa.me/<digits>
 * - Strips spaces, +, dashes, brackets
 * - Prepends 91 if a 10-digit Indian mobile number is provided
 * - Strips leading 0 on 11-digit numbers (098xxxxxxxx -> 9198xxxxxxxx)
 */
export function normalizeWhatsAppPhone(raw: string | null | undefined): string {
  const digits = String(raw || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.length === 10) return `91${digits}`;
  if (digits.length === 11 && digits.startsWith('0')) return `91${digits.slice(1)}`;
  return digits;
}

export function buildWhatsAppUrl(phone: string | null | undefined, message: string): string {
  const cleanPhone = normalizeWhatsAppPhone(phone);
  const encoded = encodeURIComponent(message);
  return cleanPhone ? `https://wa.me/${cleanPhone}?text=${encoded}` : `https://wa.me/?text=${encoded}`;
}

const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function formatShortDate(isoDate: string | null | undefined): string {
  if (!isoDate) return '-';
  const clean = String(isoDate).slice(0, 10);
  const m = clean.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return clean;
  const mon = MONTHS_SHORT[parseInt(m[2], 10) - 1] || m[2];
  return `${m[3]}-${mon}-${m[1]}`;
}

function resolveBrandPhone(rawPhone?: string): string {
  const trimmed = (rawPhone || '').trim();
  if (!trimmed) return '+91 9448903968';
  if (/^\d{10}$/.test(trimmed)) return `+91 ${trimmed}`;
  return trimmed;
}

/**
 * Returns true if the URL belongs to an internal preview or local dev host
 * (e.g. AI Studio Cloud Run preview URLs that force a Google/AI Studio sign-in popup).
 */
export function isPrivatePreviewOrigin(rawUrl: string | null | undefined): boolean {
  const s = String(rawUrl || '').trim();
  if (!s) return true;
  try {
    const parsed = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`);
    const host = parsed.hostname.toLowerCase();
    return (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '0.0.0.0' ||
      /^ais-(dev|pre)-/.test(host) ||
      host === 'aistudio.google.com' ||
      host.endsWith('.aistudio.google.com')
    );
  } catch {
    return true;
  }
}

/**
 * Normalizes a user-entered website URL to its clean origin (e.g. https://unique-erp.vercel.app).
 * Returns '' if invalid.
 */
export function normalizePublicAppUrl(rawUrl: string | null | undefined): string {
  const s = String(rawUrl || '').trim();
  if (!s) return '';
  try {
    const parsed = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    return parsed.origin.replace(/\/+$/, '');
  } catch {
    return '';
  }
}

/**
 * Resolves the safe, public, zero-login origin to use for customer PDF bill downloads.
 * Never returns an AI Studio preview URL (`ais-dev-*.run.app` / `ais-pre-*.run.app`).
 */
export function resolveCustomerBillOrigin(
  settings?: Partial<BusinessSettings> | null,
  originOverride?: string
): string {
  const candidates = [
    originOverride,
    settings?.publicAppUrl,
    typeof window !== 'undefined' && window.location?.origin ? window.location.origin : '',
  ];
  for (const candidate of candidates) {
    const clean = normalizePublicAppUrl(candidate);
    if (clean && !isPrivatePreviewOrigin(clean)) {
      return clean;
    }
  }
  return '';
}

/**
 * Builds the customer's direct, zero-login signed PDF download link hosted on the public app server.
 * Returns '' if only a private AI Studio preview origin is available so customers never see an AI Studio popup.
 */
export function buildPublicBillPdfUrl(
  sale: Record<string, unknown>,
  settings?: Partial<BusinessSettings> | null,
  originOverride?: string
): string {
  const invoiceNo = String(sale.invoice_no || '').trim();
  const token = String(sale.public_pdf_token || '').trim();
  if (!invoiceNo || !token) return '';
  const origin = resolveCustomerBillOrigin(settings, originOverride);
  if (!origin) return '';
  const safeRef = invoiceNo.replace(/\.pdf$/i, '');
  return `${origin}/api/public/bill/${encodeURIComponent(safeRef)}.pdf?k=${encodeURIComponent(token)}`;
}

/**
 * Generates a short, crisp, enterprise-grade WhatsApp bill message (like major retail brands)
 * complete with a direct clickable PDF download link when a public live domain is configured.
 */
export function buildHardwareBillWhatsAppText(
  sale: Record<string, unknown> & { items?: Array<Record<string, string>> },
  settings: BusinessSettings,
  pdfUrl?: string
): string {
  const brandPrefix = settings.brandPrefix || 'Unique';
  const brandSuffix = settings.brandSuffix || 'ALUMINIUM & INTERIORS';
  const brandName = `${brandPrefix} ${brandSuffix
    .toLowerCase()
    .replace(/\b\w/g, (c) => c.toUpperCase())}`;

  const invoiceNo = String(sale.invoice_no || '-');
  const saleDate = formatShortDate(String(sale.sale_date || ''));
  const rawCustomerName = String(sale.customer_name || '').trim();
  const greetingName =
    rawCustomerName && rawCustomerName.toLowerCase() !== 'walk-in customer'
      ? rawCustomerName
      : 'Customer';

  const grandTotal = Number(sale.grand_total || 0);
  const paid = Number(sale.paid_amount || 0);
  const due = Math.max(0, Number(sale.outstanding_amount ?? grandTotal - paid));
  const phone = resolveBrandPhone(settings.phone);
  const resolvedPdfUrl = pdfUrl !== undefined ? pdfUrl : buildPublicBillPdfUrl(sale, settings);

  const lines: string[] = [
    `Dear ${greetingName},`,
    '',
    `Thank you for your business with *${brandName}*.`,
    '',
    `*Bill No:* ${invoiceNo}  |  *Date:* ${saleDate}`,
  ];

  if (due > 0.01) {
    lines.push(
      `*Total:* ${formatINR(grandTotal)}  |  *Paid:* ${formatINR(paid)}  |  *Balance Due:* ${formatINR(due)}`
    );
    if (settings.upiId) {
      lines.push(`*UPI ID:* ${settings.upiId}`);
    }
  } else {
    lines.push(`*Amount:* ${formatINR(grandTotal)}  |  *Status:* Paid`);
  }

  if (resolvedPdfUrl) {
    lines.push('');
    lines.push('*Download Bill (PDF):*');
    lines.push(resolvedPdfUrl);
  }

  lines.push('');
  lines.push(`For any assistance, contact ${phone}.`);

  return lines.join('\n');
}

export function canNativeSharePdfFile(file: File): boolean {
  if (typeof navigator === 'undefined' || typeof navigator.share !== 'function') return false;
  if (typeof navigator.canShare !== 'function') return false;
  try {
    return navigator.canShare({ files: [file] });
  } catch {
    return false;
  }
}

export async function sharePdfFile(
  file: File,
  title: string,
  text: string
): Promise<'shared' | 'cancelled' | 'unsupported'> {
  if (!canNativeSharePdfFile(file)) return 'unsupported';
  try {
    await navigator.share({ files: [file], title, text });
    return 'shared';
  } catch (err) {
    if ((err as { name?: string })?.name === 'AbortError') return 'cancelled';
    return 'unsupported';
  }
}
