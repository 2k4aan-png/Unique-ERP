import React, { Suspense, lazy, useCallback, useEffect, useState } from 'react';
import {
  LayoutDashboard,
  FolderKanban,
  ShoppingCart,
  Tag,
  CalendarCheck,
  Banknote,
  Wallet,
  Truck,
  BarChart3,
  Settings,
  Menu,
  X,
} from 'lucide-react';
import { apiRequest, ApiActivityState, subscribeApiActivity } from './lib/api';
import { isPrivatePreviewOrigin } from './lib/whatsapp';
import { AuthUser, BusinessSettings, DEFAULT_BUSINESS_SETTINGS } from '../shared/types';
import { DashboardModule } from './modules/DashboardModule';
import { UniqueBrandLockup, UniqueBrandMark } from './components/BrandLogo';
import { MinimalLoader, UpdatingOverlay } from './components/ui/MinimalLoader';

const ClientsProjectsModule = lazy(() =>
  import('./modules/ClientsProjectsModule').then((m) => ({ default: m.ClientsProjectsModule }))
);
const HardwareSalesModule = lazy(() =>
  import('./modules/HardwareSalesModule').then((m) => ({ default: m.HardwareSalesModule }))
);
const RatesModule = lazy(() =>
  import('./modules/RatesModule').then((m) => ({ default: m.RatesModule }))
);
const AttendanceModule = lazy(() =>
  import('./modules/AttendanceModule').then((m) => ({ default: m.AttendanceModule }))
);
const PayrollModule = lazy(() =>
  import('./modules/PayrollModule').then((m) => ({ default: m.PayrollModule }))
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
  | 'rates'
  | 'attendance'
  | 'payroll'
  | 'income-expenses'
  | 'suppliers-purchases'
  | 'reports'
  | 'settings';

const NAV_ITEMS: Array<{ id: NavId; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'clients-projects', label: 'Clients & Projects', icon: FolderKanban },
  { id: 'hardware-sales', label: 'Hardware Sales', icon: ShoppingCart },
  { id: 'rates', label: 'Rates', icon: Tag },
  { id: 'attendance', label: 'Attendance', icon: CalendarCheck },
  { id: 'payroll', label: 'Payroll', icon: Banknote },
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
  const [apiActivity, setApiActivity] = useState<ApiActivityState>({
    activeMutations: 0,
    activeGets: 0,
    isUpdating: false,
  });

  useEffect(() => {
    return subscribeApiActivity(setApiActivity);
  }, []);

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
      }>('/api/settings', { silent: true });
      let nextSettings = res.settings;

      // Auto-learn the live public website domain (e.g. Vercel) so even bills generated
      // inside AI Studio preview link to the public no-login PDF download URL.
      if (
        typeof window !== 'undefined' &&
        window.location?.origin &&
        !isPrivatePreviewOrigin(window.location.origin) &&
        !nextSettings.publicAppUrl
      ) {
        const publicOrigin = window.location.origin.replace(/\/+$/, '');
        nextSettings = { ...nextSettings, publicAppUrl: publicOrigin };
        if (user.role === 'OWNER') {
          apiRequest<{ settings: BusinessSettings }>('/api/settings', {
            method: 'PUT',
            body: { publicAppUrl: publicOrigin },
            silent: true,
          }).catch(() => {});
        }
      }

      setSettings(nextSettings);
    } catch {
      // ignore if initial settings fail
    }
  }, [user.role]);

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
        className={`fixed inset-y-0 left-0 z-40 w-60 sm:w-64 bg-[#0F172A] text-slate-100 flex flex-col border-r border-slate-800/80 transition-transform duration-200 lg:static lg:translate-x-0 ${
          mobileMenuOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="h-[3px] w-full bg-[#15803D] shrink-0" />
        <div className="px-4 py-3.5 sm:px-5 sm:py-4 border-b border-slate-800/90 flex items-center justify-between gap-2">
          <UniqueBrandLockup
            prefix={settings.brandPrefix || 'Unique'}
            suffix={settings.brandSuffix || 'ALUMINIUM & INTERIORS'}
            theme="dark"
          />
          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            className="lg:hidden p-1 rounded text-slate-400 hover:text-white cursor-pointer shrink-0"
            aria-label="Close navigation"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto px-2.5 sm:px-3 py-3 pb-20 lg:pb-3 space-y-0.5">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeNav === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleNavigate(item.id)}
                className={`w-full flex items-center gap-2.5 px-3 py-2 sm:py-2.5 rounded-lg text-xs sm:text-sm font-medium transition-all duration-150 ease-out active:scale-[0.98] text-left cursor-pointer ${
                  active
                    ? 'bg-[#15803D] text-white shadow-sm'
                    : 'text-slate-300 hover:bg-slate-800/80 hover:text-white'
                }`}
              >
                <Icon className={`w-4 h-4 shrink-0 transition-transform duration-150 ${active ? 'text-white' : 'text-slate-400'}`} />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="hidden lg:block px-4 py-3 border-t border-slate-800/90 text-[10px] text-slate-400">
          <p className="font-medium text-slate-300 truncate">uPVC &amp; Aluminium ERP</p>
          <p className="truncate mt-0.5">{settings.email || 'uniquewindows.in@gmail.com'}</p>
        </div>
      </aside>

      {/* Main Content Workspace */}
      <div className="flex-1 min-w-0 flex flex-col min-h-screen">
        <header className="sticky top-0 z-20 bg-white/95 backdrop-blur-sm border-b border-slate-200">
          <div className="px-3 sm:px-6 h-12 sm:h-14 flex items-center justify-between gap-2.5">
            <div className="flex items-center gap-2.5 min-w-0">
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                className="lg:hidden p-1.5 -ml-1 rounded-lg text-slate-700 hover:bg-slate-100 cursor-pointer"
                aria-label="Open navigation"
              >
                <Menu className="w-4 h-4" />
              </button>
              <UniqueBrandMark theme="light" className="w-6 h-6 shrink-0 lg:hidden" />
              <div className="min-w-0">
                <h2 className="text-xs sm:text-base font-semibold text-[#0F172A] truncate leading-tight">
                  {currentNavMeta.label}
                </h2>
                <p className="text-[10px] font-semibold tracking-wider uppercase text-[#15803D] truncate lg:hidden leading-tight">
                  {settings.brandPrefix || 'Unique'} {settings.brandSuffix || 'ALUMINIUM & INTERIORS'}
                </p>
              </div>
            </div>
          </div>

          {/* Mobile Top Quick-Tab Strip (avoids bottom-right floating host badges) */}
          <nav
            aria-label="Mobile quick navigation"
            className="lg:hidden border-t border-slate-100 px-2 py-1.5 flex items-center gap-1 overflow-x-auto no-scrollbar"
          >
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = activeNav === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleNavigate(item.id)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-medium whitespace-nowrap shrink-0 transition-all duration-150 ease-out active:scale-[0.96] cursor-pointer ${
                    active
                      ? 'bg-[#0F172A] text-white shadow-xs'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  <Icon className={`w-3.5 h-3.5 shrink-0 ${active ? 'text-[#4ADE80]' : 'text-slate-500'}`} />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>
        </header>

        <main className="flex-1 p-2.5 sm:p-6 pb-24 lg:pb-6 max-w-[1600px] w-full mx-auto">
          <div key={activeNav} className="animate-tab-enter">
          {activeNav === 'dashboard' ? (
            <DashboardModule onNavigate={handleNavigate} />
          ) : (
            <Suspense fallback={<MinimalLoader label={`Loading ${currentNavMeta.label}...`} />}>
              {activeNav === 'clients-projects' && (
                <ClientsProjectsModule
                  settings={settings}
                  initialFilter={navFilter}
                  onNotify={notify}
                />
              )}

              {activeNav === 'hardware-sales' && (
                <HardwareSalesModule
                  user={user}
                  settings={settings}
                  onSettingsUpdated={setSettings}
                  onNotify={notify}
                />
              )}

              {activeNav === 'rates' && <RatesModule onNotify={notify} />}

              {activeNav === 'attendance' && <AttendanceModule onNotify={notify} />}

              {activeNav === 'payroll' && <PayrollModule settings={settings} onNotify={notify} />}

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
          </div>
        </main>
      </div>

      {/* Global Minimalist Updating Overlay (shown while saving edits until fresh data loads) */}
      <UpdatingOverlay visible={apiActivity.isUpdating} />

      {/* In-App Toast Stack (top-anchored on mobile to stay clear of bottom-right floating badges) */}
      {toasts.length > 0 && (
        <div className="fixed top-24 lg:top-auto lg:bottom-4 left-2.5 right-2.5 sm:left-auto sm:right-4 z-50 space-y-2 sm:max-w-sm sm:w-full pointer-events-none">
          {toasts.map((t) => (
            <div
              key={t.id}
              className={`pointer-events-auto rounded-lg px-4 py-3 text-xs font-medium shadow-lg border animate-toast-in ${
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
