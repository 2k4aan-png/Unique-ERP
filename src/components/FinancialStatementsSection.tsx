import React, { useMemo, useState } from 'react';
import { Plus, Pencil, Trash2, ArrowRight } from 'lucide-react';
import { apiRequest } from '../lib/api';
import {
  FINANCIAL_ACCOUNT_SUBTYPES,
  FinancialAccountType,
  formatDateDDMMYYYY,
  formatINR,
  todayISO,
} from '../../shared/types';
import {
  Button,
  ConfirmDialog,
  FieldLabel,
  Input,
  Modal,
  Panel,
  Select,
  Textarea,
} from './ui/Primitives';

export interface FinancialStatementsData {
  fromDate: string;
  toDate: string;
  incomeStatement: {
    windowRevenue: number;
    hardwareRevenue: number;
    otherIncome: number;
    totalRevenue: number;
    projectMaterialsCost: number;
    hardwareCogs: number;
    directLabour: number;
    totalCogs: number;
    grossProfit: number;
    grossMarginPct: number;
    payrollWages: number;
    expenseBreakdown: Array<{ category: string; amount: number }>;
    otherOperatingExpenses: number;
    totalOperatingExpenses: number;
    estimatedDepreciation: number;
    totalOperatingExpensesWithDep: number;
    netProfit: number;
    netMarginPct: number;
    netProfitAfterDep: number;
    netMarginAfterDepPct: number;
  };
  balanceSheet: {
    asOfDate: string;
    assets: {
      cashAndBank: {
        accounts: Array<{ id: string; code: string; name: string; amount: number; notes: string }>;
        recordedOpening: number;
        erpNetOperatingCash: number;
        total: number;
      };
      accountsReceivable: number;
      windowReceivable: number;
      hardwareReceivable: number;
      inventoryValue: number;
      employeeAdvances: number;
      gstInputCredit: number;
      otherCurrentAssets: Array<{ id: string; code: string; name: string; amount: number; notes: string }>;
      totalCurrentAssets: number;
      fixedAssets: Array<{
        id: string;
        code: string;
        name: string;
        amount: number;
        purchase_date: string;
        depreciation_rate: number;
        notes: string;
      }>;
      totalFixedAssets: number;
      totalAssets: number;
    };
    liabilities: {
      accountsPayable: number;
      gstPayable: number;
      otherCurrentLiabilities: Array<{ id: string; code: string; name: string; amount: number; notes: string }>;
      totalCurrentLiabilities: number;
      longTermLiabilities: Array<{ id: string; code: string; name: string; amount: number; notes: string }>;
      totalLongTermLiabilities: number;
      totalLiabilities: number;
    };
    equity: {
      ownerCapital: Array<{ id: string; code: string; name: string; amount: number; notes: string }>;
      totalOwnerCapital: number;
      reserves: Array<{ id: string; code: string; name: string; amount: number; notes: string }>;
      totalReserves: number;
      ownerDrawings: Array<{ id: string; code: string; name: string; amount: number; notes: string }>;
      totalOwnerDrawings: number;
      retainedEarnings: number;
      openingBalanceEquity: number;
      totalEquity: number;
    };
    totalLiabilitiesAndEquity: number;
  };
  cashFlowStatement: {
    windowCashIn: number;
    hardwareCashIn: number;
    otherCashIn: number;
    totalOperatingInflows: number;
    supplierCashOut: number;
    payrollCashOut: number;
    operatingExpensesCashOut: number;
    totalOperatingOutflows: number;
    netOperatingCash: number;
    assetAdditions: number;
    netInvestingCash: number;
    capitalAdded: number;
    loansReceived: number;
    ownerDrawings: number;
    netFinancingCash: number;
    netCashChange: number;
    recordedCashBankOpening: number;
    openingCashBalance: number;
    closingCashBalance: number;
  };
  accounts: Array<Record<string, string>>;
}

