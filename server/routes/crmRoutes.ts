import { Router } from 'express';
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { z } from 'zod';
import { db } from '../db/sheetsAdapter.js';
import { AuthedRequest, requireAuth } from '../auth.js';
import {
  applyMeasurementRounding,
  convertToDecimalFeet,
  MeasurementUnit,
  RoundingRule,
  todayISO,
} from '../../shared/types.js';

export const crmRouter = Router();
crmRouter.use(requireAuth);

const IS_SERVERLESS = Boolean(
  process.env.VERCEL || process.env.NETLIFY || process.env.AWS_LAMBDA_FUNCTION_NAME
);
const PDF_UPLOAD_DIR = IS_SERVERLESS
  ? path.resolve(os.tmpdir(), 'unique-erp-pdfs')
  : path.resolve(process.cwd(), 'uploads', 'project-pdfs');
const MAX_PDF_BYTES = 10 * 1024 * 1024; // 10 MB

function ensurePdfUploadDir() {
  if (!fs.existsSync(PDF_UPLOAD_DIR)) {
    fs.mkdirSync(PDF_UPLOAD_DIR, { recursive: true });
  }
}

function resolveConfinedPdfPath(storedFile: string): string {
  const safeName = path.basename(storedFile);
  if (!/^[a-zA-Z0-9-]+\.pdf$/.test(safeName)) {
    throw new Error('Invalid PDF reference');
  }
  const resolved = path.resolve(PDF_UPLOAD_DIR, safeName);
  if (!resolved.startsWith(PDF_UPLOAD_DIR + path.sep)) {
    throw new Error('Invalid PDF file path');
  }
  return resolved;
}

function sanitizeDisplayFileName(raw: string): string {
  const base = path.basename(String(raw || 'bill.pdf')).replace(/[\r\n"\\/:*?<>|]/g, '_').trim();
  const clean = base || 'bill.pdf';
  return clean.toLowerCase().endsWith('.pdf') ? clean.slice(0, 120) : `${clean.slice(0, 115)}.pdf`;
}

const customerSchema = z.object({
  name: z.string().trim().min(1, 'Customer name is required'),
  mobile: z.string().trim().min(5, 'Valid mobile number is required'),
  alternate_mobile: z.string().trim().optional().default(''),
  address: z.string().trim().optional().default(''),
  area: z.string().trim().optional().default(''),
  site_address: z.string().trim().optional().default(''),
  gstin: z.string().trim().optional().default(''),
  notes: z.string().trim().optional().default(''),
});

const enquirySchema = z
  .object({
    customer_id: z.string().trim().optional().default(''),
    customer_name: z.string().trim().optional().default(''),
    alternate_mobile: z.string().trim().optional().default(''),
    address: z.string().trim().optional().default(''),
    gstin: z.string().trim().optional().default(''),
    project_id: z.string().trim().optional().default(''),
    create_project: z.boolean().optional().default(true),
    project_title: z.string().trim().optional().default(''),
    enquiry_date: z.string().trim().optional(),
    mobile: z.string().trim().optional().default(''),
    site_address: z.string().trim().optional().default(''),
    area: z.string().trim().optional().default(''),
    requirement: z.string().trim().min(1, 'Enquiry requirement is required'),
    window_material_type: z.string().trim().optional().default('uPVC'),
    approx_quantity: z.string().trim().optional().default(''),
    description: z.string().trim().optional().default(''),
    rough_estimate_amount: z.union([z.number(), z.string()]).optional().default(''),
    confirmation_status: z.string().trim().optional().default('Pending Review'),
    follow_up_date: z.string().trim().optional().default(''),
    notes: z.string().trim().optional().default(''),
  })
  .refine(
    (d) => Boolean(d.customer_id) || (d.customer_name.length > 0 && d.mobile.length >= 5),
    { message: 'Select an existing customer or enter customer name and mobile number' }
  );

const projectSchema = z.object({
  customer_id: z.string().trim().min(1),
  title: z.string().trim().min(1, 'Project title is required'),
  site_address: z.string().trim().optional().default(''),
  area: z.string().trim().optional().default(''),
  stage: z.string().trim().optional().default(''),
  rough_estimate: z.union([z.number(), z.string()]).optional().default('0'),
  measurement_date: z.string().trim().optional().default(''),
  installation_date: z.string().trim().optional().default(''),
  notes: z.string().trim().optional().default(''),
});

const measurementSchema = z.object({
  customer_id: z.string().trim().min(1),
  project_id: z.string().trim().min(1),
  window_code: z.string().trim().min(1),
  room_location: z.string().trim().optional().default(''),
  material: z.string().trim().optional().default('uPVC'),
  window_type: z.string().trim().optional().default('sliding3'),
  width_raw: z.union([z.string(), z.number()]),
  height_raw: z.union([z.string(), z.number()]),
  unit: z.enum(['mm', 'in', 'ft', 'ft_in']).default('in'),
  width_round_rule: z.enum(['exact', 'ceil05', 'ceil1', 'custom']).default('ceil05'),
  height_round_rule: z.enum(['exact', 'ceil05', 'ceil1', 'custom']).default('ceil05'),
  width_custom_ft: z.union([z.string(), z.number()]).optional().default(''),
  height_custom_ft: z.union([z.string(), z.number()]).optional().default(''),
  quantity: z.coerce.number().int().min(1).default(1),
  measurement_date: z.string().trim().optional(),
  notes: z.string().trim().optional().default(''),
});

const paymentSchema = z.object({
  customer_id: z.string().trim().optional().default(''),
  project_id: z.string().trim().optional().default(''),
  document_id: z.string().trim().optional().default(''),
  hardware_sale_id: z.string().trim().optional().default(''),
  source_type: z.enum(['WINDOW_PROJECT', 'HARDWARE_SALE']),
  payment_date: z.string().trim().optional(),
  amount: z.coerce.number().positive('Payment amount must be greater than zero'),
  payment_method: z.string().trim().min(1),
  reference_no: z.string().trim().optional().default(''),
  payment_category: z.enum(['Advance', 'Partial', 'Final']).optional().default('Partial'),
  notes: z.string().trim().optional().default(''),
  idempotency_key: z.string().trim().optional().default(''),
});

function appendTimeline(existingJson: string, event: string, actor: string, note = ''): string {
  let list: Array<{ at: string; event: string; actor: string; note?: string }> = [];
  try {
    list = existingJson ? JSON.parse(existingJson) : [];
  } catch {
    list = [];
  }
  list.unshift({ at: new Date().toISOString(), event, actor, note });
  return JSON.stringify(list.slice(0, 100));
}

export async function recomputeProjectFinancials(projectId: string): Promise<void> {
  if (!projectId) return;
  const [project, docs, payments] = await Promise.all([
    db.getById('Projects', projectId),
    db.getAll('Window_Documents'),
    db.getAll('Customer_Payments'),
  ]);
  if (!project) return;

  const pDocs = docs.filter((d) => d.project_id === projectId && d.doc_status !== 'CANCELLED');
  const eDocs = pDocs.filter((d) => d.doc_type === 'E' || d.doc_type === 'E_REV');
  const feDocs = pDocs.filter((d) => d.doc_type === 'FE');
  const bDocs = pDocs.filter((d) => d.doc_type === 'B');

  const latestByCreated = (arr: typeof pDocs) =>
    [...arr].sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''))[0];

  const latestE = latestByCreated(eDocs);
  const latestFE = latestByCreated(feDocs);
  const latestB = latestByCreated(bDocs);

  const quotedAmount = Number(latestE?.grand_total || latestFE?.grand_total || project.quoted_amount || 0);
  const approvedAmount = Number(latestFE?.grand_total || project.approved_amount || 0);
  const finalBilledAmount = latestB
    ? Number(latestB.grand_total || 0)
    : Number(project.final_billed_amount || 0);

  const collectedAmount = payments
    .filter((p) => p.project_id === projectId && p.source_type === 'WINDOW_PROJECT' && p.status !== 'REVERSED')
    .reduce((sum, p) => sum + (Number(p.amount) || 0), 0);

  await db.updateById('Projects', projectId, {
    quoted_amount: quotedAmount.toFixed(2),
    approved_amount: approvedAmount.toFixed(2),
    final_billed_amount: finalBilledAmount.toFixed(2),
    collected_amount: collectedAmount.toFixed(2),
    updated_at: new Date().toISOString(),
  });
}

