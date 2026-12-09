import { Router } from 'express';
import crypto from 'crypto';
import { z } from 'zod';
import * as XLSX from 'xlsx';
import { db } from '../db/sheetsAdapter.js';
import { AuthedRequest, requireAuth, requireRole } from '../auth.js';
import { signPublicBillToken } from './publicBillRoutes.js';
import { todayISO } from '../../shared/types.js';

export const inventoryHardwareRouter = Router();
inventoryHardwareRouter.use(requireAuth);

const inventoryItemSchema = z.object({
  item_code: z.string().trim().min(1, 'Item code is required'),
  item_name: z.string().trim().min(1, 'Item name is required'),
  category: z.string().trim().optional().default('Hardware'),
  description: z.string().trim().optional().default(''),
  unit: z.string().trim().min(1).default('Pieces'),
  selling_price: z.union([z.number(), z.string()]).optional().default(''),
  cost_price: z.union([z.number(), z.string()]).optional().default(''),
  online_price: z.union([z.number(), z.string()]).optional().default(''),
  gst_rate: z.coerce.number().min(0).max(28).default(18),
  opening_stock: z.coerce.number().min(0).default(0),
  minimum_stock: z.coerce.number().min(0).default(0),
  preferred_supplier_id: z.string().trim().optional().default(''),
  active: z.boolean().optional().default(true),
});

const windowRateSchema = z.object({
  rate_code: z.string().trim().optional().default(''),
  window_name: z.string().trim().min(1, 'Window / Partition name is required'),
  material: z.string().trim().optional().default('uPVC'),
  rate_per_sqft: z.union([z.number(), z.string()]),
  remarks: z.string().trim().optional().default(''),
  active: z.boolean().optional().default(true),
});

const hardwareSaleSchema = z.object({
  doc_type: z.enum(['Cash Bill', 'GST Tax Invoice']),
  customer_id: z.string().trim().optional().default(''),
  customer_name: z.string().trim().optional().default('Walk-in Customer'),
  customer_phone: z.string().trim().optional().default(''),
  customer_gstin: z.string().trim().optional().default(''),
  create_customer: z.boolean().optional().default(false),
  sale_date: z.string().trim().optional(),
  discount_amount: z.coerce.number().min(0).default(0),
  gst_type: z.enum(['CGST_SGST', 'IGST', 'NONE']).optional().default('CGST_SGST'),
  payment_status: z.enum(['Fully Paid', 'Partially Paid', 'Credit Sale']),
  paid_amount: z.coerce.number().min(0).default(0),
  payment_method: z.string().trim().optional().default('Cash'),
  notes: z.string().trim().optional().default(''),
  items: z
    .array(
      z.object({
        inventory_id: z.string().trim().optional().default(''),
        item_code: z.string().trim().optional().default(''),
        item_name: z.string().trim().optional().default(''),
        unit: z.string().trim().optional().default('Pieces'),
        qty: z.coerce.number().positive(),
        applied_rate: z.coerce.number().min(0),
        gst_rate: z.coerce.number().min(0).max(28).optional(),
      })
    )
    .min(1, 'Add at least one product to the bill'),
});

const materialIssueSchema = z.object({
  project_id: z.string().trim().min(1),
  inventory_id: z.string().trim().min(1),
  issued_qty: z.coerce.number().positive('Issued quantity must be positive'),
  issue_date: z.string().trim().optional(),
  notes: z.string().trim().optional().default(''),
});

const materialReconcileSchema = z.object({
  consumed_qty: z.coerce.number().min(0),
  returned_qty: z.coerce.number().min(0),
  wasted_qty: z.coerce.number().min(0),
  wastage_reason: z.string().trim().optional().default('Cutting'),
  usage_date: z.string().trim().optional(),
  notes: z.string().trim().optional().default(''),
});

const manualWastageSchema = z.object({
  project_id: z.string().trim().optional().default(''),
  inventory_id: z.string().trim().min(1),
  quantity: z.coerce.number().positive(),
  wastage_date: z.string().trim().optional(),
  reason: z.string().trim().min(1),
  estimated_cost: z.coerce.number().min(0).optional(),
  deduct_from_stock: z.boolean().optional().default(true),
  notes: z.string().trim().optional().default(''),
});

const completedProjectMaterialsSchema = z.object({
  project_id: z.string().trim().min(1, 'Project is required'),
  usage_date: z.string().trim().optional(),
  items: z
    .array(
      z.object({
        inventory_id: z.string().trim().min(1, 'Select a material'),
        used_qty: z.coerce.number().min(0).default(0),
        wasted_qty: z.coerce.number().min(0).default(0),
        wastage_reason: z.string().trim().optional().default('Cutting'),
        notes: z.string().trim().optional().default(''),
      })
    )
    .min(1, 'Add at least one material entry'),
});