function StatementRow({
  label,
  sublabel,
  amount,
  indent = false,
  bold = false,
  total = false,
  grandTotal = false,
  negative = false,
  accent,
}: {
  label: string;
  sublabel?: string;
  amount: number;
  indent?: boolean;
  bold?: boolean;
  total?: boolean;
  grandTotal?: boolean;
  negative?: boolean;
  accent?: 'positive' | 'negative' | 'neutral';
}) {
  const displayVal = negative && amount > 0 ? `(${formatINR(amount)})` : formatINR(amount);
  const colorClass =
    accent === 'positive'
      ? 'text-emerald-700'
      : accent === 'negative'
      ? 'text-red-700'
      : 'text-slate-900';

  return (
    <div
      className={`flex items-baseline justify-between gap-3 py-1.5 text-xs sm:text-[13px] ${
        grandTotal
          ? 'border-t-2 border-slate-900 border-b-4 border-double pt-2 pb-2 mt-1.5 font-bold text-slate-950'
          : total
          ? 'border-t border-slate-200 pt-2 mt-1 font-semibold text-slate-900'
          : 'text-slate-700'
      }`}
    >
      <div className={`min-w-0 ${indent ? 'pl-3 sm:pl-4' : ''}`}>
        <span className={bold || total || grandTotal ? 'font-semibold text-slate-900' : ''}>{label}</span>
        {sublabel && <span className="text-[11px] text-slate-400 ml-1.5">{sublabel}</span>}
      </div>
      <span className={`font-num tabular-nums shrink-0 ${bold || total || grandTotal ? 'font-semibold' : ''} ${colorClass}`}>
        {displayVal}
      </span>
    </div>
  );
}

function SectionHeading({ title }: { title: string }) {
  return (
    <p className="text-[11px] font-semibold text-slate-500 border-b border-slate-200 pb-1 mt-4 mb-1.5 first:mt-0">
      {title}
    </p>
  );
}

