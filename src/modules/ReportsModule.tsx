import { useEffect, useMemo, useState } from 'react';
import { ColumnDef } from '../components/ui/Primitives';
import { Download, FileSpreadsheet, RefreshCw } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { exportRowsToCsv, exportRowsToExcel } from '../lib/pdf';
import { formatDateDDMMYYYY, formatINR, todayISO } from '../../shared/types';
import { Button, DataTable, Panel, StatusText } from '../components/ui/Primitives';
import { MinimalLoader } from '../components/ui/MinimalLoader';
import {
  AssetsAccountsManager,
  FinancialStatementsData,
  ThreeFinancialStatementsView,
} from '../components/FinancialStatementsSection';

interface ProjectProfitRow {
  project_id: string;
  project_ref: string;
  title: string;
  customer_name: string;
  stage: string;
  sales_excl_gst: number;
  material_cost: number;
  direct_labour: number;
  other_project_costs: number;
  estimated_profit: number;
  cost_status: string;
}

type ReportTab =
  | 'statements'
  | 'accounts'
  | 'sales'
  | 'collections'
  | 'inventory'
  | 'payroll'
  | 'expenses'
  | 'profitability';

export function ReportsModule({
  onNotify,
}: {
  onNotify: (msg: string, tone?: 'info' | 'error') => void;
}) {
  const [tab, setTab] = useState<ReportTab>('statements');
  const [fromDate, setFromDate] = useState(() => `${todayISO().slice(0, 7)}-01`);
  const [toDate, setToDate] = useState(todayISO());
  const [loading, setLoading] = useState(true);
  const [statements, setStatements] = useState<FinancialStatementsData | null>(null);

  const [windowDocs, setWindowDocs] = useState<Array<Record<string, string>>>([]);
  const [hardwareSales, setHardwareSales] = useState<Array<Record<string, unknown>>>([]);
  const [payments, setPayments] = useState<Array<Record<string, string>>>([]);
  const [inventory, setInventory] = useState<Array<Record<string, string>>>([]);
  const [wastage, setWastage] = useState<Array<Record<string, string>>>([]);
  const [employees, setEmployees] = useState<Array<Record<string, string>>>([]);
  const [payroll, setPayroll] = useState<Array<Record<string, string>>>([]);
  const [expenses, setExpenses] = useState<Array<Record<string, string>>>([]);
  const [profitability, setProfitability] = useState<ProjectProfitRow[]>([]);

  const loadStatementsOnly = async (from = fromDate, to = toDate) => {
    try {
      const qs = new URLSearchParams();
      if (from) qs.set('from', from);
      if (to) qs.set('to', to);
      const stRes = await apiRequest<FinancialStatementsData>(`/api/financial-statements?${qs.toString()}`);
      setStatements(stRes);
    } catch (err) {
      onNotify((err as Error).message, 'error');
    }
  };

  const loadReports = async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (fromDate) qs.set('from', fromDate);
      if (toDate) qs.set('to', toDate);
      const [docsRes, hwRes, payRes, invRes, matRes, empRes, prRes, finRes, dashRes, stRes] = await Promise.all([
        apiRequest<{ documents: Array<Record<string, string>> }>('/api/window-documents'),
        apiRequest<{ sales: Array<Record<string, unknown>> }>('/api/hardware-sales'),
        apiRequest<{ payments: Array<Record<string, string>> }>('/api/customer-payments'),
        apiRequest<{ items: Array<Record<string, string>> }>('/api/inventory'),
        apiRequest<{ wastage: Array<Record<string, string>> }>('/api/material-operations'),
        apiRequest<{ employees: Array<Record<string, string>> }>('/api/employees'),
        apiRequest<{ payroll: Array<Record<string, string>> }>('/api/payroll'),
        apiRequest<{ expenses: Array<Record<string, string>> }>('/api/finance'),
        apiRequest<{ projectProfitability: ProjectProfitRow[] }>('/api/dashboard?period=all'),
        apiRequest<FinancialStatementsData>(`/api/financial-statements?${qs.toString()}`),
      ]);
      setWindowDocs(Array.isArray(docsRes.documents) ? docsRes.documents : []);
      setHardwareSales(Array.isArray(hwRes.sales) ? hwRes.sales : []);
      setPayments(Array.isArray(payRes.payments) ? payRes.payments : []);
      setInventory(Array.isArray(invRes.items) ? invRes.items : []);
      setWastage(Array.isArray(matRes.wastage) ? matRes.wastage : []);
      setEmployees(Array.isArray(empRes.employees) ? empRes.employees : []);
      setPayroll(Array.isArray(prRes.payroll) ? prRes.payroll : []);
      setExpenses(Array.isArray(finRes.expenses) ? finRes.expenses : []);
      setProfitability(Array.isArray(dashRes.projectProfitability) ? dashRes.projectProfitability : []);
      setStatements(stRes);
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadReports();
  }, []);

  useEffect(() => {
    if (!loading) {
      loadStatementsOnly(fromDate, toDate);
    }
  }, [fromDate, toDate]);

  const inRange = (dateStr?: string) => {
    if (!dateStr) return false;
    const d = dateStr.slice(0, 10);
    if (fromDate && d < fromDate) return false;
    if (toDate && d > toDate) return false;
    return true;
  };

  // Filtered datasets
  const finalWindowBills = useMemo(
    () =>
      windowDocs.filter(
        (d) => d.doc_type === 'B' && d.doc_status !== 'CANCELLED' && inRange(d.doc_date)
      ),
    [windowDocs, fromDate, toDate]
  );

  const filteredHwSales = useMemo(
    () =>
      hardwareSales.filter(
        (s) => s.status !== 'CANCELLED' && inRange(String(s.sale_date || ''))
      ),
    [hardwareSales, fromDate, toDate]
  );

  const filteredPayments = useMemo(
    () => payments.filter((p) => p.status !== 'REVERSED' && inRange(p.payment_date)),
    [payments, fromDate, toDate]
  );

  const filteredWastage = useMemo(
    () => wastage.filter((w) => inRange(w.wastage_date)),
    [wastage, fromDate, toDate]
  );

  const filteredPayroll = useMemo(
    () => payroll.filter((p) => inRange(p.payment_date || p.period_end)),
    [payroll, fromDate, toDate]
  );

  const filteredExpenses = useMemo(
    () => expenses.filter((e) => e.status !== 'REVERSED' && inRange(e.entry_date)),
    [expenses, fromDate, toDate]
  );

  // Combined Sales Rows
  const combinedSalesRows = useMemo(() => {
    const winRows = finalWindowBills.map((b) => ({
      date: b.doc_date,
      stream: 'Window Final Bill',
      doc_no: b.doc_no,
      customer: b.party_name || 'Customer',
      taxable: Number(b.taxable_value || 0),
      gst: Number(b.cgst || 0) + Number(b.sgst || 0) + Number(b.igst || 0),
      total: Number(b.grand_total || 0),
      balance: Number(b.balance_due || 0),
    }));
    const hwRows = filteredHwSales.map((h) => ({
      date: String(h.sale_date || ''),
      stream: 'Hardware Sale',
      doc_no: String(h.invoice_no || ''),
      customer: String(h.customer_name || 'Walk-in'),
      taxable: Number(h.taxable_amount || 0),
      gst: Number(h.cgst || 0) + Number(h.sgst || 0) + Number(h.igst || 0),
      total: Number(h.grand_total || 0),
      balance: Number(h.outstanding_amount || 0),
    }));
    return [...winRows, ...hwRows].sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  }, [finalWindowBills, filteredHwSales]);

  // Expense category breakdown
  const expenseByCategory = useMemo(() => {
    const map = new Map<string, { category: string; count: number; total: number }>();
    for (const e of filteredExpenses) {
      const cat = e.category || 'Miscellaneous';
      const cur = map.get(cat) || { category: cat, count: 0, total: 0 };
      cur.count += 1;
      cur.total += Number(e.amount || 0);
      map.set(cat, cur);
    }
    return Array.from(map.values()).sort((a, b) => b.total - a.total);
  }, [filteredExpenses]);

  const setPreset = (preset: 'month' | 'year' | 'all') => {
    const today = todayISO();
    if (preset === 'month') {
      setFromDate(`${today.slice(0, 7)}-01`);
      setToDate(today);
    } else if (preset === 'year') {
      setFromDate(`${today.slice(0, 4)}-01-01`);
      setToDate(today);
    } else {
      setFromDate('');
      setToDate('');
    }
  };

  const handleExport = (format: 'xlsx' | 'csv') => {
    let rows: Array<Record<string, unknown>> = [];
    let name = 'Report';
    if (tab === 'statements' && statements) {
      const { incomeStatement: is, balanceSheet: bs, cashFlowStatement: cf } = statements;
      rows = [
        { Statement: 'INCOME STATEMENT', Section: 'Revenue', Line_Item: 'Window Project Sales (Excl. GST)', Amount_INR: is.windowRevenue.toFixed(2) },
        { Statement: 'INCOME STATEMENT', Section: 'Revenue', Line_Item: 'Hardware Counter Sales (Excl. GST)', Amount_INR: is.hardwareRevenue.toFixed(2) },
        { Statement: 'INCOME STATEMENT', Section: 'Revenue', Line_Item: 'Other Operating Income', Amount_INR: is.otherIncome.toFixed(2) },
        { Statement: 'INCOME STATEMENT', Section: 'Revenue', Line_Item: 'Total Revenue', Amount_INR: is.totalRevenue.toFixed(2) },
        { Statement: 'INCOME STATEMENT', Section: 'COGS', Line_Item: 'Project Materials & Wastage', Amount_INR: is.projectMaterialsCost.toFixed(2) },
        { Statement: 'INCOME STATEMENT', Section: 'COGS', Line_Item: 'Hardware COGS', Amount_INR: is.hardwareCogs.toFixed(2) },
        { Statement: 'INCOME STATEMENT', Section: 'COGS', Line_Item: 'Direct Piecework Labour', Amount_INR: is.directLabour.toFixed(2) },
        { Statement: 'INCOME STATEMENT', Section: 'COGS', Line_Item: 'Total COGS', Amount_INR: is.totalCogs.toFixed(2) },
        { Statement: 'INCOME STATEMENT', Section: 'Profit', Line_Item: 'Gross Profit', Amount_INR: is.grossProfit.toFixed(2) },
        { Statement: 'INCOME STATEMENT', Section: 'Operating Expenses', Line_Item: 'Employee Salaries & Payroll', Amount_INR: is.payrollWages.toFixed(2) },
        ...is.expenseBreakdown.map((e) => ({
          Statement: 'INCOME STATEMENT',
          Section: 'Operating Expenses',
          Line_Item: e.category,
          Amount_INR: e.amount.toFixed(2),
        })),
        { Statement: 'INCOME STATEMENT', Section: 'Operating Expenses', Line_Item: 'Estimated Depreciation', Amount_INR: is.estimatedDepreciation.toFixed(2) },
        { Statement: 'INCOME STATEMENT', Section: 'Profit', Line_Item: 'Net Profit / (Loss)', Amount_INR: is.netProfitAfterDep.toFixed(2) },
        { Statement: 'BALANCE SHEET', Section: 'Current Assets', Line_Item: 'Cash & Bank Balances', Amount_INR: bs.assets.cashAndBank.total.toFixed(2) },
        { Statement: 'BALANCE SHEET', Section: 'Current Assets', Line_Item: 'Accounts Receivable', Amount_INR: bs.assets.accountsReceivable.toFixed(2) },
        { Statement: 'BALANCE SHEET', Section: 'Current Assets', Line_Item: 'Inventory on Hand', Amount_INR: bs.assets.inventoryValue.toFixed(2) },
        { Statement: 'BALANCE SHEET', Section: 'Current Assets', Line_Item: 'Employee Advances', Amount_INR: bs.assets.employeeAdvances.toFixed(2) },
        { Statement: 'BALANCE SHEET', Section: 'Current Assets', Line_Item: 'Total Current Assets', Amount_INR: bs.assets.totalCurrentAssets.toFixed(2) },
        { Statement: 'BALANCE SHEET', Section: 'Fixed Assets', Line_Item: 'Total Fixed Assets', Amount_INR: bs.assets.totalFixedAssets.toFixed(2) },
        { Statement: 'BALANCE SHEET', Section: 'Assets', Line_Item: 'TOTAL ASSETS', Amount_INR: bs.assets.totalAssets.toFixed(2) },
        { Statement: 'BALANCE SHEET', Section: 'Liabilities', Line_Item: 'Accounts Payable (Suppliers)', Amount_INR: bs.liabilities.accountsPayable.toFixed(2) },
        { Statement: 'BALANCE SHEET', Section: 'Liabilities', Line_Item: 'Net GST Payable', Amount_INR: bs.liabilities.gstPayable.toFixed(2) },
        { Statement: 'BALANCE SHEET', Section: 'Liabilities', Line_Item: 'Total Liabilities', Amount_INR: bs.liabilities.totalLiabilities.toFixed(2) },
        { Statement: 'BALANCE SHEET', Section: 'Equity', Line_Item: 'Retained Earnings', Amount_INR: bs.equity.retainedEarnings.toFixed(2) },
        { Statement: 'BALANCE SHEET', Section: 'Equity', Line_Item: 'Total Owner Equity', Amount_INR: bs.equity.totalEquity.toFixed(2) },
        { Statement: 'BALANCE SHEET', Section: 'Summary', Line_Item: 'TOTAL LIABILITIES & EQUITY', Amount_INR: bs.totalLiabilitiesAndEquity.toFixed(2) },
        { Statement: 'CASH FLOW', Section: 'Operating', Line_Item: 'Net Cash from Operating Activities', Amount_INR: cf.netOperatingCash.toFixed(2) },
        { Statement: 'CASH FLOW', Section: 'Investing', Line_Item: 'Net Cash from Investing Activities', Amount_INR: cf.netInvestingCash.toFixed(2) },
        { Statement: 'CASH FLOW', Section: 'Financing', Line_Item: 'Net Cash from Financing Activities', Amount_INR: cf.netFinancingCash.toFixed(2) },
        { Statement: 'CASH FLOW', Section: 'Summary', Line_Item: 'Opening Cash Balance', Amount_INR: cf.openingCashBalance.toFixed(2) },
        { Statement: 'CASH FLOW', Section: 'Summary', Line_Item: 'Closing Cash Balance', Amount_INR: cf.closingCashBalance.toFixed(2) },
      ];
      name = 'Financial_Statements';
    } else if (tab === 'accounts' && statements) {
      rows = (statements.accounts || []).map((a) => ({
        Code: a.account_code,
        Name: a.account_name,
        Type: a.account_type,
        Sub_Category: a.sub_type,
        Date: formatDateDDMMYYYY(a.purchase_date || a.as_of_date),
        Amount_INR: Number(a.current_balance || a.opening_balance || 0).toFixed(2),
        Depreciation_Pct: a.depreciation_rate || '0',
        Notes: a.notes || '',
      }));
      name = 'Assets_and_Accounts';
    } else if (tab === 'sales') {
      rows = combinedSalesRows.map((r) => ({
        Date: formatDateDDMMYYYY(r.date),
        Stream: r.stream,
        Document_No: r.doc_no,
        Customer: r.customer,
        Taxable_Excl_GST: r.taxable.toFixed(2),
        GST: r.gst.toFixed(2),
        Grand_Total: r.total.toFixed(2),
        Balance_Due: r.balance.toFixed(2),
      }));
      name = 'Sales_Report';
    } else if (tab === 'collections') {
      rows = filteredPayments.map((p) => ({
        Date: formatDateDDMMYYYY(p.payment_date),
        Receipt_No: p.receipt_no,
        Source: p.source_type,
        Category: p.payment_category,
        Method: p.payment_method,
        Reference: p.reference_no,
        Amount: Number(p.amount || 0).toFixed(2),
      }));
      name = 'Collections_Report';
    } else if (tab === 'inventory') {
      rows = inventory.map((i) => ({
        Code: i.item_code,
        Item_Name: i.item_name,
        Category: i.category,
        Unit: i.unit,
        Available_Stock: Number(i.available_stock || 0),
        Minimum_Stock: Number(i.minimum_stock || 0),
        Cost_Price: Number(i.cost_price || 0).toFixed(2),
        Selling_Price: Number(i.selling_price || 0).toFixed(2),
        Stock_Value: (Number(i.available_stock || 0) * Number(i.cost_price || 0)).toFixed(2),
      }));
      name = 'Inventory_Valuation_Report';
    } else if (tab === 'payroll') {
      rows = filteredPayroll.map((p) => ({
        Payroll_No: p.payroll_no,
        Employee: p.employee_name,
        Payment_Type: p.payment_type,
        Period: `${p.period_start} to ${p.period_end}`,
        Payable_Days: p.payable_days,
        Piecework_SqFt: p.piecework_sqft,
        Gross_Earnings: Number(p.gross_earnings || 0).toFixed(2),
        Advance_Deduction: Number(p.advance_deduction || 0).toFixed(2),
        Net_Salary: Number(p.net_salary || 0).toFixed(2),
        Status: p.payment_status,
      }));
      name = 'Payroll_Report';
    } else if (tab === 'expenses') {
      rows = filteredExpenses.map((e) => ({
        Date: formatDateDDMMYYYY(e.entry_date),
        Category: e.category,
        Payee: e.payee_name,
        Description: e.description,
        Method: e.payment_method,
        Reference: e.reference_no,
        Amount: Number(e.amount || 0).toFixed(2),
      }));
      name = 'Expenses_Report';
    } else if (tab === 'profitability') {
      rows = profitability.map((p) => ({
        Project_Ref: p.project_ref,
        Project: p.title,
        Customer: p.customer_name,
        Stage: p.stage,
        Final_Sales_Excl_GST: p.sales_excl_gst.toFixed(2),
        Material_Cost: p.material_cost.toFixed(2),
        Direct_Labour: p.direct_labour.toFixed(2),
        Other_Project_Costs: p.other_project_costs.toFixed(2),
        Estimated_Profit: p.estimated_profit.toFixed(2),
        Cost_Status: p.cost_status,
      }));
      name = 'Project_Profitability_Report';
    }

    if (rows.length === 0) {
      onNotify('No rows available to export for this filter', 'error');
      return;
    }
    if (format === 'xlsx') {
      exportRowsToExcel(rows, name, `${name}_${todayISO()}.xlsx`);
    } else {
      exportRowsToCsv(rows, `${name}_${todayISO()}.csv`);
    }
    onNotify(`Exported ${rows.length} rows to ${format.toUpperCase()}`);
  };

  // Totals
  const winTaxable = finalWindowBills.reduce((s, d) => s + Number(d.taxable_value || 0), 0);
  const hwTaxable = filteredHwSales.reduce((s, h) => s + Number(h.taxable_amount || 0), 0);
  const totalCollections = filteredPayments.reduce((s, p) => s + Number(p.amount || 0), 0);
  const totalStockValue = inventory.reduce(
    (s, i) => s + Number(i.available_stock || 0) * Number(i.cost_price || 0),
    0
  );
  const totalWastageCost = filteredWastage.reduce((s, w) => s + Number(w.estimated_cost || 0), 0);
  const totalPayrollGross = filteredPayroll.reduce((s, p) => s + Number(p.gross_earnings || 0), 0);
  const totalAdvancesOutstanding = employees.reduce((s, e) => s + Number(e.advance_balance || 0), 0);
  const totalExpensesAmt = filteredExpenses.reduce((s, e) => s + Number(e.amount || 0), 0);

  const salesCols = useMemo<ColumnDef<(typeof combinedSalesRows)[number], unknown>[]>(
    () => [
      { header: 'Date', accessorKey: 'date', cell: ({ getValue }) => <span className="font-num">{formatDateDDMMYYYY(String(getValue() || ''))}</span> },
      { header: 'Stream', accessorKey: 'stream', cell: ({ getValue }) => <StatusText label={String(getValue())} tone={String(getValue()).includes('Window') ? 'info' : 'neutral'} /> },
      { header: 'Doc No.', accessorKey: 'doc_no', cell: ({ getValue }) => <span className="font-num font-semibold">{String(getValue())}</span> },
      { header: 'Customer', accessorKey: 'customer' },
      { header: 'Taxable (Excl. GST)', accessorKey: 'taxable', cell: ({ getValue }) => <span className="font-num">{formatINR(Number(getValue() || 0))}</span> },
      { header: 'GST', accessorKey: 'gst', cell: ({ getValue }) => <span className="font-num">{formatINR(Number(getValue() || 0))}</span> },
      { header: 'Grand Total', accessorKey: 'total', cell: ({ getValue }) => <span className="font-num font-semibold">{formatINR(Number(getValue() || 0))}</span> },
      { header: 'Balance Due', accessorKey: 'balance', cell: ({ getValue }) => <span className="font-num text-amber-700">{formatINR(Number(getValue() || 0))}</span> },
    ],
    []
  );

  const profitCols = useMemo<ColumnDef<ProjectProfitRow, unknown>[]>(
    () => [
      { header: 'Ref', accessorKey: 'project_ref', cell: ({ getValue }) => <span className="font-num font-semibold">{String(getValue())}</span> },
      {
        header: 'Project & Customer',
        accessorKey: 'title',
        cell: ({ row }) => (
          <div>
            <p className="font-medium text-slate-900">{row.original.title}</p>
            <p className="text-xs text-slate-500">{row.original.customer_name} · {row.original.stage}</p>
          </div>
        ),
      },
      { header: 'Sales (Excl. GST)', accessorKey: 'sales_excl_gst', cell: ({ getValue }) => <span className="font-num">{formatINR(Number(getValue() || 0))}</span> },
      { header: 'Material Cost', accessorKey: 'material_cost', cell: ({ getValue }) => <span className="font-num">{formatINR(Number(getValue() || 0))}</span> },
      { header: 'Direct Labour', accessorKey: 'direct_labour', cell: ({ getValue }) => <span className="font-num">{formatINR(Number(getValue() || 0))}</span> },
      { header: 'Other Costs', accessorKey: 'other_project_costs', cell: ({ getValue }) => <span className="font-num">{formatINR(Number(getValue() || 0))}</span> },
      {
        header: 'Est. Profit',
        accessorKey: 'estimated_profit',
        cell: ({ getValue }) => {
          const v = Number(getValue() || 0);
          return <span className={`font-num font-semibold ${v >= 0 ? 'text-emerald-700' : 'text-red-700'}`}>{formatINR(v)}</span>;
        },
      },
      {
        header: 'Cost Completeness',
        accessorKey: 'cost_status',
        cell: ({ getValue }) => {
          const s = String(getValue() || '');
          const tone = s === 'Calculated' ? 'success' : s === 'Unbilled' ? 'neutral' : 'warning';
          return <StatusText label={s} tone={tone} />;
        },
      },
    ],
    []
  );

  const tabs: Array<{ id: ReportTab; label: string }> = [
    { id: 'statements', label: 'Financial Statements' },
    { id: 'accounts', label: 'Assets & Accounts' },
    { id: 'sales', label: 'Sales Reports' },
    { id: 'collections', label: 'Collections' },
    { id: 'inventory', label: 'Inventory & Wastage' },
    { id: 'payroll', label: 'Employees & Payroll' },
    { id: 'expenses', label: 'Expenses' },
    { id: 'profitability', label: 'Project Profitability' },
  ];

  if (loading && !statements) {
    return <MinimalLoader label="Loading reports..." />;
  }

  return (
    <div className="space-y-6">
      {/* Filter & Export Bar */}
      <Panel
        title="Business Reports & Data Exports"
        subtitle="All figures are calculated strictly from live Google Sheets transactions without estimated placeholders."
        action={
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="secondary" size="sm" onClick={() => handleExport('xlsx')}>
              <FileSpreadsheet className="w-3.5 h-3.5" />
              Export Excel
            </Button>
            <Button variant="secondary" size="sm" onClick={() => handleExport('csv')}>
              <Download className="w-3.5 h-3.5" />
              Export CSV
            </Button>
            <Button variant="secondary" size="sm" onClick={loadReports} disabled={loading}>
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </Button>
          </div>
        }
      >
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3.5">
          <div className="overflow-x-auto no-scrollbar -mx-4 px-4 sm:mx-0 sm:px-0">
            <div className="flex flex-nowrap sm:flex-wrap items-center gap-1.5 min-w-max sm:min-w-0">
              {tabs.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setTab(t.id)}
                  className={`px-3 py-2 sm:py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                    tab === t.id
                      ? 'bg-slate-900 text-white'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <div className="flex items-center gap-1.5 flex-1 sm:flex-initial">
              <span className="text-slate-500 font-medium">From</span>
              <input
                type="date"
                value={fromDate}
                onChange={(e) => setFromDate(e.target.value)}
                className="flex-1 sm:flex-initial min-h-[38px] sm:min-h-[34px] rounded-lg border border-slate-300 px-2.5 py-1 text-sm sm:text-xs font-num text-slate-900"
              />
            </div>
            <div className="flex items-center gap-1.5 flex-1 sm:flex-initial">
              <span className="text-slate-500 font-medium">To</span>
              <input
                type="date"
                value={toDate}
                onChange={(e) => setToDate(e.target.value)}
                className="flex-1 sm:flex-initial min-h-[38px] sm:min-h-[34px] rounded-lg border border-slate-300 px-2.5 py-1 text-sm sm:text-xs font-num text-slate-900"
              />
            </div>
            <div className="flex items-center gap-1">
              <Button variant="ghost" size="sm" onClick={() => setPreset('month')}>
                Month
              </Button>
              <Button variant="ghost" size="sm" onClick={() => setPreset('year')}>
                Year
              </Button>
              <Button variant="ghost" size="sm" onClick={() => setPreset('all')}>
                All
              </Button>
            </div>
          </div>
        </div>
      </Panel>

      {/* 3 Main Financial Statements */}
      <div key={tab} className="animate-tab-enter space-y-6">
      {tab === 'statements' && (
        <ThreeFinancialStatementsView
          data={statements}
          loading={loading}
          onOpenAccounts={() => setTab('accounts')}
        />
      )}

      {/* Assets & Accounts Register */}
      {tab === 'accounts' && (
        <AssetsAccountsManager
          accounts={statements?.accounts || []}
          onChanged={() => loadStatementsOnly(fromDate, toDate)}
          onNotify={onNotify}
        />
      )}

      {/* Sales Reports */}
      {tab === 'sales' && (
        <Panel
          title="Sales Summary (Window Final B Bills vs Hardware Sales)"
          subtitle="Estimates (E / FE) are excluded from completed sales revenue."
        >
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-5">
            <div className="border border-slate-200 rounded-lg p-3.5">
              <p className="text-xs text-slate-500">Window Final Sales (Excl. GST)</p>
              <p className="text-xl font-bold font-num text-slate-900 mt-1">{formatINR(winTaxable)}</p>
              <p className="text-xs text-slate-500 mt-0.5">{finalWindowBills.length} Final B bills</p>
            </div>
            <div className="border border-slate-200 rounded-lg p-3.5">
              <p className="text-xs text-slate-500">Hardware Counter Sales (Excl. GST)</p>
              <p className="text-xl font-bold font-num text-slate-900 mt-1">{formatINR(hwTaxable)}</p>
              <p className="text-xs text-slate-500 mt-0.5">{filteredHwSales.length} Hardware bills</p>
            </div>
            <div className="border border-slate-200 rounded-lg p-3.5 bg-slate-50">
              <p className="text-xs text-slate-600">Combined Revenue (Excl. GST)</p>
              <p className="text-xl font-bold font-num text-slate-900 mt-1">{formatINR(winTaxable + hwTaxable)}</p>
            </div>
          </div>

          <DataTable
            data={combinedSalesRows}
            columns={salesCols}
            searchPlaceholder="Search by bill number, stream, or customer..."
            emptyTitle="No finalized sales in selected date range"
          />
        </Panel>
      )}

      {/* Collections Report */}
      {tab === 'collections' && (
        <Panel
          title="Customer Collections Ledger"
          subtitle={`Total collected in selected period: ${formatINR(totalCollections)}`}
        >
          <DataTable
            data={filteredPayments}
            columns={[
              { header: 'Date', accessorKey: 'payment_date', cell: ({ getValue }) => <span className="font-num">{formatDateDDMMYYYY(String(getValue() || ''))}</span> },
              { header: 'Receipt No.', accessorKey: 'receipt_no', cell: ({ getValue }) => <span className="font-num font-semibold">{String(getValue())}</span> },
              { header: 'Stream', accessorKey: 'source_type', cell: ({ getValue }) => <StatusText label={String(getValue()) === 'WINDOW_PROJECT' ? 'Window Project' : 'Hardware Sale'} tone="info" /> },
              { header: 'Category', accessorKey: 'payment_category' },
              { header: 'Method', accessorKey: 'payment_method' },
              { header: 'Reference', accessorKey: 'reference_no', cell: ({ getValue }) => String(getValue() || '—') },
              { header: 'Amount', accessorKey: 'amount', cell: ({ getValue }) => <span className="font-num font-semibold text-emerald-700">{formatINR(Number(getValue() || 0))}</span> },
            ]}
            searchPlaceholder="Search receipts by number, method, reference..."
            emptyTitle="No collections recorded in selected range"
          />
        </Panel>
      )}

      {/* Inventory & Wastage */}
      {tab === 'inventory' && (
        <div className="space-y-6">
          <Panel
            title="Inventory Stock Valuation"
            subtitle={`Active SKUs: ${inventory.length} · Purchase-Cost Stock Value: ${formatINR(totalStockValue)} · Wastage in Period: ${formatINR(totalWastageCost)}`}
          >
            <DataTable
              data={inventory}
              columns={[
                { header: 'Code', accessorKey: 'item_code', cell: ({ getValue }) => <span className="font-num font-semibold">{String(getValue())}</span> },
                { header: 'Item Name', accessorKey: 'item_name' },
                { header: 'Unit', accessorKey: 'unit' },
                {
                  header: 'Available',
                  accessorKey: 'available_stock',
                  cell: ({ row }) => {
                    const avail = Number(row.original.available_stock || 0);
                    const min = Number(row.original.minimum_stock || 0);
                    return (
                      <span className={`font-num font-semibold ${avail <= 0 ? 'text-red-700' : avail <= min ? 'text-amber-700' : 'text-slate-900'}`}>
                        {avail}
                      </span>
                    );
                  },
                },
                { header: 'Cost Price', accessorKey: 'cost_price', cell: ({ getValue }) => <span className="font-num">{formatINR(Number(getValue() || 0))}</span> },
                {
                  header: 'Stock Value',
                  id: 'stock_value',
                  cell: ({ row }) => (
                    <span className="font-num font-semibold">
                      {formatINR(Number(row.original.available_stock || 0) * Number(row.original.cost_price || 0))}
                    </span>
                  ),
                },
              ]}
              searchPlaceholder="Search inventory items..."
              emptyTitle="No active inventory items"
            />
          </Panel>

          <Panel title="Material Wastage Report (Selected Period)">
            <DataTable
              data={filteredWastage}
              columns={[
                { header: 'Date', accessorKey: 'wastage_date', cell: ({ getValue }) => <span className="font-num">{formatDateDDMMYYYY(String(getValue() || ''))}</span> },
                { header: 'Material', accessorKey: 'item_name' },
                { header: 'Quantity', accessorKey: 'quantity', cell: ({ row }) => <span className="font-num">{row.original.quantity} {row.original.unit}</span> },
                { header: 'Reason', accessorKey: 'reason' },
                { header: 'Est. Cost', accessorKey: 'estimated_cost', cell: ({ getValue }) => <span className="font-num text-red-700 font-semibold">{formatINR(Number(getValue() || 0))}</span> },
              ]}
              searchPlaceholder="Search wastage logs..."
              emptyTitle="No wastage recorded in selected period"
            />
          </Panel>
        </div>
      )}

      {/* Employees & Payroll */}
      {tab === 'payroll' && (
        <Panel
          title="Payroll & Employee Advances Summary"
          subtitle={`Gross Payroll in Period: ${formatINR(totalPayrollGross)} · Active Staff Outstanding Advances: ${formatINR(totalAdvancesOutstanding)}`}
        >
          <DataTable
            data={filteredPayroll}
            columns={[
              { header: 'Slip No.', accessorKey: 'payroll_no', cell: ({ getValue }) => <span className="font-num font-semibold">{String(getValue())}</span> },
              { header: 'Employee', accessorKey: 'employee_name' },
              { header: 'Type', accessorKey: 'payment_type' },
              { header: 'Period', id: 'period', cell: ({ row }) => <span className="font-num text-xs">{formatDateDDMMYYYY(row.original.period_start)} – {formatDateDDMMYYYY(row.original.period_end)}</span> },
              { header: 'Gross', accessorKey: 'gross_earnings', cell: ({ getValue }) => <span className="font-num">{formatINR(Number(getValue() || 0))}</span> },
              { header: 'Adv. Deducted', accessorKey: 'advance_deduction', cell: ({ getValue }) => <span className="font-num text-amber-700">{formatINR(Number(getValue() || 0))}</span> },
              { header: 'Net Salary', accessorKey: 'net_salary', cell: ({ getValue }) => <span className="font-num font-semibold text-emerald-700">{formatINR(Number(getValue() || 0))}</span> },
              { header: 'Status', accessorKey: 'payment_status', cell: ({ getValue }) => <StatusText label={String(getValue())} tone={String(getValue()) === 'Paid' ? 'success' : 'warning'} /> },
            ]}
            searchPlaceholder="Search payroll statements..."
            emptyTitle="No payroll records in selected period"
          />
        </Panel>
      )}

      {/* Expenses Report */}
      {tab === 'expenses' && (
        <Panel
          title="Operating Expense Analysis"
          subtitle={`Total Operating Expenses in Period: ${formatINR(totalExpensesAmt)}`}
        >
          {expenseByCategory.length > 0 && (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3 mb-5">
              {expenseByCategory.map((c) => (
                <div key={c.category} className="border border-slate-200 rounded-lg p-3">
                  <p className="text-xs text-slate-500 truncate">{c.category}</p>
                  <p className="text-base font-bold font-num text-slate-900 mt-1">{formatINR(c.total)}</p>
                  <p className="text-xs text-slate-500">{c.count} entries</p>
                </div>
              ))}
            </div>
          )}
          <DataTable
            data={filteredExpenses}
            columns={[
              { header: 'Date', accessorKey: 'entry_date', cell: ({ getValue }) => <span className="font-num">{formatDateDDMMYYYY(String(getValue() || ''))}</span> },
              { header: 'Category', accessorKey: 'category' },
              { header: 'Description', accessorKey: 'description' },
              { header: 'Method', accessorKey: 'payment_method' },
              { header: 'Amount', accessorKey: 'amount', cell: ({ getValue }) => <span className="font-num font-semibold text-red-700">{formatINR(Number(getValue() || 0))}</span> },
            ]}
            searchPlaceholder="Search expenses..."
            emptyTitle="No expenses in selected period"
          />
        </Panel>
      )}

      {/* Project Profitability */}
      {tab === 'profitability' && (
        <Panel
          title="Project-Wise Estimated Profitability"
          subtitle="Formula: Final B Bill Sales (Excl. GST) − Issued/Consumed Material Cost − Direct Piecework Labour − Linked Project Expenses. Projects with missing material cost prices are explicitly flagged."
        >
          <DataTable
            data={profitability}
            columns={profitCols}
            searchPlaceholder="Search projects by ref, title, or customer..."
            emptyTitle="No projects recorded yet"
          />
        </Panel>
      )}
      </div>
    </div>
  );
}