// ---------- CUSTOMERS ----------
crmRouter.get('/customers', async (_req, res) => {
  try {
    const [customers, projects, enquiries] = await Promise.all([
      db.getAll('Customers'),
      db.getAll('Projects'),
      db.getAll('Enquiries'),
    ]);
    const activeCustomers = customers
      .filter((c) => c.status !== 'DELETED')
      .sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''))
      .map((c) => ({
        ...c,
        project_count: projects.filter((p) => p.customer_id === c.id && p.status !== 'DELETED').length,
        enquiry_count: enquiries.filter((e) => e.customer_id === c.id && e.status !== 'DELETED').length,
      }));
    res.json({ customers: activeCustomers });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

crmRouter.post('/customers', async (req: AuthedRequest, res) => {
  const parsed = customerSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid customer data' });
    return;
  }
  try {
    const result = await db.withLock(async () => {
      const existing = await db.getAll('Customers');
      const cleanMobile = parsed.data.mobile.replace(/\D/g, '').slice(-10);
      if (cleanMobile.length === 10) {
        const dup = existing.find(
          (c) => c.status !== 'DELETED' && c.mobile.replace(/\D/g, '').slice(-10) === cleanMobile
        );
        if (dup && !req.body.allow_duplicate) {
          throw new Error(
            `A customer with mobile ${parsed.data.mobile} already exists (${dup.name}). Select the existing customer instead of duplicating.`
          );
        }
      }
      const now = new Date().toISOString();
      const row = await db.insert('Customers', {
        id: crypto.randomUUID(),
        ...parsed.data,
        gstin: parsed.data.gstin.toUpperCase(),
        status: 'ACTIVE',
        created_at: now,
        updated_at: now,
      });
      await db.writeAudit({
        actorId: req.user!.id,
        actorName: req.user!.fullName,
        actorRole: req.user!.role,
        action: 'CREATE_CUSTOMER',
        entityType: 'Customer',
        entityId: row.id,
        summary: `Created customer ${row.name} (${row.mobile})`,
      });
      return row;
    });
    res.status(201).json({ customer: result });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

crmRouter.put('/customers/:id', async (req: AuthedRequest, res) => {
  const parsed = customerSchema.partial().safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid customer update' });
    return;
  }
  try {
    const updated = await db.withLock(async () => {
      const row = await db.updateById('Customers', req.params.id, {
        ...parsed.data,
        ...(parsed.data.gstin !== undefined ? { gstin: parsed.data.gstin.toUpperCase() } : {}),
        updated_at: new Date().toISOString(),
      });
      if (!row) throw new Error('Customer not found');
      await db.writeAudit({
        actorId: req.user!.id,
        actorName: req.user!.fullName,
        actorRole: req.user!.role,
        action: 'UPDATE_CUSTOMER',
        entityType: 'Customer',
        entityId: row.id,
        summary: `Updated customer ${row.name}`,
      });
      return row;
    });
    res.json({ customer: updated });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

// ---------- ENQUIRIES ----------
crmRouter.get('/enquiries', async (_req, res) => {
  try {
    const [enquiries, customers] = await Promise.all([db.getAll('Enquiries'), db.getAll('Customers')]);
    const custMap = new Map(customers.map((c) => [c.id, c]));
    const rows = enquiries
      .filter((e) => e.status !== 'DELETED')
      .sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''))
      .map((e) => ({
        ...e,
        customer_name: custMap.get(e.customer_id)?.name || 'Unknown Customer',
      }));
    res.json({ enquiries: rows });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

crmRouter.post('/enquiries', async (req: AuthedRequest, res) => {
  const parsed = enquirySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid enquiry data' });
    return;
  }
  try {
    const result = await db.withLock(async () => {
      const now = new Date().toISOString();
      let cust = parsed.data.customer_id
        ? await db.getById('Customers', parsed.data.customer_id)
        : null;

      if (!cust) {
        if (!parsed.data.customer_name || parsed.data.mobile.length < 5) {
          throw new Error('Customer name and valid mobile number are required');
        }
        cust = await db.insert('Customers', {
          id: crypto.randomUUID(),
          name: parsed.data.customer_name,
          mobile: parsed.data.mobile,
          alternate_mobile: parsed.data.alternate_mobile,
          address: parsed.data.address,
          area: parsed.data.area,
          site_address: parsed.data.site_address,
          gstin: parsed.data.gstin.toUpperCase(),
          notes: parsed.data.notes,
          status: 'ACTIVE',
          created_at: now,
          updated_at: now,
        });
        await db.writeAudit({
          actorId: req.user!.id,
          actorName: req.user!.fullName,
          actorRole: req.user!.role,
          action: 'CREATE_CUSTOMER',
          entityType: 'Customer',
          entityId: cust.id,
          summary: `Added customer ${cust.name} (${cust.mobile}) via enquiry`,
        });
      }

      const enquiryNo = await db.nextSequence('ENQ', 'ENQ', 4);
      let projectId = parsed.data.project_id;
      let createdProject = null;

      const roughNum =
        parsed.data.rough_estimate_amount !== '' && parsed.data.rough_estimate_amount !== undefined
          ? Number(parsed.data.rough_estimate_amount) || 0
          : 0;

      if (!projectId && parsed.data.create_project) {
        const projectRef = await db.nextSequence('PRJ', 'PRJ', 4);
        const settings = await db.getBusinessSettings();
        const enabledStages = (settings.projectStages || [])
          .filter((st) => st.active)
          .sort((a, b) => a.order - b.order);
        const roughStage = enabledStages.find((st) => st.name === 'Rough Estimate Given');
        const initialStage =
          (roughNum > 0 && roughStage ? roughStage.name : enabledStages[0]?.name) || 'New Enquiry';
        createdProject = await db.insert('Projects', {
          id: crypto.randomUUID(),
          project_ref: projectRef,
          customer_id: cust.id,
          title: parsed.data.project_title || `${parsed.data.requirement.slice(0, 48)}`,
          site_address: parsed.data.site_address || cust.site_address || cust.address,
          area: parsed.data.area || cust.area,
          stage: initialStage,
          rough_estimate: roughNum > 0 ? roughNum.toFixed(2) : '',
          quoted_amount: '0.00',
          approved_amount: '0.00',
          final_billed_amount: '0.00',
          collected_amount: '0.00',
          measurement_date: '',
          installation_date: '',
          timeline_json: appendTimeline(
            '',
            `Enquiry ${enquiryNo} recorded (${initialStage})`,
            req.user!.fullName,
            roughNum > 0 ? `Manual rough estimate communicated: ₹${roughNum.toLocaleString('en-IN')}` : ''
          ),
          notes: parsed.data.notes || '',
          status: 'ACTIVE',
          created_at: now,
          updated_at: now,
        });
        projectId = createdProject.id;
      }

      const enquiry = await db.insert('Enquiries', {
        id: crypto.randomUUID(),
        enquiry_no: enquiryNo,
        customer_id: cust.id,
        project_id: projectId,
        enquiry_date: parsed.data.enquiry_date || todayISO(),
        mobile: parsed.data.mobile || cust.mobile,
        site_address: parsed.data.site_address || cust.site_address || cust.address,
        area: parsed.data.area || cust.area,
        requirement: parsed.data.requirement,
        window_material_type: parsed.data.window_material_type,
        approx_quantity: parsed.data.approx_quantity,
        description: parsed.data.description,
        rough_estimate_amount: roughNum > 0 ? roughNum.toFixed(2) : '',
        confirmation_status: parsed.data.confirmation_status,
        follow_up_date: parsed.data.follow_up_date,
        notes: parsed.data.notes,
        status: 'ACTIVE',
        created_at: now,
        updated_at: now,
      });

      await db.writeAudit({
        actorId: req.user!.id,
        actorName: req.user!.fullName,
        actorRole: req.user!.role,
        action: 'CREATE_ENQUIRY',
        entityType: 'Enquiry',
        entityId: enquiry.id,
        summary: `Recorded enquiry ${enquiryNo} for ${cust.name}`,
      });

      return { customer: cust, enquiry, project: createdProject };
    });
    res.status(201).json(result);
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

crmRouter.put('/enquiries/:id', async (req: AuthedRequest, res) => {
  try {
    const updated = await db.withLock(async () => {
      const cur = await db.getById('Enquiries', req.params.id);
      if (!cur) throw new Error('Enquiry not found');
      const now = new Date().toISOString();
      const patch: Record<string, string> = { updated_at: now };
      const allowed = [
        'requirement', 'window_material_type', 'approx_quantity', 'description',
        'rough_estimate_amount', 'confirmation_status', 'follow_up_date', 'notes',
        'site_address', 'area',
      ];
      for (const k of allowed) {
        if (req.body[k] !== undefined) patch[k] = String(req.body[k]);
      }
      const row = await db.updateById('Enquiries', req.params.id, patch);

      // Sync linked project stage based on confirmation status
      if (cur.project_id && req.body.confirmation_status) {
        const proj = await db.getById('Projects', cur.project_id);
        if (proj) {
          const statusToStage: Record<string, string> = {
            Interested: 'Customer Interested',
            'Not Interested': 'Cancelled / Lost',
            'Price Accepted': 'Customer Confirmed',
            'Site Measurement Required': 'Measurement Pending',
            'Measurement Scheduled': 'Measurement Scheduled',
            'Measurement Completed': 'Measurements Completed',
          };
          const mappedStage = statusToStage[req.body.confirmation_status];
          const projPatch: Record<string, string> = {
            updated_at: now,
            timeline_json: appendTimeline(
              proj.timeline_json,
              `Enquiry status updated: ${req.body.confirmation_status}`,
              req.user!.fullName,
              req.body.measurement_date ? `Measurement date: ${req.body.measurement_date}` : ''
            ),
          };
          if (mappedStage) projPatch.stage = mappedStage;
          if (req.body.measurement_date) projPatch.measurement_date = String(req.body.measurement_date);
          if (req.body.rough_estimate_amount !== undefined) {
            projPatch.rough_estimate = String(req.body.rough_estimate_amount);
          }
          await db.updateById('Projects', proj.id, projPatch);
        }
      }
      return row;
    });
    res.json({ enquiry: updated });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

// ---------- PROJECTS ----------
crmRouter.get('/projects', async (_req, res) => {
  try {
    const [projects, customers, measurements, docs, payments] = await Promise.all([
      db.getAll('Projects'),
      db.getAll('Customers'),
      db.getAll('Measurements'),
      db.getAll('Window_Documents'),
      db.getAll('Customer_Payments'),
    ]);
    const custMap = new Map(customers.map((c) => [c.id, c]));
    const rows = projects
      .filter((p) => p.status !== 'DELETED')
      .map((p) => {
        const cust = custMap.get(p.customer_id);
        const pDocs = docs.filter((d) => d.project_id === p.id && d.doc_status !== 'CANCELLED');
        const pMeas = measurements.filter((m) => m.project_id === p.id && m.status !== 'DELETED');
        const pPays = payments.filter(
          (pay) => pay.project_id === p.id && pay.source_type === 'WINDOW_PROJECT' && pay.status !== 'REVERSED'
        );
        const billed = Number(p.final_billed_amount || 0);
        const collected = Number(p.collected_amount || 0);
        return {
          ...p,
          customer_name: cust?.name || 'Unknown',
          customer_mobile: cust?.mobile || '',
          customer_gstin: cust?.gstin || '',
          measurement_count: pMeas.length,
          document_count: pDocs.length,
          payment_count: pPays.length,
          outstanding_balance: Math.max(0, Number((billed - collected).toFixed(2))),
        };
      })
      .sort((a, b) =>
        String((b as Record<string, unknown>).updated_at || (b as Record<string, unknown>).created_at || '').localeCompare(
          String((a as Record<string, unknown>).updated_at || (a as Record<string, unknown>).created_at || '')
        )
      );
    res.json({ projects: rows });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

crmRouter.get('/projects/:id', async (req, res) => {
  try {
    const project = await db.getById('Projects', req.params.id);
    if (!project) {
      res.status(404).json({ error: 'Project not found' });
      return;
    }
    const [customer, enquiries, measurements, docs, docItems, payments, issues, usage, wastage] = await Promise.all([
      db.getById('Customers', project.customer_id),
      db.getAll('Enquiries'),
      db.getAll('Measurements'),
      db.getAll('Window_Documents'),
      db.getAll('Window_Document_Items'),
      db.getAll('Customer_Payments'),
      db.getAll('Job_Material_Issues'),
      db.getAll('Job_Material_Usage'),
      db.getAll('Wastage'),
    ]);
    const allProjectDocs = docs
      .filter((d) => d.project_id === project.id && d.doc_status !== 'CANCELLED')
      .sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''));
    const projectDocs = allProjectDocs.filter(
      (d) => d.doc_type !== 'MEASUREMENT_PHOTO' && d.doc_type !== 'MEASUREMENT_PHOTO_CHUNK'
    );
    const measurementPhotos = allProjectDocs
      .filter((d) => d.doc_type === 'MEASUREMENT_PHOTO')
      .map((d) => {
        let meta: Record<string, unknown> = {};
        try {
          meta = d.snapshot_json ? (JSON.parse(d.snapshot_json) as Record<string, unknown>) : {};
        } catch {
          meta = {};
        }
        return {
          id: d.id,
          doc_no: d.doc_no,
          doc_date: d.doc_date,
          fileName: String(meta.fileName || `${d.doc_no || 'photo'}.jpg`),
          mimeType: String(meta.mimeType || 'image/jpeg'),
          fileSize: Number(meta.fileSize || 0),
          width: Number(meta.width || 0),
          height: Number(meta.height || 0),
          notes: String(meta.notes || ''),
          thumbDataUrl: String(meta.thumbDataUrl || ''),
          created_by: d.created_by || '',
          created_at: d.created_at || '',
        };
      });
    const projectDocIds = new Set(projectDocs.map((d) => d.id));
    res.json({
      project,
      customer,
      enquiries: enquiries.filter((e) => e.project_id === project.id && e.status !== 'DELETED'),
      measurements: measurements.filter((m) => m.project_id === project.id && m.status !== 'DELETED'),
      measurementPhotos,
      documents: projectDocs,
      documentItems: docItems.filter((it) => projectDocIds.has(it.document_id)),
      payments: payments
        .filter((p) => p.project_id === project.id && p.source_type === 'WINDOW_PROJECT')
        .sort((a, b) => (b.payment_date || '').localeCompare(a.payment_date || '')),
      materialIssues: issues.filter((i) => i.project_id === project.id && i.status !== 'CANCELLED'),
      materialUsage: usage
        .filter((u) => u.project_id === project.id)
        .sort((a, b) => (b.created_at || '').localeCompare(a.created_at || '')),
      wastage: wastage.filter((w) => w.project_id === project.id),
    });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

crmRouter.post('/projects', async (req: AuthedRequest, res) => {
  const parsed = projectSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid project data' });
    return;
  }
  try {
    const project = await db.withLock(async () => {
      const cust = await db.getById('Customers', parsed.data.customer_id);
      if (!cust) throw new Error('Customer not found');
      const now = new Date().toISOString();
      const projectRef = await db.nextSequence('PRJ', 'PRJ', 4);
      let resolvedStage = parsed.data.stage;
      if (!resolvedStage) {
        const settings = await db.getBusinessSettings();
        const enabledStages = (settings.projectStages || [])
          .filter((st) => st.active)
          .sort((a, b) => a.order - b.order);
        resolvedStage = enabledStages[0]?.name || 'New Enquiry';
      }
      const row = await db.insert('Projects', {
        id: crypto.randomUUID(),
        project_ref: projectRef,
        customer_id: cust.id,
        title: parsed.data.title,
        site_address: parsed.data.site_address || cust.site_address || cust.address,
        area: parsed.data.area || cust.area,
        stage: resolvedStage,
        rough_estimate: String(parsed.data.rough_estimate || ''),
        quoted_amount: '0.00',
        approved_amount: '0.00',
        final_billed_amount: '0.00',
        collected_amount: '0.00',
        measurement_date: parsed.data.measurement_date,
        installation_date: parsed.data.installation_date,
        timeline_json: appendTimeline('', `Project ${projectRef} created (${resolvedStage})`, req.user!.fullName),
        notes: parsed.data.notes,
        status: 'ACTIVE',
        created_at: now,
        updated_at: now,
      });
      await db.writeAudit({
        actorId: req.user!.id,
        actorName: req.user!.fullName,
        actorRole: req.user!.role,
        action: 'CREATE_PROJECT',
        entityType: 'Project',
        entityId: row.id,
        summary: `Created project ${projectRef} for ${cust.name}`,
      });
      return row;
    });
    res.status(201).json({ project });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

crmRouter.put('/projects/:id', async (req: AuthedRequest, res) => {
  try {
    const updated = await db.withLock(async () => {
      const cur = await db.getById('Projects', req.params.id);
      if (!cur) throw new Error('Project not found');
      const now = new Date().toISOString();
      const patch: Record<string, string> = { updated_at: now };
      const fields = [
        'title',
        'site_address',
        'area',
        'stage',
        'rough_estimate',
        'quoted_amount',
        'approved_amount',
        'final_billed_amount',
        'measurement_date',
        'installation_date',
        'notes',
      ];
      for (const f of fields) {
        if (req.body[f] !== undefined) {
          if (['rough_estimate', 'quoted_amount', 'approved_amount', 'final_billed_amount'].includes(f)) {
            const num = Number(req.body[f]);
            patch[f] = Number.isFinite(num) && num >= 0 ? num.toFixed(2) : '0.00';
          } else {
            patch[f] = String(req.body[f]);
          }
        }
      }
      const amountChanges: string[] = [];
      if (req.body.quoted_amount !== undefined && patch.quoted_amount !== cur.quoted_amount) {
        amountChanges.push(`Quoted: ₹${Number(patch.quoted_amount).toLocaleString('en-IN')}`);
      }
      if (req.body.approved_amount !== undefined && patch.approved_amount !== cur.approved_amount) {
        amountChanges.push(`Approved: ₹${Number(patch.approved_amount).toLocaleString('en-IN')}`);
      }
      if (req.body.final_billed_amount !== undefined && patch.final_billed_amount !== cur.final_billed_amount) {
        amountChanges.push(`Total Bill: ₹${Number(patch.final_billed_amount).toLocaleString('en-IN')}`);
      }
      if (amountChanges.length > 0) {
        patch.timeline_json = appendTimeline(
          patch.timeline_json || cur.timeline_json,
          `Project amounts updated (${amountChanges.join(' · ')})`,
          req.user!.fullName,
          req.body.timeline_note || ''
        );
      }
      if (req.body.stage && req.body.stage !== cur.stage) {
        patch.timeline_json = appendTimeline(
          patch.timeline_json || cur.timeline_json,
          `Stage moved: ${cur.stage} → ${req.body.stage}`,
          req.user!.fullName,
          req.body.timeline_note || ''
        );
      } else if (req.body.timeline_note && !patch.timeline_json) {
        patch.timeline_json = appendTimeline(cur.timeline_json, 'Note added', req.user!.fullName, req.body.timeline_note);
      }
      const row = await db.updateById('Projects', cur.id, patch);
      await db.writeAudit({
        actorId: req.user!.id,
        actorName: req.user!.fullName,
        actorRole: req.user!.role,
        action: 'UPDATE_PROJECT',
        entityType: 'Project',
        entityId: cur.id,
        summary: `Updated project ${cur.project_ref}${req.body.stage ? ` to ${req.body.stage}` : ''}${
          req.body.final_billed_amount !== undefined ? ` · Bill ₹${patch.final_billed_amount}` : ''
        }`,
      });
      return row;
    });
    res.json({ project: updated });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

// ---------- MEASUREMENTS ----------
crmRouter.get('/measurements', async (req, res) => {
  try {
    const all = await db.getAll('Measurements');
    const projectId = String(req.query.project_id || '');
    const rows = all
      .filter((m) => m.status !== 'DELETED' && (!projectId || m.project_id === projectId))
      .sort((a, b) => (a.created_at || '').localeCompare(b.created_at || ''));
    res.json({ measurements: rows });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

crmRouter.post('/measurements', async (req: AuthedRequest, res) => {
  const parsed = measurementSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid measurement' });
    return;
  }
  try {
    const row = await db.withLock(async () => {
      const d = parsed.data;
      const wExact = convertToDecimalFeet(d.width_raw, d.unit as MeasurementUnit);
      const hExact = convertToDecimalFeet(d.height_raw, d.unit as MeasurementUnit);
      if (wExact <= 0 || hExact <= 0) {
        throw new Error('Width and height must be positive numbers');
      }
      const wBill =
        d.unit === 'ft'
          ? Number(wExact.toFixed(4))
          : applyMeasurementRounding(wExact, d.width_round_rule as RoundingRule, d.width_custom_ft);
      const hBill =
        d.unit === 'ft'
          ? Number(hExact.toFixed(4))
          : applyMeasurementRounding(hExact, d.height_round_rule as RoundingRule, d.height_custom_ft);

      const sqftUnit = Number((wBill * hBill).toFixed(4));
      const totalSqft = Number((sqftUnit * d.quantity).toFixed(4));
      const now = new Date().toISOString();

      const inserted = await db.insert('Measurements', {
        id: crypto.randomUUID(),
        customer_id: d.customer_id,
        project_id: d.project_id,
        window_code: d.window_code,
        room_location: d.room_location,
        material: d.material,
        window_type: d.window_type,
        width_raw: String(d.width_raw),
        height_raw: String(d.height_raw),
        unit: d.unit,
        width_round_rule: d.width_round_rule,
        height_round_rule: d.height_round_rule,
        width_custom_ft: String(d.width_custom_ft || ''),
        height_custom_ft: String(d.height_custom_ft || ''),
        width_exact_ft: wExact.toFixed(4),
        height_exact_ft: hExact.toFixed(4),
        width_billable_ft: wBill.toFixed(2),
        height_billable_ft: hBill.toFixed(2),
        quantity: String(d.quantity),
        sqft_per_unit: sqftUnit.toFixed(2),
        total_sqft: totalSqft.toFixed(2),
        measurement_date: d.measurement_date || todayISO(),
        notes: d.notes,
        status: 'ACTIVE',
        created_at: now,
        updated_at: now,
      });

      const proj = await db.getById('Projects', d.project_id);
      if (proj) {
        await db.updateById('Projects', proj.id, {
          timeline_json: appendTimeline(
            proj.timeline_json,
            `Measurement recorded: ${d.window_code} (${d.width_raw}×${d.height_raw} ${d.unit} → ${wBill.toFixed(2)}×${hBill.toFixed(2)} ft, ${totalSqft.toFixed(2)} sq.ft.)`,
            req.user!.fullName
          ),
          updated_at: now,
        });
      }
      return inserted;
    });
    res.status(201).json({ measurement: row });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

crmRouter.delete('/measurements/:id', async (req: AuthedRequest, res) => {
  try {
    await db.withLock(async () => {
      await db.updateById('Measurements', req.params.id, {
        status: 'DELETED',
        updated_at: new Date().toISOString(),
      });
    });
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

// ---------- WINDOW DOCUMENTS (E -> E-R# -> FE -> B) ----------
crmRouter.get('/window-documents', async (req, res) => {
  try {
    const projectId = String(req.query.project_id || '');
    const customerId = String(req.query.customer_id || '');
    const docs = await db.getAll('Window_Documents');
    const filtered = docs
      .filter((d) => {
        if (d.doc_status === 'CANCELLED') return false;
        if (d.doc_type === 'MEASUREMENT_PHOTO' || d.doc_type === 'MEASUREMENT_PHOTO_CHUNK') return false;
        if (projectId && d.project_id !== projectId) return false;
        if (customerId && d.customer_id !== customerId) return false;
        return true;
      })
      .sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''));
    res.json({ documents: filtered });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

crmRouter.post('/window-documents', async (req: AuthedRequest, res) => {
  try {
    const result = await db.withLock(async () => {
      const body = req.body || {};
      const docType: 'E' | 'E_REV' | 'FE' | 'B' = body.doc_type || 'E';
      const settings = await db.getBusinessSettings();
      const now = new Date().toISOString();

      let projectId = String(body.project_id || '');
      let customerId = String(body.customer_id || '');
      let projectRef = String(body.project_ref || '');

      if (projectId) {
        const proj = await db.getById('Projects', projectId);
        if (proj) {
          projectRef = proj.project_ref;
          customerId = proj.customer_id;
        }
      }

      const allDocs = await db.getAll('Window_Documents');
      const projectDocs = projectId
        ? allDocs.filter((d) => d.project_id === projectId && d.doc_status !== 'CANCELLED')
        : [];

      let docNo = String(body.doc_no || '').trim();
      let revisionNo = 0;
      let parentDocId = String(body.parent_doc_id || '');

      // Enforce E -> E-R# -> FE -> B numbering without ever overwriting older revisions
      if (docType === 'E') {
        const seqNo = await db.nextSequence('E', settings.prefixEstimate || 'E', 4);
        docNo = seqNo;
      } else if (docType === 'E_REV') {
        const baseE =
          projectDocs.find((d) => d.id === parentDocId) ||
          projectDocs.find((d) => d.doc_type === 'E') ||
          allDocs.find((d) => d.id === parentDocId);
        const baseDocNo = baseE ? baseE.doc_no.replace(/-R\d+$/i, '') : await db.nextSequence('E', settings.prefixEstimate || 'E', 4);
        parentDocId = baseE?.id || parentDocId;
        const existingRevs = allDocs.filter(
          (d) => d.doc_no.startsWith(`${baseDocNo}-R`) && d.doc_status !== 'CANCELLED'
        );
        revisionNo = existingRevs.length + 1;
        docNo = `${baseDocNo}-R${revisionNo}`;
      } else if (docType === 'FE') {
        const baseE = projectDocs.find((d) => d.doc_type === 'E');
        parentDocId = baseE?.id || parentDocId;
        if (baseE) {
          const baseNum = baseE.doc_no.replace(/^[A-Z]+-/i, '').replace(/-R\d+$/i, '');
          docNo = `${settings.prefixFinalEstimate || 'FE'}-${baseNum}`;
        } else {
          docNo = await db.nextSequence('FE', settings.prefixFinalEstimate || 'FE', 4);
        }
      } else if (docType === 'B') {
        const baseFE = projectDocs.find((d) => d.doc_type === 'FE') || projectDocs.find((d) => d.doc_type === 'E');
        parentDocId = baseFE?.id || parentDocId;
        if (baseFE) {
          const baseNum = baseFE.doc_no.replace(/^[A-Z]+-/i, '').replace(/-R\d+$/i, '');
          docNo = `${settings.prefixFinalBill || 'B'}-${baseNum}`;
        } else {
          docNo = await db.nextSequence('B', settings.prefixFinalBill || 'B', 4);
        }
      }

      const summary = body.summary || {};
      const snapshot = body.snapshot || {};
      const docId = crypto.randomUUID();
      const grandTotal = Number(summary.grand || 0);
      const advPaid = Number(summary.advPaid || 0);
      const balanceDue = Number(summary.finalDisplay ?? Math.max(0, grandTotal - advPaid));

      const docRow = await db.insert('Window_Documents', {
        id: docId,
        doc_no: docNo,
        doc_type: docType,
        revision_no: String(revisionNo),
        parent_doc_id: parentDocId,
        project_ref: projectRef,
        customer_id: customerId,
        project_id: projectId,
        doc_date: snapshot.quoteDate || todayISO(),
        validity: snapshot.quoteValidity || settings.quotationValidity,
        party_name: snapshot.partyName || '',
        party_phone: snapshot.partyPhone || '',
        party_gstin: snapshot.partyGstin || '',
        party_address: snapshot.partyAddress || '',
        gst_type: summary.gstType || snapshot.gstType || 'CGST_SGST',
        gst_rate: String(summary.gstRate ?? snapshot.gstRate ?? 18),
        discount_pct: String(summary.discPct || 0),
        discount_amount: Number(summary.discAmt || 0).toFixed(2),
        transport_cost: Number(summary.transport || 0).toFixed(2),
        misc_charges_json: JSON.stringify(summary.miscCharges || []),
        basic_value: Number(summary.basic || 0).toFixed(2),
        taxable_value: Number(summary.taxable || 0).toFixed(2),
        cgst: Number(summary.cgst || 0).toFixed(2),
        sgst: Number(summary.sgst || 0).toFixed(2),
        igst: Number(summary.igst || 0).toFixed(2),
        round_off: Number(summary.roundOff || 0).toFixed(2),
        grand_total: grandTotal.toFixed(2),
        advance_paid: advPaid.toFixed(2),
        balance_due: balanceDue.toFixed(2),
        total_pcs: String(summary.totalPcs || 0),
        total_area: Number(summary.totalArea || 0).toFixed(2),
        snapshot_json: JSON.stringify({ ...snapshot, quoteNo: docNo }),
        doc_status: 'ACTIVE',
        created_by: req.user!.fullName,
        created_at: now,
        updated_at: now,
      });

      const itemsList = Array.isArray(snapshot.items) ? snapshot.items : [];
      if (itemsList.length > 0) {
        const itemRows = itemsList.map((it: Record<string, unknown>, idx: number) => ({
          id: crypto.randomUUID(),
          document_id: docId,
          doc_no: docNo,
          code: String(it.code || `W${idx + 1}`),
          material: String(it.material || 'uPVC'),
          window_type: String(it.type || 'sliding3'),
          name: String(it.name || ''),
          location: String(it.location || ''),
          dim_unit: String(it.dimUnit || 'in'),
          width_raw: String(it.width ?? ''),
          height_raw: String(it.height ?? ''),
          width_ft: String(it.billedW ?? ''),
          height_ft: String(it.billedH ?? ''),
          qty: String(it.qty || 1),
          sqft_per_unit: String(it.sqftPerUnit ?? ''),
          total_sqft: String(it.totalSqft ?? ''),
          pricing_mode: String(it.pricingMode || 'sqft'),
          rate: String(it.rate || 0),
          line_amount: String(it.lineAmount || 0),
          color: String(it.color || ''),
          profile: String(it.profile || ''),
          glass: String(it.glass || ''),
          mesh: String(it.mesh || ''),
          created_at: now,
        }));
        await db.insertMany('Window_Document_Items', itemRows);
      }

      if (projectId) {
        const proj = await db.getById('Projects', projectId);
        if (proj) {
          const nextStageMap: Record<string, string> = {
            E: 'First Quotation Sent',
            E_REV: 'Revised Quotation Sent',
            FE: 'Final Quotation Approved',
            B: 'Final Bill Generated',
          };
          await db.updateById('Projects', projectId, {
            stage: nextStageMap[docType] || proj.stage,
            timeline_json: appendTimeline(
              proj.timeline_json,
              `${docNo} (${docType}) generated — ₹${grandTotal.toLocaleString('en-IN')}`,
              req.user!.fullName
            ),
            updated_at: now,
          });
          await recomputeProjectFinancials(projectId);
        }
      }

      await db.writeAudit({
        actorId: req.user!.id,
        actorName: req.user!.fullName,
        actorRole: req.user!.role,
        action: `CREATE_WINDOW_DOC_${docType}`,
        entityType: 'Window_Document',
        entityId: docId,
        summary: `Saved ${docNo} for ${snapshot.partyName || 'Client'} (₹${grandTotal.toFixed(2)})`,
      });

      return docRow;
    });
    res.status(201).json({ document: result });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

// ---------- CUSTOMER PAYMENTS (Window & Hardware) ----------
crmRouter.get('/customer-payments', async (req, res) => {
  try {
    const projectId = String(req.query.project_id || '');
    const hardwareSaleId = String(req.query.hardware_sale_id || '');
    const [payments, customers, projects, hwSales] = await Promise.all([
      db.getAll('Customer_Payments'),
      db.getAll('Customers'),
      db.getAll('Projects'),
      db.getAll('Hardware_Sales'),
    ]);
    const custMap = new Map(customers.map((c) => [c.id, c]));
    const activeProjectIds = new Set(projects.filter((p) => p.status !== 'DELETED').map((p) => p.id));
    const activeHwSaleIds = new Set(hwSales.filter((s) => s.status !== 'CANCELLED').map((s) => s.id));

    const rows = payments
      .filter((p) => {
        if (p.status === 'REVERSED') return false;
        if (p.source_type === 'WINDOW_PROJECT' && p.project_id && !activeProjectIds.has(p.project_id)) {
          return false;
        }
        if (p.source_type === 'HARDWARE_SALE' && p.hardware_sale_id && !activeHwSaleIds.has(p.hardware_sale_id)) {
          return false;
        }
        if (projectId && p.project_id !== projectId) return false;
        if (hardwareSaleId && p.hardware_sale_id !== hardwareSaleId) return false;
        return true;
      })
      .sort((a, b) => (b.payment_date || '').localeCompare(a.payment_date || ''))
      .map((p) => ({
        ...p,
        customer_name: custMap.get(p.customer_id)?.name || 'Walk-in Customer',
      }));
    res.json({ payments: rows });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

crmRouter.post('/customer-payments', async (req: AuthedRequest, res) => {
  const parsed = paymentSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid payment entry' });
    return;
  }
  try {
    const payment = await db.withLock(async () => {
      const d = parsed.data;
      const existingPays = await db.getAll('Customer_Payments');

      // Duplicate payment prevention via idempotency key
      if (d.idempotency_key) {
        const dup = existingPays.find(
          (p) => p.idempotency_key === d.idempotency_key && p.status !== 'REVERSED'
        );
        if (dup) {
          return dup;
        }
      }

      const settings = await db.getBusinessSettings();
      const receiptNo = await db.nextSequence('RCP', settings.prefixReceipt || 'RCP', 4);
      const now = new Date().toISOString();
      const payDate = d.payment_date || todayISO();

      let partyName = 'Walk-in Customer';
      let customerId = d.customer_id;

      if (d.source_type === 'WINDOW_PROJECT' && d.project_id) {
        const proj = await db.getById('Projects', d.project_id);
        if (!proj) throw new Error('Linked project not found');
        customerId = proj.customer_id;
        const cust = await db.getById('Customers', customerId);
        partyName = cust?.name || 'Customer';
      } else if (d.source_type === 'HARDWARE_SALE' && d.hardware_sale_id) {
        const sale = await db.getById('Hardware_Sales', d.hardware_sale_id);
        if (!sale) throw new Error('Linked hardware invoice not found');
        partyName = sale.customer_name || 'Walk-in Customer';
        customerId = sale.customer_id || customerId;
        const currentPaid = Number(sale.paid_amount || 0);
        const total = Number(sale.grand_total || 0);
        const nextPaid = Number((currentPaid + d.amount).toFixed(2));
        if (nextPaid > total + 0.05) {
          throw new Error(`Payment exceeds remaining invoice balance (₹${Math.max(0, total - currentPaid).toFixed(2)})`);
        }
        const nextOutstanding = Math.max(0, Number((total - nextPaid).toFixed(2)));
        const nextStatus = nextOutstanding <= 0.01 ? 'Fully Paid' : 'Partially Paid';
        await db.updateById('Hardware_Sales', sale.id, {
          paid_amount: nextPaid.toFixed(2),
          outstanding_amount: nextOutstanding.toFixed(2),
          payment_status: nextStatus,
          updated_at: now,
        });
      }

      const payRow = await db.insert('Customer_Payments', {
        id: crypto.randomUUID(),
        receipt_no: receiptNo,
        customer_id: customerId,
        project_id: d.project_id,
        document_id: d.document_id,
        hardware_sale_id: d.hardware_sale_id,
        source_type: d.source_type,
        payment_date: payDate,
        amount: d.amount.toFixed(2),
        payment_method: d.payment_method,
        reference_no: d.reference_no,
        payment_category: d.payment_category,
        notes: d.notes,
        idempotency_key: d.idempotency_key || crypto.randomUUID(),
        status: 'ACTIVE',
        created_by: req.user!.fullName,
        created_at: now,
      });

      // Automatically record single cash collection entry in Income_Entries (never double-counted)
      await db.insert('Income_Entries', {
        id: crypto.randomUUID(),
        entry_date: payDate,
        category: d.source_type === 'WINDOW_PROJECT' ? 'Window income' : 'Hardware income',
        source_type: 'CUSTOMER_PAYMENT',
        source_id: payRow.id,
        reference_no: receiptNo,
        party_name: partyName,
        description:
          d.source_type === 'WINDOW_PROJECT'
            ? `${d.payment_category} payment received (${receiptNo})`
            : `Hardware invoice payment (${receiptNo})`,
        amount: d.amount.toFixed(2),
        payment_method: d.payment_method,
        notes: d.notes,
        status: 'ACTIVE',
        created_by: req.user!.fullName,
        created_at: now,
      });

      if (d.source_type === 'WINDOW_PROJECT' && d.project_id) {
        await recomputeProjectFinancials(d.project_id);
        const proj = await db.getById('Projects', d.project_id);
        if (proj) {
          const billed = Number(proj.final_billed_amount || 0);
          const collected = Number(proj.collected_amount || 0);
          let nextStage = proj.stage;
          if (d.payment_category === 'Advance' && billed === 0) {
            nextStage = 'Advance Received';
          } else if (billed > 0 && collected >= billed - 0.01) {
            nextStage = 'Fully Paid';
          } else if (billed > 0 && collected > 0) {
            nextStage = 'Partially Paid';
          }
          await db.updateById('Projects', proj.id, {
            stage: nextStage,
            timeline_json: appendTimeline(
              proj.timeline_json,
              `${d.payment_category} payment ${receiptNo}: ₹${d.amount.toLocaleString('en-IN')} (${d.payment_method})`,
              req.user!.fullName,
              d.notes
            ),
            updated_at: now,
          });
        }
      }

      await db.writeAudit({
        actorId: req.user!.id,
        actorName: req.user!.fullName,
        actorRole: req.user!.role,
        action: 'RECORD_CUSTOMER_PAYMENT',
        entityType: 'Customer_Payment',
        entityId: payRow.id,
        summary: `Recorded ${receiptNo} of ₹${d.amount.toFixed(2)} from ${partyName}`,
      });

      return payRow;
    });
    res.status(201).json({ payment });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

// ---------- CASCADE DELETE HELPER ----------
async function cascadeDeleteProjectData(projectId: string) {
  const [payments, incomes, measurements, docs, docItems, matUsage, wastage, issues, expenses] = await Promise.all([
    db.getAll('Customer_Payments'),
    db.getAll('Income_Entries'),
    db.getAll('Measurements'),
    db.getAll('Window_Documents'),
    db.getAll('Window_Document_Items'),
    db.getAll('Job_Material_Usage'),
    db.getAll('Wastage'),
    db.getAll('Job_Material_Issues'),
    db.getAll('Expense_Entries'),
  ]);

  const projPayments = payments.filter((p) => p.project_id === projectId);
  const deletedPayIds = new Set(projPayments.map((p) => p.id));
  for (const pay of projPayments) {
    await db.deleteById('Customer_Payments', pay.id);
  }
  for (const inc of incomes) {
    if (inc.source_type === 'CUSTOMER_PAYMENT' && deletedPayIds.has(inc.source_id)) {
      await db.deleteById('Income_Entries', inc.id);
    }
  }

  for (const m of measurements.filter((x) => x.project_id === projectId)) {
    await db.deleteById('Measurements', m.id);
  }

  const projDocs = docs.filter((d) => d.project_id === projectId);
  const deletedDocIds = new Set(projDocs.map((d) => d.id));
  for (const d of projDocs) {
    if (d.doc_type === 'UPLOADED_PDF') {
      try {
        const meta = d.snapshot_json ? JSON.parse(d.snapshot_json) : {};
        const filePath = resolveConfinedPdfPath(meta.storedFile || `${d.id}.pdf`);
        if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
      } catch {
        // ignore missing file on disk
      }
    }
    await db.deleteById('Window_Documents', d.id);
  }
  for (const item of docItems.filter((it) => deletedDocIds.has(it.document_id))) {
    await db.deleteById('Window_Document_Items', item.id);
  }

  for (const u of matUsage.filter((x) => x.project_id === projectId)) {
    await db.deleteById('Job_Material_Usage', u.id);
  }
  for (const w of wastage.filter((x) => x.project_id === projectId)) {
    await db.deleteById('Wastage', w.id);
  }
  for (const iss of issues.filter((x) => x.project_id === projectId)) {
    await db.deleteById('Job_Material_Issues', iss.id);
  }
  for (const exp of expenses.filter((x) => x.project_id === projectId)) {
    await db.deleteById('Expense_Entries', exp.id);
  }

  await db.deleteById('Projects', projectId);
}

// ---------- DELETE CUSTOMER / ENQUIRY / PROJECT ----------
crmRouter.delete('/customers/:id', async (req: AuthedRequest, res) => {
  try {
    await db.withLock(async () => {
      const existing = await db.getById('Customers', req.params.id);
      if (!existing) throw new Error('Customer not found');

      const [projects, enquiries, payments, incomes, hwSales, hwSaleItems] = await Promise.all([
        db.getAll('Projects'),
        db.getAll('Enquiries'),
        db.getAll('Customer_Payments'),
        db.getAll('Income_Entries'),
        db.getAll('Hardware_Sales'),
        db.getAll('Hardware_Sale_Items'),
      ]);

      // Cascade-delete all projects and their cash flows for this customer
      const custProjects = projects.filter((p) => p.customer_id === req.params.id);
      for (const proj of custProjects) {
        await cascadeDeleteProjectData(proj.id);
      }

      // Cascade-delete all hardware sales (and restore remaining stock if active) for this customer
      const now = new Date().toISOString();
      const custSales = hwSales.filter((s) => s.customer_id === req.params.id);
      const custSaleIds = new Set(custSales.map((s) => s.id));
      for (const sale of custSales) {
        const sItems = hwSaleItems.filter((it) => it.sale_id === sale.id);
        if (sale.status !== 'CANCELLED') {
          for (const it of sItems) {
            const qty = Number(it.qty || 0);
            if (qty > 0 && it.inventory_id) {
              const inv = await db.getById('Inventory_Master', it.inventory_id);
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
        for (const it of sItems) {
          await db.deleteById('Hardware_Sale_Items', it.id);
        }
        await db.deleteById('Hardware_Sales', sale.id);
      }

      // Remove linked enquiries
      for (const enq of enquiries.filter((e) => e.customer_id === req.params.id)) {
        await db.deleteById('Enquiries', enq.id);
      }

      // Remove ALL remaining customer payments (Window + Hardware) & linked income entries
      const remPayments = payments.filter(
        (p) => p.customer_id === req.params.id || (p.hardware_sale_id && custSaleIds.has(p.hardware_sale_id))
      );
      const remPayIds = new Set(remPayments.map((p) => p.id));
      for (const pay of remPayments) {
        await db.deleteById('Customer_Payments', pay.id);
      }
      for (const inc of incomes) {
        if (inc.source_type === 'CUSTOMER_PAYMENT' && remPayIds.has(inc.source_id)) {
          await db.deleteById('Income_Entries', inc.id);
        }
      }

      await db.deleteById('Customers', req.params.id);
      await db.writeAudit({
        actorId: req.user!.id,
        actorName: req.user!.fullName,
        actorRole: req.user!.role,
        action: 'DELETE_CUSTOMER',
        entityType: 'Customer',
        entityId: req.params.id,
        summary: `Removed customer ${existing.name} and all linked projects, hardware sales, and cash flows`,
      });
    });
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

crmRouter.delete('/enquiries/:id', async (req: AuthedRequest, res) => {
  try {
    await db.withLock(async () => {
      const existing = await db.getById('Enquiries', req.params.id);
      if (!existing) throw new Error('Enquiry not found');
      await db.deleteById('Enquiries', req.params.id);
      await db.writeAudit({
        actorId: req.user!.id,
        actorName: req.user!.fullName,
        actorRole: req.user!.role,
        action: 'DELETE_ENQUIRY',
        entityType: 'Enquiry',
        entityId: req.params.id,
        summary: `Removed enquiry ${existing.enquiry_no}`,
      });
    });
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

crmRouter.delete('/projects/:id', async (req: AuthedRequest, res) => {
  try {
    await db.withLock(async () => {
      const existing = await db.getById('Projects', req.params.id);
      if (!existing) throw new Error('Project not found');
      await cascadeDeleteProjectData(req.params.id);
      await db.writeAudit({
        actorId: req.user!.id,
        actorName: req.user!.fullName,
        actorRole: req.user!.role,
        action: 'DELETE_PROJECT',
        entityType: 'Project',
        entityId: req.params.id,
        summary: `Removed project ${existing.project_ref} (${existing.title}) and all linked cash flows`,
      });
    });
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

// ---------- UPDATE MEASUREMENT ----------
crmRouter.put('/measurements/:id', async (req: AuthedRequest, res) => {
  const parsed = measurementSchema.partial().safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid measurement update' });
    return;
  }
  try {
    const updated = await db.withLock(async () => {
      const cur = await db.getById('Measurements', req.params.id);
      if (!cur) throw new Error('Measurement not found');
      const d = parsed.data;
      const unit = (d.unit || cur.unit || 'in') as MeasurementUnit;
      const wRaw = d.width_raw !== undefined ? String(d.width_raw) : cur.width_raw;
      const hRaw = d.height_raw !== undefined ? String(d.height_raw) : cur.height_raw;
      const wRule = (d.width_round_rule || cur.width_round_rule || 'ceil05') as RoundingRule;
      const hRule = (d.height_round_rule || cur.height_round_rule || 'ceil05') as RoundingRule;
      const wCustom = d.width_custom_ft !== undefined ? String(d.width_custom_ft) : cur.width_custom_ft;
      const hCustom = d.height_custom_ft !== undefined ? String(d.height_custom_ft) : cur.height_custom_ft;
      const qty = d.quantity !== undefined ? Math.max(1, Number(d.quantity)) : Math.max(1, Number(cur.quantity || 1));

      const wExact = convertToDecimalFeet(wRaw, unit);
      const hExact = convertToDecimalFeet(hRaw, unit);
      const wBill = unit === 'ft' ? wExact : applyMeasurementRounding(wExact, wRule, wCustom);
      const hBill = unit === 'ft' ? hExact : applyMeasurementRounding(hExact, hRule, hCustom);
      const sqftPerUnit = Number((wBill * hBill).toFixed(4));
      const totalSqft = Number((sqftPerUnit * qty).toFixed(4));

      const row = await db.updateById('Measurements', cur.id, {
        window_code: d.window_code !== undefined ? d.window_code : cur.window_code,
        room_location: d.room_location !== undefined ? d.room_location : cur.room_location,
        material: d.material !== undefined ? d.material : cur.material,
        window_type: d.window_type !== undefined ? d.window_type : cur.window_type,
        width_raw: wRaw,
        height_raw: hRaw,
        unit,
        width_round_rule: wRule,
        height_round_rule: hRule,
        width_custom_ft: wCustom,
        height_custom_ft: hCustom,
        width_exact_ft: wExact.toFixed(4),
        height_exact_ft: hExact.toFixed(4),
        width_billable_ft: wBill.toFixed(2),
        height_billable_ft: hBill.toFixed(2),
        quantity: String(qty),
        sqft_per_unit: sqftPerUnit.toFixed(2),
        total_sqft: totalSqft.toFixed(2),
        measurement_date: d.measurement_date !== undefined ? d.measurement_date : cur.measurement_date,
        notes: d.notes !== undefined ? d.notes : cur.notes,
      });
      return row;
    });
    res.json({ measurement: updated });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

// ---------- UPDATE & DELETE CUSTOMER PAYMENTS ----------
crmRouter.put('/customer-payments/:id', async (req: AuthedRequest, res) => {
  const schema = z.object({
    payment_date: z.string().trim().optional(),
    amount: z.coerce.number().positive('Amount must be greater than 0').optional(),
    payment_method: z.string().trim().optional(),
    payment_category: z.enum(['Advance', 'Partial', 'Final']).optional(),
    reference_no: z.string().trim().optional(),
    notes: z.string().trim().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid payment update' });
    return;
  }
  try {
    const updated = await db.withLock(async () => {
      const cur = await db.getById('Customer_Payments', req.params.id);
      if (!cur) throw new Error('Payment record not found');
      const d = parsed.data;
      const nextAmt = d.amount !== undefined ? d.amount.toFixed(2) : cur.amount;
      const nextDate = d.payment_date || cur.payment_date;
      const nextMethod = d.payment_method || cur.payment_method;
      const nextCategory = d.payment_category || cur.payment_category;
      const nextRef = d.reference_no !== undefined ? d.reference_no : cur.reference_no;
      const nextNotes = d.notes !== undefined ? d.notes : cur.notes;

      const row = await db.updateById('Customer_Payments', cur.id, {
        payment_date: nextDate,
        amount: nextAmt,
        payment_method: nextMethod,
        payment_category: nextCategory,
        reference_no: nextRef,
        notes: nextNotes,
      });

      // Keep linked Income_Entries row synchronized
      const incomes = await db.getAll('Income_Entries');
      const linkedIncome = incomes.find((inc) => inc.source_type === 'CUSTOMER_PAYMENT' && inc.source_id === cur.id);
      if (linkedIncome) {
        await db.updateById('Income_Entries', linkedIncome.id, {
          entry_date: nextDate,
          amount: nextAmt,
          payment_method: nextMethod,
          notes: nextNotes,
        });
      }

      if (cur.source_type === 'WINDOW_PROJECT' && cur.project_id) {
        await recomputeProjectFinancials(cur.project_id);
      }

      await db.writeAudit({
        actorId: req.user!.id,
        actorName: req.user!.fullName,
        actorRole: req.user!.role,
        action: 'UPDATE_CUSTOMER_PAYMENT',
        entityType: 'Customer_Payment',
        entityId: cur.id,
        summary: `Updated payment ${cur.receipt_no} to ₹${nextAmt}`,
      });

      return row;
    });
    res.json({ payment: updated });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

crmRouter.delete('/customer-payments/:id', async (req: AuthedRequest, res) => {
  try {
    await db.withLock(async () => {
      const cur = await db.getById('Customer_Payments', req.params.id);
      if (!cur) throw new Error('Payment record not found');

      await db.deleteById('Customer_Payments', cur.id);

      const incomes = await db.getAll('Income_Entries');
      const linkedIncome = incomes.find((inc) => inc.source_type === 'CUSTOMER_PAYMENT' && inc.source_id === cur.id);
      if (linkedIncome) {
        await db.deleteById('Income_Entries', linkedIncome.id);
      }

      if (cur.source_type === 'WINDOW_PROJECT' && cur.project_id) {
        await recomputeProjectFinancials(cur.project_id);
      }

      await db.writeAudit({
        actorId: req.user!.id,
        actorName: req.user!.fullName,
        actorRole: req.user!.role,
        action: 'DELETE_CUSTOMER_PAYMENT',
        entityType: 'Customer_Payment',
        entityId: cur.id,
        summary: `Removed payment ${cur.receipt_no} (₹${cur.amount})`,
      });
    });
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

// ---------- PROJECT UPLOADED BILL PDFs (UPLOAD / VIEW / DELETE) ----------
const uploadPdfSchema = z.object({
  fileName: z.string().trim().min(1, 'File name is required'),
  fileDataBase64: z.string().min(10, 'PDF content is required'),
  docDate: z.string().trim().optional(),
  billAmount: z.coerce.number().min(0).optional(),
  notes: z.string().trim().optional().default(''),
});

crmRouter.post('/projects/:id/pdfs', async (req: AuthedRequest, res) => {
  const parsed = uploadPdfSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid PDF upload' });
    return;
  }
  try {
    const docRow = await db.withLock(async () => {
      const proj = await db.getById('Projects', req.params.id);
      if (!proj) throw new Error('Project not found');
      const cust = await db.getById('Customers', proj.customer_id);

      // Decode base64 payload (strip optional data:application/pdf;base64, prefix)
      const cleanedB64 = parsed.data.fileDataBase64.replace(/^data:application\/pdf;base64,/i, '').replace(/\s+/g, '');
      const buf = Buffer.from(cleanedB64, 'base64');
      if (buf.length < 5 || buf.length > MAX_PDF_BYTES) {
        throw new Error('PDF file must be between 1 byte and 10 MB.');
      }
      // Verify real PDF magic header (%PDF-)
      if (buf.subarray(0, 5).toString('ascii') !== '%PDF-') {
        throw new Error('Invalid file format. Please upload a valid PDF document.');
      }

      ensurePdfUploadDir();
      const docId = crypto.randomUUID();
      const storedFile = `${docId}.pdf`;
      const targetPath = resolveConfinedPdfPath(storedFile);
      fs.writeFileSync(targetPath, buf);

      const safeDisplayName = sanitizeDisplayFileName(parsed.data.fileName);
      const docNo = await db.nextSequence('PDF', 'PDF', 4);
      const now = new Date().toISOString();
      const docDate = parsed.data.docDate || todayISO();
      const billAmt =
        parsed.data.billAmount !== undefined
          ? parsed.data.billAmount
          : Number(proj.final_billed_amount || 0);

      const row = await db.insert('Window_Documents', {
        id: docId,
        doc_no: docNo,
        doc_type: 'UPLOADED_PDF',
        revision_no: '1',
        parent_doc_id: '',
        project_ref: proj.project_ref,
        customer_id: proj.customer_id,
        project_id: proj.id,
        doc_date: docDate,
        validity: '',
        party_name: cust?.name || 'Customer',
        party_phone: cust?.mobile || '',
        party_gstin: cust?.gstin || '',
        party_address: proj.site_address || cust?.address || '',
        gst_type: 'NONE',
        gst_rate: '0',
        discount_pct: '0',
        discount_amount: '0',
        transport_cost: '0',
        misc_charges_json: '[]',
        basic_value: billAmt.toFixed(2),
        taxable_value: billAmt.toFixed(2),
        cgst: '0',
        sgst: '0',
        igst: '0',
        round_off: '0',
        grand_total: billAmt.toFixed(2),
        advance_paid: proj.collected_amount || '0',
        balance_due: Math.max(0, billAmt - Number(proj.collected_amount || 0)).toFixed(2),
        total_pcs: '0',
        total_area: '0',
        snapshot_json: JSON.stringify({
          fileName: safeDisplayName,
          storedFile,
          fileSize: buf.length,
          notes: parsed.data.notes,
        }),
        doc_status: 'ACTIVE',
        created_by: req.user!.fullName,
        created_at: now,
        updated_at: now,
      });

      await db.updateById('Projects', proj.id, {
        timeline_json: appendTimeline(
          proj.timeline_json,
          `Uploaded bill PDF ${safeDisplayName} (${docNo})`,
          req.user!.fullName,
          parsed.data.notes
        ),
        updated_at: now,
      });

      await db.writeAudit({
        actorId: req.user!.id,
        actorName: req.user!.fullName,
        actorRole: req.user!.role,
        action: 'UPLOAD_PROJECT_PDF',
        entityType: 'Window_Document',
        entityId: docId,
        summary: `Uploaded PDF ${safeDisplayName} to ${proj.project_ref}`,
      });

      return row;
    });
    res.status(201).json({ document: docRow });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

crmRouter.get('/projects/:id/pdfs/:docId/file', async (req, res) => {
  try {
    const docRow = await db.getById('Window_Documents', req.params.docId);
    if (!docRow || docRow.project_id !== req.params.id || docRow.doc_type !== 'UPLOADED_PDF') {
      res.status(404).json({ error: 'Uploaded PDF not found for this project' });
      return;
    }
    let meta: { fileName?: string; storedFile?: string } = {};
    try {
      meta = docRow.snapshot_json ? JSON.parse(docRow.snapshot_json) : {};
    } catch {
      meta = {};
    }
    const storedFile = meta.storedFile || `${docRow.id}.pdf`;
    const filePath = resolveConfinedPdfPath(storedFile);
    if (!fs.existsSync(filePath)) {
      res.status(404).json({ error: 'PDF file is missing on server storage. Please re-upload.' });
      return;
    }
    const safeName = sanitizeDisplayFileName(meta.fileName || `${docRow.doc_no || 'bill'}.pdf`);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Disposition', `inline; filename="${safeName}"`);
    res.sendFile(filePath);
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

crmRouter.delete('/projects/:id/pdfs/:docId', async (req: AuthedRequest, res) => {
  try {
    await db.withLock(async () => {
      const docRow = await db.getById('Window_Documents', req.params.docId);
      if (!docRow || docRow.project_id !== req.params.id) {
        throw new Error('Document not found for this project');
      }
      if (docRow.doc_type === 'UPLOADED_PDF') {
        try {
          const meta = docRow.snapshot_json ? JSON.parse(docRow.snapshot_json) : {};
          const filePath = resolveConfinedPdfPath(meta.storedFile || `${docRow.id}.pdf`);
          if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
        } catch {
          // continue removing metadata even if file already gone
        }
      }
      await db.deleteById('Window_Documents', docRow.id);
      await db.writeAudit({
        actorId: req.user!.id,
        actorName: req.user!.fullName,
        actorRole: req.user!.role,
        action: 'DELETE_PROJECT_PDF',
        entityType: 'Window_Document',
        entityId: docRow.id,
        summary: `Removed document ${docRow.doc_no} from project`,
      });
    });
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

// ---------- PROJECT MEASUREMENT PHOTOS (PERMANENT GOOGLE SHEETS CHUNKED STORAGE) ----------
const ALLOWED_IMAGE_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_MEASUREMENT_PHOTO_BYTES = 1_500_000; // 1.5 MB compressed image max
const SHEETS_CHUNK_SIZE = 42_000; // safely under Google Sheets 50,000-char per-cell limit

function detectValidImageMime(buf: Buffer): 'image/jpeg' | 'image/png' | 'image/webp' | null {
  if (buf.length < 12) return null;
  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return 'image/png';
  }
  // WebP: RIFF....WEBP
  if (
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }
  return null;
}

const uploadMeasurementPhotoSchema = z.object({
  fileName: z.string().trim().min(1, 'Photo name is required').max(180),
  imageBase64: z.string().min(20, 'Image data is required'),
  thumbDataUrl: z.string().max(32_000).optional().default(''),
  docDate: z.string().trim().optional(),
  notes: z.string().trim().max(500).optional().default(''),
  width: z.coerce.number().int().min(0).max(10000).optional().default(0),
  height: z.coerce.number().int().min(0).max(10000).optional().default(0),
});

crmRouter.post('/projects/:id/measurement-photos', async (req: AuthedRequest, res) => {
  const parsed = uploadMeasurementPhotoSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid photo upload' });
    return;
  }
  try {
    const result = await db.withLock(async () => {
      const proj = await db.getById('Projects', req.params.id);
      if (!proj) throw new Error('Project not found');
      const cust = await db.getById('Customers', proj.customer_id);

      // Strip data URL prefix if present and validate magic bytes
      const cleanedB64 = parsed.data.imageBase64
        .replace(/^data:image\/[a-z0-9.+-]+;base64,/i, '')
        .replace(/\s+/g, '');
      const buf = Buffer.from(cleanedB64, 'base64');
      if (buf.length < 12 || buf.length > MAX_MEASUREMENT_PHOTO_BYTES) {
        throw new Error('Photo must be under 1.5 MB after compression.');
      }

      const detectedMime = detectValidImageMime(buf);
      if (!detectedMime || !ALLOWED_IMAGE_MIME_TYPES.has(detectedMime)) {
        throw new Error('Only JPG, PNG, and WebP photos are supported.');
      }

      // Strictly validate optional thumbnail data URL
      let safeThumb = '';
      if (parsed.data.thumbDataUrl) {
        if (/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(parsed.data.thumbDataUrl)) {
          safeThumb = parsed.data.thumbDataUrl;
        }
      }

      const safeDisplayName = sanitizeDisplayFileName(parsed.data.fileName);
      const photoId = crypto.randomUUID();
      const docNo = await db.nextSequence('PHO', 'PHO', 4);
      const now = new Date().toISOString();
      const docDate = parsed.data.docDate || todayISO();

      const canonicalB64 = buf.toString('base64');
      const chunks: string[] = [];
      for (let i = 0; i < canonicalB64.length; i += SHEETS_CHUNK_SIZE) {
        chunks.push(canonicalB64.slice(i, i + SHEETS_CHUNK_SIZE));
      }

      const baseDocFields = {
        revision_no: '1',
        parent_doc_id: '',
        project_ref: proj.project_ref,
        customer_id: proj.customer_id,
        project_id: proj.id,
        doc_date: docDate,
        validity: '',
        party_name: cust?.name || 'Customer',
        party_phone: cust?.mobile || '',
        party_gstin: '',
        party_address: proj.site_address || cust?.address || '',
        gst_type: 'NONE',
        gst_rate: '0',
        discount_pct: '0',
        discount_amount: '0',
        transport_cost: '0',
        misc_charges_json: '[]',
        basic_value: '0',
        taxable_value: '0',
        cgst: '0',
        sgst: '0',
        igst: '0',
        round_off: '0',
        grand_total: '0',
        advance_paid: '0',
        balance_due: '0',
        total_pcs: '0',
        total_area: '0',
        doc_status: 'ACTIVE',
        created_by: req.user!.fullName,
        created_at: now,
        updated_at: now,
      };

      const rowsToInsert = [
        {
          ...baseDocFields,
          id: photoId,
          doc_no: docNo,
          doc_type: 'MEASUREMENT_PHOTO',
          snapshot_json: JSON.stringify({
            fileName: safeDisplayName,
            mimeType: detectedMime,
            fileSize: buf.length,
            width: parsed.data.width || 0,
            height: parsed.data.height || 0,
            notes: parsed.data.notes,
            chunkCount: chunks.length,
            thumbDataUrl: safeThumb,
          }),
        },
        ...chunks.map((chunk, idx) => ({
          ...baseDocFields,
          id: `${photoId}_c${idx}`,
          doc_no: `${docNo}-C${idx + 1}`,
          doc_type: 'MEASUREMENT_PHOTO_CHUNK',
          revision_no: String(idx),
          parent_doc_id: photoId,
          snapshot_json: chunk,
        })),
      ];

      await db.insertMany('Window_Documents', rowsToInsert);

      await db.updateById('Projects', proj.id, {
        timeline_json: appendTimeline(
          proj.timeline_json,
          `Added measurement photo ${safeDisplayName} (${docNo})`,
          req.user!.fullName,
          parsed.data.notes
        ),
        updated_at: now,
      });

      await db.writeAudit({
        actorId: req.user!.id,
        actorName: req.user!.fullName,
        actorRole: req.user!.role,
        action: 'UPLOAD_MEASUREMENT_PHOTO',
        entityType: 'Window_Document',
        entityId: photoId,
        summary: `Uploaded measurement photo ${safeDisplayName} to ${proj.project_ref}`,
      });

      return {
        id: photoId,
        doc_no: docNo,
        doc_date: docDate,
        fileName: safeDisplayName,
        mimeType: detectedMime,
        fileSize: buf.length,
        width: parsed.data.width || 0,
        height: parsed.data.height || 0,
        notes: parsed.data.notes,
        thumbDataUrl: safeThumb,
        created_by: req.user!.fullName,
        created_at: now,
      };
    });

    res.status(201).json({ photo: result });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

crmRouter.get('/projects/:id/measurement-photos/:photoId/file', async (req, res) => {
  try {
    const allDocs = await db.getAll('Window_Documents');
    const photoRow = allDocs.find(
      (d) =>
        d.id === req.params.photoId &&
        d.project_id === req.params.id &&
        d.doc_type === 'MEASUREMENT_PHOTO'
    );
    if (!photoRow) {
      res.status(404).json({ error: 'Measurement photo not found for this project' });
      return;
    }

    let meta: { fileName?: string; mimeType?: string; thumbDataUrl?: string } = {};
    try {
      meta = photoRow.snapshot_json ? JSON.parse(photoRow.snapshot_json) : {};
    } catch {
      meta = {};
    }

    const chunkRows = allDocs
      .filter(
        (d) =>
          d.parent_doc_id === photoRow.id &&
          d.project_id === req.params.id &&
          d.doc_type === 'MEASUREMENT_PHOTO_CHUNK'
      )
      .sort((a, b) => Number(a.revision_no || 0) - Number(b.revision_no || 0));

    if (chunkRows.length === 0) {
      res.status(404).json({ error: 'Photo data not found. Please re-upload.' });
      return;
    }

    const b64 = chunkRows.map((c) => c.snapshot_json || '').join('');
    const buf = Buffer.from(b64, 'base64');
    const detectedMime = detectValidImageMime(buf);
    if (!detectedMime || !ALLOWED_IMAGE_MIME_TYPES.has(detectedMime)) {
      res.status(400).json({ error: 'Stored photo is corrupted.' });
      return;
    }

    const safeName = sanitizeDisplayFileName(meta.fileName || `${photoRow.doc_no || 'measurement'}.jpg`);
    res.setHeader('Content-Type', detectedMime);
    res.setHeader('Content-Length', String(buf.length));
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Disposition', `inline; filename="${safeName}"`);
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.send(buf);
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

crmRouter.delete('/projects/:id/measurement-photos/:photoId', async (req: AuthedRequest, res) => {
  try {
    await db.withLock(async () => {
      const allDocs = await db.getAll('Window_Documents');
      const photoRow = allDocs.find(
        (d) =>
          d.id === req.params.photoId &&
          d.project_id === req.params.id &&
          d.doc_type === 'MEASUREMENT_PHOTO'
      );
      if (!photoRow) {
        throw new Error('Measurement photo not found for this project');
      }
      const chunks = allDocs.filter(
        (d) => d.parent_doc_id === photoRow.id && d.doc_type === 'MEASUREMENT_PHOTO_CHUNK'
      );
      for (const ch of chunks) {
        await db.deleteById('Window_Documents', ch.id);
      }
      await db.deleteById('Window_Documents', photoRow.id);
      await db.writeAudit({
        actorId: req.user!.id,
        actorName: req.user!.fullName,
        actorRole: req.user!.role,
        action: 'DELETE_MEASUREMENT_PHOTO',
        entityType: 'Window_Document',
        entityId: photoRow.id,
        summary: `Removed measurement photo ${photoRow.doc_no} from project`,
      });
    });
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});
