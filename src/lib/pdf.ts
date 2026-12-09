import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import * as XLSX from 'xlsx';
import { BusinessSettings, formatDateDDMMYYYY, formatINR } from '../../shared/types';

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

// ---------- VECTOR BRAND LOGO HELPERS (EXACT P1 & P6 GEOMETRY) ----------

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

/**
 * Draws the official P1 architectural window mark (viewBox 88x84) in crisp vector polygons.
 */
function drawUniqueP1Mark(doc: jsPDF, x: number, y: number, widthMm: number) {
  const s = widthMm / 88;
  for (const poly of P1_GREEN_POLYS) {
    drawFilledPolygon(doc, poly, x, y, s, BRAND_GREEN);
  }
  for (const poly of P1_SLATE_POLYS) {
    drawFilledPolygon(doc, poly, x, y, s, BRAND_SLATE);
  }
}

/**
 * Draws the official P6 framed architectural acceptance seal (viewBox 88x84).
 */
function drawUniqueP6Seal(doc: jsPDF, x: number, y: number, widthMm: number) {
  const s = widthMm / 88;
  doc.setDrawColor(BRAND_SLATE[0], BRAND_SLATE[1], BRAND_SLATE[2]);
  doc.setLineWidth(Math.max(0.4, 3.2 * s));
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

// ---------- FORMAT HELPERS ----------

const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function formatDateDDMMMYYYY(isoDate: string | null | undefined): string {
  if (!isoDate) return '-';
  const clean = String(isoDate).slice(0, 10);
  const m = clean.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return clean;
  const monIdx = parseInt(m[2], 10) - 1;
  const mon = MONTHS_SHORT[monIdx] || m[2];
  return `${m[3]}-${mon}-${m[1]}`;
}

function formatAmountPdf(amount: number | string | null | undefined, showPlus = false): string {
  const n = Number(amount || 0);
  if (!Number.isFinite(n)) return '0.00';
  const sign = n < -0.004 ? '-' : showPlus && n > 0.004 ? '+' : '';
  const formatted = Math.abs(n).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return `${sign}${formatted}`;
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

function amountInWordsINR(amount: number | string | null | undefined): string {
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

// ---------- EXECUTIVE BRANDED A4 BILL TEMPLATE (ASSET #09 + ASSET #08) ----------

interface FormalBillRow {
  slNo: string;
  title: string;
  subtitle?: string;
  qty: string;
  rate: string;
  amount: number | null;
}

interface FormalBillTotalLine {
  label: string;
  amount: number;
  bold?: boolean;
  showPlus?: boolean;
  highlight?: 'grand' | 'balance' | 'paid';
}

interface FormalBillSpec {
  docTitle: string;
  partyName: string;
  partyPhone?: string;
  partyAddress?: string;
  partyGstin?: string;
  statusTag?: { label: string; paid: boolean };
  metaRows: [
    { label: string; value: string; highlight?: boolean },
    { label: string; value: string; highlight?: boolean },
    { label: string; value: string; highlight?: boolean },
  ];
  rows: FormalBillRow[];
  footnoteLines?: string[];
  totals: FormalBillTotalLine[];
  wordsAmount: number;
  showBankDetails?: boolean;
  fileName: string;
}

function renderFormalUniqueBillPdf(
  spec: FormalBillSpec,
  settings: BusinessSettings,
  mode: 'download' | 'file' = 'download'
): File | void {
  const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait' });
  const PAGE_W = 210;
  const PAGE_H = 297;
  const L = 12;
  const R = PAGE_W - 12; // 198
  const W = R - L; // 186
  const B = PAGE_H - 13; // 284

  // Table column coordinates (clean modern proportions)
  const C_SL = L; // 12 (w 11)
  const C_PART = L + 11; // 23 (w 96)
  const C_QTY = L + 107; // 119 (w 25)
  const C_RATE = L + 132; // 144 (w 24)
  const C_AMT = L + 156; // 168 (w 30)
  const C_END = R; // 198

  const brandPrefix = settings.brandPrefix || 'Unique';
  const brandSuffix = settings.brandSuffix || 'ALUMINIUM & INTERIORS';
  const address =
    settings.address ||
    '# 81/2, Doddabettahalli, Yelahanka Main Road, Vidyaranyapura Post, Bengaluru - 560 097.';
  const gstin = settings.gstin || '29AANPI8460K1Z1';
  const phone = resolveBrandPhone(settings.phone);
  const email = resolveBrandEmail(settings.email);
  const bankAccName = settings.bankAccName || 'UNIQUE ALUMINIUM & INTERIORS';
  const bankBranch = settings.bankBranch || 'ICICI BANK, KALASIPALYA BRANCH';
  const bankAddr =
    settings.bankAddr ||
    'No 12, MY Towers and Builders Pvt Ltd, AM Road, Kalasipalya, Bangalore - 560002';
  const bankAccNo = settings.bankAccNo || '313105000705';
  const bankIfsc = settings.bankIfsc || 'ICIC0003131';
  const termsText =
    settings.standardTerms ||
    '1) Goods once sold will not be taken back or exchanged without prior approval.\n2) All payments are to be made in favour of Unique Aluminium & Interiors.\n3) Please verify material quantities and specifications at the time of delivery.\n4) All disputes are subject to Bengaluru Jurisdiction only.';

  const drawPageChrome = (pageNum: number): number => {
    // Architectural top brand bar (#15803D + #0F172A hairline)
    doc.setFillColor(BRAND_GREEN[0], BRAND_GREEN[1], BRAND_GREEN[2]);
    doc.rect(0, 0, PAGE_W, 2.6, 'F');
    doc.setFillColor(BRAND_SLATE[0], BRAND_SLATE[1], BRAND_SLATE[2]);
    doc.rect(0, 2.6, PAGE_W, 0.7, 'F');

    // Left: Official P1 Architectural Mark + Stacked Brand Lockup (Asset #09)
    const headerTop = 9.5;
    drawUniqueP1Mark(doc, L, headerTop, 14.5);

    const lockupX = L + 17.5;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(20);
    doc.setTextColor(BRAND_SLATE[0], BRAND_SLATE[1], BRAND_SLATE[2]);
    doc.text(brandPrefix, lockupX, headerTop + 6.4);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.6);
    doc.setTextColor(BRAND_GREEN[0], BRAND_GREEN[1], BRAND_GREEN[2]);
    doc.text(brandSuffix, lockupX, headerTop + 10.6);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.2);
    doc.setTextColor(TEXT_MUTED[0], TEXT_MUTED[1], TEXT_MUTED[2]);
    doc.text('BUILDING A LEGACY · uPVC & ALUMINIUM SYSTEMS · SINCE 1996', lockupX, headerTop + 14.2);

    // Right: Business Contact & GSTIN
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.4);
    doc.setTextColor(BRAND_SLATE[0], BRAND_SLATE[1], BRAND_SLATE[2]);
    doc.text(`${brandPrefix} ${brandSuffix}`, R, headerTop + 3.2, { align: 'right' });

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.1);
    doc.setTextColor(TEXT_MUTED[0], TEXT_MUTED[1], TEXT_MUTED[2]);
    const addrLines = doc.splitTextToSize(address, 82).slice(0, 2);
    doc.text(addrLines, R, headerTop + 7.2, { align: 'right' });

    const contactY = headerTop + 7.2 + addrLines.length * 3.2 + 0.6;
    doc.setTextColor(TEXT_DARK[0], TEXT_DARK[1], TEXT_DARK[2]);
    doc.text(`Mob: ${phone}  |  Email: ${email}`, R, contactY, { align: 'right' });

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.setTextColor(BRAND_SLATE[0], BRAND_SLATE[1], BRAND_SLATE[2]);
    doc.text(`GSTIN: ${gstin}`, R, contactY + 3.8, { align: 'right' });

    // Primary crisp slate separator below letterhead
    const dividerY = Math.max(headerTop + 17.5, contactY + 6.2);
    doc.setDrawColor(BRAND_SLATE[0], BRAND_SLATE[1], BRAND_SLATE[2]);
    doc.setLineWidth(0.55);
    doc.line(L, dividerY, R, dividerY);

    // Document Title Banner + Status Tag
    const titleBandY = dividerY + 6.2;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11.5);
    doc.setTextColor(BRAND_SLATE[0], BRAND_SLATE[1], BRAND_SLATE[2]);
    doc.text(spec.docTitle.toUpperCase(), L, titleBandY);

    if (spec.statusTag) {
      const badgeLabel = spec.statusTag.label.toUpperCase();
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.4);
      const tagW = doc.getTextWidth(badgeLabel) + 7;
      const tagX = R - tagW;
      const tagY = titleBandY - 4.4;
      if (spec.statusTag.paid) {
        doc.setFillColor(GREEN_TINT[0], GREEN_TINT[1], GREEN_TINT[2]);
        doc.setDrawColor(BRAND_GREEN[0], BRAND_GREEN[1], BRAND_GREEN[2]);
        doc.setTextColor(BRAND_GREEN[0], BRAND_GREEN[1], BRAND_GREEN[2]);
      } else {
        doc.setFillColor(AMBER_TINT[0], AMBER_TINT[1], AMBER_TINT[2]);
        doc.setDrawColor(AMBER_TEXT[0], AMBER_TEXT[1], AMBER_TEXT[2]);
        doc.setTextColor(AMBER_TEXT[0], AMBER_TEXT[1], AMBER_TEXT[2]);
      }
      doc.setLineWidth(0.28);
      doc.roundedRect(tagX, tagY, tagW, 5.4, 1.2, 1.2, 'FD');
      doc.text(badgeLabel, tagX + tagW / 2, tagY + 3.7, { align: 'center' });
    }

    // Party & Document Metadata Card
    const cardTop = titleBandY + 3;
    const cardH = 24.5;
    const splitX = L + 112;

    doc.setFillColor(SURFACE_TINT[0], SURFACE_TINT[1], SURFACE_TINT[2]);
    doc.setDrawColor(BORDER_LIGHT[0], BORDER_LIGHT[1], BORDER_LIGHT[2]);
    doc.setLineWidth(0.25);
    doc.roundedRect(L, cardTop, W, cardH, 1.5, 1.5, 'FD');
    doc.line(splitX, cardTop, splitX, cardTop + cardH);

    // Left: Bill To
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.6);
    doc.setTextColor(BRAND_GREEN[0], BRAND_GREEN[1], BRAND_GREEN[2]);
    doc.text('BILL TO', L + 3.5, cardTop + 4.5);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(BRAND_SLATE[0], BRAND_SLATE[1], BRAND_SLATE[2]);
    doc.text(spec.partyName || 'Walk-in Customer', L + 3.5, cardTop + 9.4, {
      maxWidth: splitX - L - 7,
    });

    let py = cardTop + 13.6;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.8);
    doc.setTextColor(TEXT_DARK[0], TEXT_DARK[1], TEXT_DARK[2]);
    if (spec.partyPhone) {
      doc.text(`Phone: ${spec.partyPhone}`, L + 3.5, py);
      py += 3.8;
    }
    if (spec.partyAddress) {
      const pAddr = doc.splitTextToSize(spec.partyAddress, splitX - L - 7).slice(0, 1);
      doc.setTextColor(TEXT_MUTED[0], TEXT_MUTED[1], TEXT_MUTED[2]);
      doc.text(pAddr, L + 3.5, py);
      py += 3.6;
    }
    if (spec.partyGstin) {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.5);
      doc.setTextColor(BRAND_SLATE[0], BRAND_SLATE[1], BRAND_SLATE[2]);
      doc.text(`Party GSTIN: ${spec.partyGstin}`, L + 3.5, Math.min(py, cardTop + cardH - 2.4));
    }

    // Right: Invoice Meta Rows
    const rowH = cardH / 3;
    spec.metaRows.forEach((mr, idx) => {
      const ry = cardTop + idx * rowH;
      if (idx > 0) {
        doc.setDrawColor(BORDER_SUBTLE[0], BORDER_SUBTLE[1], BORDER_SUBTLE[2]);
        doc.setLineWidth(0.2);
        doc.line(splitX, ry, R, ry);
      }
      const ty = ry + rowH / 2 + 1.2;
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.4);
      doc.setTextColor(TEXT_MUTED[0], TEXT_MUTED[1], TEXT_MUTED[2]);
      doc.text(mr.label.toUpperCase(), splitX + 3.5, ty);

      doc.setFont('helvetica', 'bold');
      if (mr.highlight) {
        doc.setFontSize(9.5);
        doc.setTextColor(BRAND_GREEN[0], BRAND_GREEN[1], BRAND_GREEN[2]);
      } else {
        doc.setFontSize(8.4);
        doc.setTextColor(BRAND_SLATE[0], BRAND_SLATE[1], BRAND_SLATE[2]);
      }
      doc.text(mr.value || '-', R - 3.5, ty, { align: 'right', maxWidth: R - splitX - 28 });
    });

    // Subtle page footer credit line
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.5);
    doc.setTextColor(TEXT_MUTED[0], TEXT_MUTED[1], TEXT_MUTED[2]);
    const footerCredit = `Thank you for your business · ${brandPrefix} ${brandSuffix} · ${phone} · ${email}`;
    doc.text(footerCredit, PAGE_W / 2, PAGE_H - 5.5, { align: 'center' });
    if (pageNum > 1) {
      doc.text(`Page ${pageNum}`, R, PAGE_H - 5.5, { align: 'right' });
    }

    return cardTop + cardH + 4;
  };

  const drawTableHeader = (startY: number): number => {
    const h = 8.2;
    doc.setFillColor(BRAND_SLATE[0], BRAND_SLATE[1], BRAND_SLATE[2]);
    doc.rect(L, startY, W, h, 'F');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.6);
    doc.setTextColor(255, 255, 255);
    const ty = startY + 5.3;
    doc.text('#', (C_SL + C_PART) / 2, ty, { align: 'center' });
    doc.text('PARTICULARS / DESCRIPTION', C_PART + 2.5, ty);
    doc.text('QTY', (C_QTY + C_RATE) / 2, ty, { align: 'center' });
    doc.text('RATE (Rs.)', C_AMT - 2.5, ty, { align: 'right' });
    doc.text('AMOUNT (Rs.)', C_END - 2.5, ty, { align: 'right' });

    return startY + h;
  };

  // Pre-compute bottom section height
  const totalRowH = 6.4;
  const totalsBlockH = Math.max(41, spec.totals.length * totalRowH + 2);
  const footerBlockH = 35;
  const totalsStartTargetY = B - footerBlockH - totalsBlockH;

  let pageCount = 1;
  let tableTopY = drawTableHeader(drawPageChrome(pageCount));
  let cursorY = tableTopY;

  const ensureSpace = (neededH: number) => {
    if (cursorY + neededH > B - 8) {
      // Close table border on current page
      doc.setDrawColor(BORDER_LIGHT[0], BORDER_LIGHT[1], BORDER_LIGHT[2]);
      doc.setLineWidth(0.25);
      doc.rect(L, tableTopY, W, cursorY - tableTopY);
      pageCount += 1;
      doc.addPage();
      tableTopY = drawTableHeader(drawPageChrome(pageCount));
      cursorY = tableTopY;
    }
  };

  // Render Particulars Rows
  spec.rows.forEach((row, idx) => {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    const titleLines = doc.splitTextToSize(row.title || 'Item', C_QTY - C_PART - 5);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.2);
    const subLines = row.subtitle
      ? doc.splitTextToSize(row.subtitle, C_QTY - C_PART - 5)
      : [];

    const contentH = titleLines.length * 3.9 + subLines.length * 3.3;
    const rowH = Math.max(8.5, contentH + 4);
    ensureSpace(rowH);

    // Subtle alternating row fill
    if (idx % 2 === 1) {
      doc.setFillColor(SURFACE_TINT[0], SURFACE_TINT[1], SURFACE_TINT[2]);
      doc.rect(L, cursorY, W, rowH, 'F');
    }

    // Bottom border of row
    doc.setDrawColor(BORDER_SUBTLE[0], BORDER_SUBTLE[1], BORDER_SUBTLE[2]);
    doc.setLineWidth(0.2);
    doc.line(L, cursorY + rowH, R, cursorY + rowH);

    const textBaseY = cursorY + 5;

    // Sl. No.
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(TEXT_MUTED[0], TEXT_MUTED[1], TEXT_MUTED[2]);
    doc.text(row.slNo, (C_SL + C_PART) / 2, textBaseY, { align: 'center' });

    // Particulars
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(BRAND_SLATE[0], BRAND_SLATE[1], BRAND_SLATE[2]);
    doc.text(titleLines, C_PART + 2.5, textBaseY);
    if (subLines.length > 0) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.2);
      doc.setTextColor(TEXT_MUTED[0], TEXT_MUTED[1], TEXT_MUTED[2]);
      doc.text(subLines, C_PART + 2.5, textBaseY + titleLines.length * 3.9);
    }

    // Qty
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.2);
    doc.setTextColor(TEXT_DARK[0], TEXT_DARK[1], TEXT_DARK[2]);
    doc.text(row.qty || '-', (C_QTY + C_RATE) / 2, textBaseY, {
      align: 'center',
      maxWidth: C_RATE - C_QTY - 3,
    });

    // Rate
    doc.text(row.rate || '-', C_AMT - 2.5, textBaseY, { align: 'right' });

    // Amount
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(BRAND_SLATE[0], BRAND_SLATE[1], BRAND_SLATE[2]);
    if (row.amount !== null && Number.isFinite(row.amount)) {
      doc.text(formatAmountPdf(row.amount), C_END - 2.5, textBaseY, { align: 'right' });
    } else {
      doc.text('-', C_END - 2.5, textBaseY, { align: 'right' });
    }

    cursorY += rowH;
  });

  // Optional footnote lines (notes or recorded payments)
  if (spec.footnoteLines && spec.footnoteLines.length > 0) {
    const needed = spec.footnoteLines.length * 3.8 + 6;
    ensureSpace(needed);
    doc.setFillColor(SURFACE_TINT[0], SURFACE_TINT[1], SURFACE_TINT[2]);
    doc.rect(L, cursorY, W, needed, 'F');
    doc.setDrawColor(BORDER_SUBTLE[0], BORDER_SUBTLE[1], BORDER_SUBTLE[2]);
    doc.setLineWidth(0.2);
    doc.line(L, cursorY + needed, R, cursorY + needed);

    let fy = cursorY + 4.4;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.3);
    doc.setTextColor(TEXT_DARK[0], TEXT_DARK[1], TEXT_DARK[2]);
    spec.footnoteLines.forEach((line) => {
      const wrapped = doc.splitTextToSize(line, W - 7);
      doc.text(wrapped, L + 3.5, fy);
      fy += wrapped.length * 3.5;
    });
    cursorY += needed;
  }

  // Outer crisp border around particulars table body
  doc.setDrawColor(BORDER_LIGHT[0], BORDER_LIGHT[1], BORDER_LIGHT[2]);
  doc.setLineWidth(0.28);
  doc.rect(L, tableTopY, W, Math.max(0.5, cursorY - tableTopY));

  // If particulars spilled past where totals + footer need to sit, move totals + footer to a clean final page
  if (cursorY > totalsStartTargetY - 4) {
    pageCount += 1;
    doc.addPage();
    drawPageChrome(pageCount);
  }

  // ---------- TOTALS & BANK DETAILS SECTION ----------
  const totTop = totalsStartTargetY;
  const totBot = B - footerBlockH - 3;
  const leftColW = 108;
  const rightColX = L + leftColW + 4;
  const rightColW = R - rightColX; // 74

  // Left Column Top: Amount in Words
  const wordsH = 13;
  doc.setFillColor(SURFACE_TINT[0], SURFACE_TINT[1], SURFACE_TINT[2]);
  doc.setDrawColor(BORDER_LIGHT[0], BORDER_LIGHT[1], BORDER_LIGHT[2]);
  doc.setLineWidth(0.24);
  doc.roundedRect(L, totTop, leftColW, wordsH, 1.2, 1.2, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.5);
  doc.setTextColor(BRAND_GREEN[0], BRAND_GREEN[1], BRAND_GREEN[2]);
  doc.text('AMOUNT IN WORDS', L + 3, totTop + 4);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.9);
  doc.setTextColor(BRAND_SLATE[0], BRAND_SLATE[1], BRAND_SLATE[2]);
  const wordsWrapped = doc.splitTextToSize(amountInWordsINR(spec.wordsAmount), leftColW - 6).slice(0, 2);
  doc.text(wordsWrapped, L + 3, totTop + 8.3);

  // Left Column Bottom: Company Bank Details
  if (spec.showBankDetails !== false) {
    const bankTop = totTop + wordsH + 2.5;
    const bankH = Math.max(22, totBot - bankTop);
    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(BORDER_LIGHT[0], BORDER_LIGHT[1], BORDER_LIGHT[2]);
    doc.setLineWidth(0.24);
    doc.roundedRect(L, bankTop, leftColW, bankH, 1.2, 1.2, 'FD');

    let by = bankTop + 4.2;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.6);
    doc.setTextColor(BRAND_GREEN[0], BRAND_GREEN[1], BRAND_GREEN[2]);
    doc.text('BANK & PAYMENT DETAILS', L + 3, by);

    by += 3.9;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.6);
    doc.setTextColor(BRAND_SLATE[0], BRAND_SLATE[1], BRAND_SLATE[2]);
    doc.text(`${bankAccName}  ·  ${bankBranch}`, L + 3, by, { maxWidth: leftColW - 6 });

    by += 3.6;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.9);
    doc.setTextColor(TEXT_MUTED[0], TEXT_MUTED[1], TEXT_MUTED[2]);
    const bAddrLines = doc.splitTextToSize(bankAddr, leftColW - 6).slice(0, 1);
    doc.text(bAddrLines, L + 3, by);

    by += 3.8;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.6);
    doc.setTextColor(BRAND_SLATE[0], BRAND_SLATE[1], BRAND_SLATE[2]);
    doc.text(`A/c No: ${bankAccNo}   |   IFSC: ${bankIfsc}`, L + 3, by);

    if (settings.upiId && by + 3.8 < bankTop + bankH - 0.8) {
      by += 3.7;
      doc.setTextColor(BRAND_GREEN[0], BRAND_GREEN[1], BRAND_GREEN[2]);
      doc.text(`UPI ID: ${settings.upiId}`, L + 3, by);
    }
  }

  // Right Column: Totals Summary Box
  const totBoxH = totBot - totTop;
  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(BORDER_LIGHT[0], BORDER_LIGHT[1], BORDER_LIGHT[2]);
  doc.setLineWidth(0.25);
  doc.roundedRect(rightColX, totTop, rightColW, totBoxH, 1.2, 1.2, 'FD');

  const actualRowH = totBoxH / Math.max(1, spec.totals.length);
  spec.totals.forEach((tr, idx) => {
    const ry = totTop + idx * actualRowH;
    const textY = ry + actualRowH / 2 + 1.2;

    if (tr.highlight === 'grand') {
      doc.setFillColor(BRAND_SLATE[0], BRAND_SLATE[1], BRAND_SLATE[2]);
      doc.rect(rightColX, ry, rightColW, actualRowH, 'F');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.8);
      doc.setTextColor(255, 255, 255);
      doc.text(tr.label, rightColX + 3, textY);
      doc.text(`Rs. ${formatAmountPdf(tr.amount, tr.showPlus)}`, R - 3, textY, { align: 'right' });
      return;
    }

    if (tr.highlight === 'balance') {
      const isZero = Math.abs(tr.amount) < 0.01;
      const bg = isZero ? GREEN_TINT : AMBER_TINT;
      const fg = isZero ? BRAND_GREEN : AMBER_TEXT;
      doc.setFillColor(bg[0], bg[1], bg[2]);
      doc.rect(rightColX, ry, rightColW, actualRowH, 'F');
      if (idx > 0) {
        doc.setDrawColor(BORDER_SUBTLE[0], BORDER_SUBTLE[1], BORDER_SUBTLE[2]);
        doc.setLineWidth(0.2);
        doc.line(rightColX, ry, R, ry);
      }
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.4);
      doc.setTextColor(fg[0], fg[1], fg[2]);
      doc.text(tr.label, rightColX + 3, textY);
      doc.text(isZero ? 'PAID IN FULL' : `Rs. ${formatAmountPdf(tr.amount)}`, R - 3, textY, { align: 'right' });
      return;
    }

    if (idx > 0) {
      doc.setDrawColor(BORDER_SUBTLE[0], BORDER_SUBTLE[1], BORDER_SUBTLE[2]);
      doc.setLineWidth(0.2);
      doc.line(rightColX, ry, R, ry);
    }

    doc.setFont('helvetica', tr.bold ? 'bold' : 'normal');
    doc.setFontSize(tr.bold ? 8.3 : 7.9);
    doc.setTextColor(
      tr.highlight === 'paid' ? BRAND_GREEN[0] : TEXT_MUTED[0],
      tr.highlight === 'paid' ? BRAND_GREEN[1] : TEXT_MUTED[1],
      tr.highlight === 'paid' ? BRAND_GREEN[2] : TEXT_MUTED[2]
    );
    doc.text(tr.label, rightColX + 3, textY);

    doc.setFont('helvetica', tr.bold || tr.highlight === 'paid' ? 'bold' : 'normal');
    doc.setTextColor(
      tr.highlight === 'paid' ? BRAND_GREEN[0] : BRAND_SLATE[0],
      tr.highlight === 'paid' ? BRAND_GREEN[1] : BRAND_SLATE[1],
      tr.highlight === 'paid' ? BRAND_GREEN[2] : BRAND_SLATE[2]
    );
    doc.text(`Rs. ${formatAmountPdf(tr.amount, tr.showPlus)}`, R - 3, textY, { align: 'right' });
  });

  // Re-stroke totals box outer frame cleanly over filled highlight rows
  doc.setDrawColor(BORDER_LIGHT[0], BORDER_LIGHT[1], BORDER_LIGHT[2]);
  doc.setLineWidth(0.25);
  doc.roundedRect(rightColX, totTop, rightColW, totBoxH, 1.2, 1.2, 'S');

  // ---------- FOOTER: TERMS & OFFICIAL P6 ACCEPTANCE STAMP (ASSET #08) ----------
  const footTop = B - footerBlockH;
  doc.setDrawColor(BORDER_LIGHT[0], BORDER_LIGHT[1], BORDER_LIGHT[2]);
  doc.setLineWidth(0.3);
  doc.line(L, footTop, R, footTop);

  // Left: Terms & Conditions
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.2);
  doc.setTextColor(BRAND_SLATE[0], BRAND_SLATE[1], BRAND_SLATE[2]);
  doc.text('TERMS & CONDITIONS', L, footTop + 4.8);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.8);
  doc.setTextColor(TEXT_MUTED[0], TEXT_MUTED[1], TEXT_MUTED[2]);
  const rawTerms = termsText.split('\n').filter(Boolean);
  let ty = footTop + 8.6;
  rawTerms.slice(0, 4).forEach((line) => {
    const wrapped = doc.splitTextToSize(line, leftColW - 2);
    doc.text(wrapped, L, ty);
    ty += wrapped.length * 3.1;
  });

  // Right: For Unique + Official P6 Acceptance Stamp (Asset #08)
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.6);
  doc.setTextColor(BRAND_SLATE[0], BRAND_SLATE[1], BRAND_SLATE[2]);
  doc.text(`For ${brandPrefix} ${brandSuffix}`, R, footTop + 4.8, { align: 'right' });

  const stampW = 68;
  const stampH = 16.5;
  const stampX = R - stampW;
  const stampY = footTop + 7.2;

  doc.setFillColor(SURFACE_TINT[0], SURFACE_TINT[1], SURFACE_TINT[2]);
  doc.setDrawColor(BORDER_LIGHT[0], BORDER_LIGHT[1], BORDER_LIGHT[2]);
  doc.setLineWidth(0.25);
  doc.roundedRect(stampX, stampY, stampW, stampH, 1.2, 1.2, 'FD');

  // Crisp P6 Framed Architectural Seal on left of stamp
  drawUniqueP6Seal(doc, stampX + 3, stampY + 2.4, 12.2);

  // Stamp Wordmark & Heritage Line
  const stTextX = stampX + 18;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12.2);
  doc.setTextColor(BRAND_SLATE[0], BRAND_SLATE[1], BRAND_SLATE[2]);
  doc.text(brandPrefix, stTextX, stampY + 6.4);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.6);
  doc.setTextColor(BRAND_GREEN[0], BRAND_GREEN[1], BRAND_GREEN[2]);
  doc.text(brandSuffix, stTextX, stampY + 10);

  doc.setDrawColor(BORDER_LIGHT[0], BORDER_LIGHT[1], BORDER_LIGHT[2]);
  doc.setLineWidth(0.25);
  doc.line(stTextX, stampY + 11.4, stampX + stampW - 3, stampY + 11.4);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(5.2);
  doc.setTextColor(TEXT_MUTED[0], TEXT_MUTED[1], TEXT_MUTED[2]);
  doc.text('SINCE 1996 · uPVC & ALUMINIUM SOLUTIONS', stTextX, stampY + 14.3);

  // Signature lines at bottom of footer
  doc.setDrawColor(BORDER_LIGHT[0], BORDER_LIGHT[1], BORDER_LIGHT[2]);
  doc.setLineWidth(0.25);
  doc.line(L, B - 4.8, L + 44, B - 4.8);
  doc.line(R - 44, B - 4.8, R, B - 4.8);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.setTextColor(TEXT_DARK[0], TEXT_DARK[1], TEXT_DARK[2]);
  doc.text('Customer Signature', L, B - 1.2);
  doc.text('Authorised Signatory', R, B - 1.2, { align: 'right' });

  const safeName = spec.fileName.endsWith('.pdf') ? spec.fileName : `${spec.fileName}.pdf`;
  if (mode === 'file') {
    const blob = doc.output('blob');
    return new File([blob], safeName, { type: 'application/pdf' });
  }
  doc.save(safeName);
}

