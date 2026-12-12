import React, { useEffect, useMemo, useState } from 'react';
import { ColumnDef } from '../components/ui/Primitives';
import {
  ArrowLeft,
  BookOpen,
  CreditCard,
  History,
  Pencil,
  Plus,
  Trash2,
} from 'lucide-react';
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

interface SupplierRow {
  id: string;
  supplier_name: string;
  contact_person: string;
  mobile: string;
  address: string;
  gstin: string;
  products_supplied: string;
  notes: string;
  total_purchases: number;
  total_payments: number;
  balance_due: number;
}

interface PurchaseLineDraft {
  description: string;
  amount: string;
}

interface LedgerRow {
  id: string;
  kind: 'bill' | 'payment';
  date: string;
  createdAt: string;
  refNo: string;
  description: string;
  subDetail: string;
  debit: number; // bill added (+)
  credit: number; // payment deducted (-)
  runningBalance: number;
  raw: Record<string, string>;
}

function parsePurchaseLines(raw: Record<string, string>): Array<{ description: string; amount: number }> {
  try {
    const parsed = raw.items_json ? JSON.parse(raw.items_json) : [];
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed.map((it: Record<string, unknown>) => ({
        description: String(it.description || it.item_name || 'Material purchase'),
        amount: Number(it.line_total ?? it.amount ?? 0) || 0,
      }));
    }
  } catch {
    // ignore malformed json
  }
  const fallbackAmt = Number(raw.subtotal || raw.total_amount || 0);
  return [{ description: raw.notes || 'Material purchase', amount: fallbackAmt }];
}

