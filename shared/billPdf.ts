import { jsPDF } from 'jspdf';
import { BusinessSettings } from './types.js';

// ---------- BRAND PALETTE (UNIQUE ALUMINIUM & INTERIORS — SINCE 1996) ----------

const BRAND_SLATE: [number, number, number] = [15, 23, 42]; // #0F172A
const BRAND_GREEN: [number, number, number] = [21, 128, 61]; // #15803D
const TEXT_DARK: [number, number, number] = [30, 41, 59]; // #1E293B
const TEXT_MUTED: [number, number, number] = [100, 116, 139]; // #64748B
const BORDER_LIGHT: [number, number, number] = [203, 213, 225]; // #CBD5E1
const BORDER_SUBTLE: [number, number, number] = [226, 232, 240]; // #E2E8F0
const SURFACE_TINT: [number, number, number] = [248, 250, 252]; // #F8FAFC
const GREEN_TINT: [number, number, number] = [240, 253, 244]; // #F0FDF4
const AMBER_TINT: [number, number, number] = [255, 251, 235]; // #FFFBEB
const AMBER_TEXT: [number, number, number] = [180, 83, 9]; // #B45309

type Point = [number, number];

const P1_GREEN_POLYS: Point[][] = [
  [
    [6, 8],
    [20, 13],
    [20, 19],
    [13, 17],
    [13, 67],
    [20, 65],
    [20, 71],
    [6, 76],
  ],
  [
    [22, 6],
    [52, 18],
    [45, 21],
    [31, 15],
    [31, 69],
    [45, 63],
    [52, 66],
    [22, 78],
  ],
];

const P1_SLATE_POLYS: Point[][] = [
  [
    [39, 28],
    [58, 21.5],
    [58, 40],
    [39, 40],
  ],
  [
    [62, 20],
    [82, 13],
    [82, 40],
    [62, 40],
  ],
  [
    [39, 44],
    [58, 44],
    [58, 62.5],
    [39, 56],
  ],
  [
    [62, 44],
    [82, 44],
    [82, 71],
    [62, 64],
  ],
];

function drawFilledPolygon(
  doc: jsPDF,
  pts: Point[],
  originX: number,
  originY: number,
  scale: number,
  rgb: [number, number, number]
) {
  if (pts.length < 3) return;
  const startX = originX + pts[0][0] * scale;
  const startY = originY + pts[0][1] * scale;
  const segments: Array<[number, number]> = [];
  for (let i = 1; i < pts.length; i++) {
    segments.push([(pts[i][0] - pts[i - 1][0]) * scale, (pts[i][1] - pts[i - 1][1]) * scale]);
  }
  doc.setFillColor(rgb[0], rgb[1], rgb[2]);
  doc.lines(segments, startX, startY, [1, 1], 'F', true);
}

export function drawUniqueP1Mark(doc: jsPDF, x: number, y: number, widthMm: number) {
  const s = widthMm / 88;
  for (const poly of P1_GREEN_POLYS) {
    drawFilledPolygon(doc, poly, x, y, s, BRAND_GREEN);
  }
  for (const poly of P1_SLATE_POLYS) {
    drawFilledPolygon(doc, poly, x, y, s, BRAND_SLATE);
  }
}

export function drawUniqueP6Seal(doc: jsPDF, x: number, y: number, widthMm: number) {
  const s = widthMm / 88;
  doc.setDrawColor(BRAND_SLATE[0], BRAND_SLATE[1], BRAND_SLATE[2]);
  doc.setLineWidth(Math.max(0.35, 3.2 * s));
  doc.rect(x + 4 * s, y + 4 * s, 80 * s, 76 * s);

  const innerX = x + 9.5 * s;
  const innerY = y + 8.5 * s;
  const innerS = s * 0.78;
  for (const poly of P1_GREEN_POLYS) {
    drawFilledPolygon(doc, poly, innerX, innerY, innerS, BRAND_GREEN);
  }
  for (const poly of P1_SLATE_POLYS) {
    drawFilledPolygon(doc, poly, innerX, innerY, innerS, BRAND_SLATE);
  }
}

const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function formatDateDDMMMYYYY(isoDate: string | null | undefined): string {
  if (!isoDate) return '-';
  const clean = String(isoDate).slice(0, 10);
  const m = clean.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return clean;
  const monIdx = parseInt(m[2], 10) - 1;
  const mon = MONTHS_SHORT[monIdx] || m[2];
  return `${m[3]}-${mon}-${m[1]}`;
}

export function formatAmountPdf(amount: number | string | null | undefined, showPlus = false): string {
  const n = Number(amount || 0);
  if (!Number.isFinite(n)) return '0.00';
  const sign = n < -0.004 ? '-' : showPlus && n > 0.004 ? '+' : '';
  const formatted = Math.abs(n).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return `${sign}${formatted}`;
}

export function resolveBrandEmail(rawEmail?: string): string {
  const trimmed = (rawEmail || '').trim();
  if (!trimmed || trimmed.toLowerCase() === 'skywindowsindia@gmail.com') {
    return 'uniquewindows.in@gmail.com';
  }
  return trimmed;
}

