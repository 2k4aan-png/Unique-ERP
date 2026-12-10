import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  CalendarCheck,
  CreditCard,
  History,
  Pencil,
  Plus,
  Trash2,
  UserPlus,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { BusinessSettings, formatDateDDMMYYYY, formatINR, todayISO } from '../../shared/types';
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
import { MinimalLoader } from '../components/ui/MinimalLoader';

interface PayrollWorker {
  id: string;
  employee_code: string;
  name: string;
  mobile: string;
  work_type: string;
  payment_type: string;
  assigned_rate: string;
  notes: string;
  total_earned: number;
  total_paid: number;
  balance_due: number;
  work_count: number;
  payout_count: number;
}

interface SqftLine {
  product_name: string;
  sqft: number;
  rate: number;
  amount: number;
}

interface PayrollWorkEntry {
  id: string;
  employee_id: string;
  project_id: string;
  work_date: string;
  description: string;
  amount_num: number;
  sqft_num: number;
  rate_num: number;
  entry_type: 'SQFT' | 'DAY' | 'LUMPSUM' | 'OPENING';
  site_name: string;
  lines: SqftLine[];
  days: number;
  daily_rate: number;
  note: string;
  created_at: string;
}

interface PayrollPayout {
  id: string;
  payroll_no: string;
  employee_id: string;
  employee_name: string;
  payment_date: string;
  payment_method: string;
  amount_num: number;
  notes: string;
  created_at: string;
}

interface ProjectOption {
  id: string;
  project_ref: string;
  title: string;
  customer_name: string;
  area: string;
}

interface WorkerLedgerRow {
  id: string;
  kind: 'work' | 'payout';
  date: string;
  createdAt: string;
  title: string;
  entryType?: 'SQFT' | 'DAY' | 'LUMPSUM' | 'OPENING';
  lines?: SqftLine[];
  subDetail: string;
  earned: number;
  paid: number;
  runningBalance: number;
  rawWork?: PayrollWorkEntry;
  rawPayout?: PayrollPayout;
}

interface SqftLineDraft {
  product_name: string;
  sqft: string;
  rate: string;
}

function monthStartISO(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
}

