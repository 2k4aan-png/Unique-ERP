import React, { useEffect, useState } from 'react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Legend,
} from 'recharts';
import { ArrowRight, RefreshCw } from 'lucide-react';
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

export function DashboardModule({
  onNavigate,
}: {
  onNavigate: (tab: string, filter?: string) => void;
}) {
  const [period, setPeriod] = useState<'daily' | 'monthly' | 'yearly' | 'all'>('monthly');
  const [refDate, setRefDate] = useState(todayISO());
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadDashboard = async () => {
    setLoading(true);
    setError('');
    try {
      const res = await apiRequest<DashboardData>(`/api/dashboard?period=${period}&date=${refDate}`);
      setData(res);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadDashboard();
  }, [period, refDate]);

  if (loading && !data) {
    return (
      <div className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-28 bg-white border border-slate-200 rounded-xl animate-pulse" />
          ))}
        </div>
        <div className="h-72 bg-white border border-slate-200 rounded-xl animate-pulse" />
      </div>
    );
  }

  if (error) {
    return (
      <Panel title="Dashboard Error">
        <p className="text-sm text-red-700">{error}</p>
        <Button className="mt-3" onClick={loadDashboard}>
          Retry
        </Button>
      </Panel>
    );
  }

  if (!data) return null;
  const { salesSummary: s, financialSummary: f, operational: op, inventorySummary: inv } = data;

  return (
    <div className="space-y-3.5 sm:space-y-6">
      {/* Period Controls */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 bg-white border border-slate-200 rounded-xl px-3 sm:px-5 py-2.5 sm:py-3.5">
        <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2">
          <div className="overflow-x-auto no-scrollbar">
            <div className="inline-flex p-0.5 sm:p-1 bg-slate-100 rounded-lg min-w-max">
              {(['daily', 'monthly', 'yearly', 'all'] as const).map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => setPeriod(p)}
                  className={`px-2.5 sm:px-3 py-1.5 text-[11px] sm:text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    period === p ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {p === 'all' ? 'All Time' : p.charAt(0).toUpperCase() + p.slice(1)}
                </button>
              ))}
            </div>
          </div>
          <div className="flex items-center gap-2">
            <input
              type="date"
              value={refDate}
              onChange={(e) => setRefDate(e.target.value)}
              className="flex-1 sm:flex-initial min-h-[32px] sm:min-h-[34px] border border-slate-300 rounded-lg px-2 text-xs text-slate-800 bg-white font-num"
            />
            <Button variant="secondary" size="sm" onClick={loadDashboard} className="sm:hidden">
              <RefreshCw className="w-3 h-3" />
              Refresh
            </Button>
          </div>
        </div>
        <Button variant="secondary" size="sm" onClick={loadDashboard} className="hidden sm:inline-flex">
          <RefreshCw className="w-3.5 h-3.5" />
          Refresh Figures
        </Button>
      </div>

      {/* Primary KPI Strip: Separate Window Sales vs Hardware Sales + Combined + Collections */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-4">
        <button
          type="button"
          onClick={() => onNavigate('clients-projects')}
          className="text-left bg-white border border-slate-200 rounded-xl p-3 sm:p-5 hover:border-slate-400 transition-colors cursor-pointer"
        >
          <p className="text-[11px] sm:text-xs font-medium text-slate-500 leading-snug">A. Window Sales (Excl. GST)</p>
          <p className="text-base sm:text-2xl font-bold text-slate-900 font-num mt-1 sm:mt-2 truncate">{formatINR(s.windowSalesExclGst)}</p>
          <p className="text-[10px] sm:text-xs text-slate-500 mt-1 sm:mt-2 font-num truncate">
            {s.finalBillsCount} Bills · Incl. {formatINR(s.windowSalesInclGst)}
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('hardware-sales')}
          className="text-left bg-white border border-slate-200 rounded-xl p-3 sm:p-5 hover:border-slate-400 transition-colors cursor-pointer"
        >
          <p className="text-[11px] sm:text-xs font-medium text-slate-500 leading-snug">B. Hardware Sales (Excl. GST)</p>
          <p className="text-base sm:text-2xl font-bold text-slate-900 font-num mt-1 sm:mt-2 truncate">{formatINR(s.hardwareSalesExclGst)}</p>
          <p className="text-[10px] sm:text-xs text-slate-500 mt-1 sm:mt-2 font-num truncate">
            Collected {formatINR(s.hardwareCollections)}
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('reports')}
          className="text-left bg-white border border-slate-200 rounded-xl p-3 sm:p-5 hover:border-slate-400 transition-colors cursor-pointer"
        >
          <p className="text-[11px] sm:text-xs font-medium text-slate-500 leading-snug">Combined Revenue</p>
          <p className="text-base sm:text-2xl font-bold text-slate-900 font-num mt-1 sm:mt-2 truncate">{formatINR(s.combinedSalesExclGst)}</p>
          <p className="text-[10px] sm:text-xs text-slate-500 mt-1 sm:mt-2 font-num truncate">
            Mo {formatINR(s.monthlySales)}
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('income-expenses')}
          className="text-left bg-white border border-slate-200 rounded-xl p-3 sm:p-5 hover:border-slate-400 transition-colors cursor-pointer"
        >
          <p className="text-[11px] sm:text-xs font-medium text-slate-500 leading-snug">Collections / Due</p>
          <p className="text-base sm:text-2xl font-bold text-emerald-700 font-num mt-1 sm:mt-2 truncate">{formatINR(s.totalCustomerCollections)}</p>
          <p className="text-[10px] sm:text-xs text-amber-700 font-medium mt-1 sm:mt-2 font-num truncate">
            Due: {formatINR(s.outstandingCustomerBalances)}
          </p>
        </button>
      </div>

      {/* 4 Stages of Window Project Value (Never counting quotes as completed sales) */}
      <Panel
        title="Window Project Value Pipeline"
        subtitle="Estimates and approved quotations are tracked separately from final billed sales."
      >
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-0 sm:divide-x divide-slate-200">
          <div className="sm:py-2 sm:pr-5">
            <p className="text-[11px] sm:text-xs text-slate-500">1. Quoted (E)</p>
            <p className="text-sm sm:text-xl font-bold text-slate-900 font-num mt-0.5 sm:mt-1">{formatINR(s.quotedValue)}</p>
          </div>
          <div className="sm:py-2 sm:px-5">
            <p className="text-[11px] sm:text-xs text-slate-500">2. Approved (FE)</p>
            <p className="text-sm sm:text-xl font-bold text-slate-900 font-num mt-0.5 sm:mt-1">{formatINR(s.approvedValue)}</p>
          </div>
          <div className="sm:py-2 sm:px-5">
            <p className="text-[11px] sm:text-xs text-slate-500">3. Final Billed</p>
            <p className="text-sm sm:text-xl font-bold text-slate-900 font-num mt-0.5 sm:mt-1">{formatINR(s.finalBilledValue)}</p>
          </div>
          <div className="sm:py-2 sm:pl-5">
            <p className="text-[11px] sm:text-xs text-slate-500">4. Cash Collected</p>
            <p className="text-sm sm:text-xl font-bold text-emerald-700 font-num mt-0.5 sm:mt-1">{formatINR(s.windowCollections)}</p>
          </div>
        </div>
      </Panel>

      {/* Chart + Financial Summary */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-3.5 sm:gap-6">
        <Panel
          title="6-Month Revenue & Collection Trend"
          subtitle="Window sales vs Hardware sales (excl. GST) and total cash collected"
          className="lg:col-span-2"
        >
          <div className="h-52 sm:h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.monthlySeries} margin={{ top: 8, right: 12, left: 4, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="month" tick={{ fontSize: 12, fill: '#475569' }} />
                <YAxis tick={{ fontSize: 11, fill: '#475569' }} />
                <Tooltip
                  formatter={(value) => formatINR(Number(value || 0))}
                  contentStyle={{ borderRadius: 8, border: '1px solid #e2e8f0', fontSize: 12 }}
                />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Bar dataKey="windowSales" name="Window Sales" fill="#0f172a" radius={[4, 4, 0, 0]} />
                <Bar dataKey="hardwareSales" name="Hardware Sales" fill="#1d4ed8" radius={[4, 4, 0, 0]} />
                <Bar dataKey="collections" name="Collections" fill="#16a34a" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Panel>

        <Panel
          title="Financial Summary"
          subtitle="GST collected is excluded from revenue"
          action={
            <StatusText
              label={f.costDataComplete ? 'Complete Costs' : 'Estimated'}
              tone={f.costDataComplete ? 'success' : 'warning'}
            />
          }
        >
          <div className="divide-y divide-slate-100 text-sm">
            <div className="flex justify-between py-2.5">
              <span className="text-slate-600">Customer Collections</span>
              <span className="font-semibold font-num text-emerald-700">{formatINR(f.totalCustomerCollections)}</span>
            </div>
            <div className="flex justify-between py-2.5">
              <span className="text-slate-600">GST Collected (Tax Liability)</span>
              <span className="font-num text-slate-700">{formatINR(s.gstCollected)}</span>
            </div>
            <div className="flex justify-between py-2.5">
              <span className="text-slate-600">Material Purchases (Stock In)</span>
              <span className="font-num text-slate-900">{formatINR(f.materialPurchaseCosts)}</span>
            </div>
            <div className="flex justify-between py-2.5">
              <span className="text-slate-600">Employee Wages</span>
              <span className="font-num text-slate-900">{formatINR(f.employeeWages)}</span>
            </div>
            <div className="flex justify-between py-2.5">
              <span className="text-slate-600">Operating Expenses</span>
              <span className="font-num text-slate-900">{formatINR(f.operatingExpenses)}</span>
            </div>
            <div className="flex justify-between py-2.5">
              <span className="text-slate-600">Supplier Outstanding</span>
              <span className="font-num text-amber-700 font-medium">{formatINR(f.supplierOutstanding)}</span>
            </div>
            <div className="flex justify-between py-2.5">
              <span className="text-slate-600">Estimated Gross Profit</span>
              <span className="font-semibold font-num text-slate-900">{formatINR(f.estimatedGrossProfit)}</span>
            </div>
            <div className="flex justify-between pt-3">
              <span className="font-semibold text-slate-900">Est. Net Operating Profit</span>
              <span
                className={`font-bold font-num ${
                  f.estimatedNetProfit >= 0 ? 'text-emerald-700' : 'text-red-700'
                }`}
              >
                {formatINR(f.estimatedNetProfit)}
              </span>
            </div>
          </div>
        </Panel>
      </div>

      {/* Operational Pipeline & Inventory Overview */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5 sm:gap-6">
        <Panel title="Operational Pipeline" subtitle="Tap any metric to open filtered records">
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 sm:gap-3">
            {[
              { label: 'New Enquiries', count: op.newEnquiries, tab: 'clients-projects', filter: 'enquiries' },
              { label: 'Awaiting Confirmation', count: op.awaitingConfirmation, tab: 'clients-projects', filter: 'awaiting' },
              { label: 'Measurements Pending', count: op.measurementsPending, tab: 'clients-projects', filter: 'measurement' },
              { label: 'Quotes Awaiting Approval', count: op.quotationsAwaitingApproval, tab: 'clients-projects', filter: 'quoted' },
              { label: 'Advances Pending', count: op.advancesPending, tab: 'clients-projects', filter: 'advance' },
              { label: 'Fabrication in Progress', count: op.fabricationInProgress, tab: 'clients-projects', filter: 'fabrication' },
              { label: 'Installation Pending', count: op.installationPending, tab: 'clients-projects', filter: 'installation' },
              { label: 'Final Bills Pending', count: op.finalBillsPending, tab: 'clients-projects', filter: 'bill_pending' },
              { label: 'Outstanding Payments', count: op.outstandingPaymentsCount, tab: 'clients-projects', filter: 'outstanding' },
            ].map((item) => (
              <button
                key={item.label}
                type="button"
                onClick={() => onNavigate(item.tab, item.filter)}
                className="text-left p-2.5 sm:p-3.5 rounded-lg border border-slate-200 hover:border-slate-400 hover:bg-slate-50 transition-colors cursor-pointer"
              >
                <div className="flex items-center justify-between">
                  <span className="text-base sm:text-xl font-bold text-slate-900 font-num">{item.count}</span>
                  <ArrowRight className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-slate-400" />
                </div>
                <p className="text-[11px] sm:text-xs text-slate-600 mt-0.5 sm:mt-1 leading-tight">{item.label}</p>
              </button>
            ))}
          </div>
        </Panel>

        <Panel
          title="Inventory & Wastage Overview"
          subtitle="Shared stock across Hardware Sales and Window Fabrication"
          action={
            <Button variant="secondary" size="sm" onClick={() => onNavigate('inventory-rates')}>
              Manage Inventory
            </Button>
          }
        >
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 sm:gap-3 mb-3 sm:mb-4">
            <button
              type="button"
              onClick={() => onNavigate('inventory-rates')}
              className="text-left p-2.5 sm:p-3 rounded-lg border border-slate-200 hover:bg-slate-50 cursor-pointer"
            >
              <p className="text-[11px] sm:text-xs text-slate-500">Total Products</p>
              <p className="text-sm sm:text-lg font-bold font-num text-slate-900 mt-0.5">{inv.totalProducts}</p>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('inventory-rates', 'low_stock')}
              className="text-left p-2.5 sm:p-3 rounded-lg border border-slate-200 hover:bg-slate-50 cursor-pointer"
            >
              <p className="text-[11px] sm:text-xs text-slate-500">Low / Out of Stock</p>
              <p className="text-sm sm:text-lg font-bold font-num text-amber-700 mt-0.5">
                {inv.lowStockCount} / <span className="text-red-700">{inv.outOfStockCount}</span>
              </p>
            </button>
            <div className="p-2.5 sm:p-3 rounded-lg border border-slate-200">
              <p className="text-[11px] sm:text-xs text-slate-500">Stock Qty Total</p>
              <p className="text-sm sm:text-lg font-bold font-num text-slate-900 mt-0.5">{inv.totalStockQty}</p>
            </div>
            <div className="p-2.5 sm:p-3 rounded-lg border border-slate-200 col-span-2">
              <p className="text-[11px] sm:text-xs text-slate-500">Inventory Purchase Value</p>
              <p className="text-sm sm:text-lg font-bold font-num text-slate-900 mt-0.5">{formatINR(inv.inventoryPurchaseValue)}</p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('material-usage')}
              className="text-left p-2.5 sm:p-3 rounded-lg border border-slate-200 hover:bg-slate-50 cursor-pointer"
            >
              <p className="text-[11px] sm:text-xs text-slate-500">Monthly Wastage</p>
              <p className="text-sm sm:text-lg font-bold font-num text-red-700 mt-0.5">{formatINR(inv.monthlyWastageCost)}</p>
            </button>
          </div>

          {inv.lowStockItems.length > 0 ? (
            <div className="border-t border-slate-200 pt-3">
              <p className="text-xs font-semibold text-slate-700 mb-2">Low Stock Alerts</p>
              <div className="space-y-1.5">
                {inv.lowStockItems.slice(0, 4).map((it) => (
                  <div key={it.id} className="flex justify-between text-xs">
                    <span className="text-slate-700 truncate pr-2">{it.item_name}</span>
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
                : 'All active inventory items are above minimum stock levels.'}
            </p>
          )}
        </Panel>
      </div>
    </div>
  );
}
