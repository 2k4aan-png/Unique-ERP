import { BusinessSettings, formatDateDDMMYYYY, formatINR } from '../../shared/types';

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

function resolveBrandEmail(rawEmail?: string): string {
  const trimmed = (rawEmail || '').trim();
  if (!trimmed || trimmed.toLowerCase() === 'skywindowsindia@gmail.com') {
    return 'uniquewindows.in@gmail.com';
  }
  return trimmed;
}

function resolveBrandPhone(rawPhone?: string): string {
  const trimmed = (rawPhone || '').trim();
  if (!trimmed) return '+91 9448903968';
  if (/^\d{10}$/.test(trimmed)) return `+91 ${trimmed}`;
  return trimmed;
}

export function buildHardwareBillWhatsAppText(
  sale: Record<string, unknown> & { items?: Array<Record<string, string>> },
  settings: BusinessSettings
): string {
  const brandPrefix = settings.brandPrefix || 'Unique';
  const brandSuffix = settings.brandSuffix || 'ALUMINIUM & INTERIORS';
  const invoiceNo = String(sale.invoice_no || '-');
  const docType = String(sale.doc_type || 'Bill');
  const saleDate = formatDateDDMMYYYY(String(sale.sale_date || ''));
  const rawCustomerName = String(sale.customer_name || '').trim();
  const greetingName =
    rawCustomerName && rawCustomerName.toLowerCase() !== 'walk-in customer'
      ? rawCustomerName
      : 'Sir / Madam';
  const items = Array.isArray(sale.items) ? sale.items : [];

  const subtotal = Number(sale.subtotal || 0);
  const discount = Number(sale.discount_amount || 0);
  const cgst = Number(sale.cgst || 0);
  const sgst = Number(sale.sgst || 0);
  const igst = Number(sale.igst || 0);
  const grandTotal = Number(sale.grand_total || 0);
  const paid = Number(sale.paid_amount || 0);
  const due = Math.max(0, Number(sale.outstanding_amount ?? grandTotal - paid));
  const phone = resolveBrandPhone(settings.phone);
  const email = resolveBrandEmail(settings.email);

  const lines: string[] = [
    `Hello *${greetingName}*,`,
    '',
    `Thank you for choosing *${brandPrefix} ${brandSuffix}* (Since 1996). Please find your ${docType.toLowerCase()} summary below — the official PDF bill is attached for your records.`,
    '',
    '━━━━━━━━━━━━━━━━━━━━━━',
    `*${docType.toUpperCase()} : ${invoiceNo}*`,
    `Date : ${saleDate}`,
    '━━━━━━━━━━━━━━━━━━━━━━',
  ];

  if (items.length > 0) {
    lines.push('*Items Billed:*');
    items.forEach((it, idx) => {
      const qty = Number(it.qty || 0);
      const unit = it.unit || 'Pieces';
      const rate = Number(it.applied_rate || 0);
      const lineAmt = Number(it.line_total || qty * rate);
      lines.push(
        `${idx + 1}. ${it.item_name || 'Material'} (${qty} ${unit} × ${formatINR(rate)}) = *${formatINR(lineAmt)}*`
      );
    });
    lines.push('');
  }

  lines.push(`Subtotal : ${formatINR(subtotal)}`);
  if (discount > 0) lines.push(`Discount : -${formatINR(discount)}`);
  if (cgst > 0) lines.push(`CGST : ${formatINR(cgst)}`);
  if (sgst > 0) lines.push(`SGST : ${formatINR(sgst)}`);
  if (igst > 0) lines.push(`IGST : ${formatINR(igst)}`);
  lines.push(`*Grand Total : ${formatINR(grandTotal)}*`);
  lines.push(`Amount Paid : ${formatINR(paid)}`);

  if (due > 0.01) {
    lines.push(`*Balance Due : ${formatINR(due)}*`);
    lines.push('');
    lines.push('*Payment Details:*');
    if (settings.upiId) {
      lines.push(`UPI ID : ${settings.upiId}`);
    }
    if (settings.bankAccNo && settings.bankIfsc) {
      lines.push(`Bank : ${settings.bankBranch || 'ICICI Bank'}`);
      lines.push(`A/c No : ${settings.bankAccNo} | IFSC : ${settings.bankIfsc}`);
    }
  } else {
    lines.push('*Status : Paid in Full*');
  }

  lines.push('');
  lines.push('For any queries or future orders, feel free to reply to this message or reach us directly:');
  lines.push(`*${brandPrefix} ${brandSuffix}*`);
  lines.push(`Phone: ${phone} | Email: ${email}`);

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