// ---------- HARDWARE SALES INVOICE / BILL PDF ----------

function buildHardwareInvoiceSpec(
  sale: Record<string, unknown> & { items?: Array<Record<string, string>> }
): FormalBillSpec {
  const items = Array.isArray(sale.items) ? sale.items : [];
  const rows: FormalBillRow[] = items.map((it, idx) => ({
    slNo: String(idx + 1),
    title: it.item_name || 'Hardware Item',
    subtitle: [
      it.item_code ? `Code: ${it.item_code}` : '',
      Number(it.gst_rate || 0) > 0 ? `GST: ${it.gst_rate}%` : '',
    ]
      .filter(Boolean)
      .join(' · '),
    qty: `${it.qty || '0'} ${it.unit || ''}`.trim(),
    rate: formatAmountPdf(it.applied_rate || 0),
    amount: Number(it.line_total || 0),
  }));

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

  const totals: FormalBillTotalLine[] = [{ label: 'Subtotal', amount: subtotal }];
  if (discount > 0) totals.push({ label: 'Discount', amount: -discount });
  if (cgst > 0) totals.push({ label: 'CGST', amount: cgst });
  if (sgst > 0) totals.push({ label: 'SGST', amount: sgst });
  if (igst > 0) totals.push({ label: 'IGST', amount: igst });
  if (Math.abs(roundOff) > 0.001) {
    totals.push({ label: 'Round Off', amount: roundOff, showPlus: true });
  }
  totals.push({ label: 'GRAND TOTAL', amount: grandTotal, bold: true, highlight: 'grand' });
  if (paid > 0) {
    totals.push({ label: 'Amount Paid', amount: paid, highlight: 'paid' });
  }
  totals.push({ label: 'BALANCE DUE', amount: balance, bold: true, highlight: 'balance' });

  const isPaid = balance < 0.01;
  return {
    docTitle: String(sale.doc_type || 'CASH BILL').toUpperCase(),
    partyName: String(sale.customer_name || 'Walk-in Customer'),
    partyPhone: String(sale.customer_phone || ''),
    partyGstin: String(sale.customer_gstin || ''),
    statusTag: {
      label: isPaid ? 'Paid in Full' : `Balance Rs. ${formatAmountPdf(balance)}`,
      paid: isPaid,
    },
    metaRows: [
      { label: 'Bill No.', value: String(sale.invoice_no || '-'), highlight: true },
      { label: 'Date', value: formatDateDDMMMYYYY(String(sale.sale_date || '')) },
      { label: 'Payment', value: String(sale.payment_method || sale.payment_status || '-') },
    ],
    rows:
      rows.length > 0
        ? rows
        : [
            {
              slNo: '1',
              title: 'Hardware & Architectural Material Supply',
              qty: '1 Lot',
              rate: formatAmountPdf(grandTotal),
              amount: grandTotal,
            },
          ],
    footnoteLines: sale.notes ? [`Notes: ${String(sale.notes)}`] : undefined,
    totals,
    wordsAmount: grandTotal,
    showBankDetails: true,
    fileName: `Unique_Bill_${String(sale.invoice_no || 'Invoice')}.pdf`,
  };
}

