import React, { useEffect, useMemo, useState } from 'react';
import { ColumnDef } from '../components/ui/Primitives';
import {
  Plus,
  Trash2,
  Download,
  CreditCard,
  RotateCcw,
  Search,
  Save,
  MessageCircle,
  Share2,
  Copy,
  Check,
  GripVertical,
  ArrowUp,
  ArrowDown,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { buildHardwareInvoicePdfFile, downloadHardwareInvoicePdf } from '../lib/pdf';
import {
  buildHardwareBillWhatsAppText,
  buildPublicBillPdfUrl,
  buildWhatsAppUrl,
  isPrivatePreviewOrigin,
  normalizePublicAppUrl,
  resolveCustomerBillOrigin,
  sharePdfFile,
} from '../lib/whatsapp';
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
import { MinimalLoader } from '../components/ui/MinimalLoader';

interface HardwareSalesModuleProps {
  user: AuthUser;
  settings: BusinessSettings;
  onSettingsUpdated?: (next: BusinessSettings) => void;
  onNotify: (msg: string, tone?: 'info' | 'error') => void;
}

interface SavedRateOption {
  key: string;
  inventory_id: string;
  item_code: string;
  item_name: string;
  category: string;
  unit: string;
  rate: number;
  gst_rate: number;
}

interface CartLine {
  line_key: string;
  inventory_id: string;
  item_code: string;
  item_name: string;
  unit: string;
  applied_rate: number;
  gst_rate: number;
  qty: number;
}

type SaleRecord = Record<string, unknown> & { items?: Array<Record<string, string>> };

const QUICK_UNITS = [
  'Pieces',
  'Sq.Ft',
  'Length',
  'Meter',
  'Pair',
  'Roll',
  'Kg',
  'Sets',
  'Running Feet',
  'Feet',
  'Boxes',
  'Loose',
  'Service',
];

export function HardwareSalesModule({ user, settings, onSettingsUpdated, onNotify }: HardwareSalesModuleProps) {
  const [tab, setTab] = useState<'billing' | 'history'>('billing');
  const [savedRates, setSavedRates] = useState<SavedRateOption[]>([]);
  const [customers, setCustomers] = useState<Array<Record<string, string>>>([]);
  const [sales, setSales] = useState<SaleRecord[]>([]);
  const [initialLoading, setInitialLoading] = useState(true);

  // Direct add-product form state (By Unit | Loose Material | Fixing / Service Work)
  const [entryMode, setEntryMode] = useState<'unit' | 'loose' | 'fixing'>('unit');
  const [quickName, setQuickName] = useState('');
  const [quickUnit, setQuickUnit] = useState('Pieces');
  const [quickQty, setQuickQty] = useState('1');
  const [quickRate, setQuickRate] = useState('');
  const [looseDesc, setLooseDesc] = useState('');
  const [loosePrice, setLoosePrice] = useState('');
  const [fixingDesc, setFixingDesc] = useState('');
  const [fixingCharge, setFixingCharge] = useState('');
  const [rateSearch, setRateSearch] = useState('');

  // Billing form state
  const [cart, setCart] = useState<CartLine[]>([]);
  const [dragCartIdx, setDragCartIdx] = useState<number | null>(null);
  const [dragOverCartIdx, setDragOverCartIdx] = useState<number | null>(null);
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

  // WhatsApp share modal state
  const [whatsappSale, setWhatsappSale] = useState<SaleRecord | null>(null);
  const [waPhone, setWaPhone] = useState('');
  const [waMessage, setWaMessage] = useState('');
  const [waCopied, setWaCopied] = useState(false);
  const [liveUrlDraft, setLiveUrlDraft] = useState('');
  const [savingLiveUrl, setSavingLiveUrl] = useState(false);

  // Payment modal for credit/partial hardware invoices
  const [paySale, setPaySale] = useState<Record<string, unknown> | null>(null);
  const [payAmt, setPayAmt] = useState('');
  const [payMethod, setPayMethod] = useState('Cash');
  const [payRef, setPayRef] = useState('');

  // Cancel, Delete & Product Return modals
  const [cancelSale, setCancelSale] = useState<Record<string, unknown> | null>(null);
  const [deleteSale, setDeleteSale] = useState<Record<string, unknown> | null>(null);
  const [returnSale, setReturnSale] = useState<SaleRecord | null>(null);
  const [returnQtys, setReturnQtys] = useState<Record<string, string>>({});
  const [returnReason, setReturnReason] = useState('');

  const loadData = async () => {
    try {
      const [invRes, winRes, custRes, salesRes] = await Promise.all([
        apiRequest<{ items: Array<Record<string, string>> }>('/api/inventory'),
        apiRequest<{ rates: Array<Record<string, string>> }>('/api/window-rates'),
        apiRequest<{ customers: Array<Record<string, string>> }>('/api/customers'),
        apiRequest<{ sales: SaleRecord[] }>('/api/hardware-sales'),
      ]);

      const fromInv: SavedRateOption[] = (invRes.items || [])
        .filter((i) => i.active !== 'false')
        .map((i) => ({
          key: `inv_${i.id}`,
          inventory_id: i.id,
          item_code: i.item_code || '',
          item_name: i.item_name || '',
          category: i.category || 'Hardware',
          unit: String(i.unit || '').toLowerCase().includes('sq') ? 'Sq.Ft' : i.unit || 'Pieces',
          rate: Number(i.selling_price || 0),
          gst_rate: Number(i.gst_rate || 18),
        }));

      const fromWin: SavedRateOption[] = (winRes.rates || [])
        .filter((r) => r.active !== 'false')
        .map((r) => ({
          key: `win_${r.id}`,
          inventory_id: '',
          item_code: r.rate_code || '',
          item_name: r.window_name || '',
          category: r.material || 'Window',
          unit: 'Sq.Ft',
          rate: Number(r.rate_per_sqft || 0),
          gst_rate: 18,
        }));

      setSavedRates([...fromInv, ...fromWin].sort((a, b) => a.item_name.localeCompare(b.item_name)));
      setCustomers(custRes.customers || []);
      setSales(salesRes.sales || []);
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setInitialLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const activePublicBillOrigin = useMemo(
    () => resolveCustomerBillOrigin(settings),
    [settings]
  );

  const openWhatsAppModal = (sale: SaleRecord) => {
    setWhatsappSale(sale);
    setWaPhone(String(sale.customer_phone || ''));
    setWaMessage(buildHardwareBillWhatsAppText(sale, settings));
    setLiveUrlDraft(settings.publicAppUrl || '');
    setWaCopied(false);
  };

  const handleSavePublicBillUrl = async () => {
    const clean = normalizePublicAppUrl(liveUrlDraft);
    if (!clean) {
      onNotify('Enter a valid website URL (for example: https://your-app.vercel.app).', 'error');
      return;
    }
    if (isPrivatePreviewOrigin(clean)) {
      onNotify('Do not paste the AI Studio preview link — paste your live public Vercel / website URL.', 'error');
      return;
    }
    setSavingLiveUrl(true);
    try {
      const nextSettings: BusinessSettings = { ...settings, publicAppUrl: clean };
      if (user.role === 'OWNER') {
        const res = await apiRequest<{ settings: BusinessSettings }>('/api/settings', {
          method: 'PUT',
          body: { publicAppUrl: clean },
        });
        onSettingsUpdated?.(res.settings);
        if (whatsappSale) {
          setWaMessage(buildHardwareBillWhatsAppText(whatsappSale, res.settings));
        }
      } else {
        onSettingsUpdated?.(nextSettings);
        if (whatsappSale) {
          setWaMessage(buildHardwareBillWhatsAppText(whatsappSale, nextSettings));
        }
      }
      onNotify('Live download link enabled — customers can now download the PDF with no AI Studio popup.');
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setSavingLiveUrl(false);
    }
  };

  const filteredRates = useMemo(() => {
    const q = rateSearch.trim().toLowerCase();
    if (!q) return savedRates.slice(0, 10);
    return savedRates
      .filter(
        (r) =>
          r.item_name.toLowerCase().includes(q) ||
          r.category.toLowerCase().includes(q) ||
          r.item_code.toLowerCase().includes(q)
      )
      .slice(0, 14);
  }, [savedRates, rateSearch]);

  const handleAddDirectProduct = (e: React.FormEvent) => {
    e.preventDefault();
    const name = quickName.trim();
    const qty = Number(quickQty);
    const rate = Number(quickRate);
    if (!name) {
      onNotify('Enter a product name.', 'error');
      return;
    }
    if (!Number.isFinite(qty) || qty <= 0) {
      onNotify('Enter a valid quantity.', 'error');
      return;
    }
    if (!Number.isFinite(rate) || rate < 0) {
      onNotify('Enter a valid rate.', 'error');
      return;
    }
    setCart((prev) => [
      ...prev,
      {
        line_key: `custom_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        inventory_id: '',
        item_code: '',
        item_name: name,
        unit: quickUnit || 'Pieces',
        applied_rate: rate,
        gst_rate: settings.defaultGstRate || 18,
        qty,
      },
    ]);
    setQuickName('');
    setQuickQty('1');
    setQuickRate('');
  };

  const handleAddLooseItem = (e: React.FormEvent) => {
    e.preventDefault();
    const desc = looseDesc.trim();
    const price = Number(loosePrice);
    if (!desc) {
      onNotify('Enter a description for the loose / custom material.', 'error');
      return;
    }
    if (!Number.isFinite(price) || price <= 0) {
      onNotify('Enter a selling price greater than 0.', 'error');
      return;
    }
    setCart((prev) => [
      ...prev,
      {
        line_key: `loose_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        inventory_id: '',
        item_code: '',
        item_name: desc,
        unit: 'Loose',
        applied_rate: price,
        gst_rate: settings.defaultGstRate || 18,
        qty: 1,
      },
    ]);
    setLooseDesc('');
    setLoosePrice('');
  };

  const handleAddFixingWork = (e: React.FormEvent) => {
    e.preventDefault();
    const desc = fixingDesc.trim();
    const charge = Number(fixingCharge);
    if (!desc) {
      onNotify('Enter a description of the fixing or repair work.', 'error');
      return;
    }
    if (!Number.isFinite(charge) || charge <= 0) {
      onNotify('Enter a service charge greater than 0.', 'error');
      return;
    }
    setCart((prev) => [
      ...prev,
      {
        line_key: `fixing_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        inventory_id: '',
        item_code: '',
        item_name: desc,
        unit: 'Service',
        applied_rate: charge,
        gst_rate: settings.defaultGstRate || 18,
        qty: 1,
      },
    ]);
    setFixingDesc('');
    setFixingCharge('');
  };

  const addSavedRateToCart = (item: SavedRateOption) => {
    const existingIdx = cart.findIndex(
      (c) =>
        (item.inventory_id && c.inventory_id === item.inventory_id) ||
        (!item.inventory_id && c.item_name === item.item_name && c.unit === item.unit)
    );
    if (existingIdx >= 0) {
      setCart((prev) =>
        prev.map((c, idx) => (idx === existingIdx ? { ...c, qty: Number((c.qty + 1).toFixed(2)) } : c))
      );
      return;
    }
    setCart((prev) => [
      ...prev,
      {
        line_key: `rate_${item.key}_${Date.now()}`,
        inventory_id: item.inventory_id,
        item_code: item.item_code,
        item_name: item.item_name,
        unit: item.unit,
        applied_rate: item.rate,
        gst_rate: item.gst_rate,
        qty: 1,
      },
    ]);
  };

  const moveCartLine = (fromIdx: number, toIdx: number) => {
    if (fromIdx === toIdx || fromIdx < 0 || toIdx < 0) return;
    setCart((prev) => {
      if (fromIdx >= prev.length || toIdx >= prev.length) return prev;
      const next = [...prev];
      const [moved] = next.splice(fromIdx, 1);
      next.splice(toIdx, 0, moved);
      return next;
    });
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

  const handleGenerateInvoice = async (mode: 'save' | 'pdf' | 'whatsapp') => {
    if (cart.length === 0) {
      onNotify('Add at least one product to the bill.', 'error');
      return;
    }
    const invalidLine = cart.find((c) => !c.item_name.trim() || c.qty <= 0);
    if (invalidLine) {
      onNotify('Every bill line needs a product name and quantity greater than 0.', 'error');
      return;
    }

    setSubmitting(true);
    try {
      const res = await apiRequest<{ sale: SaleRecord }>('/api/hardware-sales', {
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
            item_code: c.item_code,
            item_name: c.item_name.trim(),
            unit: c.unit || 'Pieces',
            qty: c.qty,
            applied_rate: c.applied_rate,
            gst_rate: c.gst_rate,
          })),
        },
      });

      if (mode === 'pdf') {
        downloadHardwareInvoicePdf(res.sale, settings);
        onNotify(`Saved ${String(res.sale.invoice_no)} and downloaded PDF.`);
      } else if (mode === 'whatsapp') {
        onNotify(`Saved ${String(res.sale.invoice_no)}. Ready to send on WhatsApp.`);
        openWhatsAppModal(res.sale);
      } else {
        onNotify(`Saved ${String(res.sale.invoice_no)}.`);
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

  const handleSharePdfOnMobile = async () => {
    if (!whatsappSale) return;
    try {
      const file = buildHardwareInvoicePdfFile(whatsappSale, settings);
      const outcome = await sharePdfFile(
        file,
        `${String(whatsappSale.doc_type || 'Bill')} ${String(whatsappSale.invoice_no || '')}`,
        waMessage
      );
      if (outcome === 'shared') {
        onNotify('PDF bill shared.');
      } else if (outcome === 'unsupported') {
        downloadHardwareInvoicePdf(whatsappSale, settings);
        onNotify('PDF downloaded — attach it directly inside your WhatsApp chat.');
      }
    } catch (err) {
      onNotify((err as Error).message, 'error');
    }
  };

  const handleCopyWhatsAppText = async () => {
    try {
      await navigator.clipboard.writeText(waMessage);
      setWaCopied(true);
      onNotify('Bill text copied to clipboard.');
      setTimeout(() => setWaCopied(false), 2000);
    } catch {
      onNotify('Unable to copy automatically — select the text above to copy.', 'error');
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
      onNotify('Payment recorded against hardware bill.');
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
      onNotify(`Cancelled ${String(cancelSale.invoice_no)} and removed linked cash flows.`);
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
      onNotify(`Deleted ${String(deleteSale.invoice_no)} and removed linked cash flows.`);
      setDeleteSale(null);
      await loadData();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const openReturnModal = (sale: SaleRecord) => {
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
      onNotify(`Returned items on ${String(returnSale.invoice_no)} and reduced bill by ${formatINR(res.creditAmount)}.`);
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

  const historyCols: ColumnDef<SaleRecord>[] = [
    {
      accessorKey: 'invoice_no',
      header: 'Bill No.',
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
      header: 'Due',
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
            <Button
              variant="success"
              size="sm"
              onClick={() => openWhatsAppModal(row.original)}
              title="Send bill on WhatsApp"
            >
              <MessageCircle className="w-3.5 h-3.5" />
              WhatsApp
            </Button>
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
                title="Return items on this bill"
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

  if (initialLoading) {
    return <MinimalLoader label="Loading hardware billing..." />;
  }

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 sm:inline-flex p-1 bg-slate-200/70 rounded-lg gap-1 w-full sm:w-auto">
        <button
          type="button"
          onClick={() => setTab('billing')}
          className={`px-3 sm:px-4 py-2 sm:py-1.5 text-xs font-medium rounded-md cursor-pointer text-center transition-colors ${
            tab === 'billing' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          Quick Counter Billing
        </button>
        <button
          type="button"
          onClick={() => setTab('history')}
          className={`px-3 sm:px-4 py-2 sm:py-1.5 text-xs font-medium rounded-md cursor-pointer text-center transition-colors ${
            tab === 'history' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          Sales History ({sales.length})
        </button>
      </div>

      <div key={tab} className="animate-tab-enter">
      {tab === 'billing' ? (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
          {/* Left 2 Columns: Direct Product Entry, Saved Rate Quick-Pick & Bill Line Items */}
          <div className="lg:col-span-2 space-y-5">
            <Panel
              title="1. Add Products or Fixing Work"
              subtitle="Bill items by unit, loose material at your own price, or small fixing / repair work on the same bill."
              action={
                <div className="grid grid-cols-3 sm:inline-flex p-1 sm:p-0.5 bg-slate-200/70 rounded-lg gap-1 sm:gap-0 w-full sm:w-auto">
                  <button
                    type="button"
                    onClick={() => setEntryMode('unit')}
                    className={`px-2 sm:px-3 py-2 sm:py-1 text-xs font-medium rounded-md cursor-pointer transition-colors text-center whitespace-nowrap ${
                      entryMode === 'unit'
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    By Unit
                  </button>
                  <button
                    type="button"
                    onClick={() => setEntryMode('loose')}
                    className={`px-2 sm:px-3 py-2 sm:py-1 text-xs font-medium rounded-md cursor-pointer transition-colors text-center whitespace-nowrap ${
                      entryMode === 'loose'
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Loose
                  </button>
                  <button
                    type="button"
                    onClick={() => setEntryMode('fixing')}
                    className={`px-2 sm:px-3 py-2 sm:py-1 text-xs font-medium rounded-md cursor-pointer transition-colors text-center whitespace-nowrap ${
                      entryMode === 'fixing'
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Fixing Work
                  </button>
                </div>
              }
            >
              {entryMode === 'unit' ? (
                <form onSubmit={handleAddDirectProduct} className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
                  <div className="sm:col-span-5">
                    <FieldLabel required>Product / Material Name</FieldLabel>
                    <Input
                      value={quickName}
                      onChange={(e) => setQuickName(e.target.value)}
                      placeholder="e.g., SS Handle, Toughened Glass, Silicone"
                    />
                  </div>
                  <div className="grid grid-cols-3 sm:col-span-5 gap-2">
                    <div>
                      <FieldLabel>Unit</FieldLabel>
                      <Select value={quickUnit} onChange={(e) => setQuickUnit(e.target.value)}>
                        {QUICK_UNITS.map((u) => (
                          <option key={u} value={u}>
                            {u}
                          </option>
                        ))}
                      </Select>
                    </div>
                    <div>
                      <FieldLabel required>Qty</FieldLabel>
                      <Input
                        type="number"
                        step="any"
                        min="0.01"
                        value={quickQty}
                        onChange={(e) => setQuickQty(e.target.value)}
                        className="font-num"
                      />
                    </div>
                    <div>
                      <FieldLabel required>Rate (₹)</FieldLabel>
                      <Input
                        type="number"
                        step="0.01"
                        min="0"
                        value={quickRate}
                        onChange={(e) => setQuickRate(e.target.value)}
                        placeholder="0"
                        className="font-num"
                      />
                    </div>
                  </div>
                  <div className="sm:col-span-2">
                    <Button type="submit" className="w-full">
                      <Plus className="w-3.5 h-3.5" />
                      Add
                    </Button>
                  </div>
                </form>
              ) : entryMode === 'loose' ? (
                <form onSubmit={handleAddLooseItem} className="space-y-2.5">
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
                    <div className="sm:col-span-7">
                      <FieldLabel required>Material / Loose Item Description</FieldLabel>
                      <Input
                        value={looseDesc}
                        onChange={(e) => setLooseDesc(e.target.value)}
                        placeholder="e.g., Loose aluminium cut piece, misc screws & rubber gasket"
                      />
                    </div>
                    <div className="sm:col-span-3">
                      <FieldLabel required>Your Price (₹)</FieldLabel>
                      <Input
                        type="number"
                        step="0.01"
                        min="0.01"
                        value={loosePrice}
                        onChange={(e) => setLoosePrice(e.target.value)}
                        placeholder="e.g., 350"
                        className="font-num"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <Button type="submit" className="w-full">
                        <Plus className="w-3.5 h-3.5" />
                        Add
                      </Button>
                    </div>
                  </div>
                  <p className="text-[11px] text-slate-500">
                    For cut pieces, leftover sections, or loose items sold at a flat custom price without meter, length, or pair units.
                  </p>
                </form>
              ) : (
                <form onSubmit={handleAddFixingWork} className="space-y-2.5">
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
                    <div className="sm:col-span-7">
                      <FieldLabel required>Fixing / Repair Work Description</FieldLabel>
                      <Input
                        value={fixingDesc}
                        onChange={(e) => setFixingDesc(e.target.value)}
                        placeholder="e.g., Sliding window roller change, lock fixing, door alignment"
                      />
                    </div>
                    <div className="sm:col-span-3">
                      <FieldLabel required>Fixing Charge (₹)</FieldLabel>
                      <Input
                        type="number"
                        step="0.01"
                        min="0.01"
                        value={fixingCharge}
                        onChange={(e) => setFixingCharge(e.target.value)}
                        placeholder="e.g., 500"
                        className="font-num"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <Button type="submit" className="w-full">
                        <Plus className="w-3.5 h-3.5" />
                        Add
                      </Button>
                    </div>
                  </div>
                  <p className="text-[11px] text-slate-500">
                    For small site/shop fixing, roller or lock replacement, silicone resealing, and repair charges—prints cleanly as Service on the bill.
                  </p>
                </form>
              )}

              {savedRates.length > 0 && (
                <div className="mt-4 pt-4 border-t border-slate-100">
                  <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 mb-2.5">
                    <p className="text-xs font-semibold text-slate-700">Quick-Pick from Saved Rates</p>
                    <div className="relative sm:w-64">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <Input
                        value={rateSearch}
                        onChange={(e) => setRateSearch(e.target.value)}
                        placeholder="Filter saved rates..."
                        className="pl-9 pr-3 min-h-[34px] py-1 text-xs"
                      />
                    </div>
                  </div>

                  {filteredRates.length === 0 ? (
                    <p className="text-xs text-slate-500 py-2">No saved rates match "{rateSearch}".</p>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-48 overflow-y-auto pr-1">
                      {filteredRates.map((it) => (
                        <button
                          key={it.key}
                          type="button"
                          onClick={() => addSavedRateToCart(it)}
                          className="text-left p-2.5 rounded-lg border border-slate-200 hover:border-[#15803D] transition-colors cursor-pointer flex justify-between items-center gap-2"
                        >
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-slate-900 truncate">{it.item_name}</p>
                            <p className="text-[11px] text-slate-500 truncate">
                              {it.category} · Per {it.unit}
                            </p>
                          </div>
                          <div className="text-right shrink-0">
                            <p className="text-xs font-bold font-num text-slate-900">
                              {it.rate > 0 ? formatINR(it.rate) : '₹0'}
                            </p>
                            <span className="text-[11px] text-[#15803D] font-semibold">+ Add</span>
                          </div>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </Panel>

            <Panel
              title={`2. Bill Line Items (${cart.length})`}
              subtitle={cart.length > 1 ? 'Drag rows (or tap the arrows on mobile) to change item order on the bill.' : undefined}
            >
              {cart.length === 0 ? (
                <p className="text-sm sm:text-xs text-slate-500 py-6 text-center">
                  Add a product above or tap a saved rate to build your bill.
                </p>
              ) : (
                <>
                  {/* Mobile Bill Cart Cards */}
                  <div className="md:hidden space-y-3">
                    {cart.map((line, idx) => (
                      <div
                        key={`m_${line.line_key}`}
                        className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-3"
                      >
                        <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-100">
                          <span className="text-xs font-semibold text-slate-500 font-num">
                            Item #{idx + 1}
                          </span>
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              disabled={idx === 0}
                              onClick={() => moveCartLine(idx, idx - 1)}
                              aria-label={`Move ${line.item_name} up`}
                              className="w-9 h-9 inline-flex items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 disabled:opacity-25 cursor-pointer"
                            >
                              <ArrowUp className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              disabled={idx === cart.length - 1}
                              onClick={() => moveCartLine(idx, idx + 1)}
                              aria-label={`Move ${line.item_name} down`}
                              className="w-9 h-9 inline-flex items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 disabled:opacity-25 cursor-pointer"
                            >
                              <ArrowDown className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setCart((prev) => prev.filter((_, i) => i !== idx))}
                              aria-label={`Remove ${line.item_name}`}
                              className="w-9 h-9 inline-flex items-center justify-center rounded-lg border border-red-200 text-red-600 hover:bg-red-50 cursor-pointer"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </div>

                        <div>
                          <FieldLabel>Product / Description</FieldLabel>
                          <Input
                            value={line.item_name}
                            onChange={(e) =>
                              setCart((prev) =>
                                prev.map((c, i) => (i === idx ? { ...c, item_name: e.target.value } : c))
                              )
                            }
                          />
                        </div>

                        <div className="grid grid-cols-2 gap-2.5">
                          <div>
                            <FieldLabel>Unit</FieldLabel>
                            <Select
                              value={QUICK_UNITS.includes(line.unit) ? line.unit : 'Pieces'}
                              onChange={(e) => {
                                const nextUnit = e.target.value;
                                setCart((prev) =>
                                  prev.map((c, i) =>
                                    i === idx
                                      ? {
                                          ...c,
                                          unit: nextUnit,
                                          qty: nextUnit === 'Loose' || nextUnit === 'Service' ? 1 : c.qty,
                                        }
                                      : c
                                  )
                                );
                              }}
                            >
                              {QUICK_UNITS.map((u) => (
                                <option key={u} value={u}>
                                  {u}
                                </option>
                              ))}
                            </Select>
                          </div>
                          <div>
                            <FieldLabel>Rate (₹)</FieldLabel>
                            <Input
                              type="number"
                              min="0"
                              step="0.01"
                              value={line.applied_rate}
                              onChange={(e) => {
                                const r = Math.max(0, Number(e.target.value) || 0);
                                setCart((prev) => prev.map((c, i) => (i === idx ? { ...c, applied_rate: r } : c)));
                              }}
                              className="font-num"
                            />
                          </div>
                        </div>

                        {(line.unit !== 'Loose' && line.unit !== 'Service') || docType === 'GST Tax Invoice' ? (
                          <div className="grid grid-cols-2 gap-2.5">
                            {line.unit !== 'Loose' && line.unit !== 'Service' && (
                              <div>
                                <FieldLabel>Qty</FieldLabel>
                                <Input
                                  type="number"
                                  min="0.01"
                                  step="any"
                                  value={line.qty}
                                  onChange={(e) => {
                                    const q = Math.max(0.01, Number(e.target.value) || 0);
                                    setCart((prev) => prev.map((c, i) => (i === idx ? { ...c, qty: q } : c)));
                                  }}
                                  className="font-num"
                                />
                              </div>
                            )}
                            {docType === 'GST Tax Invoice' && (
                              <div>
                                <FieldLabel>GST %</FieldLabel>
                                <Input
                                  type="number"
                                  min="0"
                                  max="28"
                                  value={line.gst_rate}
                                  onChange={(e) => {
                                    const g = Math.max(0, Number(e.target.value) || 0);
                                    setCart((prev) => prev.map((c, i) => (i === idx ? { ...c, gst_rate: g } : c)));
                                  }}
                                  className="font-num"
                                />
                              </div>
                            )}
                          </div>
                        ) : null}

                        <div className="flex items-center justify-between gap-3 pt-2 border-t border-slate-100">
                          <span className="text-xs font-medium text-slate-500">Line Amount</span>
                          <span className="text-sm font-bold font-num text-slate-950">
                            {formatINR(line.qty * line.applied_rate)}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* Desktop Bill Cart Table */}
                  <div className="hidden md:block overflow-x-auto border border-slate-200 rounded-lg">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead className="bg-slate-50 border-b border-slate-200">
                      <tr>
                        <th className="px-1.5 py-2 w-14 text-center font-semibold text-slate-500">#</th>
                        <th className="px-2.5 py-2 font-semibold text-slate-600">Product</th>
                        <th className="px-2 py-2 font-semibold text-slate-600 w-24">Unit</th>
                        <th className="px-2 py-2 font-semibold text-slate-600 w-20">Qty</th>
                        <th className="px-2 py-2 font-semibold text-slate-600 w-24">Rate (₹)</th>
                        {docType === 'GST Tax Invoice' && (
                          <th className="px-2 py-2 font-semibold text-slate-600 w-18">GST %</th>
                        )}
                        <th className="px-2.5 py-2 font-semibold text-slate-600 text-right">Amount</th>
                        <th className="px-2 py-2 w-9" />
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {cart.map((line, idx) => {
                        const isDragging = dragCartIdx === idx;
                        const isDropTarget = dragCartIdx !== null && dragOverCartIdx === idx && dragCartIdx !== idx;
                        const dropBorderClass = isDropTarget
                          ? dragCartIdx! < idx
                            ? 'border-b-2 border-b-[#15803D] bg-emerald-50/40'
                            : 'border-t-2 border-t-[#15803D] bg-emerald-50/40'
                          : '';
                        return (
                        <tr
                          key={line.line_key}
                          onMouseDown={(e) => {
                            if (!(e.target as HTMLElement).closest('input, select, textarea, button, option')) {
                              e.currentTarget.draggable = true;
                            }
                          }}
                          onMouseUp={(e) => {
                            e.currentTarget.draggable = false;
                          }}
                          onDragStart={(e) => {
                            setDragCartIdx(idx);
                            setDragOverCartIdx(idx);
                            e.dataTransfer.effectAllowed = 'move';
                            e.dataTransfer.setData('text/plain', String(idx));
                          }}
                          onDragOver={(e) => {
                            if (dragCartIdx === null) return;
                            e.preventDefault();
                            e.dataTransfer.dropEffect = 'move';
                            if (dragOverCartIdx !== idx) {
                              setDragOverCartIdx(idx);
                            }
                          }}
                          onDrop={(e) => {
                            e.preventDefault();
                            if (dragCartIdx !== null && dragCartIdx !== idx) {
                              moveCartLine(dragCartIdx, idx);
                            }
                            setDragCartIdx(null);
                            setDragOverCartIdx(null);
                          }}
                          onDragEnd={(e) => {
                            e.currentTarget.draggable = false;
                            setDragCartIdx(null);
                            setDragOverCartIdx(null);
                          }}
                          className={`bg-white transition-colors ${isDragging ? 'opacity-45 bg-slate-50' : ''} ${dropBorderClass}`}
                        >
                          <td className="px-1.5 py-2 align-middle">
                            <div className="flex items-center justify-center gap-0.5">
                              <span
                                title="Drag to reorder"
                                className="text-slate-400 hover:text-slate-600 cursor-grab active:cursor-grabbing select-none p-0.5"
                              >
                                <GripVertical className="w-3.5 h-3.5" />
                              </span>
                              <div className="flex flex-col">
                                <button
                                  type="button"
                                  disabled={idx === 0}
                                  onClick={() => moveCartLine(idx, idx - 1)}
                                  title="Move item up"
                                  aria-label={`Move ${line.item_name} up`}
                                  className="p-0.5 text-slate-400 hover:text-slate-800 disabled:opacity-20 disabled:cursor-not-allowed cursor-pointer leading-none"
                                >
                                  <ArrowUp className="w-3 h-3" />
                                </button>
                                <button
                                  type="button"
                                  disabled={idx === cart.length - 1}
                                  onClick={() => moveCartLine(idx, idx + 1)}
                                  title="Move item down"
                                  aria-label={`Move ${line.item_name} down`}
                                  className="p-0.5 text-slate-400 hover:text-slate-800 disabled:opacity-20 disabled:cursor-not-allowed cursor-pointer leading-none"
                                >
                                  <ArrowDown className="w-3 h-3" />
                                </button>
                              </div>
                            </div>
                          </td>
                          <td className="px-2.5 py-2 min-w-[150px]">
                            <Input
                              value={line.item_name}
                              onChange={(e) =>
                                setCart((prev) =>
                                  prev.map((c, i) => (i === idx ? { ...c, item_name: e.target.value } : c))
                                )
                              }
                              className="min-h-[32px] py-1 px-2 text-xs font-medium"
                            />
                          </td>
                          <td className="px-2 py-2">
                            <Select
                              value={QUICK_UNITS.includes(line.unit) ? line.unit : 'Pieces'}
                              onChange={(e) => {
                                const nextUnit = e.target.value;
                                setCart((prev) =>
                                  prev.map((c, i) =>
                                    i === idx
                                      ? {
                                          ...c,
                                          unit: nextUnit,
                                          qty: nextUnit === 'Loose' || nextUnit === 'Service' ? 1 : c.qty,
                                        }
                                      : c
                                  )
                                );
                              }}
                              className="min-h-[32px] py-1 px-1.5 text-xs"
                            >
                              {QUICK_UNITS.map((u) => (
                                <option key={u} value={u}>
                                  {u}
                                </option>
                              ))}
                            </Select>
                          </td>
                          <td className="px-2 py-2">
                            {line.unit === 'Loose' || line.unit === 'Service' ? (
                              <span className="block text-center text-xs text-slate-400 font-medium">—</span>
                            ) : (
                              <Input
                                type="number"
                                min="0.01"
                                step="any"
                                value={line.qty}
                                onChange={(e) => {
                                  const q = Math.max(0.01, Number(e.target.value) || 0);
                                  setCart((prev) => prev.map((c, i) => (i === idx ? { ...c, qty: q } : c)));
                                }}
                                className="min-h-[32px] py-1 px-2 text-xs font-num"
                              />
                            )}
                          </td>
                          <td className="px-2 py-2">
                            <Input
                              type="number"
                              min="0"
                              step="0.01"
                              value={line.applied_rate}
                              onChange={(e) => {
                                const r = Math.max(0, Number(e.target.value) || 0);
                                setCart((prev) => prev.map((c, i) => (i === idx ? { ...c, applied_rate: r } : c)));
                              }}
                              className="min-h-[32px] py-1 px-2 text-xs font-num"
                            />
                          </td>
                          {docType === 'GST Tax Invoice' && (
                            <td className="px-2 py-2">
                              <Input
                                type="number"
                                min="0"
                                max="28"
                                value={line.gst_rate}
                                onChange={(e) => {
                                  const g = Math.max(0, Number(e.target.value) || 0);
                                  setCart((prev) => prev.map((c, i) => (i === idx ? { ...c, gst_rate: g } : c)));
                                }}
                                className="min-h-[32px] py-1 px-2 text-xs font-num"
                              />
                            </td>
                          )}
                          <td className="px-2.5 py-2 text-right font-num font-semibold whitespace-nowrap">
                            {formatINR(line.qty * line.applied_rate)}
                          </td>
                          <td className="px-2 py-2 text-center">
                            <button
                              type="button"
                              onClick={() => setCart((prev) => prev.filter((_, i) => i !== idx))}
                              className="p-1 text-red-600 hover:bg-red-50 rounded cursor-pointer"
                              aria-label={`Remove ${line.item_name}`}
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
                </>
              )}
            </Panel>
          </div>

          {/* Right Column: Customer, Document Type, Payment & Summary */}
          <Panel title="3. Bill & Send">
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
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
                <FieldLabel>Existing Customer (Optional)</FieldLabel>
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
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.mobile})
                    </option>
                  ))}
                </Select>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
                <div>
                  <FieldLabel>Customer Name</FieldLabel>
                  <Input value={customerName} onChange={(e) => setCustomerName(e.target.value)} placeholder="Walk-in Customer" />
                </div>
                <div>
                  <FieldLabel>WhatsApp / Phone</FieldLabel>
                  <Input value={customerPhone} onChange={(e) => setCustomerPhone(e.target.value)} placeholder="10-digit mobile" />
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
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </Select>
                </div>
              </div>

              <div>
                <FieldLabel>Payment Status</FieldLabel>
                <Select
                  value={paymentStatus}
                  onChange={(e) => setPaymentStatus(e.target.value as 'Fully Paid' | 'Partially Paid' | 'Credit Sale')}
                >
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

              <div className="pt-3 border-t border-slate-200 space-y-2 text-xs font-num">
                <div className="flex items-baseline justify-between gap-3 text-slate-600">
                  <span className="min-w-0">Subtotal</span>
                  <span className="shrink-0 text-right">{formatINR(totals.subtotal)}</span>
                </div>
                {totals.disc > 0 && (
                  <div className="flex items-baseline justify-between gap-3 text-slate-600">
                    <span className="min-w-0">Discount</span>
                    <span className="shrink-0 text-right">-{formatINR(totals.disc)}</span>
                  </div>
                )}
                {totals.cgst > 0 && (
                  <>
                    <div className="flex items-baseline justify-between gap-3 text-slate-600">
                      <span className="min-w-0">CGST</span>
                      <span className="shrink-0 text-right">{formatINR(totals.cgst)}</span>
                    </div>
                    <div className="flex items-baseline justify-between gap-3 text-slate-600">
                      <span className="min-w-0">SGST</span>
                      <span className="shrink-0 text-right">{formatINR(totals.sgst)}</span>
                    </div>
                  </>
                )}
                {totals.igst > 0 && (
                  <div className="flex items-baseline justify-between gap-3 text-slate-600">
                    <span className="min-w-0">IGST</span>
                    <span className="shrink-0 text-right">{formatINR(totals.igst)}</span>
                  </div>
                )}
                <div className="flex items-baseline justify-between gap-3 text-base font-bold text-slate-900 pt-2 border-t border-slate-200">
                  <span className="min-w-0">Grand Total</span>
                  <span className="shrink-0 text-right">{formatINR(totals.grandTotal)}</span>
                </div>
                <div className="flex items-baseline justify-between gap-3 text-slate-600">
                  <span className="min-w-0">Paid / Outstanding</span>
                  <span className="shrink-0 text-right">
                    {formatINR(totals.paid)} / <strong className="text-amber-700">{formatINR(totals.outstanding)}</strong>
                  </span>
                </div>
              </div>

              <div className="space-y-2 pt-1">
                <Button
                  type="button"
                  variant="success"
                  className="w-full"
                  onClick={() => handleGenerateInvoice('whatsapp')}
                  disabled={submitting || cart.length === 0}
                >
                  <MessageCircle className="w-4 h-4" />
                  {submitting ? 'Saving...' : 'Save & Send on WhatsApp'}
                </Button>
                <div className="grid grid-cols-2 gap-2">
                  <Button
                    type="button"
                    variant="secondary"
                    className="w-full"
                    onClick={() => handleGenerateInvoice('save')}
                    disabled={submitting || cart.length === 0}
                  >
                    <Save className="w-3.5 h-3.5" />
                    Save Bill
                  </Button>
                  <Button
                    type="button"
                    className="w-full"
                    onClick={() => handleGenerateInvoice('pdf')}
                    disabled={submitting || cart.length === 0}
                  >
                    <Download className="w-3.5 h-3.5" />
                    Save &amp; PDF
                  </Button>
                </div>
              </div>
            </div>
          </Panel>
        </div>
      ) : (
        <Panel
          title="Hardware & Material Sales History"
          subtitle="Download PDF bills, send bills directly to customer WhatsApp, or record due payments."
        >
          <DataTable
            data={sales}
            columns={historyCols}
            searchPlaceholder="Search by bill no, customer, phone, status..."
            emptyTitle="No hardware sales yet"
            emptyDescription="Add products in Quick Counter Billing to create and send a bill."
          />
        </Panel>
      )}
      </div>

      {/* Send Bill PDF & Message on WhatsApp Modal */}
      <Modal
        open={Boolean(whatsappSale)}
        onClose={() => setWhatsappSale(null)}
        title={`Send Bill on WhatsApp · ${String(whatsappSale?.invoice_no || '')}`}
        subtitle="Includes a short professional message and a direct PDF bill link for your customer."
        maxWidth="max-w-lg"
      >
        {whatsappSale && (
          <div className="space-y-3.5">
            {!activePublicBillOrigin ? (
              <div className="rounded-lg border border-amber-200 bg-amber-50/90 p-3 space-y-2">
                <p className="text-xs font-semibold text-amber-950">
                  AI Studio preview links are blocked so customers never see an AI Studio sign-in popup
                </p>
                <p className="text-[11px] text-amber-900 leading-relaxed">
                  Paste your live public website URL (e.g. your Vercel link) once below to include a direct 1-tap PDF download link in WhatsApp — or tap <strong>Attach PDF File</strong> below to send the PDF directly.
                </p>
                <div className="flex flex-col sm:flex-row gap-2">
                  <Input
                    value={liveUrlDraft}
                    onChange={(e) => setLiveUrlDraft(e.target.value)}
                    placeholder="https://your-app.vercel.app"
                    className="bg-white text-xs min-h-[36px] py-1.5"
                  />
                  <Button
                    type="button"
                    size="sm"
                    onClick={handleSavePublicBillUrl}
                    disabled={savingLiveUrl || !liveUrlDraft.trim()}
                    className="shrink-0"
                  >
                    {savingLiveUrl ? 'Saving...' : 'Save Live URL'}
                  </Button>
                </div>
              </div>
            ) : (
              <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-[11px] text-emerald-900 flex items-center justify-between gap-2">
                <span>
                  Direct no-login PDF download link ready via{' '}
                  <strong className="font-num">{activePublicBillOrigin.replace(/^https?:\/\//, '')}</strong>
                </span>
                {Boolean(buildPublicBillPdfUrl(whatsappSale, settings)) && (
                  <a
                    href={buildPublicBillPdfUrl(whatsappSale, settings)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-semibold underline text-[#15803D] shrink-0"
                  >
                    Test Download
                  </a>
                )}
              </div>
            )}

            <div>
              <FieldLabel>Customer WhatsApp Number (10-digit Indian number auto-adds +91)</FieldLabel>
              <Input
                value={waPhone}
                onChange={(e) => setWaPhone(e.target.value)}
                placeholder="e.g., 9876543210 (leave blank to pick contact in WhatsApp)"
                className="font-num"
              />
            </div>

            <div>
              <FieldLabel>Customer Message (Editable)</FieldLabel>
              <textarea
                rows={8}
                value={waMessage}
                onChange={(e) => setWaMessage(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-slate-50/60 px-3 py-2 text-xs font-sans leading-relaxed text-slate-800 focus:border-[#15803D] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#15803D]/15"
              />
            </div>

            <div className="space-y-2 pt-1">
              <a
                href={buildWhatsAppUrl(waPhone, waMessage)}
                target="_blank"
                rel="noopener noreferrer"
                className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-[#15803D] hover:bg-[#166534] text-white font-medium text-sm px-4 py-2.5 min-h-[42px] transition-colors"
              >
                <MessageCircle className="w-4 h-4" />
                Open Customer Chat in WhatsApp
              </a>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <Button type="button" variant="primary" className="w-full" onClick={handleSharePdfOnMobile}>
                  <Share2 className="w-3.5 h-3.5" />
                  Attach PDF File
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  className="w-full"
                  onClick={() => {
                    downloadHardwareInvoicePdf(whatsappSale, settings);
                    onNotify('Compact PDF bill downloaded.');
                  }}
                >
                  <Download className="w-3.5 h-3.5" />
                  Download PDF
                </Button>
                <Button type="button" variant="secondary" className="w-full" onClick={handleCopyWhatsAppText}>
                  {waCopied ? <Check className="w-3.5 h-3.5 text-[#15803D]" /> : <Copy className="w-3.5 h-3.5" />}
                  {waCopied ? 'Copied' : 'Copy Message'}
                </Button>
              </div>
              <p className="text-[11px] text-slate-500">
                {activePublicBillOrigin
                  ? 'Tapping the Download Bill (PDF) link in WhatsApp downloads the PDF directly to the customer’s phone with no login required.'
                  : 'Tap Attach PDF File on mobile (or Download PDF on desktop) to send the actual PDF file directly in WhatsApp.'}
              </p>
            </div>
          </div>
        )}
      </Modal>

      {/* Collect Partial/Credit Payment Modal */}
      <Modal
        open={Boolean(paySale)}
        onClose={() => setPaySale(null)}
        title={`Record Payment · ${String(paySale?.invoice_no || '')}`}
        maxWidth="max-w-md"
      >
        <form onSubmit={handleCollectDue} className="space-y-3.5">
          <div>
            <FieldLabel required>Amount Received (₹)</FieldLabel>
            <Input type="number" step="0.01" min="0.01" value={payAmt} onChange={(e) => setPayAmt(e.target.value)} required />
          </div>
          <div>
            <FieldLabel required>Payment Method</FieldLabel>
            <Select value={payMethod} onChange={(e) => setPayMethod(e.target.value)}>
              {(settings.paymentMethods || ['Cash', 'UPI', 'Bank Transfer', 'Cheque']).map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <FieldLabel>Reference No.</FieldLabel>
            <Input value={payRef} onChange={(e) => setPayRef(e.target.value)} />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setPaySale(null)}>
              Cancel
            </Button>
            <Button type="submit" disabled={submitting}>
              {submitting ? 'Saving...' : 'Save Payment'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Product Return Modal (Partial or Full Return) */}
      <Modal
        open={Boolean(returnSale)}
        onClose={() => setReturnSale(null)}
        title={`Return Products · ${String(returnSale?.invoice_no || '')}`}
        subtitle="Select the product(s) and quantities returned. Bill total and collections will adjust automatically."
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
        title="Cancel Hardware Bill?"
        message={`This will mark ${String(cancelSale?.invoice_no || '')} as Cancelled and remove linked payment cash flows.`}
        confirmLabel="Cancel Bill"
        danger
        loading={submitting}
        onCancel={() => setCancelSale(null)}
        onConfirm={handleConfirmCancel}
      />

      <ConfirmDialog
        open={Boolean(deleteSale)}
        title="Delete Hardware Sale Permanently?"
        message={`Delete ${String(deleteSale?.invoice_no || '')} permanently? This removes all linked payments and cash flows from Dashboard, Income, and Reports.`}
        confirmLabel="Delete Sale"
        danger
        loading={submitting}
        onCancel={() => setDeleteSale(null)}
        onConfirm={handleConfirmDelete}
      />
    </div>
  );
}