export function PayrollModule({
  settings,
  onNotify,
}: {
  settings: BusinessSettings;
  onNotify: (msg: string, tone?: 'info' | 'error') => void;
}) {
  const [workers, setWorkers] = useState<PayrollWorker[]>([]);
  const [workEntries, setWorkEntries] = useState<PayrollWorkEntry[]>([]);
  const [payouts, setPayouts] = useState<PayrollPayout[]>([]);
  const [projects, setProjects] = useState<ProjectOption[]>([]);
  const [initialLoading, setInitialLoading] = useState(true);
  const [selectedWorkerId, setSelectedWorkerId] = useState<string>('');
  const [submitting, setSubmitting] = useState(false);

  // Add / Edit Team Head / Worker modal
  const [showWorkerModal, setShowWorkerModal] = useState(false);
  const [editingWorkerId, setEditingWorkerId] = useState('');
  const [workerForm, setWorkerForm] = useState({
    name: '',
    mobile: '',
    work_type: 'Team Head',
    payment_type: 'Piecework' as 'Piecework' | 'Daily Wages' | 'Fixed Salary',
    assigned_rate: '',
    opening_balance: '',
    notes: '',
  });

  // Add / Edit Work Entry modal (SQFT | DAY | LUMPSUM)
  const [showWorkModal, setShowWorkModal] = useState(false);
  const [editingWorkId, setEditingWorkId] = useState('');
  const [workMode, setWorkMode] = useState<'SQFT' | 'DAY' | 'LUMPSUM'>('SQFT');
  const [workForm, setWorkForm] = useState({
    employee_id: '',
    project_id: '',
    work_date: todayISO(),
    site_name: '',
    description: '',
    days: '',
    daily_rate: '',
    amount: '',
    note: '',
  });
  const [sqftLines, setSqftLines] = useState<SqftLineDraft[]>([
    { product_name: '', sqft: '', rate: '' },
  ]);

  // Attendance pull helper inside By Day mode
  const [attFrom, setAttFrom] = useState(monthStartISO());
  const [attTo, setAttTo] = useState(todayISO());
  const [pullingAtt, setPullingAtt] = useState(false);
  const [attSummaryNote, setAttSummaryNote] = useState('');

  // Brought Forward Balance modal
  const [showOpeningModal, setShowOpeningModal] = useState(false);
  const [openingForm, setOpeningForm] = useState({
    employee_id: '',
    work_date: todayISO(),
    amount: '',
    note: 'Brought forward from physical book',
  });

  // Record / Edit Payout modal
  const [showPayModal, setShowPayModal] = useState(false);
  const [editingPayId, setEditingPayId] = useState('');
  const [payForm, setPayForm] = useState({
    employee_id: '',
    payment_date: todayISO(),
    amount: '',
    payment_method: 'Cash',
    notes: '',
  });

  const [pendingDelete, setPendingDelete] = useState<{
    kind: 'work' | 'payout';
    id: string;
    label: string;
  } | null>(null);

  const loadAll = async () => {
    try {
      const res = await apiRequest<{
        workers: PayrollWorker[];
        workEntries: PayrollWorkEntry[];
        payouts: PayrollPayout[];
        projects: ProjectOption[];
      }>('/api/payroll-book');
      setWorkers(res.workers || []);
      setWorkEntries(res.workEntries || []);
      setPayouts(res.payouts || []);
      setProjects(res.projects || []);
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setInitialLoading(false);
    }
  };

  useEffect(() => {
    loadAll();
  }, []);

  const selectedWorker = useMemo(
    () => workers.find((w) => w.id === selectedWorkerId) || null,
    [workers, selectedWorkerId]
  );

  const payTargetWorker = useMemo(
    () => workers.find((w) => w.id === payForm.employee_id) || null,
    [workers, payForm.employee_id]
  );

  // Build chronological running ledger for the selected Team Head / Worker
  const workerLedger = useMemo<WorkerLedgerRow[]>(() => {
    if (!selectedWorkerId) return [];
    const wItems: WorkerLedgerRow[] = workEntries
      .filter((w) => w.employee_id === selectedWorkerId)
      .map((w) => {
        let title = w.description || 'Work entry';
        let subDetail = w.note || '';
        if (w.entry_type === 'SQFT') {
          title = w.site_name ? `${w.site_name} · Sq.Ft. Work` : 'Window / Fabrication Work (Sq.Ft.)';
        } else if (w.entry_type === 'DAY') {
          title = w.site_name ? `${w.site_name} · Daily Wage` : 'Daily Wage Work';
          const ratePart = `${w.days} day${w.days === 1 ? '' : 's'} × ${formatINR(w.daily_rate)}/day`;
          subDetail = [ratePart, w.note].filter(Boolean).join(' · ');
        } else if (w.entry_type === 'LUMPSUM') {
          title = w.site_name ? `${w.site_name} · Lumpsum` : w.description || 'Lumpsum Contract';
          subDetail = [w.site_name && w.description ? w.description : '', w.note].filter(Boolean).join(' · ');
        } else {
          title = 'Brought Forward Balance';
          subDetail = w.note || '';
        }
        return {
          id: w.id,
          kind: 'work',
          date: w.work_date || (w.created_at || '').slice(0, 10),
          createdAt: w.created_at || '',
          title,
          entryType: w.entry_type,
          lines: w.lines,
          subDetail,
          earned: w.amount_num,
          paid: 0,
          runningBalance: 0,
          rawWork: w,
        };
      });

    const pItems: WorkerLedgerRow[] = payouts
      .filter((p) => p.employee_id === selectedWorkerId)
      .map((p) => ({
        id: p.id,
        kind: 'payout',
        date: p.payment_date || (p.created_at || '').slice(0, 10),
        createdAt: p.created_at || '',
        title: `Paid via ${p.payment_method || 'Cash'}`,
        subDetail: [p.payroll_no, p.notes].filter(Boolean).join(' · '),
        earned: 0,
        paid: p.amount_num,
        runningBalance: 0,
        rawPayout: p,
      }));

    // Oldest to newest; Work entries before Payments on the same date so balance deducts cleanly
    const combined = [...wItems, ...pItems].sort((a, b) => {
      const dateCmp = (a.date || '').localeCompare(b.date || '');
      if (dateCmp !== 0) return dateCmp;
      if (a.kind !== b.kind) return a.kind === 'work' ? -1 : 1;
      return (a.createdAt || '').localeCompare(b.createdAt || '');
    });

    let running = 0;
    return combined.map((row) => {
      running = Number((running + row.earned - row.paid).toFixed(2));
      return { ...row, runningBalance: running };
    });
  }, [selectedWorkerId, workEntries, payouts]);

  const totalEarnedAll = workers.reduce((s, w) => s + w.total_earned, 0);
  const totalPaidAll = workers.reduce((s, w) => s + w.total_paid, 0);
  const totalBalanceAll = workers.reduce((s, w) => s + w.balance_due, 0);

  const sqftComputedTotal = sqftLines.reduce(
    (s, ln) => s + (Number(ln.sqft) || 0) * (Number(ln.rate) || 0),
    0
  );
  const sqftTotalArea = sqftLines.reduce((s, ln) => s + (Number(ln.sqft) || 0), 0);
  const dayComputedTotal = (Number(workForm.days) || 0) * (Number(workForm.daily_rate) || 0);

  const openAddWorkerModal = () => {
    setEditingWorkerId('');
    setWorkerForm({
      name: '',
      mobile: '',
      work_type: 'Team Head',
      payment_type: 'Piecework',
      assigned_rate: '',
      opening_balance: '',
      notes: '',
    });
    setShowWorkerModal(true);
  };

  const openEditWorkerModal = (w: PayrollWorker) => {
    setEditingWorkerId(w.id);
    setWorkerForm({
      name: w.name || '',
      mobile: w.mobile || '',
      work_type: w.work_type || 'Team Head',
      payment_type:
        w.payment_type === 'Daily Wages' || w.payment_type === 'Fixed Salary'
          ? w.payment_type
          : 'Piecework',
      assigned_rate: w.assigned_rate || '',
      opening_balance: '',
      notes: w.notes || '',
    });
    setShowWorkerModal(true);
  };

  const openAddWorkModal = (defaultEmpId = '') => {
    const empId = defaultEmpId || selectedWorkerId || workers[0]?.id || '';
    const emp = workers.find((w) => w.id === empId);
    const initialMode: 'SQFT' | 'DAY' | 'LUMPSUM' =
      emp?.payment_type === 'Daily Wages' ? 'DAY' : 'SQFT';
    setEditingWorkId('');
    setWorkMode(initialMode);
    setAttSummaryNote('');
    setWorkForm({
      employee_id: empId,
      project_id: '',
      work_date: todayISO(),
      site_name: '',
      description: '',
      days: '',
      daily_rate: emp && emp.payment_type === 'Daily Wages' && Number(emp.assigned_rate) > 0 ? emp.assigned_rate : '',
      amount: '',
      note: '',
    });
    setSqftLines([
      {
        product_name: '',
        sqft: '',
        rate: emp && emp.payment_type === 'Piecework' && Number(emp.assigned_rate) > 0 ? emp.assigned_rate : '',
      },
    ]);
    setShowWorkModal(true);
  };

  const openEditWorkModal = (entry: PayrollWorkEntry) => {
    if (entry.entry_type === 'OPENING') {
      setOpeningForm({
        employee_id: entry.employee_id,
        work_date: entry.work_date || todayISO(),
        amount: String(entry.amount_num || ''),
        note: entry.note || '',
      });
      setEditingWorkId(entry.id);
      setShowOpeningModal(true);
      return;
    }
    setEditingWorkId(entry.id);
    setWorkMode(entry.entry_type);
    setAttSummaryNote('');
    setWorkForm({
      employee_id: entry.employee_id,
      project_id: entry.project_id || '',
      work_date: entry.work_date || todayISO(),
      site_name: entry.site_name || '',
      description: entry.description || '',
      days: entry.days ? String(entry.days) : '',
      daily_rate: entry.daily_rate ? String(entry.daily_rate) : '',
      amount: entry.entry_type === 'LUMPSUM' ? String(entry.amount_num || '') : '',
      note: entry.note || '',
    });
    setSqftLines(
      entry.lines && entry.lines.length > 0
        ? entry.lines.map((l) => ({
            product_name: l.product_name,
            sqft: String(l.sqft),
            rate: String(l.rate),
          }))
        : [{ product_name: entry.description || '', sqft: String(entry.sqft_num || ''), rate: String(entry.rate_num || '') }]
    );
    setShowWorkModal(true);
  };

  const openAddPayoutModal = (defaultEmpId = '') => {
    setEditingPayId('');
    setPayForm({
      employee_id: defaultEmpId || selectedWorkerId || workers[0]?.id || '',
      payment_date: todayISO(),
      amount: '',
      payment_method: settings.paymentMethods[0] || 'Cash',
      notes: '',
    });
    setShowPayModal(true);
  };

  const openEditPayoutModal = (pay: PayrollPayout) => {
    setEditingPayId(pay.id);
    setPayForm({
      employee_id: pay.employee_id,
      payment_date: pay.payment_date || todayISO(),
      amount: String(pay.amount_num || ''),
      payment_method: pay.payment_method || 'Cash',
      notes: pay.notes || '',
    });
    setShowPayModal(true);
  };

  const handlePullAttendanceDays = async () => {
    if (!workForm.employee_id) {
      onNotify('Select a worker first.', 'error');
      return;
    }
    setPullingAtt(true);
    try {
      const res = await apiRequest<{
        presentDays: number;
        halfDays: number;
        absentDays: number;
        payableDays: number;
      }>(
        `/api/payroll-book/attendance-days?employee_id=${encodeURIComponent(workForm.employee_id)}&from=${encodeURIComponent(attFrom)}&to=${encodeURIComponent(attTo)}`
      );
      setWorkForm((prev) => ({ ...prev, days: String(res.payableDays || '') }));
      setAttSummaryNote(
        `${res.presentDays} present, ${res.halfDays} half-day → ${res.payableDays} payable day${res.payableDays === 1 ? '' : 's'}`
      );
      if (res.payableDays === 0) {
        onNotify('No attendance marked for this worker in the chosen dates.', 'info');
      }
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setPullingAtt(false);
    }
  };

  const handleSaveWorker = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      if (editingWorkerId) {
        await apiRequest(`/api/employees/${editingWorkerId}`, {
          method: 'PUT',
          body: {
            name: workerForm.name,
            mobile: workerForm.mobile,
            work_type: workerForm.work_type,
            payment_type: workerForm.payment_type,
            assigned_rate: Number(workerForm.assigned_rate) || 0,
            notes: workerForm.notes,
          },
        });
        onNotify('Worker details updated.');
      } else {
        await apiRequest('/api/payroll-book/workers', {
          method: 'POST',
          body: {
            name: workerForm.name,
            mobile: workerForm.mobile,
            work_type: workerForm.work_type,
            payment_type: workerForm.payment_type,
            assigned_rate: Number(workerForm.assigned_rate) || 0,
            opening_balance: Number(workerForm.opening_balance) || 0,
            notes: workerForm.notes,
          },
        });
        onNotify(`Added ${workerForm.name} to Payroll.`);
      }
      setShowWorkerModal(false);
      setEditingWorkerId('');
      await loadAll();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSaveWork = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!workForm.employee_id) {
      onNotify('Please select a Team Head or Worker.', 'error');
      return;
    }

    const payload: Record<string, unknown> = {
      employee_id: workForm.employee_id,
      project_id: workForm.project_id,
      work_date: workForm.work_date,
      entry_type: workMode,
      site_name: workForm.site_name,
      note: workForm.note,
    };

    if (workMode === 'SQFT') {
      const validLines = sqftLines
        .map((ln) => ({
          product_name: ln.product_name.trim(),
          sqft: Number(ln.sqft) || 0,
          rate: Number(ln.rate) || 0,
        }))
        .filter((ln) => ln.product_name && ln.sqft > 0);
      if (validLines.length === 0) {
        onNotify('Add at least one window/product with Sq.Ft. and rate.', 'error');
        return;
      }
      payload.lines = validLines;
    } else if (workMode === 'DAY') {
      if ((Number(workForm.days) || 0) <= 0 || (Number(workForm.daily_rate) || 0) <= 0) {
        onNotify('Enter valid days worked and daily rate.', 'error');
        return;
      }
      payload.days = Number(workForm.days);
      payload.daily_rate = Number(workForm.daily_rate);
    } else {
      if ((Number(workForm.amount) || 0) <= 0) {
        onNotify('Enter a valid lumpsum amount.', 'error');
        return;
      }
      payload.description = workForm.description;
      payload.amount = Number(workForm.amount);
    }

    setSubmitting(true);
    try {
      if (editingWorkId) {
        await apiRequest(`/api/payroll-book/work/${editingWorkId}`, { method: 'PUT', body: payload });
        onNotify('Work entry updated.');
      } else {
        await apiRequest('/api/payroll-book/work', { method: 'POST', body: payload });
        onNotify('Work entry added to worker ledger.');
      }
      setShowWorkModal(false);
      setEditingWorkId('');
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
    if (!openingForm.employee_id || amt <= 0) {
      onNotify('Enter a valid brought-forward amount.', 'error');
      return;
    }
    setSubmitting(true);
    try {
      const body = {
        employee_id: openingForm.employee_id,
        work_date: openingForm.work_date,
        entry_type: 'OPENING',
        description: 'Brought Forward Balance',
        amount: amt,
        note: openingForm.note,
      };
      if (editingWorkId) {
        await apiRequest(`/api/payroll-book/work/${editingWorkId}`, { method: 'PUT', body });
        onNotify('Brought forward balance updated.');
      } else {
        await apiRequest('/api/payroll-book/work', { method: 'POST', body });
        onNotify('Brought forward balance added.');
      }
      setShowOpeningModal(false);
      setEditingWorkId('');
      await loadAll();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSavePayout = async (e: React.FormEvent) => {
    e.preventDefault();
    const amt = Number(payForm.amount) || 0;
    if (!payForm.employee_id || amt <= 0) {
      onNotify('Enter a valid payment amount.', 'error');
      return;
    }
    setSubmitting(true);
    try {
      if (editingPayId) {
        await apiRequest(`/api/payroll-book/payouts/${editingPayId}`, {
          method: 'PUT',
          body: {
            payment_date: payForm.payment_date,
            amount: amt,
            payment_method: payForm.payment_method,
            notes: payForm.notes,
          },
        });
        onNotify('Payment updated (Operating Expense synced).');
      } else {
        await apiRequest('/api/payroll-book/payouts', {
          method: 'POST',
          body: {
            employee_id: payForm.employee_id,
            payment_date: payForm.payment_date,
            amount: amt,
            payment_method: payForm.payment_method,
            notes: payForm.notes,
          },
        });
        onNotify('Payment deducted & logged in Operating Expenses.');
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
      if (pendingDelete.kind === 'work') {
        await apiRequest(`/api/payroll-book/work/${pendingDelete.id}`, { method: 'DELETE' });
        onNotify('Work entry removed.');
      } else {
        await apiRequest(`/api/payroll-book/payouts/${pendingDelete.id}`, { method: 'DELETE' });
        onNotify('Payment & linked Operating Expense removed.');
      }
      setPendingDelete(null);
      await loadAll();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const workerCols: ColumnDef<PayrollWorker>[] = [
    {
      header: 'Team Head / Worker',
      accessorKey: 'name',
      cell: ({ row }) => (
        <button
          type="button"
          onClick={() => setSelectedWorkerId(row.original.id)}
          className="text-left group cursor-pointer"
        >
          <p className="font-semibold text-slate-900 group-hover:text-blue-700 group-hover:underline">
            {row.original.name}
          </p>
          <p className="text-xs text-slate-500">
            {[row.original.work_type || 'Staff', row.original.mobile].filter(Boolean).join(' · ')}
          </p>
        </button>
      ),
    },
    {
      header: 'Total Earned',
      accessorKey: 'total_earned',
      cell: ({ getValue }) => <span className="font-num">{formatINR(Number(getValue() || 0))}</span>,
    },
    {
      header: 'Total Paid',
      accessorKey: 'total_paid',
      cell: ({ getValue }) => <span className="font-num text-emerald-700">{formatINR(Number(getValue() || 0))}</span>,
    },
    {
      header: 'Balance Left',
      accessorKey: 'balance_due',
      cell: ({ getValue }) => {
        const due = Number(getValue() || 0);
        return (
          <span
            className={`font-num font-bold ${
              due > 0 ? 'text-amber-700' : due < 0 ? 'text-blue-700' : 'text-emerald-700'
            }`}
          >
            {due < 0 ? `Adv ${formatINR(Math.abs(due))}` : formatINR(due)}
          </span>
        );
      },
    },
    {
      header: 'Actions',
      id: 'actions',
      cell: ({ row }) => (
        <div className="flex items-center gap-1.5">
          <Button size="sm" variant="secondary" onClick={() => setSelectedWorkerId(row.original.id)}>
            <BookOpen className="w-3.5 h-3.5" />
            Ledger
          </Button>
          <Button size="sm" variant="secondary" onClick={() => openAddWorkModal(row.original.id)}>
            <Plus className="w-3.5 h-3.5" />
            Work
          </Button>
          <Button size="sm" onClick={() => openAddPayoutModal(row.original.id)}>
            <CreditCard className="w-3.5 h-3.5" />
            Pay
          </Button>
        </div>
      ),
    },
  ];

  if (initialLoading) {
    return <MinimalLoader label="Loading payroll book..." />;
  }

  return (
    <div className="space-y-5">
      {selectedWorker ? (
        /* ---------- WORKER RUNNING LEDGER BOOK VIEW ---------- */
        <div key={selectedWorker.id} className="space-y-4 sm:space-y-5 animate-tab-enter">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white border border-slate-200 rounded-xl p-4 sm:px-5">
            <div className="flex items-start sm:items-center gap-3 min-w-0">
              <Button variant="secondary" size="sm" onClick={() => setSelectedWorkerId('')}>
                <ArrowLeft className="w-4 h-4" />
                Back
              </Button>
              <div className="min-w-0">
                <h2 className="text-base font-bold text-slate-900 truncate">{selectedWorker.name}</h2>
                <p className="text-xs text-slate-500 truncate">
                  {[
                    selectedWorker.work_type || 'Staff',
                    selectedWorker.mobile,
                    Number(selectedWorker.assigned_rate || 0) > 0
                      ? `Default rate: ${formatINR(selectedWorker.assigned_rate)}`
                      : '',
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <Button variant="secondary" size="sm" onClick={() => openEditWorkerModal(selectedWorker)}>
                <Pencil className="w-3.5 h-3.5" />
                Edit
              </Button>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  setEditingWorkId('');
                  setOpeningForm({
                    employee_id: selectedWorker.id,
                    work_date: todayISO(),
                    amount: '',
                    note: 'Brought forward from physical book',
                  });
                  setShowOpeningModal(true);
                }}
              >
                <History className="w-3.5 h-3.5" />
                Brought Forward
              </Button>
              <Button variant="secondary" size="sm" onClick={() => openAddWorkModal(selectedWorker.id)}>
                <Plus className="w-3.5 h-3.5" />
                Add Work
              </Button>
              <Button size="sm" onClick={() => openAddPayoutModal(selectedWorker.id)}>
                <CreditCard className="w-3.5 h-3.5" />
                Record Payment
              </Button>
            </div>
          </div>

          {/* 3-Card Worker Balance Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <p className="text-xs text-slate-500">Total Work Earned</p>
              <p className="text-lg font-bold font-num text-slate-900 mt-1">
                {formatINR(selectedWorker.total_earned)}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <p className="text-xs text-slate-500">Total Paid</p>
              <p className="text-lg font-bold font-num text-emerald-700 mt-1">
                {formatINR(selectedWorker.total_paid)}
              </p>
            </div>
            <div className="bg-white border border-slate-900/20 rounded-xl p-4">
              <p className="text-xs text-slate-600 font-medium">
                {selectedWorker.balance_due < 0 ? 'Advance Paid (Extra)' : 'Balance Left to Pay'}
              </p>
              <p
                className={`text-lg font-bold font-num mt-1 ${
                  selectedWorker.balance_due > 0
                    ? 'text-amber-700'
                    : selectedWorker.balance_due < 0
                    ? 'text-blue-700'
                    : 'text-emerald-700'
                }`}
              >
                {formatINR(Math.abs(selectedWorker.balance_due))}
              </p>
            </div>
          </div>

          {/* Book-Style Running Ledger Table */}
          <Panel
            title="Running Account Ledger"
            subtitle="Site work entries add to the balance and cash/UPI payouts deduct line by line."
          >
            {workerLedger.length === 0 ? (
              <div className="border border-dashed border-slate-300 rounded-lg py-10 px-4 text-center space-y-2 bg-slate-50/50">
                <p className="text-sm font-semibold text-slate-800">No work or payment entries yet</p>
                <p className="text-xs text-slate-500 max-w-md mx-auto">
                  Log site work by Sq.Ft., Daily Wage, or Lumpsum—or add a Brought Forward balance from your paper book.
                </p>
                <div className="flex flex-wrap justify-center gap-2 pt-2">
                  <Button variant="secondary" size="sm" onClick={() => openAddWorkModal(selectedWorker.id)}>
                    Add First Work Entry
                  </Button>
                  <Button size="sm" onClick={() => openAddPayoutModal(selectedWorker.id)}>
                    Record Payment
                  </Button>
                </div>
              </div>
            ) : (
              <div className="overflow-x-auto border border-slate-200 rounded-lg">
                <table className="w-full text-left text-xs sm:text-sm border-collapse">
                  <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                    <tr>
                      <th className="px-3.5 py-2.5 font-semibold whitespace-nowrap">Date</th>
                      <th className="px-3.5 py-2.5 font-semibold">Site / Work Breakdown or Payment</th>
                      <th className="px-3.5 py-2.5 font-semibold text-right whitespace-nowrap">Earned (+)</th>
                      <th className="px-3.5 py-2.5 font-semibold text-right whitespace-nowrap">Paid (−)</th>
                      <th className="px-3.5 py-2.5 font-semibold text-right whitespace-nowrap">Balance</th>
                      <th className="px-3.5 py-2.5 font-semibold text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 bg-white">
                    {workerLedger.map((row) => (
                      <tr key={`${row.kind}_${row.id}`} className="hover:bg-slate-50/80">
                        <td className="px-3.5 py-3 font-num text-xs text-slate-600 whitespace-nowrap align-top">
                          {formatDateDDMMYYYY(row.date)}
                        </td>
                        <td className="px-3.5 py-3 align-top">
                          <p className="font-medium text-slate-900">{row.title}</p>
                          {row.entryType === 'SQFT' && row.lines && row.lines.length > 0 && (
                            <div className="mt-1 space-y-0.5 text-xs text-slate-600">
                              {row.lines.map((ln, idx) => (
                                <p key={idx} className="font-num">
                                  {ln.product_name} · {ln.sqft} sq.ft × {formatINR(ln.rate)} = {formatINR(ln.amount)}
                                </p>
                              ))}
                            </div>
                          )}
                          {row.subDetail && <p className="text-xs text-slate-500 mt-0.5">{row.subDetail}</p>}
                        </td>
                        <td className="px-3.5 py-3 text-right font-num whitespace-nowrap align-top">
                          {row.earned > 0 ? (
                            <span className="font-semibold text-slate-900">+ {formatINR(row.earned)}</span>
                          ) : (
                            <span className="text-slate-300">—</span>
                          )}
                        </td>
                        <td className="px-3.5 py-3 text-right font-num whitespace-nowrap align-top">
                          {row.paid > 0 ? (
                            <span className="font-semibold text-emerald-700">− {formatINR(row.paid)}</span>
                          ) : (
                            <span className="text-slate-300">—</span>
                          )}
                        </td>
                        <td className="px-3.5 py-3 text-right font-num font-bold whitespace-nowrap align-top">
                          <span
                            className={
                              row.runningBalance > 0
                                ? 'text-amber-700'
                                : row.runningBalance < 0
                                ? 'text-blue-700'
                                : 'text-emerald-700'
                            }
                          >
                            {row.runningBalance < 0
                              ? `Adv ${formatINR(Math.abs(row.runningBalance))}`
                              : formatINR(row.runningBalance)}
                          </span>
                        </td>
                        <td className="px-3.5 py-3 text-right whitespace-nowrap align-top">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() =>
                                row.kind === 'work' && row.rawWork
                                  ? openEditWorkModal(row.rawWork)
                                  : row.rawPayout && openEditPayoutModal(row.rawPayout)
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
                                  kind: row.kind,
                                  id: row.id,
                                  label: row.title,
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
            )}
          </Panel>
        </div>
      ) : (
        /* ---------- PAYROLL OVERVIEW DIRECTORY ---------- */
        <>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <p className="text-xs text-slate-500">Total Work Earned</p>
              <p className="text-lg font-bold font-num text-slate-900 mt-1">{formatINR(totalEarnedAll)}</p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <p className="text-xs text-slate-500">Total Paid Out</p>
              <p className="text-lg font-bold font-num text-emerald-700 mt-1">{formatINR(totalPaidAll)}</p>
            </div>
            <div className="bg-white border border-slate-900/20 rounded-xl p-4">
              <p className="text-xs text-slate-600 font-medium">Total Balance Left to Pay</p>
              <p className={`text-lg font-bold font-num mt-1 ${totalBalanceAll > 0 ? 'text-amber-700' : 'text-emerald-700'}`}>
                {formatINR(Math.max(0, totalBalanceAll))}
              </p>
            </div>
          </div>

          <Panel
            title="Team Heads & Staff Payroll Ledger"
            subtitle="Includes staff from Attendance plus custom Team Heads. Click any name to view their running ledger book."
            action={
              <div className="flex flex-wrap items-center gap-2">
                <Button variant="secondary" size="sm" onClick={openAddWorkerModal}>
                  <UserPlus className="w-3.5 h-3.5" />
                  Add Team Head
                </Button>
                <Button variant="secondary" size="sm" onClick={() => openAddWorkModal()}>
                  <Plus className="w-3.5 h-3.5" />
                  Add Work
                </Button>
                <Button size="sm" onClick={() => openAddPayoutModal()}>
                  <CreditCard className="w-3.5 h-3.5" />
                  Record Payment
                </Button>
              </div>
            }
          >
            <DataTable
              data={workers}
              columns={workerCols}
              searchPlaceholder="Search by worker or team head name..."
              emptyTitle="No workers or team heads yet"
              emptyDescription="Add a Team Head or staff member to start calculating Sq.Ft., Daily, or Lumpsum work and tracking payments."
              emptyAction={
                <Button size="sm" onClick={openAddWorkerModal}>
                  Add Team Head
                </Button>
              }
            />
          </Panel>
        </>
      )}

      {/* Add / Edit Team Head or Worker Modal */}
      <Modal
        open={showWorkerModal}
        onClose={() => {
          setShowWorkerModal(false);
          setEditingWorkerId('');
        }}
        title={editingWorkerId ? 'Edit Worker / Team Head' : 'Add Team Head / Worker'}
        subtitle="Add a contractor team leader or staff member to track their site work and payouts."
        maxWidth="max-w-lg"
      >
        <form onSubmit={handleSaveWorker} className="space-y-3.5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <FieldLabel required>Name</FieldLabel>
              <Input
                value={workerForm.name}
                onChange={(e) => setWorkerForm({ ...workerForm, name: e.target.value })}
                placeholder="e.g., Imran (Fabrication Head)"
                required
              />
            </div>
            <div>
              <FieldLabel>Mobile</FieldLabel>
              <Input
                value={workerForm.mobile}
                onChange={(e) => setWorkerForm({ ...workerForm, mobile: e.target.value })}
                placeholder="10-digit mobile"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <FieldLabel>Role / Team</FieldLabel>
              <Input
                value={workerForm.work_type}
                onChange={(e) => setWorkerForm({ ...workerForm, work_type: e.target.value })}
                placeholder="Team Head / Fitter"
              />
            </div>
            <div>
              <FieldLabel>Usual Pay Basis</FieldLabel>
              <Select
                value={workerForm.payment_type}
                onChange={(e) =>
                  setWorkerForm({
                    ...workerForm,
                    payment_type: e.target.value as 'Piecework' | 'Daily Wages' | 'Fixed Salary',
                  })
                }
              >
                <option value="Piecework">Sq.Ft. / Contract</option>
                <option value="Daily Wages">Daily Wage</option>
                <option value="Fixed Salary">Lumpsum / Fixed</option>
              </Select>
            </div>
            <div>
              <FieldLabel>Default Rate (₹)</FieldLabel>
              <Input
                type="number"
                step="0.5"
                min="0"
                placeholder="Optional"
                value={workerForm.assigned_rate}
                onChange={(e) => setWorkerForm({ ...workerForm, assigned_rate: e.target.value })}
              />
            </div>
          </div>

          {!editingWorkerId && (
            <div>
              <FieldLabel>Brought Forward Balance (₹, Optional)</FieldLabel>
              <Input
                type="number"
                step="0.01"
                min="0"
                placeholder="Existing amount owed from your physical book (e.g., 59240)"
                value={workerForm.opening_balance}
                onChange={(e) => setWorkerForm({ ...workerForm, opening_balance: e.target.value })}
              />
            </div>
          )}

          <div>
            <FieldLabel>Notes (Optional)</FieldLabel>
            <Input
              value={workerForm.notes}
              onChange={(e) => setWorkerForm({ ...workerForm, notes: e.target.value })}
              placeholder="e.g., Handles 4-member aluminium fitting team"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                setShowWorkerModal(false);
                setEditingWorkerId('');
              }}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={submitting}>
              {submitting ? 'Saving...' : editingWorkerId ? 'Save Changes' : 'Add to Payroll'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Add / Edit Work Entry Modal (By Sq.Ft. | By Day | Lumpsum) */}
      <Modal
        open={showWorkModal}
        onClose={() => {
          setShowWorkModal(false);
          setEditingWorkId('');
        }}
        title={editingWorkId ? 'Edit Work Entry' : 'Add Work Entry'}
        subtitle="Calculate earnings by Sq.Ft. per window type, Days worked, or Lumpsum contract."
        maxWidth="max-w-2xl"
      >
        <form onSubmit={handleSaveWork} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <FieldLabel required>Team Head / Worker</FieldLabel>
              <Select
                value={workForm.employee_id}
                onChange={(e) => {
                  const nextId = e.target.value;
                  const emp = workers.find((w) => w.id === nextId);
                  setWorkForm((prev) => ({
                    ...prev,
                    employee_id: nextId,
                    daily_rate:
                      !prev.daily_rate && emp && emp.payment_type === 'Daily Wages' && Number(emp.assigned_rate) > 0
                        ? emp.assigned_rate
                        : prev.daily_rate,
                  }));
                }}
                required
              >
                <option value="">-- Select Worker --</option>
                {workers.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name} ({w.work_type || 'Staff'})
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <FieldLabel required>Work Date</FieldLabel>
              <Input
                type="date"
                value={workForm.work_date}
                onChange={(e) => setWorkForm({ ...workForm, work_date: e.target.value })}
                required
              />
            </div>
          </div>

          {/* 3-Mode Segmented Calculator Switch */}
          <div>
            <FieldLabel>Calculation Type</FieldLabel>
            <div className="inline-flex p-1 bg-slate-200/70 rounded-lg">
              {(
                [
                  ['SQFT', 'By Sq.Ft.'],
                  ['DAY', 'By Day'],
                  ['LUMPSUM', 'Lumpsum'],
                ] as const
              ).map(([mode, lbl]) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setWorkMode(mode)}
                  className={`px-3.5 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
                    workMode === mode ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>
          </div>

          {/* Site Name + Quick Pick from Active Projects */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <FieldLabel required={workMode === 'SQFT'}>Site Name</FieldLabel>
              <Input
                value={workForm.site_name}
                onChange={(e) => setWorkForm({ ...workForm, site_name: e.target.value })}
                placeholder="e.g., Azgar Bhai Site — Chikkabettahalli"
                required={workMode === 'SQFT'}
              />
            </div>
            <div>
              <FieldLabel>Or Pick Existing Project</FieldLabel>
              <Select
                value={workForm.project_id}
                onChange={(e) => {
                  const pid = e.target.value;
                  const proj = projects.find((p) => p.id === pid);
                  setWorkForm((prev) => ({
                    ...prev,
                    project_id: pid,
                    site_name: proj
                      ? [proj.customer_name, proj.title, proj.area].filter(Boolean).join(' — ')
                      : prev.site_name,
                  }));
                }}
              >
                <option value="">-- Optional Project Link --</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.project_ref} · {p.customer_name || p.title}
                  </option>
                ))}
              </Select>
            </div>
          </div>

          {/* MODE 1: BY SQ.FT. */}
          {workMode === 'SQFT' && (
            <div className="space-y-2.5 pt-2 border-t border-slate-200">
              <div className="flex items-center justify-between">
                <FieldLabel required>Products / Windows &amp; Sq.Ft. Rates</FieldLabel>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => setSqftLines([...sqftLines, { product_name: '', sqft: '', rate: '' }])}
                >
                  + Add Product Line
                </Button>
              </div>
              <div className="space-y-2">
                {sqftLines.map((ln, idx) => {
                  const lineTotal = (Number(ln.sqft) || 0) * (Number(ln.rate) || 0);
                  return (
                    <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                      <div className="col-span-12 sm:col-span-5">
                        <Input
                          placeholder="e.g., 3-Track Sliding Window"
                          value={ln.product_name}
                          onChange={(e) =>
                            setSqftLines(
                              sqftLines.map((x, i) => (i === idx ? { ...x, product_name: e.target.value } : x))
                            )
                          }
                          required
                        />
                      </div>
                      <div className="col-span-4 sm:col-span-2">
                        <Input
                          type="number"
                          step="0.01"
                          min="0.01"
                          placeholder="Sq.Ft."
                          value={ln.sqft}
                          onChange={(e) =>
                            setSqftLines(sqftLines.map((x, i) => (i === idx ? { ...x, sqft: e.target.value } : x)))
                          }
                          required
                        />
                      </div>
                      <div className="col-span-4 sm:col-span-2">
                        <Input
                          type="number"
                          step="0.01"
                          min="0"
                          placeholder="Rate ₹"
                          value={ln.rate}
                          onChange={(e) =>
                            setSqftLines(sqftLines.map((x, i) => (i === idx ? { ...x, rate: e.target.value } : x)))
                          }
                          required
                        />
                      </div>
                      <div className="col-span-3 sm:col-span-2 text-right font-num text-xs font-semibold text-slate-900">
                        {formatINR(lineTotal)}
                      </div>
                      <div className="col-span-1 flex justify-end">
                        {sqftLines.length > 1 && (
                          <button
                            type="button"
                            onClick={() => setSqftLines(sqftLines.filter((_, i) => i !== idx))}
                            className="p-1.5 text-red-600 hover:bg-red-50 rounded cursor-pointer"
                            title="Remove line"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="flex items-center justify-between rounded-lg bg-slate-50 border border-slate-200 px-3.5 py-2.5 text-xs">
                <span className="text-slate-600 font-num">
                  Total Area: <strong className="text-slate-900">{sqftTotalArea.toFixed(2)} sq.ft</strong>
                </span>
                <span className="text-slate-600">
                  Calculated Total:{' '}
                  <strong className="font-num text-sm text-slate-950">{formatINR(sqftComputedTotal)}</strong>
                </span>
              </div>
            </div>
          )}

          {/* MODE 2: BY DAY */}
          {workMode === 'DAY' && (
            <div className="space-y-3 pt-2 border-t border-slate-200">
              <div className="rounded-lg bg-slate-50 border border-slate-200 p-3 space-y-2">
                <p className="text-xs font-medium text-slate-700">Optional: Pull days from Attendance register</p>
                <div className="flex flex-wrap items-center gap-2">
                  <Input
                    type="date"
                    value={attFrom}
                    onChange={(e) => setAttFrom(e.target.value)}
                    className="w-36"
                  />
                  <span className="text-xs text-slate-500">to</span>
                  <Input
                    type="date"
                    value={attTo}
                    onChange={(e) => setAttTo(e.target.value)}
                    className="w-36"
                  />
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={handlePullAttendanceDays}
                    disabled={pullingAtt}
                  >
                    <CalendarCheck className="w-3.5 h-3.5" />
                    {pullingAtt ? 'Checking...' : 'Pull from Attendance'}
                  </Button>
                </div>
                {attSummaryNote && <p className="text-xs text-emerald-700 font-medium">{attSummaryNote}</p>}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <FieldLabel required>Days Worked</FieldLabel>
                  <Input
                    type="number"
                    step="0.5"
                    min="0.5"
                    placeholder="e.g., 6 or 5.5"
                    value={workForm.days}
                    onChange={(e) => setWorkForm({ ...workForm, days: e.target.value })}
                    required
                  />
                </div>
                <div>
                  <FieldLabel required>Rate per Day (₹)</FieldLabel>
                  <Input
                    type="number"
                    step="1"
                    min="1"
                    placeholder="e.g., 800"
                    value={workForm.daily_rate}
                    onChange={(e) => setWorkForm({ ...workForm, daily_rate: e.target.value })}
                    required
                  />
                </div>
                <div>
                  <FieldLabel>Calculated Total</FieldLabel>
                  <div className="h-9 flex items-center px-3 rounded-lg bg-slate-100 font-num font-bold text-slate-900 text-sm">
                    {formatINR(dayComputedTotal)}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* MODE 3: LUMPSUM */}
          {workMode === 'LUMPSUM' && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-slate-200">
              <div className="sm:col-span-2">
                <FieldLabel required>Work / Job Description</FieldLabel>
                <Input
                  value={workForm.description}
                  onChange={(e) => setWorkForm({ ...workForm, description: e.target.value })}
                  placeholder="e.g., Complete balcony glass & door installation"
                  required
                />
              </div>
              <div>
                <FieldLabel required>Fixed Amount (₹)</FieldLabel>
                <Input
                  type="number"
                  step="0.01"
                  min="0.01"
                  placeholder="e.g., 15000"
                  value={workForm.amount}
                  onChange={(e) => setWorkForm({ ...workForm, amount: e.target.value })}
                  required
                />
              </div>
            </div>
          )}

          <div>
            <FieldLabel>Notes (Optional)</FieldLabel>
            <Input
              value={workForm.note}
              onChange={(e) => setWorkForm({ ...workForm, note: e.target.value })}
              placeholder="Any extra remark for this work entry"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                setShowWorkModal(false);
                setEditingWorkId('');
              }}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={submitting}>
              {submitting ? 'Saving...' : editingWorkId ? 'Update Work Entry' : 'Save Work Entry'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Brought Forward Balance Modal */}
      <Modal
        open={showOpeningModal}
        onClose={() => {
          setShowOpeningModal(false);
          setEditingWorkId('');
        }}
        title={editingWorkId ? 'Edit Brought Forward Balance' : 'Add Brought Forward Balance'}
        subtitle="Transfer an existing pending balance from your handwritten book."
        maxWidth="max-w-md"
      >
        <form onSubmit={handleSaveOpeningBalance} className="space-y-3.5">
          <div>
            <FieldLabel required>As of Date</FieldLabel>
            <Input
              type="date"
              value={openingForm.work_date}
              onChange={(e) => setOpeningForm({ ...openingForm, work_date: e.target.value })}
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
              value={openingForm.note}
              onChange={(e) => setOpeningForm({ ...openingForm, note: e.target.value })}
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                setShowOpeningModal(false);
                setEditingWorkId('');
              }}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={submitting}>
              {submitting ? 'Saving...' : 'Save Balance'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Record / Edit Payment Deduction Modal */}
      <Modal
        open={showPayModal}
        onClose={() => {
          setShowPayModal(false);
          setEditingPayId('');
        }}
        title={editingPayId ? 'Edit Worker Payment' : 'Record Payment to Team Head / Worker'}
        subtitle="Deducts from the worker's running balance and logs automatically in Operating Expenses."
        maxWidth="max-w-md"
      >
        <form onSubmit={handleSavePayout} className="space-y-3.5">
          <div>
            <FieldLabel required>Team Head / Worker</FieldLabel>
            <Select
              value={payForm.employee_id}
              onChange={(e) => setPayForm({ ...payForm, employee_id: e.target.value })}
              disabled={Boolean(editingPayId)}
              required
            >
              <option value="">-- Select Worker --</option>
              {workers.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </Select>
            {payTargetWorker && !editingPayId && (
              <p className="text-xs text-slate-500 mt-1">
                Current balance left:{' '}
                <span className="font-num font-semibold text-amber-700">
                  {formatINR(payTargetWorker.balance_due)}
                </span>
              </p>
            )}
          </div>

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
            <FieldLabel>Notes (Optional)</FieldLabel>
            <Input
              value={payForm.notes}
              onChange={(e) => setPayForm({ ...payForm, notes: e.target.value })}
              placeholder="e.g., Weekly cash paid to team head"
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
              {submitting ? 'Saving...' : editingPayId ? 'Update Payment' : 'Save & Deduct Payment'}
            </Button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title={pendingDelete?.kind === 'work' ? 'Remove Work Entry' : 'Remove Payment'}
        message={
          pendingDelete?.kind === 'work'
            ? `Remove "${pendingDelete.label}"? The worker's running balance will update immediately.`
            : `Remove payment "${pendingDelete?.label || ''}"? Both this payroll entry and its linked Operating Expense will be removed.`
        }
        confirmLabel="Remove"
        danger
        loading={submitting}
        onCancel={() => setPendingDelete(null)}
        onConfirm={handleConfirmDelete}
      />
    </div>
  );
}
