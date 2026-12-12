import React, { useEffect, useMemo, useState } from 'react';
import { ColumnDef } from '../components/ui/Primitives';
import { Plus, RefreshCw, Pencil, Trash2 } from 'lucide-react';
import { apiRequest } from '../lib/api';
import {
  BusinessSettings,
  EXPENSE_CATEGORIES,
  formatDateDDMMYYYY,
  formatINR,
  todayISO,
} from '../../shared/types';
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
  Textarea,
} from '../components/ui/Primitives';
import { MinimalLoader } from '../components/ui/MinimalLoader';

interface DailySummary {
  date: string;
  windowCollections: number;
  hardwareCollections: number;
  otherIncome: number;
  totalIncome: number;
  totalExpenses: number;
  netCashMovement: number;
}

export function IncomeExpensesModule({
  settings,
  onSettingsUpdated,
  onNotify,
}: {
  settings: BusinessSettings;
  onSettingsUpdated: (next: BusinessSettings) => void;
  onNotify: (msg: string, tone?: 'info' | 'error') => void;
}) {
  const [tab, setTab] = useState<'expenses' | 'income'>('expenses');
  const [addingCategory, setAddingCategory] = useState(false);
  const [newCategoryName, setNewCategoryName] = useState('');
  const [savingCategory, setSavingCategory] = useState(false);

  const expenseCategories = useMemo(() => {
    const base =
      Array.isArray(settings.expenseCategories) && settings.expenseCategories.length > 0
        ? settings.expenseCategories
        : EXPENSE_CATEGORIES;
    return base;
  }, [settings.expenseCategories]);
  const [summaryDate, setSummaryDate] = useState(todayISO());
  const [income, setIncome] = useState<Array<Record<string, string>>>([]);
  const [expenses, setExpenses] = useState<Array<Record<string, string>>>([]);
  const [projects, setProjects] = useState<Array<Record<string, string>>>([]);
  const [daily, setDaily] = useState<DailySummary>({
    date: todayISO(),
    windowCollections: 0,
    hardwareCollections: 0,
    otherIncome: 0,
    totalIncome: 0,
    totalExpenses: 0,
    netCashMovement: 0,
  });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [showIncomeModal, setShowIncomeModal] = useState(false);
  const [editingIncId, setEditingIncId] = useState('');
  const [incForm, setIncForm] = useState({
    entry_date: todayISO(),
    category: 'Other income' as 'Other income' | 'Window income' | 'Hardware income',
    party_name: '',
    description: '',
    amount: '',
    payment_method: settings.paymentMethods[0] || 'Cash',
    reference_no: '',
    notes: '',
  });

  const [showExpenseModal, setShowExpenseModal] = useState(false);
  const [editingExpId, setEditingExpId] = useState('');
  const [expMode, setExpMode] = useState<'SIMPLE' | 'DETAILED'>('SIMPLE');
  const [expForm, setExpForm] = useState({
    entry_date: todayISO(),
    category: 'Transportation',
    payee_name: '',
    description: '',
    payment_method: settings.paymentMethods[0] || 'Cash',
    reference_no: '',
    project_id: '',
    amount: '',
    notes: '',
  });

  const [pendingDelete, setPendingDelete] = useState<{
    type: 'expense' | 'income';
    id: string;
    label: string;
  } | null>(null);

  const loadData = async () => {
    setLoading(true);
    try {
      const [finRes, projRes] = await Promise.all([
        apiRequest<{
          income: Array<Record<string, string>>;
          expenses: Array<Record<string, string>>;
          dailySummary: DailySummary;
        }>(`/api/finance?date=${summaryDate}`),
        apiRequest<{ projects: Array<Record<string, string>> }>('/api/projects'),
      ]);
      setIncome(finRes.income);
      setExpenses(finRes.expenses);
      setDaily(finRes.dailySummary);
      setProjects(projRes.projects);
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, [summaryDate]);

  const handleSaveIncome = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const payload = { ...incForm, amount: Number(incForm.amount) };
      if (editingIncId) {
        await apiRequest(`/api/income/${editingIncId}`, { method: 'PUT', body: payload });
        onNotify('Income entry updated.');
      } else {
        await apiRequest('/api/income', { method: 'POST', body: payload });
        onNotify('Income entry recorded');
      }
      setShowIncomeModal(false);
      setEditingIncId('');
      setIncForm({
        entry_date: todayISO(),
        category: 'Other income',
        party_name: '',
        description: '',
        amount: '',
        payment_method: settings.paymentMethods[0] || 'Cash',
        reference_no: '',
        notes: '',
      });
      await loadData();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const payload = { ...expForm, entry_mode: expMode, amount: Number(expForm.amount) };
      if (editingExpId) {
        await apiRequest(`/api/expenses/${editingExpId}`, { method: 'PUT', body: payload });
        onNotify('Expense entry updated.');
      } else {
        await apiRequest('/api/expenses', { method: 'POST', body: payload });
        onNotify('Expense entry recorded');
      }
      setShowExpenseModal(false);
      setEditingExpId('');
      setExpForm({
        entry_date: todayISO(),
        category: 'Transportation',
        payee_name: '',
        description: '',
        payment_method: settings.paymentMethods[0] || 'Cash',
        reference_no: '',
        project_id: '',
        amount: '',
        notes: '',
      });
      await loadData();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleAddCustomCategory = async () => {
    const clean = newCategoryName.trim();
    if (!clean) {
      onNotify('Enter a category name first.', 'error');
      return;
    }
    setSavingCategory(true);
    try {
      const res = await apiRequest<{ expenseCategories: string[] }>('/api/expense-categories', {
        method: 'POST',
        body: { name: clean },
      });
      onSettingsUpdated({ ...settings, expenseCategories: res.expenseCategories });
      setExpForm((prev) => ({ ...prev, category: clean }));
      setNewCategoryName('');
      setAddingCategory(false);
      onNotify(`Added category "${clean}"`);
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setSavingCategory(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!pendingDelete) return;
    setSaving(true);
    try {
      if (pendingDelete.type === 'expense') {
        await apiRequest(`/api/expenses/${pendingDelete.id}`, { method: 'DELETE' });
        onNotify('Expense entry removed.');
      } else {
        await apiRequest(`/api/income/${pendingDelete.id}`, { method: 'DELETE' });
        onNotify('Income entry removed.');
      }
      setPendingDelete(null);
      await loadData();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const projectMap = useMemo(() => {
    const m = new Map<string, string>();
    projects.forEach((p) => m.set(p.id, `${p.project_ref} · ${p.title}`));
    return m;
  }, [projects]);

  const expenseCols = useMemo<ColumnDef<Record<string, string>, unknown>[]>(
    () => [
      {
        header: 'Date',
        accessorKey: 'entry_date',
        cell: ({ getValue }) => <span className="font-num">{formatDateDDMMYYYY(String(getValue() || ''))}</span>,
      },
      { header: 'Category', accessorKey: 'category' },
      {
        header: 'Description',
        accessorKey: 'description',
        cell: ({ row }) => (
          <div>
            <p className="font-medium text-slate-900">{row.original.description}</p>
            {(row.original.payee_name || row.original.project_id) && (
              <p className="text-xs text-slate-500">
                {row.original.payee_name ? `Payee: ${row.original.payee_name}` : ''}
                {row.original.payee_name && row.original.project_id ? ' · ' : ''}
                {row.original.project_id ? projectMap.get(row.original.project_id) || '' : ''}
              </p>
            )}
          </div>
        ),
      },
      {
        header: 'Mode',
        accessorKey: 'entry_mode',
        cell: ({ getValue }) => (
          <StatusText label={String(getValue() || 'SIMPLE') === 'DETAILED' ? 'Detailed' : 'Simple'} tone="neutral" />
        ),
      },
      { header: 'Method', accessorKey: 'payment_method' },
      { header: 'Ref / Bill', accessorKey: 'reference_no', cell: ({ getValue }) => String(getValue() || '—') },
      {
        header: 'Amount',
        accessorKey: 'amount',
        cell: ({ getValue }) => <span className="font-num font-semibold text-red-700">{formatINR(Number(getValue() || 0))}</span>,
      },
      {
        id: 'actions',
        header: 'Actions',
        cell: ({ row }) => (
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => {
                const r = row.original;
                setEditingExpId(r.id);
                setExpMode(r.entry_mode === 'DETAILED' || r.payee_name || r.project_id ? 'DETAILED' : 'SIMPLE');
                setExpForm({
                  entry_date: r.entry_date || todayISO(),
                  category: r.category || 'Transportation',
                  payee_name: r.payee_name || '',
                  description: r.description || '',
                  payment_method: r.payment_method || settings.paymentMethods[0] || 'Cash',
                  reference_no: r.reference_no || '',
                  project_id: r.project_id || '',
                  amount: r.amount || '',
                  notes: r.notes || '',
                });
                setShowExpenseModal(true);
              }}
              className="p-1.5 text-slate-600 hover:bg-slate-100 rounded cursor-pointer"
              title="Edit expense"
            >
              <Pencil className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() =>
                setPendingDelete({
                  type: 'expense',
                  id: row.original.id,
                  label: `${row.original.description || row.original.category} (${formatINR(row.original.amount)})`,
                })
              }
              className="p-1.5 text-red-600 hover:bg-red-50 rounded cursor-pointer"
              title="Remove expense"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        ),
      },
    ],
    [projectMap, settings.paymentMethods]
  );

  const incomeCols = useMemo<ColumnDef<Record<string, string>, unknown>[]>(
    () => [
      {
        header: 'Date',
        accessorKey: 'entry_date',
        cell: ({ getValue }) => <span className="font-num">{formatDateDDMMYYYY(String(getValue() || ''))}</span>,
      },
      { header: 'Category', accessorKey: 'category' },
      {
        header: 'Source',
        accessorKey: 'source_type',
        cell: ({ getValue }) => {
          const v = String(getValue() || 'MANUAL');
          return (
            <StatusText
              label={v === 'WINDOW_PROJECT' ? 'Window Payment' : v === 'HARDWARE_SALE' ? 'Hardware Sale' : 'Manual'}
              tone={v === 'MANUAL' ? 'neutral' : 'info'}
            />
          );
        },
      },
      { header: 'Party', accessorKey: 'party_name', cell: ({ getValue }) => String(getValue() || '—') },
      { header: 'Description', accessorKey: 'description' },
      { header: 'Method', accessorKey: 'payment_method' },
      {
        header: 'Amount',
        accessorKey: 'amount',
        cell: ({ getValue }) => (
          <span className="font-num font-semibold text-emerald-700">{formatINR(Number(getValue() || 0))}</span>
        ),
      },
      {
        id: 'actions',
        header: 'Actions',
        cell: ({ row }) => (
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => {
                const r = row.original;
                setEditingIncId(r.id);
                setIncForm({
                  entry_date: r.entry_date || todayISO(),
                  category: (r.category as 'Other income' | 'Window income' | 'Hardware income') || 'Other income',
                  party_name: r.party_name || '',
                  description: r.description || '',
                  amount: r.amount || '',
                  payment_method: r.payment_method || settings.paymentMethods[0] || 'Cash',
                  reference_no: r.reference_no || '',
                  notes: r.notes || '',
                });
                setShowIncomeModal(true);
              }}
              className="p-1.5 text-slate-600 hover:bg-slate-100 rounded cursor-pointer"
              title="Edit income"
            >
              <Pencil className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() =>
                setPendingDelete({
                  type: 'income',
                  id: row.original.id,
                  label: `${row.original.description || row.original.category} (${formatINR(row.original.amount)})`,
                })
              }
              className="p-1.5 text-red-600 hover:bg-red-50 rounded cursor-pointer"
              title="Remove income"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        ),
      },
    ],
    [settings.paymentMethods]
  );

  if (loading && income.length === 0 && expenses.length === 0 && !daily.date) {
    return <MinimalLoader label="Loading income & expenses..." />;
  }

  return (
    <div className="space-y-6">
      {/* Daily Cash Movement Summary */}
      <Panel
        title="Daily Cash Movement Summary"
        subtitle="Auto-captured window & hardware collections alongside manual other income and operating expenses"
        action={
          <div className="flex items-center gap-2 w-full sm:w-auto">
            <input
              type="date"
              value={summaryDate}
              onChange={(e) => setSummaryDate(e.target.value)}
              className="flex-1 sm:flex-initial min-h-[42px] sm:min-h-[36px] rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-base sm:text-xs font-num text-slate-900"
            />
            <Button variant="secondary" size="sm" onClick={loadData} disabled={loading} className="shrink-0">
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </Button>
          </div>
        }
      >
        <div className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-5 gap-3 sm:gap-4">
          <div className="border border-slate-200 rounded-lg p-3.5 flex items-center justify-between gap-3 sm:block">
            <p className="text-xs font-medium text-slate-500">Window Collections</p>
            <p className="text-base sm:text-lg font-semibold font-num text-slate-900 sm:mt-1 shrink-0">{formatINR(daily.windowCollections)}</p>
          </div>
          <div className="border border-slate-200 rounded-lg p-3.5 flex items-center justify-between gap-3 sm:block">
            <p className="text-xs font-medium text-slate-500">Hardware Collections</p>
            <p className="text-base sm:text-lg font-semibold font-num text-slate-900 sm:mt-1 shrink-0">{formatINR(daily.hardwareCollections)}</p>
          </div>
          <div className="border border-slate-200 rounded-lg p-3.5 flex items-center justify-between gap-3 sm:block">
            <p className="text-xs font-medium text-slate-500">Other Income</p>
            <p className="text-base sm:text-lg font-semibold font-num text-slate-900 sm:mt-1 shrink-0">{formatINR(daily.otherIncome)}</p>
          </div>
          <div className="border border-slate-200 rounded-lg p-3.5 flex items-center justify-between gap-3 sm:block">
            <p className="text-xs font-medium text-slate-500">Total Expenses</p>
            <p className="text-base sm:text-lg font-semibold font-num text-red-700 sm:mt-1 shrink-0">{formatINR(daily.totalExpenses)}</p>
          </div>
          <div className="border border-slate-200 rounded-lg p-3.5 bg-slate-50 sm:col-span-2 lg:col-span-1 flex items-center justify-between gap-3 sm:block">
            <p className="text-xs font-semibold text-slate-600">Net Cash Movement</p>
            <p
              className={`text-base sm:text-lg font-bold font-num sm:mt-1 shrink-0 ${
                daily.netCashMovement >= 0 ? 'text-emerald-700' : 'text-red-700'
              }`}
            >
              {formatINR(daily.netCashMovement)}
            </p>
          </div>
        </div>
      </Panel>

      {/* Main Ledger */}
      <Panel
        title={tab === 'expenses' ? 'Operating Expense Ledger' : 'Income & Collections Ledger'}
        subtitle={
          tab === 'expenses'
            ? 'Inventory stock purchases are tracked separately under Suppliers & Purchases to prevent double-counting.'
            : 'Window project payments and Hardware counter receipts post here automatically.'
        }
        action={
          <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-2 w-full sm:w-auto">
            <div className="grid grid-cols-2 sm:inline-flex rounded-lg border border-slate-300 bg-slate-50 p-0.5 w-full sm:w-auto">
              <button
                type="button"
                onClick={() => setTab('expenses')}
                className={`px-3 py-2 sm:py-1.5 text-xs font-semibold rounded-md cursor-pointer text-center transition-colors ${
                  tab === 'expenses' ? 'bg-slate-900 text-white' : 'text-slate-700 hover:text-slate-900'
                }`}
              >
                Expenses ({expenses.length})
              </button>
              <button
                type="button"
                onClick={() => setTab('income')}
                className={`px-3 py-2 sm:py-1.5 text-xs font-semibold rounded-md cursor-pointer text-center transition-colors ${
                  tab === 'income' ? 'bg-slate-900 text-white' : 'text-slate-700 hover:text-slate-900'
                }`}
              >
                Income ({income.length})
              </button>
            </div>
            <div className="grid grid-cols-2 sm:flex items-center gap-2 w-full sm:w-auto">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  setEditingIncId('');
                  setIncForm({
                    entry_date: todayISO(),
                    category: 'Other income',
                    party_name: '',
                    description: '',
                    amount: '',
                    payment_method: settings.paymentMethods[0] || 'Cash',
                    reference_no: '',
                    notes: '',
                  });
                  setShowIncomeModal(true);
                }}
              >
                <Plus className="w-3.5 h-3.5" />
                Other Income
              </Button>
              <Button
                size="sm"
                onClick={() => {
                  setEditingExpId('');
                  setExpMode('SIMPLE');
                  setExpForm({
                    entry_date: todayISO(),
                    category: 'Transportation',
                    payee_name: '',
                    description: '',
                    payment_method: settings.paymentMethods[0] || 'Cash',
                    reference_no: '',
                    project_id: '',
                    amount: '',
                    notes: '',
                  });
                  setShowExpenseModal(true);
                }}
              >
                <Plus className="w-3.5 h-3.5" />
                Add Expense
              </Button>
            </div>
          </div>
        }
      >
        <div key={tab} className="animate-tab-enter">
          {tab === 'expenses' ? (
            <DataTable
              data={expenses}
              columns={expenseCols}
              searchPlaceholder="Search expenses by category, description, payee..."
              emptyTitle="No expense entries recorded"
              emptyDescription="Record daily operating costs using Simple or Detailed mode."
            />
          ) : (
            <DataTable
              data={income}
              columns={incomeCols}
              searchPlaceholder="Search income by party, category, reference..."
              emptyTitle="No income entries yet"
              emptyDescription="Payments collected from Window Projects and Hardware Sales appear here automatically."
            />
          )}
        </div>
      </Panel>

      {/* Add / Edit Expense Modal (Simple vs Detailed Mode) */}
      <Modal
        open={showExpenseModal}
        onClose={() => {
          setShowExpenseModal(false);
          setEditingExpId('');
        }}
        title={editingExpId ? 'Edit Operating Expense' : 'Record Operating Expense'}
        subtitle="Use Simple Mode for fast daily cash spend or Detailed Mode for vendor bills & project-linked costs."
      >
        <div className="inline-flex rounded-lg border border-slate-300 bg-slate-50 p-0.5 mb-4">
          <button
            type="button"
            onClick={() => setExpMode('SIMPLE')}
            className={`px-3.5 py-1.5 text-xs font-semibold rounded-md cursor-pointer ${
              expMode === 'SIMPLE' ? 'bg-slate-900 text-white' : 'text-slate-700'
            }`}
          >
            Simple Entry
          </button>
          <button
            type="button"
            onClick={() => setExpMode('DETAILED')}
            className={`px-3.5 py-1.5 text-xs font-semibold rounded-md cursor-pointer ${
              expMode === 'DETAILED' ? 'bg-slate-900 text-white' : 'text-slate-700'
            }`}
          >
            Detailed Entry
          </button>
        </div>

        <form onSubmit={handleSaveExpense} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <FieldLabel required>Expense Date</FieldLabel>
              <Input
                type="date"
                value={expForm.entry_date}
                onChange={(e) => setExpForm({ ...expForm, entry_date: e.target.value })}
                required
              />
            </div>
            <div>
              <div className="flex items-center justify-between gap-2 mb-1">
                <label className="block text-[11px] sm:text-xs font-medium text-slate-700">
                  Category <span className="text-red-500 ml-0.5">*</span>
                </label>
                <button
                  type="button"
                  onClick={() => {
                    setAddingCategory((prev) => !prev);
                    setNewCategoryName('');
                  }}
                  className="text-[11px] font-medium text-slate-700 hover:text-slate-950 underline underline-offset-2 cursor-pointer"
                >
                  {addingCategory ? 'Cancel' : '+ New Option'}
                </button>
              </div>
              <Select
                value={expForm.category}
                onChange={(e) => setExpForm({ ...expForm, category: e.target.value })}
              >
                {expenseCategories.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
                {!expenseCategories.includes(expForm.category) && expForm.category && (
                  <option value={expForm.category}>{expForm.category}</option>
                )}
              </Select>
              {addingCategory && (
                <div className="flex items-center gap-1.5 mt-2">
                  <Input
                    placeholder="e.g., Site Tea & Snacks, Packaging"
                    value={newCategoryName}
                    onChange={(e) => setNewCategoryName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleAddCustomCategory();
                      }
                    }}
                  />
                  <Button
                    type="button"
                    size="sm"
                    disabled={savingCategory || !newCategoryName.trim()}
                    onClick={handleAddCustomCategory}
                  >
                    {savingCategory ? '...' : 'Add'}
                  </Button>
                </div>
              )}
            </div>
            <div>
              <FieldLabel required>Amount (₹)</FieldLabel>
              <Input
                type="number"
                step="0.01"
                min="0.01"
                placeholder="0.00"
                value={expForm.amount}
                onChange={(e) => setExpForm({ ...expForm, amount: e.target.value })}
                required
              />
            </div>
            <div>
              <FieldLabel required>Payment Method</FieldLabel>
              <Select
                value={expForm.payment_method}
                onChange={(e) => setExpForm({ ...expForm, payment_method: e.target.value })}
              >
                {settings.paymentMethods.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </Select>
            </div>
          </div>

          <div>
            <FieldLabel required>Description</FieldLabel>
            <Input
              placeholder="e.g., Tempo delivery charges for Vidyaranyapura site"
              value={expForm.description}
              onChange={(e) => setExpForm({ ...expForm, description: e.target.value })}
              required
            />
          </div>

          {expMode === 'DETAILED' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-slate-200">
              <div>
                <FieldLabel>Payee / Vendor Name</FieldLabel>
                <Input
                  placeholder="Optional payee or shop name"
                  value={expForm.payee_name}
                  onChange={(e) => setExpForm({ ...expForm, payee_name: e.target.value })}
                />
              </div>
              <div>
                <FieldLabel>Bill / Reference No.</FieldLabel>
                <Input
                  placeholder="Optional receipt or UTR"
                  value={expForm.reference_no}
                  onChange={(e) => setExpForm({ ...expForm, reference_no: e.target.value })}
                />
              </div>
              <div className="sm:col-span-2">
                <FieldLabel>Link to Project (Optional — included in Project Profitability)</FieldLabel>
                <Select
                  value={expForm.project_id}
                  onChange={(e) => setExpForm({ ...expForm, project_id: e.target.value })}
                >
                  <option value="">General Business Expense (No specific project)</option>
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.project_ref} — {p.title}
                    </option>
                  ))}
                </Select>
              </div>
              <div className="sm:col-span-2">
                <FieldLabel>Notes</FieldLabel>
                <Textarea
                  rows={2}
                  value={expForm.notes}
                  onChange={(e) => setExpForm({ ...expForm, notes: e.target.value })}
                />
              </div>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                setShowExpenseModal(false);
                setEditingExpId('');
              }}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? 'Saving...' : editingExpId ? 'Save Changes' : 'Save Expense'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Manual / Edit Income Modal */}
      <Modal
        open={showIncomeModal}
        onClose={() => {
          setShowIncomeModal(false);
          setEditingIncId('');
        }}
        title={editingIncId ? 'Edit Income Entry' : 'Record Manual / Other Income'}
        subtitle="Use for scrap aluminium sales, service visits, or miscellaneous receipts."
      >
        <form onSubmit={handleSaveIncome} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <FieldLabel required>Date</FieldLabel>
              <Input
                type="date"
                value={incForm.entry_date}
                onChange={(e) => setIncForm({ ...incForm, entry_date: e.target.value })}
                required
              />
            </div>
            <div>
              <FieldLabel required>Category</FieldLabel>
              <Select
                value={incForm.category}
                onChange={(e) =>
                  setIncForm({
                    ...incForm,
                    category: e.target.value as 'Other income' | 'Window income' | 'Hardware income',
                  })
                }
              >
                <option value="Other income">Other income</option>
                <option value="Window income">Window income</option>
                <option value="Hardware income">Hardware income</option>
              </Select>
            </div>
            <div>
              <FieldLabel required>Amount (₹)</FieldLabel>
              <Input
                type="number"
                step="0.01"
                min="0.01"
                value={incForm.amount}
                onChange={(e) => setIncForm({ ...incForm, amount: e.target.value })}
                required
              />
            </div>
            <div>
              <FieldLabel required>Payment Method</FieldLabel>
              <Select
                value={incForm.payment_method}
                onChange={(e) => setIncForm({ ...incForm, payment_method: e.target.value })}
              >
                {settings.paymentMethods.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <FieldLabel>Party Name</FieldLabel>
              <Input
                placeholder="Customer or scrap dealer"
                value={incForm.party_name}
                onChange={(e) => setIncForm({ ...incForm, party_name: e.target.value })}
              />
            </div>
            <div>
              <FieldLabel>Reference No.</FieldLabel>
              <Input
                placeholder="UPI ref or slip no."
                value={incForm.reference_no}
                onChange={(e) => setIncForm({ ...incForm, reference_no: e.target.value })}
              />
            </div>
          </div>
          <div>
            <FieldLabel required>Description</FieldLabel>
            <Input
              placeholder="e.g., Aluminium offcut scrap sale"
              value={incForm.description}
              onChange={(e) => setIncForm({ ...incForm, description: e.target.value })}
              required
            />
          </div>
          <div>
            <FieldLabel>Notes</FieldLabel>
            <Textarea
              rows={2}
              value={incForm.notes}
              onChange={(e) => setIncForm({ ...incForm, notes: e.target.value })}
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                setShowIncomeModal(false);
                setEditingIncId('');
              }}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? 'Saving...' : editingIncId ? 'Save Changes' : 'Save Income'}
            </Button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title={pendingDelete?.type === 'expense' ? 'Remove Expense Entry' : 'Remove Income Entry'}
        message={pendingDelete ? `Remove "${pendingDelete.label}" permanently from Google Sheets?` : ''}
        confirmLabel="Remove"
        danger
        loading={saving}
        onCancel={() => setPendingDelete(null)}
        onConfirm={handleConfirmDelete}
      />
    </div>
  );
}
