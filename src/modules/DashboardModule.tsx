import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
} from 'recharts';
import {
  ArrowUpRight,
  FolderKanban,
  RefreshCw,
  Scissors,
  ShoppingCart,
  Wallet,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { formatINR, todayISO } from '../../shared/types';
import { Button, Panel, StatusText } from '../components/ui/Primitives';

export interface DashboardData {
  period: string;
  refDate: string;
  salesSummary: {
    windowSalesExclGst: number;
    windowSalesInclGst: number;
    hardwareSalesExclGst: number;
    hardwareSalesInclGst: number;
    combinedSalesExclGst: number;
    combinedSalesInclGst: number;
    gstCollected: number;
    monthlySales: number;
    yearlySales: number;
    quotedValue: number;
    approvedValue: number;
    finalBilledValue: number;
    finalBillsCount: number;
    windowCollections: number;
    hardwareCollections: number;
    totalCustomerCollections: number;
    outstandingCustomerBalances: number;
    windowOutstanding: number;
    hardwareOutstanding: number;
  };
  financialSummary: {
    totalCustomerCollections: number;
    otherIncome: number;
    materialPurchaseCosts: number;
    materialConsumedCost: number;
    employeeWages: number;
    operatingExpenses: number;
    supplierOutstanding: number;
    customerOutstanding: number;
    estimatedGrossProfit: number;
    estimatedNetProfit: number;
    costDataComplete: boolean;
  };
  operational: {
    newEnquiries: number;
    awaitingConfirmation: number;
    measurementsPending: number;
    quotationsAwaitingApproval: number;
    advancesPending: number;
    fabricationInProgress: number;
    installationPending: number;
    finalBillsPending: number;
    outstandingPaymentsCount: number;
  };
  inventorySummary: {
    totalProducts: number;
    lowStockCount: number;
    outOfStockCount: number;
    totalStockQty: number;
    inventoryPurchaseValue: number;
    monthlyWastageCost: number;
    recentIssues: Array<Record<string, string>>;
    lowStockItems: Array<Record<string, string>>;
  };
  monthlySeries: Array<{
    month: string;
    windowSales: number;
    hardwareSales: number;
    collections: number;
    expenses: number;
  }>;
}

type PeriodKey = 'daily' | 'monthly' | 'yearly' | 'all';

// Client-side memory cache for instant tab switching & period toggling
const dashboardResponseCache = new Map<string, DashboardData>();

function formatCompactINR(value: number): string {
  const abs = Math.abs(value);
  const sign = value < 0 ? '-' : '';
  if (abs >= 10_000_000) return `${sign}₹${(abs / 10_000_000).toFixed(1)}Cr`;
  if (abs >= 100_000) return `${sign}₹${(abs / 100_000).toFixed(1)}L`;
  if (abs >= 1_000) return `${sign}₹${(abs / 1_000).toFixed(abs >= 10_000 ? 0 : 1)}k`;
  return `${sign}₹${Math.round(abs)}`;
}

function formatPeriodSummary(period: PeriodKey, refDate: string): string {
  if (period === 'all') return 'All-Time Performance';
  const [y, m, d] = refDate.split('-').map(Number);
  if (!y || !m) return refDate;
  const dt = new Date(y, (m || 1) - 1, d || 1);
  if (period === 'yearly') return `FY ${y} Overview`;
  if (period === 'monthly') {
    return `${dt.toLocaleString('en-IN', { month: 'long', year: 'numeric' })}`;
  }
  return dt.toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

function useContainerWidth(ref: React.RefObject<HTMLDivElement | null>): number {
  const [width, setWidth] = useState(0);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;

    const update = () => {
      const next = Math.floor(el.getBoundingClientRect().width);
      if (next > 0) setWidth((prev) => (prev === next ? prev : next));
    };

    update();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', update);
      return () => window.removeEventListener('resize', update);
    }

    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref]);

  return width;
}

