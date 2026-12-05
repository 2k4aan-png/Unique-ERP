import React, { useEffect, useMemo, useState } from 'react';
import { ColumnDef } from '../components/ui/Primitives';
import { Plus, Trash2, Download, CreditCard, RotateCcw, Search, Save } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { downloadHardwareInvoicePdf } from '../lib/pdf';
import { AuthUser, BusinessSettings, formatDateDDMMYYYY, formatINR, todayISO } from '../../shared/types';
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

interface HardwareSalesModuleProps {
  user: AuthUser;
  settings: BusinessSettings;
  onNotify: (msg: string, tone?: 'info' | 'error') => void;
}

interface CartLine {
  inventory_id: string;
  item_code: string;
  item_name: string;
  unit: string;
  available_stock: number;
  master_rate: number;
  applied_rate: number;
  gst_rate: number;
  qty: number;
}

export function HardwareSalesModule({ user, settings, onNotify }: HardwareSalesModuleProps) {
  const [tab, setTab] = useState<'billing' | 'history'>('billing');
  const [inventory, setInventory] = useState<Array<Record<string, string>>>([]);
  const [customers, setCustomers] = useState<Array<Record<string, string>>>([]);
  const [sales, setSales] = useState<Array<Record<string, unknown> & { items?: Array<Record<string, string>> }>>([]);

  // Billing form state
  const [itemSearch, setItemSearch] = useState('');
  const [cart, setCart] = useState<CartLine[]>([]);
  const [docType, setDocType] = useState<'Cash Bill' | 'GST Tax Invoice'>('Cash Bill');
  const [gstType, setGstType] = useState<'CGST_SGST' | 'IGST' | 'NONE'>('CGST_SGST');
  const [customerId, setCustomerId] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [customerGstin, setCustomerGstin] = useState('');
  const [createCustomer, setCreateCustomer] = useState(false);
  const [saleDate, setSaleDate] = useState(todayISO());
  const [discountAmount, setDiscountAmount] = useState('0');
  const [paymentStatus, setPaymentStatus] = useState<'Fully Paid' | 'Partially Paid' | 'Credit Sale'>('Fully Paid');
  const [paidAmount, setPaidAmount] = useState('0');
  const [paymentMethod, setPaymentMethod] = useState('Cash');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Payment modal for credit/partial hardware invoices
  const [paySale, setPaySale] = useState<Record<string, unknown> | null>(null);
  const [payAmt, setPayAmt] = useState('');
  const [payMethod, setPayMethod] = useState('Cash');
  const [payRef, setPayRef] = useState('');

  // Cancel, Delete & Product Return modals
  const [cancelSale, setCancelSale] = useState<Record<string, unknown> | null>(null);
  const [deleteSale, setDeleteSale] = useState<Record<string, unknown> | null>(null);
  const [returnSale, setReturnSale] = useState<(Record<string, unknown> & { items?: Array<Record<string, string>> }) | null>(null);
  const [returnQtys, setReturnQtys] = useState<Record<string, string>>({});
  const [returnReason, setReturnReason] = useState('');

  const loadData = async () => {
    try {
      const [invRes, custRes, salesRes] = await Promise.all([
        apiRequest<{ items: Array<Record<string, string>> }>('/api/inventory'),
        apiRequest<{ customers: Array<Record<string, string>> }>('/api/customers'),
        apiRequest<{ sales: Array<Record<string, unknown> & { items?: Array<Record<string, string>> }> }>('/api/hardware-sales'),
      ]);
      setInventory(invRes.items.filter((i) => i.active !== 'false'));
      setCustomers(custRes.customers);
      setSales(salesRes.sales);
    } catch (err) {
      onNotify((err as Error).message, 'error');
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const searchResults = useMemo(() => {
    const q = itemSearch.trim().toLowerCase();
    if (!q) return inventory.slice(0, 12);
    return inventory
      .filter(
        (i) =>
          i.item_name.toLowerCase().includes(q) ||
          i.item_code.toLowerCase().includes(q) ||
          i.category.toLowerCase().includes(q)
      )
      .slice(0, 15);
  }, [inventory, itemSearch]);

  const addToCart = (item: Record<string, string>) => {
    const avail = Number(item.available_stock || 0);
    if (avail <= 0) {
      onNotify(`"${item.item_name}" is out of stock.`, 'error');
      return;
    }
    const existing = cart.find((c) => c.inventory_id === item.id);
    if (existing) {
      if (existing.qty + 1 > avail) {
        onNotify(`Only ${avail} ${item.unit} available in stock.`, 'error');
        return;
      }
      setCart(cart.map((c) => (c.inventory_id === item.id ? { ...c, qty: c.qty + 1 } : c)));
      return;
    }
    const selling = Number(item.selling_price || 0);
    setCart([
      ...cart,
      {
        inventory_id: item.id,
        item_code: item.item_code,
        item_name: item.item_name,
        unit: item.unit,
        available_stock: avail,
        master_rate: selling,
        applied_rate: selling,
        gst_rate: Number(item.gst_rate || 18),
        qty: 1,
      },
    ]);
  };

  const totals = useMemo(() => {
    const subtotal = cart.reduce((s, c) => s + c.qty * c.applied_rate, 0);
    const disc = Math.min(subtotal, Math.max(0, Number(discountAmount) || 0));
    const ratio = subtotal > 0 ? (subtotal - disc) / subtotal : 1;
    const taxable = Math.max(0, subtotal - disc);
    let taxTotal = 0;
    if (docType === 'GST Tax Invoice' && gstType !== 'NONE') {
      for (const c of cart) {
        taxTotal += c.qty * c.applied_rate * ratio * (c.gst_rate / 100);
      }
    }
    const cgst = docType === 'GST Tax Invoice' && gstType === 'CGST_SGST' ? taxTotal / 2 : 0;
    const sgst = docType === 'GST Tax Invoice' && gstType === 'CGST_SGST' ? taxTotal / 2 : 0;
    const igst = docType === 'GST Tax Invoice' && gstType === 'IGST' ? taxTotal : 0;
    const grandTotal = taxable + cgst + sgst + igst;
    const paid =
      paymentStatus === 'Fully Paid'
        ? grandTotal
        : paymentStatus === 'Partially Paid'
        ? Math.min(grandTotal, Math.max(0, Number(paidAmount) || 0))
        : 0;
    return {
      subtotal,
      disc,
      taxable,
      cgst,
      sgst,
      igst,
      grandTotal,
      paid,
      outstanding: Math.max(0, grandTotal - paid),
    };
  }, [cart, discountAmount, docType, gstType, paymentStatus, paidAmount]);

  const handleGenerateInvoice = async (downloadPdf = true) => {
    if (cart.length === 0) {
      onNotify('Add at least one hardware item to the bill.', 'error');
      return;
    }
    setSubmitting(true);
    try {
      const res = await apiRequest<{ sale: Record<string, unknown> & { items?: Array<Record<string, string>> } }>(
        '/api/hardware-sales',
        {
          method: 'POST',
          body: {
            doc_type: docType,
            customer_id: customerId,
            customer_name: customerName.trim() || 'Walk-in Customer',
            customer_phone: customerPhone,
            customer_gstin: customerGstin,
            create_customer: createCustomer,
            sale_date: saleDate,
            discount_amount: Number(discountAmount) || 0,
            gst_type: docType === 'GST Tax Invoice' ? gstType : 'NONE',
            payment_status: paymentStatus,
            paid_amount: paymentStatus === 'Partially Paid' ? Number(paidAmount) || 0 : totals.paid,
            payment_method: paymentMethod,
            notes,
            items: cart.map((c) => ({
              inventory_id: c.inventory_id,
              qty: c.qty,
              applied_rate: c.applied_rate,
              gst_rate: c.gst_rate,
            })),
          },
        }
      );
      onNotify(
        downloadPdf
          ? `Generated ${String(res.sale.invoice_no)}, deducted stock, and downloaded PDF.`
          : `Saved ${String(res.sale.invoice_no)} and deducted sold stock.`
      );
      if (downloadPdf) {
        downloadHardwareInvoicePdf(res.sale, settings);
      }
      setCart([]);
      setCustomerId('');
      setCustomerName('');
      setCustomerPhone('');
      setCustomerGstin('');
      setCreateCustomer(false);
      setDiscountAmount('0');
      setPaidAmount('0');
      setNotes('');
      await loadData();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCollectDue = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!paySale) return;
    setSubmitting(true);
    try {
      await apiRequest('/api/customer-payments', {
        method: 'POST',
        body: {
          source_type: 'HARDWARE_SALE',
          hardware_sale_id: String(paySale.id),
          customer_id: String(paySale.customer_id || ''),
          amount: Number(payAmt),
          payment_method: payMethod,
          reference_no: payRef,
          payment_category: 'Partial',
          idempotency_key: `hs_pay_${String(paySale.id)}_${Date.now()}`,
        },
      });
      setPaySale(null);
      setPayAmt('');
      setPayRef('');
      onNotify('Payment recorded against hardware invoice.');
      await loadData();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmCancel = async () => {
    if (!cancelSale) return;
    setSubmitting(true);
    try {
      await apiRequest(`/api/hardware-sales/${String(cancelSale.id)}/cancel`, { method: 'POST' });
      onNotify(`Cancelled ${String(cancelSale.invoice_no)}, restored stock, and removed cash flows.`);
      setCancelSale(null);
      await loadData();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteSale) return;
    setSubmitting(true);
    try {
      await apiRequest(`/api/hardware-sales/${String(deleteSale.id)}`, { method: 'DELETE' });
      onNotify(`Deleted ${String(deleteSale.invoice_no)} and removed all linked cash flows.`);
      setDeleteSale(null);
      await loadData();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const openReturnModal = (sale: Record<string, unknown> & { items?: Array<Record<string, string>> }) => {
    const init: Record<string, string> = {};
    for (const it of sale.items || []) {
      init[it.id] = '0';
    }
    setReturnQtys(init);
    setReturnReason('');
    setReturnSale(sale);
  };

  const returnPreview = useMemo(() => {
    if (!returnSale) {
      return { selectedCount: 0, totalUnits: 0, creditAmount: 0, newGrandTotal: 0, refundDue: 0, newOutstanding: 0 };
    }
    const items = returnSale.items || [];
    const oldSubtotal = Number(returnSale.subtotal || 0);
    const oldDiscount = Number(returnSale.discount_amount || 0);
    const oldGrandTotal = Number(returnSale.grand_total || 0);
    const oldPaid = Number(returnSale.paid_amount || 0);
    const isGstDoc = String(returnSale.doc_type) === 'GST Tax Invoice';

    let selectedCount = 0;
    let totalUnits = 0;
    let newSubtotal = 0;
    const remQtys = new Map<string, number>();

    for (const line of items) {
      const sold = Number(line.qty || 0);
      const rawRet = Math.max(0, Math.min(sold, Number(returnQtys[line.id] || 0) || 0));
      if (rawRet > 0) {
        selectedCount += 1;
        totalUnits += rawRet;
      }
      const rem = Math.max(0, sold - rawRet);
      remQtys.set(line.id, rem);
      newSubtotal += rem * Number(line.applied_rate || 0);
    }

    const newDiscount = oldSubtotal > 0 && newSubtotal > 0 ? Math.min(newSubtotal, oldDiscount * (newSubtotal / oldSubtotal)) : 0;
    const discountRatio = newSubtotal > 0 ? (newSubtotal - newDiscount) / newSubtotal : 1;
    const newTaxable = Math.max(0, newSubtotal - newDiscount);
    let newTax = 0;
    if (isGstDoc) {
      for (const line of items) {
        const rem = remQtys.get(line.id) || 0;
        const rate = Number(line.applied_rate || 0);
        const gstRate = Number(line.gst_rate || 0);
        newTax += rem * rate * discountRatio * (gstRate / 100);
      }
    }
    const newGrandTotal = Math.max(0, newTaxable + newTax);
    const creditAmount = Math.max(0, oldGrandTotal - newGrandTotal);
    const refundDue = newGrandTotal <= 0.01 ? oldPaid : Math.max(0, oldPaid - newGrandTotal);
    const newPaid = Math.max(0, oldPaid - refundDue);
    const newOutstanding = Math.max(0, newGrandTotal - newPaid);

    return { selectedCount, totalUnits, creditAmount, newGrandTotal, refundDue, newOutstanding };
  }, [returnSale, returnQtys]);

  const handleSubmitReturn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!returnSale) return;
    const payloadItems = (returnSale.items || [])
      .map((it) => ({
        sale_item_id: it.id,
        return_qty: Number(returnQtys[it.id] || 0),
      }))
      .filter((x) => x.return_qty > 0);

    if (payloadItems.length === 0) {
      onNotify('Enter a return quantity greater than 0 for at least one product.', 'error');
      return;
    }

    setSubmitting(true);
    try {
      const res = await apiRequest<{ creditAmount: number; refundAmount: number }>(
        `/api/hardware-sales/${String(returnSale.id)}/return`,
        {
          method: 'POST',
          body: {
            items: payloadItems,
            reason: returnReason.trim(),
          },
        }
      );
      onNotify(
        `Returned items on ${String(returnSale.invoice_no)}: reduced bill by ${formatINR(res.creditAmount)} and restored stock.`
      );
      setReturnSale(null);
      setReturnQtys({});
      setReturnReason('');
      await loadData();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const historyCols: ColumnDef<Record<string, unknown> & { items?: Array<Record<string, string>> }>[] = [
    {
      accessorKey: 'invoice_no',
      header: 'Invoice No.',
      cell: ({ row }) => (
        <div>
          <p className="font-num font-semibold text-slate-900">{String(row.original.invoice_no)}</p>
          <p className="text-xs text-slate-500">{String(row.original.doc_type)}</p>
        </div>
      ),
    },
    {
      accessorKey: 'sale_date',
      header: 'Date',
      cell: ({ row }) => <span className="font-num text-xs">{formatDateDDMMYYYY(String(row.original.sale_date))}</span>,
    },
    {
      accessorKey: 'customer_name',
      header: 'Customer',
      cell: ({ row }) => (
        <div>
          <p className="font-medium text-slate-900">{String(row.original.customer_name || 'Walk-in Customer')}</p>
          {Boolean(row.original.customer_phone) && (
            <p className="text-xs text-slate-500 font-num">{String(row.original.customer_phone)}</p>
          )}
        </div>
      ),
    },
    {
      accessorKey: 'grand_total',
      header: 'Total / Paid',
      cell: ({ row }) => (
        <div className="font-num text-xs">
          <p className="font-semibold text-slate-900">{formatINR(Number(row.original.grand_total || 0))}</p>
          <p className="text-emerald-700">Paid: {formatINR(Number(row.original.paid_amount || 0))}</p>
        </div>
      ),
    },
    {
      accessorKey: 'outstanding_amount',
      header: 'Outstanding',
      cell: ({ row }) => {
        const due = Number(row.original.outstanding_amount || 0);
        return (
          <span className={`font-num text-xs font-semibold ${due > 0 ? 'text-amber-700' : 'text-slate-500'}`}>
            {formatINR(due)}
          </span>
        );
      },
    },
    {
      accessorKey: 'payment_status',
      header: 'Status',
      cell: ({ row }) => {
        const cancelled = row.original.status === 'CANCELLED';
        const st = cancelled ? 'Cancelled' : String(row.original.payment_status);
        return (
          <StatusText
            label={st}
            tone={cancelled ? 'danger' : st === 'Fully Paid' ? 'success' : 'warning'}
          />
        );
      },
    },
    {
      id: 'actions',
      header: 'Actions',
      cell: ({ row }) => {
        const cancelled = row.original.status === 'CANCELLED';
        const due = Number(row.original.outstanding_amount || 0);
        const hasReturnableItems = (row.original.items || []).some((it) => Number(it.qty || 0) > 0);
        return (
          <div className="flex flex-wrap items-center gap-1.5">
            <Button variant="secondary" size="sm" onClick={() => downloadHardwareInvoicePdf(row.original, settings)}>
              <Download className="w-3.5 h-3.5" />
              PDF
            </Button>
            {!cancelled && due > 0.01 && (
              <Button
                size="sm"
                onClick={() => {
                  setPaySale(row.original);
                  setPayAmt(String(due));
                }}
              >
                <CreditCard className="w-3.5 h-3.5" />
                Pay
              </Button>
            )}
            {!cancelled && hasReturnableItems && (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => openReturnModal(row.original)}
                title="Return products and restore stock"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Return
              </Button>
            )}
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setDeleteSale(row.original)}
              title="Delete sale & remove all cash flows"
            >
              <Trash2 className="w-3.5 h-3.5 text-red-600" />
            </Button>
          </div>
        );
      },
    },
  ];

  return (
    <div className="space-y-5">
      <div className="inline-flex p-1 bg-slate-200/70 rounded-lg">
        <button
          type="button"
          onClick={() => setTab('billing')}
          className={`px-4 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
            tab === 'billing' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          Quick Counter Billing
        </button>
        <button
          type="button"
          onClick={() => setTab('history')}
          className={`px-4 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
            tab === 'history' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          Hardware Sales History ({sales.length})
        </button>
      </div>

      {tab === 'billing' ? (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
          {/* Left 2 Columns: Product Search & Selected Line Items */}
          <div className="lg:col-span-2 space-y-5">
            <Panel title="1. Select Hardware / Material Items" subtitle="Uses shared Inventory Master — stock deducts immediately on invoice generation.">
              <div className="relative mb-3">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <Input
                  value={itemSearch}
                  onChange={(e) => setItemSearch(e.target.value)}
                  placeholder="Search by item name, code, or category..."
                  className="pl-9"
                />
              </div>

              {searchResults.length === 0 ? (
                <p className="text-xs text-slate-500 py-4 text-center">
                  No active inventory items found. Add items in Inventory &amp; Rates first.
                </p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 max-h-60 overflow-y-auto pr-1">
                  {searchResults.map((it) => {
                    const stock = Number(it.available_stock || 0);
                    return (
                      <button
                        key={it.id}
                        type="button"
                        onClick={() => addToCart(it)}
                        disabled={stock <= 0}
                        className="text-left p-3 rounded-lg border border-slate-200 hover:border-slate-900 disabled:opacity-50 transition-colors cursor-pointer flex justify-between items-center gap-2"
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-slate-900 truncate">{it.item_name}</p>
                          <p className="text-[11px] text-slate-500 font-num">
                            {it.item_code} · Stock: {stock} {it.unit}
                          </p>
                        </div>
                        <div className="text-right shrink-0">
                          <p className="text-xs font-bold font-num text-slate-900">
                            {it.selling_price ? formatINR(it.selling_price) : 'No price'}
                          </p>
                          <span className="text-[11px] text-blue-700 font-medium">+ Add</span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </Panel>

            <Panel title={`2. Bill Line Items (${cart.length})`}>
              {cart.length === 0 ? (
                <p className="text-xs text-slate-500 py-6 text-center">Select products above to build the hardware invoice.</p>
              ) : (
                <div className="overflow-x-auto border border-slate-200 rounded-lg">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead className="bg-slate-50 border-b border-slate-200">
                      <tr>
                        <th className="px-3 py-2 font-semibold text-slate-600">Item</th>
                        <th className="px-3 py-2 font-semibold text-slate-600 w-24">Qty</th>
                        <th className="px-3 py-2 font-semibold text-slate-600 w-28">
                          Rate (₹) {user.role !== 'OWNER' && <span className="font-normal">(Locked)</span>}
                        </th>
                        {docType === 'GST Tax Invoice' && (
                          <th className="px-3 py-2 font-semibold text-slate-600 w-20">GST %</th>
                        )}
                        <th className="px-3 py-2 font-semibold text-slate-600 text-right">Amount</th>
                        <th className="px-2 py-2 w-10" />
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {cart.map((line, idx) => (
                        <tr key={line.inventory_id}>
                          <td className="px-3 py-2">
                            <p className="font-medium text-slate-900">{line.item_name}</p>
                            <p className="text-[11px] text-slate-500 font-num">
                              {line.item_code} · Avail: {line.available_stock} {line.unit}
                            </p>
                          </td>
                          <td className="px-3 py-2">
                            <Input
                              type="number"
                              min="0.01"
                              step="any"
                              max={line.available_stock}
                              value={line.qty}
                              onChange={(e) => {
                                const q = Math.max(0.01, Number(e.target.value) || 0);
                                setCart(cart.map((c, i) => (i === idx ? { ...c, qty: q } : c)));
                              }}
                              className="min-h-[32px] py-1 px-2 text-xs font-num"
                            />
                          </td>
                          <td className="px-3 py-2">
                            <Input
                              type="number"
                              min="0"
                              step="0.01"
                              value={line.applied_rate}
                              disabled={user.role !== 'OWNER'}
                              onChange={(e) => {
                                const r = Math.max(0, Number(e.target.value) || 0);
                                setCart(cart.map((c, i) => (i === idx ? { ...c, applied_rate: r } : c)));
                              }}
                              className="min-h-[32px] py-1 px-2 text-xs font-num"
                            />
                          </td>
                          {docType === 'GST Tax Invoice' && (
                            <td className="px-3 py-2">
                              <Input
                                type="number"
                                min="0"
                                max="28"
                                value={line.gst_rate}
                                onChange={(e) => {
                                  const g = Math.max(0, Number(e.target.value) || 0);
                                  setCart(cart.map((c, i) => (i === idx ? { ...c, gst_rate: g } : c)));
                                }}
                                className="min-h-[32px] py-1 px-2 text-xs font-num"
                              />
                            </td>
                          )}
                          <td className="px-3 py-2 text-right font-num font-semibold">
                            {formatINR(line.qty * line.applied_rate)}
                          </td>
                          <td className="px-2 py-2 text-center">
                            <button
                              type="button"
                              onClick={() => setCart(cart.filter((_, i) => i !== idx))}
                              className="p-1 text-red-600 hover:bg-red-50 rounded cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Panel>
          </div>

          {/* Right Column: Customer, Document Type, Payment & Summary */}
          <Panel title="3. Invoice & Checkout">
            <div className="space-y-3.5">
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <FieldLabel required>Document Type</FieldLabel>
                  <Select value={docType} onChange={(e) => setDocType(e.target.value as 'Cash Bill' | 'GST Tax Invoice')}>
                    <option value="Cash Bill">Cash Bill</option>
                    <option value="GST Tax Invoice">GST Tax Invoice</option>
                  </Select>
                </div>
                <div>
                  <FieldLabel required>Bill Date</FieldLabel>
                  <Input type="date" value={saleDate} onChange={(e) => setSaleDate(e.target.value)} />
                </div>
              </div>

              {docType === 'GST Tax Invoice' && (
                <div>
                  <FieldLabel>GST Mode</FieldLabel>
                  <Select value={gstType} onChange={(e) => setGstType(e.target.value as 'CGST_SGST' | 'IGST' | 'NONE')}>
                    <option value="CGST_SGST">CGST + SGST (Intra-State)</option>
                    <option value="IGST">IGST (Inter-State)</option>
                  </Select>
                </div>
              )}

              <div>
                <FieldLabel>Existing Customer (Optional — leave blank for Walk-in)</FieldLabel>
                <Select
                  value={customerId}
                  onChange={(e) => {
                    const id = e.target.value;
                    setCustomerId(id);
                    const found = customers.find((c) => c.id === id);
                    if (found) {
                      setCustomerName(found.name);
                      setCustomerPhone(found.mobile);
                      setCustomerGstin(found.gstin || '');
                      setCreateCustomer(false);
                    } else {
                      setCustomerName('');
                      setCustomerPhone('');
                      setCustomerGstin('');
                    }
                  }}
                >
                  <option value="">Walk-in Customer</option>
                  {customers.map((c) => (
                    <option key={c.id} value={c.id}>{c.name} ({c.mobile})</option>
                  ))}
                </Select>
              </div>

              <div className="grid grid-cols-2 gap-2.5 items-end">
                <div>
                  <FieldLabel>Customer Name</FieldLabel>
                  <Input value={customerName} onChange={(e) => setCustomerName(e.target.value)} placeholder="Walk-in Customer" />
                </div>
                <div>
                  <FieldLabel>Phone</FieldLabel>
                  <Input value={customerPhone} onChange={(e) => setCustomerPhone(e.target.value)} placeholder="+91" />
                </div>
              </div>

              {docType === 'GST Tax Invoice' && (
                <div>
                  <FieldLabel>Customer GSTIN (Optional)</FieldLabel>
                  <Input value={customerGstin} onChange={(e) => setCustomerGstin(e.target.value.toUpperCase())} />
                </div>
              )}

              {!customerId && customerName.trim() && customerPhone.trim() && (
                <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                  <input type="checkbox" checked={createCustomer} onChange={(e) => setCreateCustomer(e.target.checked)} />
                  Save as a new registered customer
                </label>
              )}

              <div className="grid grid-cols-2 gap-2.5 items-end pt-2 border-t border-slate-100">
                <div>
                  <FieldLabel>Discount (₹)</FieldLabel>
                  <Input type="number" min="0" step="1" value={discountAmount} onChange={(e) => setDiscountAmount(e.target.value)} />
                </div>
                <div>
                  <FieldLabel>Payment Method</FieldLabel>
                  <Select value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value)}>
                    {(settings.paymentMethods || ['Cash', 'UPI', 'Bank Transfer', 'Cheque']).map((m) => (
                      <option key={m} value={m}>{m}</option>
                    ))}
                  </Select>
                </div>
              </div>

              <div>
                <FieldLabel>Payment Status</FieldLabel>
                <Select value={paymentStatus} onChange={(e) => setPaymentStatus(e.target.value as 'Fully Paid' | 'Partially Paid' | 'Credit Sale')}>
                  <option value="Fully Paid">Fully Paid</option>
                  <option value="Partially Paid">Partially Paid</option>
                  <option value="Credit Sale">Credit Sale</option>
                </Select>
              </div>

              {paymentStatus === 'Partially Paid' && (
                <div>
                  <FieldLabel required>Amount Received Now (₹)</FieldLabel>
                  <Input type="number" min="0" step="0.01" value={paidAmount} onChange={(e) => setPaidAmount(e.target.value)} />
                </div>
              )}

              <div className="pt-3 border-t border-slate-200 space-y-1.5 text-xs font-num">
                <div className="flex justify-between text-slate-600">
                  <span>Subtotal</span>
                  <span>{formatINR(totals.subtotal)}</span>
                </div>
                {totals.disc > 0 && (
                  <div className="flex justify-between text-slate-600">
                    <span>Discount</span>
                    <span>-{formatINR(totals.disc)}</span>
                  </div>
                )}
                {totals.cgst > 0 && (
                  <>
                    <div className="flex justify-between text-slate-600">
                      <span>CGST</span>
                      <span>{formatINR(totals.cgst)}</span>
                    </div>
                    <div className="flex justify-between text-slate-600">
                      <span>SGST</span>
                      <span>{formatINR(totals.sgst)}</span>
                    </div>
                  </>
                )}
                {totals.igst > 0 && (
                  <div className="flex justify-between text-slate-600">
                    <span>IGST</span>
                    <span>{formatINR(totals.igst)}</span>
                  </div>
                )}
                <div className="flex justify-between text-base font-bold text-slate-900 pt-2 border-t border-slate-200">
                  <span>Grand Total</span>
                  <span>{formatINR(totals.grandTotal)}</span>
                </div>
                <div className="flex justify-between text-slate-600">
                  <span>Paid / Outstanding</span>
                  <span>
                    {formatINR(totals.paid)} / <strong className="text-amber-700">{formatINR(totals.outstanding)}</strong>
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2 pt-1">
                <Button
                  type="button"
                  variant="secondary"
                  className="w-full"
                  onClick={() => handleGenerateInvoice(false)}
                  disabled={submitting || cart.length === 0}
                >
                  <Save className="w-3.5 h-3.5" />
                  {submitting ? 'Saving...' : 'Save Bill'}
                </Button>
                <Button
                  type="button"
                  className="w-full"
                  onClick={() => handleGenerateInvoice(true)}
                  disabled={submitting || cart.length === 0}
                >
                  <Download className="w-3.5 h-3.5" />
                  {submitting ? 'Saving...' : 'Save & PDF'}
                </Button>
              </div>
            </div>
          </Panel>
        </div>
      ) : (
        <Panel title="Hardware & Material Sales History" subtitle="All invoices, payment statuses, and PDF downloads.">
          <DataTable
            data={sales}
            columns={historyCols}
            searchPlaceholder="Search by invoice no, customer, status..."
            emptyTitle="No hardware sales yet"
            emptyDescription="Generate a Cash Bill or GST Tax Invoice from Quick Counter Billing."
          />
        </Panel>
      )}

      {/* Collect Partial/Credit Payment Modal */}
      <Modal open={Boolean(paySale)} onClose={() => setPaySale(null)} title={`Record Payment · ${String(paySale?.invoice_no || '')}`} maxWidth="max-w-md">
        <form onSubmit={handleCollectDue} className="space-y-3.5">
          <div>
            <FieldLabel required>Amount Received (₹)</FieldLabel>
            <Input type="number" step="0.01" min="0.01" value={payAmt} onChange={(e) => setPayAmt(e.target.value)} required />
          </div>
          <div>
            <FieldLabel required>Payment Method</FieldLabel>
            <Select value={payMethod} onChange={(e) => setPayMethod(e.target.value)}>
              {(settings.paymentMethods || ['Cash', 'UPI', 'Bank Transfer', 'Cheque']).map((m) => (
                <option key={m} value={m}>{m}</option>
              ))}
            </Select>
          </div>
          <div>
            <FieldLabel>Reference No.</FieldLabel>
            <Input value={payRef} onChange={(e) => setPayRef(e.target.value)} />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setPaySale(null)}>Cancel</Button>
            <Button type="submit" disabled={submitting}>{submitting ? 'Saving...' : 'Save Payment'}</Button>
          </div>
        </form>
      </Modal>

      {/* Product Return Modal (Partial or Full Return) */}
      <Modal
        open={Boolean(returnSale)}
        onClose={() => setReturnSale(null)}
        title={`Return Products · ${String(returnSale?.invoice_no || '')}`}
        subtitle="Select the product(s) and units returned. Bill amount and cash collections will decrease, and returned units will be added back to inventory."
        maxWidth="max-w-xl"
      >
        <form onSubmit={handleSubmitReturn} className="space-y-4">
          <div className="overflow-x-auto border border-slate-200 rounded-lg">
            <table className="w-full text-left text-xs border-collapse">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="px-3 py-2 font-semibold">Product</th>
                  <th className="px-3 py-2 font-semibold text-right">Sold</th>
                  <th className="px-3 py-2 font-semibold text-right">Rate</th>
                  <th className="px-3 py-2 font-semibold w-36">Return Qty</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(returnSale?.items || [])
                  .filter((it) => Number(it.qty || 0) > 0)
                  .map((line) => {
                    const soldQty = Number(line.qty || 0);
                    return (
                      <tr key={line.id}>
                        <td className="px-3 py-2">
                          <p className="font-medium text-slate-900">{line.item_name}</p>
                          <p className="text-[11px] text-slate-500 font-num">{line.item_code}</p>
                        </td>
                        <td className="px-3 py-2 text-right font-num whitespace-nowrap">
                          {soldQty} {line.unit}
                        </td>
                        <td className="px-3 py-2 text-right font-num whitespace-nowrap">
                          {formatINR(line.applied_rate)}
                        </td>
                        <td className="px-3 py-2">
                          <div className="flex items-center gap-1.5">
                            <Input
                              type="number"
                              min="0"
                              max={soldQty}
                              step="any"
                              value={returnQtys[line.id] ?? '0'}
                              onChange={(e) => {
                                const raw = e.target.value;
                                if (raw === '') {
                                  setReturnQtys((prev) => ({ ...prev, [line.id]: '' }));
                                  return;
                                }
                                const num = Math.max(0, Math.min(soldQty, Number(raw) || 0));
                                setReturnQtys((prev) => ({ ...prev, [line.id]: String(num) }));
                              }}
                              className="min-h-[32px] py-1 px-2 text-xs font-num"
                            />
                            <button
                              type="button"
                              onClick={() => setReturnQtys((prev) => ({ ...prev, [line.id]: String(soldQty) }))}
                              className="px-2 py-1 rounded border border-slate-200 bg-slate-50 hover:bg-slate-100 text-[11px] font-medium text-slate-700 cursor-pointer shrink-0"
                            >
                              All
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
              </tbody>
            </table>
          </div>

          <div>
            <FieldLabel>Return Reason (Optional)</FieldLabel>
            <Input
              placeholder="e.g., Excess pieces returned, wrong size, damaged"
              value={returnReason}
              onChange={(e) => setReturnReason(e.target.value)}
            />
          </div>

          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-1.5 text-xs font-num">
            <div className="flex justify-between text-slate-600">
              <span>Stock Returning to Inventory</span>
              <span className="font-semibold text-emerald-700">+{returnPreview.totalUnits} units</span>
            </div>
            <div className="flex justify-between text-slate-600">
              <span>Amount Deducted from Bill</span>
              <span className="font-semibold text-red-700">-{formatINR(returnPreview.creditAmount)}</span>
            </div>
            <div className="flex justify-between text-slate-900 font-semibold pt-1.5 border-t border-slate-200">
              <span>Updated Bill Total</span>
              <span>{formatINR(returnPreview.newGrandTotal)}</span>
            </div>
            {returnPreview.refundDue > 0.01 ? (
              <div className="flex justify-between text-amber-800">
                <span>Refund / Cash Collection Reduction</span>
                <span className="font-semibold">-{formatINR(returnPreview.refundDue)}</span>
              </div>
            ) : (
              <div className="flex justify-between text-slate-600">
                <span>Updated Balance Due</span>
                <span>{formatINR(returnPreview.newOutstanding)}</span>
              </div>
            )}
          </div>

          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="secondary" onClick={() => setReturnSale(null)}>
              Cancel
            </Button>
            <Button type="submit" disabled={submitting || returnPreview.totalUnits <= 0}>
              {submitting ? 'Processing Return...' : 'Confirm Return'}
            </Button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(cancelSale)}
        title="Cancel Hardware Invoice & Reverse Stock?"
        message={`This will mark ${String(cancelSale?.invoice_no || '')} as Cancelled, restore sold quantities to Inventory, and remove all linked payment cash flows.`}
        confirmLabel="Cancel Invoice & Restore Stock"
        danger
        loading={submitting}
        onCancel={() => setCancelSale(null)}
        onConfirm={handleConfirmCancel}
      />

      <ConfirmDialog
        open={Boolean(deleteSale)}
        title="Delete Hardware Sale Permanently?"
        message={`Delete ${String(deleteSale?.invoice_no || '')} permanently? This removes all linked payments and cash flows from Dashboard, Income, and Reports, and restores any remaining active stock to Inventory.`}
        confirmLabel="Delete Sale"
        danger
        loading={submitting}
        onCancel={() => setDeleteSale(null)}
        onConfirm={handleConfirmDelete}
      />
    </div>
  );
}
