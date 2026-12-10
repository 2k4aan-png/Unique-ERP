import { Router } from 'express';
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { db } from '../db/sheetsAdapter.js';
import { AuthedRequest, listStoredUsers, requireAuth, requireRole, saveStoredUser } from '../auth.js';
import { todayISO } from '../../shared/types.js';

export const hrFinanceRouter = Router();
hrFinanceRouter.use(requireAuth);

// ---------- SUPPLIERS & PURCHASES ----------
const supplierSchema = z.object({
  supplier_name: z.string().trim().min(1, 'Supplier name is required'),
  contact_person: z.string().trim().optional().default(''),
  mobile: z.string().trim().min(5, 'Mobile is required'),
  address: z.string().trim().optional().default(''),
  gstin: z.string().trim().optional().default(''),
  products_supplied: z.string().trim().optional().default(''),
  notes: z.string().trim().optional().default(''),
});

const purchaseSchema = z.object({
  supplier_id: z.string().trim().min(1),
  invoice_no: z.string().trim().optional().default(''),
  purchase_date: z.string().trim().optional(),
  gst_amount: z.coerce.number().min(0).default(0),
  paid_amount: z.coerce.number().min(0).default(0),
  payment_method: z.string().trim().optional().default('Cash'),
  notes: z.string().trim().optional().default(''),
  is_opening_balance: z.boolean().optional().default(false),
  items: z
    .array(
      z.object({
        description: z.string().trim().optional().default(''),
        amount: z.coerce.number().min(0).optional(),
        inventory_id: z.string().trim().optional(),
        qty: z.coerce.number().positive().optional(),
        purchase_rate: z.coerce.number().min(0).optional(),
      })
    )
    .min(1, 'Add at least one bill item or description'),
});

const supplierPaymentSchema = z.object({
  supplier_id: z.string().trim().min(1),
  purchase_id: z.string().trim().optional().default(''),
  payment_date: z.string().trim().optional(),
  amount: z.coerce.number().positive(),
  payment_method: z.string().trim().min(1),
  reference_no: z.string().trim().optional().default(''),
  notes: z.string().trim().optional().default(''),
});

