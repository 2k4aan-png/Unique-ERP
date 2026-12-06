import React, { Suspense, lazy, useCallback, useEffect, useState } from 'react';
import {
  LayoutDashboard,
  FolderKanban,
  ShoppingCart,
  Boxes,
  Scissors,
  Users,
  CalendarClock,
  Wallet,
  Truck,
  BarChart3,
  Settings,
  Menu,
  X,
} from 'lucide-react';
import { apiRequest } from './lib/api';
import { AuthUser, BusinessSettings, DEFAULT_BUSINESS_SETTINGS } from '../shared/types';
import { DashboardModule } from './modules/DashboardModule';

const ClientsProjectsModule = lazy(() =>
  import('./modules/ClientsProjectsModule').then((m) => ({ default: m.ClientsProjectsModule }))
);
const HardwareSalesModule = lazy(() =>
  import('./modules/HardwareSalesModule').then((m) => ({ default: m.HardwareSalesModule }))
);
const InventoryRatesModule = lazy(() =>
  import('./modules/InventoryRatesModule').then((m) => ({ default: m.InventoryRatesModule }))
);
const MaterialUsageWastageModule = lazy(() =>
  import('./modules/MaterialUsageWastageModule').then((m) => ({ default: m.MaterialUsageWastageModule }))
);
const EmployeesModule = lazy(() =>
  import('./modules/EmployeesModule').then((m) => ({ default: m.EmployeesModule }))
);
const AttendancePayrollModule = lazy(() =>
  import('./modules/AttendancePayrollModule').then((m) => ({ default: m.AttendancePayrollModule }))
);
const IncomeExpensesModule = lazy(() =>
  import('./modules/IncomeExpensesModule').then((m) => ({ default: m.IncomeExpensesModule }))
);
const SuppliersPurchasesModule = lazy(() =>
  import('./modules/SuppliersPurchasesModule').then((m) => ({ default: m.SuppliersPurchasesModule }))
);
const ReportsModule = lazy(() =>
  import('./modules/ReportsModule').then((m) => ({ default: m.ReportsModule }))
);
const SettingsModule = lazy(() =>
  import('./modules/SettingsModule').then((m) => ({ default: m.SettingsModule }))
);

type NavId =
  | 'dashboard'
  | 'clients-projects'
  | 'hardware-sales'
  | 'inventory-rates'
  | 'material-usage'
  | 'employees'
  | 'attendance-payroll'
  | 'income-expenses'
  | 'suppliers-purchases'
  | 'reports'
  | 'settings';

const NAV_ITEMS: Array<{ id: NavId; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'clients-projects', label: 'Clients & Projects', icon: FolderKanban },
  { id: 'hardware-sales', label: 'Hardware Sales', icon: ShoppingCart },
  { id: 'inventory-rates', label: 'Inventory & Rates', icon: Boxes },
  { id: 'material-usage', label: 'Material Usage & Wastage', icon: Scissors },
  { id: 'employees', label: 'Employees', icon: Users },
  { id: 'attendance-payroll', label: 'Attendance & Payroll', icon: CalendarClock },
  { id: 'income-expenses', label: 'Income & Expenses', icon: Wallet },
  { id: 'suppliers-purchases', label: 'Suppliers & Purchases', icon: Truck },
  { id: 'reports', label: 'Reports', icon: BarChart3 },
  { id: 'settings', label: 'Settings', icon: Settings },
];

interface ToastItem {
  id: number;
  message: string;
  tone: 'info' | 'error';
}

const DIRECT_USER: AuthUser = {
  id: 'owner-direct',
  username: 'Unique',
  fullName: 'Unique Aluminium',
  role: 'OWNER',
  active: true,
  createdAt: '',
};

