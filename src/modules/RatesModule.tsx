import React, { useEffect, useMemo, useState } from 'react';
import { Plus, Pencil, Trash2 } from 'lucide-react';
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
} from '../components/ui/Primitives';

interface RatesModuleProps {
  onNotify: (msg: string, tone?: 'info' | 'error') => void;
}

type RateUnitType = 'Square Feet' | 'Pieces';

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

const RATE_CATEGORIES = [
  'uPVC Window',
  'Aluminium Window',
  'Glass & Partition',
  'Hardware & Fittings',
  'Profile & Section',
  'Accessories',
  'Other',
];

function classifyUnit(rawUnit: string | undefined): RateUnitType {
  const u = String(rawUnit || '').toLowerCase();
  if (u.includes('sq') || u.includes('sft')) return 'Square Feet';
  return 'Pieces';
}

export function RatesModule({ onNotify }: RatesModuleProps) {
  const [unitFilter, setUnitFilter] = useState<'all' | 'Square Feet' | 'Pieces'>('all');
  const [rates, setRates] = useState<UnifiedRateRow[]>([]);
  const [loading, setLoading] = useState(true);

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
            unitLabel: unitType === 'Square Feet' ? 'Per Sq.Ft' : 'Per Piece',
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

  const counts = useMemo(() => {
    const sqft = rates.filter((r) => r.unitType === 'Square Feet').length;
    const pcs = rates.filter((r) => r.unitType === 'Pieces').length;
    return { total: rates.length, sqft, pcs };
  }, [rates]);

  const filteredRates = useMemo(() => {
    if (unitFilter === 'all') return rates;
    return rates.filter((r) => r.unitType === unitFilter);
  }, [rates, unitFilter]);

  const openAddModal = (defaultUnit: RateUnitType = 'Pieces') => {
    setEditingRow(null);
    setForm({
      name: '',
      category: defaultUnit === 'Square Feet' ? 'uPVC Window' : 'Hardware & Fittings',
      unitType: defaultUnit,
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

  const handleSave = async (e: React.FormEvent) => {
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
        onNotify(`Saved "${form.name.trim()}" (${form.unitType === 'Square Feet' ? 'Per Sq.Ft' : 'Per Piece'}).`);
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
              / {row.original.unitType === 'Square Feet' ? 'sq.ft' : 'pc'}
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

  return (
    <div className="space-y-4 sm:space-y-5">
      {/* Filter Bar + Primary Action */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="inline-flex p-1 bg-slate-200/70 rounded-lg self-start">
          {[
            { id: 'all' as const, label: `All Rates (${counts.total})` },
            { id: 'Square Feet' as const, label: `Per Sq.Ft (${counts.sqft})` },
            { id: 'Pieces' as const, label: `Per Piece (${counts.pcs})` },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setUnitFilter(tab.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                unitFilter === tab.id
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <Button size="sm" onClick={() => openAddModal(unitFilter === 'Square Feet' ? 'Square Feet' : 'Pieces')}>
            <Plus className="w-3.5 h-3.5" />
            Add Rate
          </Button>
        </div>
      </div>

      <Panel
        title="Material & Product Rate List"
        subtitle="Save standard selling rates in Per Sq.Ft or Per Piece. Saved rates appear automatically in Hardware Sales for 1-tap billing."
      >
        {loading ? (
          <div className="space-y-2.5">
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="h-11 bg-slate-100 rounded-lg animate-pulse" />
            ))}
          </div>
        ) : (
          <DataTable
            data={filteredRates}
            columns={columns}
            searchPlaceholder="Search material name, category, or notes..."
            emptyTitle="No saved rates yet"
            emptyDescription="Tap Add Rate to save your first material or hardware price per Sq.Ft or per Piece."
          />
        )}
      </Panel>

      {/* Add / Edit Rate Modal */}
      <Modal
        open={showModal}
        onClose={() => {
          setShowModal(false);
          setEditingRow(null);
        }}
        title={editingRow ? 'Edit Material Rate' : 'Add Material Rate'}
        maxWidth="max-w-lg"
      >
        <form onSubmit={handleSave} className="space-y-3.5">
          <div>
            <FieldLabel required>Material / Product Name</FieldLabel>
            <Input
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              placeholder="e.g., 3-Track uPVC Sliding Window, SS Handle, 5mm Toughened Glass"
              required
            />
          </div>

          <div>
            <FieldLabel required>Pricing Unit</FieldLabel>
            <div className="grid grid-cols-2 gap-2">
              {(['Square Feet', 'Pieces'] as const).map((unitOpt) => {
                const lockedSqft = editingRow?.source === 'window_rate' && unitOpt !== 'Square Feet';
                const active = form.unitType === unitOpt;
                return (
                  <button
                    key={unitOpt}
                    type="button"
                    disabled={lockedSqft}
                    onClick={() => setForm({ ...form, unitType: unitOpt })}
                    className={`py-2.5 px-3 rounded-lg border text-xs font-semibold transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                      active
                        ? 'bg-slate-900 border-slate-900 text-white'
                        : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    {unitOpt === 'Square Feet' ? 'Per Sq.Ft (sqft)' : 'Per Piece (pcs)'}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <FieldLabel required>
                Selling Rate (₹ / {form.unitType === 'Square Feet' ? 'Sq.Ft' : 'Piece'})
              </FieldLabel>
              <Input
                type="number"
                step="0.01"
                min="0"
                value={form.rate}
                onChange={(e) => setForm({ ...form, rate: e.target.value })}
                placeholder="0.00"
                required
              />
            </div>

            <div>
              <FieldLabel>Category</FieldLabel>
              <Select
                value={RATE_CATEGORIES.includes(form.category) ? form.category : 'Other'}
                onChange={(e) => setForm({ ...form, category: e.target.value })}
              >
                {RATE_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </Select>
            </div>
          </div>

          {editingRow?.source !== 'window_rate' && (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <FieldLabel>Cost Rate (₹, Optional)</FieldLabel>
                <Input
                  type="number"
                  step="0.01"
                  min="0"
                  value={form.costRate}
                  onChange={(e) => setForm({ ...form, costRate: e.target.value })}
                  placeholder="Optional"
                />
              </div>
              <div>
                <FieldLabel>Default GST (%)</FieldLabel>
                <Input
                  type="number"
                  min="0"
                  max="28"
                  value={form.gstRate}
                  onChange={(e) => setForm({ ...form, gstRate: e.target.value })}
                />
              </div>
            </div>
          )}

          <div>
            <FieldLabel>Remarks / Specifications (Optional)</FieldLabel>
            <Input
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
              placeholder="e.g., With mosquito mesh, white finish, 12 inch SS"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setShowModal(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={submitting}>
              {submitting ? 'Saving...' : editingRow ? 'Update Rate' : 'Save Rate'}
            </Button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title="Remove Saved Rate"
        message={pendingDelete ? `Remove "${pendingDelete.name}" from your saved Rates list? Past bills will not be affected.` : ''}
        confirmLabel="Remove"
        danger
        loading={submitting}
        onCancel={() => setPendingDelete(null)}
        onConfirm={handleConfirmDelete}
      />
    </div>
  );
}
