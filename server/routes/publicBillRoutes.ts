import crypto from 'crypto';
import { Router } from 'express';
import { db } from '../db/sheetsAdapter.js';
import { createCompactHardwareBillDoc, getCompactHardwareBillFileName } from '../../shared/billPdf.js';

export const publicBillRouter = Router();

function getBillSigningSecret(): string {
  return (
    process.env.BILL_LINK_SECRET ||
    process.env.GOOGLE_SHEET_ID ||
    'unique-aluminium-interiors-since-1996'
  );
}

/**
 * Generates a short deterministic HMAC token for a hardware sale bill so customers can open
 * their PDF directly from WhatsApp without logging in, while preventing URL guessing.
 */
export function signPublicBillToken(saleId: string, invoiceNo: string): string {
  return crypto
    .createHmac('sha256', getBillSigningSecret())
    .update(`${saleId}:${invoiceNo}`)
    .digest('hex')
    .slice(0, 12);
}

function verifyPublicBillToken(saleId: string, invoiceNo: string, candidate: string): boolean {
  if (!candidate || candidate.length < 8) return false;
  const expected = signPublicBillToken(saleId, invoiceNo);
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(candidate.trim(), 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/**
 * Public signed PDF bill endpoint for WhatsApp customers:
 * GET /api/public/bill/:ref?k=<token>
 */
publicBillRouter.get('/bill/:ref', async (req, res) => {
  try {
    const ref = decodeURIComponent(String(req.params.ref || '')).replace(/\.pdf$/i, '').trim();
    const token = String(req.query.k || '').trim();
    if (!ref || !token) {
      res.status(400).send('Invalid bill link.');
      return;
    }

    const [sales, allItems, settings] = await Promise.all([
      db.getAll('Hardware_Sales'),
      db.getAll('Hardware_Sale_Items'),
      db.getBusinessSettings(),
    ]);

    const sale = sales.find(
      (s) =>
        s.id === ref ||
        String(s.invoice_no || '').toLowerCase() === ref.toLowerCase()
    );

    if (!sale) {
      res.status(404).send('Bill not found.');
      return;
    }

    if (!verifyPublicBillToken(sale.id, String(sale.invoice_no || ''), token)) {
      res.status(403).send('Invalid or expired bill link.');
      return;
    }

    const items = allItems.filter((it) => it.sale_id === sale.id);
    const doc = createCompactHardwareBillDoc({ ...sale, items }, settings);
    const pdfBuffer = Buffer.from(doc.output('arraybuffer'));
    const fileName = getCompactHardwareBillFileName(sale);
    const inlineView = String(req.query.view || '') === '1';

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `${inlineView ? 'inline' : 'attachment'}; filename="${fileName}"`
    );
    res.setHeader('Content-Length', String(pdfBuffer.length));
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Cache-Control', 'private, max-age=60');
    res.send(pdfBuffer);
  } catch (err) {
    res.status(500).send(`Unable to generate bill PDF: ${(err as Error).message}`);
  }
});