export function SuppliersPurchasesModule({
  settings,
  onNotify,
}: {
  settings: BusinessSettings;
  onNotify: (msg: string, tone?: 'info' | 'error') => void;
}) {
  const [tab, setTab] = useState<'suppliers' | 'purchases' | 'payments'>('suppliers');
  const [selectedSupplierId, setSelectedSupplierId] = useState<string>('');
  const [suppliers, setSuppliers] = useState<SupplierRow[]>([]);
  const [purchases, setPurchases] = useState<Array<Record<string, string>>>([]);
  const [payments, setPayments] = useState<Array<Record<string, string>>>([]);
  const [initialLoading, setInitialLoading] = useState(true);

  // Add / Edit Supplier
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

  // Record / Edit Purchase Bill (Free-Text Description & Amount)
  const [showPurModal, setShowPurModal] = useState(false);
  const [editingPurId, setEditingPurId] = useState('');
  const [purForm, setPurForm] = useState({
    supplier_id: '',
    invoice_no: '',
    purchase_date: todayISO(),
    gst_amount: '0',
    paid_amount: '0',
    payment_method: 'Cash',
    notes: '',
  });
  const [purLines, setPurLines] = useState<PurchaseLineDraft[]>([{ description: '', amount: '' }]);

  // Brought Forward Balance modal
  const [showOpeningModal, setShowOpeningModal] = useState(false);
  const [openingForm, setOpeningForm] = useState({
    supplier_id: '',
    date: todayISO(),
    amount: '',
    notes: 'Brought forward from physical collection book',
  });

  // Record / Edit Payment Deduction modal
  const [showPayModal, setShowPayModal] = useState(false);
  const [editingPayId, setEditingPayId] = useState('');
  const [paySupplierId, setPaySupplierId] = useState('');
  const [payForm, setPayForm] = useState({
    payment_date: todayISO(),
    amount: '',
    payment_method: 'Cash',
    reference_no: '',
    notes: '',
  });

  const [pendingDelete, setPendingDelete] = useState<{
    type: 'supplier' | 'purchase' | 'payment';
    id: string;
    label: string;
  } | null>(null);

  const [submitting, setSubmitting] = useState(false);

  const loadAll = async () => {
    try {
      const sRes = await apiRequest<{
        suppliers: SupplierRow[];
        purchases: Array<Record<string, string>>;
        payments: Array<Record<string, string>>;
      }>('/api/suppliers');
      setSuppliers(sRes.suppliers || []);
      setPurchases(sRes.purchases || []);
      setPayments(sRes.payments || []);
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setInitialLoading(false);
    }
  };

  useEffect(() => {
    loadAll();
  }, []);

  const selectedSupplier = useMemo(
    () => suppliers.find((s) => s.id === selectedSupplierId) || null,
    [suppliers, selectedSupplierId]
  );

  const activePaySupplier = useMemo(
    () => suppliers.find((s) => s.id === paySupplierId) || null,
    [suppliers, paySupplierId]
  );

  // Build chronological running-balance book for the selected supplier
  const supplierLedger = useMemo<LedgerRow[]>(() => {
    if (!selectedSupplierId) return [];
    const sBills = purchases
      .filter((p) => p.supplier_id === selectedSupplierId && p.status !== 'CANCELLED')
      .map((p) => {
        const lines = parsePurchaseLines(p);
        const lineDesc = lines.map((l) => l.description).filter(Boolean).join(', ');
        const isOpening =
          (p.invoice_no || '').toLowerCase() === 'brought forward' ||
          lineDesc.toLowerCase().includes('brought forward');
        const gst = Number(p.gst_amount || 0);
        return {
          id: p.id,
          kind: 'bill' as const,
          date: p.purchase_date || (p.created_at || '').slice(0, 10),
          createdAt: p.created_at || '',
          refNo: isOpening ? 'Brought Forward' : p.invoice_no || p.purchase_no || 'Bill',
          description: lineDesc || p.notes || 'Material bill',
          subDetail: gst > 0 ? `Includes GST ${formatINR(gst)}` : p.notes && p.notes !== lineDesc ? p.notes : '',
          debit: Number(p.total_amount || 0),
          credit: 0,
          runningBalance: 0,
          raw: p,
        };
      });

    const sPays = payments
      .filter((p) => p.supplier_id === selectedSupplierId && p.status !== 'REVERSED')
      .map((p) => ({
        id: p.id,
        kind: 'payment' as const,
        date: p.payment_date || (p.created_at || '').slice(0, 10),
        createdAt: p.created_at || '',
        refNo: p.reference_no || p.payment_no || 'Payment',
        description: `Paid via ${p.payment_method || 'Cash'}`,
        subDetail: p.notes || '',
        debit: 0,
        credit: Number(p.amount || 0),
        runningBalance: 0,
        raw: p,
      }));

    // Sort oldest to newest (Bills before Payments on the same date so balance deducts cleanly)
    const combined = [...sBills, ...sPays].sort((a, b) => {
      const dateCmp = (a.date || '').localeCompare(b.date || '');
      if (dateCmp !== 0) return dateCmp;
      if (a.kind !== b.kind) return a.kind === 'bill' ? -1 : 1;
      return (a.createdAt || '').localeCompare(b.createdAt || '');
    });

    let running = 0;
    return combined.map((row) => {
      running = Number((running + row.debit - row.credit).toFixed(2));
      return { ...row, runningBalance: running };
    });
  }, [selectedSupplierId, purchases, payments]);

  const purSubtotal = purLines.reduce((s, ln) => s + (Number(ln.amount) || 0), 0);
  const purTotal = purSubtotal + (Number(purForm.gst_amount) || 0);

  const openNewBillModal = (defaultSupplierId = '') => {
    setEditingPurId('');
    setPurForm({
      supplier_id: defaultSupplierId || selectedSupplierId || suppliers[0]?.id || '',
      invoice_no: '',
      purchase_date: todayISO(),
      gst_amount: '0',
      paid_amount: '0',
      payment_method: settings.paymentMethods[0] || 'Cash',
      notes: '',
    });
    setPurLines([{ description: '', amount: '' }]);
    setShowPurModal(true);
  };

  const openEditBillModal = (bill: Record<string, string>) => {
    const lines = parsePurchaseLines(bill);
    setEditingPurId(bill.id);
    setPurForm({
      supplier_id: bill.supplier_id || '',
      invoice_no: bill.invoice_no || '',
      purchase_date: bill.purchase_date || todayISO(),
      gst_amount: bill.gst_amount || '0',
      paid_amount: bill.paid_amount || '0',
      payment_method: bill.payment_method || 'Cash',
      notes: bill.notes || '',
    });
    setPurLines(
      lines.length > 0
        ? lines.map((l) => ({ description: l.description, amount: String(l.amount || '') }))
        : [{ description: bill.notes || '', amount: bill.subtotal || bill.total_amount || '' }]
    );
    setShowPurModal(true);
  };

  const openNewPaymentModal = (supId: string) => {
    setEditingPayId('');
    setPaySupplierId(supId);
    setPayForm({
      payment_date: todayISO(),
      amount: '',
      payment_method: settings.paymentMethods[0] || 'Cash',
      reference_no: '',
      notes: '',
    });
    setShowPayModal(true);
  };

  const openEditPaymentModal = (pay: Record<string, string>) => {
    setEditingPayId(pay.id);
    setPaySupplierId(pay.supplier_id || '');
    setPayForm({
      payment_date: pay.payment_date || todayISO(),
      amount: pay.amount || '',
      payment_method: pay.payment_method || 'Cash',
      reference_no: pay.reference_no || '',
      notes: pay.notes || '',
    });
    setShowPayModal(true);
  };

  const handleSaveSupplier = async (e: React.FormEvent) => {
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
      setSupForm({
        supplier_name: '',
        contact_person: '',
        mobile: '',
        address: '',
        gstin: '',
        products_supplied: '',
        notes: '',
      });
      await loadAll();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSavePurchase = async (e: React.FormEvent) => {
    e.preventDefault();
    const validLines = purLines
      .map((ln) => ({
        description: ln.description.trim(),
        amount: Number(ln.amount) || 0,
      }))
      .filter((ln) => ln.description && ln.amount > 0);

    if (!purForm.supplier_id) {
      onNotify('Please select a supplier.', 'error');
      return;
    }
    if (validLines.length === 0) {
      onNotify('Enter at least one item description and amount.', 'error');
      return;
    }

    setSubmitting(true);
    try {
      if (editingPurId) {
        await apiRequest(`/api/purchases/${editingPurId}`, {
          method: 'PUT',
          body: {
            invoice_no: purForm.invoice_no,
            purchase_date: purForm.purchase_date,
            gst_amount: Number(purForm.gst_amount) || 0,
            notes: purForm.notes,
            items: validLines,
          },
        });
        onNotify('Supplier bill updated.');
      } else {
        await apiRequest('/api/purchases', {
          method: 'POST',
          body: {
            supplier_id: purForm.supplier_id,
            invoice_no: purForm.invoice_no,
            purchase_date: purForm.purchase_date,
            gst_amount: Number(purForm.gst_amount) || 0,
            paid_amount: Number(purForm.paid_amount) || 0,
            payment_method: purForm.payment_method,
            notes: purForm.notes,
            items: validLines,
          },
        });
        onNotify('Supplier bill saved to ledger.');
      }
      setShowPurModal(false);
      setEditingPurId('');
      await loadAll();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSaveOpeningBalance = async (e: React.FormEvent) => {
    e.preventDefault();
    const amt = Number(openingForm.amount) || 0;
    if (!openingForm.supplier_id || amt <= 0) {
      onNotify('Enter a valid brought-forward amount.', 'error');
      return;
    }
    setSubmitting(true);
    try {
      await apiRequest('/api/purchases', {
        method: 'POST',
        body: {
          supplier_id: openingForm.supplier_id,
          invoice_no: 'Brought Forward',
          purchase_date: openingForm.date,
          gst_amount: 0,
          paid_amount: 0,
          payment_method: 'Cash',
          notes: openingForm.notes,
          is_opening_balance: true,
          items: [{ description: 'Brought Forward Balance', amount: amt }],
        },
      });
      setShowOpeningModal(false);
      onNotify('Brought forward balance added.');
      await loadAll();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSavePayment = async (e: React.FormEvent) => {
    e.preventDefault();
    const amt = Number(payForm.amount) || 0;
    if (!paySupplierId || amt <= 0) {
      onNotify('Enter a valid payment amount.', 'error');
      return;
    }
    setSubmitting(true);
    try {
      if (editingPayId) {
        await apiRequest(`/api/supplier-payments/${editingPayId}`, {
          method: 'PUT',
          body: {
            payment_date: payForm.payment_date,
            amount: amt,
            payment_method: payForm.payment_method,
            reference_no: payForm.reference_no,
            notes: payForm.notes,
          },
        });
        onNotify('Payment entry updated.');
      } else {
        await apiRequest('/api/supplier-payments', {
          method: 'POST',
          body: {
            supplier_id: paySupplierId,
            payment_date: payForm.payment_date,
            amount: amt,
            payment_method: payForm.payment_method,
            reference_no: payForm.reference_no,
            notes: payForm.notes,
          },
        });
        onNotify('Payment deducted from supplier balance.');
      }
      setShowPayModal(false);
      setEditingPayId('');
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
        if (selectedSupplierId === pendingDelete.id) setSelectedSupplierId('');
        onNotify(`Removed supplier ${pendingDelete.label}.`);
      } else if (pendingDelete.type === 'purchase') {
        await apiRequest(`/api/purchases/${pendingDelete.id}`, { method: 'DELETE' });
        onNotify(`Removed bill ${pendingDelete.label}.`);
      } else {
        await apiRequest(`/api/supplier-payments/${pendingDelete.id}`, { method: 'DELETE' });
        onNotify(`Removed payment ${pendingDelete.label}.`);
      }
      setPendingDelete(null);
      await loadAll();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const totalAllBilled = suppliers.reduce((s, r) => s + Number(r.total_purchases || 0), 0);
  const totalAllPaid = suppliers.reduce((s, r) => s + Number(r.total_payments || 0), 0);
  const totalAllDue = suppliers.reduce((s, r) => s + Number(r.balance_due || 0), 0);

  const supCols: ColumnDef<SupplierRow>[] = [
    {
      header: 'Supplier',
      accessorKey: 'supplier_name',
      cell: ({ row }) => (
        <button
          type="button"
          onClick={() => setSelectedSupplierId(row.original.id)}
          className="text-left group cursor-pointer"
        >
          <p className="font-semibold text-slate-900 group-hover:text-blue-700 group-hover:underline">
            {row.original.supplier_name}
          </p>
          <p className="text-xs text-slate-500">
            {row.original.contact_person ? `${row.original.contact_person} · ` : ''}
            <span className="font-num">{row.original.mobile}</span>
          </p>
        </button>
      ),
    },
    {
      header: 'Total Billed',
      accessorKey: 'total_purchases',
      cell: ({ getValue }) => <span className="font-num">{formatINR(Number(getValue() || 0))}</span>,
    },
    {
      header: 'Total Paid',
      accessorKey: 'total_payments',
      cell: ({ getValue }) => <span className="font-num text-emerald-700">{formatINR(Number(getValue() || 0))}</span>,
    },
    {
      header: 'Balance Due',
      accessorKey: 'balance_due',
      cell: ({ getValue }) => {
        const due = Number(getValue() || 0);
        return (
          <span className={`font-num font-semibold ${due > 0 ? 'text-amber-700' : 'text-emerald-700'}`}>
            {formatINR(due)}
          </span>
        );
      },
    },
    {
      header: 'Actions',
      id: 'actions',
      cell: ({ row }) => (
        <div className="flex items-center gap-1.5">
          <Button size="sm" variant="secondary" onClick={() => setSelectedSupplierId(row.original.id)}>
            <BookOpen className="w-3.5 h-3.5" />
            Book
          </Button>
          <Button size="sm" onClick={() => openNewPaymentModal(row.original.id)}>
            <CreditCard className="w-3.5 h-3.5" />
            Pay
          </Button>
          <button
            type="button"
            onClick={() => {
              setEditingSupId(row.original.id);
              setSupForm({
                supplier_name: row.original.supplier_name || '',
                contact_person: row.original.contact_person || '',
                mobile: row.original.mobile || '',
                address: row.original.address || '',
                gstin: row.original.gstin || '',
                products_supplied: row.original.products_supplied || '',
                notes: row.original.notes || '',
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
                id: row.original.id,
                label: row.original.supplier_name,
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
    {
      header: 'Date',
      accessorKey: 'purchase_date',
      cell: ({ getValue }) => <span className="font-num">{formatDateDDMMYYYY(String(getValue() || ''))}</span>,
    },
    {
      header: 'Supplier',
      accessorKey: 'supplier_name',
      cell: ({ row }) => (
        <button
          type="button"
          onClick={() => setSelectedSupplierId(row.original.supplier_id)}
          className="font-semibold text-slate-900 hover:text-blue-700 hover:underline cursor-pointer text-left"
        >
          {row.original.supplier_name}
        </button>
      ),
    },
    {
      header: 'Bill No. & Description',
      accessorKey: 'invoice_no',
      cell: ({ row }) => {
        const lines = parsePurchaseLines(row.original);
        const desc = lines.map((l) => l.description).filter(Boolean).join(', ');
        return (
          <div>
            <p className="font-medium text-slate-900">{desc || row.original.notes || 'Material bill'}</p>
            <p className="text-xs text-slate-500 font-num">{row.original.invoice_no || row.original.purchase_no}</p>
          </div>
        );
      },
    },
    {
      header: 'Bill Amount',
      accessorKey: 'total_amount',
      cell: ({ getValue }) => <span className="font-num font-semibold">{formatINR(String(getValue() || '0'))}</span>,
    },
    {
      header: 'Actions',
      id: 'pur_actions',
      cell: ({ row }) => (
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => openEditBillModal(row.original)}
            className="p-1.5 text-slate-600 hover:bg-slate-100 rounded cursor-pointer"
            title="Edit bill"
          >
            <Pencil className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() =>
              setPendingDelete({
                type: 'purchase',
                id: row.original.id,
                label: row.original.invoice_no || row.original.purchase_no,
              })
            }
            className="p-1.5 text-red-600 hover:bg-red-50 rounded cursor-pointer"
            title="Remove bill"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      ),
    },
  ];

  const payCols: ColumnDef<Record<string, string>>[] = [
    {
      header: 'Date',
      accessorKey: 'payment_date',
      cell: ({ getValue }) => <span className="font-num">{formatDateDDMMYYYY(String(getValue() || ''))}</span>,
    },
    {
      header: 'Supplier',
      id: 'sup_name',
      cell: ({ row }) => {
        const sup = suppliers.find((s) => s.id === row.original.supplier_id);
        return (
          <button
            type="button"
            onClick={() => setSelectedSupplierId(row.original.supplier_id)}
            className="font-medium text-slate-900 hover:text-blue-700 hover:underline cursor-pointer text-left"
          >
            {sup?.supplier_name || 'Supplier'}
          </button>
        );
      },
    },
    { header: 'Mode', accessorKey: 'payment_method' },
    {
      header: 'Notes / Ref',
      accessorKey: 'notes',
      cell: ({ row }) => (
        <span className="text-xs text-slate-600">
          {[row.original.reference_no, row.original.notes].filter(Boolean).join(' · ') || '—'}
        </span>
      ),
    },
    {
      header: 'Amount Paid',
      accessorKey: 'amount',
      cell: ({ getValue }) => (
        <span className="font-num font-semibold text-emerald-700">− {formatINR(String(getValue() || '0'))}</span>
      ),
    },
    {
      header: 'Actions',
      id: 'pay_actions',
      cell: ({ row }) => (
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => openEditPaymentModal(row.original)}
            className="p-1.5 text-slate-600 hover:bg-slate-100 rounded cursor-pointer"
            title="Edit payment"
          >
            <Pencil className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() =>
              setPendingDelete({
                type: 'payment',
                id: row.original.id,
                label: row.original.payment_no,
              })
            }
            className="p-1.5 text-red-600 hover:bg-red-50 rounded cursor-pointer"
            title="Remove payment"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      ),
    },
  ];

  if (initialLoading) {
    return <MinimalLoader label="Loading supplier ledger..." />;
  }

  return (
    <div className="space-y-5">
      {selectedSupplier ? (
        /* ---------- SUPPLIER RUNNING LEDGER BOOK VIEW ---------- */
        <div key={selectedSupplier.id} className="space-y-4 sm:space-y-5 animate-tab-enter">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white border border-slate-200 rounded-xl p-4 sm:px-5">
            <div className="flex items-start sm:items-center gap-3 min-w-0">
              <Button variant="secondary" size="sm" onClick={() => setSelectedSupplierId('')}>
                <ArrowLeft className="w-4 h-4" />
                Back
              </Button>
              <div className="min-w-0">
                <h2 className="text-base font-bold text-slate-900 truncate">{selectedSupplier.supplier_name}</h2>
                <p className="text-xs text-slate-500 truncate">
                  {[
                    selectedSupplier.contact_person,
                    selectedSupplier.mobile,
                    selectedSupplier.gstin ? `GSTIN: ${selectedSupplier.gstin}` : '',
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2 shrink-0 w-full sm:w-auto">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  setOpeningForm({
                    supplier_id: selectedSupplier.id,
                    date: todayISO(),
                    amount: '',
                    notes: 'Brought forward from physical collection book',
                  });
                  setShowOpeningModal(true);
                }}
              >
                <History className="w-3.5 h-3.5" />
                Brought Forward
              </Button>
              <Button variant="secondary" size="sm" onClick={() => openNewBillModal(selectedSupplier.id)}>
                <Plus className="w-3.5 h-3.5" />
                Add Bill
              </Button>
              <Button size="sm" className="col-span-2 sm:col-span-1" onClick={() => openNewPaymentModal(selectedSupplier.id)}>
                <CreditCard className="w-3.5 h-3.5" />
                Record Payment
              </Button>
            </div>
          </div>

          {/* 3-Card Balance Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="bg-white border border-slate-200 rounded-xl p-4 flex items-center justify-between gap-3 sm:block">
              <p className="text-xs font-medium text-slate-500">Total Billed</p>
              <p className="text-base sm:text-lg font-bold font-num text-slate-900 sm:mt-1 shrink-0">
                {formatINR(selectedSupplier.total_purchases)}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4 flex items-center justify-between gap-3 sm:block">
              <p className="text-xs font-medium text-slate-500">Total Paid</p>
              <p className="text-base sm:text-lg font-bold font-num text-emerald-700 sm:mt-1 shrink-0">
                {formatINR(selectedSupplier.total_payments)}
              </p>
            </div>
            <div className="bg-white border border-slate-900/20 rounded-xl p-4 flex items-center justify-between gap-3 sm:block">
              <p className="text-xs text-slate-600 font-semibold">Balance Due</p>
              <p
                className={`text-base sm:text-lg font-bold font-num sm:mt-1 shrink-0 ${
                  selectedSupplier.balance_due > 0 ? 'text-amber-700' : 'text-emerald-700'
                }`}
              >
                {formatINR(selectedSupplier.balance_due)}
              </p>
            </div>
          </div>

          {/* Running Collection Book Table */}
          <Panel
            title="Running Ledger Book"
            subtitle="Every bill adds to the balance and every cash or bank payment deducts line by line."
          >
            {supplierLedger.length === 0 ? (
              <div className="border border-dashed border-slate-300 rounded-lg py-10 px-4 text-center space-y-2 bg-slate-50/50">
                <p className="text-sm font-semibold text-slate-800">No entries in this supplier book yet</p>
                <p className="text-xs text-slate-500 max-w-md mx-auto">
                  Start by adding a Brought Forward balance from your paper book or recording your first supplier bill.
                </p>
                <div className="flex flex-wrap justify-center gap-2 pt-2">
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      setOpeningForm({
                        supplier_id: selectedSupplier.id,
                        date: todayISO(),
                        amount: '',
                        notes: 'Brought forward from physical collection book',
                      });
                      setShowOpeningModal(true);
                    }}
                  >
                    Add Brought Forward
                  </Button>
                  <Button size="sm" onClick={() => openNewBillModal(selectedSupplier.id)}>
                    Add First Bill
                  </Button>
                </div>
              </div>
            ) : (
              <>
                {/* Mobile Supplier Ledger Cards */}
                <div className="md:hidden space-y-3">
                  {supplierLedger.map((row) => (
                    <div
                      key={`m_${row.kind}_${row.id}`}
                      className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-2.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-xs font-num text-slate-500">{formatDateDDMMYYYY(row.date)}</p>
                          <p className="text-sm font-semibold text-slate-900 mt-0.5 break-words">{row.description}</p>
                          {[row.refNo, row.subDetail].filter(Boolean).length > 0 && (
                            <p className="text-xs text-slate-500 mt-0.5 break-words">
                              {[row.refNo, row.subDetail].filter(Boolean).join(' · ')}
                            </p>
                          )}
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() =>
                              row.kind === 'bill'
                                ? openEditBillModal(row.raw)
                                : openEditPaymentModal(row.raw)
                            }
                            className="w-9 h-9 inline-flex items-center justify-center text-slate-600 hover:bg-slate-100 rounded-lg cursor-pointer"
                            title="Edit entry"
                          >
                            <Pencil className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setPendingDelete({
                                type: row.kind === 'bill' ? 'purchase' : 'payment',
                                id: row.id,
                                label: row.refNo,
                              })
                            }
                            className="w-9 h-9 inline-flex items-center justify-center text-red-600 hover:bg-red-50 rounded-lg cursor-pointer"
                            title="Delete entry"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>

                      <div className="grid grid-cols-3 gap-2 pt-2.5 border-t border-slate-100 text-xs font-num">
                        <div>
                          <p className="text-[11px] text-slate-500">Bill (+)</p>
                          <p className="font-semibold text-slate-900 mt-0.5">
                            {row.debit > 0 ? `+ ${formatINR(row.debit)}` : '—'}
                          </p>
                        </div>
                        <div>
                          <p className="text-[11px] text-slate-500">Paid (−)</p>
                          <p className="font-semibold text-emerald-700 mt-0.5">
                            {row.credit > 0 ? `− ${formatINR(row.credit)}` : '—'}
                          </p>
                        </div>
                        <div className="text-right">
                          <p className="text-[11px] text-slate-500">Balance</p>
                          <p
                            className={`font-bold mt-0.5 ${
                              row.runningBalance > 0 ? 'text-amber-700' : 'text-emerald-700'
                            }`}
                          >
                            {formatINR(row.runningBalance)}
                          </p>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>

                {/* Desktop Running Ledger Table */}
                <div className="hidden md:block overflow-x-auto border border-slate-200 rounded-lg">
                <table className="w-full text-left text-xs sm:text-sm border-collapse">
                  <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                    <tr>
                      <th className="px-3.5 py-2.5 font-semibold whitespace-nowrap">Date</th>
                      <th className="px-3.5 py-2.5 font-semibold">Bill / Description</th>
                      <th className="px-3.5 py-2.5 font-semibold text-right whitespace-nowrap">Bill Added (+)</th>
                      <th className="px-3.5 py-2.5 font-semibold text-right whitespace-nowrap">Paid (−)</th>
                      <th className="px-3.5 py-2.5 font-semibold text-right whitespace-nowrap">Balance</th>
                      <th className="px-3.5 py-2.5 font-semibold text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 bg-white">
                    {supplierLedger.map((row) => (
                      <tr key={`${row.kind}_${row.id}`} className="hover:bg-slate-50/80">
                        <td className="px-3.5 py-3 font-num text-xs text-slate-600 whitespace-nowrap align-top">
                          {formatDateDDMMYYYY(row.date)}
                        </td>
                        <td className="px-3.5 py-3 align-top">
                          <p className="font-medium text-slate-900">{row.description}</p>
                          <p className="text-xs text-slate-500 mt-0.5">
                            {[row.refNo, row.subDetail].filter(Boolean).join(' · ')}
                          </p>
                        </td>
                        <td className="px-3.5 py-3 text-right font-num whitespace-nowrap align-top">
                          {row.debit > 0 ? (
                            <span className="font-semibold text-slate-900">+ {formatINR(row.debit)}</span>
                          ) : (
                            <span className="text-slate-300">—</span>
                          )}
                        </td>
                        <td className="px-3.5 py-3 text-right font-num whitespace-nowrap align-top">
                          {row.credit > 0 ? (
                            <span className="font-semibold text-emerald-700">− {formatINR(row.credit)}</span>
                          ) : (
                            <span className="text-slate-300">—</span>
                          )}
                        </td>
                        <td className="px-3.5 py-3 text-right font-num font-bold whitespace-nowrap align-top">
                          <span className={row.runningBalance > 0 ? 'text-amber-700' : 'text-emerald-700'}>
                            {formatINR(row.runningBalance)}
                          </span>
                        </td>
                        <td className="px-3.5 py-3 text-right whitespace-nowrap align-top">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() =>
                                row.kind === 'bill'
                                  ? openEditBillModal(row.raw)
                                  : openEditPaymentModal(row.raw)
                              }
                              className="p-1.5 text-slate-600 hover:bg-slate-100 rounded cursor-pointer"
                              title="Edit entry"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setPendingDelete({
                                  type: row.kind === 'bill' ? 'purchase' : 'payment',
                                  id: row.id,
                                  label: row.refNo,
                                })
                              }
                              className="p-1.5 text-red-600 hover:bg-red-50 rounded cursor-pointer"
                              title="Delete entry"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                </div>
              </>
            )}
          </Panel>
        </div>
      ) : (
        /* ---------- SUPPLIERS OVERVIEW ---------- */
        <>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="bg-white border border-slate-200 rounded-xl p-4 flex items-center justify-between gap-3 sm:block">
              <p className="text-xs font-medium text-slate-500">Total Supplier Bills</p>
              <p className="text-base sm:text-lg font-bold font-num text-slate-900 sm:mt-1 shrink-0">{formatINR(totalAllBilled)}</p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4 flex items-center justify-between gap-3 sm:block">
              <p className="text-xs font-medium text-slate-500">Total Paid to Suppliers</p>
              <p className="text-base sm:text-lg font-bold font-num text-emerald-700 sm:mt-1 shrink-0">{formatINR(totalAllPaid)}</p>
            </div>
            <div className="bg-white border border-slate-900/20 rounded-xl p-4 flex items-center justify-between gap-3 sm:block">
              <p className="text-xs text-slate-600 font-semibold">Total Balance Payable</p>
              <p className={`text-base sm:text-lg font-bold font-num sm:mt-1 shrink-0 ${totalAllDue > 0 ? 'text-amber-700' : 'text-emerald-700'}`}>
                {formatINR(totalAllDue)}
              </p>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="overflow-x-auto no-scrollbar -mx-4 px-4 sm:mx-0 sm:px-0">
              <div className="inline-flex flex-nowrap p-1 bg-slate-200/70 rounded-lg min-w-max gap-0.5">
                <button
                  type="button"
                  onClick={() => setTab('suppliers')}
                  className={`px-3.5 py-2 sm:py-1.5 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap transition-colors ${
                    tab === 'suppliers' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Suppliers ({suppliers.length})
                </button>
                <button
                  type="button"
                  onClick={() => setTab('purchases')}
                  className={`px-3.5 py-2 sm:py-1.5 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap transition-colors ${
                    tab === 'purchases' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Purchase Bills ({purchases.length})
                </button>
                <button
                  type="button"
                  onClick={() => setTab('payments')}
                  className={`px-3.5 py-2 sm:py-1.5 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap transition-colors ${
                    tab === 'payments' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Payments ({payments.length})
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:flex items-center gap-2 w-full sm:w-auto">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  setEditingSupId('');
                  setSupForm({
                    supplier_name: '',
                    contact_person: '',
                    mobile: '',
                    address: '',
                    gstin: '',
                    products_supplied: '',
                    notes: '',
                  });
                  setShowSupModal(true);
                }}
              >
                <Plus className="w-3.5 h-3.5" />
                Add Supplier
              </Button>
              <Button size="sm" onClick={() => openNewBillModal()}>
                <Plus className="w-3.5 h-3.5" />
                Record Purchase
              </Button>
            </div>
          </div>

          <div key={tab} className="animate-tab-enter">
            {tab === 'suppliers' && (
              <Panel
                title="Suppliers & Running Balances"
                subtitle="Tap any supplier or Open Book to view their running ledger and deduct payments."
              >
                <DataTable
                  data={suppliers}
                  columns={supCols}
                  searchPlaceholder="Search suppliers..."
                  emptyTitle="No suppliers added"
                  emptyDescription="Add your glass, aluminium, uPVC, and hardware vendors to track bills and payments."
                  emptyAction={
                    <Button size="sm" onClick={() => setShowSupModal(true)}>
                      Add First Supplier
                    </Button>
                  }
                />
              </Panel>
            )}

            {tab === 'purchases' && (
              <Panel title="Supplier Purchase Bills" subtitle="All bills recorded across suppliers.">
                <DataTable
                  data={purchases}
                  columns={purCols}
                  searchPlaceholder="Search bills by supplier, description, or bill no..."
                  emptyTitle="No purchase bills recorded"
                  emptyDescription="Record supplier bills with a simple description and amount."
                  emptyAction={
                    <Button size="sm" onClick={() => openNewBillModal()}>
                      Record Purchase
                    </Button>
                  }
                />
              </Panel>
            )}

            {tab === 'payments' && (
              <Panel title="Supplier Payment History" subtitle="All cash, UPI, and bank payments deducted from supplier accounts.">
                <DataTable
                  data={payments}
                  columns={payCols}
                  searchPlaceholder="Search payments..."
                  emptyTitle="No supplier payments recorded"
                  emptyDescription="Record full or partial deductions from any supplier's ledger book."
                />
              </Panel>
            )}
          </div>
        </>
      )}

      {/* Add / Edit Supplier Modal */}
      <Modal
        open={showSupModal}
        onClose={() => {
          setShowSupModal(false);
          setEditingSupId('');
        }}
        title={editingSupId ? 'Edit Supplier' : 'Add Supplier'}
      >
        <form onSubmit={handleSaveSupplier} className="space-y-3.5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <FieldLabel required>Supplier Name</FieldLabel>
              <Input
                value={supForm.supplier_name}
                onChange={(e) => setSupForm({ ...supForm, supplier_name: e.target.value })}
                placeholder="e.g., Mysore Glass"
                required
              />
            </div>
            <div>
              <FieldLabel>Contact Person</FieldLabel>
              <Input
                value={supForm.contact_person}
                onChange={(e) => setSupForm({ ...supForm, contact_person: e.target.value })}
              />
            </div>
            <div>
              <FieldLabel required>Mobile</FieldLabel>
              <Input
                value={supForm.mobile}
                onChange={(e) => setSupForm({ ...supForm, mobile: e.target.value })}
                placeholder="10-digit mobile"
                required
              />
            </div>
            <div>
              <FieldLabel>GSTIN</FieldLabel>
              <Input
                value={supForm.gstin}
                onChange={(e) => setSupForm({ ...supForm, gstin: e.target.value.toUpperCase() })}
              />
            </div>
          </div>
          <div>
            <FieldLabel>Address</FieldLabel>
            <Input value={supForm.address} onChange={(e) => setSupForm({ ...supForm, address: e.target.value })} />
          </div>
          <div>
            <FieldLabel>Materials Supplied</FieldLabel>
            <Input
              value={supForm.products_supplied}
              onChange={(e) => setSupForm({ ...supForm, products_supplied: e.target.value })}
              placeholder="e.g., Toughened Glass, uPVC Profiles, Hardware"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                setShowSupModal(false);
                setEditingSupId('');
              }}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={submitting}>
              {submitting ? 'Saving...' : editingSupId ? 'Save Changes' : 'Save Supplier'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Record / Edit Free-Text Purchase Bill Modal */}
      <Modal
        open={showPurModal}
        onClose={() => {
          setShowPurModal(false);
          setEditingPurId('');
        }}
        title={editingPurId ? 'Edit Supplier Bill' : 'Record Supplier Purchase Bill'}
        subtitle="Enter a clear description and bill amount. Payments can be deducted anytime from the supplier's ledger."
        maxWidth="max-w-2xl"
      >
        <form onSubmit={handleSavePurchase} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <FieldLabel required>Supplier</FieldLabel>
              <Select
                value={purForm.supplier_id}
                onChange={(e) => setPurForm({ ...purForm, supplier_id: e.target.value })}
                disabled={Boolean(editingPurId)}
                required
              >
                <option value="">-- Select Supplier --</option>
                {suppliers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.supplier_name}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <FieldLabel>Bill / Invoice No.</FieldLabel>
              <Input
                value={purForm.invoice_no}
                onChange={(e) => setPurForm({ ...purForm, invoice_no: e.target.value })}
                placeholder="Optional bill no."
              />
            </div>
            <div>
              <FieldLabel required>Bill Date</FieldLabel>
              <Input
                type="date"
                value={purForm.purchase_date}
                onChange={(e) => setPurForm({ ...purForm, purchase_date: e.target.value })}
                required
              />
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <FieldLabel required>Bill Description &amp; Amount</FieldLabel>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => setPurLines([...purLines, { description: '', amount: '' }])}
              >
                + Add Line
              </Button>
            </div>
            {purLines.map((ln, idx) => (
              <div key={idx} className="grid grid-cols-12 gap-2 items-center p-2.5 sm:p-0 rounded-lg border border-slate-200 sm:border-0 bg-slate-50/50 sm:bg-transparent">
                <div className="col-span-12 sm:col-span-8">
                  <Input
                    placeholder="e.g., 12mm Toughened Glass / Aluminium Sections"
                    value={ln.description}
                    onChange={(e) =>
                      setPurLines(purLines.map((x, i) => (i === idx ? { ...x, description: e.target.value } : x)))
                    }
                    required
                  />
                </div>
                <div className={purLines.length > 1 ? 'col-span-9 sm:col-span-3' : 'col-span-12 sm:col-span-4'}>
                  <Input
                    type="number"
                    step="0.01"
                    min="0.01"
                    placeholder="Amount ₹"
                    value={ln.amount}
                    onChange={(e) =>
                      setPurLines(purLines.map((x, i) => (i === idx ? { ...x, amount: e.target.value } : x)))
                    }
                    className="font-num"
                    required
                  />
                </div>
                {purLines.length > 1 && (
                  <div className="col-span-3 sm:col-span-1 flex justify-end">
                    <button
                      type="button"
                      onClick={() => setPurLines(purLines.filter((_, i) => i !== idx))}
                      className="w-10 h-10 sm:w-8 sm:h-8 inline-flex items-center justify-center text-red-600 hover:bg-red-50 rounded-lg cursor-pointer"
                      title="Remove line"
                    >
                      <Trash2 className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2 border-t border-slate-200">
            <div>
              <FieldLabel>GST Amount (₹)</FieldLabel>
              <Input
                type="number"
                step="0.01"
                min="0"
                value={purForm.gst_amount}
                onChange={(e) => setPurForm({ ...purForm, gst_amount: e.target.value })}
              />
            </div>
            <div>
              <FieldLabel>Total Bill</FieldLabel>
              <div className="h-9 flex items-center px-3 rounded-lg bg-slate-100 font-num font-bold text-slate-900 text-sm">
                {formatINR(purTotal)}
              </div>
            </div>
            {!editingPurId && (
              <>
                <div>
                  <FieldLabel>Paid Now (₹)</FieldLabel>
                  <Input
                    type="number"
                    step="0.01"
                    min="0"
                    value={purForm.paid_amount}
                    onChange={(e) => setPurForm({ ...purForm, paid_amount: e.target.value })}
                  />
                </div>
                <div>
                  <FieldLabel>Payment Mode</FieldLabel>
                  <Select
                    value={purForm.payment_method}
                    onChange={(e) => setPurForm({ ...purForm, payment_method: e.target.value })}
                  >
                    {settings.paymentMethods.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </Select>
                </div>
              </>
            )}
          </div>

          <div>
            <FieldLabel>Notes (Optional)</FieldLabel>
            <Input
              value={purForm.notes}
              onChange={(e) => setPurForm({ ...purForm, notes: e.target.value })}
              placeholder="Any additional note or site reference"
            />
          </div>

          <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="secondary"
              className="w-full sm:w-auto"
              onClick={() => {
                setShowPurModal(false);
                setEditingPurId('');
              }}
            >
              Cancel
            </Button>
            <Button type="submit" className="w-full sm:w-auto" disabled={submitting}>
              {submitting ? 'Saving...' : editingPurId ? 'Update Bill' : 'Save Purchase Bill'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Brought Forward Balance Modal */}
      <Modal
        open={showOpeningModal}
        onClose={() => setShowOpeningModal(false)}
        title="Add Brought Forward Balance"
        subtitle="Carry over an existing closing balance from your physical collection book."
        maxWidth="max-w-md"
      >
        <form onSubmit={handleSaveOpeningBalance} className="space-y-3.5">
          <div>
            <FieldLabel required>As of Date</FieldLabel>
            <Input
              type="date"
              value={openingForm.date}
              onChange={(e) => setOpeningForm({ ...openingForm, date: e.target.value })}
              required
            />
          </div>
          <div>
            <FieldLabel required>Brought Forward Amount (₹)</FieldLabel>
            <Input
              type="number"
              step="0.01"
              min="0.01"
              placeholder="e.g., 59240"
              value={openingForm.amount}
              onChange={(e) => setOpeningForm({ ...openingForm, amount: e.target.value })}
              required
            />
          </div>
          <div>
            <FieldLabel>Note</FieldLabel>
            <Input
              value={openingForm.notes}
              onChange={(e) => setOpeningForm({ ...openingForm, notes: e.target.value })}
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setShowOpeningModal(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={submitting}>
              {submitting ? 'Saving...' : 'Add Balance'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Record / Edit Supplier Payment Modal */}
      <Modal
        open={showPayModal}
        onClose={() => {
          setShowPayModal(false);
          setEditingPayId('');
        }}
        title={
          editingPayId
            ? 'Edit Supplier Payment'
            : `Record Payment · ${activePaySupplier?.supplier_name || 'Supplier'}`
        }
        subtitle={
          !editingPayId && activePaySupplier
            ? `Current Balance Due: ${formatINR(activePaySupplier.balance_due)}`
            : undefined
        }
        maxWidth="max-w-md"
      >
        <form onSubmit={handleSavePayment} className="space-y-3.5">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <FieldLabel required>Payment Date</FieldLabel>
              <Input
                type="date"
                value={payForm.payment_date}
                onChange={(e) => setPayForm({ ...payForm, payment_date: e.target.value })}
                required
              />
            </div>
            <div>
              <FieldLabel required>Amount Paid (₹)</FieldLabel>
              <Input
                type="number"
                step="0.01"
                min="0.01"
                placeholder="e.g., 10000"
                value={payForm.amount}
                onChange={(e) => setPayForm({ ...payForm, amount: e.target.value })}
                required
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <FieldLabel required>Payment Mode</FieldLabel>
              <Select
                value={payForm.payment_method}
                onChange={(e) => setPayForm({ ...payForm, payment_method: e.target.value })}
              >
                {settings.paymentMethods.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <FieldLabel>Reference / Receipt No.</FieldLabel>
              <Input
                value={payForm.reference_no}
                onChange={(e) => setPayForm({ ...payForm, reference_no: e.target.value })}
                placeholder="Optional ref"
              />
            </div>
          </div>
          <div>
            <FieldLabel>Notes</FieldLabel>
            <Input
              value={payForm.notes}
              onChange={(e) => setPayForm({ ...payForm, notes: e.target.value })}
              placeholder="e.g., Weekly cash paid"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                setShowPayModal(false);
                setEditingPayId('');
              }}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={submitting}>
              {submitting ? 'Saving...' : editingPayId ? 'Update Payment' : 'Deduct Payment'}
            </Button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title={`Remove ${
          pendingDelete?.type === 'supplier'
            ? 'Supplier'
            : pendingDelete?.type === 'purchase'
            ? 'Supplier Bill'
            : 'Supplier Payment'
        }`}
        message={`Are you sure you want to remove "${pendingDelete?.label || ''}"? This cannot be undone and will recalculate the running balance immediately.`}
        confirmLabel="Remove"
        danger
        loading={submitting}
        onCancel={() => setPendingDelete(null)}
        onConfirm={handleConfirmDelete}
      />
    </div>
  );
}
