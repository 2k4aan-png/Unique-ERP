import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BarChart,
  Bar,
  Cell,
  ReferenceLine,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
} from 'recharts';
import {
  ArrowRight,
  ArrowUpRight,
  FolderKanban,
  RefreshCw,
  Send,
  ShoppingCart,
  Tag,
  Wallet,
} from 'lucide-react';
import { apiRequest, onApiMutation } from '../lib/api';
import { formatINR, todayISO } from '../../shared/types';
import { Button, Input, Panel, StatusText } from '../components/ui/Primitives';
import { MinimalLoader } from '../components/ui/MinimalLoader';

export interface DailyWorkItem {
  id: string;
  type: 'Measurement' | 'Installation' | 'Fabrication' | 'Piecework' | 'Active Job';
  title: string;
  subtitle: string;
  stage: string;
  targetTab: string;
  targetFilter?: string;
}

export interface PendingProjectItem {
  id: string;
  projectRef: string;
  customerName: string;
  title: string;
  area: string;
  stage: string;
  daysWaiting: number;
  balanceDue: number;
  reason: string;
  category: string;
  urgency: 'high' | 'medium' | 'normal';
}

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
    materialCostCut: number;
    employeeWages: number;
    operatingExpenses: number;
    totalCosts: number;
    supplierPaymentsInPeriod: number;
    supplierOutstanding: number;
    workerPayables: number;
    customerOutstanding: number;
    estimatedGrossProfit: number;
    estimatedNetProfit: number;
    netCashFlow: number;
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
    stageCounts?: Array<{ id: string; name: string; order: number; count: number }>;
  };
  dailyOperations: {
    todayDate: string;
    attendanceToday: {
      totalStaff: number;
      presentCount: number;
      halfDayCount: number;
      absentCount: number;
      presentNames: string[];
    };
    todayHardwareBillsCount: number;
    todayHardwareSalesTotal: number;
    todayCollectionsTotal: number;
    todayExpensesTotal: number;
    activeWorkToday: DailyWorkItem[];
    pendingProjects: PendingProjectItem[];
    totalPendingCount: number;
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
    netProfit: number;
  }>;
}

interface BusinessAdvisorResult {
  headline: string;
  healthStatus: 'Strong' | 'Steady' | 'Needs Attention' | 'At Risk';
  summary: string;
  quickAnswer?: string;
  profitLevers: Array<{
    title: string;
    category: 'Revenue Growth' | 'Cash Collection' | 'Cost Control' | 'Operations';
    impact: string;
    why: string;
    nextStep: string;
    targetTab:
      | 'clients-projects'
      | 'hardware-sales'
      | 'suppliers-purchases'
      | 'payroll'
      | 'income-expenses'
      | 'rates';
  }>;
  bottlenecks: Array<{
    projectOrArea: string;
    issue: string;
    fix: string;
  }>;
  generatedAt: string;
}

type PeriodKey = 'daily' | 'monthly' | 'yearly' | 'all';

const dashboardResponseCache = new Map<string, DashboardData>();
const advisorResponseCache = new Map<string, BusinessAdvisorResult>();
let dashboardNeedsServerRefresh = false;

onApiMutation(() => {
  dashboardResponseCache.clear();
  advisorResponseCache.clear();
  dashboardNeedsServerRefresh = true;
});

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

function useMeasuredWidth(el: HTMLDivElement | null): number {
  const [width, setWidth] = useState(0);

  useEffect(() => {
    if (!el) return;

    const update = () => {
      const next = Math.floor(el.getBoundingClientRect().width);
      if (next > 0) setWidth((prev) => (prev === next ? prev : next));
    };

    update();
    const rafId = window.requestAnimationFrame(update);

    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', update);
      return () => {
        window.cancelAnimationFrame(rafId);
        window.removeEventListener('resize', update);
      };
    }

    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => {
      window.cancelAnimationFrame(rafId);
      observer.disconnect();
    };
  }, [el]);

  return width;
}

const TAB_LABELS: Record<string, string> = {
  'clients-projects': 'Clients & Projects',
  'hardware-sales': 'Hardware Sales',
  'suppliers-purchases': 'Suppliers & Purchases',
  payroll: 'Payroll',
  'income-expenses': 'Income & Expenses',
  rates: 'Rates',
};