export function resolveBrandPhone(rawPhone?: string): string {
  const trimmed = (rawPhone || '').trim();
  if (!trimmed) return '+91 9448903968';
  if (/^\d{10}$/.test(trimmed)) return `+91 ${trimmed}`;
  return trimmed;
}

function formatQtyUnit(qtyRaw: string | undefined, unitRaw: string | undefined): string {
  const qtyNum = Number(qtyRaw || 0);
  const qtyStr = Number.isFinite(qtyNum)
    ? Number.isInteger(qtyNum)
      ? String(qtyNum)
      : qtyNum.toFixed(2).replace(/\.?0+$/, '')
    : String(qtyRaw || '0');
  const u = String(unitRaw || '').trim();
  const low = u.toLowerCase();
  if (!u) return qtyStr;
  if (low === 'pieces' || low === 'piece' || low === 'pcs' || low === 'pc') {
    return `${qtyStr} ${qtyNum === 1 ? 'Pc' : 'Pcs'}`;
  }
  if (low.includes('sq') || low === 'sft') return `${qtyStr} Sq.Ft`;
  if (low === 'meter' || low === 'metre' || low === 'meters' || low === 'mtr') return `${qtyStr} Mtr`;
  if (low === 'roll' || low === 'rolls') return `${qtyStr} ${qtyNum === 1 ? 'Roll' : 'Rolls'}`;
  if (low === 'pair' || low === 'pairs') return `${qtyStr} ${qtyNum === 1 ? 'Pair' : 'Pairs'}`;
  if (low === 'loose' || low === 'lumpsum' || low === 'custom') {
    return qtyNum === 1 ? 'Loose' : `${qtyStr} Loose`;
  }
  if (low === 'service' || low === 'fixing' || low === 'repair') {
    return qtyNum === 1 ? 'Service' : `${qtyStr} Service`;
  }
  if (low === 'length' || low === 'lengths') return `${qtyStr} ${qtyNum === 1 ? 'Len' : 'Lens'}`;
  if (low === 'feet' || low === 'foot' || low === 'ft') return `${qtyStr} Ft`;
  if (low === 'kg' || low === 'kgs') return `${qtyStr} Kg`;
  return `${qtyStr} ${u}`;
}

function twoDigitWords(n: number): string {
  const ones = [
    '',
    'One',
    'Two',
    'Three',
    'Four',
    'Five',
    'Six',
    'Seven',
    'Eight',
    'Nine',
    'Ten',
    'Eleven',
    'Twelve',
    'Thirteen',
    'Fourteen',
    'Fifteen',
    'Sixteen',
    'Seventeen',
    'Eighteen',
    'Nineteen',
  ];
  const tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
  if (n < 20) return ones[n] || '';
  const t = Math.floor(n / 10);
  const o = n % 10;
  return o ? `${tens[t]} ${ones[o]}` : tens[t];
}

function threeDigitWords(n: number): string {
  const h = Math.floor(n / 100);
  const rem = n % 100;
  const parts: string[] = [];
  if (h > 0) parts.push(`${twoDigitWords(h)} Hundred`);
  if (rem > 0) parts.push(twoDigitWords(rem));
  return parts.join(' ');
}

export function amountInWordsINR(amount: number | string | null | undefined): string {
  const n = Math.abs(Number(amount || 0));
  if (!Number.isFinite(n) || n < 0.005) return 'Rupees Zero Only';

  let whole = Math.floor(n + 1e-6);
  let paise = Math.round((n - whole) * 100);
  if (paise >= 100) {
    whole += 1;
    paise = 0;
  }

  const parts: string[] = [];
  const crore = Math.floor(whole / 10000000);
  whole %= 10000000;
  const lakh = Math.floor(whole / 100000);
  whole %= 100000;
  const thousand = Math.floor(whole / 1000);
  whole %= 1000;

  if (crore > 0) parts.push(`${threeDigitWords(crore)} Crore`);
  if (lakh > 0) parts.push(`${twoDigitWords(lakh)} Lakh`);
  if (thousand > 0) parts.push(`${twoDigitWords(thousand)} Thousand`);
  if (whole > 0) parts.push(threeDigitWords(whole));

  const rupeeStr = parts.length > 0 ? `Rupees ${parts.join(' ')}` : 'Rupees Zero';
  if (paise > 0) {
    return `${rupeeStr} and ${twoDigitWords(paise)} Paise Only`;
  }
  return `${rupeeStr} Only`;
}

export interface CompactHardwareSaleInput {
  invoice_no?: unknown;
  doc_type?: unknown;
  customer_name?: unknown;
  customer_phone?: unknown;
  customer_gstin?: unknown;
  sale_date?: unknown;
  subtotal?: unknown;
  discount_amount?: unknown;
  cgst?: unknown;
  sgst?: unknown;
  igst?: unknown;
  grand_total?: unknown;
  paid_amount?: unknown;
  outstanding_amount?: unknown;
  payment_status?: unknown;
  payment_method?: unknown;
  notes?: unknown;
  items?: Array<Record<string, string>>;
}

export function getCompactHardwareBillFileName(sale: CompactHardwareSaleInput): string {
  const rawInv = String(sale.invoice_no || 'Bill').replace(/[^A-Za-z0-9_-]/g, '');
  return `Unique_Bill_${rawInv || 'Invoice'}.pdf`;
}