export function ThreeFinancialStatementsView({
  data,
  loading,
  onOpenAccounts,
}: {
  data: FinancialStatementsData | null;
  loading: boolean;
  onOpenAccounts: () => void;
}) {
  const [view, setView] = useState<'all' | 'income' | 'balance' | 'cashflow'>('all');

  if (loading && !data) {
    return (
      <Panel title="Financial Statements">
        <p className="text-xs text-slate-500 py-8 text-center">Calculating financial statements from live ledger...</p>
      </Panel>
    );
  }

  if (!data) {
    return (
      <Panel title="Financial Statements">
        <p className="text-xs text-slate-500 py-8 text-center">No financial statement data available.</p>
      </Panel>
    );
  }

  const { incomeStatement: is, balanceSheet: bs, cashFlowStatement: cf } = data;
  const periodLabel =
    data.fromDate && data.fromDate !== 'All Time'
      ? `${formatDateDDMMYYYY(data.fromDate)} to ${formatDateDDMMYYYY(data.toDate)}`
      : `Up to ${formatDateDDMMYYYY(data.toDate)}`;

  const showIncome = view === 'all' || view === 'income';
  const showBalance = view === 'all' || view === 'balance';
  const showCashFlow = view === 'all' || view === 'cashflow';

  return (
    <div className="space-y-5">
      {/* Executive KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white border border-slate-200 rounded-xl p-3 sm:p-4">
          <p className="text-[11px] sm:text-xs text-slate-500">Total Revenue</p>
          <p className="text-base sm:text-xl font-bold font-num tabular-nums text-slate-900 mt-1">
            {formatINR(is.totalRevenue)}
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5 font-num">Gross Margin {is.grossMarginPct.toFixed(1)}%</p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-3 sm:p-4">
          <p className="text-[11px] sm:text-xs text-slate-500">Net Profit / (Loss)</p>
          <p
            className={`text-base sm:text-xl font-bold font-num tabular-nums mt-1 ${
              is.netProfitAfterDep >= 0 ? 'text-emerald-700' : 'text-red-700'
            }`}
          >
            {formatINR(is.netProfitAfterDep)}
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5 font-num">
            Net Margin {is.netMarginAfterDepPct.toFixed(1)}%
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-3 sm:p-4">
          <p className="text-[11px] sm:text-xs text-slate-500">Total Assets</p>
          <p className="text-base sm:text-xl font-bold font-num tabular-nums text-slate-900 mt-1">
            {formatINR(bs.assets.totalAssets)}
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5 font-num">
            Liabilities {formatINR(bs.liabilities.totalLiabilities)}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-3 sm:p-4">
          <p className="text-[11px] sm:text-xs text-slate-500">Closing Cash &amp; Bank</p>
          <p
            className={`text-base sm:text-xl font-bold font-num tabular-nums mt-1 ${
              cf.closingCashBalance >= 0 ? 'text-slate-900' : 'text-red-700'
            }`}
          >
            {formatINR(cf.closingCashBalance)}
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5 font-num">
            Period Flow {cf.netCashChange >= 0 ? '+' : ''}
            {formatINR(cf.netCashChange)}
          </p>
        </div>
      </div>

      {/* Statement Switcher & Manage Accounts CTA */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg border border-slate-200">
          {(
            [
              { id: 'all', label: 'All 3 Statements' },
              { id: 'income', label: '1. Income Statement' },
              { id: 'balance', label: '2. Balance Sheet' },
              { id: 'cashflow', label: '3. Cash Flow' },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setView(item.id)}
              className={`px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                view === item.id
                  ? 'bg-white text-slate-950 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        <Button variant="secondary" size="sm" onClick={onOpenAccounts}>
          Manage Assets &amp; Accounts
          <ArrowRight className="w-3.5 h-3.5" />
        </Button>
      </div>

      {/* 1. INCOME STATEMENT (PROFIT & LOSS) */}
      {showIncome && (
        <Panel
          title="1. Income Statement (Profit & Loss)"
          subtitle={`Period: ${periodLabel} · Revenue excl. GST, live COGS, payroll, and operating expenses`}
        >
          <div className="max-w-3xl">
            <SectionHeading title="Revenue" />
            <StatementRow label="Window Project Sales (Excl. GST)" amount={is.windowRevenue} indent />
            <StatementRow label="Hardware Counter Sales (Excl. GST)" amount={is.hardwareRevenue} indent />
            <StatementRow label="Other Operating Income" amount={is.otherIncome} indent />
            <StatementRow label="Total Revenue" amount={is.totalRevenue} total />

            <SectionHeading title="Cost of Goods Sold (COGS)" />
            <StatementRow label="Project Materials Consumed & Wastage" amount={is.projectMaterialsCost} indent />
            <StatementRow label="Hardware Cost of Goods Sold" amount={is.hardwareCogs} indent />
            <StatementRow label="Direct Fabrication / Piecework Labour" amount={is.directLabour} indent />
            <StatementRow label="Total Cost of Goods Sold" amount={is.totalCogs} total negative />

            <StatementRow
              label={`Gross Profit (${is.grossMarginPct.toFixed(1)}% margin)`}
              amount={is.grossProfit}
              total
              accent={is.grossProfit >= 0 ? 'positive' : 'negative'}
            />

            <SectionHeading title="Operating Expenses" />
            <StatementRow label="Employee Salaries & Payroll" amount={is.payrollWages} indent />
            {is.expenseBreakdown.map((item) => (
              <StatementRow key={item.category} label={item.category} amount={item.amount} indent />
            ))}
            {is.expenseBreakdown.length === 0 && (
              <p className="pl-4 py-1 text-xs text-slate-400">No operating expenses recorded in this period.</p>
            )}
            {is.estimatedDepreciation > 0 && (
              <StatementRow
                label="Estimated Fixed Asset Depreciation"
                sublabel="prorated for period"
                amount={is.estimatedDepreciation}
                indent
              />
            )}
            <StatementRow
              label="Total Operating Expenses"
              amount={is.totalOperatingExpensesWithDep}
              total
              negative
            />

            <StatementRow
              label={`Net Profit / (Loss) (${is.netMarginAfterDepPct.toFixed(1)}% margin)`}
              amount={is.netProfitAfterDep}
              grandTotal
              accent={is.netProfitAfterDep >= 0 ? 'positive' : 'negative'}
            />
          </div>
        </Panel>
      )}

      {/* 2. BALANCE SHEET (STATEMENT OF FINANCIAL POSITION) */}
      {showBalance && (
        <Panel
          title="2. Balance Sheet (Statement of Financial Position)"
          subtitle={`As of ${formatDateDDMMYYYY(bs.asOfDate)} · Auto-synced ERP receivables, stock, payables & your Assets/Accounts register`}
        >
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 lg:gap-8">
            {/* LEFT: ASSETS */}
            <div>
              <h4 className="text-xs sm:text-sm font-bold text-slate-900 pb-2 border-b-2 border-slate-900">
                Assets
              </h4>

              <SectionHeading title="Current Assets" />
              <StatementRow
                label="Cash & Bank Balances"
                sublabel={
                  bs.assets.cashAndBank.accounts.length > 0
                    ? `${bs.assets.cashAndBank.accounts.length} account(s) + ERP net cash`
                    : 'ERP net operating cash'
                }
                amount={bs.assets.cashAndBank.total}
                indent
                bold
              />
              {bs.assets.cashAndBank.accounts.map((acc) => (
                <div
                  key={acc.id}
                  className="flex items-baseline justify-between pl-6 sm:pl-8 py-0.5 text-[11px] text-slate-500"
                >
                  <span>{acc.name} (Opening / Recorded)</span>
                  <span className="font-num tabular-nums">{formatINR(acc.amount)}</span>
                </div>
              ))}
              {bs.assets.cashAndBank.erpNetOperatingCash !== 0 && (
                <div className="flex items-baseline justify-between pl-6 sm:pl-8 py-0.5 text-[11px] text-slate-500">
                  <span>ERP Net Cash from Operations</span>
                  <span className="font-num tabular-nums">{formatINR(bs.assets.cashAndBank.erpNetOperatingCash)}</span>
                </div>
              )}

              <StatementRow
                label="Accounts Receivable (Customers)"
                sublabel={`Window ${formatINR(bs.assets.windowReceivable)} · Hardware ${formatINR(bs.assets.hardwareReceivable)}`}
                amount={bs.assets.accountsReceivable}
                indent
              />
              <StatementRow label="Inventory & Stock on Hand (at Cost)" amount={bs.assets.inventoryValue} indent />
              {bs.assets.employeeAdvances > 0 && (
                <StatementRow label="Employee Advances Receivable" amount={bs.assets.employeeAdvances} indent />
              )}
              {bs.assets.gstInputCredit > 0 && (
                <StatementRow label="GST Input Tax Credit" amount={bs.assets.gstInputCredit} indent />
              )}
              {bs.assets.otherCurrentAssets.map((a) => (
                <StatementRow key={a.id} label={a.name} sublabel={a.code} amount={a.amount} indent />
              ))}
              <StatementRow label="Total Current Assets" amount={bs.assets.totalCurrentAssets} total />

              <SectionHeading title="Fixed / Non-Current Assets" />
              {bs.assets.fixedAssets.length === 0 ? (
                <div className="pl-3 sm:pl-4 py-1.5 flex items-center justify-between gap-2 text-xs text-slate-400">
                  <span>No fixed assets added yet (machinery, vehicles, tools)</span>
                  <button
                    type="button"
                    onClick={onOpenAccounts}
                    className="text-slate-700 font-medium underline underline-offset-2 cursor-pointer whitespace-nowrap"
                  >
                    + Add Asset
                  </button>
                </div>
              ) : (
                bs.assets.fixedAssets.map((a) => (
                  <StatementRow
                    key={a.id}
                    label={a.name}
                    sublabel={a.depreciation_rate > 0 ? `${a.depreciation_rate}%/yr dep.` : a.code}
                    amount={a.amount}
                    indent
                  />
                ))
              )}
              <StatementRow label="Total Fixed Assets" amount={bs.assets.totalFixedAssets} total />

              <StatementRow label="Total Assets" amount={bs.assets.totalAssets} grandTotal />
            </div>

            {/* RIGHT: LIABILITIES & EQUITY */}
            <div>
              <h4 className="text-xs sm:text-sm font-bold text-slate-900 pb-2 border-b-2 border-slate-900">
                Liabilities &amp; Owner&apos;s Equity
              </h4>

              <SectionHeading title="Current Liabilities" />
              <StatementRow label="Accounts Payable (Suppliers)" amount={bs.liabilities.accountsPayable} indent />
              {bs.liabilities.gstPayable > 0 && (
                <StatementRow label="Net GST Payable" amount={bs.liabilities.gstPayable} indent />
              )}
              {bs.liabilities.otherCurrentLiabilities.map((l) => (
                <StatementRow key={l.id} label={l.name} sublabel={l.code} amount={l.amount} indent />
              ))}
              <StatementRow label="Total Current Liabilities" amount={bs.liabilities.totalCurrentLiabilities} total />

              <SectionHeading title="Long-Term Liabilities (Loans & Finance)" />
              {bs.liabilities.longTermLiabilities.length === 0 ? (
                <p className="pl-3 sm:pl-4 py-1 text-xs text-slate-400">No long-term loans recorded.</p>
              ) : (
                bs.liabilities.longTermLiabilities.map((l) => (
                  <StatementRow key={l.id} label={l.name} sublabel={l.code} amount={l.amount} indent />
                ))
              )}
              <StatementRow
                label="Total Long-Term Liabilities"
                amount={bs.liabilities.totalLongTermLiabilities}
                total
              />
              <StatementRow label="Total Liabilities" amount={bs.liabilities.totalLiabilities} total />

              <SectionHeading title="Owner's Equity" />
              {bs.equity.ownerCapital.map((c) => (
                <StatementRow key={c.id} label={c.name} sublabel={c.code} amount={c.amount} indent />
              ))}
              {bs.equity.reserves.map((r) => (
                <StatementRow key={r.id} label={r.name} sublabel={r.code} amount={r.amount} indent />
              ))}
              {bs.equity.ownerDrawings.map((d) => (
                <StatementRow key={d.id} label={`Less: ${d.name}`} amount={d.amount} indent negative />
              ))}
              <StatementRow
                label="Retained Earnings (Cumulative Net Profit)"
                amount={bs.equity.retainedEarnings}
                indent
                accent={bs.equity.retainedEarnings >= 0 ? 'positive' : 'negative'}
              />
              {Math.abs(bs.equity.openingBalanceEquity) >= 0.01 && (
                <StatementRow
                  label="Opening Balance Equity"
                  sublabel="unallocated opening stock/assets"
                  amount={bs.equity.openingBalanceEquity}
                  indent
                />
              )}
              <StatementRow label="Total Owner's Equity" amount={bs.equity.totalEquity} total />

              <StatementRow
                label="Total Liabilities & Owner's Equity"
                amount={bs.totalLiabilitiesAndEquity}
                grandTotal
              />
            </div>
          </div>
        </Panel>
      )}

      {/* 3. CASH FLOW STATEMENT */}
      {showCashFlow && (
        <Panel
          title="3. Cash Flow Statement"
          subtitle={`Period: ${periodLabel} · Actual cash inflows and outflows across Operating, Investing, and Financing activities`}
        >
          <div className="max-w-3xl">
            <SectionHeading title="Cash Flows from Operating Activities" />
            <StatementRow label="Cash Collected from Window Projects" amount={cf.windowCashIn} indent accent="positive" />
            <StatementRow label="Cash Collected from Hardware Sales" amount={cf.hardwareCashIn} indent accent="positive" />
            <StatementRow label="Other Cash Income Received" amount={cf.otherCashIn} indent accent="positive" />
            <StatementRow label="Cash Paid to Suppliers" amount={cf.supplierCashOut} indent negative />
            <StatementRow label="Cash Paid for Employee Payroll" amount={cf.payrollCashOut} indent negative />
            <StatementRow label="Cash Paid for Operating Expenses" amount={cf.operatingExpensesCashOut} indent negative />
            <StatementRow
              label="Net Cash from Operating Activities"
              amount={cf.netOperatingCash}
              total
              accent={cf.netOperatingCash >= 0 ? 'positive' : 'negative'}
            />

            <SectionHeading title="Cash Flows from Investing Activities" />
            <StatementRow
              label="Purchase / Addition of Fixed Assets"
              sublabel="based on asset purchase date in period"
              amount={cf.assetAdditions}
              indent
              negative
            />
            <StatementRow
              label="Net Cash from Investing Activities"
              amount={cf.netInvestingCash}
              total
              accent={cf.netInvestingCash >= 0 ? 'neutral' : 'negative'}
            />

            <SectionHeading title="Cash Flows from Financing Activities" />
            <StatementRow label="Owner Capital Introduced" amount={cf.capitalAdded} indent accent="positive" />
            <StatementRow label="Loans & Borrowings Received" amount={cf.loansReceived} indent accent="positive" />
            <StatementRow label="Owner Drawings / Withdrawals" amount={cf.ownerDrawings} indent negative />
            <StatementRow
              label="Net Cash from Financing Activities"
              amount={cf.netFinancingCash}
              total
              accent={cf.netFinancingCash >= 0 ? 'positive' : 'negative'}
            />

            <SectionHeading title="Cash Reconciliation" />
            <StatementRow label="Opening Cash & Bank Balance" amount={cf.openingCashBalance} indent />
            <StatementRow
              label="Net Increase / (Decrease) in Cash"
              amount={cf.netCashChange}
              indent
              accent={cf.netCashChange >= 0 ? 'positive' : 'negative'}
            />
            <StatementRow
              label="Closing Cash & Bank Balance"
              amount={cf.closingCashBalance}
              grandTotal
              accent={cf.closingCashBalance >= 0 ? 'positive' : 'negative'}
            />
          </div>
        </Panel>
      )}
    </div>
  );
}

const ACCOUNT_PRESETS: Array<{
  label: string;
  account_type: FinancialAccountType;
  sub_type: string;
  defaultName: string;
}> = [
  { label: 'Cash in Hand', account_type: 'ASSET', sub_type: 'Cash & Bank', defaultName: 'Cash in Hand' },
  { label: 'Bank Account', account_type: 'ASSET', sub_type: 'Cash & Bank', defaultName: 'Business Bank Account' },
  { label: 'Machinery / Tools', account_type: 'ASSET', sub_type: 'Fixed Asset', defaultName: 'Aluminium Cutting Machine' },
  { label: 'Vehicle', account_type: 'ASSET', sub_type: 'Fixed Asset', defaultName: 'Delivery Vehicle' },
  { label: 'Shop Deposit', account_type: 'ASSET', sub_type: 'Other Current Asset', defaultName: 'Workshop Security Deposit' },
  { label: 'Business Loan', account_type: 'LIABILITY', sub_type: 'Long-Term Liability', defaultName: 'Business Term Loan' },
  { label: 'Owner Capital', account_type: 'EQUITY', sub_type: 'Owner Capital', defaultName: 'Owner Capital Invested' },
  { label: 'Owner Drawings', account_type: 'EQUITY', sub_type: 'Owner Drawings', defaultName: 'Owner Drawings' },
];

export function AssetsAccountsManager({
  accounts,
  onChanged,
  onNotify,
}: {
  accounts: Array<Record<string, string>>;
  onChanged: () => Promise<void>;
  onNotify: (msg: string, tone?: 'info' | 'error') => void;
}) {
  const [filterType, setFilterType] = useState<'ALL' | FinancialAccountType>('ALL');
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState('');
  const [saving, setSaving] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<{ id: string; name: string } | null>(null);

  const [form, setForm] = useState({
    account_name: '',
    account_type: 'ASSET' as FinancialAccountType,
    sub_type: 'Fixed Asset',
    opening_balance: '',
    as_of_date: todayISO(),
    purchase_date: '',
    depreciation_rate: '',
    notes: '',
  });

  const openAddModal = (preset?: (typeof ACCOUNT_PRESETS)[number]) => {
    setEditingId('');
    setForm({
      account_name: preset?.defaultName || '',
      account_type: preset?.account_type || 'ASSET',
      sub_type: preset?.sub_type || 'Fixed Asset',
      opening_balance: '',
      as_of_date: todayISO(),
      purchase_date: preset?.sub_type === 'Fixed Asset' ? todayISO() : '',
      depreciation_rate: preset?.sub_type === 'Fixed Asset' ? '10' : '',
      notes: '',
    });
    setModalOpen(true);
  };

  const openEditModal = (acc: Record<string, string>) => {
    const aType = (['ASSET', 'LIABILITY', 'EQUITY'].includes(acc.account_type)
      ? acc.account_type
      : 'ASSET') as FinancialAccountType;
    setEditingId(acc.id);
    setForm({
      account_name: acc.account_name || '',
      account_type: aType,
      sub_type: acc.sub_type || FINANCIAL_ACCOUNT_SUBTYPES[aType][0],
      opening_balance: acc.current_balance || acc.opening_balance || '0',
      as_of_date: acc.as_of_date || todayISO(),
      purchase_date: acc.purchase_date || '',
      depreciation_rate: acc.depreciation_rate || '',
      notes: acc.notes || '',
    });
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const amount = Number(form.opening_balance || 0);
      const payload = {
        account_name: form.account_name.trim(),
        account_type: form.account_type,
        sub_type: form.sub_type,
        opening_balance: amount,
        current_balance: amount,
        as_of_date: form.as_of_date || todayISO(),
        purchase_date: form.sub_type === 'Fixed Asset' ? form.purchase_date : '',
        depreciation_rate: form.sub_type === 'Fixed Asset' ? Number(form.depreciation_rate || 0) : 0,
        notes: form.notes.trim(),
      };
      if (editingId) {
        await apiRequest(`/api/financial-accounts/${editingId}`, { method: 'PUT', body: payload });
        onNotify('Account updated and financial statements recalculated.');
      } else {
        await apiRequest('/api/financial-accounts', { method: 'POST', body: payload });
        onNotify('Account added to Google Sheets and financial statements.');
      }
      setModalOpen(false);
      setEditingId('');
      await onChanged();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!pendingDelete) return;
    setSaving(true);
    try {
      await apiRequest(`/api/financial-accounts/${pendingDelete.id}`, { method: 'DELETE' });
      onNotify(`Removed "${pendingDelete.name}".`);
      setPendingDelete(null);
      await onChanged();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const filtered = useMemo(
    () => (filterType === 'ALL' ? accounts : accounts.filter((a) => a.account_type === filterType)),
    [accounts, filterType]
  );

  const totals = useMemo(() => {
    let assets = 0;
    let liabilities = 0;
    let equity = 0;
    for (const a of accounts) {
      const val = Number(a.current_balance || a.opening_balance || 0);
      if (a.account_type === 'ASSET') assets += val;
      else if (a.account_type === 'LIABILITY') liabilities += val;
      else if (a.account_type === 'EQUITY') {
        equity += a.sub_type === 'Owner Drawings' ? -val : val;
      }
    }
    return { assets, liabilities, equity };
  }, [accounts]);

  return (
    <div className="space-y-5">
      {/* Totals Summary */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="bg-white border border-slate-200 rounded-xl p-3.5">
          <p className="text-xs text-slate-500">Recorded Assets (Cash, Bank, Fixed, Deposits)</p>
          <p className="text-lg sm:text-xl font-bold font-num tabular-nums text-slate-900 mt-1">
            {formatINR(totals.assets)}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-3.5">
          <p className="text-xs text-slate-500">Recorded Liabilities (Loans &amp; Other Payables)</p>
          <p className="text-lg sm:text-xl font-bold font-num tabular-nums text-red-700 mt-1">
            {formatINR(totals.liabilities)}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-3.5">
          <p className="text-xs text-slate-500">Recorded Owner&apos;s Equity (Net of Drawings)</p>
          <p className="text-lg sm:text-xl font-bold font-num tabular-nums text-emerald-700 mt-1">
            {formatINR(totals.equity)}
          </p>
        </div>
      </div>

      {/* Quick Add Presets + Table */}
      <Panel
        title="Assets & Accounts Register"
        subtitle="Add your cash/bank opening balances, machinery, vehicles, shop deposits, business loans, and owner capital so your Balance Sheet and Cash Flow Statement are complete."
        action={
          <Button size="sm" onClick={() => openAddModal()}>
            <Plus className="w-3.5 h-3.5" />
            Add Asset / Account
          </Button>
        }
      >
        {/* Quick-Add Buttons */}
        <div className="mb-4 pb-4 border-b border-slate-100">
          <p className="text-[11px] font-medium text-slate-500 mb-2">Quick Add Common Accounts</p>
          <div className="flex flex-wrap gap-1.5">
            {ACCOUNT_PRESETS.map((preset) => (
              <button
                key={preset.label}
                type="button"
                onClick={() => openAddModal(preset)}
                className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-medium text-slate-700 transition-colors cursor-pointer"
              >
                + {preset.label}
              </button>
            ))}
          </div>
        </div>

        {/* Type Filter */}
        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg w-fit mb-4">
          {(
            [
              { id: 'ALL', label: `All (${accounts.length})` },
              { id: 'ASSET', label: 'Assets' },
              { id: 'LIABILITY', label: 'Liabilities' },
              { id: 'EQUITY', label: 'Equity' },
            ] as const
          ).map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setFilterType(f.id)}
              className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                filterType === f.id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>

        {filtered.length === 0 ? (
          <div className="py-10 text-center border border-dashed border-slate-200 rounded-lg">
            <p className="text-sm font-medium text-slate-700">No accounts recorded yet</p>
            <p className="text-xs text-slate-500 mt-1">
              Use the quick-add options above to record Cash, Bank Accounts, Machinery, Loans, or Owner Capital.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto border border-slate-200 rounded-lg">
            <table className="w-full text-left border-collapse text-xs sm:text-sm">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-600">
                  <th className="py-2.5 px-3">Code</th>
                  <th className="py-2.5 px-3">Account / Asset Name</th>
                  <th className="py-2.5 px-3">Classification</th>
                  <th className="py-2.5 px-3">Date</th>
                  <th className="py-2.5 px-3 text-right">Amount / Value</th>
                  <th className="py-2.5 px-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((acc) => {
                  const val = Number(acc.current_balance || acc.opening_balance || 0);
                  const dep = Number(acc.depreciation_rate || 0);
                  return (
                    <tr key={acc.id} className="hover:bg-slate-50/70">
                      <td className="py-2.5 px-3 font-num text-xs font-semibold text-slate-700 whitespace-nowrap">
                        {acc.account_code || '—'}
                      </td>
                      <td className="py-2.5 px-3">
                        <p className="font-medium text-slate-900">{acc.account_name}</p>
                        {(acc.notes || dep > 0) && (
                          <p className="text-[11px] text-slate-500">
                            {dep > 0 ? `${dep}% annual depreciation` : ''}
                            {dep > 0 && acc.notes ? ' · ' : ''}
                            {acc.notes || ''}
                          </p>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-xs text-slate-600 whitespace-nowrap">
                        <span className="font-medium text-slate-800">{acc.account_type}</span>
                        <span className="mx-1 text-slate-400">·</span>
                        <span>{acc.sub_type}</span>
                      </td>
                      <td className="py-2.5 px-3 font-num text-xs text-slate-600 whitespace-nowrap">
                        {formatDateDDMMYYYY(acc.purchase_date || acc.as_of_date)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-num tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                        {formatINR(val)}
                      </td>
                      <td className="py-2.5 px-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => openEditModal(acc)}
                            className="p-1.5 text-slate-600 hover:bg-slate-100 rounded cursor-pointer"
                            title="Edit account"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setPendingDelete({ id: acc.id, name: acc.account_name })}
                            className="p-1.5 text-red-600 hover:bg-red-50 rounded cursor-pointer"
                            title="Delete account"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      {/* Add / Edit Account Modal */}
      <Modal
        open={modalOpen}
        onClose={() => {
          setModalOpen(false);
          setEditingId('');
        }}
        title={editingId ? 'Edit Asset / Account' : 'Add Asset or Financial Account'}
        subtitle="Saved directly to Google Sheets and automatically reflected in your Balance Sheet & Cash Flow."
      >
        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <FieldLabel required>Account Group</FieldLabel>
              <Select
                value={form.account_type}
                onChange={(e) => {
                  const nextType = e.target.value as FinancialAccountType;
                  const nextSub = FINANCIAL_ACCOUNT_SUBTYPES[nextType][0];
                  setForm((prev) => ({
                    ...prev,
                    account_type: nextType,
                    sub_type: nextSub,
                  }));
                }}
              >
                <option value="ASSET">Asset (Cash, Bank, Machinery, Deposits)</option>
                <option value="LIABILITY">Liability (Loans, Payables)</option>
                <option value="EQUITY">Equity (Owner Capital, Drawings, Reserves)</option>
              </Select>
            </div>

            <div>
              <FieldLabel required>Sub-Category</FieldLabel>
              <Select
                value={form.sub_type}
                onChange={(e) => setForm((prev) => ({ ...prev, sub_type: e.target.value }))}
              >
                {FINANCIAL_ACCOUNT_SUBTYPES[form.account_type].map((sub) => (
                  <option key={sub} value={sub}>
                    {sub}
                  </option>
                ))}
              </Select>
            </div>

            <div className="sm:col-span-2">
              <FieldLabel required>Account / Asset Name</FieldLabel>
              <Input
                placeholder="e.g., ICICI Current Account, Double-Head Cutting Machine, Owner Capital"
                value={form.account_name}
                onChange={(e) => setForm((prev) => ({ ...prev, account_name: e.target.value }))}
                required
              />
            </div>

            <div>
              <FieldLabel required>Amount / Value (₹)</FieldLabel>
              <Input
                type="number"
                step="0.01"
                min="0"
                placeholder="0.00"
                value={form.opening_balance}
                onChange={(e) => setForm((prev) => ({ ...prev, opening_balance: e.target.value }))}
                required
              />
            </div>

            <div>
              <FieldLabel required>
                {form.sub_type === 'Fixed Asset' ? 'Purchase Date' : 'As-of / Entry Date'}
              </FieldLabel>
              <Input
                type="date"
                value={form.sub_type === 'Fixed Asset' ? form.purchase_date || form.as_of_date : form.as_of_date}
                onChange={(e) => {
                  const val = e.target.value;
                  if (form.sub_type === 'Fixed Asset') {
                    setForm((prev) => ({ ...prev, purchase_date: val, as_of_date: val }));
                  } else {
                    setForm((prev) => ({ ...prev, as_of_date: val }));
                  }
                }}
                required
              />
            </div>

            {form.sub_type === 'Fixed Asset' && (
              <div className="sm:col-span-2">
                <FieldLabel>Annual Depreciation Rate (%, Optional)</FieldLabel>
                <Input
                  type="number"
                  step="0.5"
                  min="0"
                  max="100"
                  placeholder="e.g., 10 or 15 (leave 0 to exclude depreciation)"
                  value={form.depreciation_rate}
                  onChange={(e) => setForm((prev) => ({ ...prev, depreciation_rate: e.target.value }))}
                />
              </div>
            )}

            <div className="sm:col-span-2">
              <FieldLabel>Notes (Optional)</FieldLabel>
              <Textarea
                rows={2}
                placeholder="Serial number, bank branch, loan tenure, or remarks..."
                value={form.notes}
                onChange={(e) => setForm((prev) => ({ ...prev, notes: e.target.value }))}
              />
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                setModalOpen(false);
                setEditingId('');
              }}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? 'Saving...' : editingId ? 'Save Changes' : 'Save Account'}
            </Button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title="Delete Account / Asset"
        message={
          pendingDelete
            ? `Permanently delete "${pendingDelete.name}" from Google Sheets? Financial statements will recalculate immediately.`
            : ''
        }
        confirmLabel="Delete"
        danger
        loading={saving}
        onCancel={() => setPendingDelete(null)}
        onConfirm={handleDelete}
      />
    </div>
  );
}