const QUICK_QUESTIONS = [
  'How can we make more profit this month?',
  'Which customers should we follow up for cash today?',
  'Why are our projects stuck and how do we finish them faster?',
];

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
  const [chartMode, setChartMode] = useState<'revenue' | 'cashflow' | 'profit'>('revenue');
  const [pendingFilter, setPendingFilter] = useState<'all' | 'high' | 'payment' | 'work'>('all');

  // Stateful callback ref fixes the blank chart bug when container mounts after async data load
  const [chartEl, setChartEl] = useState<HTMLDivElement | null>(null);
  const chartWidth = useMeasuredWidth(chartEl);

  // AI Business Advisor state
  const [advisor, setAdvisor] = useState<BusinessAdvisorResult | null>(
    () => advisorResponseCache.get(cacheKey) || null
  );
  const [advisorLoading, setAdvisorLoading] = useState(false);
  const [advisorError, setAdvisorError] = useState('');
  const [questionInput, setQuestionInput] = useState('');
  const [lastAskedQuestion, setLastAskedQuestion] = useState('');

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
        const shouldBypassServerCache = forceRefresh || dashboardNeedsServerRefresh;
        const qs = `period=${period}&date=${encodeURIComponent(refDate)}${shouldBypassServerCache ? '&refresh=1' : ''}`;
        const res = await apiRequest<DashboardData>(`/api/dashboard?${qs}`);
        dashboardNeedsServerRefresh = false;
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

  const loadAdvisorInsights = useCallback(
    async (options?: { question?: string; forceRefresh?: boolean }) => {
      const q = (options?.question || '').trim();
      const key = `${period}:${refDate}`;
      if (!q && !options?.forceRefresh) {
        const cached = advisorResponseCache.get(key);
        if (cached) {
          setAdvisor(cached);
          setAdvisorError('');
          return;
        }
      }
      setAdvisorLoading(true);
      setAdvisorError('');
      setLastAskedQuestion(q);
      try {
        const res = await apiRequest<{ insights: BusinessAdvisorResult }>('/api/dashboard/ai-insights', {
          method: 'POST',
          body: {
            period,
            date: refDate,
            question: q || undefined,
            refresh: Boolean(options?.forceRefresh),
          },
        });
        setAdvisor(res.insights);
        if (!q) {
          advisorResponseCache.set(key, res.insights);
        }
      } catch (err) {
        setAdvisorError((err as Error).message || 'Unable to generate AI insights right now.');
      } finally {
        setAdvisorLoading(false);
      }
    },
    [period, refDate]
  );

  useEffect(() => {
    loadDashboard(false);
  }, [loadDashboard]);

  useEffect(() => {
    if (!data) return;
    const cached = advisorResponseCache.get(cacheKey);
    if (cached) {
      setAdvisor(cached);
      setAdvisorError('');
      return;
    }
    loadAdvisorInsights();
  }, [cacheKey, Boolean(data)]);

  const metrics = useMemo(() => {
    if (!data) return null;
    const { salesSummary: s, financialSummary: f, operational: op } = data;
    const totalRevenueWithOther = s.combinedSalesExclGst + (f.otherIncome || 0);
    const totalBilledAndDue = s.totalCustomerCollections + s.outstandingCustomerBalances;
    const collectionRate =
      totalBilledAndDue > 0 ? Math.min(100, Math.round((s.totalCustomerCollections / totalBilledAndDue) * 100)) : 0;
    const grossMarginPct =
      s.combinedSalesExclGst > 0 ? Math.round((f.estimatedGrossProfit / s.combinedSalesExclGst) * 100) : 0;
    const netMarginPct =
      totalRevenueWithOther > 0 ? Math.round((f.estimatedNetProfit / totalRevenueWithOther) * 100) : 0;
    const stageList = op.stageCounts || [];
    const totalPipelineOpen = stageList.reduce((sum, st) => sum + st.count, 0);
    const hasChartData = (data.monthlySeries || []).some(
      (m) =>
        Math.abs(m.windowSales) > 0 ||
        Math.abs(m.hardwareSales) > 0 ||
        Math.abs(m.collections) > 0 ||
        Math.abs(m.expenses) > 0 ||
        Math.abs(m.netProfit || 0) > 0
    );
    return {
      totalRevenueWithOther,
      collectionRate,
      grossMarginPct,
      netMarginPct,
      totalPipelineOpen,
      hasChartData,
    };
  }, [data]);

  const filteredPendingProjects = useMemo(() => {
    const list = data?.dailyOperations?.pendingProjects || [];
    if (pendingFilter === 'high') return list.filter((p) => p.urgency === 'high');
    if (pendingFilter === 'payment') return list.filter((p) => p.category === 'Payment' || p.balanceDue > 1);
    if (pendingFilter === 'work') {
      return list.filter((p) => ['Measurement', 'Fabrication', 'Installation', 'Material', 'Production'].includes(p.category));
    }
    return list;
  }, [data, pendingFilter]);

  if (loading && !data) {
    return <MinimalLoader label="Loading dashboard..." />;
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
  const { salesSummary: s, financialSummary: f, operational: op, inventorySummary: inv, dailyOperations: ops } = data;

  const pipelineStages = (op.stageCounts || []).map((st) => ({
    label: st.name,
    count: st.count,
    tab: 'clients-projects',
    filter: st.name,
  }));

  const chartHeight = 250;
  const effectiveChartWidth = chartWidth > 0 ? chartWidth : 300;
  const isNarrowChart = effectiveChartWidth < 440;
  const isProfitable = f.estimatedNetProfit >= 0;

  const healthTone =
    advisor?.healthStatus === 'Strong'
      ? 'success'
      : advisor?.healthStatus === 'At Risk'
      ? 'danger'
      : advisor?.healthStatus === 'Needs Attention'
      ? 'warning'
      : 'neutral';

  const handleAskQuestion = (e: React.FormEvent) => {
    e.preventDefault();
    const q = questionInput.trim();
    if (!q || advisorLoading) return;
    loadAdvisorInsights({ question: q, forceRefresh: true });
    setQuestionInput('');
  };

  return (
    <div className="space-y-4 sm:space-y-5">
      {/* Executive Period Bar & Quick Navigation */}
      <section className="bg-white border border-slate-200 rounded-xl p-4 sm:px-5 sm:py-4">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3.5">
          <div className="min-w-0">
            <h3 className="text-base font-semibold text-slate-900 tracking-tight leading-snug">
              {formatPeriodSummary(period, refDate)}
            </h3>
            <p className="text-xs text-slate-500 mt-1 leading-relaxed">
              Window Fabrication &amp; Hardware Counter · Live Profit, Operations &amp; Advisory
            </p>
          </div>

          <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2.5 w-full lg:w-auto">
            <div className="grid grid-cols-4 sm:inline-flex p-1 bg-slate-100 rounded-lg border border-slate-200/80 w-full sm:w-auto">
              {(['daily', 'monthly', 'yearly', 'all'] as const).map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => setPeriod(p)}
                  className={`px-2 sm:px-3 py-2 sm:py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap text-center ${
                    period === p
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {p === 'all' ? 'All Time' : p.charAt(0).toUpperCase() + p.slice(1)}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2 w-full sm:w-auto">
              {period !== 'all' && (
                <input
                  type="date"
                  value={refDate}
                  onChange={(e) => setRefDate(e.target.value)}
                  aria-label="Reference date"
                  className="flex-1 sm:flex-initial min-h-[40px] sm:min-h-[34px] border border-slate-300 rounded-lg px-3 text-sm sm:text-xs text-slate-800 bg-white font-num focus:border-slate-900 focus:outline-none"
                />
              )}

              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  loadDashboard(true);
                  loadAdvisorInsights({ forceRefresh: true });
                }}
                disabled={refreshing}
                className={period === 'all' ? 'w-full sm:w-auto' : 'shrink-0'}
              >
                <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                <span>{refreshing ? 'Syncing' : 'Refresh'}</span>
              </Button>
            </div>
          </div>
        </div>

        <div className="mt-3.5 pt-3 border-t border-slate-100 flex items-center gap-2 overflow-x-auto no-scrollbar">
          <span className="text-xs font-medium text-slate-400 shrink-0 pr-1">Quick jump:</span>
          {[
            { label: 'Clients & Projects', tab: 'clients-projects', icon: FolderKanban },
            { label: 'Hardware Billing', tab: 'hardware-sales', icon: ShoppingCart },
            { label: 'Rates', tab: 'rates', icon: Tag },
            { label: 'Income & Expenses', tab: 'income-expenses', icon: Wallet },
          ].map((shortcut) => {
            const Icon = shortcut.icon;
            return (
              <button
                key={shortcut.tab}
                type="button"
                onClick={() => onNavigate(shortcut.tab)}
                className="inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-medium text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-200/80 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Icon className="w-3.5 h-3.5 text-slate-500" />
                <span>{shortcut.label}</span>
              </button>
            );
          })}
        </div>
      </section>

      {/* Primary 4-Column Executive KPI Strip — Single column on narrow phones so Rupee amounts never clip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5 sm:gap-4">
        <button
          type="button"
          onClick={() => onNavigate('reports')}
          className="group text-left bg-white border border-slate-300 rounded-xl p-4 sm:p-5 hover:border-slate-500 transition-colors cursor-pointer flex flex-col justify-between"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-700">
              Net Profit (After All Costs)
            </span>
            <ArrowUpRight className="w-4 h-4 text-slate-400 group-hover:text-slate-900 transition-colors shrink-0" />
          </div>
          <p
            className={`text-2xl font-bold font-num tracking-tight mt-2 ${
              isProfitable ? 'text-[#15803D]' : 'text-red-700'
            }`}
          >
            {formatINR(f.estimatedNetProfit)}
          </p>
          <p className="text-xs text-slate-500 font-num mt-2.5 pt-2.5 border-t border-slate-100 leading-relaxed">
            {isProfitable ? 'Net Profit' : 'Net Loss'}
            {metrics.totalRevenueWithOther > 0 ? ` · ${metrics.netMarginPct}% margin` : ''} · Costs {formatCompactINR(f.totalCosts)}
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('clients-projects')}
          className="group text-left bg-white border border-slate-200 rounded-xl p-4 sm:p-5 hover:border-slate-400 transition-colors cursor-pointer flex flex-col justify-between"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-500">
              Total Revenue (Excl. GST)
            </span>
            <ArrowUpRight className="w-4 h-4 text-slate-300 group-hover:text-slate-700 transition-colors shrink-0" />
          </div>
          <p className="text-2xl font-bold text-slate-900 font-num tracking-tight mt-2">
            {formatINR(metrics.totalRevenueWithOther)}
          </p>
          <p className="text-xs text-slate-500 font-num mt-2.5 pt-2.5 border-t border-slate-100 leading-relaxed">
            Windows {formatCompactINR(s.windowSalesExclGst)} · Hardware {formatCompactINR(s.hardwareSalesExclGst)}
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('income-expenses')}
          className="group text-left bg-white border border-slate-200 rounded-xl p-4 sm:p-5 hover:border-slate-400 transition-colors cursor-pointer flex flex-col justify-between"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-500">
              All Costs Deducted
            </span>
            <ArrowUpRight className="w-4 h-4 text-slate-300 group-hover:text-slate-700 transition-colors shrink-0" />
          </div>
          <p className="text-2xl font-bold text-slate-900 font-num tracking-tight mt-2">
            {formatINR(f.totalCosts)}
          </p>
          <p className="text-xs text-slate-500 font-num mt-2.5 pt-2.5 border-t border-slate-100 leading-relaxed">
            Mat {formatCompactINR(f.materialCostCut)} · Pay {formatCompactINR(f.employeeWages)} · Exp {formatCompactINR(f.operatingExpenses)}
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('clients-projects', 'outstanding')}
          className="group text-left bg-white border border-slate-200 rounded-xl p-4 sm:p-5 hover:border-slate-400 transition-colors cursor-pointer flex flex-col justify-between"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-500">
              Collections &amp; Receivables
            </span>
            <ArrowUpRight className="w-4 h-4 text-slate-300 group-hover:text-slate-700 transition-colors shrink-0" />
          </div>
          <p className="text-2xl font-bold text-[#15803D] font-num tracking-tight mt-2">
            {formatINR(s.totalCustomerCollections)}
          </p>
          <div className="mt-2.5 pt-2.5 border-t border-slate-100 space-y-1.5">
            <div className="flex items-center justify-between gap-2 text-xs font-num">
              <span className="text-amber-700 font-medium">
                Due {formatINR(s.outstandingCustomerBalances)}
              </span>
              <span className="text-slate-500 shrink-0">{metrics.collectionRate}%</span>
            </div>
            <div className="h-1.5 w-full bg-slate-100 rounded-full overflow-hidden">
              <div
                className="h-full bg-[#15803D] rounded-full transition-all duration-300"
                style={{ width: `${metrics.collectionRate}%` }}
              />
            </div>
          </div>
        </button>
      </div>

      {/* Primary Analytical Row: Fixed 6-Month Chart (2 cols) + All-Costs P&L Snapshot (1 col) */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 sm:gap-5 items-stretch">
        <Panel
          title="6-Month Financial Trend"
          subtitle={
            chartMode === 'revenue'
              ? 'Window sales vs Hardware sales (excl. GST) and customer cash collected'
              : chartMode === 'cashflow'
              ? 'Monthly customer cash collections compared against total business costs'
              : 'Monthly net profit after deducting materials, wages, and operating expenses'
          }
          action={
            <div className="grid grid-cols-3 sm:inline-flex p-1 bg-slate-100 rounded-lg border border-slate-200/80 w-full sm:w-auto">
              {(
                [
                  ['revenue', 'Sales & Cash'],
                  ['cashflow', 'Cash vs Costs'],
                  ['profit', 'Net Profit'],
                ] as const
              ).map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setChartMode(mode)}
                  className={`px-2 sm:px-2.5 py-1.5 sm:py-1 text-xs sm:text-[11px] font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap text-center ${
                    chartMode === mode
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          }
          className="lg:col-span-2 flex flex-col"
        >
          {/* Clean inline legend */}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-slate-600 mb-3">
            {chartMode === 'revenue' ? (
              <>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-xs bg-[#0F172A] inline-block" />
                  Window Sales
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-xs bg-[#64748B] inline-block" />
                  Hardware Sales
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-xs bg-[#15803D] inline-block" />
                  Collections
                </span>
              </>
            ) : chartMode === 'cashflow' ? (
              <>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-xs bg-[#15803D] inline-block" />
                  Cash Collected
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-xs bg-[#D97706] inline-block" />
                  All Costs (Mat + Wages + Exp)
                </span>
              </>
            ) : (
              <>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-xs bg-[#15803D] inline-block" />
                  Monthly Profit
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-xs bg-[#DC2626] inline-block" />
                  Monthly Loss
                </span>
              </>
            )}
          </div>

          <div ref={setChartEl} className="w-full min-w-0 relative overflow-hidden" style={{ height: chartHeight }}>
            <BarChart
              width={effectiveChartWidth}
              height={chartHeight}
              data={data.monthlySeries}
              margin={{ top: 8, right: isNarrowChart ? 4 : 12, left: 0, bottom: 0 }}
              barGap={isNarrowChart ? 2 : 3}
            >
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
              <XAxis
                dataKey="month"
                axisLine={false}
                tickLine={false}
                tick={{ fontSize: isNarrowChart ? 10 : 11, fill: '#64748b' }}
              />
              <YAxis
                width={isNarrowChart ? 44 : 58}
                axisLine={false}
                tickLine={false}
                tickFormatter={(v) => formatCompactINR(Number(v || 0))}
                tick={{ fontSize: isNarrowChart ? 10 : 11, fill: '#64748b' }}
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
              {chartMode === 'profit' && <ReferenceLine y={0} stroke="#94a3b8" strokeDasharray="2 2" />}
              {chartMode === 'revenue' ? (
                <>
                  <Bar dataKey="windowSales" name="Window Sales" fill="#0F172A" radius={[4, 4, 0, 0]} maxBarSize={24} />
                  <Bar dataKey="hardwareSales" name="Hardware Sales" fill="#64748B" radius={[4, 4, 0, 0]} maxBarSize={24} />
                  <Bar dataKey="collections" name="Collections" fill="#15803D" radius={[4, 4, 0, 0]} maxBarSize={24} />
                </>
              ) : chartMode === 'cashflow' ? (
                <>
                  <Bar dataKey="collections" name="Cash Collected" fill="#15803D" radius={[4, 4, 0, 0]} maxBarSize={28} />
                  <Bar dataKey="expenses" name="All Costs" fill="#D97706" radius={[4, 4, 0, 0]} maxBarSize={28} />
                </>
              ) : (
                <Bar dataKey="netProfit" name="Net Profit" radius={[4, 4, 0, 0]} maxBarSize={34}>
                  {data.monthlySeries.map((entry, idx) => (
                    <Cell
                      key={`profit-cell-${idx}`}
                      fill={(entry.netProfit || 0) >= 0 ? '#15803D' : '#DC2626'}
                    />
                  ))}
                </Bar>
              )}
            </BarChart>

            {!metrics.hasChartData && (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                <p className="text-xs text-slate-400 bg-white/90 px-3 py-1.5 rounded-md border border-slate-200">
                  No sales, collections, or costs recorded in the last 6 months yet.
                </p>
              </div>
            )}
          </div>
        </Panel>

        <Panel
          title="Profit & Loss After All Costs"
          subtitle="Every revenue source minus materials, wages & expenses"
          action={
            <StatusText
              label={isProfitable ? 'Profitable' : 'In Loss'}
              tone={isProfitable ? 'success' : 'danger'}
            />
          }
          className="flex flex-col justify-between"
        >
          <div className="divide-y divide-slate-100 text-sm">
            <div className="flex items-baseline justify-between gap-3 py-2.5">
              <span className="text-slate-600 min-w-0">Window + Hardware Sales</span>
              <span className="font-semibold font-num text-slate-900 shrink-0 text-right">{formatINR(s.combinedSalesExclGst)}</span>
            </div>
            {f.otherIncome > 0 && (
              <div className="flex items-baseline justify-between gap-3 py-2.5">
                <span className="text-slate-600 min-w-0">Other Income</span>
                <span className="font-num text-emerald-700 shrink-0 text-right">+ {formatINR(f.otherIncome)}</span>
              </div>
            )}
            <div className="flex items-baseline justify-between gap-3 py-2.5">
              <span className="text-slate-600 min-w-0">Less: Material / Supplier Costs</span>
              <span className="font-num text-slate-800 shrink-0 text-right">- {formatINR(f.materialCostCut)}</span>
            </div>
            <div className="flex items-baseline justify-between gap-3 py-2.5">
              <span className="text-slate-600 min-w-0">Less: Staff &amp; Team Payroll</span>
              <span className="font-num text-slate-800 shrink-0 text-right">- {formatINR(f.employeeWages)}</span>
            </div>
            <div className="flex items-baseline justify-between gap-3 py-2.5">
              <span className="text-slate-600 min-w-0">Less: Operating Expenses</span>
              <span className="font-num text-slate-800 shrink-0 text-right">- {formatINR(f.operatingExpenses)}</span>
            </div>
            <div className="flex items-baseline justify-between gap-3 py-2.5">
              <span className="text-slate-700 font-medium min-w-0">Total Costs Cut</span>
              <span className="font-semibold font-num text-amber-700 shrink-0 text-right">{formatINR(f.totalCosts)}</span>
            </div>
          </div>

          <div className="mt-3 pt-3.5 border-t border-slate-200 space-y-2.5">
            <div className="flex items-baseline justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-semibold text-slate-900">Net Profit (After Costs)</p>
                <p className="text-xs text-slate-500 font-num mt-0.5">
                  {metrics.totalRevenueWithOther > 0
                    ? `${metrics.netMarginPct}% net margin · Excl. GST`
                    : 'Revenue minus all period costs'}
                </p>
              </div>
              <span
                className={`text-lg font-bold font-num shrink-0 text-right ${
                  isProfitable ? 'text-[#15803D]' : 'text-red-700'
                }`}
              >
                {formatINR(f.estimatedNetProfit)}
              </span>
            </div>

            <div className="pt-2.5 border-t border-slate-100 flex items-baseline justify-between gap-3 text-xs text-slate-500 font-num">
              <span>Net Cash Flow (In − Out)</span>
              <span className={`shrink-0 text-right ${f.netCashFlow >= 0 ? 'text-emerald-700 font-semibold' : 'text-red-700 font-semibold'}`}>
                {formatINR(f.netCashFlow)}
              </span>
            </div>
            <div className="flex items-baseline justify-between gap-3 text-xs text-slate-500 font-num">
              <span>GST Payable · Supplier Due</span>
              <span className="text-slate-700 shrink-0 text-right">
                {formatCompactINR(s.gstCollected)} · {formatCompactINR(f.supplierOutstanding)}
              </span>
            </div>
          </div>
        </Panel>
      </div>

      {/* AI Business Growth Advisor (LOOP.ai-style executive intelligence) */}
      <Panel
        title="Business Growth Advisor"
        subtitle="AI-powered profit diagnosis and concrete actions to make more money from your live ledger"
        action={
          <div className="flex items-center gap-3">
            {advisor && <StatusText label={advisor.healthStatus} tone={healthTone} />}
            <Button
              variant="secondary"
              size="sm"
              onClick={() => loadAdvisorInsights({ forceRefresh: true })}
              disabled={advisorLoading}
            >
              <RefreshCw className={`w-3.5 h-3.5 ${advisorLoading ? 'animate-spin' : ''}`} />
              <span>{advisorLoading ? 'Analyzing...' : 'Refresh Insights'}</span>
            </Button>
          </div>
        }
      >
        <div className="space-y-5">
          {/* Interactive Ask Advisor Input */}
          <form onSubmit={handleAskQuestion} className="space-y-2.5">
            <div className="flex flex-col sm:flex-row gap-2.5">
              <Input
                value={questionInput}
                onChange={(e) => setQuestionInput(e.target.value)}
                placeholder="Ask your Business Advisor anything (e.g., Where am I losing money?)..."
                disabled={advisorLoading}
                className="flex-1"
              />
              <Button type="submit" disabled={advisorLoading || !questionInput.trim()} className="w-full sm:w-auto shrink-0">
                <Send className="w-4 h-4" />
                <span>Ask Advisor</span>
              </Button>
            </div>
            <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-x-4 gap-y-1.5 text-xs text-slate-500">
              <span className="font-medium text-slate-400">Try asking:</span>
              {QUICK_QUESTIONS.map((q) => (
                <button
                  key={q}
                  type="button"
                  disabled={advisorLoading}
                  onClick={() => loadAdvisorInsights({ question: q, forceRefresh: true })}
                  className="text-left text-slate-700 hover:text-slate-950 underline underline-offset-2 py-0.5 cursor-pointer disabled:opacity-50"
                >
                  {q}
                </button>
              ))}
            </div>
          </form>

          {advisorError && (
            <div className="border border-red-200 bg-red-50/70 rounded-lg px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <p className="text-xs text-red-800">{advisorError}</p>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => loadAdvisorInsights({ question: lastAskedQuestion || undefined, forceRefresh: true })}
              >
                Retry Analysis
              </Button>
            </div>
          )}

          {advisorLoading && !advisor && (
            <div className="py-8 text-center space-y-2">
              <p className="text-xs font-medium text-slate-700">
                Reviewing sales, expenses, payroll, receivables, and stalled projects...
              </p>
              <p className="text-[11px] text-slate-400">
                Preparing profit recommendations tailored to your business
              </p>
            </div>
          )}

          {advisor && (
            <div className={`space-y-5 transition-opacity duration-200 ${advisorLoading ? 'opacity-60' : 'opacity-100'}`}>
              {/* Executive Verdict */}
              <div className="pb-4 border-b border-slate-200 space-y-1.5">
                <p className="text-sm sm:text-base font-semibold text-slate-900 leading-snug">
                  {advisor.headline}
                </p>
                <p className="text-xs sm:text-sm text-slate-600 leading-relaxed max-w-4xl">
                  {advisor.summary}
                </p>
                {advisor.quickAnswer && (
                  <div className="mt-3 pt-3 border-t border-slate-100">
                    <p className="text-[11px] font-semibold text-slate-500">
                      {lastAskedQuestion ? `Answer to "${lastAskedQuestion}"` : 'Direct Answer'}
                    </p>
                    <p className="text-xs sm:text-sm text-slate-800 mt-1 leading-relaxed">
                      {advisor.quickAnswer}
                    </p>
                  </div>
                )}
              </div>

              {/* Actionable Profit Levers: What to Change to Make More Money */}
              <div>
                <div className="flex items-center justify-between mb-3">
                  <h4 className="text-xs sm:text-sm font-semibold text-slate-900">
                    What to Change to Make More Money
                  </h4>
                  <span className="text-[11px] text-slate-400">
                    {advisor.profitLevers.length} prioritized actions
                  </span>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {advisor.profitLevers.map((lever, idx) => (
                    <div
                      key={`${lever.title}-${idx}`}
                      className="border border-slate-200 rounded-lg p-3.5 flex flex-col justify-between gap-2.5 bg-slate-50/40"
                    >
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2 text-[11px]">
                          <span className="font-medium text-slate-500">
                            0{idx + 1}. {lever.category}
                          </span>
                          <span className="font-semibold font-num text-[#15803D]">{lever.impact}</span>
                        </div>
                        <p className="text-xs sm:text-sm font-semibold text-slate-900 leading-snug">
                          {lever.title}
                        </p>
                        <p className="text-xs text-slate-600 leading-relaxed">{lever.why}</p>
                        <p className="text-xs text-slate-800 pt-1">
                          <span className="font-semibold text-slate-900">Next step:</span> {lever.nextStep}
                        </p>
                      </div>
                      <div className="pt-2 border-t border-slate-200/70 flex justify-end">
                        <button
                          type="button"
                          onClick={() => onNavigate(lever.targetTab)}
                          className="inline-flex items-center gap-1 text-xs font-semibold text-slate-800 hover:text-[#15803D] transition-colors cursor-pointer"
                        >
                          <span>Open {TAB_LABELS[lever.targetTab] || 'Module'}</span>
                          <ArrowRight className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Operational Bottlenecks */}
              {advisor.bottlenecks.length > 0 && (
                <div className="pt-4 border-t border-slate-200">
                  <h4 className="text-xs sm:text-sm font-semibold text-slate-900 mb-2.5">
                    Bottlenecks Slowing Down Cash &amp; Delivery
                  </h4>
                  <div className="divide-y divide-slate-100">
                    {advisor.bottlenecks.map((b, idx) => (
                      <div
                        key={`${b.projectOrArea}-${idx}`}
                        className="py-2.5 flex flex-col sm:flex-row sm:items-baseline justify-between gap-1 sm:gap-4 text-xs"
                      >
                        <div className="min-w-0">
                          <span className="font-semibold text-slate-900">{b.projectOrArea}</span>
                          <span className="text-slate-400 mx-1.5">·</span>
                          <span className="text-slate-600">{b.issue}</span>
                        </div>
                        <p className="text-slate-800 sm:text-right shrink-0 max-w-md">
                          <span className="font-medium text-amber-700">Fix:</span> {b.fix}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </Panel>

      {/* Today's Operations & Pending Projects ("What's Going On Today" + "Why It's Pending") */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-5 items-stretch">
        <Panel
          title="What’s Going On Today"
          subtitle={`Live activity for ${ops.todayDate} · Staff attendance, site work, counter sales & collections`}
          action={
            <Button variant="secondary" size="sm" onClick={() => onNavigate('attendance')}>
              Attendance
            </Button>
          }
          className="flex flex-col"
        >
          {/* Quiet Today Summary Strip — Stacked rows on phones for full-width readability */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pb-4 mb-4 border-b border-slate-200 divide-y sm:divide-y-0 divide-slate-100">
            <div className="flex items-center justify-between sm:block pt-0">
              <div>
                <p className="text-xs text-slate-500">Staff Present Today</p>
                <p className="text-xs text-slate-500 mt-0.5 sm:hidden">
                  {ops.attendanceToday.presentNames.length > 0
                    ? ops.attendanceToday.presentNames.slice(0, 3).join(', ')
                    : 'Not marked yet'}
                </p>
              </div>
              <div className="text-right sm:text-left">
                <p className="text-base font-bold font-num text-slate-900 sm:mt-1">
                  {ops.attendanceToday.presentCount + ops.attendanceToday.halfDayCount}
                  <span className="text-xs font-normal text-slate-400"> / {ops.attendanceToday.totalStaff}</span>
                </p>
                <p className="hidden sm:block text-xs text-slate-500 truncate mt-0.5">
                  {ops.attendanceToday.presentNames.length > 0
                    ? ops.attendanceToday.presentNames.slice(0, 3).join(', ')
                    : 'Attendance not marked yet'}
                </p>
              </div>
            </div>
            <div className="flex items-center justify-between sm:block pt-3 sm:pt-0">
              <div>
                <p className="text-xs text-slate-500">Today Collections</p>
                <p className="text-xs text-slate-400 font-num mt-0.5 sm:hidden">
                  {ops.todayHardwareBillsCount} counter {ops.todayHardwareBillsCount === 1 ? 'bill' : 'bills'}
                </p>
              </div>
              <div className="text-right sm:text-left">
                <p className="text-base font-bold font-num text-[#15803D] sm:mt-1">
                  {formatINR(ops.todayCollectionsTotal)}
                </p>
                <p className="hidden sm:block text-xs text-slate-500 font-num mt-0.5 truncate">
                  {ops.todayHardwareBillsCount} counter {ops.todayHardwareBillsCount === 1 ? 'bill' : 'bills'}
                </p>
              </div>
            </div>
            <div className="flex items-center justify-between sm:block pt-3 sm:pt-0">
              <div>
                <p className="text-xs text-slate-500">Today Expenses</p>
                <p className="text-xs text-slate-400 font-num mt-0.5 sm:hidden">
                  {ops.activeWorkToday.length} active {ops.activeWorkToday.length === 1 ? 'job' : 'jobs'}
                </p>
              </div>
              <div className="text-right sm:text-left">
                <p className="text-base font-bold font-num text-slate-900 sm:mt-1">
                  {formatINR(ops.todayExpensesTotal)}
                </p>
                <p className="hidden sm:block text-xs text-slate-500 font-num mt-0.5 truncate">
                  {ops.activeWorkToday.length} active {ops.activeWorkToday.length === 1 ? 'job' : 'jobs'}
                </p>
              </div>
            </div>
          </div>

          {ops.activeWorkToday.length === 0 ? (
            <div className="py-6 text-center space-y-1.5">
              <p className="text-sm font-medium text-slate-600">
                No scheduled measurements, installations, or workshop jobs logged for today yet.
              </p>
              <p className="text-xs text-slate-400 leading-relaxed">
                Move a project to Fabrication / Installation or log site work in Payroll to track live work here.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {ops.activeWorkToday.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onNavigate(item.targetTab, item.targetFilter)}
                  className="w-full text-left py-3 flex items-start justify-between gap-3 hover:bg-slate-50/80 transition-colors cursor-pointer group"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-sm sm:text-xs">
                      <span className="font-semibold text-slate-900 leading-snug">{item.title}</span>
                      <span className="text-slate-300">·</span>
                      <span className="text-xs font-medium text-[#15803D]">{item.type}</span>
                    </div>
                    <p className="text-xs text-slate-500 mt-1 leading-relaxed">{item.subtitle}</p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0 text-xs text-slate-500 pt-0.5">
                    <span className="hidden sm:inline">{item.stage}</span>
                    <ArrowUpRight className="w-4 h-4 text-slate-300 group-hover:text-slate-800" />
                  </div>
                </button>
              ))}
            </div>
          )}
        </Panel>

        <Panel
          title={`Pending Projects & Why (${ops.totalPendingCount})`}
          subtitle="Open jobs with exact reason they are waiting and days in current stage"
          action={
            <div className="grid grid-cols-4 sm:inline-flex p-1 bg-slate-100 rounded-lg border border-slate-200/80 w-full sm:w-auto">
              {(
                [
                  ['all', 'All'],
                  ['high', 'Urgent'],
                  ['payment', 'Payment'],
                  ['work', 'Site/Shop'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setPendingFilter(key)}
                  className={`px-2 py-1.5 sm:py-1 text-xs sm:text-[11px] font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap text-center ${
                    pendingFilter === key
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          }
          className="flex flex-col"
        >
          {filteredPendingProjects.length === 0 ? (
            <div className="py-8 text-center">
              <p className="text-xs text-slate-500">
                No pending projects match this filter right now.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-slate-100 max-h-[380px] overflow-y-auto pr-1">
              {filteredPendingProjects.map((proj) => (
                <button
                  key={proj.id}
                  type="button"
                  onClick={() => onNavigate('clients-projects', proj.stage)}
                  className="w-full text-left py-3 hover:bg-slate-50/80 transition-colors cursor-pointer group"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm sm:text-xs font-semibold text-slate-900 leading-snug">
                        {proj.projectRef} · {proj.customerName}
                        {proj.title ? <span className="font-normal text-slate-500"> — {proj.title}</span> : null}
                      </p>
                      <p className="text-xs text-slate-700 mt-1 leading-relaxed">
                        <span className="font-medium text-slate-500">Why pending:</span> {proj.reason}
                      </p>
                    </div>
                    <div className="text-right shrink-0 space-y-0.5 pt-0.5">
                      <p
                        className={`text-xs font-semibold font-num whitespace-nowrap ${
                          proj.urgency === 'high'
                            ? 'text-red-700'
                            : proj.urgency === 'medium'
                            ? 'text-amber-700'
                            : 'text-slate-500'
                        }`}
                      >
                        {proj.urgency === 'high' ? 'Urgent · ' : ''}
                        {proj.daysWaiting}d
                      </p>
                      {proj.balanceDue > 1 && (
                        <p className="text-xs font-num font-semibold text-amber-700 whitespace-nowrap">
                          Due {formatCompactINR(proj.balanceDue)}
                        </p>
                      )}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-400 mt-1.5">
                    <span>Stage: {proj.stage}</span>
                    {proj.area && (
                      <>
                        <span>·</span>
                        <span>{proj.area}</span>
                      </>
                    )}
                  </div>
                </button>
              ))}
            </div>
          )}
        </Panel>
      </div>

      {/* 4-Stage Window Project Value Funnel */}
      <Panel
        title="Window Project Value Pipeline"
        subtitle="Quoted estimates and approved orders are tracked separately from final billed revenue."
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4 lg:gap-0 divide-y sm:divide-y-0 lg:divide-x divide-slate-100 lg:divide-slate-200">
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
              tone: 'text-[#15803D]',
            },
          ].map((col, idx) => (
            <div
              key={col.step}
              className={`pt-3 first:pt-0 sm:pt-0 flex items-baseline justify-between gap-3 sm:block ${
                idx === 0 ? 'lg:pr-5' : idx === 3 ? 'lg:pl-5' : 'lg:px-5'
              }`}
            >
              <div className="min-w-0">
                <p className="text-xs font-medium text-slate-600">{col.step}</p>
                <p className="text-xs text-slate-400 font-num mt-0.5 sm:hidden">{col.note}</p>
              </div>
              <div className="text-right sm:text-left shrink-0">
                <p className={`text-base sm:text-xl font-bold font-num sm:mt-1 ${col.tone}`}>
                  {formatINR(col.value)}
                </p>
                <p className="hidden sm:block text-xs text-slate-400 font-num mt-1 truncate">{col.note}</p>
              </div>
            </div>
          ))}
        </div>
      </Panel>

      {/* Bottom Operational Row: Workflow Queue + Receivables & Payables Overview */}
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
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            {pipelineStages.map((item) => {
              const hasActive = item.count > 0;
              return (
                <button
                  key={item.label}
                  type="button"
                  onClick={() => onNavigate(item.tab, item.filter)}
                  className={`group text-left p-3.5 rounded-lg border transition-colors cursor-pointer ${
                    hasActive
                      ? 'border-slate-300 bg-slate-50/70 hover:border-slate-500 hover:bg-slate-100/70'
                      : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span
                      className={`text-xl font-bold font-num ${
                        hasActive ? 'text-slate-900' : 'text-slate-400'
                      }`}
                    >
                      {item.count}
                    </span>
                    <ArrowUpRight className="w-4 h-4 text-slate-300 group-hover:text-slate-700 transition-colors" />
                  </div>
                  <p className="text-xs text-slate-600 mt-1.5 leading-snug">{item.label}</p>
                </button>
              );
            })}
          </div>
        </Panel>

        <Panel
          title="Receivables, Payables & Rates"
          subtitle="Pending customer dues, supplier balances, worker payroll due, and saved rates"
          action={
            <Button variant="secondary" size="sm" onClick={() => onNavigate('rates')}>
              Manage Rates
            </Button>
          }
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-4">
            <button
              type="button"
              onClick={() => onNavigate('clients-projects', 'outstanding')}
              className="group text-left p-3.5 rounded-lg border border-slate-200 hover:border-slate-400 transition-colors cursor-pointer flex items-center justify-between sm:block gap-3"
            >
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs text-slate-600">Window Balance Due</p>
                <ArrowUpRight className="hidden sm:block w-3.5 h-3.5 text-slate-300 group-hover:text-slate-700 shrink-0" />
              </div>
              <p className="text-base sm:text-lg font-bold font-num text-amber-700 sm:mt-1 shrink-0">
                {formatINR(s.windowOutstanding)}
              </p>
            </button>

            <button
              type="button"
              onClick={() => onNavigate('hardware-sales')}
              className="group text-left p-3.5 rounded-lg border border-slate-200 hover:border-slate-400 transition-colors cursor-pointer flex items-center justify-between sm:block gap-3"
            >
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs text-slate-600">Hardware Balance Due</p>
                <ArrowUpRight className="hidden sm:block w-3.5 h-3.5 text-slate-300 group-hover:text-slate-700 shrink-0" />
              </div>
              <p className="text-base sm:text-lg font-bold font-num text-amber-700 sm:mt-1 shrink-0">
                {formatINR(s.hardwareOutstanding)}
              </p>
            </button>

            <button
              type="button"
              onClick={() => onNavigate('suppliers-purchases')}
              className="group text-left p-3.5 rounded-lg border border-slate-200 hover:border-slate-400 transition-colors cursor-pointer flex items-center justify-between sm:block gap-3"
            >
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs text-slate-600">Supplier Payable</p>
                <ArrowUpRight className="hidden sm:block w-3.5 h-3.5 text-slate-300 group-hover:text-slate-700 shrink-0" />
              </div>
              <p className="text-base sm:text-lg font-bold font-num text-slate-900 sm:mt-1 shrink-0">
                {formatINR(f.supplierOutstanding)}
              </p>
            </button>

            <button
              type="button"
              onClick={() => onNavigate('payroll')}
              className="group text-left p-3.5 rounded-lg border border-slate-200 hover:border-slate-400 transition-colors cursor-pointer flex items-center justify-between sm:block gap-3"
            >
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs text-slate-600">Worker Payroll Due</p>
                <ArrowUpRight className="hidden sm:block w-3.5 h-3.5 text-slate-300 group-hover:text-slate-700 shrink-0" />
              </div>
              <p className="text-base sm:text-lg font-bold font-num text-slate-900 sm:mt-1 shrink-0">
                {formatINR(f.workerPayables || 0)}
              </p>
            </button>
          </div>

          <div className="border-t border-slate-200 pt-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
            <span className="text-slate-600 leading-relaxed">
              Total Customer Receivables:{' '}
              <strong className="font-num text-slate-900">{formatINR(s.outstandingCustomerBalances)}</strong>
              <span className="text-slate-400 mx-1.5">·</span>
              <span>{inv.totalProducts} saved rates</span>
            </span>
            <button
              type="button"
              onClick={() => onNavigate('hardware-sales')}
              className="text-left sm:text-right font-semibold text-slate-800 hover:text-slate-950 underline underline-offset-2 cursor-pointer shrink-0"
            >
              Create Hardware Bill
            </button>
          </div>
        </Panel>
      </div>
    </div>
  );
}