export default function App() {
  const user = DIRECT_USER;
  const [settings, setSettings] = useState<BusinessSettings>(DEFAULT_BUSINESS_SETTINGS);

  const [activeNav, setActiveNav] = useState<NavId>('dashboard');
  const [navFilter, setNavFilter] = useState<string | undefined>(undefined);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const notify = useCallback((message: string, tone: 'info' | 'error' = 'info') => {
    const id = Date.now() + Math.floor(Math.random() * 1000);
    setToasts((prev) => [...prev.slice(-3), { id, message, tone }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  const loadSettings = useCallback(async () => {
    try {
      const res = await apiRequest<{
        settings: BusinessSettings;
      }>('/api/settings');
      setSettings(res.settings);
    } catch {
      // ignore if initial settings fail
    }
  }, []);

  useEffect(() => {
    loadSettings();
  }, [loadSettings]);

  const handleNavigate = (tab: string, filter?: string) => {
    setActiveNav(tab as NavId);
    setNavFilter(filter);
    setMobileMenuOpen(false);
  };

  const currentNavMeta = NAV_ITEMS.find((n) => n.id === activeNav) || NAV_ITEMS[0];

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex">
      {/* Mobile overlay */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-30 bg-slate-900/40 lg:hidden"
          onClick={() => setMobileMenuOpen(false)}
        />
      )}

      {/* Left Sidebar Navigation */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 w-56 sm:w-64 bg-slate-950 text-slate-100 flex flex-col transition-transform duration-200 lg:static lg:translate-x-0 ${
          mobileMenuOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="px-4 py-3 sm:px-5 sm:py-4 border-b border-slate-800 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <h1 className="text-xs sm:text-sm font-bold tracking-tight text-white truncate">
              {settings.businessName || 'UNIQUE ALUMINIUM'}
            </h1>
            <p className="text-[10px] sm:text-[11px] text-slate-400 truncate mt-0.5">
              Window &amp; Hardware ERP
            </p>
          </div>
          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            className="lg:hidden p-1 rounded text-slate-400 hover:text-white cursor-pointer"
            aria-label="Close navigation"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto px-2.5 sm:px-3 py-2.5 sm:py-3 space-y-0.5">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeNav === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleNavigate(item.id)}
                className={`w-full flex items-center gap-2 sm:gap-2.5 px-2.5 sm:px-3 py-2 sm:py-2.5 rounded-lg text-xs sm:text-sm font-medium transition-colors text-left cursor-pointer ${
                  active
                    ? 'bg-white text-slate-950'
                    : 'text-slate-300 hover:bg-slate-900 hover:text-white'
                }`}
              >
                <Icon className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>
      </aside>

      {/* Main Content Workspace */}
      <div className="flex-1 min-w-0 flex flex-col min-h-screen">
        <header className="sticky top-0 z-20 bg-white/95 backdrop-blur-sm border-b border-slate-200 px-3 sm:px-6 h-11 sm:h-14 flex items-center justify-between gap-2.5">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-1.5 -ml-1 rounded-lg text-slate-700 hover:bg-slate-100 cursor-pointer"
              aria-label="Open navigation"
            >
              <Menu className="w-4 h-4" />
            </button>
            <div className="min-w-0">
              <h2 className="text-xs sm:text-base font-semibold text-slate-900 truncate leading-tight">
                {currentNavMeta.label}
              </h2>
              <p className="text-[10px] text-slate-500 truncate lg:hidden leading-tight">
                {settings.businessName || 'UNIQUE ALUMINIUM'}
              </p>
            </div>
          </div>
        </header>

        <main className="flex-1 p-2.5 sm:p-6 pb-16 lg:pb-6 max-w-[1600px] w-full mx-auto">
          {activeNav === 'dashboard' ? (
            <DashboardModule onNavigate={handleNavigate} />
          ) : (
            <Suspense
              fallback={
                <div className="space-y-4">
                  <div className="h-12 bg-white border border-slate-200 rounded-xl animate-pulse" />
                  <div className="h-64 bg-white border border-slate-200 rounded-xl animate-pulse" />
                </div>
              }
            >
              {activeNav === 'clients-projects' && (
                <ClientsProjectsModule
                  settings={settings}
                  initialFilter={navFilter}
                  onNotify={notify}
                />
              )}

              {activeNav === 'hardware-sales' && (
                <HardwareSalesModule user={user} settings={settings} onNotify={notify} />
              )}

              {activeNav === 'inventory-rates' && (
                <InventoryRatesModule
                  user={user}
                  settings={settings}
                  initialFilter={navFilter}
                  onNotify={notify}
                />
              )}

              {activeNav === 'material-usage' && <MaterialUsageWastageModule onNotify={notify} />}

              {activeNav === 'employees' && (
                <EmployeesModule user={user} settings={settings} onNotify={notify} />
              )}

              {activeNav === 'attendance-payroll' && (
                <AttendancePayrollModule user={user} settings={settings} onNotify={notify} />
              )}

              {activeNav === 'income-expenses' && (
                <IncomeExpensesModule
                  settings={settings}
                  onSettingsUpdated={setSettings}
                  onNotify={notify}
                />
              )}

              {activeNav === 'suppliers-purchases' && (
                <SuppliersPurchasesModule settings={settings} onNotify={notify} />
              )}

              {activeNav === 'reports' && <ReportsModule onNotify={notify} />}

              {activeNav === 'settings' && (
                <SettingsModule
                  user={user}
                  settings={settings}
                  onSettingsUpdated={setSettings}
                  onNotify={notify}
                />
              )}
            </Suspense>
          )}
        </main>
      </div>

      {/* Mobile Bottom Navigation Bar */}
      <nav
        aria-label="Mobile quick navigation"
        className="lg:hidden fixed bottom-0 inset-x-0 z-30 bg-white/95 backdrop-blur-sm border-t border-slate-200 pb-safe"
      >
        <div className="grid grid-cols-5 h-12">
          {(
            [
              { id: 'dashboard', label: 'Home', icon: LayoutDashboard },
              { id: 'clients-projects', label: 'Projects', icon: FolderKanban },
              { id: 'material-usage', label: 'Materials', icon: Scissors },
              { id: 'hardware-sales', label: 'Hardware', icon: ShoppingCart },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const active = activeNav === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleNavigate(item.id)}
                className={`flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium cursor-pointer ${
                  active ? 'text-slate-950 font-semibold' : 'text-slate-500'
                }`}
              >
                <Icon className={`w-4 h-4 ${active ? 'text-slate-950' : 'text-slate-400'}`} />
                <span>{item.label}</span>
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => setMobileMenuOpen(true)}
            className={`flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium cursor-pointer ${
              mobileMenuOpen ? 'text-slate-950 font-semibold' : 'text-slate-500'
            }`}
          >
            <Menu className="w-4 h-4 text-slate-500" />
            <span>More</span>
          </button>
        </div>
      </nav>

      {/* In-App Toast Stack */}
      {toasts.length > 0 && (
        <div className="fixed bottom-14 lg:bottom-4 left-2.5 right-2.5 sm:left-auto sm:right-4 z-50 space-y-2 sm:max-w-sm sm:w-full pointer-events-none">
          {toasts.map((t) => (
            <div
              key={t.id}
              className={`pointer-events-auto rounded-lg px-4 py-3 text-xs font-medium shadow-lg border ${
                t.tone === 'error'
                  ? 'bg-red-50 border-red-200 text-red-900'
                  : 'bg-slate-900 border-slate-800 text-white'
              }`}
            >
              {t.message}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