hrFinanceRouter.get('/suppliers', async (_req, res) => {
  try {
    const [suppliers, purchases, payments] = await Promise.all([
      db.getAll('Suppliers'),
      db.getAll('Purchases'),
      db.getAll('Supplier_Payments'),
    ]);

    const enriched = suppliers.map((s) => {
      const sPurchases = purchases.filter((p) => p.supplier_id === s.id && p.status !== 'CANCELLED');
      const sPayments = payments.filter((p) => p.supplier_id === s.id && p.status !== 'REVERSED');
      const totalPurchases = sPurchases.reduce((sum, p) => sum + (Number(p.total_amount) || 0), 0);
      const totalPayments = sPayments.reduce((sum, p) => sum + (Number(p.amount) || 0), 0);
      return {
        ...s,
        total_purchases: Number(totalPurchases.toFixed(2)),
        total_payments: Number(totalPayments.toFixed(2)),
        balance_due: Math.max(0, Number((totalPurchases - totalPayments).toFixed(2))),
      };
    });

    res.json({
      suppliers: enriched,
      purchases: purchases.sort((a, b) => (b.purchase_date || '').localeCompare(a.purchase_date || '')),
      payments: payments.sort((a, b) => (b.payment_date || '').localeCompare(a.payment_date || '')),
    });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

hrFinanceRouter.post('/suppliers', async (req: AuthedRequest, res) => {
  const parsed = supplierSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid supplier data' });
    return;
  }
  try {
    const row = await db.withLock(async () => {
      const now = new Date().toISOString();
      return db.insert('Suppliers', {
        id: crypto.randomUUID(),
        ...parsed.data,
        gstin: parsed.data.gstin.toUpperCase(),
        active: 'true',
        created_at: now,
        updated_at: now,
      });
    });
    res.status(201).json({ supplier: row });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

hrFinanceRouter.post('/purchases', async (req: AuthedRequest, res) => {
  const parsed = purchaseSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid purchase data' });
    return;
  }
  try {
    const purchase = await db.withLock(async () => {
      const d = parsed.data;
      const supplier = await db.getById('Suppliers', d.supplier_id);
      if (!supplier) throw new Error('Supplier not found');

      const settings = await db.getBusinessSettings();
      const purchaseNo = await db.nextSequence('PUR', settings.prefixPurchase || 'PUR', 4);
      const now = new Date().toISOString();
      const pDate = d.purchase_date || todayISO();
      const purchaseId = crypto.randomUUID();

      let subtotal = 0;
      const resolvedItems: Array<{
        inventory_id?: string;
        item_code?: string;
        item_name: string;
        description: string;
        unit?: string;
        qty?: number;
        purchase_rate?: number;
        line_total: number;
      }> = [];

      for (const line of d.items) {
        if (line.inventory_id && line.inventory_id.trim()) {
          const inv = await db.getById('Inventory_Master', line.inventory_id);
          if (!inv) throw new Error(`Inventory item not found: ${line.inventory_id}`);
          const qty = Number(line.qty || 1);
          const rate = Number(line.purchase_rate || 0);
          const lineTotal = Number((qty * rate).toFixed(2));
          subtotal += lineTotal;
          resolvedItems.push({
            inventory_id: inv.id,
            item_code: inv.item_code,
            item_name: inv.item_name,
            description: inv.item_name,
            unit: inv.unit,
            qty,
            purchase_rate: rate,
            line_total: lineTotal,
          });

          const nextStock = Number((Number(inv.available_stock || 0) + qty).toFixed(4));
          await db.updateById('Inventory_Master', inv.id, {
            available_stock: String(nextStock),
            updated_at: now,
          });

          await db.insert('Stock_Transactions', {
            id: crypto.randomUUID(),
            tx_date: pDate,
            inventory_id: inv.id,
            item_code: inv.item_code,
            item_name: inv.item_name,
            tx_type: 'PURCHASE_IN',
            direction: 'IN',
            quantity: String(qty),
            unit: inv.unit,
            unit_cost: rate.toFixed(2),
            reference_type: 'PURCHASE',
            reference_id: purchaseId,
            reference_no: purchaseNo,
            project_id: '',
            notes: `Purchase ${d.invoice_no || purchaseNo} from ${supplier.supplier_name}`,
            created_by: req.user!.fullName,
            created_at: now,
          });
        } else {
          const desc = (line.description || '').trim() || (d.is_opening_balance ? 'Brought Forward Balance' : '');
          if (!desc) throw new Error('Please enter a description for each bill item');
          const lineTotal =
            line.amount !== undefined && Number.isFinite(line.amount)
              ? Number(line.amount.toFixed(2))
              : Number(((Number(line.qty || 1)) * (Number(line.purchase_rate || 0))).toFixed(2));
          if (lineTotal <= 0) throw new Error('Bill item amount must be greater than 0');
          subtotal += lineTotal;
          resolvedItems.push({
            item_name: desc,
            description: desc,
            line_total: lineTotal,
          });
        }
      }

      const totalAmount = Number((subtotal + d.gst_amount).toFixed(2));
      const paidAmount = Math.min(totalAmount, d.paid_amount);
      const outstanding = Math.max(0, Number((totalAmount - paidAmount).toFixed(2)));
      const invoiceLabel = d.invoice_no.trim() || (d.is_opening_balance ? 'Brought Forward' : purchaseNo);
      const summaryDesc = resolvedItems.map((it) => it.description || it.item_name).join(', ');
      const finalNotes = d.notes.trim() || summaryDesc;

      const row = await db.insert('Purchases', {
        id: purchaseId,
        purchase_no: purchaseNo,
        supplier_id: supplier.id,
        supplier_name: supplier.supplier_name,
        invoice_no: invoiceLabel,
        purchase_date: pDate,
        items_json: JSON.stringify(resolvedItems),
        subtotal: subtotal.toFixed(2),
        gst_amount: d.gst_amount.toFixed(2),
        total_amount: totalAmount.toFixed(2),
        paid_amount: paidAmount.toFixed(2),
        outstanding_amount: outstanding.toFixed(2),
        payment_method: d.payment_method,
        notes: finalNotes,
        status: 'ACTIVE',
        created_by: req.user!.fullName,
        created_at: now,
        updated_at: now,
      });

      if (paidAmount > 0) {
        await db.insert('Supplier_Payments', {
          id: crypto.randomUUID(),
          payment_no: `SP-${purchaseNo}`,
          supplier_id: supplier.id,
          purchase_id: purchaseId,
          payment_date: pDate,
          amount: paidAmount.toFixed(2),
          payment_method: d.payment_method,
          reference_no: invoiceLabel,
          notes: `Initial payment for ${invoiceLabel}`,
          status: 'ACTIVE',
          created_by: req.user!.fullName,
          created_at: now,
        });
      }

      await db.writeAudit({
        actorId: req.user!.id,
        actorName: req.user!.fullName,
        actorRole: req.user!.role,
        action: 'CREATE_PURCHASE',
        entityType: 'Purchase',
        entityId: purchaseId,
        summary: `Recorded supplier bill ${purchaseNo} (${supplier.supplier_name}) — ₹${totalAmount.toFixed(2)}`,
      });

      return row;
    });
    res.status(201).json({ purchase });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

hrFinanceRouter.post('/supplier-payments', async (req: AuthedRequest, res) => {
  const parsed = supplierPaymentSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid supplier payment' });
    return;
  }
  try {
    const payment = await db.withLock(async () => {
      const d = parsed.data;
      const supplier = await db.getById('Suppliers', d.supplier_id);
      if (!supplier) throw new Error('Supplier not found');
      const now = new Date().toISOString();
      const payDate = d.payment_date || todayISO();

      if (d.purchase_id) {
        const pur = await db.getById('Purchases', d.purchase_id);
        if (pur) {
          const nextPaid = Number((Number(pur.paid_amount || 0) + d.amount).toFixed(2));
          const total = Number(pur.total_amount || 0);
          await db.updateById('Purchases', pur.id, {
            paid_amount: nextPaid.toFixed(2),
            outstanding_amount: Math.max(0, Number((total - nextPaid).toFixed(2))).toFixed(2),
            updated_at: now,
          });
        }
      }

      const row = await db.insert('Supplier_Payments', {
        id: crypto.randomUUID(),
        payment_no: `SP-${Date.now().toString().slice(-6)}`,
        supplier_id: supplier.id,
        purchase_id: d.purchase_id,
        payment_date: payDate,
        amount: d.amount.toFixed(2),
        payment_method: d.payment_method,
        reference_no: d.reference_no,
        notes: d.notes,
        status: 'ACTIVE',
        created_by: req.user!.fullName,
        created_at: now,
      });

      await db.writeAudit({
        actorId: req.user!.id,
        actorName: req.user!.fullName,
        actorRole: req.user!.role,
        action: 'RECORD_SUPPLIER_PAYMENT',
        entityType: 'Supplier_Payment',
        entityId: row.id,
        summary: `Paid ₹${d.amount.toFixed(2)} to ${supplier.supplier_name} (${d.payment_method})`,
      });
      return row;
    });
    res.status(201).json({ payment });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

// ---------- EMPLOYEES, ATTENDANCE, PIECEWORK, ADVANCES & PAYROLL ----------
const employeeSchema = z.object({
  name: z.string().trim().min(1, 'Employee name is required'),
  mobile: z.string().trim().optional().default(''),
  address: z.string().trim().optional().default(''),
  joining_date: z.string().trim().optional(),
  work_type: z.string().trim().optional().default('Staff'),
  payment_type: z.enum(['Fixed Salary', 'Daily Wages', 'Piecework']).optional().default('Daily Wages'),
  assigned_rate: z.coerce.number().min(0).optional().default(0),
  payroll_frequency: z.enum(['Daily', 'Weekly', 'Monthly', 'Custom']).optional().default('Monthly'),
  notes: z.string().trim().optional().default(''),
});

hrFinanceRouter.get('/employees', async (_req, res) => {
  try {
    const employees = await db.getAll('Employees');
    res.json({ employees: employees.sort((a, b) => a.name.localeCompare(b.name)) });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

hrFinanceRouter.post('/employees', requireRole('OWNER'), async (req: AuthedRequest, res) => {
  const parsed = employeeSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid employee data' });
    return;
  }
  try {
    const emp = await db.withLock(async () => {
      const d = parsed.data;
      const now = new Date().toISOString();
      const empCode = await db.nextSequence('EMP', 'EMP', 3);
      return db.insert('Employees', {
        id: crypto.randomUUID(),
        employee_code: empCode,
        name: d.name,
        mobile: d.mobile,
        address: d.address,
        joining_date: d.joining_date || todayISO(),
        work_type: d.work_type,
        payment_type: d.payment_type,
        assigned_rate: d.assigned_rate.toFixed(2),
        payroll_frequency: d.payroll_frequency,
        advance_balance: '0.00',
        rate_history_json: JSON.stringify([
          { rate: d.assigned_rate.toFixed(2), payment_type: d.payment_type, effective_at: now, by: req.user!.fullName },
        ]),
        active: 'true',
        notes: d.notes,
        created_at: now,
        updated_at: now,
      });
    });
    res.status(201).json({ employee: emp });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

hrFinanceRouter.put('/employees/:id', requireRole('OWNER'), async (req: AuthedRequest, res) => {
  try {
    const emp = await db.withLock(async () => {
      const cur = await db.getById('Employees', req.params.id);
      if (!cur) throw new Error('Employee not found');
      const now = new Date().toISOString();
      const patch: Record<string, string> = { updated_at: now };
      for (const f of [
        'name', 'mobile', 'address', 'joining_date', 'work_type',
        'payment_type', 'assigned_rate', 'payroll_frequency', 'active', 'notes',
      ]) {
        if (req.body[f] !== undefined) {
          patch[f] = f === 'active' ? (req.body[f] ? 'true' : 'false') : String(req.body[f]);
        }
      }
      if (patch.assigned_rate !== undefined && patch.assigned_rate !== cur.assigned_rate) {
        let hist: Array<Record<string, string>> = [];
        try {
          hist = cur.rate_history_json ? JSON.parse(cur.rate_history_json) : [];
        } catch {
          hist = [];
        }
        hist.unshift({
          old_rate: cur.assigned_rate,
          new_rate: patch.assigned_rate,
          payment_type: patch.payment_type || cur.payment_type,
          effective_at: now,
          by: req.user!.fullName,
        });
        patch.rate_history_json = JSON.stringify(hist.slice(0, 50));
      }
      return db.updateById('Employees', cur.id, patch);
    });
    res.json({ employee: emp });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

// Employee salary advance (tracked separately — NEVER auto-deducted from salary)
hrFinanceRouter.post('/employees/:id/advance', requireRole('OWNER'), async (req: AuthedRequest, res) => {
  const schema = z.object({
    amount: z.coerce.number().positive(),
    payment_date: z.string().trim().optional(),
    payment_method: z.string().trim().default('Cash'),
    notes: z.string().trim().optional().default(''),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid advance amount' });
    return;
  }
  try {
    const result = await db.withLock(async () => {
      const emp = await db.getById('Employees', req.params.id);
      if (!emp) throw new Error('Employee not found');
      const now = new Date().toISOString();
      const nextAdv = Number((Number(emp.advance_balance || 0) + parsed.data.amount).toFixed(2));
      const updated = await db.updateById('Employees', emp.id, {
        advance_balance: nextAdv.toFixed(2),
        updated_at: now,
      });

      await db.insert('Expense_Entries', {
        id: crypto.randomUUID(),
        entry_date: parsed.data.payment_date || todayISO(),
        entry_mode: 'DETAILED',
        category: 'Employee wages',
        payee_name: emp.name,
        description: `Salary advance given to ${emp.name} (${emp.employee_code})`,
        payment_method: parsed.data.payment_method,
        reference_no: `ADV-${emp.employee_code}`,
        project_id: '',
        amount: parsed.data.amount.toFixed(2),
        notes: parsed.data.notes || 'Tracked separately in employee advance balance',
        is_inventory_purchase: 'false',
        status: 'ACTIVE',
        created_by: req.user!.fullName,
        created_at: now,
      });

      await db.writeAudit({
        actorId: req.user!.id,
        actorName: req.user!.fullName,
        actorRole: req.user!.role,
        action: 'EMPLOYEE_ADVANCE',
        entityType: 'Employee',
        entityId: emp.id,
        summary: `Recorded salary advance of ₹${parsed.data.amount.toFixed(2)} for ${emp.name} (Total advance balance: ₹${nextAdv.toFixed(2)})`,
      });
      return updated;
    });
    res.json({ employee: result });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

// ---------- ATTENDANCE ----------
hrFinanceRouter.get('/attendance', async (req, res) => {
  try {
    const month = String(req.query.month || ''); // YYYY-MM
    const rows = await db.getAll('Attendance');
    const filtered = month ? rows.filter((r) => (r.attendance_date || '').startsWith(month)) : rows;
    res.json({ attendance: filtered });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

hrFinanceRouter.post('/attendance/bulk', async (req: AuthedRequest, res) => {
  const schema = z.object({
    attendance_date: z.string().trim().min(8),
    entries: z.array(
      z.object({
        employee_id: z.string().trim().min(1),
        status: z.enum(['Present', 'Absent', 'Half-day', 'Leave']),
        overtime_hours: z.coerce.number().min(0).default(0),
        notes: z.string().trim().optional().default(''),
      })
    ),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid attendance entries' });
    return;
  }
  try {
    const saved = await db.withLock(async () => {
      const existing = await db.getAll('Attendance');
      const now = new Date().toISOString();
      const results = [];

      for (const entry of parsed.data.entries) {
        const match = existing.find(
          (a) => a.employee_id === entry.employee_id && a.attendance_date === parsed.data.attendance_date
        );
        if (match) {
          let corr: Array<Record<string, string>> = [];
          try {
            corr = match.correction_history_json ? JSON.parse(match.correction_history_json) : [];
          } catch {
            corr = [];
          }
          if (match.status !== entry.status || Number(match.overtime_hours) !== entry.overtime_hours) {
            corr.unshift({
              prev_status: match.status,
              new_status: entry.status,
              prev_ot: match.overtime_hours,
              new_ot: String(entry.overtime_hours),
              at: now,
              by: req.user!.fullName,
            });
          }
          const updated = await db.updateById('Attendance', match.id, {
            status: entry.status,
            overtime_hours: String(entry.overtime_hours),
            notes: entry.notes,
            correction_history_json: JSON.stringify(corr.slice(0, 30)),
            updated_at: now,
          });
          if (updated) results.push(updated);
        } else {
          const inserted = await db.insert('Attendance', {
            id: crypto.randomUUID(),
            employee_id: entry.employee_id,
            attendance_date: parsed.data.attendance_date,
            status: entry.status,
            overtime_hours: String(entry.overtime_hours),
            notes: entry.notes,
            correction_history_json: JSON.stringify([]),
            created_by: req.user!.fullName,
            created_at: now,
            updated_at: now,
          });
          results.push(inserted);
        }
      }
      return results;
    });
    res.json({ attendance: saved });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

// ---------- PIECEWORK RECORDS ----------
hrFinanceRouter.get('/piecework', async (_req, res) => {
  try {
    const [records, employees, projects] = await Promise.all([
      db.getAll('Piecework_Records'),
      db.getAll('Employees'),
      db.getAll('Projects'),
    ]);
    const empMap = new Map(employees.map((e) => [e.id, e]));
    const projMap = new Map(projects.map((p) => [p.id, p]));
    res.json({
      records: records
        .sort((a, b) => (b.work_date || '').localeCompare(a.work_date || ''))
        .map((r) => ({
          ...r,
          employee_name: empMap.get(r.employee_id)?.name || '',
          project_ref: projMap.get(r.project_id)?.project_ref || '',
        })),
    });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

hrFinanceRouter.post('/piecework', async (req: AuthedRequest, res) => {
  const schema = z.object({
    employee_id: z.string().trim().min(1),
    project_id: z.string().trim().optional().default(''),
    work_date: z.string().trim().optional(),
    description: z.string().trim().min(1),
    completed_sqft: z.coerce.number().positive(),
    rate_per_sqft: z.coerce.number().positive().optional(),
    notes: z.string().trim().optional().default(''),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid piecework entry' });
    return;
  }
  try {
    const record = await db.withLock(async () => {
      const emp = await db.getById('Employees', parsed.data.employee_id);
      if (!emp) throw new Error('Employee not found');
      const rate = parsed.data.rate_per_sqft ?? Number(emp.assigned_rate || 0);
      const amount = Number((parsed.data.completed_sqft * rate).toFixed(2));
      return db.insert('Piecework_Records', {
        id: crypto.randomUUID(),
        employee_id: emp.id,
        project_id: parsed.data.project_id,
        work_date: parsed.data.work_date || todayISO(),
        description: parsed.data.description,
        completed_sqft: parsed.data.completed_sqft.toFixed(2),
        rate_per_sqft: rate.toFixed(2),
        amount: amount.toFixed(2),
        payroll_id: '',
        notes: parsed.data.notes,
        created_by: req.user!.fullName,
        created_at: new Date().toISOString(),
      });
    });
    res.status(201).json({ record });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

// ---------- PAYROLL ----------
hrFinanceRouter.get('/payroll', async (_req, res) => {
  try {
    const rows = await db.getAll('Payroll');
    res.json({ payroll: rows.sort((a, b) => (b.created_at || '').localeCompare(a.created_at || '')) });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

// Preview payroll calculation for an employee & period before generating
hrFinanceRouter.post('/payroll/preview', requireRole('OWNER'), async (req, res) => {
  try {
    const { employee_id, period_start, period_end } = req.body || {};
    const [emp, attendance, piecework, settings] = await Promise.all([
      db.getById('Employees', String(employee_id || '')),
      db.getAll('Attendance'),
      db.getAll('Piecework_Records'),
      db.getBusinessSettings(),
    ]);
    if (!emp) {
      res.status(404).json({ error: 'Employee not found' });
      return;
    }

    const attInPeriod = attendance.filter(
      (a) => a.employee_id === emp.id && a.attendance_date >= period_start && a.attendance_date <= period_end
    );
    let payableDays = 0;
    let overtimeHours = 0;
    for (const a of attInPeriod) {
      if (a.status === 'Present') payableDays += 1;
      else if (a.status === 'Half-day') payableDays += 0.5;
      overtimeHours += Number(a.overtime_hours || 0);
    }

    const pwInPeriod = piecework.filter(
      (p) => p.employee_id === emp.id && p.work_date >= period_start && p.work_date <= period_end && !p.payroll_id
    );
    const pieceworkSqft = pwInPeriod.reduce((s, p) => s + (Number(p.completed_sqft) || 0), 0);
    const pieceworkEarnings = pwInPeriod.reduce((s, p) => s + (Number(p.amount) || 0), 0);

    const rate = Number(emp.assigned_rate || 0);
    const monthlyDays = settings.standardMonthlyDays || 26;
    const otMult = settings.overtimeHourlyMultiplier || 1.5;

    let baseEarnings = 0;
    let hourlyRate = 0;
    if (emp.payment_type === 'Fixed Salary') {
      baseEarnings = attInPeriod.length > 0 ? Math.min(rate, (rate / monthlyDays) * payableDays) : rate;
      hourlyRate = rate / (monthlyDays * 8);
    } else if (emp.payment_type === 'Daily Wages') {
      baseEarnings = payableDays * rate;
      hourlyRate = rate / 8;
    } else {
      baseEarnings = pieceworkEarnings;
      hourlyRate = 0;
    }

    const overtimePay = Number((overtimeHours * hourlyRate * otMult).toFixed(2));
    const grossEarnings = Number((baseEarnings + overtimePay).toFixed(2));

    res.json({
      employee: emp,
      payable_days: payableDays,
      overtime_hours: overtimeHours,
      overtime_pay: overtimePay,
      piecework_sqft: Number(pieceworkSqft.toFixed(2)),
      piecework_ids: pwInPeriod.map((p) => p.id),
      rate_applied: rate,
      gross_earnings: grossEarnings,
      outstanding_advance: Number(emp.advance_balance || 0),
    });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

hrFinanceRouter.post('/payroll', requireRole('OWNER'), async (req: AuthedRequest, res) => {
  const schema = z.object({
    employee_id: z.string().trim().min(1),
    period_start: z.string().trim().min(8),
    period_end: z.string().trim().min(8),
    frequency: z.enum(['Daily', 'Weekly', 'Monthly', 'Custom']).default('Monthly'),
    payable_days: z.coerce.number().min(0),
    overtime_hours: z.coerce.number().min(0).default(0),
    overtime_pay: z.coerce.number().min(0).default(0),
    piecework_sqft: z.coerce.number().min(0).default(0),
    rate_applied: z.coerce.number().min(0),
    gross_earnings: z.coerce.number().min(0),
    advance_deduction: z.coerce.number().min(0).default(0),
    other_deductions: z.coerce.number().min(0).default(0),
    payment_date: z.string().trim().optional(),
    payment_method: z.string().trim().default('Cash'),
    payment_status: z.enum(['Pending', 'Paid']).default('Paid'),
    piecework_ids: z.array(z.string()).optional().default([]),
    notes: z.string().trim().optional().default(''),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid payroll data' });
    return;
  }
  try {
    const payrollRow = await db.withLock(async () => {
      const d = parsed.data;
      const emp = await db.getById('Employees', d.employee_id);
      if (!emp) throw new Error('Employee not found');
      const curAdvance = Number(emp.advance_balance || 0);
      if (d.advance_deduction > curAdvance + 0.01) {
        throw new Error(`Advance deduction (₹${d.advance_deduction}) exceeds employee outstanding advance (₹${curAdvance}).`);
      }

      const settings = await db.getBusinessSettings();
      const payrollNo = await db.nextSequence('PAY', settings.prefixPayroll || 'PAY', 4);
      const now = new Date().toISOString();
      const payDate = d.payment_date || todayISO();
      const netSalary = Math.max(0, Number((d.gross_earnings - d.advance_deduction - d.other_deductions).toFixed(2)));
      const payrollId = crypto.randomUUID();

      const row = await db.insert('Payroll', {
        id: payrollId,
        payroll_no: payrollNo,
        employee_id: emp.id,
        employee_name: emp.name,
        payment_type: emp.payment_type,
        period_start: d.period_start,
        period_end: d.period_end,
        frequency: d.frequency,
        payable_days: String(d.payable_days),
        overtime_hours: String(d.overtime_hours),
        overtime_pay: d.overtime_pay.toFixed(2),
        piecework_sqft: d.piecework_sqft.toFixed(2),
        rate_applied: d.rate_applied.toFixed(2),
        gross_earnings: d.gross_earnings.toFixed(2),
        advance_deduction: d.advance_deduction.toFixed(2),
        other_deductions: d.other_deductions.toFixed(2),
        net_salary: netSalary.toFixed(2),
        payment_date: payDate,
        payment_method: d.payment_method,
        payment_status: d.payment_status,
        notes: d.notes,
        created_by: req.user!.fullName,
        created_at: now,
        updated_at: now,
      });

      // Deduct ONLY the manually approved advance amount
      if (d.advance_deduction > 0) {
        const nextAdv = Math.max(0, Number((curAdvance - d.advance_deduction).toFixed(2)));
        await db.updateById('Employees', emp.id, {
          advance_balance: nextAdv.toFixed(2),
          updated_at: now,
        });
      }

      // Mark included piecework records as settled
      for (const pwId of d.piecework_ids) {
        await db.updateById('Piecework_Records', pwId, { payroll_id: payrollId });
      }

      // Record net salary payout as wage expense if paid (avoiding double counting already-expensed advance)
      if (d.payment_status === 'Paid' && netSalary > 0) {
        await db.insert('Expense_Entries', {
          id: crypto.randomUUID(),
          entry_date: payDate,
          entry_mode: 'DETAILED',
          category: 'Employee wages',
          payee_name: emp.name,
          description: `Payroll ${payrollNo} (${d.period_start} to ${d.period_end})`,
          payment_method: d.payment_method,
          reference_no: payrollNo,
          project_id: '',
          amount: netSalary.toFixed(2),
          notes: d.notes,
          is_inventory_purchase: 'false',
          status: 'ACTIVE',
          created_by: req.user!.fullName,
          created_at: now,
        });
      }

      await db.writeAudit({
        actorId: req.user!.id,
        actorName: req.user!.fullName,
        actorRole: req.user!.role,
        action: 'CREATE_PAYROLL',
        entityType: 'Payroll',
        entityId: payrollId,
        summary: `Generated ${payrollNo} for ${emp.name}: Gross ₹${d.gross_earnings.toFixed(2)}, Adv Ded ₹${d.advance_deduction.toFixed(2)}, Net ₹${netSalary.toFixed(2)}`,
      });
      return row;
    });
    res.status(201).json({ payroll: payrollRow });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

// ---------- INCOME & EXPENSES ----------
hrFinanceRouter.get('/finance', async (req, res) => {
  try {
    const dateFilter = String(req.query.date || '');
    const [income, expenses, projects, payments, hwSales] = await Promise.all([
      db.getAll('Income_Entries'),
      db.getAll('Expense_Entries'),
      db.getAll('Projects'),
      db.getAll('Customer_Payments'),
      db.getAll('Hardware_Sales'),
    ]);
    const activeProjectIds = new Set(projects.filter((p) => p.status !== 'DELETED').map((p) => p.id));
    const activeHwSaleIds = new Set(hwSales.filter((s) => s.status !== 'CANCELLED').map((s) => s.id));
    const validPaymentIds = new Set(
      payments
        .filter((p) => {
          if (p.status === 'REVERSED') return false;
          if (p.source_type === 'WINDOW_PROJECT' && p.project_id && !activeProjectIds.has(p.project_id)) {
            return false;
          }
          if (p.source_type === 'HARDWARE_SALE' && p.hardware_sale_id && !activeHwSaleIds.has(p.hardware_sale_id)) {
            return false;
          }
          return true;
        })
        .map((p) => p.id)
    );
    const activeIncome = income.filter((i) => {
      if (i.status === 'REVERSED') return false;
      if (i.source_type === 'CUSTOMER_PAYMENT' && i.source_id && !validPaymentIds.has(i.source_id)) {
        return false;
      }
      return true;
    });
    const activeExpenses = expenses.filter((e) => {
      if (e.status === 'REVERSED') return false;
      if (e.project_id && !activeProjectIds.has(e.project_id)) return false;
      return true;
    });

    const targetDate = dateFilter || todayISO();
    const dayIncome = activeIncome.filter((i) => i.entry_date === targetDate);
    const dayExpenses = activeExpenses.filter((e) => e.entry_date === targetDate);

    const windowCollections = dayIncome
      .filter((i) => i.category === 'Window income')
      .reduce((s, i) => s + (Number(i.amount) || 0), 0);
    const hardwareCollections = dayIncome
      .filter((i) => i.category === 'Hardware income')
      .reduce((s, i) => s + (Number(i.amount) || 0), 0);
    const otherIncome = dayIncome
      .filter((i) => i.category === 'Other income')
      .reduce((s, i) => s + (Number(i.amount) || 0), 0);
    const totalDayExpenses = dayExpenses.reduce((s, e) => s + (Number(e.amount) || 0), 0);

    res.json({
      income: activeIncome.sort((a, b) => (b.entry_date || '').localeCompare(a.entry_date || '')),
      expenses: activeExpenses.sort((a, b) => (b.entry_date || '').localeCompare(a.entry_date || '')),
      dailySummary: {
        date: targetDate,
        windowCollections: Number(windowCollections.toFixed(2)),
        hardwareCollections: Number(hardwareCollections.toFixed(2)),
        otherIncome: Number(otherIncome.toFixed(2)),
        totalIncome: Number((windowCollections + hardwareCollections + otherIncome).toFixed(2)),
        totalExpenses: Number(totalDayExpenses.toFixed(2)),
        netCashMovement: Number((windowCollections + hardwareCollections + otherIncome - totalDayExpenses).toFixed(2)),
      },
    });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

hrFinanceRouter.post('/income', async (req: AuthedRequest, res) => {
  const schema = z.object({
    entry_date: z.string().trim().optional(),
    category: z.enum(['Window income', 'Hardware income', 'Other income']).default('Other income'),
    party_name: z.string().trim().optional().default(''),
    description: z.string().trim().min(1),
    amount: z.coerce.number().positive(),
    payment_method: z.string().trim().default('Cash'),
    reference_no: z.string().trim().optional().default(''),
    notes: z.string().trim().optional().default(''),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid income entry' });
    return;
  }
  try {
    const row = await db.withLock(async () =>
      db.insert('Income_Entries', {
        id: crypto.randomUUID(),
        entry_date: parsed.data.entry_date || todayISO(),
        category: parsed.data.category,
        source_type: 'MANUAL',
        source_id: '',
        reference_no: parsed.data.reference_no,
        party_name: parsed.data.party_name,
        description: parsed.data.description,
        amount: parsed.data.amount.toFixed(2),
        payment_method: parsed.data.payment_method,
        notes: parsed.data.notes,
        status: 'ACTIVE',
        created_by: req.user!.fullName,
        created_at: new Date().toISOString(),
      })
    );
    res.status(201).json({ entry: row });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

hrFinanceRouter.post('/expenses', async (req: AuthedRequest, res) => {
  const schema = z.object({
    entry_date: z.string().trim().optional(),
    entry_mode: z.enum(['SIMPLE', 'DETAILED']).default('SIMPLE'),
    category: z.string().trim().min(1),
    payee_name: z.string().trim().optional().default(''),
    description: z.string().trim().min(1),
    payment_method: z.string().trim().default('Cash'),
    reference_no: z.string().trim().optional().default(''),
    project_id: z.string().trim().optional().default(''),
    amount: z.coerce.number().positive(),
    notes: z.string().trim().optional().default(''),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid expense entry' });
    return;
  }
  try {
    const row = await db.withLock(async () =>
      db.insert('Expense_Entries', {
        id: crypto.randomUUID(),
        entry_date: parsed.data.entry_date || todayISO(),
        entry_mode: parsed.data.entry_mode,
        category: parsed.data.category,
        payee_name: parsed.data.payee_name,
        description: parsed.data.description,
        payment_method: parsed.data.payment_method,
        reference_no: parsed.data.reference_no,
        project_id: parsed.data.project_id,
        amount: parsed.data.amount.toFixed(2),
        notes: parsed.data.notes,
        is_inventory_purchase: 'false',
        status: 'ACTIVE',
        created_by: req.user!.fullName,
        created_at: new Date().toISOString(),
      })
    );
    res.status(201).json({ entry: row });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

// ---------- DASHBOARD & FINANCIAL REPORTS ----------
function dateMatchesPeriod(dateStr: string, period: string, refDate: string): boolean {
  if (!dateStr) return false;
  const d = dateStr.slice(0, 10);
  if (period === 'all') return true;
  if (period === 'daily') return d === refDate;
  if (period === 'monthly') return d.slice(0, 7) === refDate.slice(0, 7);
  if (period === 'yearly') return d.slice(0, 4) === refDate.slice(0, 4);
  return true;
}

hrFinanceRouter.get('/dashboard', async (req, res) => {
  try {
    const period = String(req.query.period || 'monthly'); // daily | monthly | yearly | all
    const refDate = String(req.query.date || todayISO());
    const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';

    const [batch, businessSettings] = await Promise.all([
      db.getMany(
        [
          'Projects',
          'Enquiries',
          'Window_Documents',
          'Hardware_Sales',
          'Hardware_Sale_Items',
          'Customer_Payments',
          'Inventory_Master',
          'Purchases',
          'Supplier_Payments',
          'Job_Material_Issues',
          'Wastage',
          'Payroll',
          'Expense_Entries',
          'Income_Entries',
          'Piecework_Records',
          'Customers',
        ] as const,
        { forceRefresh }
      ),
      db.getBusinessSettings(),
    ]);

    const projects = batch.Projects;
    const enquiries = batch.Enquiries;
    const windowDocs = batch.Window_Documents;
    const hardwareSales = batch.Hardware_Sales;
    const hardwareItems = batch.Hardware_Sale_Items;
    const payments = batch.Customer_Payments;
    const inventory = batch.Inventory_Master;
    const purchases = batch.Purchases;
    const supplierPayments = batch.Supplier_Payments;
    const issues = batch.Job_Material_Issues;
    const wastage = batch.Wastage;
    const payroll = batch.Payroll;
    const expenses = batch.Expense_Entries;
    const income = batch.Income_Entries;
    const piecework = batch.Piecework_Records;
    const customers = batch.Customers;

    const activeProjects = projects.filter((p) => p.status !== 'DELETED');
    const activeProjectIds = new Set(activeProjects.map((p) => p.id));
    const activeDocs = windowDocs.filter(
      (d) => d.doc_status !== 'CANCELLED' && (!d.project_id || activeProjectIds.has(d.project_id))
    );
    const activeHwSales = hardwareSales.filter((s) => s.status !== 'CANCELLED');
    const activeHwSaleIds = new Set(activeHwSales.map((s) => s.id));
    const activePayments = payments.filter((p) => {
      if (p.status === 'REVERSED') return false;
      if (p.source_type === 'WINDOW_PROJECT' && p.project_id && !activeProjectIds.has(p.project_id)) {
        return false;
      }
      if (p.source_type === 'HARDWARE_SALE' && p.hardware_sale_id && !activeHwSaleIds.has(p.hardware_sale_id)) {
        return false;
      }
      return true;
    });
    const activePaymentIds = new Set(activePayments.map((p) => p.id));
    const activePurchases = purchases.filter((p) => p.status !== 'CANCELLED');
    const activeSupPays = supplierPayments.filter((p) => p.status !== 'REVERSED');
    const activeExpenses = expenses.filter(
      (e) => e.status !== 'REVERSED' && (!e.project_id || activeProjectIds.has(e.project_id))
    );
    const activeIncome = income.filter((i) => {
      if (i.status === 'REVERSED') return false;
      if (i.source_type === 'CUSTOMER_PAYMENT' && i.source_id && !activePaymentIds.has(i.source_id)) {
        return false;
      }
      return true;
    });

    // A. Window & Project Sales — combines final B bills plus manually entered project bill amounts (no double-counting)
    const bBillsInPeriod = activeDocs.filter(
      (d) => d.doc_type === 'B' && dateMatchesPeriod(d.doc_date, period, refDate)
    );
    const eQuotesInPeriod = activeDocs.filter(
      (d) => (d.doc_type === 'E' || d.doc_type === 'E_REV') && dateMatchesPeriod(d.doc_date, period, refDate)
    );
    const feQuotesInPeriod = activeDocs.filter(
      (d) => d.doc_type === 'FE' && dateMatchesPeriod(d.doc_date, period, refDate)
    );

    const projectsWithBDoc = new Set(activeDocs.filter((d) => d.doc_type === 'B' && d.project_id).map((d) => d.project_id));
    const projectsWithEDoc = new Set(
      activeDocs.filter((d) => (d.doc_type === 'E' || d.doc_type === 'E_REV') && d.project_id).map((d) => d.project_id)
    );
    const projectsWithFEDoc = new Set(activeDocs.filter((d) => d.doc_type === 'FE' && d.project_id).map((d) => d.project_id));

    const manualBilledInPeriod = activeProjects.filter(
      (p) =>
        !projectsWithBDoc.has(p.id) &&
        Number(p.final_billed_amount || 0) > 0 &&
        dateMatchesPeriod(p.updated_at || p.created_at, period, refDate)
    );
    const manualQuotedInPeriod = activeProjects.filter(
      (p) =>
        !projectsWithEDoc.has(p.id) &&
        Number(p.quoted_amount || 0) > 0 &&
        dateMatchesPeriod(p.updated_at || p.created_at, period, refDate)
    );
    const manualApprovedInPeriod = activeProjects.filter(
      (p) =>
        !projectsWithFEDoc.has(p.id) &&
        Number(p.approved_amount || 0) > 0 &&
        dateMatchesPeriod(p.updated_at || p.created_at, period, refDate)
    );

    const manualBilledSum = manualBilledInPeriod.reduce((s, p) => s + (Number(p.final_billed_amount) || 0), 0);
    const windowSalesInclGst = bBillsInPeriod.reduce((s, d) => s + (Number(d.grand_total) || 0), 0) + manualBilledSum;
    const windowSalesExclGst = bBillsInPeriod.reduce((s, d) => s + (Number(d.taxable_value) || 0), 0) + manualBilledSum;
    const windowGstCollected = bBillsInPeriod.reduce(
      (s, d) => s + (Number(d.cgst) || 0) + (Number(d.sgst) || 0) + (Number(d.igst) || 0),
      0
    );

    // B. Hardware Sales — strictly from active Hardware_Sales invoices
    const hwInPeriod = activeHwSales.filter((s) => dateMatchesPeriod(s.sale_date, period, refDate));
    const hardwareSalesInclGst = hwInPeriod.reduce((s, h) => s + (Number(h.grand_total) || 0), 0);
    const hardwareSalesExclGst = hwInPeriod.reduce((s, h) => s + (Number(h.taxable_amount) || 0), 0);
    const hardwareGstCollected = hwInPeriod.reduce(
      (s, h) => s + (Number(h.cgst) || 0) + (Number(h.sgst) || 0) + (Number(h.igst) || 0),
      0
    );

    // 4 stages of window project value (active pipeline / period)
    const quotedValue =
      eQuotesInPeriod.reduce((s, d) => s + (Number(d.grand_total) || 0), 0) +
      manualQuotedInPeriod.reduce((s, p) => s + (Number(p.quoted_amount) || 0), 0);
    const approvedValue =
      feQuotesInPeriod.reduce((s, d) => s + (Number(d.grand_total) || 0), 0) +
      manualApprovedInPeriod.reduce((s, p) => s + (Number(p.approved_amount) || 0), 0);
    const finalBilledValue = windowSalesInclGst;
    const windowCollectionsInPeriod = activePayments
      .filter((p) => p.source_type === 'WINDOW_PROJECT' && dateMatchesPeriod(p.payment_date, period, refDate))
      .reduce((s, p) => s + (Number(p.amount) || 0), 0);
    const hardwareCollectionsInPeriod = activePayments
      .filter((p) => p.source_type === 'HARDWARE_SALE' && dateMatchesPeriod(p.payment_date, period, refDate))
      .reduce((s, p) => s + (Number(p.amount) || 0), 0);
    const otherIncomeInPeriod = activeIncome
      .filter((i) => i.source_type === 'MANUAL' && dateMatchesPeriod(i.entry_date, period, refDate))
      .reduce((s, i) => s + (Number(i.amount) || 0), 0);

    // Monthly & Yearly sales benchmarks (excl. GST for revenue discipline)
    const currentMonth = refDate.slice(0, 7);
    const currentYear = refDate.slice(0, 4);
    const monthlyWindowSales =
      activeDocs
        .filter((d) => d.doc_type === 'B' && (d.doc_date || '').startsWith(currentMonth))
        .reduce((s, d) => s + (Number(d.taxable_value) || 0), 0) +
      activeProjects
        .filter(
          (p) =>
            !projectsWithBDoc.has(p.id) &&
            Number(p.final_billed_amount || 0) > 0 &&
            (p.updated_at || p.created_at || '').startsWith(currentMonth)
        )
        .reduce((s, p) => s + (Number(p.final_billed_amount) || 0), 0);
    const monthlyHwSales = activeHwSales
      .filter((h) => (h.sale_date || '').startsWith(currentMonth))
      .reduce((s, h) => s + (Number(h.taxable_amount) || 0), 0);
    const yearlyWindowSales =
      activeDocs
        .filter((d) => d.doc_type === 'B' && (d.doc_date || '').startsWith(currentYear))
        .reduce((s, d) => s + (Number(d.taxable_value) || 0), 0) +
      activeProjects
        .filter(
          (p) =>
            !projectsWithBDoc.has(p.id) &&
            Number(p.final_billed_amount || 0) > 0 &&
            (p.updated_at || p.created_at || '').startsWith(currentYear)
        )
        .reduce((s, p) => s + (Number(p.final_billed_amount) || 0), 0);
    const yearlyHwSales = activeHwSales
      .filter((h) => (h.sale_date || '').startsWith(currentYear))
      .reduce((s, h) => s + (Number(h.taxable_amount) || 0), 0);

    // Outstanding balances (always cumulative across all open bills)
    const windowOutstanding = activeProjects.reduce((s, p) => {
      const due = Math.max(0, (Number(p.final_billed_amount) || 0) - (Number(p.collected_amount) || 0));
      return s + due;
    }, 0);
    const hardwareOutstanding = activeHwSales.reduce((s, h) => s + Math.max(0, Number(h.outstanding_amount) || 0), 0);
    const totalCustomerOutstanding = windowOutstanding + hardwareOutstanding;

    const totalSupplierPurchasesAll = activePurchases.reduce((s, p) => s + (Number(p.total_amount) || 0), 0);
    const totalSupplierPaidAll = activeSupPays.reduce((s, p) => s + (Number(p.amount) || 0), 0);
    const supplierOutstanding = Math.max(0, totalSupplierPurchasesAll - totalSupplierPaidAll);

    // Costs & Expenses in period
    const materialPurchaseCosts = activePurchases
      .filter((p) => dateMatchesPeriod(p.purchase_date, period, refDate))
      .reduce((s, p) => s + (Number(p.subtotal) || 0), 0);

    const payrollWagesInPeriod = payroll
      .filter((p) => dateMatchesPeriod(p.payment_date || p.period_end, period, refDate))
      .reduce((s, p) => s + (Number(p.gross_earnings) || 0), 0);

    const operatingExpensesInPeriod = activeExpenses
      .filter(
        (e) =>
          e.category !== 'Employee wages' &&
          e.is_inventory_purchase !== 'true' &&
          dateMatchesPeriod(e.entry_date, period, refDate)
      )
      .reduce((s, e) => s + (Number(e.amount) || 0), 0);

    // Consumed material cost (project material consumed + wasted + hardware COGS)
    const projectMaterialCost = issues
      .filter((i) => i.status !== 'CANCELLED' && dateMatchesPeriod(i.issue_date, period, refDate))
      .reduce((s, i) => {
        const qtyUsed = (Number(i.consumed_qty) || 0) + (Number(i.wasted_qty) || 0) || Number(i.issued_qty) || 0;
        return s + qtyUsed * (Number(i.unit_cost_snapshot) || 0);
      }, 0);

    const hwSaleIdsInPeriod = new Set(hwInPeriod.map((h) => h.id));
    const hardwareCogs = hardwareItems
      .filter((it) => hwSaleIdsInPeriod.has(it.sale_id))
      .reduce((s, it) => s + (Number(it.qty) || 0) * (Number(it.cost_snapshot) || 0), 0);

    const totalRevenueExclGst = windowSalesExclGst + hardwareSalesExclGst;
    const totalMaterialConsumedCost = projectMaterialCost + hardwareCogs;
    const estimatedGrossProfit = totalRevenueExclGst - totalMaterialConsumedCost;
    const estimatedNetProfit = estimatedGrossProfit - payrollWagesInPeriod - operatingExpensesInPeriod;

    // Enabled workflow stage counts strictly matching Settings -> Workflow Stages
    const enabledStages = (businessSettings.projectStages || [])
      .filter((st) => st.active)
      .sort((a, b) => a.order - b.order);
    const stageCounts = enabledStages.map((st) => ({
      id: st.id,
      name: st.name,
      order: st.order,
      count: activeProjects.filter((p) => p.stage === st.name).length,
    }));

    // Operational pipeline counts
    const operational = {
      newEnquiries: enquiries.filter((e) => e.status !== 'DELETED' && e.confirmation_status === 'Pending Review').length,
      awaitingConfirmation: activeProjects.filter((p) =>
        ['New Enquiry', 'Rough Estimate Given', 'Customer Interested'].includes(p.stage)
      ).length,
      measurementsPending: activeProjects.filter((p) =>
        ['Customer Confirmed', 'Measurement Pending', 'Measurement Scheduled'].includes(p.stage)
      ).length,
      quotationsAwaitingApproval: activeProjects.filter((p) =>
        ['First Quotation Sent', 'Revision Requested', 'Revised Quotation Sent'].includes(p.stage)
      ).length,
      advancesPending: activeProjects.filter((p) => p.stage === 'Final Quotation Approved').length,
      fabricationInProgress: activeProjects.filter((p) =>
        ['Material Procurement', 'Material Issued', 'Fabrication in Progress'].includes(p.stage)
      ).length,
      installationPending: activeProjects.filter((p) =>
        ['Fabrication Completed', 'Quality Checking', 'Ready for Installation', 'Installation Scheduled'].includes(p.stage)
      ).length,
      finalBillsPending: activeProjects.filter((p) => p.stage === 'Installation Completed').length,
      outstandingPaymentsCount:
        activeProjects.filter((p) => Number(p.final_billed_amount || 0) - Number(p.collected_amount || 0) > 0.01).length +
        activeHwSales.filter((h) => Number(h.outstanding_amount || 0) > 0.01).length,
      stageCounts,
    };

    // Inventory snapshot
    const activeInventory = inventory.filter((i) => i.active !== 'false');
    const lowStockItems = activeInventory.filter(
      (i) => Number(i.available_stock || 0) > 0 && Number(i.available_stock || 0) <= Number(i.minimum_stock || 0)
    );
    const outOfStockItems = activeInventory.filter((i) => Number(i.available_stock || 0) <= 0);
    const totalStockQty = activeInventory.reduce((s, i) => s + (Number(i.available_stock) || 0), 0);
    const inventoryPurchaseValue = activeInventory.reduce(
      (s, i) => s + (Number(i.available_stock) || 0) * (Number(i.cost_price) || 0),
      0
    );
    const monthlyWastage = wastage
      .filter((w) => (w.wastage_date || '').startsWith(currentMonth))
      .reduce((s, w) => s + (Number(w.estimated_cost) || 0), 0);

    // 6-month trend for charts
    const monthlySeries: Array<{ month: string; windowSales: number; hardwareSales: number; collections: number; expenses: number }> = [];
    const base = new Date(refDate + 'T00:00:00');
    for (let i = 5; i >= 0; i--) {
      const dt = new Date(base.getFullYear(), base.getMonth() - i, 1);
      const ym = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
      const label = dt.toLocaleString('en-IN', { month: 'short', year: '2-digit' });
      const wVal = activeDocs
        .filter((d) => d.doc_type === 'B' && (d.doc_date || '').startsWith(ym))
        .reduce((s, d) => s + (Number(d.taxable_value) || 0), 0);
      const hVal = activeHwSales
        .filter((h) => (h.sale_date || '').startsWith(ym))
        .reduce((s, h) => s + (Number(h.taxable_amount) || 0), 0);
      const cVal = activePayments
        .filter((p) => (p.payment_date || '').startsWith(ym))
        .reduce((s, p) => s + (Number(p.amount) || 0), 0);
      const eVal = activeExpenses
        .filter((e) => (e.entry_date || '').startsWith(ym))
        .reduce((s, e) => s + (Number(e.amount) || 0), 0);
      monthlySeries.push({
        month: label,
        windowSales: Number(wVal.toFixed(2)),
        hardwareSales: Number(hVal.toFixed(2)),
        collections: Number(cVal.toFixed(2)),
        expenses: Number(eVal.toFixed(2)),
      });
    }

    // Project-wise estimated profitability for Reports
    const custMap = new Map(customers.map((c) => [c.id, c.name]));
    const projectProfitability = activeProjects.map((p) => {
      const pBills = activeDocs.filter((d) => d.project_id === p.id && d.doc_type === 'B');
      const salesExclGst = pBills.reduce((s, b) => s + (Number(b.taxable_value) || 0), 0);
      const pIssues = issues.filter((i) => i.project_id === p.id && i.status !== 'CANCELLED');
      const matCost = pIssues.reduce((s, i) => {
        const qty = (Number(i.consumed_qty) || 0) + (Number(i.wasted_qty) || 0) || Number(i.issued_qty) || 0;
        return s + qty * (Number(i.unit_cost_snapshot) || 0);
      }, 0);
      const directLabour = piecework
        .filter((pw) => pw.project_id === p.id)
        .reduce((s, pw) => s + (Number(pw.amount) || 0), 0);
      const otherProjCost = activeExpenses
        .filter((e) => e.project_id === p.id)
        .reduce((s, e) => s + (Number(e.amount) || 0), 0);
      const missingCostData = pIssues.length === 0 || pIssues.some((i) => Number(i.unit_cost_snapshot || 0) <= 0);
      return {
        project_id: p.id,
        project_ref: p.project_ref,
        title: p.title,
        customer_name: custMap.get(p.customer_id) || 'Unknown',
        stage: p.stage,
        sales_excl_gst: Number(salesExclGst.toFixed(2)),
        material_cost: Number(matCost.toFixed(2)),
        direct_labour: Number(directLabour.toFixed(2)),
        other_project_costs: Number(otherProjCost.toFixed(2)),
        estimated_profit: Number((salesExclGst - matCost - directLabour - otherProjCost).toFixed(2)),
        cost_status: salesExclGst === 0 ? 'Unbilled' : missingCostData ? 'Estimated (Incomplete Cost Data)' : 'Calculated',
      };
    });

    res.json({
      period,
      refDate,
      salesSummary: {
        windowSalesExclGst: Number(windowSalesExclGst.toFixed(2)),
        windowSalesInclGst: Number(windowSalesInclGst.toFixed(2)),
        hardwareSalesExclGst: Number(hardwareSalesExclGst.toFixed(2)),
        hardwareSalesInclGst: Number(hardwareSalesInclGst.toFixed(2)),
        combinedSalesExclGst: Number(totalRevenueExclGst.toFixed(2)),
        combinedSalesInclGst: Number((windowSalesInclGst + hardwareSalesInclGst).toFixed(2)),
        gstCollected: Number((windowGstCollected + hardwareGstCollected).toFixed(2)),
        monthlySales: Number((monthlyWindowSales + monthlyHwSales).toFixed(2)),
        yearlySales: Number((yearlyWindowSales + yearlyHwSales).toFixed(2)),
        quotedValue: Number(quotedValue.toFixed(2)),
        approvedValue: Number(approvedValue.toFixed(2)),
        finalBilledValue: Number(finalBilledValue.toFixed(2)),
        finalBillsCount: bBillsInPeriod.length,
        windowCollections: Number(windowCollectionsInPeriod.toFixed(2)),
        hardwareCollections: Number(hardwareCollectionsInPeriod.toFixed(2)),
        totalCustomerCollections: Number((windowCollectionsInPeriod + hardwareCollectionsInPeriod).toFixed(2)),
        outstandingCustomerBalances: Number(totalCustomerOutstanding.toFixed(2)),
        windowOutstanding: Number(windowOutstanding.toFixed(2)),
        hardwareOutstanding: Number(hardwareOutstanding.toFixed(2)),
      },
      financialSummary: {
        totalCustomerCollections: Number((windowCollectionsInPeriod + hardwareCollectionsInPeriod).toFixed(2)),
        otherIncome: Number(otherIncomeInPeriod.toFixed(2)),
        materialPurchaseCosts: Number(materialPurchaseCosts.toFixed(2)),
        materialConsumedCost: Number(totalMaterialConsumedCost.toFixed(2)),
        employeeWages: Number(payrollWagesInPeriod.toFixed(2)),
        operatingExpenses: Number(operatingExpensesInPeriod.toFixed(2)),
        supplierOutstanding: Number(supplierOutstanding.toFixed(2)),
        customerOutstanding: Number(totalCustomerOutstanding.toFixed(2)),
        estimatedGrossProfit: Number(estimatedGrossProfit.toFixed(2)),
        estimatedNetProfit: Number(estimatedNetProfit.toFixed(2)),
        costDataComplete: activeInventory.every((i) => Number(i.cost_price || 0) > 0),
      },
      operational,
      inventorySummary: {
        totalProducts: activeInventory.length,
        lowStockCount: lowStockItems.length,
        outOfStockCount: outOfStockItems.length,
        totalStockQty: Number(totalStockQty.toFixed(2)),
        inventoryPurchaseValue: Number(inventoryPurchaseValue.toFixed(2)),
        monthlyWastageCost: Number(monthlyWastage.toFixed(2)),
        recentIssues: issues.slice(0, 6),
        lowStockItems: lowStockItems.slice(0, 8),
      },
      monthlySeries,
      projectProfitability,
    });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

// ---------- SETTINGS, USERS, GOOGLE SHEETS SETUP & AUDIT LOG ----------
function resolvePublicEnvOrigin(): string {
  const candidates = [
    process.env.PUBLIC_APP_URL,
    process.env.VERCEL_PROJECT_PRODUCTION_URL
      ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
      : '',
    process.env.URL,
  ];
  for (const raw of candidates) {
    const trimmed = String(raw || '').trim().replace(/\/+$/, '');
    if (!trimmed) continue;
    try {
      const parsed = new URL(/^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
      const host = parsed.hostname.toLowerCase();
      if (
        host === 'localhost' ||
        host === '127.0.0.1' ||
        host === '0.0.0.0' ||
        /^ais-(dev|pre)-/.test(host) ||
        host.endsWith('aistudio.google.com')
      ) {
        continue;
      }
      return parsed.origin;
    } catch {
      continue;
    }
  }
  return '';
}

hrFinanceRouter.get('/settings', async (_req, res) => {
  try {
    const [settings, dbStatus, sequences] = await Promise.all([
      db.getBusinessSettings(),
      db.getStatus(false),
      db.getAll('Sequence_Counters'),
    ]);
    const effectivePublicUrl = (settings.publicAppUrl || '').trim() || resolvePublicEnvOrigin();
    res.json({
      settings: {
        ...settings,
        publicAppUrl: effectivePublicUrl,
      },
      dbStatus,
      sequences,
    });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

hrFinanceRouter.put('/settings', requireRole('OWNER'), async (req: AuthedRequest, res) => {
  try {
    const updated = await db.withLock(async () => {
      const current = await db.getBusinessSettings();
      const next = { ...current, ...req.body };
      if (typeof next.spreadsheetIdOverride === 'string' && next.spreadsheetIdOverride !== current.spreadsheetIdOverride) {
        db.setRuntimeSpreadsheetId(next.spreadsheetIdOverride);
      }
      await db.saveBusinessSettings(next, req.user!.fullName);
      await db.writeAudit({
        actorId: req.user!.id,
        actorName: req.user!.fullName,
        actorRole: req.user!.role,
        action: 'UPDATE_SETTINGS',
        entityType: 'Settings',
        entityId: 'business_settings',
        summary: 'Updated business settings & configuration',
      });
      return next;
    });
    res.json({ settings: updated });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

hrFinanceRouter.put('/settings/sequences/:seqKey', requireRole('OWNER'), async (req: AuthedRequest, res) => {
  try {
    const { prefix, current_value, padding } = req.body || {};
    const updated = await db.withLock(async () => {
      const all = await db.getAll('Sequence_Counters');
      const existing = all.find((s) => s.seq_key === req.params.seqKey);
      const now = new Date().toISOString();
      if (existing) {
        return db.updateById('Sequence_Counters', existing.id, {
          ...(prefix !== undefined ? { prefix: String(prefix) } : {}),
          ...(current_value !== undefined ? { current_value: String(current_value) } : {}),
          ...(padding !== undefined ? { padding: String(padding) } : {}),
          updated_at: now,
        });
      }
      return db.insert('Sequence_Counters', {
        id: `seq_${req.params.seqKey}`,
        seq_key: req.params.seqKey,
        prefix: String(prefix || req.params.seqKey),
        current_value: String(current_value || 0),
        padding: String(padding || 4),
        updated_at: now,
      });
    });
    res.json({ sequence: updated });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

hrFinanceRouter.post('/database/test', requireRole('OWNER'), async (req, res) => {
  try {
    if (typeof req.body?.spreadsheetId === 'string') {
      db.setRuntimeSpreadsheetId(req.body.spreadsheetId);
    }
    const status = await db.getStatus(true);
    res.json({ status });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

hrFinanceRouter.post('/database/initialize', requireRole('OWNER'), async (req: AuthedRequest, res) => {
  try {
    if (typeof req.body?.spreadsheetId === 'string' && req.body.spreadsheetId.trim()) {
      db.setRuntimeSpreadsheetId(req.body.spreadsheetId.trim());
    }
    const result = await db.initializeSchema();
    await db.writeAudit({
      actorId: req.user!.id,
      actorName: req.user!.fullName,
      actorRole: req.user!.role,
      action: 'INITIALIZE_SHEETS_SCHEMA',
      entityType: 'Database',
      entityId: 'google_sheets',
      summary: `Created ${result.createdTabs.length} tabs, validated ${result.updatedHeaders.length} headers`,
    });
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

hrFinanceRouter.get('/database/backup', requireRole('OWNER'), async (_req, res) => {
  try {
    const data = await db.exportFullBackup();
    res.json({ exportedAt: new Date().toISOString(), sheets: data });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

hrFinanceRouter.get('/audit-log', requireRole('OWNER'), async (_req, res) => {
  try {
    const rows = await db.getAll('Audit_Log');
    res.json({
      logs: rows.sort((a, b) => (b.timestamp || '').localeCompare(a.timestamp || '')).slice(0, 200),
    });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

// User management (Owner can create Staff / Operator logins)
hrFinanceRouter.get('/users', requireRole('OWNER'), async (_req, res) => {
  try {
    const users = await listStoredUsers();
    res.json({
      users: users.map(({ passwordHash: _omit, ...safeUser }) => safeUser),
    });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

hrFinanceRouter.post('/users', requireRole('OWNER'), async (req: AuthedRequest, res) => {
  const schema = z.object({
    username: z.string().trim().min(3).max(40),
    fullName: z.string().trim().min(1),
    role: z.enum(['OWNER', 'STAFF']),
    password: z.string().min(4, 'Password must be at least 4 characters'),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid user data' });
    return;
  }
  try {
    const user = await db.withLock(async () => {
      const existing = await listStoredUsers();
      const uname = parsed.data.username.trim();
      if (existing.some((u) => u.username.toLowerCase() === uname.toLowerCase())) {
        throw new Error(`Username "${uname}" already exists.`);
      }
      const passwordHash = await bcrypt.hash(parsed.data.password, 10);
      const record = {
        id: crypto.randomUUID(),
        username: uname,
        fullName: parsed.data.fullName,
        role: parsed.data.role,
        active: true,
        createdAt: new Date().toISOString(),
        passwordHash,
      };
      await saveStoredUser(record, req.user!.fullName);
      await db.writeAudit({
        actorId: req.user!.id,
        actorName: req.user!.fullName,
        actorRole: req.user!.role,
        action: 'CREATE_USER',
        entityType: 'Auth',
        entityId: record.id,
        summary: `Created ${record.role} account (${record.username})`,
      });
      const { passwordHash: _omit, ...safeUser } = record;
      return safeUser;
    });
    res.status(201).json({ user });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

hrFinanceRouter.delete('/users/:id', requireRole('OWNER'), async (req: AuthedRequest, res) => {
  try {
    await db.withLock(async () => {
      const users = await listStoredUsers();
      const target = users.find((u) => u.id === req.params.id);
      if (!target) throw new Error('User account not found');
      const remainingOwners = users.filter((u) => u.id !== target.id && u.role === 'OWNER' && u.active);
      if (target.role === 'OWNER' && remainingOwners.length === 0) {
        throw new Error('Cannot remove the last active Owner account.');
      }
      const rows = await db.getAll('Settings');
      const key = `erp_user:${target.username.toLowerCase()}`;
      const matchRow = rows.find((r) => r.key === key || r.id === `usr_${target.id}`);
      if (matchRow) {
        await db.deleteById('Settings', matchRow.id);
      }
      await db.writeAudit({
        actorId: req.user!.id,
        actorName: req.user!.fullName,
        actorRole: req.user!.role,
        action: 'DELETE_USER',
        entityType: 'Auth',
        entityId: target.id,
        summary: `Removed ${target.role} account (${target.username})`,
      });
    });
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

// ---------- FULL EDIT & DELETE ROUTES (SUPPLIERS, PURCHASES, EMPLOYEES, PIECEWORK, PAYROLL, INCOME, EXPENSES) ----------
hrFinanceRouter.put('/suppliers/:id', async (req: AuthedRequest, res) => {
  const schema = z.object({
    supplier_name: z.string().trim().min(1),
    contact_person: z.string().trim().optional().default(''),
    mobile: z.string().trim().optional().default(''),
    address: z.string().trim().optional().default(''),
    gstin: z.string().trim().optional().default(''),
    products_supplied: z.string().trim().optional().default(''),
    notes: z.string().trim().optional().default(''),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid supplier data' });
    return;
  }
  try {
    const updated = await db.withLock(async () => {
      const cur = await db.getById('Suppliers', req.params.id);
      if (!cur) throw new Error('Supplier not found');
      return db.updateById('Suppliers', cur.id, {
        ...parsed.data,
        gstin: parsed.data.gstin.toUpperCase(),
        updated_at: new Date().toISOString(),
      });
    });
    res.json({ supplier: updated });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

hrFinanceRouter.delete('/suppliers/:id', async (req: AuthedRequest, res) => {
  try {
    await db.withLock(async () => {
      const cur = await db.getById('Suppliers', req.params.id);
      if (!cur) throw new Error('Supplier not found');
      await db.deleteById('Suppliers', cur.id);
    });
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

hrFinanceRouter.put('/purchases/:id', async (req: AuthedRequest, res) => {
  const schema = z.object({
    invoice_no: z.string().trim().optional(),
    purchase_date: z.string().trim().optional(),
    gst_amount: z.coerce.number().min(0).optional(),
    total_amount: z.coerce.number().min(0).optional(),
    payment_method: z.string().trim().optional(),
    notes: z.string().trim().optional(),
    items: z
      .array(
        z.object({
          description: z.string().trim().min(1),
          amount: z.coerce.number().positive(),
        })
      )
      .optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid purchase update' });
    return;
  }
  try {
    const updated = await db.withLock(async () => {
      const cur = await db.getById('Purchases', req.params.id);
      if (!cur) throw new Error('Purchase record not found');
      const d = parsed.data;
      const nextGst = d.gst_amount !== undefined ? d.gst_amount : Number(cur.gst_amount || 0);
      let nextItemsJson = cur.items_json;
      let nextSubtotal = Number(cur.subtotal || 0);
      let nextTotal = d.total_amount !== undefined ? d.total_amount : Number(cur.total_amount || 0);

      if (d.items && d.items.length > 0) {
        const mapped = d.items.map((it) => ({
          item_name: it.description,
          description: it.description,
          line_total: Number(it.amount.toFixed(2)),
        }));
        nextSubtotal = Number(mapped.reduce((s, it) => s + it.line_total, 0).toFixed(2));
        nextTotal = Number((nextSubtotal + nextGst).toFixed(2));
        nextItemsJson = JSON.stringify(mapped);
      } else if (d.total_amount !== undefined) {
        nextSubtotal = Math.max(0, Number((nextTotal - nextGst).toFixed(2)));
      }

      const paid = Number(cur.paid_amount || 0);
      const nextOut = Math.max(0, Number((nextTotal - paid).toFixed(2)));
      return db.updateById('Purchases', cur.id, {
        invoice_no: d.invoice_no !== undefined ? d.invoice_no : cur.invoice_no,
        purchase_date: d.purchase_date || cur.purchase_date,
        items_json: nextItemsJson,
        subtotal: nextSubtotal.toFixed(2),
        gst_amount: nextGst.toFixed(2),
        total_amount: nextTotal.toFixed(2),
        outstanding_amount: nextOut.toFixed(2),
        payment_method: d.payment_method || cur.payment_method,
        notes: d.notes !== undefined ? d.notes : cur.notes,
        updated_at: new Date().toISOString(),
      });
    });
    res.json({ purchase: updated });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

hrFinanceRouter.put('/supplier-payments/:id', async (req: AuthedRequest, res) => {
  const schema = z.object({
    payment_date: z.string().trim().optional(),
    amount: z.coerce.number().positive().optional(),
    payment_method: z.string().trim().min(1).optional(),
    reference_no: z.string().trim().optional(),
    notes: z.string().trim().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid supplier payment update' });
    return;
  }
  try {
    const updated = await db.withLock(async () => {
      const cur = await db.getById('Supplier_Payments', req.params.id);
      if (!cur) throw new Error('Supplier payment not found');
      const d = parsed.data;
      const next = await db.updateById('Supplier_Payments', cur.id, {
        payment_date: d.payment_date || cur.payment_date,
        amount: d.amount !== undefined ? d.amount.toFixed(2) : cur.amount,
        payment_method: d.payment_method || cur.payment_method,
        reference_no: d.reference_no !== undefined ? d.reference_no : cur.reference_no,
        notes: d.notes !== undefined ? d.notes : cur.notes,
      });
      if (cur.purchase_id) {
        const pur = await db.getById('Purchases', cur.purchase_id);
        if (pur) {
          const pays = (await db.getAll('Supplier_Payments')).filter(
            (p) => p.purchase_id === pur.id && p.status !== 'REVERSED'
          );
          const totalPaid = pays.reduce((s, p) => s + Number(p.amount || 0), 0);
          const totalAmt = Number(pur.total_amount || 0);
          await db.updateById('Purchases', pur.id, {
            paid_amount: totalPaid.toFixed(2),
            outstanding_amount: Math.max(0, Number((totalAmt - totalPaid).toFixed(2))).toFixed(2),
            updated_at: new Date().toISOString(),
          });
        }
      }
      return next;
    });
    res.json({ payment: updated });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

hrFinanceRouter.delete('/purchases/:id', async (req: AuthedRequest, res) => {
  try {
    await db.withLock(async () => {
      const cur = await db.getById('Purchases', req.params.id);
      if (!cur) throw new Error('Purchase record not found');
      await db.deleteById('Purchases', cur.id);
    });
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

hrFinanceRouter.delete('/supplier-payments/:id', async (req: AuthedRequest, res) => {
  try {
    await db.withLock(async () => {
      const cur = await db.getById('Supplier_Payments', req.params.id);
      if (!cur) throw new Error('Supplier payment not found');
      await db.deleteById('Supplier_Payments', cur.id);
      if (cur.purchase_id) {
        const pur = await db.getById('Purchases', cur.purchase_id);
        if (pur) {
          const pays = (await db.getAll('Supplier_Payments')).filter(
            (p) => p.purchase_id === pur.id && p.status !== 'REVERSED'
          );
          const totalPaid = pays.reduce((s, p) => s + Number(p.amount || 0), 0);
          const totalAmt = Number(pur.total_amount || 0);
          await db.updateById('Purchases', pur.id, {
            paid_amount: totalPaid.toFixed(2),
            outstanding_amount: Math.max(0, Number((totalAmt - totalPaid).toFixed(2))).toFixed(2),
            updated_at: new Date().toISOString(),
          });
        }
      }
    });
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

hrFinanceRouter.delete('/employees/:id', async (req: AuthedRequest, res) => {
  try {
    await db.withLock(async () => {
      const cur = await db.getById('Employees', req.params.id);
      if (!cur) throw new Error('Employee not found');
      await db.deleteById('Employees', cur.id);
    });
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

hrFinanceRouter.put('/piecework/:id', async (req: AuthedRequest, res) => {
  const schema = z.object({
    work_date: z.string().trim().optional(),
    description: z.string().trim().min(1),
    completed_sqft: z.coerce.number().positive(),
    rate_per_sqft: z.coerce.number().min(0),
    notes: z.string().trim().optional().default(''),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid piecework entry' });
    return;
  }
  try {
    const updated = await db.withLock(async () => {
      const cur = await db.getById('Piecework_Records', req.params.id);
      if (!cur) throw new Error('Piecework record not found');
      const d = parsed.data;
      const amt = Number((d.completed_sqft * d.rate_per_sqft).toFixed(2));
      return db.updateById('Piecework_Records', cur.id, {
        work_date: d.work_date || cur.work_date,
        description: d.description,
        completed_sqft: String(d.completed_sqft),
        rate_per_sqft: String(d.rate_per_sqft),
        amount: amt.toFixed(2),
        notes: d.notes,
      });
    });
    res.json({ record: updated });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

hrFinanceRouter.delete('/piecework/:id', async (req: AuthedRequest, res) => {
  try {
    await db.withLock(async () => {
      const cur = await db.getById('Piecework_Records', req.params.id);
      if (!cur) throw new Error('Piecework record not found');
      await db.deleteById('Piecework_Records', cur.id);
    });
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

hrFinanceRouter.delete('/payroll/:id', async (req: AuthedRequest, res) => {
  try {
    await db.withLock(async () => {
      const cur = await db.getById('Payroll', req.params.id);
      if (!cur) throw new Error('Payroll record not found');
      await db.deleteById('Payroll', cur.id);
    });
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

hrFinanceRouter.put('/income/:id', async (req: AuthedRequest, res) => {
  const schema = z.object({
    entry_date: z.string().trim().optional(),
    category: z.string().trim().min(1),
    party_name: z.string().trim().optional().default(''),
    description: z.string().trim().min(1),
    amount: z.coerce.number().positive(),
    payment_method: z.string().trim().optional().default('Cash'),
    reference_no: z.string().trim().optional().default(''),
    notes: z.string().trim().optional().default(''),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid income update' });
    return;
  }
  try {
    const updated = await db.withLock(async () => {
      const cur = await db.getById('Income_Entries', req.params.id);
      if (!cur) throw new Error('Income entry not found');
      const d = parsed.data;
      return db.updateById('Income_Entries', cur.id, {
        entry_date: d.entry_date || cur.entry_date,
        category: d.category,
        party_name: d.party_name,
        description: d.description,
        amount: d.amount.toFixed(2),
        payment_method: d.payment_method,
        reference_no: d.reference_no,
        notes: d.notes,
      });
    });
    res.json({ entry: updated });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

hrFinanceRouter.delete('/income/:id', async (req: AuthedRequest, res) => {
  try {
    await db.withLock(async () => {
      const cur = await db.getById('Income_Entries', req.params.id);
      if (!cur) throw new Error('Income entry not found');
      await db.deleteById('Income_Entries', cur.id);

      const now = new Date().toISOString();

      // Cascade deletion if this income entry came from a linked Customer Payment
      if (cur.source_type === 'CUSTOMER_PAYMENT' && cur.source_id) {
        const pay = await db.getById('Customer_Payments', cur.source_id);
        if (pay) {
          await db.deleteById('Customer_Payments', pay.id);

          if (pay.source_type === 'HARDWARE_SALE' && pay.hardware_sale_id) {
            const sale = await db.getById('Hardware_Sales', pay.hardware_sale_id);
            if (sale) {
              const allPayments = await db.getAll('Customer_Payments');
              const remainingPays = allPayments.filter(
                (p) => p.hardware_sale_id === sale.id && p.status !== 'REVERSED'
              );
              const grandTotal = Number(sale.grand_total || 0);
              const deletedAmt = Number(pay.amount || 0);
              const isFullInitialCashSale =
                remainingPays.length === 0 &&
                (pay.idempotency_key === `hs_init_${sale.id}` || deletedAmt >= grandTotal - 0.01);

              if (isFullInitialCashSale) {
                const allSaleItems = await db.getAll('Hardware_Sale_Items');
                const items = allSaleItems.filter((i) => i.sale_id === sale.id);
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
                await db.deleteById('Hardware_Sales', sale.id);
              } else {
                const nextPaid = remainingPays.reduce((s, p) => s + (Number(p.amount) || 0), 0);
                const nextOutstanding = Math.max(0, Number((grandTotal - nextPaid).toFixed(2)));
                const nextPaymentStatus =
                  nextOutstanding <= 0.01
                    ? 'Fully Paid'
                    : nextPaid > 0.01
                    ? 'Partially Paid'
                    : 'Credit Sale';
                await db.updateById('Hardware_Sales', sale.id, {
                  paid_amount: nextPaid.toFixed(2),
                  outstanding_amount: nextOutstanding.toFixed(2),
                  payment_status: nextPaymentStatus,
                  updated_at: now,
                });
              }
            }
          } else if (pay.source_type === 'WINDOW_PROJECT' && pay.project_id) {
            const proj = await db.getById('Projects', pay.project_id);
            if (proj) {
              const allPayments = await db.getAll('Customer_Payments');
              const remainingPaid = allPayments
                .filter((p) => p.project_id === proj.id && p.status !== 'REVERSED')
                .reduce((s, p) => s + (Number(p.amount) || 0), 0);
              const billed = Number(proj.final_billed_amount || 0);
              const nextDue = Math.max(0, Number((billed - remainingPaid).toFixed(2)));
              await db.updateById('Projects', proj.id, {
                collected_amount: remainingPaid.toFixed(2),
                outstanding_amount: nextDue.toFixed(2),
                updated_at: now,
              });
            }
          }
        }
      }

      await db.writeAudit({
        actorId: req.user!.id,
        actorName: req.user!.fullName,
        actorRole: req.user!.role,
        action: 'DELETE_INCOME_ENTRY',
        entityType: 'Income_Entries',
        entityId: cur.id,
        summary: `Deleted income entry "${cur.description || cur.category}" (₹${cur.amount || '0'}) and synced linked records`,
      });
    });
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

hrFinanceRouter.put('/expenses/:id', async (req: AuthedRequest, res) => {
  const schema = z.object({
    entry_date: z.string().trim().optional(),
    category: z.string().trim().min(1),
    payee_name: z.string().trim().optional().default(''),
    description: z.string().trim().min(1),
    amount: z.coerce.number().positive(),
    payment_method: z.string().trim().optional().default('Cash'),
    reference_no: z.string().trim().optional().default(''),
    notes: z.string().trim().optional().default(''),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid expense update' });
    return;
  }
  try {
    const updated = await db.withLock(async () => {
      const cur = await db.getById('Expense_Entries', req.params.id);
      if (!cur) throw new Error('Expense entry not found');
      const d = parsed.data;
      return db.updateById('Expense_Entries', cur.id, {
        entry_date: d.entry_date || cur.entry_date,
        category: d.category,
        payee_name: d.payee_name,
        description: d.description,
        amount: d.amount.toFixed(2),
        payment_method: d.payment_method,
        reference_no: d.reference_no,
        notes: d.notes,
      });
    });
    res.json({ entry: updated });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

hrFinanceRouter.delete('/expenses/:id', async (req: AuthedRequest, res) => {
  try {
    await db.withLock(async () => {
      const cur = await db.getById('Expense_Entries', req.params.id);
      if (!cur) throw new Error('Expense entry not found');
      await db.deleteById('Expense_Entries', cur.id);
    });
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

// ---------- CUSTOM OPERATING EXPENSE CATEGORIES ----------
hrFinanceRouter.post('/expense-categories', async (req: AuthedRequest, res) => {
  const schema = z.object({
    name: z.string().trim().min(2, 'Category name must be at least 2 characters').max(60),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid category name' });
    return;
  }
  try {
    const categories = await db.withLock(async () => {
      const current = await db.getBusinessSettings();
      const existing = Array.isArray(current.expenseCategories) && current.expenseCategories.length > 0
        ? [...current.expenseCategories]
        : [];
      const newName = parsed.data.name;
      if (existing.some((c) => c.toLowerCase() === newName.toLowerCase())) {
        throw new Error(`Category "${newName}" already exists.`);
      }
      const nextList = [...existing, newName];
      await db.saveBusinessSettings({ ...current, expenseCategories: nextList }, req.user!.fullName);
      await db.writeAudit({
        actorId: req.user!.id,
        actorName: req.user!.fullName,
        actorRole: req.user!.role,
        action: 'ADD_EXPENSE_CATEGORY',
        entityType: 'Settings',
        entityId: 'expense_categories',
        summary: `Added operating expense category "${newName}"`,
      });
      return nextList;
    });
    res.status(201).json({ expenseCategories: categories });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

hrFinanceRouter.delete('/expense-categories/:name', async (req: AuthedRequest, res) => {
  const target = decodeURIComponent(req.params.name || '').trim();
  if (!target) {
    res.status(400).json({ error: 'Category name is required' });
    return;
  }
  try {
    const categories = await db.withLock(async () => {
      const current = await db.getBusinessSettings();
      const existing = Array.isArray(current.expenseCategories) ? current.expenseCategories : [];
      const nextList = existing.filter((c) => c.toLowerCase() !== target.toLowerCase());
      if (nextList.length === 0) {
        throw new Error('At least one expense category must remain.');
      }
      await db.saveBusinessSettings({ ...current, expenseCategories: nextList }, req.user!.fullName);
      return nextList;
    });
    res.json({ expenseCategories: categories });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

// ---------- FINANCIAL ACCOUNTS & ASSETS REGISTER ----------
const financialAccountSchema = z.object({
  account_code: z.string().trim().max(30).optional().default(''),
  account_name: z.string().trim().min(2, 'Account or asset name is required').max(100),
  account_type: z.enum(['ASSET', 'LIABILITY', 'EQUITY']),
  sub_type: z.string().trim().min(1, 'Sub-category is required').max(60),
  opening_balance: z.coerce.number().min(0, 'Amount must be 0 or greater').default(0),
  current_balance: z.coerce.number().min(0, 'Amount must be 0 or greater').optional(),
  as_of_date: z.string().trim().optional(),
  purchase_date: z.string().trim().optional().default(''),
  depreciation_rate: z.coerce.number().min(0).max(100).optional().default(0),
  notes: z.string().trim().max(300).optional().default(''),
});

hrFinanceRouter.get('/financial-accounts', async (_req, res) => {
  try {
    const rows = await db.getAll('Financial_Accounts');
    const active = rows
      .filter((r) => r.active !== 'false')
      .sort((a, b) => (a.account_type || '').localeCompare(b.account_type || '') || (a.account_name || '').localeCompare(b.account_name || ''));
    res.json({ accounts: active });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

hrFinanceRouter.post('/financial-accounts', async (req: AuthedRequest, res) => {
  const parsed = financialAccountSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid account details' });
    return;
  }
  try {
    const account = await db.withLock(async () => {
      const d = parsed.data;
      const now = new Date().toISOString();
      const prefix = d.account_type === 'ASSET' ? 'AST' : d.account_type === 'LIABILITY' ? 'LIA' : 'EQT';
      const code = d.account_code || (await db.nextSequence(prefix, prefix, 3));
      const bal = d.current_balance !== undefined ? d.current_balance : d.opening_balance;
      const row = await db.insert('Financial_Accounts', {
        id: crypto.randomUUID(),
        account_code: code,
        account_name: d.account_name,
        account_type: d.account_type,
        sub_type: d.sub_type,
        opening_balance: d.opening_balance.toFixed(2),
        current_balance: bal.toFixed(2),
        as_of_date: d.as_of_date || todayISO(),
        purchase_date: d.purchase_date || '',
        depreciation_rate: String(d.depreciation_rate || 0),
        notes: d.notes,
        active: 'true',
        created_at: now,
        updated_at: now,
      });
      await db.writeAudit({
        actorId: req.user!.id,
        actorName: req.user!.fullName,
        actorRole: req.user!.role,
        action: 'CREATE_FINANCIAL_ACCOUNT',
        entityType: 'Financial_Account',
        entityId: row.id,
        summary: `Added ${d.account_type} account "${d.account_name}" (${d.sub_type}) — ₹${bal.toFixed(2)}`,
      });
      return row;
    });
    res.status(201).json({ account });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

hrFinanceRouter.put('/financial-accounts/:id', async (req: AuthedRequest, res) => {
  const parsed = financialAccountSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid account details' });
    return;
  }
  try {
    const account = await db.withLock(async () => {
      const cur = await db.getById('Financial_Accounts', req.params.id);
      if (!cur) throw new Error('Account not found');
      const d = parsed.data;
      const bal = d.current_balance !== undefined ? d.current_balance : d.opening_balance;
      return db.updateById('Financial_Accounts', cur.id, {
        account_code: d.account_code || cur.account_code,
        account_name: d.account_name,
        account_type: d.account_type,
        sub_type: d.sub_type,
        opening_balance: d.opening_balance.toFixed(2),
        current_balance: bal.toFixed(2),
        as_of_date: d.as_of_date || cur.as_of_date || todayISO(),
        purchase_date: d.purchase_date || '',
        depreciation_rate: String(d.depreciation_rate || 0),
        notes: d.notes,
        updated_at: new Date().toISOString(),
      });
    });
    res.json({ account });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

hrFinanceRouter.delete('/financial-accounts/:id', async (req: AuthedRequest, res) => {
  try {
    await db.withLock(async () => {
      const cur = await db.getById('Financial_Accounts', req.params.id);
      if (!cur) throw new Error('Account not found');
      await db.deleteById('Financial_Accounts', cur.id);
    });
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

// ---------- 3 MAIN FINANCIAL STATEMENTS (INCOME STATEMENT, BALANCE SHEET, CASH FLOW) ----------
hrFinanceRouter.get('/financial-statements', async (req, res) => {
  try {
    const fromDate = String(req.query.from || '').slice(0, 10);
    const toDate = String(req.query.to || todayISO()).slice(0, 10);

    const batch = await db.getMany(
      [
        'Projects',
        'Window_Documents',
        'Hardware_Sales',
        'Hardware_Sale_Items',
        'Customer_Payments',
        'Inventory_Master',
        'Purchases',
        'Supplier_Payments',
        'Job_Material_Issues',
        'Payroll',
        'Expense_Entries',
        'Income_Entries',
        'Piecework_Records',
        'Employees',
        'Financial_Accounts',
      ] as const
    );

    const projects = batch.Projects;
    const windowDocs = batch.Window_Documents;
    const hardwareSales = batch.Hardware_Sales;
    const hardwareItems = batch.Hardware_Sale_Items;
    const payments = batch.Customer_Payments;
    const inventory = batch.Inventory_Master;
    const purchases = batch.Purchases;
    const supplierPayments = batch.Supplier_Payments;
    const issues = batch.Job_Material_Issues;
    const payroll = batch.Payroll;
    const expenses = batch.Expense_Entries;
    const income = batch.Income_Entries;
    const piecework = batch.Piecework_Records;
    const employees = batch.Employees;
    const accounts = batch.Financial_Accounts;

    const inPeriod = (dateStr?: string) => {
      if (!dateStr) return false;
      const d = dateStr.slice(0, 10);
      if (fromDate && d < fromDate) return false;
      if (toDate && d > toDate) return false;
      return true;
    };
    const upToEnd = (dateStr?: string) => {
      if (!dateStr) return true;
      const d = dateStr.slice(0, 10);
      return !toDate || d <= toDate;
    };
    const beforeStart = (dateStr?: string) => {
      if (!fromDate || !dateStr) return false;
      return dateStr.slice(0, 10) < fromDate;
    };

    const r2 = (n: number) => Number((Number.isFinite(n) ? n : 0).toFixed(2));

    // Orphan-safe active records
    const activeProjects = projects.filter((p) => p.status !== 'DELETED');
    const activeProjectIds = new Set(activeProjects.map((p) => p.id));
    const activeDocs = windowDocs.filter(
      (d) => d.doc_status !== 'CANCELLED' && (!d.project_id || activeProjectIds.has(d.project_id))
    );
    const activeHwSales = hardwareSales.filter((s) => s.status !== 'CANCELLED');
    const activeHwSaleIds = new Set(activeHwSales.map((s) => s.id));
    const activePayments = payments.filter((p) => {
      if (p.status === 'REVERSED') return false;
      if (p.source_type === 'WINDOW_PROJECT' && p.project_id && !activeProjectIds.has(p.project_id)) return false;
      if (p.source_type === 'HARDWARE_SALE' && p.hardware_sale_id && !activeHwSaleIds.has(p.hardware_sale_id)) return false;
      return true;
    });
    const activePaymentIds = new Set(activePayments.map((p) => p.id));
    const activePurchases = purchases.filter((p) => p.status !== 'CANCELLED');
    const activeSupPays = supplierPayments.filter((p) => p.status !== 'REVERSED');
    const activeExpenses = expenses.filter(
      (e) => e.status !== 'REVERSED' && (!e.project_id || activeProjectIds.has(e.project_id))
    );
    const activeIncome = income.filter((i) => {
      if (i.status === 'REVERSED') return false;
      if (i.source_type === 'CUSTOMER_PAYMENT' && i.source_id && !activePaymentIds.has(i.source_id)) return false;
      return true;
    });
    const activeIssues = issues.filter(
      (i) => i.status !== 'CANCELLED' && (!i.project_id || activeProjectIds.has(i.project_id))
    );
    const activeAccounts = accounts.filter((a) => a.active !== 'false');

    const projectsWithBDoc = new Set(activeDocs.filter((d) => d.doc_type === 'B' && d.project_id).map((d) => d.project_id));

    // Helper to compute P&L metrics for any date predicate
    const computePnL = (datePred: (d?: string) => boolean) => {
      const winBills = activeDocs.filter((d) => d.doc_type === 'B' && datePred(d.doc_date));
      const manualBilledProjects = activeProjects.filter(
        (p) => !projectsWithBDoc.has(p.id) && Number(p.final_billed_amount || 0) > 0 && datePred(p.updated_at || p.created_at)
      );
      const windowRevenue =
        winBills.reduce((s, d) => s + Number(d.taxable_value || 0), 0) +
        manualBilledProjects.reduce((s, p) => s + Number(p.final_billed_amount || 0), 0);

      const hwInScope = activeHwSales.filter((h) => datePred(h.sale_date));
      const hardwareRevenue = hwInScope.reduce((s, h) => s + Number(h.taxable_amount || 0), 0);

      const otherIncome = activeIncome
        .filter((i) => i.source_type === 'MANUAL' && datePred(i.entry_date))
        .reduce((s, i) => s + Number(i.amount || 0), 0);

      const totalRevenue = windowRevenue + hardwareRevenue + otherIncome;

      // COGS
      const projectMaterialsCost = activeIssues
        .filter((i) => datePred(i.issue_date))
        .reduce((s, i) => {
          const qty = (Number(i.consumed_qty) || 0) + (Number(i.wasted_qty) || 0) || Number(i.issued_qty) || 0;
          return s + qty * (Number(i.unit_cost_snapshot) || 0);
        }, 0);

      const hwIds = new Set(hwInScope.map((h) => h.id));
      const hardwareCogs = hardwareItems
        .filter((it) => hwIds.has(it.sale_id))
        .reduce((s, it) => s + Number(it.qty || 0) * Number(it.cost_snapshot || 0), 0);

      const directLabour = piecework
        .filter((pw) => datePred(pw.work_date))
        .reduce((s, pw) => s + Number(pw.amount || 0), 0);

      const totalCogs = projectMaterialsCost + hardwareCogs + directLabour;
      const grossProfit = totalRevenue - totalCogs;

      // Operating Expenses
      const payrollWages = payroll
        .filter((p) => datePred(p.payment_date || p.period_end))
        .reduce((s, p) => s + Number(p.gross_earnings || 0), 0);

      const opExpRows = activeExpenses.filter(
        (e) => e.category !== 'Employee wages' && e.is_inventory_purchase !== 'true' && datePred(e.entry_date)
      );
      const expCatMap = new Map<string, number>();
      for (const e of opExpRows) {
        const cat = e.category || 'Miscellaneous';
        expCatMap.set(cat, (expCatMap.get(cat) || 0) + Number(e.amount || 0));
      }
      const expenseBreakdown = Array.from(expCatMap.entries())
        .map(([category, amount]) => ({ category, amount: r2(amount) }))
        .sort((a, b) => b.amount - a.amount);

      const otherOperatingExpenses = opExpRows.reduce((s, e) => s + Number(e.amount || 0), 0);

      return {
        windowRevenue: r2(windowRevenue),
        hardwareRevenue: r2(hardwareRevenue),
        otherIncome: r2(otherIncome),
        totalRevenue: r2(totalRevenue),
        projectMaterialsCost: r2(projectMaterialsCost),
        hardwareCogs: r2(hardwareCogs),
        directLabour: r2(directLabour),
        totalCogs: r2(totalCogs),
        grossProfit: r2(grossProfit),
        grossMarginPct: totalRevenue > 0 ? r2((grossProfit / totalRevenue) * 100) : 0,
        payrollWages: r2(payrollWages),
        expenseBreakdown,
        otherOperatingExpenses: r2(otherOperatingExpenses),
        totalOperatingExpenses: r2(payrollWages + otherOperatingExpenses),
        netProfit: r2(grossProfit - payrollWages - otherOperatingExpenses),
        netMarginPct: totalRevenue > 0 ? r2(((grossProfit - payrollWages - otherOperatingExpenses) / totalRevenue) * 100) : 0,
      };
    };

    // 1. INCOME STATEMENT (Selected Period)
    const periodPnL = computePnL(inPeriod);

    // Optional period depreciation from Fixed Assets that specify annual depreciation_rate
    let periodDays = 30;
    if (fromDate && toDate) {
      const ms = new Date(toDate + 'T00:00:00').getTime() - new Date(fromDate + 'T00:00:00').getTime();
      periodDays = Math.max(1, Math.round(ms / 86400000) + 1);
    }
    const fixedAssets = activeAccounts.filter((a) => a.account_type === 'ASSET' && a.sub_type === 'Fixed Asset');
    const estimatedDepreciation = r2(
      fixedAssets.reduce((sum, a) => {
        const rate = Number(a.depreciation_rate || 0);
        const val = Number(a.current_balance || a.opening_balance || 0);
        if (rate <= 0 || val <= 0) return sum;
        return sum + (val * (rate / 100) * periodDays) / 365;
      }, 0)
    );

    const incomeStatement = {
      ...periodPnL,
      estimatedDepreciation,
      totalOperatingExpensesWithDep: r2(periodPnL.totalOperatingExpenses + estimatedDepreciation),
      netProfitAfterDep: r2(periodPnL.netProfit - estimatedDepreciation),
      netMarginAfterDepPct:
        periodPnL.totalRevenue > 0 ? r2(((periodPnL.netProfit - estimatedDepreciation) / periodPnL.totalRevenue) * 100) : 0,
    };

    // 2. CASH FLOW STATEMENT (Selected Period)
    const calcCashFlow = (datePred: (d?: string) => boolean) => {
      const windowCashIn = activePayments
        .filter((p) => p.source_type === 'WINDOW_PROJECT' && datePred(p.payment_date))
        .reduce((s, p) => s + Number(p.amount || 0), 0);
      const hardwareCashIn = activePayments
        .filter((p) => p.source_type === 'HARDWARE_SALE' && datePred(p.payment_date))
        .reduce((s, p) => s + Number(p.amount || 0), 0);
      const otherCashIn = activeIncome
        .filter((i) => i.source_type === 'MANUAL' && datePred(i.entry_date))
        .reduce((s, i) => s + Number(i.amount || 0), 0);

      const supplierCashOut = activeSupPays
        .filter((p) => datePred(p.payment_date))
        .reduce((s, p) => s + Number(p.amount || 0), 0);
      const payrollCashOut = payroll
        .filter((p) => p.payment_status === 'Paid' && datePred(p.payment_date || p.period_end))
        .reduce((s, p) => s + Number(p.net_salary || p.gross_earnings || 0), 0);
      const operatingExpensesCashOut = activeExpenses
        .filter((e) => e.category !== 'Employee wages' && e.is_inventory_purchase !== 'true' && datePred(e.entry_date))
        .reduce((s, e) => s + Number(e.amount || 0), 0);

      const netOperatingCash =
        windowCashIn + hardwareCashIn + otherCashIn - supplierCashOut - payrollCashOut - operatingExpensesCashOut;

      // Investing: Fixed asset additions in period (matched by purchase_date or as_of_date)
      const assetAdditions = activeAccounts
        .filter(
          (a) =>
            a.account_type === 'ASSET' &&
            a.sub_type === 'Fixed Asset' &&
            Boolean(a.purchase_date) &&
            datePred(a.purchase_date)
        )
        .reduce((s, a) => s + Number(a.current_balance || a.opening_balance || 0), 0);
      const netInvestingCash = -assetAdditions;

      // Financing: Capital / Loans / Drawings dated inside period
      const capitalAdded = activeAccounts
        .filter((a) => a.account_type === 'EQUITY' && a.sub_type === 'Owner Capital' && datePred(a.as_of_date))
        .reduce((s, a) => s + Number(a.current_balance || a.opening_balance || 0), 0);
      const loansReceived = activeAccounts
        .filter((a) => a.account_type === 'LIABILITY' && a.sub_type === 'Long-Term Liability' && datePred(a.as_of_date))
        .reduce((s, a) => s + Number(a.current_balance || a.opening_balance || 0), 0);
      const ownerDrawings = activeAccounts
        .filter((a) => a.account_type === 'EQUITY' && a.sub_type === 'Owner Drawings' && datePred(a.as_of_date))
        .reduce((s, a) => s + Number(a.current_balance || a.opening_balance || 0), 0);
      const netFinancingCash = capitalAdded + loansReceived - ownerDrawings;

      return {
        windowCashIn: r2(windowCashIn),
        hardwareCashIn: r2(hardwareCashIn),
        otherCashIn: r2(otherCashIn),
        totalOperatingInflows: r2(windowCashIn + hardwareCashIn + otherCashIn),
        supplierCashOut: r2(supplierCashOut),
        payrollCashOut: r2(payrollCashOut),
        operatingExpensesCashOut: r2(operatingExpensesCashOut),
        totalOperatingOutflows: r2(supplierCashOut + payrollCashOut + operatingExpensesCashOut),
        netOperatingCash: r2(netOperatingCash),
        assetAdditions: r2(assetAdditions),
        netInvestingCash: r2(netInvestingCash),
        capitalAdded: r2(capitalAdded),
        loansReceived: r2(loansReceived),
        ownerDrawings: r2(ownerDrawings),
        netFinancingCash: r2(netFinancingCash),
        netCashChange: r2(netOperatingCash + netInvestingCash + netFinancingCash),
      };
    };

    const cashBankAccounts = activeAccounts.filter((a) => a.account_type === 'ASSET' && a.sub_type === 'Cash & Bank');
    const recordedCashBankOpening = r2(
      cashBankAccounts.reduce((s, a) => s + Number(a.current_balance || a.opening_balance || 0), 0)
    );
    const priorCashFlow = fromDate ? calcCashFlow(beforeStart) : null;
    const periodCashFlow = calcCashFlow(inPeriod);
    const cumulativeCashFlowToEnd = calcCashFlow(upToEnd);

    const openingCashBalance = r2(recordedCashBankOpening + (priorCashFlow ? priorCashFlow.netOperatingCash : 0));
    const closingCashBalance = r2(openingCashBalance + periodCashFlow.netCashChange);

    const cashFlowStatement = {
      ...periodCashFlow,
      recordedCashBankOpening,
      openingCashBalance,
      closingCashBalance,
    };

    // 3. BALANCE SHEET (As of toDate)
    const activeInventory = inventory.filter((i) => i.active !== 'false');
    const inventoryValue = r2(
      activeInventory.reduce((s, i) => s + Math.max(0, Number(i.available_stock || 0)) * Number(i.cost_price || 0), 0)
    );

    const windowReceivable = activeProjects.reduce(
      (s, p) => s + Math.max(0, Number(p.final_billed_amount || 0) - Number(p.collected_amount || 0)),
      0
    );
    const hardwareReceivable = activeHwSales.reduce((s, h) => s + Math.max(0, Number(h.outstanding_amount || 0)), 0);
    const accountsReceivable = r2(windowReceivable + hardwareReceivable);

    const employeeAdvances = r2(
      employees.filter((e) => e.active !== 'false').reduce((s, e) => s + Math.max(0, Number(e.advance_balance || 0)), 0)
    );

    // Net GST Position up to toDate
    const totalGstCollected =
      activeDocs
        .filter((d) => d.doc_type === 'B' && upToEnd(d.doc_date))
        .reduce((s, d) => s + Number(d.cgst || 0) + Number(d.sgst || 0) + Number(d.igst || 0), 0) +
      activeHwSales
        .filter((h) => upToEnd(h.sale_date))
        .reduce((s, h) => s + Number(h.cgst || 0) + Number(h.sgst || 0) + Number(h.igst || 0), 0);
    const totalGstPaid = activePurchases
      .filter((p) => upToEnd(p.purchase_date))
      .reduce((s, p) => s + Number(p.gst_amount || 0), 0);
    const netGstDiff = r2(totalGstCollected - totalGstPaid);
    const gstPayable = netGstDiff > 0 ? netGstDiff : 0;
    const gstInputCredit = netGstDiff < 0 ? Math.abs(netGstDiff) : 0;

    // Supplier Accounts Payable
    const totalPurchasesAll = activePurchases.filter((p) => upToEnd(p.purchase_date)).reduce((s, p) => s + Number(p.total_amount || 0), 0);
    const totalSupPaidAll = activeSupPays.filter((p) => upToEnd(p.payment_date)).reduce((s, p) => s + Number(p.amount || 0), 0);
    const accountsPayable = r2(Math.max(0, totalPurchasesAll - totalSupPaidAll));

    // Manual Balance Sheet accounts grouped by sub_type
    const mapAccounts = (type: string, subType: string) =>
      activeAccounts
        .filter((a) => a.account_type === type && a.sub_type === subType)
        .map((a) => ({
          id: a.id,
          code: a.account_code,
          name: a.account_name,
          amount: r2(Number(a.current_balance || a.opening_balance || 0)),
          purchase_date: a.purchase_date || '',
          depreciation_rate: Number(a.depreciation_rate || 0),
          notes: a.notes || '',
        }));

    const cashBankItems = mapAccounts('ASSET', 'Cash & Bank');
    const otherCurrentAssetItems = mapAccounts('ASSET', 'Other Current Asset');
    const fixedAssetItems = mapAccounts('ASSET', 'Fixed Asset');
    const currentLiabilityItems = mapAccounts('LIABILITY', 'Current Liability');
    const longTermLiabilityItems = mapAccounts('LIABILITY', 'Long-Term Liability');
    const ownerCapitalItems = mapAccounts('EQUITY', 'Owner Capital');
    const ownerDrawingsItems = mapAccounts('EQUITY', 'Owner Drawings');
    const reservesItems = mapAccounts('EQUITY', 'Reserves');

    const erpOperatingCashBalance = r2(cumulativeCashFlowToEnd.netOperatingCash);
    const totalCashAndBank = r2(recordedCashBankOpening + erpOperatingCashBalance);
    const totalOtherCurrentAssets = r2(otherCurrentAssetItems.reduce((s, x) => s + x.amount, 0));
    const totalCurrentAssets = r2(
      totalCashAndBank + accountsReceivable + inventoryValue + employeeAdvances + gstInputCredit + totalOtherCurrentAssets
    );
    const totalFixedAssets = r2(fixedAssetItems.reduce((s, x) => s + x.amount, 0));
    const totalAssets = r2(totalCurrentAssets + totalFixedAssets);

    const totalOtherCurrentLiabilities = r2(currentLiabilityItems.reduce((s, x) => s + x.amount, 0));
    const totalCurrentLiabilities = r2(accountsPayable + gstPayable + totalOtherCurrentLiabilities);
    const totalLongTermLiabilities = r2(longTermLiabilityItems.reduce((s, x) => s + x.amount, 0));
    const totalLiabilities = r2(totalCurrentLiabilities + totalLongTermLiabilities);

    const cumulativePnL = computePnL(upToEnd);
    const retainedEarnings = cumulativePnL.netProfit;
    const totalOwnerCapital = r2(ownerCapitalItems.reduce((s, x) => s + x.amount, 0));
    const totalReserves = r2(reservesItems.reduce((s, x) => s + x.amount, 0));
    const totalOwnerDrawings = r2(ownerDrawingsItems.reduce((s, x) => s + x.amount, 0));

    const recordedEquity = r2(totalOwnerCapital + totalReserves - totalOwnerDrawings + retainedEarnings);
    const openingBalanceEquity = r2(totalAssets - totalLiabilities - recordedEquity);
    const totalEquity = r2(recordedEquity + openingBalanceEquity);
    const totalLiabilitiesAndEquity = r2(totalLiabilities + totalEquity);

    const balanceSheet = {
      asOfDate: toDate,
      assets: {
        cashAndBank: {
          accounts: cashBankItems,
          recordedOpening: recordedCashBankOpening,
          erpNetOperatingCash: erpOperatingCashBalance,
          total: totalCashAndBank,
        },
        accountsReceivable,
        windowReceivable: r2(windowReceivable),
        hardwareReceivable: r2(hardwareReceivable),
        inventoryValue,
        employeeAdvances,
        gstInputCredit,
        otherCurrentAssets: otherCurrentAssetItems,
        totalCurrentAssets,
        fixedAssets: fixedAssetItems,
        totalFixedAssets,
        totalAssets,
      },
      liabilities: {
        accountsPayable,
        gstPayable,
        otherCurrentLiabilities: currentLiabilityItems,
        totalCurrentLiabilities,
        longTermLiabilities: longTermLiabilityItems,
        totalLongTermLiabilities,
        totalLiabilities,
      },
      equity: {
        ownerCapital: ownerCapitalItems,
        totalOwnerCapital,
        reserves: reservesItems,
        totalReserves,
        ownerDrawings: ownerDrawingsItems,
        totalOwnerDrawings,
        retainedEarnings,
        openingBalanceEquity,
        totalEquity,
      },
      totalLiabilitiesAndEquity,
    };

    res.json({
      fromDate: fromDate || 'All Time',
      toDate,
      incomeStatement,
      balanceSheet,
      cashFlowStatement,
      accounts: activeAccounts,
    });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

// ---------- TEAM HEAD & WORKER PAYROLL BOOK (SQFT / DAY / LUMPSUM + RUNNING LEDGER) ----------
interface PayrollWorkLine {
  product_name: string;
  sqft: number;
  rate: number;
  amount: number;
}

interface PayrollWorkMeta {
  entry_type: 'SQFT' | 'DAY' | 'LUMPSUM' | 'OPENING';
  site_name: string;
  lines?: PayrollWorkLine[];
  days?: number;
  daily_rate?: number;
  note?: string;
}

const WORK_META_PREFIX = 'PWMETA:';
const PAYROLL_EXP_TAG = (payrollId: string) => `[PAYROLL_LINK:${payrollId}]`;

function parseWorkMeta(rec: Record<string, string>): PayrollWorkMeta {
  const raw = String(rec.notes || '');
  if (raw.startsWith(WORK_META_PREFIX)) {
    try {
      const parsed = JSON.parse(raw.slice(WORK_META_PREFIX.length)) as Partial<PayrollWorkMeta>;
      return {
        entry_type:
          parsed.entry_type === 'DAY' ||
          parsed.entry_type === 'LUMPSUM' ||
          parsed.entry_type === 'OPENING'
            ? parsed.entry_type
            : 'SQFT',
        site_name: parsed.site_name || '',
        lines: Array.isArray(parsed.lines) ? parsed.lines : undefined,
        days: parsed.days,
        daily_rate: parsed.daily_rate,
        note: parsed.note || '',
      };
    } catch {
      // fall through to legacy parser
    }
  }
  const sqft = Number(rec.completed_sqft || 0);
  const rate = Number(rec.rate_per_sqft || 0);
  const amt = Number(rec.amount || 0);
  return {
    entry_type: sqft > 0 ? 'SQFT' : 'LUMPSUM',
    site_name: '',
    lines:
      sqft > 0
        ? [{ product_name: rec.description || 'Window Work', sqft, rate, amount: amt }]
        : undefined,
    note: raw,
  };
}

const payrollWorkerSchema = z.object({
  name: z.string().trim().min(1, 'Worker or Team Head name is required'),
  mobile: z.string().trim().optional().default(''),
  work_type: z.string().trim().optional().default('Team Head'),
  payment_type: z.enum(['Piecework', 'Daily Wages', 'Fixed Salary']).optional().default('Piecework'),
  assigned_rate: z.coerce.number().min(0).optional().default(0),
  opening_balance: z.coerce.number().min(0).optional().default(0),
  notes: z.string().trim().optional().default(''),
});

const payrollWorkEntrySchema = z.object({
  employee_id: z.string().trim().min(1, 'Select a worker or team head'),
  project_id: z.string().trim().optional().default(''),
  work_date: z.string().trim().optional(),
  entry_type: z.enum(['SQFT', 'DAY', 'LUMPSUM', 'OPENING']),
  site_name: z.string().trim().optional().default(''),
  description: z.string().trim().optional().default(''),
  lines: z
    .array(
      z.object({
        product_name: z.string().trim().min(1, 'Product / window name is required'),
        sqft: z.coerce.number().positive('Sq.Ft. must be greater than 0'),
        rate: z.coerce.number().min(0, 'Rate must be 0 or more'),
      })
    )
    .optional(),
  days: z.coerce.number().positive().optional(),
  daily_rate: z.coerce.number().min(0).optional(),
  amount: z.coerce.number().min(0).optional(),
  note: z.string().trim().optional().default(''),
});

const payrollPayoutSchema = z.object({
  employee_id: z.string().trim().min(1, 'Select a worker or team head'),
  payment_date: z.string().trim().optional(),
  amount: z.coerce.number().positive('Payment amount must be greater than 0'),
  payment_method: z.string().trim().min(1).default('Cash'),
  notes: z.string().trim().optional().default(''),
});

function buildWorkRecordPayload(d: z.infer<typeof payrollWorkEntrySchema>) {
  let totalSqft = 0;
  let ratePerSqft = 0;
  let amount = 0;
  let description = d.description.trim();
  const meta: PayrollWorkMeta = {
    entry_type: d.entry_type,
    site_name: d.site_name.trim(),
    note: d.note.trim(),
  };

  if (d.entry_type === 'SQFT') {
    const lines = (d.lines || []).map((ln) => {
      const lineAmt = Number((ln.sqft * ln.rate).toFixed(2));
      return {
        product_name: ln.product_name.trim(),
        sqft: Number(ln.sqft.toFixed(2)),
        rate: Number(ln.rate.toFixed(2)),
        amount: lineAmt,
      };
    });
    if (lines.length === 0) throw new Error('Add at least one window/product row with Sq.Ft. and rate');
    totalSqft = Number(lines.reduce((s, l) => s + l.sqft, 0).toFixed(2));
    amount = Number(lines.reduce((s, l) => s + l.amount, 0).toFixed(2));
    ratePerSqft = totalSqft > 0 ? Number((amount / totalSqft).toFixed(2)) : 0;
    meta.lines = lines;
    if (!description) {
      const productSummary = lines.map((l) => `${l.product_name} (${l.sqft} sq.ft × ₹${l.rate})`).join(', ');
      description = meta.site_name ? `${meta.site_name} — ${productSummary}` : productSummary;
    }
  } else if (d.entry_type === 'DAY') {
    const days = Number(d.days || 0);
    const dailyRate = Number(d.daily_rate || 0);
    if (days <= 0) throw new Error('Days worked must be greater than 0');
    if (dailyRate <= 0) throw new Error('Daily rate must be greater than 0');
    amount = Number((days * dailyRate).toFixed(2));
    meta.days = Number(days.toFixed(2));
    meta.daily_rate = Number(dailyRate.toFixed(2));
    if (!description) {
      description = `${meta.site_name ? `${meta.site_name} — ` : ''}${meta.days} day${meta.days === 1 ? '' : 's'} × ₹${meta.daily_rate}/day`;
    }
  } else if (d.entry_type === 'LUMPSUM') {
    amount = Number((d.amount || 0).toFixed(2));
    if (amount <= 0) throw new Error('Lumpsum amount must be greater than 0');
    if (!description) {
      description = meta.site_name ? `${meta.site_name} — Lumpsum Contract` : 'Lumpsum Work';
    }
  } else {
    amount = Number((d.amount || 0).toFixed(2));
    if (amount <= 0) throw new Error('Opening balance must be greater than 0');
    if (!description) description = 'Brought Forward Balance';
  }

  return {
    totalSqft,
    ratePerSqft,
    amount,
    description,
    notes: `${WORK_META_PREFIX}${JSON.stringify(meta)}`,
    meta,
  };
}

hrFinanceRouter.get('/payroll-book', async (_req, res) => {
  try {
    const batch = await db.getMany(
      ['Employees', 'Piecework_Records', 'Payroll', 'Projects', 'Customers'] as const
    );

    const activeEmployees = batch.Employees.filter((e) => e.active !== 'false');
    const custMap = new Map(batch.Customers.map((c) => [c.id, c.name]));
    const activeProjects = batch.Projects.filter((p) => p.status !== 'DELETED').map((p) => ({
      id: p.id,
      project_ref: p.project_ref,
      title: p.title,
      customer_name: custMap.get(p.customer_id) || '',
      area: p.area || '',
    }));

    const workEntries = batch.Piecework_Records.map((rec) => {
      const meta = parseWorkMeta(rec);
      return {
        ...rec,
        id: rec.id || '',
        employee_id: rec.employee_id || '',
        project_id: rec.project_id || '',
        work_date: rec.work_date || '',
        description: rec.description || '',
        created_at: rec.created_at || '',
        amount_num: Number(rec.amount || 0),
        sqft_num: Number(rec.completed_sqft || 0),
        rate_num: Number(rec.rate_per_sqft || 0),
        entry_type: meta.entry_type,
        site_name: meta.site_name,
        lines: meta.lines || [],
        days: meta.days || 0,
        daily_rate: meta.daily_rate || 0,
        note: meta.note || '',
      };
    }).sort((a, b) => (b.work_date || '').localeCompare(a.work_date || '') || (b.created_at || '').localeCompare(a.created_at || ''));

    const payouts = batch.Payroll.filter((p) => p.payment_status !== 'CANCELLED')
      .map((p) => ({
        ...p,
        id: p.id || '',
        employee_id: p.employee_id || '',
        payment_date: p.payment_date || '',
        payment_method: p.payment_method || '',
        notes: p.notes || '',
        created_at: p.created_at || '',
        amount_num: Number(p.net_salary || p.gross_earnings || 0),
      }))
      .sort((a, b) => (b.payment_date || '').localeCompare(a.payment_date || '') || (b.created_at || '').localeCompare(a.created_at || ''));

    const workers = activeEmployees
      .map((emp) => {
        const empWork = workEntries.filter((w) => w.employee_id === emp.id);
        const empPays = payouts.filter((p) => p.employee_id === emp.id);
        const totalEarned = Number(empWork.reduce((s, w) => s + w.amount_num, 0).toFixed(2));
        const totalPaid = Number(empPays.reduce((s, p) => s + p.amount_num, 0).toFixed(2));
        const balanceDue = Number((totalEarned - totalPaid).toFixed(2));
        return {
          ...emp,
          id: emp.id || '',
          name: emp.name || '',
          phone: emp.phone || '',
          role: emp.role || '',
          salary_type: emp.salary_type || '',
          base_salary: emp.base_salary || '',
          total_earned: totalEarned,
          total_paid: totalPaid,
          balance_due: balanceDue,
          work_count: empWork.length,
          payout_count: empPays.length,
        };
      })
      .sort((a, b) => b.balance_due - a.balance_due || a.name.localeCompare(b.name));

    res.json({
      workers,
      workEntries,
      payouts,
      projects: activeProjects,
    });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

hrFinanceRouter.get('/payroll-book/attendance-days', async (req, res) => {
  try {
    const employeeId = String(req.query.employee_id || '').trim();
    const from = String(req.query.from || '').trim();
    const to = String(req.query.to || '').trim();
    if (!employeeId) {
      res.status(400).json({ error: 'employee_id is required' });
      return;
    }
    const rows = (await db.getAll('Attendance')).filter((r) => {
      if (r.employee_id !== employeeId) return false;
      if (from && (r.attendance_date || '') < from) return false;
      if (to && (r.attendance_date || '') > to) return false;
      return true;
    });
    let presentDays = 0;
    let halfDays = 0;
    let absentDays = 0;
    for (const r of rows) {
      if (r.status === 'Present') presentDays += 1;
      else if (r.status === 'Half-day') halfDays += 1;
      else if (r.status === 'Absent') absentDays += 1;
    }
    const payableDays = Number((presentDays + halfDays * 0.5).toFixed(2));
    res.json({ presentDays, halfDays, absentDays, payableDays });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

hrFinanceRouter.post('/payroll-book/workers', async (req: AuthedRequest, res) => {
  const parsed = payrollWorkerSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid worker details' });
    return;
  }
  try {
    const result = await db.withLock(async () => {
      const d = parsed.data;
      const now = new Date().toISOString();
      const empCode = await db.nextSequence('EMP', 'EMP', 3);
      const empId = crypto.randomUUID();
      const employee = await db.insert('Employees', {
        id: empId,
        employee_code: empCode,
        name: d.name,
        mobile: d.mobile,
        address: '',
        joining_date: todayISO(),
        work_type: d.work_type || 'Team Head',
        payment_type: d.payment_type,
        assigned_rate: String(d.assigned_rate || 0),
        payroll_frequency: 'Custom',
        advance_balance: '0.00',
        rate_history_json: JSON.stringify([
          { at: now, payment_type: d.payment_type, rate: d.assigned_rate || 0, by: req.user!.fullName },
        ]),
        active: 'true',
        notes: d.notes,
        created_at: now,
        updated_at: now,
      });

      if (d.opening_balance > 0) {
        const meta: PayrollWorkMeta = {
          entry_type: 'OPENING',
          site_name: '',
          note: 'Carried forward from physical ledger book',
        };
        await db.insert('Piecework_Records', {
          id: crypto.randomUUID(),
          employee_id: empId,
          project_id: '',
          work_date: todayISO(),
          description: 'Brought Forward Balance',
          completed_sqft: '0',
          rate_per_sqft: '0',
          amount: d.opening_balance.toFixed(2),
          payroll_id: '',
          notes: `${WORK_META_PREFIX}${JSON.stringify(meta)}`,
          created_by: req.user!.fullName,
          created_at: now,
        });
      }

      await db.writeAudit({
        actorId: req.user!.id,
        actorName: req.user!.fullName,
        actorRole: req.user!.role,
        action: 'ADD_PAYROLL_WORKER',
        entityType: 'Employee',
        entityId: empId,
        summary: `Added payroll team head/worker ${d.name} (${d.work_type})`,
      });
      return employee;
    });
    res.status(201).json({ worker: result });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

hrFinanceRouter.post('/payroll-book/work', async (req: AuthedRequest, res) => {
  const parsed = payrollWorkEntrySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid work entry' });
    return;
  }
  try {
    const entry = await db.withLock(async () => {
      const d = parsed.data;
      const emp = await db.getById('Employees', d.employee_id);
      if (!emp) throw new Error('Worker not found');
      const calc = buildWorkRecordPayload(d);
      const now = new Date().toISOString();
      const row = await db.insert('Piecework_Records', {
        id: crypto.randomUUID(),
        employee_id: emp.id,
        project_id: d.project_id || '',
        work_date: d.work_date || todayISO(),
        description: calc.description,
        completed_sqft: calc.totalSqft.toFixed(2),
        rate_per_sqft: calc.ratePerSqft.toFixed(2),
        amount: calc.amount.toFixed(2),
        payroll_id: '',
        notes: calc.notes,
        created_by: req.user!.fullName,
        created_at: now,
      });
      await db.writeAudit({
        actorId: req.user!.id,
        actorName: req.user!.fullName,
        actorRole: req.user!.role,
        action: 'CREATE_PAYROLL_WORK',
        entityType: 'Piecework_Record',
        entityId: row.id,
        summary: `Logged ${d.entry_type} work for ${emp.name}: ₹${calc.amount.toFixed(2)}`,
      });
      return row;
    });
    res.status(201).json({ entry });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

hrFinanceRouter.put('/payroll-book/work/:id', async (req: AuthedRequest, res) => {
  const parsed = payrollWorkEntrySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid work entry update' });
    return;
  }
  try {
    const entry = await db.withLock(async () => {
      const cur = await db.getById('Piecework_Records', req.params.id);
      if (!cur) throw new Error('Work entry not found');
      const d = parsed.data;
      const calc = buildWorkRecordPayload(d);
      return db.updateById('Piecework_Records', cur.id, {
        employee_id: d.employee_id || cur.employee_id,
        project_id: d.project_id !== undefined ? d.project_id : cur.project_id,
        work_date: d.work_date || cur.work_date,
        description: calc.description,
        completed_sqft: calc.totalSqft.toFixed(2),
        rate_per_sqft: calc.ratePerSqft.toFixed(2),
        amount: calc.amount.toFixed(2),
        notes: calc.notes,
      });
    });
    res.json({ entry });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

hrFinanceRouter.delete('/payroll-book/work/:id', async (req: AuthedRequest, res) => {
  try {
    await db.withLock(async () => {
      const cur = await db.getById('Piecework_Records', req.params.id);
      if (!cur) throw new Error('Work entry not found');
      await db.deleteById('Piecework_Records', cur.id);
    });
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

hrFinanceRouter.post('/payroll-book/payouts', async (req: AuthedRequest, res) => {
  const parsed = payrollPayoutSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid payment details' });
    return;
  }
  try {
    const payout = await db.withLock(async () => {
      const d = parsed.data;
      const emp = await db.getById('Employees', d.employee_id);
      if (!emp) throw new Error('Worker not found');
      const now = new Date().toISOString();
      const payDate = d.payment_date || todayISO();
      const payrollNo = await db.nextSequence('PAY', 'PAY', 4);
      const payrollId = crypto.randomUUID();

      const row = await db.insert('Payroll', {
        id: payrollId,
        payroll_no: payrollNo,
        employee_id: emp.id,
        employee_name: emp.name,
        payment_type: 'Payout',
        period_start: payDate,
        period_end: payDate,
        frequency: 'Custom',
        payable_days: '0',
        overtime_hours: '0',
        overtime_pay: '0.00',
        piecework_sqft: '0',
        rate_applied: '0',
        gross_earnings: d.amount.toFixed(2),
        advance_deduction: '0.00',
        other_deductions: '0.00',
        net_salary: d.amount.toFixed(2),
        payment_date: payDate,
        payment_method: d.payment_method,
        payment_status: 'PAID',
        notes: d.notes,
        created_by: req.user!.fullName,
        created_at: now,
        updated_at: now,
      });

      // Automatically record linked Operating Expense (category: 'Employee wages' prevents double-counting in P&L)
      await db.insert('Expense_Entries', {
        id: crypto.randomUUID(),
        entry_date: payDate,
        entry_mode: 'SIMPLE',
        category: 'Employee wages',
        payee_name: emp.name,
        description: `Payroll payment to ${emp.name}${d.notes ? ` — ${d.notes}` : ''}`,
        payment_method: d.payment_method,
        reference_no: payrollNo,
        project_id: '',
        amount: d.amount.toFixed(2),
        notes: `${PAYROLL_EXP_TAG(payrollId)}${d.notes ? ` ${d.notes}` : ''}`,
        is_inventory_purchase: 'false',
        status: 'ACTIVE',
        created_by: req.user!.fullName,
        created_at: now,
      });

      await db.writeAudit({
        actorId: req.user!.id,
        actorName: req.user!.fullName,
        actorRole: req.user!.role,
        action: 'RECORD_PAYROLL_PAYOUT',
        entityType: 'Payroll',
        entityId: payrollId,
        summary: `Paid ₹${d.amount.toFixed(2)} to ${emp.name} (${d.payment_method}) + logged in Operating Expenses`,
      });
      return row;
    });
    res.status(201).json({ payout });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

hrFinanceRouter.put('/payroll-book/payouts/:id', async (req: AuthedRequest, res) => {
  const schema = z.object({
    payment_date: z.string().trim().optional(),
    amount: z.coerce.number().positive().optional(),
    payment_method: z.string().trim().min(1).optional(),
    notes: z.string().trim().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid payout update' });
    return;
  }
  try {
    const payout = await db.withLock(async () => {
      const cur = await db.getById('Payroll', req.params.id);
      if (!cur) throw new Error('Payroll payment not found');
      const d = parsed.data;
      const nextDate = d.payment_date || cur.payment_date;
      const nextAmt = d.amount !== undefined ? d.amount : Number(cur.net_salary || cur.gross_earnings || 0);
      const nextMethod = d.payment_method || cur.payment_method;
      const nextNotes = d.notes !== undefined ? d.notes : cur.notes;

      const updated = await db.updateById('Payroll', cur.id, {
        period_start: nextDate,
        period_end: nextDate,
        gross_earnings: nextAmt.toFixed(2),
        net_salary: nextAmt.toFixed(2),
        payment_date: nextDate,
        payment_method: nextMethod,
        notes: nextNotes,
        updated_at: new Date().toISOString(),
      });

      // Keep linked Operating Expense in sync
      const tag = PAYROLL_EXP_TAG(cur.id);
      const allExp = await db.getAll('Expense_Entries');
      const linked = allExp.find(
        (e) => (e.notes || '').includes(tag) || (cur.payroll_no && e.reference_no === cur.payroll_no && e.category === 'Employee wages')
      );
      if (linked) {
        await db.updateById('Expense_Entries', linked.id, {
          entry_date: nextDate,
          description: `Payroll payment to ${cur.employee_name}${nextNotes ? ` — ${nextNotes}` : ''}`,
          payment_method: nextMethod,
          amount: nextAmt.toFixed(2),
          notes: `${tag}${nextNotes ? ` ${nextNotes}` : ''}`,
        });
      }
      return updated;
    });
    res.json({ payout });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

hrFinanceRouter.delete('/payroll-book/payouts/:id', async (req: AuthedRequest, res) => {
  try {
    await db.withLock(async () => {
      const cur = await db.getById('Payroll', req.params.id);
      if (!cur) throw new Error('Payroll payment not found');
      await db.deleteById('Payroll', cur.id);

      // Remove linked Operating Expense entry so books stay perfectly balanced
      const tag = PAYROLL_EXP_TAG(cur.id);
      const allExp = await db.getAll('Expense_Entries');
      const linked = allExp.find(
        (e) => (e.notes || '').includes(tag) || (cur.payroll_no && e.reference_no === cur.payroll_no && e.category === 'Employee wages')
      );
      if (linked) {
        await db.deleteById('Expense_Entries', linked.id);
      }
    });
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});