interface CompactRow {
  sl: string;
  title: string;
  subtitle: string;
  qty: string;
  rate: string;
  amount: number;
}

interface CompactTotalRow {
  label: string;
  amount: number;
  bold?: boolean;
  showPlus?: boolean;
  highlight?: 'grand' | 'balance' | 'paid';
}

/**
 * Generates a crisp, compact A5-portrait (148mm wide, minimum 168mm tall so portrait orientation
 * never swaps or clips) branded PDF bill with zero awkward blank space.
 * Supports multi-page A5 cleanly when a bill has many items.
 * Works identically in browser (jsPDF) and Node.js / Vercel serverless functions.
 */
export function createCompactHardwareBillDoc(
  sale: CompactHardwareSaleInput,
  settings: BusinessSettings
): jsPDF {
  const PAGE_W = 148; // A5 portrait width (148mm)
  const L = 9.5;
  const R = PAGE_W - 9.5; // 138.5
  const W = R - L; // 129

  // Table column coordinates across 129mm width (generous right breathing room for all fonts)
  const C_SL = L; // 9.5 (w 8)
  const C_ITEM = L + 8; // 17.5 (w 56)
  const C_QTY = L + 64; // 73.5 (w 19)
  const C_RATE = L + 83; // 92.5 (w 21)
  const C_AMT = L + 104; // 113.5 (w 25)
  const C_END = R; // 138.5

  const brandPrefix = settings.brandPrefix || 'Unique';
  const brandSuffix = settings.brandSuffix || 'ALUMINIUM & INTERIORS';
  const address =
    settings.address ||
    '# 81/2, Doddabettahalli, Yelahanka Main Road, Vidyaranyapura Post, Bengaluru - 560 097.';
  const gstin = settings.gstin || '29AANPI8460K1Z1';
  const phone = resolveBrandPhone(settings.phone);
  const email = resolveBrandEmail(settings.email);
  const bankAccNo = settings.bankAccNo || '313105000705';
  const bankIfsc = settings.bankIfsc || 'ICIC0003131';
  const bankBranch = (settings.bankBranch || 'ICICI BANK').split(',')[0].trim();

  const docType = String(sale.doc_type || 'CASH BILL').toUpperCase();
  const isGstInvoice = docType.includes('GST');
  const invoiceNo = String(sale.invoice_no || '-');
  const saleDateStr = formatDateDDMMMYYYY(String(sale.sale_date || ''));
  const payMethod = String(sale.payment_method || sale.payment_status || 'Cash');
  const partyName = String(sale.customer_name || 'Walk-in Customer');
  const partyPhone = String(sale.customer_phone || '').trim();
  const partyGstin = String(sale.customer_gstin || '').trim();
  const notes = String(sale.notes || '').trim();

  const rawItems = Array.isArray(sale.items) ? sale.items : [];
  const rows: CompactRow[] =
    rawItems.length > 0
      ? rawItems.map((it, idx) => {
          const uLow = String(it.unit || '').trim().toLowerCase();
          const isFlatLine =
            (uLow === 'loose' || uLow === 'service' || uLow === 'fixing' || uLow === 'repair') &&
            Number(it.qty || 0) === 1;
          return {
            sl: String(idx + 1),
            title: it.item_name || 'Hardware Item',
            subtitle: isGstInvoice && Number(it.gst_rate || 0) > 0 ? `GST ${it.gst_rate}%` : '',
            qty: formatQtyUnit(it.qty, it.unit),
            rate: isFlatLine ? '-' : formatAmountPdf(it.applied_rate || 0),
            amount: Number(it.line_total || 0),
          };
        })
      : [
          {
            sl: '1',
            title: 'Hardware & Architectural Material Supply',
            subtitle: '',
            qty: '1 Lot',
            rate: formatAmountPdf(Number(sale.grand_total || 0)),
            amount: Number(sale.grand_total || 0),
          },
        ];

  const subtotal = Number(sale.subtotal || 0);
  const discount = Number(sale.discount_amount || 0);
  const cgst = Number(sale.cgst || 0);
  const sgst = Number(sale.sgst || 0);
  const igst = Number(sale.igst || 0);
  const grandTotal = Number(sale.grand_total || 0);
  const paid = Number(sale.paid_amount || 0);
  const balance = Math.max(0, Number(sale.outstanding_amount ?? grandTotal - paid));
  const computedSum = subtotal - discount + cgst + sgst + igst;
  const roundOff = Number((grandTotal - computedSum).toFixed(2));
  const isPaid = balance < 0.01;

  const totals: CompactTotalRow[] = [];
  const hasAdjustments = discount > 0 || cgst > 0 || sgst > 0 || igst > 0 || Math.abs(roundOff) > 0.001;
  if (hasAdjustments) {
    totals.push({ label: 'Subtotal', amount: subtotal });
  }
  if (discount > 0) totals.push({ label: 'Discount', amount: -discount });
  if (cgst > 0) totals.push({ label: 'CGST', amount: cgst });
  if (sgst > 0) totals.push({ label: 'SGST', amount: sgst });
  if (igst > 0) totals.push({ label: 'IGST', amount: igst });
  if (Math.abs(roundOff) > 0.001) totals.push({ label: 'Round Off', amount: roundOff, showPlus: true });
  totals.push({ label: 'GRAND TOTAL', amount: grandTotal, bold: true, highlight: 'grand' });
  if (paid > 0) {
    totals.push({ label: 'Amount Paid', amount: paid, highlight: 'paid' });
  }
  totals.push({ label: isPaid ? 'STATUS' : 'BALANCE DUE', amount: balance, bold: true, highlight: 'balance' });

  // Measure layout with scratch A5 jsPDF instance (strictly portrait: 148 x 210)
  const probe = new jsPDF({ unit: 'mm', format: [PAGE_W, 210], orientation: 'portrait' });
  const measuredRows = rows.map((row) => {
    probe.setFont('helvetica', 'bold');
    probe.setFontSize(8.1);
    const titleLines: string[] = probe.splitTextToSize(row.title, C_QTY - C_ITEM - 3.5);
    const subLines: string[] = row.subtitle ? [row.subtitle] : [];
    const contentH = titleLines.length * 3.6 + subLines.length * 2.9;
    const rowH = Math.max(8.5, contentH + 3.8);
    return { row, titleLines, subLines, rowH };
  });

  probe.setFont('helvetica', 'normal');
  probe.setFontSize(6.2);
  const addrLines: string[] = probe.splitTextToSize(address, 60).slice(0, 2);
  const notesLines: string[] = notes ? probe.splitTextToSize(`Notes: ${notes}`, W - 6).slice(0, 2) : [];

  const headerBandH = 26;
  const titleBandH = 10;
  const infoCardH = partyGstin ? 22 : 19.5;
  const tableHeaderH = 7.4;
  const tableBodyH = measuredRows.reduce((s, r) => s + r.rowH, 0);
  const notesH = notesLines.length > 0 ? notesLines.length * 3.2 + 4.5 : 0;
  const totalRowH = 6.5;
  const totalsH = Math.max(26, totals.length * totalRowH);
  const leftMetaH = 26;
  const summaryH = Math.max(totalsH, leftMetaH);
  const footerH = 24;
  const bottomMargin = 8;

  const singlePageNeededH =
    headerBandH +
    titleBandH +
    infoCardH +
    4.5 +
    tableHeaderH +
    tableBodyH +
    notesH +
    5.5 +
    summaryH +
    6.5 +
    footerH +
    bottomMargin;

  // CRITICAL: PAGE_H must ALWAYS be strictly greater than PAGE_W (148mm) so jsPDF never swaps
  // width and height in portrait mode. Standard compact range: 156mm .. 260mm single page,
  // or standard A5 (210mm) multi-page when a bill has many line items.
  const useMultiPage = singlePageNeededH > 260;
  const PAGE_H = useMultiPage ? 210 : Math.max(156, Math.ceil(singlePageNeededH));
  const doc = new jsPDF({ unit: 'mm', format: [PAGE_W, PAGE_H], orientation: 'portrait' });

  const drawPageHeader = (pageNum: number): number => {
    // Soft tinted top header band for refined executive look
    doc.setFillColor(SURFACE_TINT[0], SURFACE_TINT[1], SURFACE_TINT[2]);
    doc.rect(0, 0, PAGE_W, headerBandH, 'F');

    // Architectural top brand bar (#15803D + #0F172A hairline)
    doc.setFillColor(BRAND_GREEN[0], BRAND_GREEN[1], BRAND_GREEN[2]);
    doc.rect(0, 0, PAGE_W, 2.4, 'F');
    doc.setFillColor(BRAND_SLATE[0], BRAND_SLATE[1], BRAND_SLATE[2]);
    doc.rect(0, 2.4, PAGE_W, 0.55, 'F');

    // Left: Official P1 Architectural Mark + Stacked Brand Wordmark
    const hTop = 7;
    drawUniqueP1Mark(doc, L, hTop, 11.5);

    const lockX = L + 14;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(15);
    doc.setTextColor(BRAND_SLATE[0], BRAND_SLATE[1], BRAND_SLATE[2]);
    doc.text(brandPrefix, lockX, hTop + 5);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.2);
    doc.setTextColor(BRAND_GREEN[0], BRAND_GREEN[1], BRAND_GREEN[2]);
    doc.text(brandSuffix, lockX, hTop + 8.4);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(5.4);
    doc.setTextColor(TEXT_MUTED[0], TEXT_MUTED[1], TEXT_MUTED[2]);
    doc.text('uPVC & ALUMINIUM SYSTEMS · SINCE 1996', lockX, hTop + 11.4);

    // Right: Business Address, Contact, GSTIN (clean right margin inside R)
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.1);
    doc.setTextColor(TEXT_MUTED[0], TEXT_MUTED[1], TEXT_MUTED[2]);
    doc.text(addrLines, R - 0.5, hTop + 2.4, { align: 'right' });

    const cY = hTop + 2.4 + addrLines.length * 2.85 + 0.6;
    doc.setTextColor(TEXT_DARK[0], TEXT_DARK[1], TEXT_DARK[2]);
    doc.text(`${phone}  |  ${email}`, R - 0.5, cY, { align: 'right' });

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.5);
    doc.setTextColor(BRAND_SLATE[0], BRAND_SLATE[1], BRAND_SLATE[2]);
    doc.text(`GSTIN: ${gstin}`, R - 0.5, cY + 3.1, { align: 'right' });

    // Clean bottom border of header band
    doc.setDrawColor(BRAND_SLATE[0], BRAND_SLATE[1], BRAND_SLATE[2]);
    doc.setLineWidth(0.45);
    doc.line(0, headerBandH, PAGE_W, headerBandH);

    // Subtle micro-footer on every page
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(5.6);
    doc.setTextColor(TEXT_MUTED[0], TEXT_MUTED[1], TEXT_MUTED[2]);
    doc.text(
      `Thank you for your business · ${brandPrefix} ${brandSuffix} · ${phone} · ${email}`,
      PAGE_W / 2,
      PAGE_H - 4.4,
      { align: 'center' }
    );
    if (useMultiPage) {
      doc.text(`Page ${pageNum}`, R, PAGE_H - 4.4, { align: 'right' });
    }

    // Document Title + Status Badge Row
    let curY = headerBandH + 6.4;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    doc.setTextColor(BRAND_SLATE[0], BRAND_SLATE[1], BRAND_SLATE[2]);
    doc.text(docType, L, curY);

    const badgeLabel = isPaid ? 'PAID IN FULL' : `BALANCE Rs. ${formatAmountPdf(balance)}`;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.4);
    const tagW = doc.getTextWidth(badgeLabel) + 8.5;
    const tagX = R - tagW;
    const tagY = curY - 3.9;
    if (isPaid) {
      doc.setFillColor(GREEN_TINT[0], GREEN_TINT[1], GREEN_TINT[2]);
      doc.setDrawColor(BRAND_GREEN[0], BRAND_GREEN[1], BRAND_GREEN[2]);
      doc.setTextColor(BRAND_GREEN[0], BRAND_GREEN[1], BRAND_GREEN[2]);
    } else {
      doc.setFillColor(AMBER_TINT[0], AMBER_TINT[1], AMBER_TINT[2]);
      doc.setDrawColor(AMBER_TEXT[0], AMBER_TEXT[1], AMBER_TEXT[2]);
      doc.setTextColor(AMBER_TEXT[0], AMBER_TEXT[1], AMBER_TEXT[2]);
    }
    doc.setLineWidth(0.26);
    doc.roundedRect(tagX, tagY, tagW, 4.9, 1.1, 1.1, 'FD');
    doc.text(badgeLabel, tagX + tagW / 2, tagY + 3.35, { align: 'center' });

    // Customer & Invoice Metadata Card
    curY += 3.2;
    const splitX = L + 72;
    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(BORDER_LIGHT[0], BORDER_LIGHT[1], BORDER_LIGHT[2]);
    doc.setLineWidth(0.24);
    doc.roundedRect(L, curY, W, infoCardH, 1.2, 1.2, 'FD');

    // Left panel subtle tint for Bill To
    doc.setFillColor(SURFACE_TINT[0], SURFACE_TINT[1], SURFACE_TINT[2]);
    doc.rect(L + 0.2, curY + 0.2, splitX - L - 0.2, infoCardH - 0.4, 'F');
    doc.setDrawColor(BORDER_LIGHT[0], BORDER_LIGHT[1], BORDER_LIGHT[2]);
    doc.line(splitX, curY, splitX, curY + infoCardH);
    doc.roundedRect(L, curY, W, infoCardH, 1.2, 1.2, 'S');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6);
    doc.setTextColor(BRAND_GREEN[0], BRAND_GREEN[1], BRAND_GREEN[2]);
    doc.text('BILL TO', L + 3.2, curY + 4.3);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(BRAND_SLATE[0], BRAND_SLATE[1], BRAND_SLATE[2]);
    doc.text(partyName, L + 3.2, curY + 9.1, { maxWidth: splitX - L - 6.4 });

    let py = curY + 13.3;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.3);
    doc.setTextColor(TEXT_DARK[0], TEXT_DARK[1], TEXT_DARK[2]);
    if (partyPhone) {
      doc.text(`Phone: ${partyPhone}`, L + 3.2, py);
      py += 3.6;
    }
    if (partyGstin) {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(6.8);
      doc.setTextColor(BRAND_SLATE[0], BRAND_SLATE[1], BRAND_SLATE[2]);
      doc.text(`GSTIN: ${partyGstin}`, L + 3.2, Math.min(py, curY + infoCardH - 2));
    }

    const metaRows = [
      { label: 'BILL NO.', value: invoiceNo, highlight: true },
      { label: 'DATE', value: saleDateStr, highlight: false },
      { label: 'PAYMENT', value: payMethod, highlight: false },
    ];
    const mRowH = infoCardH / 3;
    metaRows.forEach((mr, idx) => {
      const ry = curY + idx * mRowH;
      if (idx > 0) {
        doc.setDrawColor(BORDER_SUBTLE[0], BORDER_SUBTLE[1], BORDER_SUBTLE[2]);
        doc.setLineWidth(0.18);
        doc.line(splitX, ry, R, ry);
      }
      const ty = ry + mRowH / 2 + 1.1;
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(6.4);
      doc.setTextColor(TEXT_MUTED[0], TEXT_MUTED[1], TEXT_MUTED[2]);
      doc.text(mr.label, splitX + 3.2, ty);

      doc.setFont('helvetica', 'bold');
      if (mr.highlight) {
        doc.setFontSize(8.2);
        doc.setTextColor(BRAND_GREEN[0], BRAND_GREEN[1], BRAND_GREEN[2]);
      } else {
        doc.setFontSize(7.4);
        doc.setTextColor(BRAND_SLATE[0], BRAND_SLATE[1], BRAND_SLATE[2]);
      }
      doc.text(mr.value, R - 4, ty, { align: 'right', maxWidth: R - splitX - 21 });
    });

    return curY + infoCardH + 4.4;
  };

  const drawTableHeader = (startY: number): number => {
    doc.setFillColor(BRAND_SLATE[0], BRAND_SLATE[1], BRAND_SLATE[2]);
    doc.rect(L, startY, W, tableHeaderH, 'F');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.7);
    doc.setTextColor(255, 255, 255);
    const thY = startY + 4.85;
    doc.text('#', (C_SL + C_ITEM) / 2, thY, { align: 'center' });
    doc.text('ITEM / DESCRIPTION', C_ITEM + 2.2, thY);
    doc.text('QTY', (C_QTY + C_RATE) / 2, thY, { align: 'center' });
    doc.text('RATE (Rs.)', C_AMT - 3.2, thY, { align: 'right' });
    doc.text('AMOUNT (Rs.)', C_END - 3.8, thY, { align: 'right' });
    return startY + tableHeaderH;
  };

  let pageNum = 1;
  let tableBodyTop = drawTableHeader(drawPageHeader(pageNum));
  let y = tableBodyTop;
  const pageContentBottom = PAGE_H - 12;

  measuredRows.forEach(({ row, titleLines, subLines, rowH }, idx) => {
    if (useMultiPage && y + rowH > pageContentBottom) {
      doc.setDrawColor(BORDER_LIGHT[0], BORDER_LIGHT[1], BORDER_LIGHT[2]);
      doc.setLineWidth(0.24);
      doc.rect(L, tableBodyTop, W, Math.max(0.5, y - tableBodyTop));
      pageNum += 1;
      doc.addPage([PAGE_W, PAGE_H], 'portrait');
      tableBodyTop = drawTableHeader(drawPageHeader(pageNum));
      y = tableBodyTop;
    }

    if (idx % 2 === 1) {
      doc.setFillColor(SURFACE_TINT[0], SURFACE_TINT[1], SURFACE_TINT[2]);
      doc.rect(L, y, W, rowH, 'F');
    }
    doc.setDrawColor(BORDER_SUBTLE[0], BORDER_SUBTLE[1], BORDER_SUBTLE[2]);
    doc.setLineWidth(0.18);
    doc.line(L, y + rowH, R, y + rowH);

    const baseY = y + 5;

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.4);
    doc.setTextColor(TEXT_MUTED[0], TEXT_MUTED[1], TEXT_MUTED[2]);
    doc.text(row.sl, (C_SL + C_ITEM) / 2, baseY, { align: 'center' });

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.1);
    doc.setTextColor(BRAND_SLATE[0], BRAND_SLATE[1], BRAND_SLATE[2]);
    doc.text(titleLines, C_ITEM + 2.2, baseY);

    if (subLines.length > 0) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(6.5);
      doc.setTextColor(TEXT_MUTED[0], TEXT_MUTED[1], TEXT_MUTED[2]);
      doc.text(subLines, C_ITEM + 2.2, baseY + titleLines.length * 3.6);
    }

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.6);
    doc.setTextColor(TEXT_DARK[0], TEXT_DARK[1], TEXT_DARK[2]);
    doc.text(row.qty, (C_QTY + C_RATE) / 2, baseY, { align: 'center', maxWidth: C_RATE - C_QTY - 2 });

    doc.text(row.rate, C_AMT - 3.2, baseY, { align: 'right' });

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(BRAND_SLATE[0], BRAND_SLATE[1], BRAND_SLATE[2]);
    doc.text(formatAmountPdf(row.amount), C_END - 3.8, baseY, { align: 'right' });

    y += rowH;
  });

  if (notesLines.length > 0) {
    if (useMultiPage && y + notesH > pageContentBottom) {
      doc.setDrawColor(BORDER_LIGHT[0], BORDER_LIGHT[1], BORDER_LIGHT[2]);
      doc.setLineWidth(0.24);
      doc.rect(L, tableBodyTop, W, Math.max(0.5, y - tableBodyTop));
      pageNum += 1;
      doc.addPage([PAGE_W, PAGE_H], 'portrait');
      tableBodyTop = drawPageHeader(pageNum);
      y = tableBodyTop;
    }
    doc.setFillColor(SURFACE_TINT[0], SURFACE_TINT[1], SURFACE_TINT[2]);
    doc.rect(L, y, W, notesH, 'F');
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.8);
    doc.setTextColor(TEXT_MUTED[0], TEXT_MUTED[1], TEXT_MUTED[2]);
    doc.text(notesLines, L + 2.8, y + 3.8);
    y += notesH;
  }

  doc.setDrawColor(BORDER_LIGHT[0], BORDER_LIGHT[1], BORDER_LIGHT[2]);
  doc.setLineWidth(0.25);
  doc.rect(L, tableBodyTop, W, Math.max(0.5, y - tableBodyTop));

  // If multi-page and remaining space can't hold summary + footer, move cleanly to final page
  if (useMultiPage && y + summaryH + footerH + 14 > PAGE_H - 6) {
    pageNum += 1;
    doc.addPage([PAGE_W, PAGE_H], 'portrait');
    y = drawPageHeader(pageNum);
  }

  // ---------- SUMMARY BLOCK (IMMEDIATELY BELOW ITEMS TABLE) ----------
  const summaryTop = y + 5;
  const leftW = 64.5;
  const rightX = L + leftW + 3.5;
  const rightW = R - rightX; // 61

  // Left Top: Amount in Words
  const wordsH = 12.2;
  doc.setFillColor(SURFACE_TINT[0], SURFACE_TINT[1], SURFACE_TINT[2]);
  doc.setDrawColor(BORDER_LIGHT[0], BORDER_LIGHT[1], BORDER_LIGHT[2]);
  doc.setLineWidth(0.22);
  doc.roundedRect(L, summaryTop, leftW, wordsH, 1, 1, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(5.9);
  doc.setTextColor(BRAND_GREEN[0], BRAND_GREEN[1], BRAND_GREEN[2]);
  doc.text('AMOUNT IN WORDS', L + 2.8, summaryTop + 3.8);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7);
  doc.setTextColor(BRAND_SLATE[0], BRAND_SLATE[1], BRAND_SLATE[2]);
  const wordsLines = doc.splitTextToSize(amountInWordsINR(grandTotal), leftW - 5.6).slice(0, 2);
  doc.text(wordsLines, L + 2.8, summaryTop + 7.6);

  // Left Bottom: Payment / Bank Card
  const totBoxH = Math.max(totalsH, leftMetaH);
  const bankTop = summaryTop + wordsH + 2.2;
  const bankH = Math.max(11.6, totBoxH - wordsH - 2.2);
  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(BORDER_LIGHT[0], BORDER_LIGHT[1], BORDER_LIGHT[2]);
  doc.setLineWidth(0.22);
  doc.roundedRect(L, bankTop, leftW, bankH, 1, 1, 'FD');

  let by = bankTop + 3.8;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(5.9);
  doc.setTextColor(BRAND_GREEN[0], BRAND_GREEN[1], BRAND_GREEN[2]);
  doc.text(isPaid ? 'PAYMENT RECEIVED' : 'BANK & PAYMENT DETAILS', L + 2.8, by);

  by += 3.5;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.6);
  doc.setTextColor(BRAND_SLATE[0], BRAND_SLATE[1], BRAND_SLATE[2]);
  if (isPaid) {
    doc.text(`Mode: ${payMethod}  ·  Settled in Full`, L + 2.8, by, { maxWidth: leftW - 5.6 });
    by += 3.1;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6);
    doc.setTextColor(TEXT_MUTED[0], TEXT_MUTED[1], TEXT_MUTED[2]);
    doc.text(
      settings.upiId
        ? `UPI: ${settings.upiId}`
        : `${bankBranch} · A/c ${bankAccNo} · IFSC ${bankIfsc}`,
      L + 2.8,
      by,
      { maxWidth: leftW - 5.6 }
    );
  } else {
    if (settings.upiId) {
      doc.text(`UPI: ${settings.upiId}`, L + 2.8, by, { maxWidth: leftW - 5.6 });
      by += 3.1;
    }
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.1);
    doc.setTextColor(TEXT_DARK[0], TEXT_DARK[1], TEXT_DARK[2]);
    doc.text(`${bankBranch} · A/c ${bankAccNo} · IFSC ${bankIfsc}`, L + 2.8, by, {
      maxWidth: leftW - 5.6,
    });
  }

  // Right: Crisp Sharp-Cornered Executive Totals Card (prevents highlight bar corner bleed)
  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(BORDER_LIGHT[0], BORDER_LIGHT[1], BORDER_LIGHT[2]);
  doc.setLineWidth(0.24);
  doc.rect(rightX, summaryTop, rightW, totBoxH, 'FD');

  const actualRowH = totBoxH / Math.max(1, totals.length);
  totals.forEach((tr, idx) => {
    const ry = summaryTop + idx * actualRowH;
    const textY = ry + actualRowH / 2 + 1.1;

    if (tr.highlight === 'grand') {
      doc.setFillColor(BRAND_SLATE[0], BRAND_SLATE[1], BRAND_SLATE[2]);
      doc.rect(rightX, ry, rightW, actualRowH, 'F');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.6);
      doc.setTextColor(255, 255, 255);
      doc.text(tr.label, rightX + 3, textY);
      doc.text(`Rs. ${formatAmountPdf(tr.amount, tr.showPlus)}`, R - 3.8, textY, { align: 'right' });
      return;
    }

    if (tr.highlight === 'balance') {
      const zero = Math.abs(tr.amount) < 0.01;
      const bg = zero ? GREEN_TINT : AMBER_TINT;
      const fg = zero ? BRAND_GREEN : AMBER_TEXT;
      doc.setFillColor(bg[0], bg[1], bg[2]);
      doc.rect(rightX, ry, rightW, actualRowH, 'F');
      if (idx > 0) {
        doc.setDrawColor(BORDER_SUBTLE[0], BORDER_SUBTLE[1], BORDER_SUBTLE[2]);
        doc.setLineWidth(0.18);
        doc.line(rightX, ry, R, ry);
      }
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.2);
      doc.setTextColor(fg[0], fg[1], fg[2]);
      doc.text(tr.label, rightX + 3, textY);
      doc.text(zero ? 'PAID IN FULL' : `Rs. ${formatAmountPdf(tr.amount)}`, R - 3.8, textY, { align: 'right' });
      return;
    }

    if (idx > 0) {
      doc.setDrawColor(BORDER_SUBTLE[0], BORDER_SUBTLE[1], BORDER_SUBTLE[2]);
      doc.setLineWidth(0.18);
      doc.line(rightX, ry, R, ry);
    }

    doc.setFont('helvetica', tr.bold ? 'bold' : 'normal');
    doc.setFontSize(7.1);
    doc.setTextColor(
      tr.highlight === 'paid' ? BRAND_GREEN[0] : TEXT_MUTED[0],
      tr.highlight === 'paid' ? BRAND_GREEN[1] : TEXT_MUTED[1],
      tr.highlight === 'paid' ? BRAND_GREEN[2] : TEXT_MUTED[2]
    );
    doc.text(tr.label, rightX + 3, textY);

    doc.setFont('helvetica', tr.bold || tr.highlight === 'paid' ? 'bold' : 'normal');
    doc.setTextColor(
      tr.highlight === 'paid' ? BRAND_GREEN[0] : BRAND_SLATE[0],
      tr.highlight === 'paid' ? BRAND_GREEN[1] : BRAND_SLATE[1],
      tr.highlight === 'paid' ? BRAND_GREEN[2] : BRAND_SLATE[2]
    );
    doc.text(`Rs. ${formatAmountPdf(tr.amount, tr.showPlus)}`, R - 3.8, textY, { align: 'right' });
  });

  doc.setDrawColor(BORDER_LIGHT[0], BORDER_LIGHT[1], BORDER_LIGHT[2]);
  doc.setLineWidth(0.24);
  doc.rect(rightX, summaryTop, rightW, totBoxH, 'S');

  // ---------- EXECUTIVE FOOTER & OFFICIAL P6 SEAL ----------
  const footTop = Math.max(summaryTop + totBoxH + 6, PAGE_H - 28.5);
  doc.setDrawColor(BORDER_LIGHT[0], BORDER_LIGHT[1], BORDER_LIGHT[2]);
  doc.setLineWidth(0.25);
  doc.line(L, footTop, R, footTop);

  // Left: Concise terms
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.2);
  doc.setTextColor(BRAND_SLATE[0], BRAND_SLATE[1], BRAND_SLATE[2]);
  doc.text('TERMS & CONDITIONS', L, footTop + 4.4);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(5.8);
  doc.setTextColor(TEXT_MUTED[0], TEXT_MUTED[1], TEXT_MUTED[2]);
  doc.text('1. Goods once sold will not be exchanged without prior approval.', L, footTop + 8);
  doc.text('2. Please verify quantities at delivery. Bengaluru jurisdiction only.', L, footTop + 11.1);
  doc.text('3. Computer-generated official bill · Unique Aluminium & Interiors.', L, footTop + 14.2);

  // Right: Official P6 Framed Seal Card
  const sealW = 48;
  const sealH = 13.5;
  const sealX = R - sealW;
  const sealY = footTop + 2.8;

  doc.setFillColor(SURFACE_TINT[0], SURFACE_TINT[1], SURFACE_TINT[2]);
  doc.setDrawColor(BORDER_LIGHT[0], BORDER_LIGHT[1], BORDER_LIGHT[2]);
  doc.setLineWidth(0.22);
  doc.roundedRect(sealX, sealY, sealW, sealH, 1.1, 1.1, 'FD');

  drawUniqueP6Seal(doc, sealX + 2.4, sealY + 2, 9.5);

  const stX = sealX + 14;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.2);
  doc.setTextColor(BRAND_SLATE[0], BRAND_SLATE[1], BRAND_SLATE[2]);
  doc.text(brandPrefix, stX, sealY + 5.2);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(4.9);
  doc.setTextColor(BRAND_GREEN[0], BRAND_GREEN[1], BRAND_GREEN[2]);
  doc.text(brandSuffix, stX, sealY + 8.1);

  doc.setDrawColor(BORDER_LIGHT[0], BORDER_LIGHT[1], BORDER_LIGHT[2]);
  doc.setLineWidth(0.2);
  doc.line(stX, sealY + 9.2, sealX + sealW - 2.4, sealY + 9.2);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(4.5);
  doc.setTextColor(TEXT_MUTED[0], TEXT_MUTED[1], TEXT_MUTED[2]);
  doc.text('AUTHORISED SIGNATORY', stX, sealY + 11.8);

  return doc;
}
