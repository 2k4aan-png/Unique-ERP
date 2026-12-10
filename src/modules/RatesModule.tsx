import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  Plus,
  Pencil,
  Trash2,
  Layers,
  Upload,
  ClipboardPaste,
  FileSpreadsheet,
  ArrowLeft,
  Save,
  X,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { formatINR } from '../../shared/types';
import {
  Button,
  ColumnDef,
  ConfirmDialog,
  DataTable,
  FieldLabel,
  Input,
  Modal,
  Panel,
  Select,
  Textarea,
} from '../components/ui/Primitives';
import { MinimalLoader } from '../components/ui/MinimalLoader';

interface RatesModuleProps {
  onNotify: (msg: string, tone?: 'info' | 'error') => void;
}

type RateUnitType = 'Pieces' | 'Square Feet' | 'Roll' | 'Meter' | 'Pair' | 'Kg';

const RATE_UNITS: Array<{
  value: RateUnitType;
  label: string;
  short: string;
  hint: string;
}> = [
  { value: 'Pieces', label: 'Per Piece', short: 'pc', hint: 'Hardware / Fittings' },
  { value: 'Square Feet', label: 'Per Sq.Ft', short: 'sq.ft', hint: 'Windows / Glass' },
  { value: 'Roll', label: 'Per Roll', short: 'roll', hint: 'Mesh / Rubber / Gasket' },
  { value: 'Meter', label: 'Per Meter', short: 'mtr', hint: 'Sections / Channels / Strips' },
  { value: 'Pair', label: 'Per Pair', short: 'pair', hint: 'Hinges / Handles / Rollers' },
  { value: 'Kg', label: 'Per Kg', short: 'kg', hint: 'Aluminium / Extrusions / Screws' },
];

function getUnitMeta(unit: RateUnitType) {
  return RATE_UNITS.find((u) => u.value === unit) || RATE_UNITS[0];
}

interface UnifiedRateRow {
  id: string;
  source: 'inventory' | 'window_rate';
  code: string;
  name: string;
  category: string;
  unitType: RateUnitType;
  unitLabel: string;
  rate: string;
  costRate: string;
  gstRate: string;
  notes: string;
}

interface BulkDraftRow {
  key: string;
  name: string;
  unitType: RateUnitType;
  rate: string;
  costRate: string;
  category: string;
  gstRate: string;
  notes: string;
}

const RATE_CATEGORIES = [
  'Hardware & Fittings',
  'uPVC Window',
  'Aluminium Window',
  'Glass & Partition',
  'Profile & Section',
  'Accessories',
  'Other',
];

function classifyUnit(rawUnit: string | undefined, fallback: RateUnitType = 'Pieces'): RateUnitType {
  const u = String(rawUnit || '').trim().toLowerCase();
  if (!u) return fallback;
  if (u.includes('sq') || u.includes('sft')) return 'Square Feet';
  if (u.includes('roll') || u.includes('role')) return 'Roll';
  if (u === 'm' || u.includes('mtr') || u.includes('meter') || u.includes('metre')) return 'Meter';
  if (u.includes('pair') || u === 'pr' || u === 'prs') return 'Pair';
  if (u.includes('kg') || u.includes('kilo')) return 'Kg';
  if (u.includes('pc') || u.includes('piece') || u === 'no' || u === 'nos' || u === 'unit' || u.includes('set')) {
    return 'Pieces';
  }
  return fallback;
}

function isUnitKeyword(raw: string | undefined): boolean {
  const s = String(raw || '').trim().toLowerCase();
  if (!s) return false;
  return /^(per\s*)?(sq\.?\s*ft|sqft|sft|square\s*feet|pc|pcs|piece|pieces|no|nos|roll|rolls|role|roles|mtr|mtrs|meter|meters|metre|metres|m|pair|pairs|pr|prs|kg|kgs|kilo|kilogram|kilograms|set|sets)$/i.test(
    s
  );
}

function cleanNumberCell(raw: unknown): string {
  const s = String(raw ?? '').replace(/[₹,\s]/g, '').trim();
  if (!s) return '';
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 ? String(n) : '';
}

