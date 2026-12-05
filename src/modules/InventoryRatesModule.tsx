import React, { useEffect, useMemo, useState } from 'react';
import { ColumnDef } from '../components/ui/Primitives';
import { Plus, Upload, Check, X, ArrowUpRight, Pencil, Trash2 } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { AuthUser, BusinessSettings, formatINR } from '../../shared/types';
import {
  Button,
  ConfirmDialog,
  DataTable,
  FieldLabel,
  Input,
  Modal,
  Panel,
  Select,
  StatusText,
} from '../components/ui/Primitives';

interface InventoryRatesModuleProps {
  user: AuthUser;
  settings: BusinessSettings;
  initialFilter?: string;
  onNotify: (msg: string, tone?: 'info' | 'error') => void;
}

export function InventoryRatesModule({
  user,
  settings,
  initialFilter,
  onNotify,
}: InventoryRatesModuleProps) {
  const [tab, setTab] = useState<'inventory' | 'window-rates' | 'import-review'>('inventory');
  const [stockFilter, setStockFilter] = useState(initialFilter === 'low_stock' ? 'low_stock' : 'all');

  const [items, setItems] = useState<Array<Record<string, string>>>([]);
  const [windowRates, setWindowRates] = useState<Array<Record<string, string>>>([]);
  const [stagedRows, setStagedRows] = useState<Array<Record<string, string>>>([]);
  const [suppliers, setSuppliers] = useState<Array<Record<string, string>>>([]);

  const [showInvModal, setShowInvModal] = useState(false);
  const [editingInvId, setEditingInvId] = useState<string>('');
  const [invForm, setInvForm] = useState({
    item_code: '',
    item_name: '',
    category: 'Hardware',
    description: '',
    unit: 'Pieces',
    selling_price: '',
    cost_price: '',
    online_price: '',
    gst_rate: '18',
    opening_stock: '0',
    minimum_stock: '5',
    preferred_supplier_id: '',
    active: true,
  });

  const [showRateModal, setShowRateModal] = useState(false);
  const [editingRateId, setEditingRateId] = useState('');
  const [rateForm, setRateForm] = useState({
    rate_code: '',
    window_name: '',
    material: 'uPVC',
    rate_per_sqft: '',
    remarks: '',
  });

  const [editingStageRow, setEditingStageRow] = useState<Record<string, string> | null>(null);
  const [pendingDelete, setPendingDelete] = useState<{ type: 'inventory' | 'rate'; id: string; name: string } | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const loadAll = async () => {
    try {
      const [invRes, rateRes, impRes, supRes] = await Promise.all([
        apiRequest<{ items: Array<Record<string, string>> }>('/api/inventory'),
        apiRequest<{ rates: Array<Record<string, string>> }>('/api/window-rates'),
        apiRequest<{ items: Array<Record<string, string>> }>('/api/import-review'),
        apiRequest<{ suppliers: Array<Record<string, string>> }>('/api/suppliers'),
      ]);
      setItems(invRes.items);
      setWindowRates(rateRes.rates);
      setStagedRows(impRes.items);
      setSuppliers(supRes.suppliers);
    } catch (err) {
      onNotify((err as Error).message, 'error');
    }
  };

  useEffect(() => {
    loadAll();
  }, []);

  const filteredItems = useMemo(() => {
    if (stockFilter === 'low_stock') {
      return items.filter(
        (i) => i.active !== 'false' && Number(i.available_stock || 0) <= Number(i.minimum_stock || 0)
      );
    }
    if (stockFilter === 'out_of_stock') {
      return items.filter((i) => i.active !== 'false' && Number(i.available_stock || 0) <= 0);
    }
    return items;
  }, [items, stockFilter]);

  const handleSaveInventory = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      if (editingInvId) {
        await apiRequest(`/api/inventory/${editingInvId}`, { method: 'PUT', body: invForm });
        onNotify('Inventory item updated (rate history logged).');
      } else {
        await apiRequest('/api/inventory', { method: 'POST', body: invForm });
        onNotify('Inventory item created.');
      }
      setShowInvModal(false);
      setEditingInvId('');
      await loadAll();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSaveWindowRate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      if (editingRateId) {
        await apiRequest(`/api/window-rates/${editingRateId}`, { method: 'PUT', body: rateForm });
        onNotify('Window rate updated.');
      } else {
        await apiRequest('/api/window-rates', { method: 'POST', body: rateForm });
        onNotify('Window rate added to active catalog.');
      }
      setShowRateModal(false);
      setEditingRateId('');
      setRateForm({ rate_code: '', window_name: '', material: 'uPVC', rate_per_sqft: '', remarks: '' });
      await loadAll();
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
      if (pendingDelete.type === 'inventory') {
        await apiRequest(`/api/inventory/${pendingDelete.id}`, { method: 'DELETE' });
        onNotify(`Removed "${pendingDelete.name}" from inventory.`);
      } else {
        await apiRequest(`/api/window-rates/${pendingDelete.id}`, { method: 'DELETE' });
        onNotify(`Removed window rate "${pendingDelete.name}".`);
      }
      setPendingDelete(null);
      await loadAll();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleWorkbookUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setSubmitting(true);
    try {
      const arrayBuf = await file.arrayBuffer();
      const bytes = new Uint8Array(arrayBuf);
      let binary = '';
      for (let i = 0; i < bytes.byteLength; i++) binary += String.fromCharCode(bytes[i]);
      const base64Data = btoa(binary);

      const res = await apiRequest<{ count: number }>('/api/import-review/upload', {
        method: 'POST',
        body: { fileName: file.name, base64Data },
      });
      onNotify(`Imported ${res.count} rows into Import_Review staging. Review and approve before activating.`);
      await loadAll();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      e.target.value = '';
      setSubmitting(false);
    }
  };

  const handleStageDecision = async (id: string, review_status: 'APPROVED' | 'REJECTED') => {
    try {
      await apiRequest(`/api/import-review/${id}`, { method: 'PUT', body: { review_status } });
      await loadAll();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    }
  };

  const handleSaveStageEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingStageRow) return;
    setSubmitting(true);
    try {
      await apiRequest(`/api/import-review/${editingStageRow.id}`, { method: 'PUT', body: editingStageRow });
      setEditingStageRow(null);
      onNotify('Staged item updated.');
      await loadAll();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handlePromoteApproved = async () => {
    setSubmitting(true);
    try {
      const res = await apiRequest<{ invCount: number; rateCount: number }>('/api/import-review/promote', {
        method: 'POST',
        body: {},
      });
      onNotify(`Activated ${res.invCount} inventory item(s) and ${res.rateCount} window rate(s).`);
      await loadAll();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const pendingStageCount = stagedRows.filter((r) => r.review_status === 'PENDING').length;
  const approvedStageCount = stagedRows.filter((r) => r.review_status === 'APPROVED' && !r.promoted_record_id).length;

  const invCols: ColumnDef<Record<string, string>>[] = [
    { accessorKey: 'item_code', header: 'Code', cell: ({ row }) => <span className="font-num font-semibold text-xs">{row.original.item_code}</span> },
    {
      accessorKey: 'item_name',
      header: 'Product / Material',
      cell: ({ row }) => (
        <div>
          <p className="font-medium text-slate-900">{row.original.item_name}</p>
          <p className="text-xs text-slate-500">{row.original.category} · {row.original.unit}</p>
        </div>
      ),
    },
    {
      accessorKey: 'selling_price',
      header: 'Selling / Cost',
      cell: ({ row }) => (
        <div className="font-num text-xs">
          <p className="font-semibold">{row.original.selling_price ? formatINR(row.original.selling_price) : 'Not set'}</p>
          <p className="text-slate-500">Cost: {row.original.cost_price ? formatINR(row.original.cost_price) : 'Not set'}</p>
        </div>
      ),
    },
    {
      accessorKey: 'online_price',
      header: 'Online Price',
      cell: ({ row }) => (
        <span className="font-num text-xs text-slate-600">
          {row.original.online_price ? formatINR(row.original.online_price) : '—'}
        </span>
      ),
    },
    {
      accessorKey: 'available_stock',
      header: 'Available Stock',
      cell: ({ row }) => {
        const avail = Number(row.original.available_stock || 0);
        const min = Number(row.original.minimum_stock || 0);
        const tone = avail <= 0 ? 'danger' : avail <= min ? 'warning' : 'success';
        return (
          <div>
            <StatusText label={`${avail} ${row.original.unit}`} tone={tone} />
            <p className="text-[11px] text-slate-400 font-num">Min: {min}</p>
          </div>
        );
      },
    },
    {
      id: 'actions',
      header: 'Actions',
      cell: ({ row }) =>
        user.role === 'OWNER' ? (
          <div className="flex items-center gap-1.5">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                const r = row.original;
                setEditingInvId(r.id);
                setInvForm({
                  item_code: r.item_code,
                  item_name: r.item_name,
                  category: r.category,
                  description: r.description,
                  unit: r.unit,
                  selling_price: r.selling_price,
                  cost_price: r.cost_price,
                  online_price: r.online_price,
                  gst_rate: r.gst_rate || '18',
                  opening_stock: r.opening_stock || '0',
                  minimum_stock: r.minimum_stock || '0',
                  preferred_supplier_id: r.preferred_supplier_id || '',
                  active: r.active !== 'false',
                });
                setShowInvModal(true);
              }}
            >
              <Pencil className="w-3.5 h-3.5" />
              Edit
            </Button>
            <button
              type="button"
              onClick={() => setPendingDelete({ type: 'inventory', id: row.original.id, name: row.original.item_name })}
              className="p-1.5 text-red-600 hover:bg-red-50 rounded cursor-pointer"
              title="Remove item"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        ) : (
          <span className="text-xs text-slate-400">Owner only</span>
        ),
    },
  ];

  const rateCols: ColumnDef<Record<string, string>>[] = [
    { accessorKey: 'rate_code', header: 'Code', cell: ({ row }) => <span className="font-num text-xs font-semibold">{row.original.rate_code}</span> },
    { accessorKey: 'window_name', header: 'Window / Partition Name', cell: ({ row }) => <span className="font-medium text-slate-900">{row.original.window_name}</span> },
    { accessorKey: 'material', header: 'Material' },
    {
      accessorKey: 'rate_per_sqft',
      header: 'Rate / Sq.Ft.',
      cell: ({ row }) => (
        <span className="font-num font-semibold text-slate-900">
          {row.original.rate_per_sqft ? formatINR(row.original.rate_per_sqft) : 'Not set'}
        </span>
      ),
    },
    { accessorKey: 'remarks', header: 'Remarks / Specifications', cell: ({ row }) => <span className="text-xs text-slate-600">{row.original.remarks || '—'}</span> },
    {
      id: 'actions',
      header: 'Actions',
      cell: ({ row }) =>
        user.role === 'OWNER' ? (
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                const r = row.original;
                setEditingRateId(r.id);
                setRateForm({
                  rate_code: r.rate_code || '',
                  window_name: r.window_name || '',
                  material: r.material || 'uPVC',
                  rate_per_sqft: r.rate_per_sqft || '',
                  remarks: r.remarks || '',
                });
                setShowRateModal(true);
              }}
              className="p-1.5 text-slate-600 hover:bg-slate-100 rounded cursor-pointer"
              title="Edit rate"
            >
              <Pencil className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setPendingDelete({ type: 'rate', id: row.original.id, name: row.original.window_name })}
              className="p-1.5 text-red-600 hover:bg-red-50 rounded cursor-pointer"
              title="Remove rate"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        ) : (
          <span className="text-xs text-slate-400">Owner only</span>
        ),
    },
  ];

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="overflow-x-auto no-scrollbar -mx-3.5 px-3.5 sm:mx-0 sm:px-0">
          <div className="inline-flex p-1 bg-slate-200/70 rounded-lg min-w-max">
            <button
              type="button"
              onClick={() => setTab('inventory')}
              className={`px-3.5 py-2 sm:py-1.5 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap ${
                tab === 'inventory' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Inventory Master ({items.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('window-rates')}
              className={`px-3.5 py-2 sm:py-1.5 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap ${
                tab === 'window-rates' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Window &amp; Partition Rates ({windowRates.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('import-review')}
              className={`px-3.5 py-2 sm:py-1.5 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap ${
                tab === 'import-review' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Import Review ({pendingStageCount} pending)
            </button>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {tab === 'inventory' && (
            <Button
              size="sm"
              onClick={() => {
                setEditingInvId('');
                setInvForm({
                  item_code: `ITM-${String(items.length + 1).padStart(3, '0')}`,
                  item_name: '',
                  category: 'Hardware',
                  description: '',
                  unit: 'Pieces',
                  selling_price: '',
                  cost_price: '',
                  online_price: '',
                  gst_rate: '18',
                  opening_stock: '0',
                  minimum_stock: '5',
                  preferred_supplier_id: '',
                  active: true,
                });
                setShowInvModal(true);
              }}
            >
              <Plus className="w-3.5 h-3.5" />
              Add Inventory Item
            </Button>
          )}
          {tab === 'window-rates' && user.role === 'OWNER' && (
            <Button
              size="sm"
              onClick={() => {
                setEditingRateId('');
                setRateForm({ rate_code: '', window_name: '', material: 'uPVC', rate_per_sqft: '', remarks: '' });
                setShowRateModal(true);
              }}
            >
              <Plus className="w-3.5 h-3.5" />
              Add Window Rate
            </Button>
          )}
        </div>
      </div>

      {tab === 'inventory' && (
        <Panel title="Active Inventory Master" subtitle="Shared inventory between Hardware Sales and Window Fabrication. Master rate updates never alter past invoices.">
          <DataTable
            data={filteredItems}
            columns={invCols}
            searchPlaceholder="Search item code, name, category..."
            emptyTitle="No active inventory items"
            emptyDescription="Add products manually or upload Simple_Inventory_And_Window_Rates.xlsx in Import Review Staging."
            toolbarExtra={
              <Select value={stockFilter} onChange={(e) => setStockFilter(e.target.value)} className="w-44 min-h-[38px] text-xs">
                <option value="all">All Stock Levels</option>
                <option value="low_stock">Low / Out of Stock</option>
                <option value="out_of_stock">Out of Stock Only</option>
              </Select>
            }
          />
        </Panel>
      )}

      {tab === 'window-rates' && (
        <Panel title="Active Window & Partition Rate Catalog" subtitle="Synced automatically into the Window Billing module for quick rate lookup.">
          <DataTable
            data={windowRates}
            columns={rateCols}
            searchPlaceholder="Search window/partition rates..."
            emptyTitle="No active window rates"
            emptyDescription="Add window/partition sq.ft. rates manually or approve staged entries in Import Review."
          />
        </Panel>
      )}

      {tab === 'import-review' && (
        <Panel
          title="Import Review Staging (Excel / CSV Approval Workflow)"
          subtitle="Upload Simple_Inventory_And_Window_Rates.xlsx here. Imported entries remain pending until reviewed and approved by the Owner. Missing prices and possible duplicates are flagged without auto-filling or silent merging."
          action={
            user.role === 'OWNER' && (
              <div className="flex flex-wrap items-center gap-2">
                <label className="inline-flex items-center gap-2 px-3 py-1.5 min-h-[34px] text-xs font-medium rounded-lg border border-slate-300 bg-white hover:bg-slate-50 cursor-pointer">
                  <Upload className="w-3.5 h-3.5" />
                  Upload .xlsx / .csv
                  <input type="file" accept=".xlsx,.xls,.csv" onChange={handleWorkbookUpload} className="hidden" />
                </label>
                <Button size="sm" variant="success" onClick={handlePromoteApproved} disabled={approvedStageCount === 0 || submitting}>
                  <ArrowUpRight className="w-3.5 h-3.5" />
                  Activate Approved ({approvedStageCount})
                </Button>
              </div>
            )
          }
        >
          {stagedRows.length === 0 ? (
            <div className="border border-dashed border-slate-300 rounded-lg py-10 px-6 text-center bg-slate-50/50">
              <p className="text-sm font-semibold text-slate-800">No staged workbook rows yet</p>
              <p className="text-xs text-slate-500 mt-1 max-w-lg mx-auto">
                Upload your Excel workbook containing Inventory Price List (Name, Selling Price, Cost, Online Price) and/or Window Rate List (Window / Partition Name, Rate / Sq.Ft., Remarks). All rows stay unapproved until you review them.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto border border-slate-200 rounded-lg">
              <table className="w-full text-left text-xs border-collapse">
                <thead className="bg-slate-50 border-b border-slate-200">
                  <tr>
                    <th className="px-3 py-2 font-semibold text-slate-600">Type</th>
                    <th className="px-3 py-2 font-semibold text-slate-600">Original Name</th>
                    <th className="px-3 py-2 font-semibold text-slate-600">Selling / Sq.Ft. Rate</th>
                    <th className="px-3 py-2 font-semibold text-slate-600">Cost</th>
                    <th className="px-3 py-2 font-semibold text-slate-600">Online / Remarks</th>
                    <th className="px-3 py-2 font-semibold text-slate-600">Review Flags</th>
                    <th className="px-3 py-2 font-semibold text-slate-600">Status</th>
                    <th className="px-3 py-2 font-semibold text-slate-600">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {stagedRows.map((row) => (
                    <tr key={row.id} className={row.duplicate_flag ? 'bg-amber-50/40' : ''}>
                      <td className="px-3 py-2 font-medium">{row.import_type === 'WINDOW_RATE' ? 'Window Rate' : 'Inventory'}</td>
                      <td className="px-3 py-2">
                        <p className="font-medium text-slate-900">{row.item_name}</p>
                        <p className="text-[11px] text-slate-400">{row.source_file}</p>
                      </td>
                      <td className="px-3 py-2 font-num">
                        {row.import_type === 'WINDOW_RATE'
                          ? row.rate_per_sqft || <span className="text-red-600">Missing</span>
                          : row.selling_price || <span className="text-red-600">Missing</span>}
                      </td>
                      <td className="px-3 py-2 font-num">{row.cost_price || '—'}</td>
                      <td className="px-3 py-2 text-slate-600">{row.online_price || row.remarks || '—'}</td>
                      <td className="px-3 py-2">
                        {row.duplicate_flag && <div className="text-amber-700 font-semibold">Possible Duplicate</div>}
                        {row.missing_price_flag && <div className="text-red-700">{row.missing_price_flag}</div>}
                        {!row.duplicate_flag && !row.missing_price_flag && <span className="text-slate-400">Clean</span>}
                      </td>
                      <td className="px-3 py-2">
                        <StatusText
                          label={row.review_status}
                          tone={
                            row.review_status === 'IMPORTED' || row.review_status === 'APPROVED'
                              ? 'success'
                              : row.review_status === 'REJECTED'
                              ? 'danger'
                              : 'warning'
                          }
                        />
                      </td>
                      <td className="px-3 py-2">
                        {row.review_status !== 'IMPORTED' && user.role === 'OWNER' && (
                          <div className="flex items-center gap-1">
                            <Button variant="secondary" size="sm" onClick={() => setEditingStageRow({ ...row })}>
                              Edit
                            </Button>
                            <button
                              type="button"
                              onClick={() => handleStageDecision(row.id, 'APPROVED')}
                              className="p-1.5 rounded bg-emerald-50 text-emerald-700 hover:bg-emerald-100 cursor-pointer"
                              title="Approve"
                            >
                              <Check className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleStageDecision(row.id, 'REJECTED')}
                              className="p-1.5 rounded bg-red-50 text-red-700 hover:bg-red-100 cursor-pointer"
                              title="Reject"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>
      )}

      {/* Add / Edit Inventory Modal */}
      <Modal
        open={showInvModal}
        onClose={() => setShowInvModal(false)}
        title={editingInvId ? 'Edit Inventory Item' : 'Add Inventory Item'}
      >
        <form onSubmit={handleSaveInventory} className="space-y-3.5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <FieldLabel required>Item Code</FieldLabel>
              <Input value={invForm.item_code} onChange={(e) => setInvForm({ ...invForm, item_code: e.target.value })} required />
            </div>
            <div>
              <FieldLabel required>Item Name</FieldLabel>
              <Input value={invForm.item_name} onChange={(e) => setInvForm({ ...invForm, item_name: e.target.value })} required />
            </div>
            <div>
              <FieldLabel>Category</FieldLabel>
              <Input value={invForm.category} onChange={(e) => setInvForm({ ...invForm, category: e.target.value })} placeholder="Aluminium Section / uPVC / Hardware / Glass" />
            </div>
            <div>
              <FieldLabel required>Pricing Unit</FieldLabel>
              <Select value={invForm.unit} onChange={(e) => setInvForm({ ...invForm, unit: e.target.value })}>
                {(settings.inventoryUnits || ['Pieces', 'Running Feet', 'Square Feet', 'Lengths', 'Kilograms', 'Boxes', 'Sets']).map((u) => (
                  <option key={u} value={u}>{u}</option>
                ))}
              </Select>
            </div>
            <div>
              <FieldLabel>Selling Price (₹)</FieldLabel>
              <Input type="number" step="0.01" min="0" value={invForm.selling_price} onChange={(e) => setInvForm({ ...invForm, selling_price: e.target.value })} />
            </div>
            <div>
              <FieldLabel>Cost Price (₹)</FieldLabel>
              <Input type="number" step="0.01" min="0" value={invForm.cost_price} onChange={(e) => setInvForm({ ...invForm, cost_price: e.target.value })} />
            </div>
            <div>
              <FieldLabel>Online Price (Optional)</FieldLabel>
              <Input type="number" step="0.01" min="0" value={invForm.online_price} onChange={(e) => setInvForm({ ...invForm, online_price: e.target.value })} />
            </div>
            <div>
              <FieldLabel>GST Rate (%)</FieldLabel>
              <Input type="number" min="0" max="28" value={invForm.gst_rate} onChange={(e) => setInvForm({ ...invForm, gst_rate: e.target.value })} />
            </div>
            {!editingInvId && (
              <div>
                <FieldLabel>Opening Stock</FieldLabel>
                <Input type="number" step="any" min="0" value={invForm.opening_stock} onChange={(e) => setInvForm({ ...invForm, opening_stock: e.target.value })} />
              </div>
            )}
            <div>
              <FieldLabel>Minimum Stock Alert</FieldLabel>
              <Input type="number" step="any" min="0" value={invForm.minimum_stock} onChange={(e) => setInvForm({ ...invForm, minimum_stock: e.target.value })} />
            </div>
            <div>
              <FieldLabel>Preferred Supplier</FieldLabel>
              <Select value={invForm.preferred_supplier_id} onChange={(e) => setInvForm({ ...invForm, preferred_supplier_id: e.target.value })}>
                <option value="">-- None --</option>
                {suppliers.map((s) => (
                  <option key={s.id} value={s.id}>{s.supplier_name}</option>
                ))}
              </Select>
            </div>
            <div>
              <FieldLabel>Description</FieldLabel>
              <Input value={invForm.description} onChange={(e) => setInvForm({ ...invForm, description: e.target.value })} />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setShowInvModal(false)}>Cancel</Button>
            <Button type="submit" disabled={submitting}>{submitting ? 'Saving...' : 'Save Item'}</Button>
          </div>
        </form>
      </Modal>

      {/* Add / Edit Window Rate Modal */}
      <Modal
        open={showRateModal}
        onClose={() => {
          setShowRateModal(false);
          setEditingRateId('');
        }}
        title={editingRateId ? 'Edit Window / Partition Rate' : 'Add Window / Partition Rate'}
        maxWidth="max-w-lg"
      >
        <form onSubmit={handleSaveWindowRate} className="space-y-3.5">
          <div>
            <FieldLabel required>Window / Partition Name</FieldLabel>
            <Input value={rateForm.window_name} onChange={(e) => setRateForm({ ...rateForm, window_name: e.target.value })} required />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <FieldLabel>Material</FieldLabel>
              <Select value={rateForm.material} onChange={(e) => setRateForm({ ...rateForm, material: e.target.value })}>
                <option value="uPVC">uPVC</option>
                <option value="Aluminium">Aluminium</option>
                <option value="Glass Partition">Glass Partition</option>
              </Select>
            </div>
            <div>
              <FieldLabel required>Rate / Sq.Ft. (₹)</FieldLabel>
              <Input type="number" step="0.01" min="0" value={rateForm.rate_per_sqft} onChange={(e) => setRateForm({ ...rateForm, rate_per_sqft: e.target.value })} required />
            </div>
          </div>
          <div>
            <FieldLabel>Remarks (extra charges / specifications)</FieldLabel>
            <Input value={rateForm.remarks} onChange={(e) => setRateForm({ ...rateForm, remarks: e.target.value })} />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setShowRateModal(false)}>Cancel</Button>
            <Button type="submit" disabled={submitting}>{submitting ? 'Saving...' : 'Save Rate'}</Button>
          </div>
        </form>
      </Modal>

      {/* Edit Staged Import Row Modal */}
      <Modal open={Boolean(editingStageRow)} onClose={() => setEditingStageRow(null)} title="Edit Staged Import Row" maxWidth="max-w-lg">
        {editingStageRow && (
          <form onSubmit={handleSaveStageEdit} className="space-y-3.5">
            <div>
              <FieldLabel required>Name</FieldLabel>
              <Input
                value={editingStageRow.item_name}
                onChange={(e) => setEditingStageRow({ ...editingStageRow, item_name: e.target.value })}
                required
              />
            </div>
            {editingStageRow.import_type === 'WINDOW_RATE' ? (
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <FieldLabel>Rate / Sq.Ft. (₹)</FieldLabel>
                  <Input
                    value={editingStageRow.rate_per_sqft}
                    onChange={(e) => setEditingStageRow({ ...editingStageRow, rate_per_sqft: e.target.value })}
                  />
                </div>
                <div>
                  <FieldLabel>Remarks</FieldLabel>
                  <Input
                    value={editingStageRow.remarks}
                    onChange={(e) => setEditingStageRow({ ...editingStageRow, remarks: e.target.value })}
                  />
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <FieldLabel>Selling Price</FieldLabel>
                  <Input
                    value={editingStageRow.selling_price}
                    onChange={(e) => setEditingStageRow({ ...editingStageRow, selling_price: e.target.value })}
                  />
                </div>
                <div>
                  <FieldLabel>Cost Price</FieldLabel>
                  <Input
                    value={editingStageRow.cost_price}
                    onChange={(e) => setEditingStageRow({ ...editingStageRow, cost_price: e.target.value })}
                  />
                </div>
                <div>
                  <FieldLabel>Online Price</FieldLabel>
                  <Input
                    value={editingStageRow.online_price}
                    onChange={(e) => setEditingStageRow({ ...editingStageRow, online_price: e.target.value })}
                  />
                </div>
              </div>
            )}
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="secondary" onClick={() => setEditingStageRow(null)}>Cancel</Button>
              <Button type="submit" disabled={submitting}>Save Changes</Button>
            </div>
          </form>
        )}
      </Modal>

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title={pendingDelete?.type === 'inventory' ? 'Remove Inventory Item' : 'Remove Window Rate'}
        message={pendingDelete ? `Remove "${pendingDelete.name}" permanently from Google Sheets?` : ''}
        confirmLabel="Remove"
        danger
        loading={submitting}
        onCancel={() => setPendingDelete(null)}
        onConfirm={handleConfirmDelete}
      />
    </div>
  );
}
