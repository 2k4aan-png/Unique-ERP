import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import * as XLSX from 'xlsx';
import { BusinessSettings, formatDateDDMMYYYY, formatINR } from '../../shared/types';

// ---------- FORMAT HELPERS (MATCHING UNIQUE ALUMINIUM FINAL BILL FORMAT) ----------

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

function splitRsPs(amount: number | string | null | undefined, showPlus = false): { rs: string; ps: string } {
  const n = Number(amount || 0);
  if (!Number.isFinite(n)) return { rs: '0', ps: '00' };
  const sign = n < -0.004 ? '-' : showPlus && n > 0.004 ? '+' : '';
  const fixed = Math.abs(n).toFixed(2);
  const [intPart, decPart] = fixed.split('.');
  const formattedInt = Number(intPart).toLocaleString('en-IN');
  return { rs: `${sign}${formattedInt}`, ps: decPart || '00' };
}

function twoDigitWords(n: number): string {
  const ones = [
    '', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine',
    'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen',
    'Seventeen', 'Eighteen', 'Nineteen',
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

// ---------- SHARED FORMAL BILL TEMPLATE (UNIQUE ALUMINIUM & INTERIORS) ----------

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
}

interface FormalBillSpec {
  docTitle: string;
  partyName: string;
  partyPhone?: string;
  partyAddress?: string;
  partyGstin?: string;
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

function renderFormalUniqueBillPdf(spec: FormalBillSpec, settings: BusinessSettings) {
  const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait' });
  const M = 10;
  const L = M;
  const R = 210 - M; // 200
  const T = M; // 10
  const B = 297 - M; // 287
  const W = R - L; // 190
  const CX = L + W / 2; // 105

  // Table column X coordinates (aligns Rs./Ps. all the way down into Totals!)
  const C_SL = L;          // 10
  const C_PART = L + 12;   // 22 (width 104)
  const C_QTY = L + 116;   // 126 (width 21)
  const C_RATE = L + 137;  // 147 (width 19)
  const C_RS = L + 156;    // 166 (width 22)
  const C_PS = L + 178;    // 188 (width 12)
  const C_END = R;         // 200
  const TOT_SPLIT_X = C_QTY + 6; // 132

  const brandPrefix = settings.brandPrefix || 'Unique';
  const brandSuffix = settings.brandSuffix || 'ALUMINIUM & INTERIORS';
  const sub1 = settings.sub1 || 'Dealers In : Aluminium Extrusion & Hardware';
  const sub2 = settings.sub2 || 'Mfrs: SKY UPVC Windows & Doors, Aluminium Windows & Door Solutions';
  const address =
    settings.address ||
    '# 81/2, Doddabettahalli, Yelahanka Main Road, Vidyaranyapura Post, Bengaluru - 560 097.';
  const gstin = settings.gstin || '29AANPI8460K1Z1';
  const phone = settings.phone || '9448903968';
  const email = settings.email || 'Skywindowsindia@gmail.com';
  const bankAccName = settings.bankAccName || 'UNIQUE ALUMINIUM & INTERIORS';
  const bankBranch = settings.bankBranch || 'ICICI BANK, KALASIPALYA BRANCH';
  const bankAddr =
    settings.bankAddr ||
    'No 12, MY Towers and Builders Pvt Ltd, AM Road, Kalasipalya, Bangalore - 560002';
  const bankAccNo = settings.bankAccNo || '313105000705';
  const bankIfsc = settings.bankIfsc || 'ICIC0003131';
  const termsText =
    settings.standardTerms ||
    '1) Payment: 50% advance with order, 40% before delivery, 10% on installation.\n2) Estimate valid for 15 days. Final billing as per actual site measurements.\n3) Plastering, painting & grill work to be completed prior to installation.\n4) All matters subject to Bangalore Jurisdiction only.';

  const drawOuterFrame = () => {
    doc.setDrawColor(15, 15, 15);
    doc.setLineWidth(0.45);
    doc.rect(L, T, W, B - T);
  };

  const drawPageHeader = (): number => {
    drawOuterFrame();
    doc.setTextColor(15, 15, 15);

    // Top meta row: GSTIN | DOC TITLE | Mob + Email
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.text(`GSTIN : ${gstin}`, L + 3, T + 5.5);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    const titleStr = spec.docTitle.toUpperCase();
    doc.text(titleStr, CX, T + 6, { align: 'center' });
    const titleW = doc.getTextWidth(titleStr);
    doc.setLineWidth(0.35);
    doc.line(CX - titleW / 2 - 4, T + 7.5, CX + titleW / 2 + 4, T + 7.5);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.text(`Mob. : ${phone}`, R - 3, T + 5.2, { align: 'right' });
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.text(`E-mail : ${email}`, R - 3, T + 9.2, { align: 'right' });

    // Brand Title: "Unique" (Times Bold Italic) + "ALUMINIUM & INTERIORS" (Helvetica Bold)
    const brandY = T + 17.5;
    doc.setFont('times', 'bolditalic');
    doc.setFontSize(22);
    const prefixW = doc.getTextWidth(brandPrefix);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(14.5);
    const suffixW = doc.getTextWidth(brandSuffix);
    const gap = 2.6;
    const totalBrandW = prefixW + gap + suffixW;
    const brandStartX = CX - totalBrandW / 2;

    doc.setFont('times', 'bolditalic');
    doc.setFontSize(22);
    doc.text(brandPrefix, brandStartX, brandY);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(14.5);
    doc.text(brandSuffix, brandStartX + prefixW + gap, brandY);

    // Sublines & Address
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.text(sub1, CX, brandY + 5.2, { align: 'center' });
    doc.text(sub2, CX, brandY + 9.2, { align: 'center' });
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.text(address, CX, brandY + 13.4, { align: 'center', maxWidth: W - 12 });

    const partyTop = T + 34.5;
    doc.setDrawColor(15, 15, 15);
    doc.setLineWidth(0.3);
    doc.line(L, partyTop, R, partyTop);

    // Party & Document Meta Split
    const partyHeight = 23.5;
    const partyBottom = partyTop + partyHeight;
    const splitX = L + 114; // 124
    doc.line(splitX, partyTop, splitX, partyBottom);
    doc.line(L, partyBottom, R, partyBottom);

    // Left: Party details
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.text(`M/s. ${spec.partyName || 'Customer'}`, L + 3, partyTop + 5.5, { maxWidth: splitX - L - 6 });

    let py = partyTop + 10;
    if (spec.partyPhone) {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.2);
      doc.text('Mob.:', L + 3, py);
      doc.setFont('helvetica', 'normal');
      doc.text(spec.partyPhone, L + 13, py);
      py += 4;
    }
    if (spec.partyAddress) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.6);
      const addrLines = doc.splitTextToSize(spec.partyAddress, splitX - L - 6).slice(0, 1);
      doc.text(addrLines, L + 3, py);
    }

    // Dashed rule before PARTY GSTIN
    const gstLineY = partyBottom - 6.8;
    doc.setDrawColor(120, 120, 120);
    doc.setLineWidth(0.2);
    doc.setLineDashPattern([1.2, 1.2], 0);
    doc.line(L + 3, gstLineY, splitX - 3, gstLineY);
    doc.setLineDashPattern([], 0);
    doc.setDrawColor(15, 15, 15);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.text(`PARTY GSTIN / UIN : ${spec.partyGstin || '-'}`, L + 3, partyBottom - 2.3);

    // Right: 3 Meta Rows
    const rowH = partyHeight / 3;
    spec.metaRows.forEach((mr, idx) => {
      const ry = partyTop + idx * rowH;
      if (idx > 0) {
        doc.setLineWidth(0.22);
        doc.line(splitX, ry, R, ry);
      }
      const textY = ry + rowH / 2 + 1.2;
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.4);
      doc.setTextColor(15, 15, 15);
      doc.text(mr.label, splitX + 3, textY);
      doc.text(':', splitX + 27, textY);
      if (mr.highlight) {
        doc.setTextColor(185, 28, 28);
        doc.setFontSize(10.5);
      } else {
        doc.setTextColor(15, 15, 15);
        doc.setFontSize(8.5);
      }
      doc.text(mr.value || '-', splitX + 31, textY, { maxWidth: R - splitX - 33 });
    });
    doc.setTextColor(15, 15, 15);

    return partyBottom;
  };

  const drawTableHeader = (startY: number): number => {
    const headerH = 13.5;
    const midY = startY + 6.5;
    const endY = startY + headerH;

    doc.setDrawColor(15, 15, 15);
    doc.setLineWidth(0.25);

    // Horizontal rules
    doc.line(L, endY, R, endY);
    doc.line(C_RS, midY, C_END, midY);

    // Vertical column dividers in header
    doc.line(C_PART, startY, C_PART, endY);
    doc.line(C_QTY, startY, C_QTY, endY);
    doc.line(C_RATE, startY, C_RATE, endY);
    doc.line(C_RS, startY, C_RS, endY);
    doc.line(C_PS, midY, C_PS, endY);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.2);
    doc.setTextColor(15, 15, 15);
    doc.text('Sl.', (C_SL + C_PART) / 2, startY + 5.5, { align: 'center' });
    doc.text('No.', (C_SL + C_PART) / 2, startY + 9.5, { align: 'center' });
    doc.text('P A R T I C U L A R S', (C_PART + C_QTY) / 2, startY + 7.8, { align: 'center' });
    doc.text('QTY.', (C_QTY + C_RATE) / 2, startY + 7.8, { align: 'center' });
    doc.text('RATE', (C_RATE + C_RS) / 2, startY + 7.8, { align: 'center' });
    doc.text('AMOUNT', (C_RS + C_END) / 2, startY + 4.4, { align: 'center' });
    doc.text('Rs.', (C_RS + C_PS) / 2, midY + 4.7, { align: 'center' });
    doc.text('Ps.', (C_PS + C_END) / 2, midY + 4.7, { align: 'center' });

    return endY;
  };

  const drawColumnDividers = (fromY: number, toY: number) => {
    doc.setDrawColor(15, 15, 15);
    doc.setLineWidth(0.22);
    doc.line(C_PART, fromY, C_PART, toY);
    doc.line(C_QTY, fromY, C_QTY, toY);
    doc.line(C_RATE, fromY, C_RATE, toY);
    doc.line(C_RS, fromY, C_RS, toY);
    doc.line(C_PS, fromY, C_PS, toY);
  };

  // Pre-calculate bottom block height so we know where the Particulars ledger stops on the final page
  const totalRowH = 6.6;
  const totalsBlockH = Math.max(40, spec.totals.length * totalRowH);
  const footerBlockH = 34;
  const totalsStartTargetY = B - footerBlockH - totalsBlockH;

  let tableBodyTop = drawTableHeader(drawPageHeader());
  let cursorY = tableBodyTop + 4.5;

  const ensureSpace = (neededH: number, isLastBlock = false) => {
    const limitY = isLastBlock ? totalsStartTargetY - 2 : B - 12;
    if (cursorY + neededH > limitY) {
      drawColumnDividers(tableBodyTop, B);
      doc.addPage();
      tableBodyTop = drawTableHeader(drawPageHeader());
      cursorY = tableBodyTop + 4.5;
    }
  };

  // Render Particulars Rows
  spec.rows.forEach((row) => {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.4);
    const titleLines = doc.splitTextToSize(row.title || 'Item', C_QTY - C_PART - 4.5);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.4);
    const subLines = row.subtitle
      ? doc.splitTextToSize(row.subtitle, C_QTY - C_PART - 4.5)
      : [];

    const rowH = Math.max(8, titleLines.length * 3.8 + subLines.length * 3.4 + 3.2);
    ensureSpace(rowH, false);

    // Sl. No.
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.3);
    doc.setTextColor(15, 15, 15);
    doc.text(row.slNo, (C_SL + C_PART) / 2, cursorY + 0.5, { align: 'center' });

    // Particulars
    doc.text(titleLines, C_PART + 2.5, cursorY + 0.5);
    if (subLines.length > 0) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.3);
      doc.setTextColor(75, 85, 99);
      doc.text(subLines, C_PART + 2.5, cursorY + 0.5 + titleLines.length * 3.8);
    }

    // Qty
    doc.setTextColor(15, 15, 15);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.1);
    doc.text(row.qty || '-', (C_QTY + C_RATE) / 2, cursorY + 0.5, { align: 'center', maxWidth: C_RATE - C_QTY - 2 });

    // Rate
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.1);
    doc.text(row.rate || '-', C_RS - 2, cursorY + 0.5, { align: 'right' });

    // Amount (Rs. | Ps.)
    if (row.amount !== null && Number.isFinite(row.amount)) {
      const sp = splitRsPs(row.amount);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.3);
      doc.text(sp.rs, C_PS - 2, cursorY + 0.5, { align: 'right' });
      doc.setFont('helvetica', 'normal');
      doc.text(sp.ps, C_END - 2, cursorY + 0.5, { align: 'right' });
    } else {
      doc.setFont('helvetica', 'normal');
      doc.text('-', C_PS - 2, cursorY + 0.5, { align: 'right' });
      doc.text('-', C_END - 2, cursorY + 0.5, { align: 'right' });
    }

    cursorY += rowH;
  });

  // Optional compact footnote inside Particulars (e.g., recorded payments list on Final Bill)
  if (spec.footnoteLines && spec.footnoteLines.length > 0) {
    const needed = spec.footnoteLines.length * 3.8 + 7;
    ensureSpace(needed, false);
    cursorY += 2.5;
    doc.setDrawColor(190, 190, 190);
    doc.setLineWidth(0.15);
    doc.line(C_PART + 2.5, cursorY - 1.5, C_QTY - 2.5, cursorY - 1.5);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.4);
    doc.setTextColor(55, 65, 81);
    spec.footnoteLines.forEach((line) => {
      const wrapped = doc.splitTextToSize(line, C_QTY - C_PART - 5);
      doc.text(wrapped, C_PART + 2.5, cursorY + 2);
      cursorY += wrapped.length * 3.5;
    });
    doc.setTextColor(15, 15, 15);
  }

  // If particulars spilled below where totals+footer need to sit, start a clean final page
  if (cursorY > totalsStartTargetY - 2) {
    drawColumnDividers(tableBodyTop, B);
    doc.addPage();
    tableBodyTop = drawTableHeader(drawPageHeader());
  }

  // Extend vertical ledger columns straight down to totals block!
  drawColumnDividers(tableBodyTop, totalsStartTargetY);

  // ---------- TOTALS & BANK DETAILS SECTION ----------
  const totTop = totalsStartTargetY;
  const totBot = B - footerBlockH;
  doc.setDrawColor(15, 15, 15);
  doc.setLineWidth(0.32);
  doc.line(L, totTop, R, totTop);
  doc.line(L, totBot, R, totBot);

  // Vertical dividers inside totals section (aligns Rs. & Ps. columns directly with table above!)
  doc.setLineWidth(0.24);
  doc.line(TOT_SPLIT_X, totTop, TOT_SPLIT_X, totBot);
  doc.line(C_RS, totTop, C_RS, totBot);
  doc.line(C_PS, totTop, C_PS, totBot);

  // Left: Rupees in Words + Company Bank Details
  const wordsBoxH = 12;
  doc.line(L, totTop + wordsBoxH, TOT_SPLIT_X, totTop + wordsBoxH);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.1);
  doc.setTextColor(15, 15, 15);
  const wordsFull = `Rupees in Words : ${amountInWordsINR(spec.wordsAmount)}`;
  const wordsWrapped = doc.splitTextToSize(wordsFull, TOT_SPLIT_X - L - 5).slice(0, 2);
  doc.text(wordsWrapped, L + 2.8, totTop + 5);

  if (spec.showBankDetails !== false) {
    let by = totTop + wordsBoxH + 4.8;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.text('Company Bank Details :', L + 2.8, by);
    by += 4.2;
    doc.text(bankAccName, L + 2.8, by);
    by += 3.9;
    doc.text(bankBranch, L + 2.8, by);
    by += 3.9;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.4);
    const bankAddrLines = doc.splitTextToSize(bankAddr, TOT_SPLIT_X - L - 5).slice(0, 2);
    doc.text(bankAddrLines, L + 2.8, by);
    by += bankAddrLines.length * 3.5 + 0.5;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.7);
    doc.text(`A/c No. : ${bankAccNo}  /  RTGS/NEFT IFSC Code : ${bankIfsc}`, L + 2.8, by);
    if (settings.upiId && by + 3.8 < totBot - 1) {
      by += 3.8;
      doc.text(`UPI ID : ${settings.upiId}`, L + 2.8, by);
    }
  }

  // Right: Totals stack rows (evenly distributed inside totTop..totBot)
  const actualRowH = (totBot - totTop) / Math.max(1, spec.totals.length);
  spec.totals.forEach((tr, idx) => {
    const ry = totTop + idx * actualRowH;
    if (idx > 0) {
      doc.setLineWidth(0.22);
      doc.line(TOT_SPLIT_X, ry, R, ry);
    }
    const textY = ry + actualRowH / 2 + 1.2;
    const sp = splitRsPs(tr.amount, tr.showPlus);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(tr.bold ? 8.5 : 8.1);
    doc.setTextColor(15, 15, 15);
    doc.text(tr.label, C_RS - 2.2, textY, { align: 'right' });

    doc.setFont('helvetica', tr.bold ? 'bold' : 'normal');
    doc.setFontSize(tr.bold ? 8.7 : 8.2);
    doc.text(sp.rs, C_PS - 2, textY, { align: 'right' });
    doc.text(sp.ps, C_END - 2, textY, { align: 'right' });
  });

  // ---------- FOOTER: TERMS & CONDITIONS + UNIQUE SIGNATURE STAMP ----------
  const footTop = totBot;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.8);
  doc.setTextColor(15, 15, 15);
  doc.text('TERMS & CONDITIONS :', L + 2.8, footTop + 5.2);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.2);
  const rawTerms = termsText.split('\n').filter(Boolean);
  let ty = footTop + 9.2;
  rawTerms.slice(0, 5).forEach((line) => {
    const wrapped = doc.splitTextToSize(line, 112);
    doc.text(wrapped, L + 2.8, ty);
    ty += wrapped.length * 3.4;
  });

  // Right: For Unique ALUMINIUM & INTERIORS + Signature Brand Emblem
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.text(`For ${brandPrefix} ${brandSuffix}`, R - 2.8, footTop + 5.2, { align: 'right' });

  // Double-bordered "U" emblem + Unique ALUMINIUM & INTERIORS mark (matching attached PDF!)
  const boxX = 128;
  const boxY = footTop + 9.2;
  const boxSize = 13.5;
  doc.setDrawColor(15, 15, 15);
  doc.setLineWidth(0.75);
  doc.roundedRect(boxX, boxY, boxSize, boxSize, 1.4, 1.4);
  doc.setLineWidth(0.25);
  doc.roundedRect(boxX + 1.1, boxY + 1.1, boxSize - 2.2, boxSize - 2.2, 0.9, 0.9);

  doc.setFont('times', 'bolditalic');
  doc.setFontSize(17);
  doc.setTextColor(15, 15, 15);
  doc.text(brandPrefix.slice(0, 1).toUpperCase() || 'U', boxX + boxSize / 2, boxY + 9.8, { align: 'center' });

  const markX = boxX + boxSize + 4.5;
  doc.setFont('times', 'bolditalic');
  doc.setFontSize(15.5);
  doc.text(brandPrefix, markX, boxY + 5.2);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.8);
  doc.text(brandSuffix, markX, boxY + 9.3);
  doc.setLineWidth(0.4);
  doc.line(markX, boxY + 10.6, R - 2.8, boxY + 10.6);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(5.5);
  doc.setTextColor(90, 95, 105);
  doc.text('uPVC & ALUMINIUM SOLUTIONS · BENGALURU', markX, boxY + 13.4);

  // Bottom Signature Labels
  doc.setTextColor(15, 15, 15);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.2);
  doc.text('Customer Signature', L + 2.8, B - 2.8);
  doc.text('Authorised Signature', R - 2.8, B - 2.8, { align: 'right' });

  doc.save(spec.fileName.endsWith('.pdf') ? spec.fileName : `${spec.fileName}.pdf`);
}