function makeDraftRow(defaultUnit: RateUnitType, defaultCategory: string): BulkDraftRow {
  return {
    key: `row_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    name: '',
    unitType: defaultUnit,
    rate: '',
    costRate: '',
    category: defaultCategory,
    gstRate: '18',
    notes: '',
  };
}

function parsePastedText(
  rawText: string,
  defaultUnit: RateUnitType,
  defaultCategory: string
): BulkDraftRow[] {
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const parsed: BulkDraftRow[] = [];

  for (const line of lines) {
    // Skip obvious header lines
    if (/^(product|item|material|name|particulars)[\t,|]/i.test(line)) continue;

    let parts: string[] = [];
    if (line.includes('\t')) {
      parts = line.split('\t').map((p) => p.trim());
    } else if (line.includes(',')) {
      parts = line.split(',').map((p) => p.trim());
    } else if (line.includes('|')) {
      parts = line.split('|').map((p) => p.trim());
    } else {
      const m = line.match(
        /^(.+?)(?:\s*[-:=]\s*|\s+₹?\s*)(\d+(?:\.\d+)?)\s*(sq\.?ft|sft|pc|pcs|piece|pieces|roll|role|mtr|meter|pair|kg)?$/i
      );
      if (m) {
        parts = [m[1].trim(), m[2].trim(), m[3]?.trim() || ''];
      } else {
        parts = [line];
      }
    }

    const name = (parts[0] || '').trim();
    if (!name) continue;

    let unitType = defaultUnit;
    let rate = '';
    let costRate = '';
    let category = defaultCategory;
    let notes = '';

    if (parts.length === 2) {
      rate = cleanNumberCell(parts[1]);
    } else if (parts.length >= 3) {
      const col1Num = cleanNumberCell(parts[1]);
      if (col1Num === '' && isUnitKeyword(parts[1])) {
        unitType = classifyUnit(parts[1], defaultUnit);
        rate = cleanNumberCell(parts[2]);
        costRate = cleanNumberCell(parts[3]);
        if (parts[4]) category = parts[4];
        if (parts[5]) notes = parts[5];
      } else {
        rate = col1Num;
        const col2Num = cleanNumberCell(parts[2]);
        if (col2Num !== '') {
          costRate = col2Num;
          if (parts[3]) unitType = classifyUnit(parts[3], defaultUnit);
          if (parts[4]) category = parts[4];
          if (parts[5]) notes = parts[5];
        } else {
          unitType = classifyUnit(parts[2], defaultUnit);
          costRate = cleanNumberCell(parts[3]);
          if (parts[4]) category = parts[4];
          if (parts[5]) notes = parts[5];
        }
      }
    }

    parsed.push({
      key: `paste_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      name,
      unitType,
      rate,
      costRate,
      category: RATE_CATEGORIES.includes(category) ? category : defaultCategory,
      gstRate: '18',
      notes,
    });
  }

  return parsed;
}