export function downloadHardwareInvoicePdf(
  sale: Record<string, unknown> & { items?: Array<Record<string, string>> },
  settings: BusinessSettings
) {
  renderFormalUniqueBillPdf(buildHardwareInvoiceSpec(sale), settings, 'download');
}

export function buildHardwareInvoicePdfFile(
  sale: Record<string, unknown> & { items?: Array<Record<string, string>> },
  settings: BusinessSettings
): File {
  return renderFormalUniqueBillPdf(buildHardwareInvoiceSpec(sale), settings, 'file') as File;
}

// ---------- PAYMENT RECEIPT PDF ----------

export interface PaymentReceiptContext {
  customerPhone?: string;
  customerGstin?: string;
  customerAddress?: string;
  projectRef?: string;
  projectTitle?: string;
  totalBill?: number;
  totalPaid?: number;
  balanceDue?: number;
}

export function downloadPaymentReceiptPdf(
  payment: Record<string, string>,
  partyName: string,
  settings: BusinessSettings,
  context?: PaymentReceiptContext
) {
  const paidAmt = Number(payment.amount || 0);
  const categoryLabel = payment.payment_category || 'Payment';
  const methodLabel = payment.payment_method || 'Cash';
  const subtitleParts = [
    `Payment Mode: ${methodLabel}`,
    payment.reference_no ? `Ref / UTR: ${payment.reference_no}` : '',
    context?.projectTitle ? `Project: ${context.projectTitle}` : '',
    payment.notes ? `Remarks: ${payment.notes}` : '',
  ].filter(Boolean);

  const balanceDue = Math.max(0, context?.balanceDue ?? 0);
  const totals: FormalBillTotalLine[] = [];
  if (context && typeof context.totalBill === 'number' && context.totalBill > 0) {
    totals.push({ label: 'Total Bill', amount: context.totalBill });
    totals.push({ label: 'THIS RECEIPT', amount: paidAmt, bold: true, highlight: 'grand' });
    if (typeof context.totalPaid === 'number') {
      totals.push({ label: 'Total Paid', amount: context.totalPaid, highlight: 'paid' });
    }
    totals.push({ label: 'BALANCE DUE', amount: balanceDue, bold: true, highlight: 'balance' });
  } else {
    totals.push({ label: 'AMOUNT RECEIVED', amount: paidAmt, bold: true, highlight: 'grand' });
    totals.push({ label: 'STATUS', amount: 0, bold: true, highlight: 'balance' });
  }

  renderFormalUniqueBillPdf(
    {
      docTitle: 'PAYMENT RECEIPT',
      partyName: partyName || 'Customer',
      partyPhone: context?.customerPhone || '',
      partyAddress: context?.customerAddress || '',
      partyGstin: context?.customerGstin || '',
      statusTag: { label: 'Payment Received', paid: true },
      metaRows: [
        { label: 'Receipt No.', value: payment.receipt_no || '-', highlight: true },
        { label: 'Date', value: formatDateDDMMMYYYY(payment.payment_date) },
        {
          label: 'Ref. Project',
          value: context?.projectRef || (payment.source_type === 'WINDOW_PROJECT' ? 'Window Project' : 'Hardware'),
        },
      ],
      rows: [
        {
          slNo: '1',
          title: `${categoryLabel} Payment Received — ${context?.projectTitle || 'Window & Aluminium Works'}`,
          subtitle: subtitleParts.join(' · '),
          qty: '1 Receipt',
          rate: formatAmountPdf(paidAmt),
          amount: paidAmt,
        },
      ],
      totals,
      wordsAmount: paidAmt,
      showBankDetails: true,
      fileName: `Unique_Receipt_${payment.receipt_no || 'Payment'}.pdf`,
    },
    settings
  );
}

