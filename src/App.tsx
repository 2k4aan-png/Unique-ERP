import React, { useCallback, useEffect, useState } from 'react';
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
  LogOut,
  Eye,
  EyeOff,
  Lock,
} from 'lucide-react';
import { apiRequest, setAuthToken, setUnauthorizedHandler } from './lib/api';
import { AuthUser, BusinessSettings, DEFAULT_BUSINESS_SETTINGS } from '../shared/types';
import { DashboardModule } from './modules/DashboardModule';
import { ClientsProjectsModule } from './modules/ClientsProjectsModule';
import { HardwareSalesModule } from './modules/HardwareSalesModule';
import { InventoryRatesModule } from './modules/InventoryRatesModule';
import { MaterialUsageWastageModule } from './modules/MaterialUsageWastageModule';
import { EmployeesModule } from './modules/EmployeesModule';
import { AttendancePayrollModule } from './modules/AttendancePayrollModule';
import { IncomeExpensesModule } from './modules/IncomeExpensesModule';
import { SuppliersPurchasesModule } from './modules/SuppliersPurchasesModule';
import { ReportsModule } from './modules/ReportsModule';
import { SettingsModule } from './modules/SettingsModule';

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

export default function App() {
  const [bootLoading, setBootLoading] = useState(true);
  const [setupRequired, setSetupRequired] = useState(false);
  const [brandTitle, setBrandTitle] = useState('UNIQUE ALUMINIUM & INTERIORS');

  const [user, setUser] = useState<AuthUser | null>(null);
  const [settings, setSettings] = useState<BusinessSettings>(DEFAULT_BUSINESS_SETTINGS);

  // Minimal Login / First-run Setup state
  const [loginId, setLoginId] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [authSubmitting, setAuthSubmitting] = useState(false);
  const [authError, setAuthError] = useState('');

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
      if (res.settings.businessName) {
        setBrandTitle(res.settings.businessName);
      }
    } catch {
      // ignore if initial settings fail
    }
  }, []);

  const checkAuthStatus = useCallback(async () => {
    setBootLoading(true);
    try {
      const res = await apiRequest<{
        setupRequired: boolean;
        businessName?: string;
      }>('/api/auth/status', { skipAuth: true });
      setSetupRequired(Boolean(res.setupRequired));
      if (res.businessName) setBrandTitle(res.businessName);
    } catch {
      // keep default login state if status check temporarily fails
    } finally {
      setBootLoading(false);
    }
  }, []);

  useEffect(() => {
    checkAuthStatus();
    setUnauthorizedHandler(() => {
      setAuthToken(null);
      setUser(null);
      setAuthError('Session expired. Please sign in again.');
    });
  }, [checkAuthStatus]);

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError('');
    setAuthSubmitting(true);
    try {
      const endpoint = setupRequired ? '/api/auth/setup' : '/api/auth/login';
      const res = await apiRequest<{
        token: string;
        user: AuthUser;
      }>(endpoint, {
        method: 'POST',
        skipAuth: true,
        body: {
          username: loginId.trim(),
          password: loginPassword,
        },
      });
      setAuthToken(res.token);
      setUser(res.user);
      setSetupRequired(false);
      setLoginPassword('');
      await loadSettings();
    } catch (err) {
      setAuthError((err as Error).message || 'Invalid User ID or password.');
    } finally {
      setAuthSubmitting(false);
    }
  };

  const handleSignOut = async () => {
    try {
      await apiRequest('/api/auth/logout', { method: 'POST' });
    } catch {
      // clear local session regardless
    } finally {
      setAuthToken(null);
      setUser(null);
      setLoginPassword('');
      setAuthError('');
      setMobileMenuOpen(false);
    }
  };

  const handleNavigate = (tab: string, filter?: string) => {
    setActiveNav(tab as NavId);
    setNavFilter(filter);
    setMobileMenuOpen(false);
  };

  if (bootLoading) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
        <p className="text-xs sm:text-sm text-slate-500">Loading...</p>
      </div>
    );
  }

  // Minimal starting open page requiring User ID & Password
  if (!user) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
        <div className="w-full max-w-sm bg-white border border-slate-200 rounded-xl p-6 sm:p-7 shadow-sm">
          <div className="mb-6">
            <div className="w-9 h-9 rounded-lg bg-slate-900 text-white flex items-center justify-center mb-4">
              <Lock className="w-4 h-4" />
            </div>
            <h1 className="text-base sm:text-lg font-bold tracking-tight text-slate-900 leading-snug">
              {brandTitle}
            </h1>
            <p className="text-xs text-slate-500 mt-1">
              {setupRequired
                ? 'Set your initial User ID and password to enter the ERP.'
                : 'Enter your User ID and password to continue.'}
            </p>
          </div>

          <form onSubmit={handleAuthSubmit} className="space-y-4">
            <div>
              <label htmlFor="erp-user-id" className="block text-xs font-medium text-slate-700 mb-1.5">
                User ID
              </label>
              <input
                id="erp-user-id"
                type="text"
                autoComplete="username"
                autoFocus
                required
                placeholder="Enter User ID"
                value={loginId}
                onChange={(e) => setLoginId(e.target.value)}
                className="w-full min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-500"
              />
            </div>

            <div>
              <label htmlFor="erp-password" className="block text-xs font-medium text-slate-700 mb-1.5">
                Password
              </label>
              <div className="relative">
                <input
                  id="erp-password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete={setupRequired ? 'new-password' : 'current-password'}
                  required
                  placeholder={setupRequired ? 'Minimum 6 characters' : 'Enter password'}
                  value={loginPassword}
                  onChange={(e) => setLoginPassword(e.target.value)}
                  className="w-full min-h-[40px] rounded-lg border border-slate-300 bg-white pl-3 pr-10 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-500"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {authError && (
              <div className="rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-xs text-red-700">
                {authError}
              </div>
            )}

            <button
              type="submit"
              disabled={authSubmitting}
              className="w-full min-h-[40px] rounded-lg bg-slate-900 text-white text-sm font-medium hover:bg-slate-800 transition-colors disabled:opacity-60 cursor-pointer"
            >
              {authSubmitting
                ? 'Verifying...'
                : setupRequired
                ? 'Create Account & Enter'
                : 'Enter ERP'}
            </button>
          </form>
        </div>
      </div>
    );
  }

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

        <div className="p-2.5 sm:p-3 border-t border-slate-800">
          <button
            type="button"
            onClick={handleSignOut}
            className="w-full flex items-center gap-2 px-2.5 sm:px-3 py-2 rounded-lg text-xs font-medium text-slate-300 hover:bg-slate-900 hover:text-white transition-colors cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5 shrink-0" />
            <span>Sign Out</span>
          </button>
        </div>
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
          {activeNav === 'dashboard' && <DashboardModule onNavigate={handleNavigate} />}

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