export function RatesModule({ onNotify }: RatesModuleProps) {
  const [viewMode, setViewMode] = useState<'list' | 'bulk'>('list');
  const [unitFilter, setUnitFilter] = useState<'all' | RateUnitType>('all');
  const [rates, setRates] = useState<UnifiedRateRow[]>([]);
  const [loading, setLoading] = useState(true);

  // Single Add / Edit Modal State
  const [showModal, setShowModal] = useState(false);
  const [editingRow, setEditingRow] = useState<UnifiedRateRow | null>(null);
  const [form, setForm] = useState({
    name: '',
    category: 'Hardware & Fittings',
    unitType: 'Pieces' as RateUnitType,
    rate: '',
    costRate: '',
    gstRate: '18',
    notes: '',
  });

  // Bulk Multi-Row & Import State
  const [defaultUnit, setDefaultUnit] = useState<RateUnitType>('Pieces');
  const [defaultCategory, setDefaultCategory] = useState<string>('Hardware & Fittings');
  const [updateExisting, setUpdateExisting] = useState<boolean>(true);
  const [draftRows, setDraftRows] = useState<BulkDraftRow[]>(() =>
    Array.from({ length: 5 }, () => makeDraftRow('Pieces', 'Hardware & Fittings'))
  );
  const [showPasteBox, setShowPasteBox] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [pendingDelete, setPendingDelete] = useState<UnifiedRateRow | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const loadRates = async () => {
    setLoading(true);
    try {
      const [invRes, winRes] = await Promise.all([
        apiRequest<{ items: Array<Record<string, string>> }>('/api/inventory'),
        apiRequest<{ rates: Array<Record<string, string>> }>('/api/window-rates'),
      ]);

      const fromInventory: UnifiedRateRow[] = (invRes.items || [])
        .filter((it) => it.active !== 'false')
        .map((it) => {
          const unitType = classifyUnit(it.unit);
          return {
            id: it.id,
            source: 'inventory',
            code: it.item_code || '',
            name: it.item_name || '',
            category: it.category || 'Hardware & Fittings',
            unitType,
            unitLabel: getUnitMeta(unitType).label,
            rate: it.selling_price || '',
            costRate: it.cost_price || '',
            gstRate: it.gst_rate || '18',
            notes: it.description || '',
          };
        });

      const fromWindowRates: UnifiedRateRow[] = (winRes.rates || [])
        .filter((r) => r.active !== 'false')
        .map((r) => ({
          id: r.id,
          source: 'window_rate',
          code: r.rate_code || '',
          name: r.window_name || '',
          category: r.material || 'uPVC Window',
          unitType: 'Square Feet',
          unitLabel: 'Per Sq.Ft',
          rate: r.rate_per_sqft || '',
          costRate: '',
          gstRate: '18',
          notes: r.remarks || '',
        }));

      const merged = [...fromWindowRates, ...fromInventory].sort((a, b) =>
        a.name.localeCompare(b.name)
      );
      setRates(merged);
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadRates();
  }, []);

  const existingNameSet = useMemo(
    () => new Set(rates.map((r) => r.name.trim().toLowerCase())),
    [rates]
  );

  const unitCounts = useMemo(() => {
    const map: Record<RateUnitType, number> = {
      Pieces: 0,
      'Square Feet': 0,
      Roll: 0,
      Meter: 0,
      Pair: 0,
      Kg: 0,
    };
    for (const r of rates) {
      map[r.unitType] = (map[r.unitType] || 0) + 1;
    }
    return { total: rates.length, byUnit: map };
  }, [rates]);

  const filteredRates = useMemo(() => {
    if (unitFilter === 'all') return rates;
    return rates.filter((r) => r.unitType === unitFilter);
  }, [rates, unitFilter]);

  const validDraftRows = useMemo(
    () => draftRows.filter((r) => r.name.trim().length > 0),
    [draftRows]
  );

  const openBulkMode = () => {
    const u: RateUnitType = unitFilter === 'all' ? 'Pieces' : unitFilter;
    const cat = u === 'Square Feet' ? 'uPVC Window' : 'Hardware & Fittings';
    setDefaultUnit(u);
    setDefaultCategory(cat);
    if (draftRows.every((r) => !r.name.trim() && !r.rate.trim())) {
      setDraftRows(Array.from({ length: 5 }, () => makeDraftRow(u, cat)));
    }
    setViewMode('bulk');
  };

  const openAddModal = (unitChoice: RateUnitType = 'Pieces') => {
    setEditingRow(null);
    setForm({
      name: '',
      category: unitChoice === 'Square Feet' ? 'uPVC Window' : 'Hardware & Fittings',
      unitType: unitChoice,
      rate: '',
      costRate: '',
      gstRate: '18',
      notes: '',
    });
    setShowModal(true);
  };

  const openEditModal = (row: UnifiedRateRow) => {
    setEditingRow(row);
    setForm({
      name: row.name,
      category: row.category || 'Hardware & Fittings',
      unitType: row.unitType,
      rate: row.rate,
      costRate: row.costRate,
      gstRate: row.gstRate || '18',
      notes: row.notes,
    });
    setShowModal(true);
  };

  const handleSaveSingle = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name.trim()) {
      onNotify('Enter a material or product name.', 'error');
      return;
    }
    setSubmitting(true);
    try {
      if (editingRow) {
        if (editingRow.source === 'window_rate') {
          await apiRequest(`/api/window-rates/${editingRow.id}`, {
            method: 'PUT',
            body: {
              window_name: form.name.trim(),
              material: form.category,
              rate_per_sqft: form.rate,
              remarks: form.notes.trim(),
            },
          });
        } else {
          await apiRequest(`/api/inventory/${editingRow.id}`, {
            method: 'PUT',
            body: {
              item_name: form.name.trim(),
              category: form.category,
              unit: form.unitType,
              selling_price: form.rate,
              cost_price: form.costRate,
              gst_rate: form.gstRate || '18',
              description: form.notes.trim(),
            },
          });
        }
        onNotify(`Updated rate for "${form.name.trim()}".`);
      } else {
        const autoCode = `RT-${String(rates.length + 1).padStart(3, '0')}`;
        await apiRequest('/api/inventory', {
          method: 'POST',
          body: {
            item_code: autoCode,
            item_name: form.name.trim(),
            category: form.category,
            unit: form.unitType,
            selling_price: form.rate,
            cost_price: form.costRate,
            gst_rate: Number(form.gstRate || 18),
            description: form.notes.trim(),
            opening_stock: 0,
            minimum_stock: 0,
            active: true,
          },
        });
        onNotify(`Saved "${form.name.trim()}" (${getUnitMeta(form.unitType).label}).`);
      }
      setShowModal(false);
      setEditingRow(null);
      await loadRates();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!pendingDelete) return;
    setSubmitting(true);
    try {
      const endpoint =
        pendingDelete.source === 'window_rate'
          ? `/api/window-rates/${pendingDelete.id}`
          : `/api/inventory/${pendingDelete.id}`;
      await apiRequest(endpoint, { method: 'DELETE' });
      onNotify(`Removed "${pendingDelete.name}" from Rates.`);
      setPendingDelete(null);
      await loadRates();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  // ---------- BULK GRID HELPERS ----------

  const updateDraft = (key: string, patch: Partial<BulkDraftRow>) => {
    setDraftRows((prev) => prev.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  };

  const addDraftRows = (count: number) => {
    setDraftRows((prev) => [
      ...prev,
      ...Array.from({ length: count }, () => makeDraftRow(defaultUnit, defaultCategory)),
    ]);
  };

  const handleRowKeyDown = (e: React.KeyboardEvent, idx: number) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (idx === draftRows.length - 1) {
        addDraftRows(1);
      }
    }
  };

  const applyDefaultsToBlankRows = (nextUnit: RateUnitType, nextCat: string) => {
    setDraftRows((prev) =>
      prev.map((r) =>
        !r.name.trim() && !r.rate.trim()
          ? { ...r, unitType: nextUnit, category: nextCat }
          : r
      )
    );
  };

  const handleDownloadTemplate = () => {
    const sampleRows = [
      {
        'Product Name': 'Double Wheel Roller',
        Unit: 'Pieces',
        'Selling Rate': 40,
        'Cost Rate': 30,
        Category: 'Hardware & Fittings',
        GST: 18,
        Notes: 'Standard sliding roller',
      },
      {
        'Product Name': 'EPDM Rubber Gasket',
        Unit: 'Roll',
        'Selling Rate': 450,
        'Cost Rate': 340,
        Category: 'Accessories',
        GST: 18,
        Notes: '50 mtr roll',
      },
      {
        'Product Name': 'Wool Pile Brush Strip',
        Unit: 'Meter',
        'Selling Rate': 12,
        'Cost Rate': 8,
        Category: 'Accessories',
        GST: 18,
        Notes: '5x6mm weather strip',
      },
      {
        'Product Name': 'SS Friction Stay Hinge 12"',
        Unit: 'Pair',
        'Selling Rate': 220,
        'Cost Rate': 160,
        Category: 'Hardware & Fittings',
        GST: 18,
        Notes: 'SS-304 pair',
      },
      {
        'Product Name': 'Aluminium 3-Track Section',
        Unit: 'Kg',
        'Selling Rate': 310,
        'Cost Rate': 260,
        Category: 'Profile & Section',
        GST: 18,
        Notes: 'Powder coated white',
      },
      {
        'Product Name': 'uPVC 3-Track Sliding Window',
        Unit: 'Square Feet',
        'Selling Rate': 520,
        'Cost Rate': 380,
        Category: 'uPVC Window',
        GST: 18,
        Notes: 'With 5mm toughened glass',
      },
    ];
    const ws = XLSX.utils.json_to_sheet(sampleRows);
    ws['!cols'] = [
      { wch: 30 },
      { wch: 14 },
      { wch: 14 },
      { wch: 12 },
      { wch: 22 },
      { wch: 8 },
      { wch: 30 },
    ];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Rates');
    XLSX.writeFile(wb, 'Unique_Rates_Template.xlsx');
    onNotify('Downloaded Unique_Rates_Template.xlsx with examples for all units.');
  };

  const handleExcelFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    try {
      const buf = await file.arrayBuffer();
      const workbook = XLSX.read(buf, { type: 'array' });
      const imported: BulkDraftRow[] = [];

      for (const sheetName of workbook.SheetNames) {
        const ws = workbook.Sheets[sheetName];
        const jsonRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(ws, { defval: '' });
        if (jsonRows.length === 0) continue;

        const isSqftSheet = /window|partition|sq\.?ft|sft/i.test(sheetName);
        const sheetDefaultUnit: RateUnitType = isSqftSheet ? 'Square Feet' : defaultUnit;

        for (const raw of jsonRows) {
          const findVal = (patterns: RegExp[]): string => {
            for (const [k, v] of Object.entries(raw)) {
              if (patterns.some((re) => re.test(k.trim()))) {
                const s = String(v ?? '').trim();
                if (s !== '') return s;
              }
            }
            return '';
          };

          const name = findVal([
            /product/i,
            /material/i,
            /item/i,
            /window/i,
            /partition/i,
            /particular/i,
            /^name$/i,
            /description/i,
          ]);
          if (!name) continue;

          const rawRate = findVal([/selling/i, /sale\s*price/i, /rate/i, /^price$/i, /mrp/i, /sq\.?ft/i]);
          const rawCost = findVal([/cost/i, /purchase/i, /buy/i]);
          const rawUnit = findVal([/unit/i, /uom/i, /basis/i, /^per$/i]);
          const rawCat = findVal([/category/i, /group/i, /type/i]);
          const rawGst = findVal([/gst/i, /tax/i]);
          const rawNotes = findVal([/note/i, /remark/i, /spec/i, /detail/i]);

          const unitType = classifyUnit(rawUnit, sheetDefaultUnit);
          const matchedCat =
            RATE_CATEGORIES.find((c) => c.toLowerCase() === rawCat.toLowerCase()) ||
            (unitType === 'Square Feet' ? 'uPVC Window' : defaultCategory);

          imported.push({
            key: `xls_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
            name,
            unitType,
            rate: cleanNumberCell(rawRate),
            costRate: cleanNumberCell(rawCost),
            category: matchedCat,
            gstRate: cleanNumberCell(rawGst) || '18',
            notes: rawNotes,
          });
        }
      }

      if (imported.length === 0) {
        onNotify(
          'Could not find product rows in that file. Make sure columns include "Product Name", "Unit", and "Selling Rate" (or download the Excel template).',
          'error'
        );
        return;
      }

      setDraftRows((prev) => {
        const nonEmpty = prev.filter((r) => r.name.trim() || r.rate.trim());
        return [...nonEmpty, ...imported];
      });
      onNotify(`Loaded ${imported.length} products from "${file.name}". Review below and click Save All.`);
    } catch (err) {
      onNotify(`Unable to read Excel file: ${(err as Error).message}`, 'error');
    }
  };

  const handleLoadPasted = () => {
    const parsed = parsePastedText(pasteText, defaultUnit, defaultCategory);
    if (parsed.length === 0) {
      onNotify('Paste at least one line with a product name and rate (e.g., Rubber Gasket, Roll, 450).', 'error');
      return;
    }
    setDraftRows((prev) => {
      const nonEmpty = prev.filter((r) => r.name.trim() || r.rate.trim());
      return [...nonEmpty, ...parsed];
    });
    setPasteText('');
    setShowPasteBox(false);
    onNotify(`Added ${parsed.length} items to the grid. Review and click Save All.`);
  };

  const handleSaveAllBulk = async () => {
    if (validDraftRows.length === 0) {
      onNotify('Enter at least one product name before saving.', 'error');
      return;
    }
    setSubmitting(true);
    try {
      const res = await apiRequest<{ addedCount: number; updatedCount: number; totalProcessed: number }>(
        '/api/rates/bulk',
        {
          method: 'POST',
          body: {
            update_existing: updateExisting,
            items: validDraftRows.map((r) => ({
              item_name: r.name.trim(),
              category: r.category,
              unit: r.unitType,
              selling_price: r.rate,
              cost_price: r.costRate,
              gst_rate: Number(r.gstRate || 18),
              description: r.notes.trim(),
            })),
          },
        }
      );

      const parts: string[] = [];
      if (res.addedCount > 0) parts.push(`${res.addedCount} added`);
      if (res.updatedCount > 0) parts.push(`${res.updatedCount} updated`);
      onNotify(`Saved ${res.totalProcessed} rates (${parts.join(', ') || 'done'}).`);

      setDraftRows(Array.from({ length: 5 }, () => makeDraftRow(defaultUnit, defaultCategory)));
      setViewMode('list');
      await loadRates();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const columns: ColumnDef<UnifiedRateRow>[] = [
    {
      accessorKey: 'name',
      header: 'Material / Product',
      cell: ({ row }) => (
        <div className="min-w-0">
          <p className="font-medium text-slate-900">{row.original.name}</p>
          <p className="text-xs text-slate-500">
            {row.original.category}
            {row.original.notes ? ` · ${row.original.notes}` : ''}
          </p>
        </div>
      ),
    },
    {
      accessorKey: 'unitLabel',
      header: 'Unit Basis',
      cell: ({ row }) => (
        <span className="text-xs font-medium text-slate-700 whitespace-nowrap">
          {row.original.unitLabel}
        </span>
      ),
    },
    {
      accessorKey: 'rate',
      header: 'Rate (₹)',
      cell: ({ row }) => (
        <div className="font-num text-xs whitespace-nowrap">
          <p className="font-semibold text-slate-900">
            {row.original.rate ? formatINR(row.original.rate) : 'Not set'}
            <span className="text-slate-400 font-normal ml-1">
              / {getUnitMeta(row.original.unitType).short}
            </span>
          </p>
          {row.original.costRate && (
            <p className="text-[11px] text-slate-500">Cost: {formatINR(row.original.costRate)}</p>
          )}
        </div>
      ),
    },
    {
      accessorKey: 'gstRate',
      header: 'GST',
      cell: ({ row }) => (
        <span className="font-num text-xs text-slate-600">{row.original.gstRate || '18'}%</span>
      ),
    },
    {
      id: 'actions',
      header: 'Actions',
      cell: ({ row }) => (
        <div className="flex items-center gap-1.5">
          <Button variant="secondary" size="sm" onClick={() => openEditModal(row.original)}>
            <Pencil className="w-3.5 h-3.5" />
            Edit
          </Button>
          <button
            type="button"
            onClick={() => setPendingDelete(row.original)}
            className="p-1.5 text-red-600 hover:bg-red-50 rounded cursor-pointer"
            title="Delete rate"
            aria-label={`Delete ${row.original.name}`}
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      ),
    },
  ];

  // ---------- BULK ADD & EXCEL IMPORT VIEW ----------
  if (viewMode === 'bulk') {
    return (
      <div className="space-y-4">
        <input
          ref={fileInputRef}
          type="file"
          accept=".xlsx,.xls,.csv"
          className="hidden"
          onChange={handleExcelFileUpload}
        />

        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <Button variant="secondary" size="sm" onClick={() => setViewMode('list')}>
            <ArrowLeft className="w-3.5 h-3.5" />
            Back to Saved Rates ({unitCounts.total})
          </Button>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => fileInputRef.current?.click()}
            >
              <Upload className="w-3.5 h-3.5" />
              Upload Excel / CSV
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setShowPasteBox((v) => !v)}
            >
              <ClipboardPaste className="w-3.5 h-3.5" />
              Paste from Excel
            </Button>
            <Button variant="ghost" size="sm" onClick={handleDownloadTemplate}>
              <FileSpreadsheet className="w-3.5 h-3.5" />
              Excel Template
            </Button>
          </div>
        </div>

        {/* Optional Quick Paste Drawer */}
        {showPasteBox && (
          <Panel
            title="Paste Rows from Excel, Google Sheets, or Notes"
            subtitle="Copy rows from Excel (Product Name, Unit, Selling Rate, Cost Rate) and paste below."
            action={
              <button
                type="button"
                onClick={() => setShowPasteBox(false)}
                className="p-1 text-slate-400 hover:text-slate-700 rounded cursor-pointer"
                aria-label="Close paste box"
              >
                <X className="w-4 h-4" />
              </button>
            }
          >
            <div className="space-y-2.5">
              <Textarea
                rows={5}
                value={pasteText}
                onChange={(e) => setPasteText(e.target.value)}
                placeholder={`Example (one item per line):\nEPDM Gasket, Roll, 450\nWool Pile Strip, Meter, 12\nFriction Stay 12", Pair, 220\nAluminium 3-Track Section, Kg, 310\nDouble Wheel, Pieces, 40`}
                className="font-mono text-xs"
              />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-[11px] text-slate-500">
                  Units accepted: <span className="font-mono">Pieces</span>, <span className="font-mono">Sq.Ft</span>, <span className="font-mono">Roll</span>, <span className="font-mono">Meter</span> (or <span className="font-mono">Mtr</span>), <span className="font-mono">Pair</span>, <span className="font-mono">Kg</span>.
                </p>
                <Button size="sm" onClick={handleLoadPasted}>
                  Load into Grid
                </Button>
              </div>
            </div>
          </Panel>
        )}

        <Panel
          title="Bulk Add & Update Product Rates"
          subtitle="Type many products straight down the table, or upload/paste from Excel — then click Save All once."
          action={
            <Button
              variant="success"
              size="sm"
              onClick={handleSaveAllBulk}
              disabled={submitting || validDraftRows.length === 0}
            >
              <Save className="w-3.5 h-3.5" />
              {submitting ? 'Saving...' : `Save All (${validDraftRows.length})`}
            </Button>
          }
        >
          {/* Default Unit & Category Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pb-4 mb-4 border-b border-slate-200 items-end">
            <div>
              <FieldLabel>Default Unit for New Rows</FieldLabel>
              <Select
                value={defaultUnit}
                onChange={(e) => {
                  const nextU = e.target.value as RateUnitType;
                  setDefaultUnit(nextU);
                  applyDefaultsToBlankRows(nextU, defaultCategory);
                }}
              >
                {RATE_UNITS.map((u) => (
                  <option key={u.value} value={u.value}>
                    {u.label} ({u.hint})
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <FieldLabel>Default Category for New Rows</FieldLabel>
              <Select
                value={defaultCategory}
                onChange={(e) => {
                  const nextCat = e.target.value;
                  setDefaultCategory(nextCat);
                  applyDefaultsToBlankRows(defaultUnit, nextCat);
                }}
              >
                {RATE_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </Select>
            </div>
            <label className="flex items-center gap-2 text-xs text-slate-700 pb-2 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={updateExisting}
                onChange={(e) => setUpdateExisting(e.target.checked)}
                className="rounded border-slate-300 accent-[#15803D]"
              />
              <span>Update rate if product name already exists</span>
            </label>
          </div>

          {/* Editable Multi-Row Spreadsheet */}
          <div className="-mx-3 px-3 sm:mx-0 sm:px-0 overflow-x-auto">
            <div className="inline-block min-w-full align-middle border border-slate-200 rounded-lg overflow-hidden">
              <table className="w-full text-left text-xs border-collapse">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="px-2 py-2 font-semibold w-9 text-center">#</th>
                    <th className="px-2 py-2 font-semibold min-w-[200px]">Product / Material Name</th>
                    <th className="px-2 py-2 font-semibold w-32">Unit</th>
                    <th className="px-2 py-2 font-semibold w-28">Selling Rate (₹)</th>
                    <th className="px-2 py-2 font-semibold w-28">Cost (₹) opt.</th>
                    <th className="px-2 py-2 font-semibold w-40">Category</th>
                    <th className="px-2 py-2 font-semibold min-w-[140px]">Notes (opt.)</th>
                    <th className="px-2 py-2 w-9" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 bg-white">
                  {draftRows.map((row, idx) => {
                    const isExisting =
                      row.name.trim().length > 0 &&
                      existingNameSet.has(row.name.trim().toLowerCase());
                    return (
                      <tr key={row.key} className="hover:bg-slate-50/50">
                        <td className="px-2 py-1.5 text-center font-num text-slate-400">
                          {idx + 1}
                        </td>
                        <td className="px-1.5 py-1.5">
                          <Input
                            value={row.name}
                            onChange={(e) => updateDraft(row.key, { name: e.target.value })}
                            onKeyDown={(e) => handleRowKeyDown(e, idx)}
                            placeholder="e.g., EPDM Rubber Gasket"
                            className="min-h-[34px] py-1 px-2.5 text-xs"
                          />
                          {isExisting && updateExisting && (
                            <p className="text-[10px] font-medium text-[#15803D] mt-0.5 pl-0.5">
                              Matches saved item — will update rate
                            </p>
                          )}
                        </td>
                        <td className="px-1.5 py-1.5">
                          <Select
                            value={row.unitType}
                            onChange={(e) =>
                              updateDraft(row.key, { unitType: e.target.value as RateUnitType })
                            }
                            className="min-h-[34px] py-1 px-2 text-xs"
                          >
                            {RATE_UNITS.map((u) => (
                              <option key={u.value} value={u.value}>
                                {u.label}
                              </option>
                            ))}
                          </Select>
                        </td>
                        <td className="px-1.5 py-1.5">
                          <Input
                            type="number"
                            min="0"
                            step="0.01"
                            value={row.rate}
                            onChange={(e) => updateDraft(row.key, { rate: e.target.value })}
                            onKeyDown={(e) => handleRowKeyDown(e, idx)}
                            placeholder="0.00"
                            className="min-h-[34px] py-1 px-2.5 text-xs font-num"
                          />
                        </td>
                        <td className="px-1.5 py-1.5">
                          <Input
                            type="number"
                            min="0"
                            step="0.01"
                            value={row.costRate}
                            onChange={(e) => updateDraft(row.key, { costRate: e.target.value })}
                            onKeyDown={(e) => handleRowKeyDown(e, idx)}
                            placeholder="Optional"
                            className="min-h-[34px] py-1 px-2.5 text-xs font-num"
                          />
                        </td>
                        <td className="px-1.5 py-1.5">
                          <Select
                            value={row.category}
                            onChange={(e) => updateDraft(row.key, { category: e.target.value })}
                            className="min-h-[34px] py-1 px-2 text-xs"
                          >
                            {RATE_CATEGORIES.map((c) => (
                              <option key={c} value={c}>
                                {c}
                              </option>
                            ))}
                          </Select>
                        </td>
                        <td className="px-1.5 py-1.5">
                          <Input
                            value={row.notes}
                            onChange={(e) => updateDraft(row.key, { notes: e.target.value })}
                            onKeyDown={(e) => handleRowKeyDown(e, idx)}
                            placeholder="Spec / brand"
                            className="min-h-[34px] py-1 px-2.5 text-xs"
                          />
                        </td>
                        <td className="px-1.5 py-1.5 text-center">
                          <button
                            type="button"
                            onClick={() =>
                              setDraftRows((prev) =>
                                prev.length <= 1
                                  ? [makeDraftRow(defaultUnit, defaultCategory)]
                                  : prev.filter((r) => r.key !== row.key)
                              )
                            }
                            className="p-1 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded cursor-pointer"
                            aria-label="Remove row"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Grid Footer Actions */}
          <div className="mt-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <Button type="button" variant="secondary" size="sm" onClick={() => addDraftRows(1)}>
                <Plus className="w-3.5 h-3.5" />
                Add Row
              </Button>
              <Button type="button" variant="secondary" size="sm" onClick={() => addDraftRows(5)}>
                <Plus className="w-3.5 h-3.5" />
                Add 5 Rows
              </Button>
              {draftRows.length > 5 && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() =>
                    setDraftRows((prev) => {
                      const kept = prev.filter((r) => r.name.trim() || r.rate.trim());
                      return kept.length > 0
                        ? kept
                        : Array.from({ length: 5 }, () => makeDraftRow(defaultUnit, defaultCategory));
                    })
                  }
                >
                  Clear Blank Rows
                </Button>
              )}
              <span className="text-[11px] text-slate-500 ml-1">
                Tip: Press <strong>Enter</strong> on the last row to add another item.
              </span>
            </div>

            <Button
              type="button"
              variant="success"
              onClick={handleSaveAllBulk}
              disabled={submitting || validDraftRows.length === 0}
            >
              <Save className="w-4 h-4" />
              {submitting
                ? 'Saving to Google Sheet...'
                : `Save All ${validDraftRows.length} ${validDraftRows.length === 1 ? 'Rate' : 'Rates'}`}
            </Button>
          </div>
        </Panel>
      </div>
    );
  }

  // ---------- SAVED RATES LIST VIEW ----------
  return (
    <div className="space-y-4 sm:space-y-5">
      {/* Filter Bar + Actions */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
        <div className="inline-flex p-1 bg-slate-200/70 rounded-lg max-w-full overflow-x-auto no-scrollbar">
          <button
            type="button"
            onClick={() => setUnitFilter('all')}
            className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
              unitFilter === 'all'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            All ({unitCounts.total})
          </button>
          {RATE_UNITS.map((u) => (
            <button
              key={u.value}
              type="button"
              onClick={() => setUnitFilter(u.value)}
              className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                unitFilter === u.value
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {u.label} ({unitCounts.byUnit[u.value] || 0})
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Button variant="success" size="sm" onClick={openBulkMode}>
            <Layers className="w-3.5 h-3.5" />
            Bulk Add / Import Excel
          </Button>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => openAddModal(unitFilter === 'all' ? 'Pieces' : unitFilter)}
          >
            <Plus className="w-3.5 h-3.5" />
            Add Single Rate
          </Button>
        </div>
      </div>

      <Panel
        title="Material & Product Rate List"
        subtitle="Save standard selling rates by Piece, Sq.Ft, Roll, Meter, Pair, or Kg. Use Bulk Add / Import Excel to enter many products at once."
      >
        {loading ? (
          <MinimalLoader compact label="Loading saved rates..." />
        ) : (
          <DataTable
            data={filteredRates}
            columns={columns}
            searchPlaceholder="Search material name, category, or notes..."
            emptyTitle="No rates saved in this unit yet"
            emptyDescription="Use Bulk Add / Import Excel to enter multiple product rates at once, or add a single rate."
            emptyAction={
              <div className="flex flex-wrap items-center justify-center gap-2">
                <Button variant="success" size="sm" onClick={openBulkMode}>
                  <Layers className="w-3.5 h-3.5" />
                  Bulk Add / Import Excel
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => openAddModal(unitFilter === 'all' ? 'Pieces' : unitFilter)}
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add Single Rate
                </Button>
              </div>
            }
          />
        )}
      </Panel>

      {/* Single Add / Edit Rate Modal */}
      <Modal
        open={showModal}
        onClose={() => {
          setShowModal(false);
          setEditingRow(null);
        }}
        title={editingRow ? `Edit Rate · ${editingRow.name}` : 'Add Material / Product Rate'}
        subtitle="Saved rates appear directly in Hardware Sales so you can add items to bills in one tap."
        maxWidth="max-w-lg"
      >
        <form onSubmit={handleSaveSingle} className="space-y-3.5">
          <div>
            <FieldLabel required>Material / Product Name</FieldLabel>
            <Input
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              placeholder="e.g., EPDM Rubber Gasket, SS Friction Stay, Aluminium 3-Track Section"
              required
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <FieldLabel required>Rate Unit Basis</FieldLabel>
              <Select
                value={form.unitType}
                onChange={(e) => setForm({ ...form, unitType: e.target.value as RateUnitType })}
                disabled={editingRow?.source === 'window_rate'}
              >
                {RATE_UNITS.map((u) => (
                  <option key={u.value} value={u.value}>
                    {u.label}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <FieldLabel>Category</FieldLabel>
              <Select
                value={form.category}
                onChange={(e) => setForm({ ...form, category: e.target.value })}
              >
                {RATE_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </Select>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            <div>
              <FieldLabel required>
                Selling Rate (₹ / {getUnitMeta(form.unitType).short})
              </FieldLabel>
              <Input
                type="number"
                min="0"
                step="0.01"
                value={form.rate}
                onChange={(e) => setForm({ ...form, rate: e.target.value })}
                placeholder="0.00"
                className="font-num"
                required
              />
            </div>

            {editingRow?.source !== 'window_rate' && (
              <>
                <div>
                  <FieldLabel>Purchase Cost (Optional)</FieldLabel>
                  <Input
                    type="number"
                    min="0"
                    step="0.01"
                    value={form.costRate}
                    onChange={(e) => setForm({ ...form, costRate: e.target.value })}
                    placeholder="Optional"
                    className="font-num"
                  />
                </div>
                <div className="col-span-2 sm:col-span-1">
                  <FieldLabel>GST %</FieldLabel>
                  <Input
                    type="number"
                    min="0"
                    max="28"
                    step="1"
                    value={form.gstRate}
                    onChange={(e) => setForm({ ...form, gstRate: e.target.value })}
                    className="font-num"
                  />
                </div>
              </>
            )}
          </div>

          <div>
            <FieldLabel>Notes / Spec (Optional)</FieldLabel>
            <Input
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
              placeholder="e.g., 50 mtr roll, SS-304, powder coated white"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                setShowModal(false);
                setEditingRow(null);
              }}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={submitting}>
              {submitting ? 'Saving...' : editingRow ? 'Update Rate' : 'Save Rate'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Delete Rate Confirmation */}
      <ConfirmDialog
        open={Boolean(pendingDelete)}
        onCancel={() => setPendingDelete(null)}
        onConfirm={handleConfirmDelete}
        title={`Remove "${pendingDelete?.name || ''}"?`}
        message="This removes the item from your saved Rates list. Existing bills and quotations will not be affected."
        confirmLabel="Remove Rate"
        danger
        loading={submitting}
      />
    </div>
  );
}