// ---------- PAYROLL SLIP PDF ----------

export function downloadPayrollSlipPdf(payroll: Record<string, string>, settings: BusinessSettings) {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const pageW = doc.internal.pageSize.getWidth();

  doc.setFillColor(BRAND_GREEN[0], BRAND_GREEN[1], BRAND_GREEN[2]);
  doc.rect(0, 0, pageW, 2.6, 'F');
  doc.setFillColor(BRAND_SLATE[0], BRAND_SLATE[1], BRAND_SLATE[2]);
  doc.rect(0, 2.6, pageW, 0.7, 'F');

  drawUniqueP1Mark(doc, 14, 10, 12);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.setTextColor(BRAND_SLATE[0], BRAND_SLATE[1], BRAND_SLATE[2]);
  doc.text(settings.businessName || 'UNIQUE ALUMINIUM & INTERIORS', 29, 15.5);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.2);
  doc.setTextColor(TEXT_MUTED[0], TEXT_MUTED[1], TEXT_MUTED[2]);
  doc.text(settings.address || '', 29, 20.5, { maxWidth: 108 });

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(BRAND_GREEN[0], BRAND_GREEN[1], BRAND_GREEN[2]);
  doc.text('PAYROLL STATEMENT', pageW - 14, 15.5, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.8);
  doc.setTextColor(TEXT_DARK[0], TEXT_DARK[1], TEXT_DARK[2]);
  doc.text(`Slip No: ${payroll.payroll_no || ''}`, pageW - 14, 21, { align: 'right' });
  doc.text(`Payment Date: ${formatDateDDMMYYYY(payroll.payment_date)}`, pageW - 14, 25.5, { align: 'right' });

  doc.setDrawColor(BRAND_SLATE[0], BRAND_SLATE[1], BRAND_SLATE[2]);
  doc.setLineWidth(0.45);
  doc.line(14, 30, pageW - 14, 30);

  autoTable(doc, {
    startY: 36,
    head: [['Field', 'Details']],
    body: [
      ['Employee Name', payroll.employee_name || ''],
      ['Payment Type', payroll.payment_type || ''],
      ['Payroll Period', `${formatDateDDMMYYYY(payroll.period_start)} to ${formatDateDDMMYYYY(payroll.period_end)} (${payroll.frequency})`],
      ['Payable Attendance Days', payroll.payable_days || '0'],
      ['Overtime Hours / Pay', `${payroll.overtime_hours || '0'} hrs (${formatINR(Number(payroll.overtime_pay || 0))})`],
      ['Piecework Completed (Sq.Ft.)', `${payroll.piecework_sqft || '0'} sq.ft.`],
      ['Assigned Rate', formatINR(Number(payroll.rate_applied || 0))],
      ['Gross Earnings', formatINR(Number(payroll.gross_earnings || 0))],
      ['Manual Advance Deduction', `-${formatINR(Number(payroll.advance_deduction || 0))}`],
      ['Other Authorised Deductions', `-${formatINR(Number(payroll.other_deductions || 0))}`],
      ['NET SALARY PAYABLE', formatINR(Number(payroll.net_salary || 0))],
      ['Payment Method & Status', `${payroll.payment_method || 'Cash'} · ${payroll.payment_status || 'Paid'}`],
      ['Notes', payroll.notes || '—'],
    ],
    headStyles: { fillColor: BRAND_SLATE },
    styles: { fontSize: 9.5, cellPadding: 3 },
    columnStyles: { 0: { fontStyle: 'bold', cellWidth: 65 } },
  });

  const endY = ((doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY || 140) + 22;
  doc.setTextColor(TEXT_DARK[0], TEXT_DARK[1], TEXT_DARK[2]);
  doc.text('Employee Signature', 14, endY);
  doc.text('Authorised Signatory', pageW - 14, endY, { align: 'right' });

  doc.save(`Unique_Payroll_${payroll.payroll_no || 'Statement'}.pdf`);
}