export function DashboardModule({
  onNavigate,
}: {
  onNavigate: (tab: string, filter?: string) => void;
}) {
  const [period, setPeriod] = useState<PeriodKey>('monthly');
  const [refDate, setRefDate] = useState(todayISO());
  const cacheKey = `${period}:${refDate}`;
  const [data, setData] = useState<DashboardData | null>(() => dashboardResponseCache.get(cacheKey) || null);
  const [loading, setLoading] = useState(!dashboardResponseCache.has(cacheKey));
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [chartMode, setChartMode] = useState<'revenue' | 'cashflow'>('revenue');

  const chartBoxRef = useRef<HTMLDivElement | null>(null);
  const chartWidth = useContainerWidth(chartBoxRef);

  const loadDashboard = useCallback(
    async (forceRefresh = false) => {
      const key = `${period}:${refDate}`;
      const cached = dashboardResponseCache.get(key);
      if (cached && !forceRefresh) {
        setData(cached);
        setLoading(false);
        setRefreshing(true);
      } else if (!cached) {
        setLoading(true);
      } else {
        setRefreshing(true);
      }
      setError('');

      try {
        const qs = `period=${period}&date=${encodeURIComponent(refDate)}${forceRefresh ? '&refresh=1' : ''}`;
        const res = await apiRequest<DashboardData>(`/api/dashboard?${qs}`);
        dashboardResponseCache.set(key, res);
        setData(res);
      } catch (err) {
        if (!cached) {
          setError((err as Error).message);
        }
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [period, refDate]
  );

  useEffect(() => {
    loadDashboard(false);
  }, [loadDashboard]);

  const metrics = useMemo(() => {
    if (!data) return null;
    const { salesSummary: s, financialSummary: f, operational: op, inventorySummary: inv } = data;
    const totalBilledAndDue = s.totalCustomerCollections + s.outstandingCustomerBalances;
    const collectionRate = totalBilledAndDue > 0 ? Math.min(100, Math.round((s.totalCustomerCollections / totalBilledAndDue) * 100)) : 0;
    const grossMarginPct = s.combinedSalesExclGst > 0 ? Math.round((f.estimatedGrossProfit / s.combinedSalesExclGst) * 100) : 0;
    const netMarginPct = s.combinedSalesExclGst > 0 ? Math.round((f.estimatedNetProfit / s.combinedSalesExclGst) * 100) : 0;
    const totalPipelineOpen =
      op.newEnquiries +
      op.awaitingConfirmation +
      op.measurementsPending +
      op.quotationsAwaitingApproval +
      op.advancesPending +
      op.fabricationInProgress +
      op.installationPending +
      op.finalBillsPending +
      op.outstandingPaymentsCount;
    const healthyStockCount = Math.max(0, inv.totalProducts - inv.lowStockCount - inv.outOfStockCount);
    const healthyStockPct = inv.totalProducts > 0 ? Math.round((healthyStockCount / inv.totalProducts) * 100) : 100;
    return {
      collectionRate,
      grossMarginPct,
      netMarginPct,
      totalPipelineOpen,
      healthyStockCount,
      healthyStockPct,
    };
  }, [data]);

  if (loading && !data) {
    return (
      <div className="space-y-4 sm:space-y-5">
        <div className="h-14 bg-white border border-slate-200 rounded-xl animate-pulse" />
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-32 bg-white border border-slate-200 rounded-xl animate-pulse" />
          ))}
        </div>
        <div className="h-24 bg-white border border-slate-200 rounded-xl animate-pulse" />
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <div className="lg:col-span-2 h-80 bg-white border border-slate-200 rounded-xl animate-pulse" />
          <div className="h-80 bg-white border border-slate-200 rounded-xl animate-pulse" />
        </div>
      </div>
    );
  }

  if (error && !data) {
    return (
      <Panel title="Unable to Load Dashboard">
        <p className="text-sm text-red-700">{error}</p>
        <Button className="mt-3" onClick={() => loadDashboard(true)}>
          Retry
        </Button>
      </Panel>
    );
  }

  if (!data || !metrics) return null;
  const { salesSummary: s, financialSummary: f, operational: op, inventorySummary: inv } = data;

  const pipelineStages = [
    { label: 'New Enquiries', count: op.newEnquiries, tab: 'clients-projects', filter: 'enquiries' },
    { label: 'Awaiting Confirmation', count: op.awaitingConfirmation, tab: 'clients-projects', filter: 'awaiting' },
    { label: 'Measurements Pending', count: op.measurementsPending, tab: 'clients-projects', filter: 'measurement' },
    { label: 'Quotes for Approval', count: op.quotationsAwaitingApproval, tab: 'clients-projects', filter: 'quoted' },
    { label: 'Advances Pending', count: op.advancesPending, tab: 'clients-projects', filter: 'advance' },
    { label: 'In Fabrication', count: op.fabricationInProgress, tab: 'clients-projects', filter: 'fabrication' },
    { label: 'Installation Pending', count: op.installationPending, tab: 'clients-projects', filter: 'installation' },
    { label: 'Final Bills Pending', count: op.finalBillsPending, tab: 'clients-projects', filter: 'bill_pending' },
    { label: 'Payment Follow-ups', count: op.outstandingPaymentsCount, tab: 'clients-projects', filter: 'outstanding' },
  ];

  const chartHeight = 252;

  return (
    <div className="space-y-4 sm:space-y-5">
      {/* Executive Period Bar & Quick Navigation */}
      <section className="bg-white border border-slate-200 rounded-xl px-3.5 sm:px-5 py-3 sm:py-3.5">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          <div className="min-w-0">
            <h3 className="text-sm sm:text-base font-semibold text-slate-900 tracking-tight">
              {formatPeriodSummary(period, refDate)}
            </h3>
            <p className="text-[11px] sm:text-xs text-slate-500 mt-0.5">
              Window Fabrication &amp; Hardware Counter · Live Google Sheets Ledger
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex p-0.5 bg-slate-100 rounded-lg border border-slate-200/80">
              {(['daily', 'monthly', 'yearly', 'all'] as const).map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => setPeriod(p)}
                  className={`px-2.5 sm:px-3 py-1.5 text-[11px] sm:text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    period === p
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {p === 'all' ? 'All Time' : p.charAt(0).toUpperCase() + p.slice(1)}
                </button>
              ))}
            </div>

            {period !== 'all' && (
              <input
                type="date"
                value={refDate}
                onChange={(e) => setRefDate(e.target.value)}
                aria-label="Reference date"
                className="min-h-[34px] border border-slate-300 rounded-lg px-2.5 text-xs text-slate-800 bg-white font-num focus:border-slate-900 focus:outline-none"
              />
            )}

            <Button
              variant="secondary"
              size="sm"
              onClick={() => loadDashboard(true)}
              disabled={refreshing}
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              <span>{refreshing ? 'Syncing' : 'Refresh'}</span>
            </Button>
          </div>
        </div>

        {/* Direct Workspace Shortcuts */}
        <div className="mt-3 pt-2.5 border-t border-slate-100 flex items-center gap-2 overflow-x-auto no-scrollbar">
          <span className="text-[11px] font-medium text-slate-400 shrink-0 pr-1">Quick jump:</span>
          {[
            { label: 'Clients & Projects', tab: 'clients-projects', icon: FolderKanban },
            { label: 'Hardware Billing', tab: 'hardware-sales', icon: ShoppingCart },
            { label: 'Income & Expenses', tab: 'income-expenses', icon: Wallet },
            { label: 'Material Wastage', tab: 'material-usage', icon: Scissors },
          ].map((shortcut) => {
            const Icon = shortcut.icon;
            return (
              <button
                key={shortcut.tab}
                type="button"
                onClick={() => onNavigate(shortcut.tab)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] sm:text-xs font-medium text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-200/80 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Icon className="w-3.5 h-3.5 text-slate-500" />
                <span>{shortcut.label}</span>
              </button>
            );
          })}
        </div>
      </section>

      {/* Primary 4-Column Executive KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <button
          type="button"
          onClick={() => onNavigate('clients-projects')}
          className="group text-left bg-white border border-slate-200 rounded-xl p-3.5 sm:p-5 hover:border-slate-400 transition-colors cursor-pointer flex flex-col justify-between"
        >
          <div className="flex items-start justify-between gap-2">
            <span className="text-[11px] sm:text-xs font-medium text-slate-500">
              Window Sales (Excl. GST)
            </span>
            <ArrowUpRight className="w-3.5 h-3.5 text-slate-300 group-hover:text-slate-700 transition-colors shrink-0" />
          </div>
          <p className="text-lg sm:text-2xl font-bold text-slate-900 font-num tracking-tight mt-2 truncate">
            {formatINR(s.windowSalesExclGst)}
          </p>
          <p className="text-[11px] text-slate-500 font-num mt-2 pt-2 border-t border-slate-100 truncate">
            {s.finalBillsCount} {s.finalBillsCount === 1 ? 'bill' : 'bills'} · Incl. {formatINR(s.windowSalesInclGst)}
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('hardware-sales')}
          className="group text-left bg-white border border-slate-200 rounded-xl p-3.5 sm:p-5 hover:border-slate-400 transition-colors cursor-pointer flex flex-col justify-between"
        >
          <div className="flex items-start justify-between gap-2">
            <span className="text-[11px] sm:text-xs font-medium text-slate-500">
              Hardware Sales (Excl. GST)
            </span>
            <ArrowUpRight className="w-3.5 h-3.5 text-slate-300 group-hover:text-slate-700 transition-colors shrink-0" />
          </div>
          <p className="text-lg sm:text-2xl font-bold text-slate-900 font-num tracking-tight mt-2 truncate">
            {formatINR(s.hardwareSalesExclGst)}
          </p>
          <p className="text-[11px] text-slate-500 font-num mt-2 pt-2 border-t border-slate-100 truncate">
            Collected {formatINR(s.hardwareCollections)} · Due {formatINR(s.hardwareOutstanding)}
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('reports')}
          className="group text-left bg-white border border-slate-200 rounded-xl p-3.5 sm:p-5 hover:border-slate-400 transition-colors cursor-pointer flex flex-col justify-between"
        >
          <div className="flex items-start justify-between gap-2">
            <span className="text-[11px] sm:text-xs font-medium text-slate-500">
              Combined Revenue
            </span>
            <ArrowUpRight className="w-3.5 h-3.5 text-slate-300 group-hover:text-slate-700 transition-colors shrink-0" />
          </div>
          <p className="text-lg sm:text-2xl font-bold text-slate-900 font-num tracking-tight mt-2 truncate">
            {formatINR(s.combinedSalesExclGst)}
          </p>
          <p className="text-[11px] text-slate-500 font-num mt-2 pt-2 border-t border-slate-100 truncate">
            Month {formatCompactINR(s.monthlySales)} · Year {formatCompactINR(s.yearlySales)}
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('income-expenses')}
          className="group text-left bg-white border border-slate-200 rounded-xl p-3.5 sm:p-5 hover:border-slate-400 transition-colors cursor-pointer flex flex-col justify-between"
        >
          <div className="flex items-start justify-between gap-2">
            <span className="text-[11px] sm:text-xs font-medium text-slate-500">
              Collections &amp; Receivables
            </span>
            <ArrowUpRight className="w-3.5 h-3.5 text-slate-300 group-hover:text-slate-700 transition-colors shrink-0" />
          </div>
          <p className="text-lg sm:text-2xl font-bold text-emerald-700 font-num tracking-tight mt-2 truncate">
            {formatINR(s.totalCustomerCollections)}
          </p>
          <div className="mt-2 pt-2 border-t border-slate-100 space-y-1.5">
            <div className="flex items-center justify-between text-[11px] font-num">
              <span className="text-amber-700 font-medium truncate">
                Due {formatINR(s.outstandingCustomerBalances)}
              </span>
              <span className="text-slate-500 shrink-0 ml-2">{metrics.collectionRate}%</span>
            </div>
            <div className="h-1 w-full bg-slate-100 rounded-full overflow-hidden">
              <div
                className="h-full bg-emerald-600 rounded-full transition-all duration-300"
                style={{ width: `${metrics.collectionRate}%` }}
              />
            </div>
          </div>
        </button>
      </div>

      {/* 4-Stage Window Project Value Funnel */}
      <Panel
        title="Window Project Value Pipeline"
        subtitle="Quoted estimates and approved orders are tracked separately from final billed revenue."
      >
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 lg:gap-0 lg:divide-x divide-slate-200">
          {[
            {
              step: '01. Quoted (E)',
              value: s.quotedValue,
              note: 'Initial & revised estimates',
              tone: 'text-slate-900',
            },
            {
              step: '02. Approved (FE)',
              value: s.approvedValue,
              note:
                s.quotedValue > 0
                  ? `${Math.min(100, Math.round((s.approvedValue / s.quotedValue) * 100))}% of quoted`
                  : 'Confirmed final orders',
              tone: 'text-slate-900',
            },
            {
              step: '03. Final Billed',
              value: s.finalBilledValue,
              note: `${s.finalBillsCount} completed ${s.finalBillsCount === 1 ? 'bill' : 'bills'}`,
              tone: 'text-slate-900',
            },
            {
              step: '04. Cash Collected',
              value: s.windowCollections,
              note: `Window due ${formatINR(s.windowOutstanding)}`,
              tone: 'text-emerald-700',
            },
          ].map((col, idx) => (
            <div
              key={col.step}
              className={
                idx === 0
                  ? 'lg:pr-5'
                  : idx === 3
                  ? 'lg:pl-5'
                  : 'lg:px-5'
              }
            >
              <p className="text-[11px] sm:text-xs font-medium text-slate-500">{col.step}</p>
              <p className={`text-base sm:text-xl font-bold font-num mt-1 truncate ${col.tone}`}>
                {formatINR(col.value)}
              </p>
              <p className="text-[11px] text-slate-400 font-num mt-1 truncate">{col.note}</p>
            </div>
          ))}
        </div>
      </Panel>

      {/* Primary Analytical Row: 6-Month Chart (2 cols) + P&L Snapshot (1 col) */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 sm:gap-5 items-stretch">
        <Panel
          title="6-Month Financial Trend"
          subtitle={
            chartMode === 'revenue'
              ? 'Window sales vs Hardware sales (excl. GST) and cash collected'
              : 'Monthly customer cash collections compared against operating expenses'
          }
          action={
            <div className="inline-flex p-0.5 bg-slate-100 rounded-lg border border-slate-200/80">
              <button
                type="button"
                onClick={() => setChartMode('revenue')}
                className={`px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                  chartMode === 'revenue' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Sales &amp; Cash
              </button>
              <button
                type="button"
                onClick={() => setChartMode('cashflow')}
                className={`px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                  chartMode === 'cashflow' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Cash vs Expenses
              </button>
            </div>
          }
          className="lg:col-span-2 flex flex-col"
        >
          {/* Clean inline legend */}
          <div className="flex flex-wrap items-center gap-4 text-[11px] text-slate-600 mb-3">
            {chartMode === 'revenue' ? (
              <>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-xs bg-slate-900 inline-block" />
                  Window Sales
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-xs bg-blue-700 inline-block" />
                  Hardware Sales
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-xs bg-emerald-600 inline-block" />
                  Collections
                </span>
              </>
            ) : (
              <>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-xs bg-emerald-600 inline-block" />
                  Cash Collected
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-xs bg-amber-600 inline-block" />
                  Operating Expenses
                </span>
              </>
            )}
          </div>

          <div ref={chartBoxRef} className="w-full min-w-0" style={{ height: chartHeight }}>
            {chartWidth > 0 && (
              <BarChart
                width={chartWidth}
                height={chartHeight}
                data={data.monthlySeries}
                margin={{ top: 6, right: 8, left: 0, bottom: 0 }}
                barGap={3}
              >
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                <XAxis
                  dataKey="month"
                  axisLine={false}
                  tickLine={false}
                  tick={{ fontSize: 11, fill: '#64748b' }}
                />
                <YAxis
                  width={56}
                  axisLine={false}
                  tickLine={false}
                  tickFormatter={(v) => formatCompactINR(Number(v || 0))}
                  tick={{ fontSize: 11, fill: '#64748b' }}
                />
                <Tooltip
                  cursor={{ fill: '#f1f5f9' }}
                  formatter={(value) => formatINR(Number(value || 0))}
                  contentStyle={{
                    borderRadius: 10,
                    border: '1px solid #e2e8f0',
                    boxShadow: '0 4px 12px rgba(15, 23, 42, 0.08)',
                    fontSize: 12,
                  }}
                />
                {chartMode === 'revenue' ? (
                  <>
                    <Bar dataKey="windowSales" name="Window Sales" fill="#0f172a" radius={[4, 4, 0, 0]} maxBarSize={24} />
                    <Bar dataKey="hardwareSales" name="Hardware Sales" fill="#1d4ed8" radius={[4, 4, 0, 0]} maxBarSize={24} />
                    <Bar dataKey="collections" name="Collections" fill="#16a34a" radius={[4, 4, 0, 0]} maxBarSize={24} />
                  </>
                ) : (
                  <>
                    <Bar dataKey="collections" name="Cash Collected" fill="#16a34a" radius={[4, 4, 0, 0]} maxBarSize={28} />
                    <Bar dataKey="expenses" name="Operating Expenses" fill="#d97706" radius={[4, 4, 0, 0]} maxBarSize={28} />
                  </>
                )}
              </BarChart>
            )}
          </div>
        </Panel>

        <Panel
          title="Operating P&L Snapshot"
          subtitle="GST liability excluded from net revenue"
          action={
            <StatusText
              label={f.costDataComplete ? 'Verified Costs' : 'Estimated'}
              tone={f.costDataComplete ? 'success' : 'warning'}
            />
          }
          className="flex flex-col"
        >
          <div className="divide-y divide-slate-100 text-xs sm:text-sm">
            <div className="flex items-center justify-between py-2">
              <span className="text-slate-600">Customer Collections</span>
              <span className="font-semibold font-num text-emerald-700">{formatINR(f.totalCustomerCollections)}</span>
            </div>
            <div className="flex items-center justify-between py-2">
              <span className="text-slate-600">GST Collected (Tax Payable)</span>
              <span className="font-num text-slate-700">{formatINR(s.gstCollected)}</span>
            </div>
            <div className="flex items-center justify-between py-2">
              <span className="text-slate-600">Material Purchases</span>
              <span className="font-num text-slate-900">{formatINR(f.materialPurchaseCosts)}</span>
            </div>
            <div className="flex items-center justify-between py-2">
              <span className="text-slate-600">Employee Wages</span>
              <span className="font-num text-slate-900">{formatINR(f.employeeWages)}</span>
            </div>
            <div className="flex items-center justify-between py-2">
              <span className="text-slate-600">Operating Expenses</span>
              <span className="font-num text-slate-900">{formatINR(f.operatingExpenses)}</span>
            </div>
            <div className="flex items-center justify-between py-2">
              <span className="text-slate-600">Supplier Payable</span>
              <span className="font-num text-amber-700 font-medium">{formatINR(f.supplierOutstanding)}</span>
            </div>
            <div className="flex items-center justify-between py-2">
              <span className="text-slate-600">
                Gross Profit
                {s.combinedSalesExclGst > 0 && (
                  <span className="text-slate-400 font-num ml-1.5">({metrics.grossMarginPct}%)</span>
                )}
              </span>
              <span className="font-semibold font-num text-slate-900">{formatINR(f.estimatedGrossProfit)}</span>
            </div>
          </div>

          <div className="mt-3 pt-3 border-t border-slate-200 flex items-center justify-between">
            <div>
              <p className="text-xs sm:text-sm font-semibold text-slate-900">Net Operating Profit</p>
              <p className="text-[11px] text-slate-500 font-num">
                {s.combinedSalesExclGst > 0 ? `${metrics.netMarginPct}% net margin` : 'Excl. GST & capital assets'}
              </p>
            </div>
            <span
              className={`text-base sm:text-lg font-bold font-num ${
                f.estimatedNetProfit >= 0 ? 'text-emerald-700' : 'text-red-700'
              }`}
            >
              {formatINR(f.estimatedNetProfit)}
            </span>
          </div>
        </Panel>
      </div>

      {/* Bottom Operational Row: Workflow Queue + Inventory Health */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-5">
        <Panel
          title="Project Workflow Queue"
          subtitle={`${metrics.totalPipelineOpen} open action ${metrics.totalPipelineOpen === 1 ? 'item' : 'items'} · Select any stage to filter`}
          action={
            <Button variant="secondary" size="sm" onClick={() => onNavigate('clients-projects')}>
              Open Projects
            </Button>
          }
        >
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
            {pipelineStages.map((item) => {
              const hasActive = item.count > 0;
              return (
                <button
                  key={item.label}
                  type="button"
                  onClick={() => onNavigate(item.tab, item.filter)}
                  className={`group text-left p-3 rounded-lg border transition-colors cursor-pointer ${
                    hasActive
                      ? 'border-slate-300 bg-slate-50/70 hover:border-slate-500 hover:bg-slate-100/70'
                      : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span
                      className={`text-lg sm:text-xl font-bold font-num ${
                        hasActive ? 'text-slate-900' : 'text-slate-400'
                      }`}
                    >
                      {item.count}
                    </span>
                    <ArrowUpRight className="w-3.5 h-3.5 text-slate-300 group-hover:text-slate-700 transition-colors" />
                  </div>
                  <p className="text-[11px] sm:text-xs text-slate-600 mt-1 leading-snug">{item.label}</p>
                </button>
              );
            })}
          </div>
        </Panel>

        <Panel
          title="Inventory & Wastage Health"
          subtitle="Shared stock ledger across Hardware Counter & Window Fabrication"
          action={
            <Button variant="secondary" size="sm" onClick={() => onNavigate('inventory-rates')}>
              Manage Stock
            </Button>
          }
        >
          <div className="grid grid-cols-2 gap-2.5 mb-3.5">
            <button
              type="button"
              onClick={() => onNavigate('inventory-rates')}
              className="text-left p-3 rounded-lg border border-slate-200 hover:border-slate-400 transition-colors cursor-pointer"
            >
              <p className="text-[11px] text-slate-500">Active SKUs · Total Units</p>
              <p className="text-base sm:text-lg font-bold font-num text-slate-900 mt-0.5">
                {inv.totalProducts} <span className="text-xs font-normal text-slate-400">· {inv.totalStockQty} units</span>
              </p>
            </button>

            <button
              type="button"
              onClick={() => onNavigate('inventory-rates', 'low_stock')}
              className="text-left p-3 rounded-lg border border-slate-200 hover:border-slate-400 transition-colors cursor-pointer"
            >
              <p className="text-[11px] text-slate-500">Low Stock / Out of Stock</p>
              <p className="text-base sm:text-lg font-bold font-num text-amber-700 mt-0.5">
                {inv.lowStockCount} <span className="text-slate-300">/</span>{' '}
                <span className="text-red-700">{inv.outOfStockCount}</span>
              </p>
            </button>

            <div className="p-3 rounded-lg border border-slate-200">
              <p className="text-[11px] text-slate-500">Stock Valuation (Cost)</p>
              <p className="text-base sm:text-lg font-bold font-num text-slate-900 mt-0.5 truncate">
                {formatINR(inv.inventoryPurchaseValue)}
              </p>
            </div>

            <button
              type="button"
              onClick={() => onNavigate('material-usage')}
              className="text-left p-3 rounded-lg border border-slate-200 hover:border-slate-400 transition-colors cursor-pointer"
            >
              <p className="text-[11px] text-slate-500">Monthly Wastage Cost</p>
              <p className="text-base sm:text-lg font-bold font-num text-red-700 mt-0.5 truncate">
                {formatINR(inv.monthlyWastageCost)}
              </p>
            </button>
          </div>

          {inv.totalProducts > 0 && (
            <div className="mb-3.5">
              <div className="flex items-center justify-between text-[11px] text-slate-500 mb-1">
                <span>Stock Availability Health</span>
                <span className="font-num font-medium text-slate-700">
                  {metrics.healthyStockCount}/{inv.totalProducts} healthy ({metrics.healthyStockPct}%)
                </span>
              </div>
              <div className="h-1.5 w-full bg-slate-100 rounded-full overflow-hidden">
                <div
                  className="h-full bg-slate-900 rounded-full transition-all duration-300"
                  style={{ width: `${metrics.healthyStockPct}%` }}
                />
              </div>
            </div>
          )}

          {inv.lowStockItems.length > 0 ? (
            <div className="border-t border-slate-200 pt-3">
              <div className="flex items-center justify-between mb-2">
                <p className="text-xs font-semibold text-slate-800">Reorder Watchlist</p>
                <button
                  type="button"
                  onClick={() => onNavigate('inventory-rates', 'low_stock')}
                  className="text-[11px] font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
                >
                  View all
                </button>
              </div>
              <div className="divide-y divide-slate-100">
                {inv.lowStockItems.slice(0, 4).map((it) => (
                  <div key={it.id} className="flex items-center justify-between py-1.5 text-xs gap-2">
                    <span className="text-slate-700 truncate">{it.item_name}</span>
                    <span className="font-num text-amber-700 font-medium whitespace-nowrap">
                      {it.available_stock} / min {it.minimum_stock} {it.unit}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <p className="text-xs text-slate-500 border-t border-slate-200 pt-3">
              {inv.totalProducts === 0
                ? 'No inventory items yet. Import your workbook in Inventory & Rates or add products manually.'
                : 'All active inventory items are above minimum reorder thresholds.'}
            </p>
          )}
        </Panel>
      </div>
    </div>
  );
}
