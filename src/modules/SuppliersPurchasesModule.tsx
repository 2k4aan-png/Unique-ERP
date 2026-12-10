import React, { useEffect, useState } from 'react';
import { ColumnDef } from '../components/ui/Primitives';
import { Plus, CreditCard, Trash2, Pencil } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { BusinessSettings, formatDateDDMMYYYY, formatINR, todayISO } from '../../shared/types';
import {
  Button,
  ConfirmDialog,
  DataTable,
  FieldLabel,
  Input,
  Modal,
  Panel,
  Select,
} from '../components/ui/Primitives';
import { MinimalLoader } from '../components/ui/MinimalLoader';

export function SuppliersPurchasesModule({
  settings,
  onNotify,
}: {
  settings: BusinessSettings;
  onNotify: (msg: string, tone?: 'info' | 'error') => void;
}) {
  const [tab, setTab] = useState<'suppliers' | 'purchases' | 'payments'>('suppliers');
  const [suppliers, setSuppliers] = useState<Array<Record<string, unknown>>>([]);
  const [purchases, setPurchases] = useState<Array<Record<string, string>>>([]);
  const [payments, setPayments] = useState<Array<Record<string, string>>>([]);
  const [inventory, setInventory] = useState<Array<Record<string, string>>>([]);
  const [initialLoading, setInitialLoading] = useState(true);

  const [showSupModal, setShowSupModal] = useState(false);
  const [editingSupId, setEditingSupId] = useState('');
  const [supForm, setSupForm] = useState({
    supplier_name: '',
    contact_person: '',
    mobile: '',
    address: '',
    gstin: '',
    products_supplied: '',
    notes: '',
  });

  const [editingPurchase, setEditingPurchase] = useState<Record<string, string> | null>(null);
  const [editPurForm, setEditPurForm] = useState({
    invoice_no: '',
    purchase_date: todayISO(),
    gst_amount: '0',
    total_amount: '',
    paid_amount: '0',
    notes: '',
  });
  const [pendingDelete, setPendingDelete] = useState<{
    type: 'supplier' | 'purchase' | 'payment';
    id: string;
    label: string;
  } | null>(null);

  const [showPurModal, setShowPurModal] = useState(false);
  const [purForm, setPurForm] = useState({
    supplier_id: '',
    invoice_no: '',
    purchase_date: todayISO(),
    gst_amount: '0',
    paid_amount: '0',
    payment_method: 'Bank Transfer',
    notes: '',
  });
  const [purItems, setPurItems] = useState<Array<{ inventory_id: string; qty: string; purchase_rate: string }>>([
    { inventory_id: '', qty: '1', purchase_rate: '' },
  ]);

  const [paySup, setPaySup] = useState<Record<string, unknown> | null>(null);
  const [payForm, setPayForm] = useState({
    payment_date: todayISO(),
    amount: '',
    payment_method: 'Bank Transfer',
    reference_no: '',
    notes: '',
  });

  const [submitting, setSubmitting] = useState(false);

  const loadAll = async () => {
    try {
      const [sRes, iRes] = await Promise.all([
        apiRequest<{
          suppliers: Array<Record<string, unknown>>;
          purchases: Array<Record<string, string>>;
          payments: Array<Record<string, string>>;
        }>('/api/suppliers'),
        apiRequest<{ items: Array<Record<string, string>> }>('/api/inventory'),
      ]);
      setSuppliers(sRes.suppliers);
      setPurchases(sRes.purchases);
      setPayments(sRes.payments);
      setInventory(iRes.items);
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setInitialLoading(false);
    }
  };

  useEffect(() => {
    loadAll();
  }, []);

  const handleAddSupplier = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      if (editingSupId) {
        await apiRequest(`/api/suppliers/${editingSupId}`, { method: 'PUT', body: supForm });
        onNotify('Supplier details updated.');
      } else {
        await apiRequest('/api/suppliers', { method: 'POST', body: supForm });
        onNotify('Supplier added.');
      }
      setShowSupModal(false);
      setEditingSupId('');
      setSupForm({ supplier_name: '', contact_person: '', mobile: '', address: '', gstin: '', products_supplied: '', notes: '' });
      await loadAll();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleUpdatePurchase = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingPurchase) return;
    setSubmitting(true);
    try {
      await apiRequest(`/api/purchases/${editingPurchase.id}`, {
        method: 'PUT',
        body: {
          invoice_no: editPurForm.invoice_no,
          purchase_date: editPurForm.purchase_date,
          gst_amount: Number(editPurForm.gst_amount) || 0,
          total_amount: Number(editPurForm.total_amount) || 0,
          paid_amount: Number(editPurForm.paid_amount) || 0,
          notes: editPurForm.notes,
        },
      });
      setEditingPurchase(null);
      onNotify(`Updated purchase ${editingPurchase.purchase_no}.`);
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
      if (pendingDelete.type === 'supplier') {
        await apiRequest(`/api/suppliers/${pendingDelete.id}`, { method: 'DELETE' });
        onNotify(`Removed supplier ${pendingDelete.label}.`);
      } else if (pendingDelete.type === 'purchase') {
        await apiRequest(`/api/purchases/${pendingDelete.id}`, { method: 'DELETE' });
        onNotify(`Removed purchase ${pendingDelete.label}.`);
      } else {
        await apiRequest(`/api/supplier-payments/${pendingDelete.id}`, { method: 'DELETE' });
        onNotify(`Removed supplier payment ${pendingDelete.label}.`);
      }
      setPendingDelete(null);
      await loadAll();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleAddPurchase = async (e: React.FormEvent) => {
    e.preventDefault();
    const validLines = purItems
      .filter((l) => l.inventory_id && Number(l.qty) > 0)
      .map((l) => ({
        inventory_id: l.inventory_id,
        qty: Number(l.qty),
        purchase_rate: Number(l.purchase_rate) || 0,
      }));
    if (validLines.length === 0) {
      onNotify('Add at least one valid inventory item.', 'error');
      return;
    }
    setSubmitting(true);
    try {
      await apiRequest('/api/purchases', {
        method: 'POST',
        body: {
          ...purForm,
          gst_amount: Number(purForm.gst_amount) || 0,
          paid_amount: Number(purForm.paid_amount) || 0,
          items: validLines,
        },
      });
      setShowPurModal(false);
      setPurForm({ supplier_id: '', invoice_no: '', purchase_date: todayISO(), gst_amount: '0', paid_amount: '0', payment_method: 'Bank Transfer', notes: '' });
      setPurItems([{ inventory_id: '', qty: '1', purchase_rate: '' }]);
      onNotify('Purchase recorded and inventory stock increased automatically.');
      await loadAll();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRecordSupPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!paySup) return;
    setSubmitting(true);
    try {
      await apiRequest('/api/supplier-payments', {
        method: 'POST',
        body: {
          supplier_id: String(paySup.id),
          ...payForm,
          amount: Number(payForm.amount),
        },
      });
      setPaySup(null);
      setPayForm({ payment_date: todayISO(), amount: '', payment_method: 'Bank Transfer', reference_no: '', notes: '' });
      onNotify('Supplier payment recorded and balance updated.');
      await loadAll();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const purSubtotal = purItems.reduce((s, l) => s + (Number(l.qty) || 0) * (Number(l.purchase_rate) || 0), 0);
  const purTotal = purSubtotal + (Number(purForm.gst_amount) || 0);

  const supCols: ColumnDef<Record<string, unknown>>[] = [
    {
      accessorKey: 'supplier_name',
      header: 'Supplier',
      cell: ({ row }) => (
        <div>
          <p className="font-medium text-slate-900">{String(row.original.supplier_name)}</p>
          <p className="text-xs text-slate-500">
            {String(row.original.contact_person || '')} {row.original.mobile ? `· ${String(row.original.mobile)}` : ''}
          </p>
        </div>
      ),
    },
    { accessorKey: 'gstin', header: 'GSTIN', cell: ({ row }) => <span className="font-num text-xs">{String(row.original.gstin || '—')}</span> },
    { accessorKey: 'products_supplied', header: 'Products Supplied', cell: ({ row }) => <span className="text-xs text-slate-600">{String(row.original.products_supplied || '—')}</span> },
    { accessorKey: 'total_purchases', header: 'Total Purchases', cell: ({ row }) => <span className="font-num text-xs font-semibold">{formatINR(Number(row.original.total_purchases || 0))}</span> },
    { accessorKey: 'total_payments', header: 'Paid', cell: ({ row }) => <span className="font-num text-xs text-emerald-700">{formatINR(Number(row.original.total_payments || 0))}</span> },
    {
      accessorKey: 'balance_due',
      header: 'Balance Due',
      cell: ({ row }) => {
        const bal = Number(row.original.balance_due || 0);
        return <span className={`font-num text-xs font-bold ${bal > 0 ? 'text-amber-700' : 'text-slate-400'}`}>{formatINR(bal)}</span>;
      },
    },
    {
      id: 'actions',
      header: 'Actions',
      cell: ({ row }) => (
        <div className="flex items-center gap-1.5">
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              setPaySup(row.original);
              setPayForm({
                payment_date: todayISO(),
                amount: String(row.original.balance_due || ''),
                payment_method: 'Bank Transfer',
                reference_no: '',
                notes: '',
              });
            }}
          >
            <CreditCard className="w-3.5 h-3.5" />
            Pay
          </Button>
          <button
            type="button"
            onClick={() => {
              const r = row.original;
              setEditingSupId(String(r.id));
              setSupForm({
                supplier_name: String(r.supplier_name || ''),
                contact_person: String(r.contact_person || ''),
                mobile: String(r.mobile || ''),
                address: String(r.address || ''),
                gstin: String(r.gstin || ''),
                products_supplied: String(r.products_supplied || ''),
                notes: String(r.notes || ''),
              });
              setShowSupModal(true);
            }}
            className="p-1.5 text-slate-600 hover:bg-slate-100 rounded cursor-pointer"
            title="Edit supplier"
          >
            <Pencil className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() =>
              setPendingDelete({
                type: 'supplier',
                id: String(row.original.id),
                label: String(row.original.supplier_name || ''),
              })
            }
            className="p-1.5 text-red-600 hover:bg-red-50 rounded cursor-pointer"
            title="Remove supplier"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      ),
    },
  ];

  const purCols: ColumnDef<Record<string, string>>[] = [
    { accessorKey: 'purchase_no', header: 'Purchase No.', cell: ({ row }) => <span className="font-num font-semibold text-xs">{row.original.purchase_no}</span> },
    { accessorKey: 'purchase_date', header: 'Date', cell: ({ row }) => <span className="font-num text-xs">{formatDateDDMMYYYY(row.original.purchase_date)}</span> },
    { accessorKey: 'supplier_name', header: 'Supplier', cell: ({ row }) => <span className="font-medium text-slate-900">{row.original.supplier_name}</span> },
    { accessorKey: 'invoice_no', header: 'Supplier Inv #', cell: ({ row }) => <span className="font-num text-xs">{row.original.invoice_no}</span> },
    { accessorKey: 'total_amount', header: 'Total / Paid', cell: ({ row }) => <div className="font-num text-xs"><p className="font-semibold">{formatINR(row.original.total_amount)}</p><p className="text-emerald-700">Paid: {formatINR(row.original.paid_amount)}</p></div> },
    { accessorKey: 'outstanding_amount', header: 'Outstanding', cell: ({ row }) => <span className="font-num text-xs font-semibold text-amber-700">{formatINR(row.original.outstanding_amount)}</span> },
    {
      id: 'actions',
      header: 'Actions',
      cell: ({ row }) => (
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => {
              const r = row.original;
              setEditingPurchase(r);
              setEditPurForm({
                invoice_no: r.invoice_no || '',
                purchase_date: r.purchase_date || todayISO(),
                gst_amount: r.gst_amount || '0',
                total_amount: r.total_amount || '0',
                paid_amount: r.paid_amount || '0',
                notes: r.notes || '',
              });
            }}
            className="p-1.5 text-slate-600 hover:bg-slate-100 rounded cursor-pointer"
            title="Edit purchase"
          >
            <Pencil className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() =>
              setPendingDelete({
                type: 'purchase',
                id: row.original.id,
                label: `${row.original.purchase_no} (${row.original.supplier_name})`,
              })
            }
            className="p-1.5 text-red-600 hover:bg-red-50 rounded cursor-pointer"
            title="Remove purchase"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      ),
    },
  ];

  const payCols: ColumnDef<Record<string, string>>[] = [
    { accessorKey: 'payment_no', header: 'Payment #', cell: ({ row }) => <span className="font-num text-xs font-semibold">{row.original.payment_no}</span> },
    { accessorKey: 'payment_date', header: 'Date', cell: ({ row }) => <span className="font-num text-xs">{formatDateDDMMYYYY(row.original.payment_date)}</span> },
    { accessorKey: 'payment_method', header: 'Method' },
    { accessorKey: 'reference_no', header: 'Reference', cell: ({ row }) => <span className="font-num text-xs">{row.original.reference_no || '—'}</span> },
    { accessorKey: 'amount', header: 'Amount', cell: ({ row }) => <span className="font-num text-xs font-bold text-slate-900">{formatINR(row.original.amount)}</span> },
    {
      id: 'actions',
      header: 'Actions',
      cell: ({ row }) => (
        <button
          type="button"
          onClick={() =>
            setPendingDelete({
              type: 'payment',
              id: row.original.id,
              label: `${row.original.payment_no} (${formatINR(row.original.amount)})`,
            })
          }
          className="p-1.5 text-red-600 hover:bg-red-50 rounded cursor-pointer"
          title="Remove payment"
        >
          <Trash2 className="w-3.5 h-3.5" />
        </button>
      ),
    },
  ];

  if (initialLoading) {
    return <MinimalLoader label="Loading suppliers & purchases..." />;
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex p-1 bg-slate-200/70 rounded-lg">
          <button
            type="button"
            onClick={() => setTab('suppliers')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
              tab === 'suppliers' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Suppliers ({suppliers.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('purchases')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
              tab === 'purchases' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Inventory Purchases ({purchases.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('payments')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
              tab === 'payments' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Supplier Payments ({payments.length})
          </button>
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              setEditingSupId('');
              setSupForm({ supplier_name: '', contact_person: '', mobile: '', address: '', gstin: '', products_supplied: '', notes: '' });
              setShowSupModal(true);
            }}
          >
            <Plus className="w-3.5 h-3.5" />
            Add Supplier
          </Button>
          <Button size="sm" onClick={() => setShowPurModal(true)}>
            <Plus className="w-3.5 h-3.5" />
            Record Purchase
          </Button>
        </div>
      </div>

      <div key={tab} className="animate-tab-enter">
      {tab === 'suppliers' && (
        <Panel title="Suppliers & Credit Balances" subtitle="Supplier Balance = Total Purchases − Total Payments.">
          <DataTable
            data={suppliers}
            columns={supCols}
            searchPlaceholder="Search suppliers..."
            emptyTitle="No suppliers registered"
            emptyDescription="Add aluminium profile, uPVC, glass, and hardware suppliers to record purchases and track outstanding payables."
          />
        </Panel>
      )}

      {tab === 'purchases' && (
        <Panel title="Inventory Purchases" subtitle="Saving a purchase automatically increases available stock in Inventory Master and keeps inventory purchases separate from operating expenses.">
          <DataTable
            data={purchases}
            columns={purCols}
            searchPlaceholder="Search purchases..."
            emptyTitle="No purchases recorded"
            emptyDescription="Record incoming supplier purchase bills to replenish stock automatically."
          />
        </Panel>
      )}

      {tab === 'payments' && (
        <Panel title="Supplier Payment History">
          <DataTable
            data={payments}
            columns={payCols}
            searchPlaceholder="Search payments..."
            emptyTitle="No supplier payments recorded"
            emptyDescription="Record full or partial payments from the Suppliers tab."
          />
        </Panel>
      )}
      </div>

      {/* Add / Edit Supplier Modal */}
      <Modal
        open={showSupModal}
        onClose={() => {
          setShowSupModal(false);
          setEditingSupId('');
        }}
        title={editingSupId ? 'Edit Supplier' : 'Add Supplier'}
      >
        <form onSubmit={handleAddSupplier} className="space-y-3.5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <FieldLabel required>Supplier Name</FieldLabel>
              <Input value={supForm.supplier_name} onChange={(e) => setSupForm({ ...supForm, supplier_name: e.target.value })} required />
            </div>
            <div>
              <FieldLabel>Contact Person</FieldLabel>
              <Input value={supForm.contact_person} onChange={(e) => setSupForm({ ...supForm, contact_person: e.target.value })} />
            </div>
            <div>
              <FieldLabel required>Mobile</FieldLabel>
              <Input value={supForm.mobile} onChange={(e) => setSupForm({ ...supForm, mobile: e.target.value })} required />
            </div>
            <div>
              <FieldLabel>GSTIN</FieldLabel>
              <Input value={supForm.gstin} onChange={(e) => setSupForm({ ...supForm, gstin: e.target.value.toUpperCase() })} />
            </div>
            <div className="sm:col-span-2">
              <FieldLabel>Address</FieldLabel>
              <Input value={supForm.address} onChange={(e) => setSupForm({ ...supForm, address: e.target.value })} />
            </div>
            <div className="sm:col-span-2">
              <FieldLabel>Products Supplied</FieldLabel>
              <Input value={supForm.products_supplied} onChange={(e) => setSupForm({ ...supForm, products_supplied: e.target.value })} placeholder="e.g. uPVC profiles, Toughened glass, SS mesh, locks" />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setShowSupModal(false)}>Cancel</Button>
            <Button type="submit" disabled={submitting}>{submitting ? 'Saving...' : 'Save Supplier'}</Button>
          </div>
        </form>
      </Modal>

      {/* Record Purchase Modal */}
      <Modal open={showPurModal} onClose={() => setShowPurModal(false)} title="Record Inventory Purchase" subtitle="Stock levels increase automatically on save." maxWidth="max-w-3xl">
        <form onSubmit={handleAddPurchase} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <FieldLabel required>Supplier</FieldLabel>
              <Select value={purForm.supplier_id} onChange={(e) => setPurForm({ ...purForm, supplier_id: e.target.value })} required>
                <option value="">-- Choose Supplier --</option>
                {suppliers.map((s) => (
                  <option key={String(s.id)} value={String(s.id)}>{String(s.supplier_name)}</option>
                ))}
              </Select>
            </div>
            <div>
              <FieldLabel required>Supplier Invoice No.</FieldLabel>
              <Input value={purForm.invoice_no} onChange={(e) => setPurForm({ ...purForm, invoice_no: e.target.value })} required />
            </div>
            <div>
              <FieldLabel required>Purchase Date</FieldLabel>
              <Input type="date" value={purForm.purchase_date} onChange={(e) => setPurForm({ ...purForm, purchase_date: e.target.value })} required />
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <FieldLabel required>Purchased Items</FieldLabel>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => setPurItems([...purItems, { inventory_id: '', qty: '1', purchase_rate: '' }])}
              >
                + Add Line
              </Button>
            </div>
            {purItems.map((line, idx) => (
              <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                <div className="col-span-6">
                  <Select
                    value={line.inventory_id}
                    onChange={(e) => {
                      const id = e.target.value;
                      const inv = inventory.find((x) => x.id === id);
                      setPurItems(
                        purItems.map((it, i) =>
                          i === idx ? { ...it, inventory_id: id, purchase_rate: inv?.cost_price || it.purchase_rate } : it
                        )
                      );
                    }}
                    required
                  >
                    <option value="">-- Choose Inventory Item --</option>
                    {inventory.map((i) => (
                      <option key={i.id} value={i.id}>{i.item_code} · {i.item_name} ({i.unit})</option>
                    ))}
                  </Select>
                </div>
                <div className="col-span-2">
                  <Input
                    type="number"
                    step="any"
                    min="0.01"
                    placeholder="Qty"
                    value={line.qty}
                    onChange={(e) => setPurItems(purItems.map((it, i) => (i === idx ? { ...it, qty: e.target.value } : it)))}
                    required
                  />
                </div>
                <div className="col-span-3">
                  <Input
                    type="number"
                    step="0.01"
                    min="0"
                    placeholder="Rate ₹"
                    value={line.purchase_rate}
                    onChange={(e) => setPurItems(purItems.map((it, i) => (i === idx ? { ...it, purchase_rate: e.target.value } : it)))}
                    required
                  />
                </div>
                <div className="col-span-1 text-center">
                  {purItems.length > 1 && (
                    <button
                      type="button"
                      onClick={() => setPurItems(purItems.filter((_, i) => i !== idx))}
                      className="p-1.5 text-red-600 hover:bg-red-50 rounded cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2 border-t border-slate-200">
            <div>
              <FieldLabel>GST Amount (₹)</FieldLabel>
              <Input type="number" step="0.01" min="0" value={purForm.gst_amount} onChange={(e) => setPurForm({ ...purForm, gst_amount: e.target.value })} />
            </div>
            <div>
              <FieldLabel>Total Purchase</FieldLabel>
              <div className="min-h-[40px] flex items-center px-3 rounded-lg bg-slate-100 font-num text-sm font-bold text-slate-900">
                {formatINR(purTotal)}
              </div>
            </div>
            <div>
              <FieldLabel>Amount Paid Now (₹)</FieldLabel>
              <Input type="number" step="0.01" min="0" value={purForm.paid_amount} onChange={(e) => setPurForm({ ...purForm, paid_amount: e.target.value })} />
            </div>
            <div>
              <FieldLabel>Payment Method</FieldLabel>
              <Select value={purForm.payment_method} onChange={(e) => setPurForm({ ...purForm, payment_method: e.target.value })}>
                {(settings.paymentMethods || ['Cash', 'UPI', 'Bank Transfer', 'Cheque']).map((m) => (
                  <option key={m} value={m}>{m}</option>
                ))}
              </Select>
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setShowPurModal(false)}>Cancel</Button>
            <Button type="submit" disabled={submitting}>{submitting ? 'Saving...' : 'Save Purchase & Increase Stock'}</Button>
          </div>
        </form>
      </Modal>

      {/* Supplier Payment Modal */}
      <Modal open={Boolean(paySup)} onClose={() => setPaySup(null)} title={`Pay Supplier · ${String(paySup?.supplier_name || '')}`} maxWidth="max-w-md">
        <form onSubmit={handleRecordSupPayment} className="space-y-3.5">
          <div>
            <FieldLabel required>Amount (₹)</FieldLabel>
            <Input type="number" step="0.01" min="1" value={payForm.amount} onChange={(e) => setPayForm({ ...payForm, amount: e.target.value })} required />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <FieldLabel required>Date</FieldLabel>
              <Input type="date" value={payForm.payment_date} onChange={(e) => setPayForm({ ...payForm, payment_date: e.target.value })} required />
            </div>
            <div>
              <FieldLabel required>Method</FieldLabel>
              <Select value={payForm.payment_method} onChange={(e) => setPayForm({ ...payForm, payment_method: e.target.value })}>
                {(settings.paymentMethods || ['Cash', 'UPI', 'Bank Transfer', 'Cheque']).map((m) => (
                  <option key={m} value={m}>{m}</option>
                ))}
              </Select>
            </div>
          </div>
          <div>
            <FieldLabel>Reference / UTR</FieldLabel>
            <Input value={payForm.reference_no} onChange={(e) => setPayForm({ ...payForm, reference_no: e.target.value })} />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setPaySup(null)}>Cancel</Button>
            <Button type="submit" disabled={submitting}>{submitting ? 'Saving...' : 'Record Payment'}</Button>
          </div>
        </form>
      </Modal>

      {/* Edit Purchase Modal */}
      <Modal
        open={Boolean(editingPurchase)}
        onClose={() => setEditingPurchase(null)}
        title={`Edit Purchase · ${editingPurchase?.purchase_no || ''}`}
        subtitle={editingPurchase?.supplier_name || ''}
        maxWidth="max-w-lg"
      >
        <form onSubmit={handleUpdatePurchase} className="space-y-3.5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <FieldLabel required>Supplier Invoice No.</FieldLabel>
              <Input
                value={editPurForm.invoice_no}
                onChange={(e) => setEditPurForm({ ...editPurForm, invoice_no: e.target.value })}
                required
              />
            </div>
            <div>
              <FieldLabel required>Purchase Date</FieldLabel>
              <Input
                type="date"
                value={editPurForm.purchase_date}
                onChange={(e) => setEditPurForm({ ...editPurForm, purchase_date: e.target.value })}
                required
              />
            </div>
            <div>
              <FieldLabel>GST Amount (₹)</FieldLabel>
              <Input
                type="number"
                step="0.01"
                min="0"
                value={editPurForm.gst_amount}
                onChange={(e) => setEditPurForm({ ...editPurForm, gst_amount: e.target.value })}
              />
            </div>
            <div>
              <FieldLabel required>Total Amount (₹)</FieldLabel>
              <Input
                type="number"
                step="0.01"
                min="0"
                value={editPurForm.total_amount}
                onChange={(e) => setEditPurForm({ ...editPurForm, total_amount: e.target.value })}
                required
              />
            </div>
            <div>
              <FieldLabel>Paid Amount (₹)</FieldLabel>
              <Input
                type="number"
                step="0.01"
                min="0"
                value={editPurForm.paid_amount}
                onChange={(e) => setEditPurForm({ ...editPurForm, paid_amount: e.target.value })}
              />
            </div>
            <div>
              <FieldLabel>Notes</FieldLabel>
              <Input
                value={editPurForm.notes}
                onChange={(e) => setEditPurForm({ ...editPurForm, notes: e.target.value })}
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setEditingPurchase(null)}>
              Cancel
            </Button>
            <Button type="submit" disabled={submitting}>
              {submitting ? 'Saving...' : 'Save Changes'}
            </Button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title={
          pendingDelete?.type === 'supplier'
            ? 'Remove Supplier'
            : pendingDelete?.type === 'purchase'
            ? 'Remove Purchase'
            : 'Remove Supplier Payment'
        }
        message={pendingDelete ? `Remove ${pendingDelete.label} permanently from Google Sheets?` : ''}
        confirmLabel="Remove"
        danger
        loading={submitting}
        onCancel={() => setPendingDelete(null)}
        onConfirm={handleConfirmDelete}
      />
    </div>
  );
}