// ---------- PROJECT FINAL BILL / ESTIMATE SUMMARY PDF ----------

export interface WindowSummaryLine {
  code: string;
  description: string;
  spec?: string;
  sizeLabel: string;
  qty: number;
  sqft: number;
  rate: number;
  pricingMode?: 'sqft' | 'fixed';
  amount: number;
}

export interface WindowSummaryPdfPayload {
  docTitle: string;
  docNo: string;
  docDate: string;
  validity?: string;
  projectRef?: string;
  projectTitle?: string;
  customerName: string;
  customerPhone?: string;
  customerGstin?: string;
  customerAddress?: string;
  items: WindowSummaryLine[];
  basicValue: number;
  discountAmt?: number;
  transportCost?: number;
  miscCharges?: Array<{ label: string; amount: number }>;
  taxableValue: number;
  cgst?: number;
  sgst?: number;
  igst?: number;
  roundOff?: number;
  grandTotal: number;
  payments?: Array<{ date: string; receiptNo?: string; method: string; category?: string; amount: number }>;
  totalPaid: number;
  balanceDue: number;
  notes?: string;
}

export function downloadWindowSummaryPdf(payload: WindowSummaryPdfPayload, settings: BusinessSettings) {
  const rows: FormalBillRow[] =
    payload.items.length > 0
      ? payload.items.map((it, idx) => {
          const perPcSqft = it.qty > 0 ? (it.sqft / it.qty).toFixed(2) : it.sqft.toFixed(2);
          const titleParts = [it.description];
          if (it.sizeLabel && it.sizeLabel !== '—') {
            titleParts.push(`${it.sizeLabel} (${perPcSqft} Sq.Ft./pc, ${it.qty} Nos)`);
          }
          const qtyStr = it.sqft > 0 ? `${it.sqft.toFixed(2)} Sq.Ft.` : `${it.qty} Nos`;
          const rateStr =
            it.rate > 0
              ? it.pricingMode === 'fixed'
                ? `${formatAmountPdf(it.rate)}/pc`
                : formatAmountPdf(it.rate)
              : '-';
          return {
            slNo: String(idx + 1),
            title: titleParts.join(' - '),
            subtitle: it.spec || (it.code ? `Code: ${it.code}` : ''),
            qty: qtyStr,
            rate: rateStr,
            amount: it.amount > 0 ? it.amount : null,
          };
        })
      : [
          {
            slNo: '1',
            title: payload.projectTitle || 'uPVC / Aluminium Windows & Doors Work',
            subtitle: [
              payload.projectRef ? `Project Ref: ${payload.projectRef}` : '',
              payload.notes || '',
            ]
              .filter(Boolean)
              .join(' · '),
            qty: '1 Lot',
            rate: payload.grandTotal > 0 ? formatAmountPdf(payload.grandTotal) : '-',
            amount: payload.grandTotal,
          },
        ];

  const baseVal = payload.basicValue > 0 ? payload.basicValue : payload.grandTotal;
  const totals: FormalBillTotalLine[] = [{ label: 'Subtotal', amount: baseVal }];
  if (payload.discountAmt && payload.discountAmt > 0) {
    totals.push({ label: 'Discount', amount: -payload.discountAmt });
  }
  if (payload.transportCost && payload.transportCost > 0) {
    totals.push({ label: 'Transport', amount: payload.transportCost });
  }
  for (const m of payload.miscCharges || []) {
    if (Number(m.amount) > 0) {
      totals.push({ label: m.label || 'Extra', amount: Number(m.amount) });
    }
  }
  if (payload.cgst && payload.cgst > 0) {
    totals.push({ label: `CGST ${settings.defaultGstRate ? settings.defaultGstRate / 2 : 9}%`, amount: payload.cgst });
  }
  if (payload.sgst && payload.sgst > 0) {
    totals.push({ label: `SGST ${settings.defaultGstRate ? settings.defaultGstRate / 2 : 9}%`, amount: payload.sgst });
  }
  if (payload.igst && payload.igst > 0) {
    totals.push({ label: `IGST ${settings.defaultGstRate || 18}%`, amount: payload.igst });
  }
  if (payload.roundOff && Math.abs(payload.roundOff) > 0.001) {
    totals.push({ label: 'Round Off', amount: Number(payload.roundOff || 0), showPlus: true });
  }
  totals.push({ label: 'GRAND TOTAL', amount: payload.grandTotal, bold: true, highlight: 'grand' });
  if (payload.totalPaid > 0) {
    totals.push({ label: 'Amount Paid', amount: payload.totalPaid, highlight: 'paid' });
  }
  totals.push({ label: 'BALANCE DUE', amount: payload.balanceDue, bold: true, highlight: 'balance' });

  const footnoteLines: string[] = [];
  if (payload.payments && payload.payments.length > 0) {
    footnoteLines.push('Payments Recorded:');
    payload.payments.forEach((pay) => {
      footnoteLines.push(
        `• ${formatDateDDMMMYYYY(pay.date)}  |  ${pay.receiptNo || 'Receipt'}  (${pay.category || 'Payment'}, ${pay.method}) :  Rs. ${formatAmountPdf(pay.amount)}`
      );
    });
  }

  const isPaid = Math.abs(payload.balanceDue) < 0.01;
  renderFormalUniqueBillPdf(
    {
      docTitle: payload.docTitle || 'FINAL BILL',
      partyName: payload.customerName || 'Customer',
      partyPhone: payload.customerPhone || '',
      partyAddress: payload.customerAddress || '',
      partyGstin: payload.customerGstin || '',
      statusTag: {
        label: isPaid ? 'Paid in Full' : `Balance Rs. ${formatAmountPdf(payload.balanceDue)}`,
        paid: isPaid,
      },
      metaRows: [
        { label: 'Bill No.', value: payload.docNo || payload.projectRef || '-', highlight: true },
        { label: 'Date', value: formatDateDDMMMYYYY(payload.docDate) },
        { label: 'Ref. Quote', value: payload.projectRef || '-' },
      ],
      rows,
      footnoteLines: footnoteLines.length > 0 ? footnoteLines : undefined,
      totals,
      wordsAmount: payload.grandTotal,
      showBankDetails: true,
      fileName: `Unique_Bill_${payload.docNo || payload.projectRef || 'Final'}.pdf`,
    },
    settings
  );
}

// ---------- EXCEL & CSV EXPORTS ----------

export function exportRowsToExcel(rows: Array<Record<string, unknown>>, sheetName: string, fileName: string) {
  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, sheetName.slice(0, 31));
  XLSX.writeFile(wb, fileName.endsWith('.xlsx') ? fileName : `${fileName}.xlsx`);
}

export function exportRowsToCsv(rows: Array<Record<string, unknown>>, fileName: string) {
  const ws = XLSX.utils.json_to_sheet(rows);
  const csv = XLSX.utils.sheet_to_csv(ws);
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName.endsWith('.csv') ? fileName : `${fileName}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}