// ---------- INVENTORY MASTER ----------
inventoryHardwareRouter.get('/inventory', async (_req, res) => {
  try {
    const items = await db.getAll('Inventory_Master');
    res.json({ items: items.sort((a, b) => a.item_name.localeCompare(b.item_name)) });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

inventoryHardwareRouter.post('/inventory', async (req: AuthedRequest, res) => {
  const parsed = inventoryItemSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid inventory item' });
    return;
  }
  try {
    const item = await db.withLock(async () => {
      const d = parsed.data;
      const now = new Date().toISOString();
      const id = crypto.randomUUID();
      const row = await db.insert('Inventory_Master', {
        id,
        item_code: d.item_code.toUpperCase(),
        item_name: d.item_name,
        category: d.category,
        description: d.description,
        unit: d.unit,
        selling_price: d.selling_price === '' ? '' : Number(d.selling_price).toFixed(2),
        cost_price: d.cost_price === '' ? '' : Number(d.cost_price).toFixed(2),
        online_price: d.online_price === '' ? '' : Number(d.online_price).toFixed(2),
        gst_rate: String(d.gst_rate),
        opening_stock: String(d.opening_stock),
        available_stock: String(d.opening_stock),
        minimum_stock: String(d.minimum_stock),
        preferred_supplier_id: d.preferred_supplier_id,
        rate_history_json: JSON.stringify([]),
        active: d.active ? 'true' : 'false',
        created_at: now,
        updated_at: now,
      });

      if (d.opening_stock > 0) {
        await db.insert('Stock_Transactions', {
          id: crypto.randomUUID(),
          tx_date: todayISO(),
          inventory_id: id,
          item_code: row.item_code,
          item_name: row.item_name,
          tx_type: 'OPENING_STOCK',
          direction: 'IN',
          quantity: String(d.opening_stock),
          unit: row.unit,
          unit_cost: row.cost_price || '0',
          reference_type: 'INVENTORY',
          reference_id: id,
          reference_no: row.item_code,
          project_id: '',
          notes: 'Opening stock balance',
          created_by: req.user!.fullName,
          created_at: now,
        });
      }

      await db.writeAudit({
        actorId: req.user!.id,
        actorName: req.user!.fullName,
        actorRole: req.user!.role,
        action: 'CREATE_INVENTORY_ITEM',
        entityType: 'Inventory_Master',
        entityId: id,
        summary: `Added inventory item ${row.item_code} - ${row.item_name}`,
      });
      return row;
    });
    res.status(201).json({ item });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

inventoryHardwareRouter.put('/inventory/:id', requireRole('OWNER'), async (req: AuthedRequest, res) => {
  try {
    const updated = await db.withLock(async () => {
      const cur = await db.getById('Inventory_Master', req.params.id);
      if (!cur) throw new Error('Inventory item not found');
      const now = new Date().toISOString();
      const patch: Record<string, string> = { updated_at: now };
      const fields = [
        'item_code', 'item_name', 'category', 'description', 'unit',
        'selling_price', 'cost_price', 'online_price', 'gst_rate',
        'minimum_stock', 'preferred_supplier_id', 'active',
      ];
      for (const f of fields) {
        if (req.body[f] !== undefined) {
          patch[f] = f === 'active' ? (req.body[f] ? 'true' : 'false') : String(req.body[f]);
        }
      }

      // Maintain rate history whenever selling/cost/online price changes
      if (
        (patch.selling_price !== undefined && patch.selling_price !== cur.selling_price) ||
        (patch.cost_price !== undefined && patch.cost_price !== cur.cost_price)
      ) {
        let history: Array<Record<string, string>> = [];
        try {
          history = cur.rate_history_json ? JSON.parse(cur.rate_history_json) : [];
        } catch {
          history = [];
        }
        history.unshift({
          old_selling_price: cur.selling_price,
          new_selling_price: patch.selling_price ?? cur.selling_price,
          old_cost_price: cur.cost_price,
          new_cost_price: patch.cost_price ?? cur.cost_price,
          updated_at: now,
          updated_by: req.user!.fullName,
        });
        patch.rate_history_json = JSON.stringify(history.slice(0, 50));
      }

      const row = await db.updateById('Inventory_Master', cur.id, patch);
      await db.writeAudit({
        actorId: req.user!.id,
        actorName: req.user!.fullName,
        actorRole: req.user!.role,
        action: 'UPDATE_INVENTORY_ITEM',
        entityType: 'Inventory_Master',
        entityId: cur.id,
        summary: `Updated inventory item ${cur.item_name}`,
      });
      return row;
    });
    res.json({ item: updated });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

const bulkRatesSchema = z.object({
  update_existing: z.boolean().optional().default(true),
  items: z
    .array(
      z.object({
        item_name: z.string().trim().min(1, 'Product name is required'),
        category: z.string().trim().optional().default('Hardware & Fittings'),
        unit: z.string().trim().optional().default('Pieces'),
        selling_price: z.union([z.number(), z.string()]).optional().default(''),
        cost_price: z.union([z.number(), z.string()]).optional().default(''),
        gst_rate: z.coerce.number().min(0).max(28).optional().default(18),
        description: z.string().trim().optional().default(''),
      })
    )
    .min(1, 'Add at least one product rate to save')
    .max(500, 'Maximum 500 items per batch'),
});

inventoryHardwareRouter.post('/rates/bulk', async (req: AuthedRequest, res) => {
  const parsed = bulkRatesSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid bulk rates payload' });
    return;
  }
  try {
    const result = await db.withLock(async () => {
      const { items, update_existing } = parsed.data;
      const now = new Date().toISOString();

      const [existingInv, existingWin] = await Promise.all([
        db.getAll('Inventory_Master'),
        db.getAll('Window_Rate_Catalog'),
      ]);

      const invByName = new Map<string, (typeof existingInv)[0]>();
      for (const row of existingInv) {
        if (row.active !== 'false' && row.item_name) {
          invByName.set(row.item_name.trim().toLowerCase(), row);
        }
      }
      const winByName = new Map<string, (typeof existingWin)[0]>();
      for (const row of existingWin) {
        if (row.active !== 'false' && row.window_name) {
          winByName.set(row.window_name.trim().toLowerCase(), row);
        }
      }

      const toInsert: Array<Record<string, string>> = [];
      let updatedCount = 0;
      let nextSeq = existingInv.length + 1;

      const formatNumStr = (v: number | string | undefined): string => {
        if (v === undefined || v === null || String(v).trim() === '') return '';
        const cleaned = String(v).replace(/[₹,\s]/g, '');
        const num = Number(cleaned);
        return Number.isFinite(num) && num >= 0 ? num.toFixed(2) : '';
      };

      const normalizeUnit = (raw: string | undefined): string => {
        const s = String(raw || '').trim().toLowerCase();
        if (!s) return 'Pieces';
        if (s.includes('sq') || s.includes('sft')) return 'Square Feet';
        if (s.includes('roll') || s.includes('role')) return 'Roll';
        if (s === 'm' || s.includes('mtr') || s.includes('meter') || s.includes('metre')) return 'Meter';
        if (s.includes('pair') || s === 'pr' || s === 'prs') return 'Pair';
        if (s.includes('kg') || s.includes('kilo')) return 'Kg';
        if (s.includes('pc') || s.includes('piece') || s === 'no' || s === 'nos' || s === 'unit') return 'Pieces';
        return String(raw).trim();
      };

      // Deduplicate within the same batch (last row wins)
      const dedupedMap = new Map<string, (typeof items)[0]>();
      for (const item of items) {
        const key = item.item_name.trim().toLowerCase();
        if (!key) continue;
        dedupedMap.set(key, item);
      }

      for (const [normKey, d] of dedupedMap.entries()) {
        const unit = normalizeUnit(d.unit);
        const sellingStr = formatNumStr(d.selling_price);
        const costStr = formatNumStr(d.cost_price);

        const matchInv = update_existing ? invByName.get(normKey) : undefined;
        const matchWin = update_existing && !matchInv ? winByName.get(normKey) : undefined;

        if (matchInv) {
          const patch: Record<string, string> = {
            item_name: d.item_name.trim(),
            category: d.category || matchInv.category || 'Hardware & Fittings',
            unit,
            gst_rate: String(d.gst_rate ?? (matchInv.gst_rate || 18)),
            updated_at: now,
          };
          if (sellingStr !== '') patch.selling_price = sellingStr;
          if (costStr !== '') patch.cost_price = costStr;
          if (d.description) patch.description = d.description;

          if (
            (patch.selling_price !== undefined && patch.selling_price !== matchInv.selling_price) ||
            (patch.cost_price !== undefined && patch.cost_price !== matchInv.cost_price)
          ) {
            let hist: Array<Record<string, string>> = [];
            try {
              hist = matchInv.rate_history_json ? JSON.parse(matchInv.rate_history_json) : [];
            } catch {
              hist = [];
            }
            hist.unshift({
              old_selling_price: matchInv.selling_price,
              new_selling_price: patch.selling_price ?? matchInv.selling_price,
              old_cost_price: matchInv.cost_price,
              new_cost_price: patch.cost_price ?? matchInv.cost_price,
              updated_at: now,
              updated_by: req.user!.fullName,
            });
            patch.rate_history_json = JSON.stringify(hist.slice(0, 50));
          }

          await db.updateById('Inventory_Master', matchInv.id, patch);
          updatedCount += 1;
        } else if (matchWin) {
          const patch: Record<string, string> = {
            window_name: d.item_name.trim(),
            material: d.category || matchWin.material || 'uPVC Window',
            updated_at: now,
          };
          if (sellingStr !== '') patch.rate_per_sqft = sellingStr;
          if (d.description) patch.remarks = d.description;
          await db.updateById('Window_Rate_Catalog', matchWin.id, patch);
          updatedCount += 1;
        } else {
          const id = crypto.randomUUID();
          const code = `RT-${String(nextSeq++).padStart(3, '0')}`;
          toInsert.push({
            id,
            item_code: code,
            item_name: d.item_name.trim(),
            category: d.category || (unit === 'Square Feet' ? 'uPVC Window' : 'Hardware & Fittings'),
            description: d.description || '',
            unit,
            selling_price: sellingStr,
            cost_price: costStr,
            online_price: '',
            gst_rate: String(d.gst_rate ?? 18),
            opening_stock: '0',
            available_stock: '0',
            minimum_stock: '0',
            preferred_supplier_id: '',
            rate_history_json: JSON.stringify([]),
            active: 'true',
            created_at: now,
            updated_at: now,
          });
        }
      }

      if (toInsert.length > 0) {
        await db.insertMany('Inventory_Master', toInsert);
      }

      await db.writeAudit({
        actorId: req.user!.id,
        actorName: req.user!.fullName,
        actorRole: req.user!.role,
        action: 'BULK_SAVE_RATES',
        entityType: 'Inventory_Master',
        entityId: 'bulk',
        summary: `Bulk saved ${toInsert.length + updatedCount} product rates (${toInsert.length} added, ${updatedCount} updated)`,
      });

      return {
        addedCount: toInsert.length,
        updatedCount,
        totalProcessed: toInsert.length + updatedCount,
      };
    });

    res.status(201).json(result);
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

// ---------- WINDOW RATE CATALOG ----------
inventoryHardwareRouter.get('/window-rates', async (_req, res) => {
  try {
    const rates = await db.getAll('Window_Rate_Catalog');
    res.json({ rates });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

inventoryHardwareRouter.post('/window-rates', requireRole('OWNER'), async (req: AuthedRequest, res) => {
  const parsed = windowRateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid window rate' });
    return;
  }
  try {
    const row = await db.withLock(async () => {
      const d = parsed.data;
      const now = new Date().toISOString();
      const inserted = await db.insert('Window_Rate_Catalog', {
        id: crypto.randomUUID(),
        rate_code: d.rate_code || `WR-${Date.now().toString().slice(-4)}`,
        window_name: d.window_name,
        material: d.material,
        rate_per_sqft: d.rate_per_sqft === '' ? '' : Number(d.rate_per_sqft).toFixed(2),
        remarks: d.remarks,
        rate_history_json: JSON.stringify([]),
        active: d.active ? 'true' : 'false',
        created_at: now,
        updated_at: now,
      });
      return inserted;
    });
    res.status(201).json({ rate: row });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

inventoryHardwareRouter.put('/window-rates/:id', requireRole('OWNER'), async (req: AuthedRequest, res) => {
  try {
    const updated = await db.withLock(async () => {
      const cur = await db.getById('Window_Rate_Catalog', req.params.id);
      if (!cur) throw new Error('Window rate not found');
      const now = new Date().toISOString();
      const patch: Record<string, string> = { updated_at: now };
      for (const f of ['rate_code', 'window_name', 'material', 'rate_per_sqft', 'remarks', 'active']) {
        if (req.body[f] !== undefined) {
          patch[f] = f === 'active' ? (req.body[f] ? 'true' : 'false') : String(req.body[f]);
        }
      }
      if (patch.rate_per_sqft !== undefined && patch.rate_per_sqft !== cur.rate_per_sqft) {
        let hist: Array<Record<string, string>> = [];
        try {
          hist = cur.rate_history_json ? JSON.parse(cur.rate_history_json) : [];
        } catch {
          hist = [];
        }
        hist.unshift({
          old_rate: cur.rate_per_sqft,
          new_rate: patch.rate_per_sqft,
          updated_at: now,
          updated_by: req.user!.fullName,
        });
        patch.rate_history_json = JSON.stringify(hist.slice(0, 50));
      }
      return db.updateById('Window_Rate_Catalog', cur.id, patch);
    });
    res.json({ rate: updated });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

// ---------- IMPORT REVIEW STAGING (Excel/CSV Workbook) ----------
inventoryHardwareRouter.get('/import-review', async (_req, res) => {
  try {
    const rows = await db.getAll('Import_Review');
    res.json({
      items: rows.sort((a, b) => (b.created_at || '').localeCompare(a.created_at || '')),
    });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

inventoryHardwareRouter.post('/import-review/upload', requireRole('OWNER'), async (req: AuthedRequest, res) => {
  try {
    const { fileName, base64Data } = req.body || {};
    if (!base64Data || typeof base64Data !== 'string') {
      res.status(400).json({ error: 'Workbook file content is required' });
      return;
    }

    const buf = Buffer.from(base64Data, 'base64');
    const workbook = XLSX.read(buf, { type: 'buffer' });
    const batchId = `IMP-${Date.now()}`;
    const now = new Date().toISOString();
    const stagedRows: Record<string, string>[] = [];

    for (const sheetName of workbook.SheetNames) {
      const ws = workbook.Sheets[sheetName];
      const jsonRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(ws, { defval: '' });
      if (jsonRows.length === 0) continue;

      const sampleKeys = Object.keys(jsonRows[0]).map((k) => k.toLowerCase());
      const isWindowRateSheet =
        /window|partition|sq\.?ft/i.test(sheetName) ||
        sampleKeys.some((k) => /window|partition|sq\.?ft|rate\s*\/\s*sq/i.test(k));

      const seenNames = new Map<string, number>();

      jsonRows.forEach((raw, idx) => {
        const findVal = (patterns: RegExp[]): string => {
          for (const [k, v] of Object.entries(raw)) {
            if (patterns.some((re) => re.test(k.trim()))) {
              const s = String(v ?? '').trim();
              if (s !== '') return s;
            }
          }
          return '';
        };

        if (isWindowRateSheet) {
          const name = findVal([/window/i, /partition/i, /^name$/i, /description/i, /particular/i]);
          if (!name) return;
          const rate = findVal([/rate/i, /sq\.?ft/i, /price/i]);
          const remarks = findVal([/remark/i, /note/i, /spec/i]);
          const normKey = name.toLowerCase().replace(/\s+/g, ' ');
          const dupCount = (seenNames.get(normKey) || 0) + 1;
          seenNames.set(normKey, dupCount);

          stagedRows.push({
            id: crypto.randomUUID(),
            batch_id: batchId,
            import_type: 'WINDOW_RATE',
            source_file: `${fileName || 'workbook.xlsx'} :: ${sheetName}`,
            row_index: String(idx + 2),
            item_name: name,
            selling_price: '',
            cost_price: '',
            online_price: '',
            rate_per_sqft: rate, // Never auto-fill missing rates
            remarks,
            unit: 'Square Feet',
            category: 'Window / Partition',
            duplicate_flag: dupCount > 1 ? 'POSSIBLE_DUPLICATE' : '',
            missing_price_flag: rate === '' ? 'MISSING_RATE' : '',
            review_status: 'PENDING',
            promoted_record_id: '',
            reviewed_by: '',
            reviewed_at: '',
            created_at: now,
          });
        } else {
          const name = findVal([/^name$/i, /item/i, /product/i, /material/i, /description/i]);
          if (!name) return;
          const selling = findVal([/selling/i, /sale\s*price/i, /^price$/i, /mrp/i]);
          const cost = findVal([/cost/i, /purchase/i, /buy/i]);
          const online = findVal([/online/i]);
          const unit = findVal([/unit/i, /uom/i]) || 'Pieces';
          const category = findVal([/category/i, /group/i]) || 'Hardware';
          const normKey = name.toLowerCase().replace(/\s+/g, ' ');
          const dupCount = (seenNames.get(normKey) || 0) + 1;
          seenNames.set(normKey, dupCount);

          const missingFlags: string[] = [];
          if (selling === '') missingFlags.push('MISSING_SELLING_PRICE');
          if (cost === '') missingFlags.push('MISSING_COST');

          stagedRows.push({
            id: crypto.randomUUID(),
            batch_id: batchId,
            import_type: 'INVENTORY',
            source_file: `${fileName || 'workbook.xlsx'} :: ${sheetName}`,
            row_index: String(idx + 2),
            item_name: name,
            selling_price: selling, // Preserve exact value; never auto-fill
            cost_price: cost,
            online_price: online, // Optional; no assumed purpose/formula
            rate_per_sqft: '',
            remarks: '',
            unit,
            category,
            duplicate_flag: dupCount > 1 ? 'POSSIBLE_DUPLICATE' : '',
            missing_price_flag: missingFlags.join(', '),
            review_status: 'PENDING',
            promoted_record_id: '',
            reviewed_by: '',
            reviewed_at: '',
            created_at: now,
          });
        }
      });

      // Mark first occurrence of any duplicated name too so the owner sees all conflicting rows
      const duplicateKeys = new Set(
        Array.from(seenNames.entries())
          .filter(([, count]) => count > 1)
          .map(([key]) => key)
      );
      stagedRows.forEach((r) => {
        const normKey = r.item_name.toLowerCase().replace(/\s+/g, ' ');
        if (duplicateKeys.has(normKey)) {
          r.duplicate_flag = 'POSSIBLE_DUPLICATE';
        }
      });
    }

    if (stagedRows.length === 0) {
      res.status(400).json({
        error: 'No readable rows found. Ensure columns include Name / Selling Price / Cost or Window Name / Rate / Sq.Ft.',
      });
      return;
    }

    await db.withLock(async () => {
      await db.insertMany('Import_Review', stagedRows);
      await db.writeAudit({
        actorId: req.user!.id,
        actorName: req.user!.fullName,
        actorRole: req.user!.role,
        action: 'IMPORT_STAGED',
        entityType: 'Import_Review',
        entityId: batchId,
        summary: `Staged ${stagedRows.length} rows from ${fileName || 'workbook'} for owner review`,
      });
    });

    res.status(201).json({ count: stagedRows.length, batchId, items: stagedRows });
  } catch (err) {
    res.status(400).json({ error: `Failed parsing workbook: ${(err as Error).message}` });
  }
});

inventoryHardwareRouter.put('/import-review/:id', requireRole('OWNER'), async (req: AuthedRequest, res) => {
  try {
    const updated = await db.withLock(async () => {
      const cur = await db.getById('Import_Review', req.params.id);
      if (!cur) throw new Error('Staged import row not found');
      const now = new Date().toISOString();
      const patch: Record<string, string> = {
        reviewed_by: req.user!.fullName,
        reviewed_at: now,
      };
      for (const f of [
        'item_name', 'selling_price', 'cost_price', 'online_price',
        'rate_per_sqft', 'remarks', 'unit', 'category', 'review_status',
      ]) {
        if (req.body[f] !== undefined) patch[f] = String(req.body[f]);
      }

      // Re-evaluate missing price flag
      const selling = patch.selling_price ?? cur.selling_price;
      const cost = patch.cost_price ?? cur.cost_price;
      const rate = patch.rate_per_sqft ?? cur.rate_per_sqft;
      if (cur.import_type === 'WINDOW_RATE') {
        patch.missing_price_flag = rate.trim() === '' ? 'MISSING_RATE' : '';
      } else {
        const flags: string[] = [];
        if (selling.trim() === '') flags.push('MISSING_SELLING_PRICE');
        if (cost.trim() === '') flags.push('MISSING_COST');
        patch.missing_price_flag = flags.join(', ');
      }

      return db.updateById('Import_Review', cur.id, patch);
    });
    res.json({ item: updated });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

inventoryHardwareRouter.post('/import-review/promote', requireRole('OWNER'), async (req: AuthedRequest, res) => {
  try {
    const ids: string[] = Array.isArray(req.body?.ids) ? req.body.ids : [];
    const result = await db.withLock(async () => {
      const staged = await db.getAll('Import_Review');
      const approved = staged.filter(
        (r) => r.review_status === 'APPROVED' && !r.promoted_record_id && (ids.length === 0 || ids.includes(r.id))
      );
      if (approved.length === 0) {
        throw new Error('No approved un-imported items found. Approve rows first before importing into active master.');
      }

      const now = new Date().toISOString();
      let invCount = 0;
      let rateCount = 0;

      for (const row of approved) {
        if (row.import_type === 'WINDOW_RATE') {
          const newId = crypto.randomUUID();
          await db.insert('Window_Rate_Catalog', {
            id: newId,
            rate_code: `WR-${String(++rateCount).padStart(3, '0')}-${Date.now().toString().slice(-3)}`,
            window_name: row.item_name,
            material: /alum/i.test(row.item_name) ? 'Aluminium' : 'uPVC',
            rate_per_sqft: row.rate_per_sqft ? Number(row.rate_per_sqft).toFixed(2) : '',
            remarks: row.remarks || '',
            rate_history_json: JSON.stringify([]),
            active: 'true',
            created_at: now,
            updated_at: now,
          });
          await db.updateById('Import_Review', row.id, {
            review_status: 'IMPORTED',
            promoted_record_id: newId,
            reviewed_by: req.user!.fullName,
            reviewed_at: now,
          });
        } else {
          const newId = crypto.randomUUID();
          await db.insert('Inventory_Master', {
            id: newId,
            item_code: `ITM-${String(++invCount).padStart(3, '0')}-${Date.now().toString().slice(-3)}`,
            item_name: row.item_name,
            category: row.category || 'Hardware',
            description: '',
            unit: row.unit || 'Pieces',
            selling_price: row.selling_price ? Number(row.selling_price).toFixed(2) : '',
            cost_price: row.cost_price ? Number(row.cost_price).toFixed(2) : '',
            online_price: row.online_price ? Number(row.online_price).toFixed(2) : '',
            gst_rate: '18',
            opening_stock: '0',
            available_stock: '0',
            minimum_stock: '0',
            preferred_supplier_id: '',
            rate_history_json: JSON.stringify([]),
            active: 'true',
            created_at: now,
            updated_at: now,
          });
          await db.updateById('Import_Review', row.id, {
            review_status: 'IMPORTED',
            promoted_record_id: newId,
            reviewed_by: req.user!.fullName,
            reviewed_at: now,
          });
        }
      }

      await db.writeAudit({
        actorId: req.user!.id,
        actorName: req.user!.fullName,
        actorRole: req.user!.role,
        action: 'PROMOTE_IMPORT_REVIEW',
        entityType: 'Import_Review',
        entityId: 'batch',
        summary: `Promoted ${invCount} inventory items and ${rateCount} window rates to active master`,
      });
      return { invCount, rateCount };
    });
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

// ---------- HARDWARE & MATERIAL SALES ----------
inventoryHardwareRouter.get('/hardware-sales', async (_req, res) => {
  try {
    const [sales, items] = await Promise.all([db.getAll('Hardware_Sales'), db.getAll('Hardware_Sale_Items')]);
    const itemsBySale = new Map<string, typeof items>();
    for (const it of items) {
      const arr = itemsBySale.get(it.sale_id) || [];
      arr.push(it);
      itemsBySale.set(it.sale_id, arr);
    }
    const enriched = sales
      .sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''))
      .map((s) => ({
        ...s,
        items: itemsBySale.get(s.id) || [],
        public_pdf_token: signPublicBillToken(s.id, String(s.invoice_no || '')),
      }));
    res.json({ sales: enriched });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

inventoryHardwareRouter.post('/hardware-sales', async (req: AuthedRequest, res) => {
  const parsed = hardwareSaleSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid hardware sale data' });
    return;
  }
  try {
    const result = await db.withLock(async () => {
      const d = parsed.data;
      const now = new Date().toISOString();
      const saleDate = d.sale_date || todayISO();
      const settings = await db.getBusinessSettings();
      const inventory = await db.getAll('Inventory_Master');
      const invMap = new Map(inventory.map((i) => [i.id, i]));

      // Compute line items (supports direct free-entry products as well as saved rates without stock blocking)
      let subtotal = 0;
      const computedLines: Array<{
        inv: (typeof inventory)[0] | null;
        itemCode: string;
        itemName: string;
        unit: string;
        costSnapshot: string;
        qty: number;
        masterRate: number;
        appliedRate: number;
        overridden: boolean;
        gstRate: number;
        lineTaxable: number;
      }> = [];

      for (const line of d.items) {
        const inv = line.inventory_id ? invMap.get(line.inventory_id) || null : null;
        const itemName = (line.item_name || inv?.item_name || '').trim();
        if (!itemName) {
          throw new Error('Each bill line must include a product name');
        }
        const itemCode = (line.item_code || inv?.item_code || '').trim();
        const unit = (line.unit || inv?.unit || 'Pieces').trim() || 'Pieces';
        const masterRate = inv ? Number(inv.selling_price || 0) : line.applied_rate;
        const overridden = inv ? Math.abs(line.applied_rate - masterRate) > 0.01 : false;
        const gstRate = d.doc_type === 'GST Tax Invoice' ? (line.gst_rate ?? Number(inv?.gst_rate || 18)) : 0;
        const lineTaxable = Number((line.qty * line.applied_rate).toFixed(2));
        subtotal += lineTaxable;
        computedLines.push({
          inv,
          itemCode,
          itemName,
          unit,
          costSnapshot: inv?.cost_price || '0',
          qty: line.qty,
          masterRate,
          appliedRate: line.applied_rate,
          overridden,
          gstRate,
          lineTaxable,
        });
      }

      let customerId = d.customer_id;
      const customerName = d.customer_name.trim() || 'Walk-in Customer';
      if (d.create_customer && customerName !== 'Walk-in Customer' && d.customer_phone) {
        const newCust = await db.insert('Customers', {
          id: crypto.randomUUID(),
          name: customerName,
          mobile: d.customer_phone,
          alternate_mobile: '',
          address: '',
          area: '',
          site_address: '',
          gstin: d.customer_gstin.toUpperCase(),
          notes: 'Created from Hardware Sales',
          status: 'ACTIVE',
          created_at: now,
          updated_at: now,
        });
        customerId = newCust.id;
      }

      const discount = Math.min(subtotal, d.discount_amount);
      const discountRatio = subtotal > 0 ? (subtotal - discount) / subtotal : 1;

      let totalTax = 0;
      for (const l of computedLines) {
        const discountedLine = l.lineTaxable * discountRatio;
        totalTax += discountedLine * (l.gstRate / 100);
      }

      const taxable = Number((subtotal - discount).toFixed(2));
      let cgst = 0;
      let sgst = 0;
      let igst = 0;
      if (d.doc_type === 'GST Tax Invoice' && totalTax > 0) {
        if (d.gst_type === 'IGST') {
          igst = Number(totalTax.toFixed(2));
        } else if (d.gst_type === 'CGST_SGST') {
          cgst = Number((totalTax / 2).toFixed(2));
          sgst = Number((totalTax / 2).toFixed(2));
        }
      }

      const grandTotal = Number((taxable + cgst + sgst + igst).toFixed(2));
      let paidAmount = 0;
      if (d.payment_status === 'Fully Paid') paidAmount = grandTotal;
      else if (d.payment_status === 'Partially Paid') paidAmount = Math.min(grandTotal, d.paid_amount);
      else paidAmount = 0;

      const outstanding = Math.max(0, Number((grandTotal - paidAmount).toFixed(2)));
      const invoiceNo = await db.nextSequence('INV', settings.prefixHardwareInvoice || 'INV', 4);
      const saleId = crypto.randomUUID();

      const saleRow = await db.insert('Hardware_Sales', {
        id: saleId,
        invoice_no: invoiceNo,
        doc_type: d.doc_type,
        customer_id: customerId,
        customer_name: customerName,
        customer_phone: d.customer_phone,
        customer_gstin: d.customer_gstin.toUpperCase(),
        sale_date: saleDate,
        subtotal: subtotal.toFixed(2),
        discount_amount: discount.toFixed(2),
        taxable_amount: taxable.toFixed(2),
        cgst: cgst.toFixed(2),
        sgst: sgst.toFixed(2),
        igst: igst.toFixed(2),
        grand_total: grandTotal.toFixed(2),
        paid_amount: paidAmount.toFixed(2),
        outstanding_amount: outstanding.toFixed(2),
        payment_status: d.payment_status,
        payment_method: d.payment_method,
        notes: d.notes,
        status: 'ACTIVE',
        created_by: req.user!.fullName,
        created_at: now,
        updated_at: now,
      });

      const saleItemRows: Record<string, string>[] = [];

      for (const l of computedLines) {
        const lineTax = Number((l.lineTaxable * discountRatio * (l.gstRate / 100)).toFixed(2));
        const lineTotal = Number((l.lineTaxable * discountRatio + lineTax).toFixed(2));
        saleItemRows.push({
          id: crypto.randomUUID(),
          sale_id: saleId,
          invoice_no: invoiceNo,
          inventory_id: l.inv?.id || '',
          item_code: l.itemCode,
          item_name: l.itemName,
          unit: l.unit,
          qty: String(l.qty),
          master_rate: l.masterRate.toFixed(2),
          applied_rate: l.appliedRate.toFixed(2),
          rate_overridden: l.overridden ? 'true' : 'false',
          gst_rate: String(l.gstRate),
          tax_amount: lineTax.toFixed(2),
          line_total: lineTotal.toFixed(2),
          cost_snapshot: l.costSnapshot,
          created_at: now,
        });
      }

      await db.insertMany('Hardware_Sale_Items', saleItemRows);

      // Record initial payment receipt if any amount was collected immediately
      if (paidAmount > 0) {
        const receiptNo = await db.nextSequence('RCP', settings.prefixReceipt || 'RCP', 4);
        const payId = crypto.randomUUID();
        await db.insert('Customer_Payments', {
          id: payId,
          receipt_no: receiptNo,
          customer_id: customerId,
          project_id: '',
          document_id: '',
          hardware_sale_id: saleId,
          source_type: 'HARDWARE_SALE',
          payment_date: saleDate,
          amount: paidAmount.toFixed(2),
          payment_method: d.payment_method,
          reference_no: invoiceNo,
          payment_category: outstanding <= 0.01 ? 'Final' : 'Partial',
          notes: `Initial payment for ${invoiceNo}`,
          idempotency_key: `hs_init_${saleId}`,
          status: 'ACTIVE',
          created_by: req.user!.fullName,
          created_at: now,
        });

        await db.insert('Income_Entries', {
          id: crypto.randomUUID(),
          entry_date: saleDate,
          category: 'Hardware income',
          source_type: 'CUSTOMER_PAYMENT',
          source_id: payId,
          reference_no: invoiceNo,
          party_name: customerName,
          description: `Hardware sale payment (${invoiceNo})`,
          amount: paidAmount.toFixed(2),
          payment_method: d.payment_method,
          notes: d.notes,
          status: 'ACTIVE',
          created_by: req.user!.fullName,
          created_at: now,
        });
      }

      await db.writeAudit({
        actorId: req.user!.id,
        actorName: req.user!.fullName,
        actorRole: req.user!.role,
        action: 'CREATE_HARDWARE_SALE',
        entityType: 'Hardware_Sale',
        entityId: saleId,
        summary: `Generated ${d.doc_type} ${invoiceNo} for ${customerName} — ₹${grandTotal.toFixed(2)} (${d.payment_status})`,
      });

      return {
        sale: {
          ...saleRow,
          items: saleItemRows,
          public_pdf_token: signPublicBillToken(saleRow.id, String(saleRow.invoice_no || '')),
        },
      };
    });

    res.status(201).json(result);
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

async function deleteHardwareSaleCashFlows(saleId: string) {
  const [payments, incomes] = await Promise.all([
    db.getAll('Customer_Payments'),
    db.getAll('Income_Entries'),
  ]);
  const salePays = payments.filter((p) => p.hardware_sale_id === saleId);
  const payIds = new Set(salePays.map((p) => p.id));
  for (const pay of salePays) {
    await db.deleteById('Customer_Payments', pay.id);
  }
  for (const inc of incomes) {
    if (inc.source_type === 'CUSTOMER_PAYMENT' && payIds.has(inc.source_id)) {
      await db.deleteById('Income_Entries', inc.id);
    }
  }
}

async function reduceHardwareSaleCashFlows(saleId: string, refundAmount: number) {
  let remaining = Number(refundAmount.toFixed(2));
  if (remaining <= 0.005) return;

  const [payments, incomes] = await Promise.all([
    db.getAll('Customer_Payments'),
    db.getAll('Income_Entries'),
  ]);
  const salePays = payments
    .filter((p) => p.hardware_sale_id === saleId && p.status !== 'REVERSED')
    .sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''));

  for (const pay of salePays) {
    if (remaining <= 0.005) break;
    const amt = Number(pay.amount || 0);
    const linkedIncomes = incomes.filter(
      (inc) => inc.source_type === 'CUSTOMER_PAYMENT' && inc.source_id === pay.id
    );
    if (amt <= remaining + 0.005) {
      await db.deleteById('Customer_Payments', pay.id);
      for (const inc of linkedIncomes) {
        await db.deleteById('Income_Entries', inc.id);
      }
      remaining = Number((remaining - amt).toFixed(2));
    } else {
      const nextAmt = Number((amt - remaining).toFixed(2));
      await db.updateById('Customer_Payments', pay.id, {
        amount: nextAmt.toFixed(2),
      });
      for (const inc of linkedIncomes) {
        await db.updateById('Income_Entries', inc.id, {
          amount: nextAmt.toFixed(2),
        });
      }
      remaining = 0;
    }
  }
}

// Safe cancellation / reversal of hardware invoice (restores stock AND removes linked cash flows)
inventoryHardwareRouter.post('/hardware-sales/:id/cancel', requireRole('OWNER'), async (req: AuthedRequest, res) => {
  try {
    const result = await db.withLock(async () => {
      const sale = await db.getById('Hardware_Sales', req.params.id);
      if (!sale) throw new Error('Hardware invoice not found');
      if (sale.status === 'CANCELLED') throw new Error('Invoice is already cancelled');

      const now = new Date().toISOString();
      const allSaleItems = await db.getAll('Hardware_Sale_Items');
      const items = allSaleItems.filter((i) => i.sale_id === sale.id && Number(i.qty || 0) > 0);

      for (const item of items) {
        if (item.inventory_id) {
          const inv = await db.getById('Inventory_Master', item.inventory_id);
          if (inv) {
            const nextStock = Number((Number(inv.available_stock || 0) + Number(item.qty || 0)).toFixed(4));
            await db.updateById('Inventory_Master', inv.id, {
              available_stock: String(nextStock),
              updated_at: now,
            });
          }
        }
      }

      // Remove all cash flows (Customer_Payments & Income_Entries) linked to this cancelled sale
      await deleteHardwareSaleCashFlows(sale.id);

      const updated = await db.updateById('Hardware_Sales', sale.id, {
        status: 'CANCELLED',
        payment_status: 'Cancelled',
        paid_amount: '0.00',
        outstanding_amount: '0.00',
        updated_at: now,
      });

      await db.writeAudit({
        actorId: req.user!.id,
        actorName: req.user!.fullName,
        actorRole: req.user!.role,
        action: 'CANCEL_HARDWARE_SALE',
        entityType: 'Hardware_Sale',
        entityId: sale.id,
        summary: `Cancelled ${sale.invoice_no}, restored stock, and removed linked cash flows`,
      });
      return updated;
    });
    res.json({ sale: result });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

// Permanent delete of hardware sale (restores stock if still active, removes items & all cash flows)
inventoryHardwareRouter.delete('/hardware-sales/:id', async (req: AuthedRequest, res) => {
  try {
    await db.withLock(async () => {
      const sale = await db.getById('Hardware_Sales', req.params.id);
      if (!sale) throw new Error('Hardware sale not found');

      const now = new Date().toISOString();
      const allSaleItems = await db.getAll('Hardware_Sale_Items');
      const items = allSaleItems.filter((i) => i.sale_id === sale.id);

      // Restore remaining sold stock if the sale was not already cancelled
      if (sale.status !== 'CANCELLED') {
        for (const item of items) {
          const qty = Number(item.qty || 0);
          if (qty > 0 && item.inventory_id) {
            const inv = await db.getById('Inventory_Master', item.inventory_id);
            if (inv) {
              const nextStock = Number((Number(inv.available_stock || 0) + qty).toFixed(4));
              await db.updateById('Inventory_Master', inv.id, {
                available_stock: String(nextStock),
                updated_at: now,
              });
            }
          }
        }
      }

      for (const item of items) {
        await db.deleteById('Hardware_Sale_Items', item.id);
      }

      await deleteHardwareSaleCashFlows(sale.id);
      await db.deleteById('Hardware_Sales', sale.id);

      await db.writeAudit({
        actorId: req.user!.id,
        actorName: req.user!.fullName,
        actorRole: req.user!.role,
        action: 'DELETE_HARDWARE_SALE',
        entityType: 'Hardware_Sale',
        entityId: sale.id,
        summary: `Deleted hardware sale ${sale.invoice_no} and removed all linked items and cash flows`,
      });
    });
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

// Partial or full product return on a hardware sale (increases inventory & reduces bill/cash flow)
const hardwareReturnSchema = z.object({
  items: z
    .array(
      z.object({
        sale_item_id: z.string().trim().min(1),
        return_qty: z.coerce.number().positive('Return quantity must be greater than 0'),
      })
    )
    .min(1, 'Select at least one product and quantity to return'),
  reason: z.string().trim().max(200).optional().default(''),
});

inventoryHardwareRouter.post('/hardware-sales/:id/return', async (req: AuthedRequest, res) => {
  const parsed = hardwareReturnSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid return details' });
    return;
  }
  try {
    const result = await db.withLock(async () => {
      const sale = await db.getById('Hardware_Sales', req.params.id);
      if (!sale) throw new Error('Hardware invoice not found');
      if (sale.status === 'CANCELLED') throw new Error('Cannot return items on a cancelled invoice');

      const allSaleItems = await db.getAll('Hardware_Sale_Items');
      const saleItems = allSaleItems.filter((i) => i.sale_id === sale.id);
      const itemMap = new Map(saleItems.map((i) => [i.id, i]));

      const returnMap = new Map<string, number>();
      for (const reqItem of parsed.data.items) {
        const line = itemMap.get(reqItem.sale_item_id);
        if (!line) throw new Error('Returned product does not belong to this invoice');
        const soldQty = Number(line.qty || 0);
        const totalReqQty = Number(((returnMap.get(line.id) || 0) + reqItem.return_qty).toFixed(4));
        if (totalReqQty > soldQty + 1e-6) {
          throw new Error(`Cannot return ${totalReqQty} ${line.unit} of ${line.item_name} (only ${soldQty} remaining on bill)`);
        }
        returnMap.set(line.id, totalReqQty);
      }

      const now = new Date().toISOString();
      const today = todayISO();
      const oldSubtotal = Number(sale.subtotal || 0);
      const oldDiscount = Number(sale.discount_amount || 0);
      const oldGrandTotal = Number(sale.grand_total || 0);
      const oldPaid = Number(sale.paid_amount || 0);
      const isIgst = Number(sale.igst || 0) > 0 && Number(sale.cgst || 0) === 0;
      const isGstDoc = sale.doc_type === 'GST Tax Invoice';

      // 1. Restore inventory & log IN stock transactions for returned quantities
      const returnedSummaries: string[] = [];
      const nextLineQtys = new Map<string, number>();

      for (const line of saleItems) {
        const soldQty = Number(line.qty || 0);
        const retQty = returnMap.get(line.id) || 0;
        const remainingQty = Math.max(0, Number((soldQty - retQty).toFixed(4)));
        nextLineQtys.set(line.id, remainingQty);

        if (retQty > 0) {
          if (line.inventory_id) {
            const inv = await db.getById('Inventory_Master', line.inventory_id);
            if (inv) {
              const nextStock = Number((Number(inv.available_stock || 0) + retQty).toFixed(4));
              await db.updateById('Inventory_Master', inv.id, {
                available_stock: String(nextStock),
                updated_at: now,
              });
            }
          }
          returnedSummaries.push(`${retQty} ${line.unit} ${line.item_name}`);
        }
      }

      // 2. Recalculate invoice subtotal, prorated discount, GST, and grand total
      const newSubtotal = Number(
        saleItems
          .reduce((sum, line) => sum + (nextLineQtys.get(line.id) || 0) * Number(line.applied_rate || 0), 0)
          .toFixed(2)
      );
      const newDiscount =
        oldSubtotal > 0 && newSubtotal > 0
          ? Number(Math.min(newSubtotal, oldDiscount * (newSubtotal / oldSubtotal)).toFixed(2))
          : 0;
      const discountRatio = newSubtotal > 0 ? (newSubtotal - newDiscount) / newSubtotal : 1;
      const newTaxable = Number(Math.max(0, newSubtotal - newDiscount).toFixed(2));

      let totalTax = 0;
      for (const line of saleItems) {
        const remQty = nextLineQtys.get(line.id) || 0;
        const rate = Number(line.applied_rate || 0);
        const gstRate = isGstDoc ? Number(line.gst_rate || 0) : 0;
        const lineBase = remQty * rate * discountRatio;
        const lineTax = Number((lineBase * (gstRate / 100)).toFixed(2));
        const lineTotal = Number((lineBase + lineTax).toFixed(2));
        totalTax += lineTax;

        if ((returnMap.get(line.id) || 0) > 0) {
          await db.updateById('Hardware_Sale_Items', line.id, {
            qty: String(remQty),
            tax_amount: lineTax.toFixed(2),
            line_total: lineTotal.toFixed(2),
          });
        }
      }

      let newCgst = 0;
      let newSgst = 0;
      let newIgst = 0;
      if (isGstDoc && totalTax > 0) {
        if (isIgst) {
          newIgst = Number(totalTax.toFixed(2));
        } else {
          newCgst = Number((totalTax / 2).toFixed(2));
          newSgst = Number((totalTax / 2).toFixed(2));
        }
      }

      const newGrandTotal = Number((newTaxable + newCgst + newSgst + newIgst).toFixed(2));
      const creditAmount = Number(Math.max(0, oldGrandTotal - newGrandTotal).toFixed(2));
      const allReturned = newGrandTotal <= 0.01;

      // 3. Decrease cash flows (Customer_Payments & Income_Entries) if refund is due, or reduce outstanding balance
      let newPaid = oldPaid;
      let refundAmount = 0;
      if (allReturned) {
        refundAmount = oldPaid;
        newPaid = 0;
        await deleteHardwareSaleCashFlows(sale.id);
      } else if (oldPaid > newGrandTotal + 0.005) {
        refundAmount = Number((oldPaid - newGrandTotal).toFixed(2));
        newPaid = newGrandTotal;
        await reduceHardwareSaleCashFlows(sale.id, refundAmount);
      }

      const newOutstanding = Number(Math.max(0, newGrandTotal - newPaid).toFixed(2));
      const newPaymentStatus = allReturned
        ? 'Returned'
        : newOutstanding <= 0.01
        ? 'Fully Paid'
        : newPaid > 0.01
        ? 'Partially Paid'
        : 'Credit Sale';

      const returnNote = `Return (${today}): ${returnedSummaries.join(', ')} — Credit ₹${creditAmount.toFixed(2)}${parsed.data.reason ? ` (${parsed.data.reason})` : ''}`;
      const nextNotes = sale.notes ? `${sale.notes} | ${returnNote}` : returnNote;

      const updatedSale = await db.updateById('Hardware_Sales', sale.id, {
        subtotal: newSubtotal.toFixed(2),
        discount_amount: newDiscount.toFixed(2),
        taxable_amount: newTaxable.toFixed(2),
        cgst: newCgst.toFixed(2),
        sgst: newSgst.toFixed(2),
        igst: newIgst.toFixed(2),
        grand_total: newGrandTotal.toFixed(2),
        paid_amount: newPaid.toFixed(2),
        outstanding_amount: newOutstanding.toFixed(2),
        payment_status: newPaymentStatus,
        status: allReturned ? 'CANCELLED' : 'ACTIVE',
        notes: nextNotes,
        updated_at: now,
      });

      await db.writeAudit({
        actorId: req.user!.id,
        actorName: req.user!.fullName,
        actorRole: req.user!.role,
        action: 'RETURN_HARDWARE_SALE',
        entityType: 'Hardware_Sale',
        entityId: sale.id,
        summary: `Returned ${returnedSummaries.join(', ')} on ${sale.invoice_no} — reduced bill by ₹${creditAmount.toFixed(2)}, restored inventory`,
      });

      return {
        sale: updatedSale,
        creditAmount,
        refundAmount,
        allReturned,
      };
    });
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

// ---------- PROJECT MATERIAL ISSUES, USAGE RECONCILIATION & MANUAL WASTAGE ----------
inventoryHardwareRouter.get('/material-operations', async (_req, res) => {
  try {
    const [issues, usage, wastage, transactions, projects] = await Promise.all([
      db.getAll('Job_Material_Issues'),
      db.getAll('Job_Material_Usage'),
      db.getAll('Wastage'),
      db.getAll('Stock_Transactions'),
      db.getAll('Projects'),
    ]);
    const projMap = new Map(projects.map((p) => [p.id, p]));
    res.json({
      issues: issues
        .sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''))
        .map((i) => ({
          ...i,
          project_ref: projMap.get(i.project_id)?.project_ref || '',
          project_title: projMap.get(i.project_id)?.title || '',
        })),
      usage: usage
        .sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''))
        .map((u) => ({
          ...u,
          project_ref: projMap.get(u.project_id)?.project_ref || '',
          project_title: projMap.get(u.project_id)?.title || '',
        })),
      wastage: wastage
        .sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''))
        .map((w) => ({
          ...w,
          project_ref: projMap.get(w.project_id)?.project_ref || '',
          project_title: projMap.get(w.project_id)?.title || '',
        })),
      transactions: transactions.sort((a, b) => (b.created_at || '').localeCompare(a.created_at || '')).slice(0, 200),
    });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

// Log materials used & wasted directly for a completed project (deducts inventory & records usage/wastage)
inventoryHardwareRouter.post('/completed-project-materials', async (req: AuthedRequest, res) => {
  const parsed = completedProjectMaterialsSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid material usage entry' });
    return;
  }
  try {
    const result = await db.withLock(async () => {
      const d = parsed.data;
      const proj = await db.getById('Projects', d.project_id);
      if (!proj) throw new Error('Project not found');

      const now = new Date().toISOString();
      const usageDate = d.usage_date || todayISO();
      const usageRows: Record<string, string>[] = [];
      const wastageRows: Record<string, string>[] = [];

      for (const entry of d.items) {
        const totalDeduct = Number((entry.used_qty + entry.wasted_qty).toFixed(4));
        if (totalDeduct <= 0) {
          throw new Error('Enter a used quantity or wasted quantity greater than 0.');
        }

        const inv = await db.getById('Inventory_Master', entry.inventory_id);
        if (!inv) throw new Error('Selected inventory material not found');

        const avail = Number(inv.available_stock || 0);
        const nextStock = Math.max(0, Number((avail - totalDeduct).toFixed(4)));
        const unitCost = Number(inv.cost_price || 0);

        await db.updateById('Inventory_Master', inv.id, {
          available_stock: String(nextStock),
          updated_at: now,
        });

        const usageRow = await db.insert('Job_Material_Usage', {
          id: crypto.randomUUID(),
          issue_id: '',
          project_id: proj.id,
          inventory_id: inv.id,
          item_name: inv.item_name,
          unit: inv.unit,
          consumed_qty: String(entry.used_qty),
          returned_qty: '0',
          wasted_qty: String(entry.wasted_qty),
          usage_date: usageDate,
          notes: entry.notes,
          created_by: req.user!.fullName,
          created_at: now,
        });
        usageRows.push(usageRow);

        await db.insert('Stock_Transactions', {
          id: crypto.randomUUID(),
          tx_date: usageDate,
          inventory_id: inv.id,
          item_code: inv.item_code,
          item_name: inv.item_name,
          tx_type: 'PROJECT_USAGE',
          direction: 'OUT',
          quantity: String(totalDeduct),
          unit: inv.unit,
          unit_cost: String(unitCost),
          reference_type: 'COMPLETED_PROJECT',
          reference_id: proj.id,
          reference_no: proj.project_ref,
          project_id: proj.id,
          notes: entry.notes || `Used ${entry.used_qty}, Wasted ${entry.wasted_qty} on ${proj.project_ref}`,
          created_by: req.user!.fullName,
          created_at: now,
        });

        if (entry.wasted_qty > 0) {
          const wasteRow = await db.insert('Wastage', {
            id: crypto.randomUUID(),
            project_id: proj.id,
            issue_id: '',
            inventory_id: inv.id,
            item_name: inv.item_name,
            quantity: String(entry.wasted_qty),
            unit: inv.unit,
            wastage_date: usageDate,
            reason: entry.wastage_reason || 'Cutting',
            estimated_cost: (entry.wasted_qty * unitCost).toFixed(2),
            notes: entry.notes || `Logged on completed project ${proj.project_ref}`,
            created_by: req.user!.fullName,
            created_at: now,
          });
          wastageRows.push(wasteRow);
        }
      }

      await db.writeAudit({
        actorId: req.user!.id,
        actorName: req.user!.fullName,
        actorRole: req.user!.role,
        action: 'LOG_COMPLETED_PROJECT_MATERIALS',
        entityType: 'Project',
        entityId: proj.id,
        summary: `Logged ${usageRows.length} material usage entry(s) on ${proj.project_ref}`,
      });

      return { usage: usageRows, wastage: wastageRows };
    });
    res.status(201).json(result);
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

inventoryHardwareRouter.post('/material-issues', async (req: AuthedRequest, res) => {
  const parsed = materialIssueSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid material issue' });
    return;
  }
  try {
    const issue = await db.withLock(async () => {
      const d = parsed.data;
      const [proj, inv] = await Promise.all([
        db.getById('Projects', d.project_id),
        db.getById('Inventory_Master', d.inventory_id),
      ]);
      if (!proj) throw new Error('Project not found');
      if (!inv) throw new Error('Inventory item not found');
      const avail = Number(inv.available_stock || 0);
      if (d.issued_qty > avail + 1e-6) {
        throw new Error(`Insufficient stock for ${inv.item_name}. Available: ${avail} ${inv.unit}`);
      }

      const now = new Date().toISOString();
      const issueDate = d.issue_date || todayISO();
      const issueNo = await db.nextSequence('ISS', 'ISS', 4);
      const issueId = crypto.randomUUID();

      // Reduce available stock immediately upon issue
      const nextStock = Math.max(0, Number((avail - d.issued_qty).toFixed(4)));
      await db.updateById('Inventory_Master', inv.id, {
        available_stock: String(nextStock),
        updated_at: now,
      });

      const row = await db.insert('Job_Material_Issues', {
        id: issueId,
        issue_no: issueNo,
        project_id: proj.id,
        customer_id: proj.customer_id,
        inventory_id: inv.id,
        item_code: inv.item_code,
        item_name: inv.item_name,
        unit: inv.unit,
        issued_qty: String(d.issued_qty),
        consumed_qty: '0',
        returned_qty: '0',
        wasted_qty: '0',
        remaining_qty: String(d.issued_qty),
        unit_cost_snapshot: inv.cost_price || '0',
        issue_date: issueDate,
        reconciled: 'false',
        notes: d.notes,
        status: 'ACTIVE',
        created_by: req.user!.fullName,
        created_at: now,
        updated_at: now,
      });

      await db.insert('Stock_Transactions', {
        id: crypto.randomUUID(),
        tx_date: issueDate,
        inventory_id: inv.id,
        item_code: inv.item_code,
        item_name: inv.item_name,
        tx_type: 'PROJECT_ISSUE',
        direction: 'OUT',
        quantity: String(d.issued_qty),
        unit: inv.unit,
        unit_cost: inv.cost_price || '0',
        reference_type: 'JOB_MATERIAL_ISSUE',
        reference_id: issueId,
        reference_no: issueNo,
        project_id: proj.id,
        notes: `Issued to project ${proj.project_ref}`,
        created_by: req.user!.fullName,
        created_at: now,
      });

      await db.writeAudit({
        actorId: req.user!.id,
        actorName: req.user!.fullName,
        actorRole: req.user!.role,
        action: 'ISSUE_PROJECT_MATERIAL',
        entityType: 'Job_Material_Issue',
        entityId: issueId,
        summary: `Issued ${d.issued_qty} ${inv.unit} of ${inv.item_name} to ${proj.project_ref}`,
      });

      return row;
    });
    res.status(201).json({ issue });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

// Reconcile actual consumption, returns (added back to stock), and wastage (never double-deducted!)
inventoryHardwareRouter.post('/material-issues/:id/reconcile', async (req: AuthedRequest, res) => {
  const parsed = materialReconcileSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid reconciliation figures' });
    return;
  }
  try {
    const updated = await db.withLock(async () => {
      const issue = await db.getById('Job_Material_Issues', req.params.id);
      if (!issue) throw new Error('Material issue record not found');
      const d = parsed.data;
      const issued = Number(issue.issued_qty || 0);
      const prevConsumed = Number(issue.consumed_qty || 0);
      const prevReturned = Number(issue.returned_qty || 0);
      const prevWasted = Number(issue.wasted_qty || 0);
      const alreadyAccounted = prevConsumed + prevReturned + prevWasted;
      const newlyAccounted = d.consumed_qty + d.returned_qty + d.wasted_qty;

      if (alreadyAccounted + newlyAccounted > issued + 1e-6) {
        throw new Error(
          `Total consumed + returned + wasted (${(alreadyAccounted + newlyAccounted).toFixed(2)}) cannot exceed issued quantity (${issued} ${issue.unit}).`
        );
      }

      const now = new Date().toISOString();
      const usageDate = d.usage_date || todayISO();
      const nextConsumed = Number((prevConsumed + d.consumed_qty).toFixed(4));
      const nextReturned = Number((prevReturned + d.returned_qty).toFixed(4));
      const nextWasted = Number((prevWasted + d.wasted_qty).toFixed(4));
      const remaining = Math.max(0, Number((issued - nextConsumed - nextReturned - nextWasted).toFixed(4)));

      // Only RETURNED unused material goes back into Inventory_Master (consumed & wasted were already deducted at issue!)
      if (d.returned_qty > 0) {
        const inv = await db.getById('Inventory_Master', issue.inventory_id);
        if (inv) {
          const nextStock = Number((Number(inv.available_stock || 0) + d.returned_qty).toFixed(4));
          await db.updateById('Inventory_Master', inv.id, {
            available_stock: String(nextStock),
            updated_at: now,
          });
        }
        await db.insert('Stock_Transactions', {
          id: crypto.randomUUID(),
          tx_date: usageDate,
          inventory_id: issue.inventory_id,
          item_code: issue.item_code,
          item_name: issue.item_name,
          tx_type: 'PROJECT_RETURN',
          direction: 'IN',
          quantity: String(d.returned_qty),
          unit: issue.unit,
          unit_cost: issue.unit_cost_snapshot || '0',
          reference_type: 'JOB_MATERIAL_ISSUE',
          reference_id: issue.id,
          reference_no: issue.issue_no,
          project_id: issue.project_id,
          notes: `Unused material returned from ${issue.issue_no}`,
          created_by: req.user!.fullName,
          created_at: now,
        });
      }

      // Log usage record
      await db.insert('Job_Material_Usage', {
        id: crypto.randomUUID(),
        issue_id: issue.id,
        project_id: issue.project_id,
        inventory_id: issue.inventory_id,
        item_name: issue.item_name,
        unit: issue.unit,
        consumed_qty: String(d.consumed_qty),
        returned_qty: String(d.returned_qty),
        wasted_qty: String(d.wasted_qty),
        usage_date: usageDate,
        notes: d.notes,
        created_by: req.user!.fullName,
        created_at: now,
      });

      // Log manual wastage entry (without double-deducting inventory)
      if (d.wasted_qty > 0) {
        const unitCost = Number(issue.unit_cost_snapshot || 0);
        await db.insert('Wastage', {
          id: crypto.randomUUID(),
          project_id: issue.project_id,
          issue_id: issue.id,
          inventory_id: issue.inventory_id,
          item_name: issue.item_name,
          quantity: String(d.wasted_qty),
          unit: issue.unit,
          wastage_date: usageDate,
          reason: d.wastage_reason,
          estimated_cost: (d.wasted_qty * unitCost).toFixed(2),
          notes: d.notes || `Recorded from ${issue.issue_no}`,
          created_by: req.user!.fullName,
          created_at: now,
        });
      }

      const row = await db.updateById('Job_Material_Issues', issue.id, {
        consumed_qty: String(nextConsumed),
        returned_qty: String(nextReturned),
        wasted_qty: String(nextWasted),
        remaining_qty: String(remaining),
        reconciled: remaining <= 0.0001 ? 'true' : 'false',
        updated_at: now,
      });

      await db.writeAudit({
        actorId: req.user!.id,
        actorName: req.user!.fullName,
        actorRole: req.user!.role,
        action: 'RECONCILE_MATERIAL_USAGE',
        entityType: 'Job_Material_Issue',
        entityId: issue.id,
        summary: `Reconciled ${issue.issue_no}: consumed ${d.consumed_qty}, returned ${d.returned_qty}, wasted ${d.wasted_qty}`,
      });
      return row;
    });
    res.json({ issue: updated });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

// Standalone manual wastage record (e.g., warehouse/transport damage)
inventoryHardwareRouter.post('/wastage', async (req: AuthedRequest, res) => {
  const parsed = manualWastageSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid wastage entry' });
    return;
  }
  try {
    const row = await db.withLock(async () => {
      const d = parsed.data;
      const inv = await db.getById('Inventory_Master', d.inventory_id);
      if (!inv) throw new Error('Inventory item not found');
      const now = new Date().toISOString();
      const wDate = d.wastage_date || todayISO();
      const unitCost = Number(inv.cost_price || 0);
      const estCost = d.estimated_cost !== undefined ? d.estimated_cost : d.quantity * unitCost;

      if (d.deduct_from_stock) {
        const avail = Number(inv.available_stock || 0);
        if (d.quantity > avail + 1e-6) {
          throw new Error(`Cannot deduct ${d.quantity} ${inv.unit}; only ${avail} available in stock.`);
        }
        await db.updateById('Inventory_Master', inv.id, {
          available_stock: String(Math.max(0, Number((avail - d.quantity).toFixed(4)))),
          updated_at: now,
        });
        await db.insert('Stock_Transactions', {
          id: crypto.randomUUID(),
          tx_date: wDate,
          inventory_id: inv.id,
          item_code: inv.item_code,
          item_name: inv.item_name,
          tx_type: 'DIRECT_WASTAGE',
          direction: 'OUT',
          quantity: String(d.quantity),
          unit: inv.unit,
          unit_cost: String(unitCost),
          reference_type: 'WASTAGE',
          reference_id: '',
          reference_no: d.reason,
          project_id: d.project_id,
          notes: d.notes || `Manual wastage: ${d.reason}`,
          created_by: req.user!.fullName,
          created_at: now,
        });
      }

      const inserted = await db.insert('Wastage', {
        id: crypto.randomUUID(),
        project_id: d.project_id,
        issue_id: '',
        inventory_id: inv.id,
        item_name: inv.item_name,
        quantity: String(d.quantity),
        unit: inv.unit,
        wastage_date: wDate,
        reason: d.reason,
        estimated_cost: estCost.toFixed(2),
        notes: d.notes,
        created_by: req.user!.fullName,
        created_at: now,
      });
      return inserted;
    });
    res.status(201).json({ wastage: row });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

// ---------- DELETE INVENTORY & WINDOW RATES ----------
inventoryHardwareRouter.delete('/inventory/:id', async (req: AuthedRequest, res) => {
  try {
    await db.withLock(async () => {
      const cur = await db.getById('Inventory_Master', req.params.id);
      if (!cur) throw new Error('Inventory item not found');
      await db.deleteById('Inventory_Master', cur.id);
      await db.writeAudit({
        actorId: req.user!.id,
        actorName: req.user!.fullName,
        actorRole: req.user!.role,
        action: 'DELETE_INVENTORY_ITEM',
        entityType: 'Inventory',
        entityId: cur.id,
        summary: `Removed inventory item ${cur.item_code} (${cur.item_name})`,
      });
    });
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

inventoryHardwareRouter.delete('/window-rates/:id', async (req: AuthedRequest, res) => {
  try {
    await db.withLock(async () => {
      const cur = await db.getById('Window_Rate_Catalog', req.params.id);
      if (!cur) throw new Error('Window rate not found');
      await db.deleteById('Window_Rate_Catalog', cur.id);
      await db.writeAudit({
        actorId: req.user!.id,
        actorName: req.user!.fullName,
        actorRole: req.user!.role,
        action: 'DELETE_WINDOW_RATE',
        entityType: 'Window_Rate',
        entityId: cur.id,
        summary: `Removed window rate ${cur.window_name}`,
      });
    });
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

// ---------- EDIT & DELETE MATERIAL USAGE (WITH STOCK & WASTAGE SYNC) ----------
inventoryHardwareRouter.put('/material-usage/:id', async (req: AuthedRequest, res) => {
  const schema = z.object({
    consumed_qty: z.coerce.number().min(0),
    wasted_qty: z.coerce.number().min(0),
    usage_date: z.string().trim().optional(),
    wastage_reason: z.string().trim().optional(),
    notes: z.string().trim().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid material usage update' });
    return;
  }
  try {
    const updated = await db.withLock(async () => {
      const cur = await db.getById('Job_Material_Usage', req.params.id);
      if (!cur) throw new Error('Material usage entry not found');
      const d = parsed.data;
      const now = new Date().toISOString();

      const oldConsumed = Number(cur.consumed_qty || 0);
      const oldWasted = Number(cur.wasted_qty || 0);
      const oldTotal = oldConsumed + oldWasted;
      const newTotal = d.consumed_qty + d.wasted_qty;
      const deltaDeduct = Number((newTotal - oldTotal).toFixed(4));

      const inv = cur.inventory_id ? await db.getById('Inventory_Master', cur.inventory_id) : null;
      const unitCost = Number(inv?.cost_price || 0);
      if (inv && Math.abs(deltaDeduct) > 1e-6) {
        const avail = Number(inv.available_stock || 0);
        const nextStock = Math.max(0, Number((avail - deltaDeduct).toFixed(4)));
        await db.updateById('Inventory_Master', inv.id, {
          available_stock: String(nextStock),
          updated_at: now,
        });
      }

      const nextDate = d.usage_date || cur.usage_date || todayISO();
      const nextNotes = d.notes !== undefined ? d.notes : cur.notes;

      const row = await db.updateById('Job_Material_Usage', cur.id, {
        consumed_qty: String(d.consumed_qty),
        wasted_qty: String(d.wasted_qty),
        usage_date: nextDate,
        notes: nextNotes,
      });

      // Synchronize matching Wastage record
      const allWaste = await db.getAll('Wastage');
      const matchedWaste = allWaste.find(
        (w) =>
          w.issue_id === cur.id ||
          (w.project_id === cur.project_id &&
            w.inventory_id === cur.inventory_id &&
            w.created_at === cur.created_at)
      );

      if (d.wasted_qty > 0) {
        if (matchedWaste) {
          await db.updateById('Wastage', matchedWaste.id, {
            quantity: String(d.wasted_qty),
            wastage_date: nextDate,
            reason: d.wastage_reason || matchedWaste.reason || 'Cutting',
            estimated_cost: (d.wasted_qty * unitCost).toFixed(2),
            notes: nextNotes,
          });
        } else {
          await db.insert('Wastage', {
            id: crypto.randomUUID(),
            project_id: cur.project_id,
            issue_id: cur.id,
            inventory_id: cur.inventory_id,
            item_name: cur.item_name,
            quantity: String(d.wasted_qty),
            unit: cur.unit,
            wastage_date: nextDate,
            reason: d.wastage_reason || 'Cutting',
            estimated_cost: (d.wasted_qty * unitCost).toFixed(2),
            notes: nextNotes,
            created_by: req.user!.fullName,
            created_at: cur.created_at || now,
          });
        }
      } else if (matchedWaste) {
        await db.deleteById('Wastage', matchedWaste.id);
      }

      await db.writeAudit({
        actorId: req.user!.id,
        actorName: req.user!.fullName,
        actorRole: req.user!.role,
        action: 'UPDATE_MATERIAL_USAGE',
        entityType: 'Job_Material_Usage',
        entityId: cur.id,
        summary: `Updated ${cur.item_name}: used ${d.consumed_qty}, wasted ${d.wasted_qty} ${cur.unit}`,
      });

      return row;
    });
    res.json({ usage: updated });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

inventoryHardwareRouter.delete('/material-usage/:id', async (req: AuthedRequest, res) => {
  try {
    await db.withLock(async () => {
      const cur = await db.getById('Job_Material_Usage', req.params.id);
      if (!cur) throw new Error('Material usage entry not found');
      const now = new Date().toISOString();
      const restoreQty = Number((Number(cur.consumed_qty || 0) + Number(cur.wasted_qty || 0)).toFixed(4));

      if (cur.inventory_id && restoreQty > 0) {
        const inv = await db.getById('Inventory_Master', cur.inventory_id);
        if (inv) {
          const nextStock = Number((Number(inv.available_stock || 0) + restoreQty).toFixed(4));
          await db.updateById('Inventory_Master', inv.id, {
            available_stock: String(nextStock),
            updated_at: now,
          });
        }
      }

      await db.deleteById('Job_Material_Usage', cur.id);

      const allWaste = await db.getAll('Wastage');
      const matchedWaste = allWaste.find(
        (w) =>
          w.issue_id === cur.id ||
          (w.project_id === cur.project_id &&
            w.inventory_id === cur.inventory_id &&
            w.created_at === cur.created_at)
      );
      if (matchedWaste) {
        await db.deleteById('Wastage', matchedWaste.id);
      }

      await db.writeAudit({
        actorId: req.user!.id,
        actorName: req.user!.fullName,
        actorRole: req.user!.role,
        action: 'DELETE_MATERIAL_USAGE',
        entityType: 'Job_Material_Usage',
        entityId: cur.id,
        summary: `Removed usage log for ${cur.item_name} and restored ${restoreQty} ${cur.unit} to stock`,
      });
    });
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

// ---------- EDIT & DELETE STANDALONE WASTAGE ----------
inventoryHardwareRouter.put('/wastage/:id', async (req: AuthedRequest, res) => {
  const schema = z.object({
    quantity: z.coerce.number().min(0),
    wastage_date: z.string().trim().optional(),
    reason: z.string().trim().optional(),
    estimated_cost: z.coerce.number().min(0).optional(),
    notes: z.string().trim().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid wastage update' });
    return;
  }
  try {
    const updated = await db.withLock(async () => {
      const cur = await db.getById('Wastage', req.params.id);
      if (!cur) throw new Error('Wastage record not found');
      const d = parsed.data;
      const inv = cur.inventory_id ? await db.getById('Inventory_Master', cur.inventory_id) : null;
      const unitCost = Number(inv?.cost_price || 0);
      const nextCost = d.estimated_cost !== undefined ? d.estimated_cost : d.quantity * unitCost;
      return db.updateById('Wastage', cur.id, {
        quantity: String(d.quantity),
        wastage_date: d.wastage_date || cur.wastage_date,
        reason: d.reason || cur.reason,
        estimated_cost: nextCost.toFixed(2),
        notes: d.notes !== undefined ? d.notes : cur.notes,
      });
    });
    res.json({ wastage: updated });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

inventoryHardwareRouter.delete('/wastage/:id', async (req: AuthedRequest, res) => {
  try {
    await db.withLock(async () => {
      const cur = await db.getById('Wastage', req.params.id);
      if (!cur) throw new Error('Wastage record not found');
      await db.deleteById('Wastage', cur.id);
    });
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});