// ---------- HARDWARE SALES INVOICE / BILL PDF ----------

export function downloadHardwareInvoicePdf(
  sale: Record<string, unknown> & { items?: Array<Record<string, string>> },
  settings: BusinessSettings
) {
  const items = Array.isArray(sale.items) ? sale.items : [];
  const rows: FormalBillRow[] = items.map((it, idx) => ({
    slNo: String(idx + 1),
    title: it.item_name || 'Hardware Item',
    subtitle: [it.item_code ? `Code: ${it.item_code}` : '', Number(it.gst_rate || 0) > 0 ? `GST: ${it.gst_rate}%` : '']
      .filter(Boolean)
      .join(' · '),
    qty: `${it.qty || '0'} ${it.unit || ''}`.trim(),
    rate: Number(it.applied_rate || 0).toFixed(2),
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

  const totals: FormalBillTotalLine[] = [{ label: 'TOTAL', amount: subtotal }];
  if (discount > 0) totals.push({ label: 'DISCOUNT', amount: -discount });
  if (cgst > 0) totals.push({ label: 'CGST', amount: cgst });
  if (sgst > 0) totals.push({ label: 'SGST', amount: sgst });
  if (igst > 0) totals.push({ label: 'IGST', amount: igst });
  if (Math.abs(roundOff) > 0.001 || cgst > 0 || igst > 0) {
    totals.push({ label: 'Round Off', amount: roundOff, showPlus: true });
  }
  totals.push({ label: 'GRAND TOTAL', amount: grandTotal, bold: true });
  if (paid > 0) {
    totals.push({ label: 'LESS: PAID', amount: paid });
  }
  totals.push({ label: 'BALANCE DUE', amount: balance, bold: true });

  renderFormalUniqueBillPdf(
    {
      docTitle: String(sale.doc_type || 'FINAL BILL').toUpperCase(),
      partyName: String(sale.customer_name || 'Walk-in Customer'),
      partyPhone: String(sale.customer_phone || ''),
      partyGstin: String(sale.customer_gstin || ''),
      metaRows: [
        { label: 'Date', value: formatDateDDMMMYYYY(String(sale.sale_date || '')) },
        { label: 'Bill No.', value: String(sale.invoice_no || '-'), highlight: true },
        { label: 'Payment', value: String(sale.payment_method || sale.payment_status || '-') },
      ],
      rows:
        rows.length > 0
          ? rows
          : [{ slNo: '1', title: 'Hardware Sale', qty: '1', rate: grandTotal.toFixed(2), amount: grandTotal }],
      footnoteLines: sale.notes ? [`Notes: ${String(sale.notes)}`] : undefined,
      totals,
      wordsAmount: grandTotal,
      showBankDetails: true,
      fileName: `${String(sale.invoice_no || 'Hardware_Bill')}.pdf`,
    },
    settings
  );
}

// ---------- PAYMENT RECEIPT PDF (SAME UNIQUE ALUMINIUM FORMAL BILL FORMAT) ----------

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

  const totals: FormalBillTotalLine[] = [];
  if (context && typeof context.totalBill === 'number' && context.totalBill > 0) {
    totals.push({ label: 'TOTAL BILL', amount: context.totalBill });
    totals.push({ label: 'THIS RECEIPT', amount: paidAmt, bold: true });
    if (typeof context.totalPaid === 'number') {
      totals.push({ label: 'TOTAL PAID', amount: context.totalPaid });
    }
    totals.push({ label: 'BALANCE DUE', amount: Math.max(0, context.balanceDue ?? 0), bold: true });
  } else {
    totals.push({ label: 'RECEIVED', amount: paidAmt, bold: true });
    totals.push({ label: 'GRAND TOTAL', amount: paidAmt, bold: true });
  }

  renderFormalUniqueBillPdf(
    {
      docTitle: 'PAYMENT RECEIPT',
      partyName: partyName || 'Customer',
      partyPhone: context?.customerPhone || '',
      partyAddress: context?.customerAddress || '',
      partyGstin: context?.customerGstin || '',
      metaRows: [
        { label: 'Date', value: formatDateDDMMMYYYY(payment.payment_date) },
        { label: 'Receipt No.', value: payment.receipt_no || '-', highlight: true },
        { label: 'Ref. Project', value: context?.projectRef || (payment.source_type === 'WINDOW_PROJECT' ? 'Window Project' : 'Hardware') },
      ],
      rows: [
        {
          slNo: '1',
          title: `${categoryLabel} Payment Received — ${context?.projectTitle || 'Window & Aluminium Works'}`,
          subtitle: subtitleParts.join(' · '),
          qty: '1 Receipt',
          rate: paidAmt.toFixed(2),
          amount: paidAmt,
        },
      ],
      totals,
      wordsAmount: paidAmt,
      showBankDetails: true,
      fileName: `Receipt_${payment.receipt_no || 'Payment'}.pdf`,
    },
    settings
  );
}

// ---------- PAYROLL SLIP PDF ----------

export function downloadPayrollSlipPdf(payroll: Record<string, string>, settings: BusinessSettings) {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const pageW = doc.internal.pageSize.getWidth();

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.text(settings.businessName || 'UNIQUE ALUMINIUM & INTERIORS', 14, 16);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.text(settings.address || '', 14, 22, { maxWidth: 120 });

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.text('PAYROLL STATEMENT', pageW - 14, 16, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.text(`Slip No: ${payroll.payroll_no || ''}`, pageW - 14, 22, { align: 'right' });
  doc.text(`Payment Date: ${formatDateDDMMYYYY(payroll.payment_date)}`, pageW - 14, 27, { align: 'right' });

  doc.line(14, 32, pageW - 14, 32);

  autoTable(doc, {
    startY: 38,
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
    headStyles: { fillColor: [15, 23, 42] },
    styles: { fontSize: 9.5, cellPadding: 3 },
    columnStyles: { 0: { fontStyle: 'bold', cellWidth: 65 } },
  });

  const endY = ((doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY || 140) + 22;
  doc.text('Employee Signature', 14, endY);
  doc.text('Authorised Signatory', pageW - 14, endY, { align: 'right' });

  doc.save(`Payroll_${payroll.payroll_no || 'Statement'}.pdf`);
}

// ---------- PROJECT FINAL BILL / BILL RECEIPT PDF (EXACT MATCH TO ESTIMATE / FINAL BILL PDF) ----------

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
                ? `${it.rate.toFixed(2)}/pc`
                : it.rate.toFixed(2)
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
            rate: payload.grandTotal > 0 ? payload.grandTotal.toFixed(2) : '-',
            amount: payload.grandTotal,
          },
        ];

  const hasTax = Boolean((payload.cgst && payload.cgst > 0) || (payload.sgst && payload.sgst > 0) || (payload.igst && payload.igst > 0));
  const baseVal = payload.basicValue > 0 ? payload.basicValue : payload.grandTotal;

  const totals: FormalBillTotalLine[] = [{ label: 'TOTAL', amount: baseVal }];
  if (payload.discountAmt && payload.discountAmt > 0) {
    totals.push({ label: 'DISCOUNT', amount: -payload.discountAmt });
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
  if (hasTax || (payload.roundOff && Math.abs(payload.roundOff) > 0.001)) {
    totals.push({ label: 'Round Off', amount: Number(payload.roundOff || 0), showPlus: true });
  }
  totals.push({ label: 'GRAND TOTAL', amount: payload.grandTotal, bold: true });
  if (payload.totalPaid > 0) {
    totals.push({ label: 'Less: Paid', amount: payload.totalPaid });
  }
  totals.push({ label: 'BALANCE DUE', amount: payload.balanceDue, bold: true });

  const footnoteLines: string[] = [];
  if (payload.payments && payload.payments.length > 0) {
    footnoteLines.push('Payments Recorded:');
    payload.payments.forEach((pay) => {
      const sp = splitRsPs(pay.amount);
      footnoteLines.push(
        `• ${formatDateDDMMMYYYY(pay.date)}  |  ${pay.receiptNo || 'Receipt'}  (${pay.category || 'Payment'}, ${pay.method}) :  Rs. ${sp.rs}.${sp.ps}`
      );
    });
  }

  renderFormalUniqueBillPdf(
    {
      docTitle: 'FINAL BILL',
      partyName: payload.customerName || 'Customer',
      partyPhone: payload.customerPhone || '',
      partyAddress: payload.customerAddress || '',
      partyGstin: payload.customerGstin || '',
      metaRows: [
        { label: 'Date', value: formatDateDDMMMYYYY(payload.docDate) },
        { label: 'Bill No.', value: payload.docNo || payload.projectRef || '-', highlight: true },
        { label: 'Ref. Quote', value: payload.projectRef || '-' },
      ],
      rows,
      footnoteLines: footnoteLines.length > 0 ? footnoteLines : undefined,
      totals,
      wordsAmount: payload.grandTotal,
      showBankDetails: true,
      fileName: `Bill_${payload.docNo || payload.projectRef || 'Receipt'}.pdf`,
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
