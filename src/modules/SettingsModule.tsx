import React, { useEffect, useState } from 'react';
import { ColumnDef } from '../components/ui/Primitives';
import {
  Save,
  Database,
  RefreshCw,
  Download,
  Plus,
  CheckCircle2,
  AlertCircle,
  UserPlus,
  Upload,
  GripVertical,
  ArrowUp,
  ArrowDown,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import {
  AuthUser,
  BusinessSettings,
  ProjectStageConfig,
  SHEET_NAMES,
  todayISO,
} from '../../shared/types';
import {
  Button,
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

interface DbStatus {
  mode: 'google_sheets' | 'memory_sandbox';
  connected: boolean;
  spreadsheetId: string;
  spreadsheetTitle?: string;
  authMethod?: string;
  missingTabs: string[];
  headerIssues: Array<{ tab: string; missingHeaders: string[] }>;
  error?: string;
}

type SettingsTab = 'business' | 'billing' | 'stages' | 'users' | 'database' | 'audit';

export function SettingsModule({
  user,
  settings,
  onSettingsUpdated,
  onNotify,
}: {
  user: AuthUser;
  settings: BusinessSettings;
  onSettingsUpdated: (next: BusinessSettings) => void;
  onNotify: (msg: string, tone?: 'info' | 'error') => void;
}) {
  const isOwner = user.role === 'OWNER';
  const [tab, setTab] = useState<SettingsTab>('business');
  const [draft, setDraft] = useState<BusinessSettings>(settings);
  const [dbStatus, setDbStatus] = useState<DbStatus | null>(null);
  const [sequences, setSequences] = useState<Array<Record<string, string>>>([]);
  const [users, setUsers] = useState<AuthUser[]>([]);
  const [auditLogs, setAuditLogs] = useState<Array<Record<string, string>>>([]);

  const [initialLoading, setInitialLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testingDb, setTestingDb] = useState(false);
  const [initingDb, setInitingDb] = useState(false);
  const [sheetIdInput, setSheetIdInput] = useState(settings.spreadsheetIdOverride || '');

  // New stage, drag reorder & units helpers
  const [newStageName, setNewStageName] = useState('');
  const [dragStageIdx, setDragStageIdx] = useState<number | null>(null);
  const [dragOverStageIdx, setDragOverStageIdx] = useState<number | null>(null);
  const [unitsText, setUnitsText] = useState(settings.inventoryUnits.join(', '));
  const [methodsText, setMethodsText] = useState(settings.paymentMethods.join(', '));

  // New user modal
  const [showUserModal, setShowUserModal] = useState(false);
  const [userForm, setUserForm] = useState({
    username: '',
    fullName: '',
    role: 'STAFF' as 'OWNER' | 'STAFF',
    password: '',
  });

  // Change password modal
  const [showPassModal, setShowPassModal] = useState(false);
  const [passForm, setPassForm] = useState({
    currentPassword: '',
    newPassword: '',
    confirmPassword: '',
  });

  useEffect(() => {
    setDraft(settings);
    setUnitsText(settings.inventoryUnits.join(', '));
    setMethodsText(settings.paymentMethods.join(', '));
    if (settings.spreadsheetIdOverride) setSheetIdInput(settings.spreadsheetIdOverride);
  }, [settings]);

  const loadSettingsData = async () => {
    try {
      const res = await apiRequest<{
        settings: BusinessSettings;
        dbStatus: DbStatus;
        sequences: Array<Record<string, string>>;
      }>('/api/settings');
      setDraft(res.settings);
      setDbStatus(res.dbStatus);
      setSequences(res.sequences);
      if (res.dbStatus.spreadsheetId && !sheetIdInput) {
        setSheetIdInput(res.dbStatus.spreadsheetId);
      }

      if (isOwner) {
        const [uRes, aRes] = await Promise.all([
          apiRequest<{ users: AuthUser[] }>('/api/users'),
          apiRequest<{ logs: Array<Record<string, string>> }>('/api/audit-log'),
        ]);
        setUsers(uRes.users);
        setAuditLogs(aRes.logs);
      }
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setInitialLoading(false);
    }
  };

  useEffect(() => {
    loadSettingsData();
  }, []);

  const handleSaveSettings = async (overridePayload?: Partial<BusinessSettings>) => {
    if (!isOwner) {
      onNotify('Only Business Owners can modify system settings.', 'error');
      return;
    }
    setSaving(true);
    try {
      const payload: BusinessSettings = {
        ...draft,
        inventoryUnits: unitsText
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
        paymentMethods: methodsText
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
        ...overridePayload,
      };
      const res = await apiRequest<{ settings: BusinessSettings }>('/api/settings', {
        method: 'PUT',
        body: payload,
      });
      onSettingsUpdated(res.settings);
      onNotify('Settings saved successfully');
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleLogoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 400 * 1024) {
      onNotify('Please choose a logo image under 400 KB.', 'error');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setDraft((prev) => ({ ...prev, logoData: String(reader.result || '') }));
    };
    reader.readAsDataURL(file);
  };

  const handleUpdateSequence = async (seq: Record<string, string>, nextVal: string) => {
    try {
      await apiRequest(`/api/settings/sequences/${seq.seq_key}`, {
        method: 'PUT',
        body: {
          prefix: seq.prefix,
          current_value: Number(nextVal),
          padding: Number(seq.padding || 4),
        },
      });
      onNotify(`Updated counter ${seq.seq_key}`);
      await loadSettingsData();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    }
  };

  const handleAddStage = () => {
    const trimmed = newStageName.trim();
    if (!trimmed) return;
    const nextStage: ProjectStageConfig = {
      id: `stage_${Date.now()}`,
      name: trimmed,
      order: draft.projectStages.length + 1,
      active: true,
    };
    setDraft((prev) => ({ ...prev, projectStages: [...prev.projectStages, nextStage] }));
    setNewStageName('');
  };

  const handleStageChange = (id: string, patch: Partial<ProjectStageConfig>) => {
    setDraft((prev) => ({
      ...prev,
      projectStages: prev.projectStages.map((s) => (s.id === id ? { ...s, ...patch } : s)),
    }));
  };

  const handleMoveStage = (fromIdx: number, toIdx: number) => {
    if (fromIdx === toIdx || fromIdx < 0 || toIdx < 0) return;
    setDraft((prev) => {
      if (fromIdx >= prev.projectStages.length || toIdx >= prev.projectStages.length) return prev;
      const next = [...prev.projectStages];
      const [moved] = next.splice(fromIdx, 1);
      next.splice(toIdx, 0, moved);
      return {
        ...prev,
        projectStages: next.map((stage, idx) => ({ ...stage, order: idx + 1 })),
      };
    });
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await apiRequest('/api/users', { method: 'POST', body: userForm });
      onNotify(`Created ${userForm.role} account "${userForm.username}"`);
      setShowUserModal(false);
      setUserForm({ username: '', fullName: '', role: 'STAFF', password: '' });
      await loadSettingsData();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (passForm.newPassword !== passForm.confirmPassword) {
      onNotify('New passwords do not match.', 'error');
      return;
    }
    setSaving(true);
    try {
      await apiRequest('/api/auth/change-password', {
        method: 'POST',
        body: {
          currentPassword: passForm.currentPassword,
          newPassword: passForm.newPassword,
        },
      });
      onNotify('Password updated successfully.');
      setShowPassModal(false);
      setPassForm({ currentPassword: '', newPassword: '', confirmPassword: '' });
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleTestDb = async () => {
    setTestingDb(true);
    try {
      const res = await apiRequest<{ status: DbStatus }>('/api/database/test', {
        method: 'POST',
        body: { spreadsheetId: sheetIdInput.trim() },
      });
      setDbStatus(res.status);
      if (res.status.connected) {
        onNotify(`Connected to Google Sheet: ${res.status.spreadsheetTitle || res.status.spreadsheetId}`);
      } else {
        onNotify(res.status.error || 'Google Sheets not connected', 'error');
      }
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setTestingDb(false);
    }
  };

  const handleInitSchema = async () => {
    setInitingDb(true);
    try {
      const res = await apiRequest<{
        createdTabs: string[];
        updatedHeaders: string[];
        status: DbStatus;
      }>('/api/database/initialize', {
        method: 'POST',
        body: { spreadsheetId: sheetIdInput.trim() },
      });
      setDbStatus(res.status);
      onNotify(
        `Schema ready: created ${res.createdTabs.length} tabs, validated ${res.updatedHeaders.length} header rows.`
      );
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setInitingDb(false);
    }
  };

  const handleBackupDownload = async () => {
    try {
      const res = await apiRequest<Record<string, unknown>>('/api/database/backup');
      const blob = new Blob([JSON.stringify(res, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `Unique_Aluminium_ERP_Backup_${todayISO()}.json`;
      a.click();
      URL.revokeObjectURL(url);
      onNotify('Full JSON database backup downloaded');
    } catch (err) {
      onNotify((err as Error).message, 'error');
    }
  };

  const auditCols: ColumnDef<Record<string, string>, unknown>[] = [
    {
      header: 'Timestamp',
      accessorKey: 'timestamp',
      cell: ({ getValue }) => (
        <span className="font-num text-xs text-slate-600">
          {String(getValue() || '').replace('T', ' ').slice(0, 19)}
        </span>
      ),
    },
    {
      header: 'Actor',
      accessorKey: 'actor_name',
      cell: ({ row }) => (
        <span className="text-xs font-medium text-slate-900">
          {row.original.actor_name} <span className="text-slate-500">({row.original.actor_role})</span>
        </span>
      ),
    },
    { header: 'Action', accessorKey: 'action', cell: ({ getValue }) => <span className="font-num text-xs font-semibold">{String(getValue())}</span> },
    { header: 'Entity', accessorKey: 'entity_type' },
    { header: 'Summary', accessorKey: 'summary' },
  ];

  const tabs: Array<{ id: SettingsTab; label: string; ownerOnly?: boolean }> = [
    { id: 'business', label: 'Business & Bank' },
    { id: 'billing', label: 'Prefixes, GST & Units' },
    { id: 'stages', label: 'Project Stages (25)' },
    { id: 'users', label: 'Users & Roles', ownerOnly: true },
    { id: 'database', label: 'Google Sheets DB', ownerOnly: true },
    { id: 'audit', label: 'Audit Log', ownerOnly: true },
  ];

  if (initialLoading) {
    return <MinimalLoader label="Loading settings..." />;
  }

  return (
    <div className="space-y-6">
      <div className="overflow-x-auto no-scrollbar -mx-3.5 px-3.5 sm:mx-0 sm:px-0">
        <div className="flex flex-nowrap sm:flex-wrap items-center gap-1.5 min-w-max sm:min-w-0">
          {tabs
            .filter((t) => !t.ownerOnly || isOwner)
            .map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                  tab === t.id
                    ? 'bg-slate-900 text-white'
                    : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
                }`}
              >
                {t.label}
              </button>
            ))}
        </div>
      </div>

      {/* Business & Bank Details */}
      <div key={tab} className="animate-tab-enter space-y-6">
      {tab === 'business' && (
        <Panel
          title="Company Profile, Logo & Bank Information"
          subtitle="Automatically synced to Window Estimates/Bills, Hardware Tax Invoices, Payment Receipts, and Payroll Statements."
          action={
            isOwner && (
              <Button size="sm" onClick={() => handleSaveSettings()} disabled={saving}>
                <Save className="w-3.5 h-3.5" />
                {saving ? 'Saving...' : 'Save Changes'}
              </Button>
            )
          }
        >
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <FieldLabel required>Business Legal Name</FieldLabel>
              <Input
                value={draft.businessName}
                disabled={!isOwner}
                onChange={(e) => setDraft({ ...draft, businessName: e.target.value })}
              />
            </div>
            <div>
              <FieldLabel>GSTIN</FieldLabel>
              <Input
                value={draft.gstin}
                disabled={!isOwner}
                onChange={(e) => setDraft({ ...draft, gstin: e.target.value.toUpperCase() })}
              />
            </div>
            <div>
              <FieldLabel>Phone / Mobile</FieldLabel>
              <Input
                value={draft.phone}
                disabled={!isOwner}
                onChange={(e) => setDraft({ ...draft, phone: e.target.value })}
              />
            </div>
            <div>
              <FieldLabel>Email</FieldLabel>
              <Input
                type="email"
                value={draft.email}
                disabled={!isOwner}
                onChange={(e) => setDraft({ ...draft, email: e.target.value })}
              />
            </div>
            <div className="md:col-span-2">
              <FieldLabel>Live Website URL (for Customer WhatsApp PDF Downloads)</FieldLabel>
              <Input
                type="url"
                placeholder="https://your-app.vercel.app"
                value={draft.publicAppUrl || ''}
                disabled={!isOwner}
                onChange={(e) => setDraft({ ...draft, publicAppUrl: e.target.value })}
              />
              <p className="text-[11px] text-slate-500 mt-1">
                Used for customer PDF bill download links in WhatsApp so customers download bills directly without seeing an AI Studio sign-in popup.
              </p>
            </div>
            <div className="md:col-span-2">
              <FieldLabel>Business Address</FieldLabel>
              <Textarea
                rows={2}
                value={draft.address}
                disabled={!isOwner}
                onChange={(e) => setDraft({ ...draft, address: e.target.value })}
              />
            </div>
            <div>
              <FieldLabel>Header Subtitle Line 1</FieldLabel>
              <Input
                value={draft.sub1}
                disabled={!isOwner}
                onChange={(e) => setDraft({ ...draft, sub1: e.target.value })}
              />
            </div>
            <div>
              <FieldLabel>Header Subtitle Line 2</FieldLabel>
              <Input
                value={draft.sub2}
                disabled={!isOwner}
                onChange={(e) => setDraft({ ...draft, sub2: e.target.value })}
              />
            </div>
            <div className="md:col-span-2 flex items-center gap-4 border border-slate-200 rounded-lg p-3.5">
              {draft.logoData ? (
                <img
                  src={draft.logoData}
                  alt="Company logo"
                  className="h-12 w-auto object-contain border border-slate-200 rounded p-1 bg-white"
                />
              ) : (
                <div className="h-12 w-24 rounded border border-dashed border-slate-300 flex items-center justify-center text-xs text-slate-400">
                  No Logo
                </div>
              )}
              <div className="flex-1">
                <p className="text-xs font-semibold text-slate-800">Company Logo (Optional)</p>
                <p className="text-xs text-slate-500">PNG/JPG under 400 KB; printed on Window Billing & proposals.</p>
              </div>
              {isOwner && (
                <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 text-xs font-medium text-slate-800 hover:bg-slate-50 cursor-pointer">
                  <Upload className="w-3.5 h-3.5" />
                  Upload Logo
                  <input type="file" accept="image/*" onChange={handleLogoUpload} className="hidden" />
                </label>
              )}
            </div>
          </div>

          <h4 className="text-sm font-semibold text-slate-900 mt-6 mb-3 pt-4 border-t border-slate-200">
            Bank & UPI Details
          </h4>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <FieldLabel>Account Name</FieldLabel>
              <Input
                value={draft.bankAccName}
                disabled={!isOwner}
                onChange={(e) => setDraft({ ...draft, bankAccName: e.target.value })}
              />
            </div>
            <div>
              <FieldLabel>Bank & Branch</FieldLabel>
              <Input
                value={draft.bankBranch}
                disabled={!isOwner}
                onChange={(e) => setDraft({ ...draft, bankBranch: e.target.value })}
              />
            </div>
            <div>
              <FieldLabel>Account Number</FieldLabel>
              <Input
                value={draft.bankAccNo}
                disabled={!isOwner}
                onChange={(e) => setDraft({ ...draft, bankAccNo: e.target.value })}
              />
            </div>
            <div>
              <FieldLabel>IFSC Code</FieldLabel>
              <Input
                value={draft.bankIfsc}
                disabled={!isOwner}
                onChange={(e) => setDraft({ ...draft, bankIfsc: e.target.value.toUpperCase() })}
              />
            </div>
            <div>
              <FieldLabel>UPI ID</FieldLabel>
              <Input
                placeholder="e.g., uniquealuminium@icici"
                value={draft.upiId}
                disabled={!isOwner}
                onChange={(e) => setDraft({ ...draft, upiId: e.target.value })}
              />
            </div>
            <div>
              <FieldLabel>Bank Address</FieldLabel>
              <Input
                value={draft.bankAddr}
                disabled={!isOwner}
                onChange={(e) => setDraft({ ...draft, bankAddr: e.target.value })}
              />
            </div>
          </div>

          <div className="mt-6 pt-4 border-t border-slate-200 space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <FieldLabel>Default Quotation Validity</FieldLabel>
                <Input
                  value={draft.quotationValidity}
                  disabled={!isOwner}
                  onChange={(e) => setDraft({ ...draft, quotationValidity: e.target.value })}
                />
              </div>
            </div>
            <div>
              <FieldLabel>Standard Terms & Conditions</FieldLabel>
              <Textarea
                rows={4}
                value={draft.standardTerms}
                disabled={!isOwner}
                onChange={(e) => setDraft({ ...draft, standardTerms: e.target.value })}
              />
            </div>
          </div>
        </Panel>
      )}

      {/* Prefixes, GST, Units & Sequences */}
      {tab === 'billing' && (
        <div className="space-y-6">
          <Panel
            title="GST, Prefixes, Units & Payroll Defaults"
            action={
              isOwner && (
                <Button size="sm" onClick={() => handleSaveSettings()} disabled={saving}>
                  <Save className="w-3.5 h-3.5" />
                  Save Changes
                </Button>
              )
            }
          >
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <FieldLabel>Default GST Rate (%)</FieldLabel>
                <Input
                  type="number"
                  value={draft.defaultGstRate}
                  disabled={!isOwner}
                  onChange={(e) => setDraft({ ...draft, defaultGstRate: Number(e.target.value) })}
                />
              </div>
              <div>
                <FieldLabel>Default GST Mode</FieldLabel>
                <Select
                  value={draft.defaultGstType}
                  disabled={!isOwner}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      defaultGstType: e.target.value as 'CGST_SGST' | 'IGST' | 'NONE',
                    })
                  }
                >
                  <option value="CGST_SGST">CGST + SGST (Karnataka Intra-State)</option>
                  <option value="IGST">IGST (Inter-State)</option>
                  <option value="NONE">No GST / Cash Bill</option>
                </Select>
              </div>
              <div>
                <FieldLabel>Standard Monthly Working Days</FieldLabel>
                <Input
                  type="number"
                  value={draft.standardMonthlyDays}
                  disabled={!isOwner}
                  onChange={(e) => setDraft({ ...draft, standardMonthlyDays: Number(e.target.value) || 26 })}
                />
              </div>
              <div>
                <FieldLabel>Overtime Hourly Multiplier</FieldLabel>
                <Input
                  type="number"
                  step="0.1"
                  value={draft.overtimeHourlyMultiplier}
                  disabled={!isOwner}
                  onChange={(e) => setDraft({ ...draft, overtimeHourlyMultiplier: Number(e.target.value) || 1.5 })}
                />
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3 mt-5 pt-4 border-t border-slate-200">
              {(
                [
                  ['prefixEstimate', 'Estimate'],
                  ['prefixFinalEstimate', 'Final Est.'],
                  ['prefixFinalBill', 'Final Bill'],
                  ['prefixHardwareInvoice', 'Hardware Inv.'],
                  ['prefixReceipt', 'Receipt'],
                  ['prefixPurchase', 'Purchase'],
                  ['prefixPayroll', 'Payroll'],
                ] as const
              ).map(([key, label]) => (
                <div key={key}>
                  <FieldLabel>{label}</FieldLabel>
                  <Input
                    value={draft[key]}
                    disabled={!isOwner}
                    onChange={(e) => setDraft({ ...draft, [key]: e.target.value })}
                  />
                </div>
              ))}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mt-5 pt-4 border-t border-slate-200">
              <div>
                <FieldLabel>Inventory Units (comma-separated)</FieldLabel>
                <Textarea
                  rows={2}
                  value={unitsText}
                  disabled={!isOwner}
                  onChange={(e) => setUnitsText(e.target.value)}
                />
              </div>
              <div>
                <FieldLabel>Payment Methods (comma-separated)</FieldLabel>
                <Textarea
                  rows={2}
                  value={methodsText}
                  disabled={!isOwner}
                  onChange={(e) => setMethodsText(e.target.value)}
                />
              </div>
            </div>
          </Panel>

          {isOwner && sequences.length > 0 && (
            <Panel
              title="Active Document Sequence Counters"
              subtitle="Adjust the last issued number for any document series."
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {sequences.map((seq) => (
                  <div
                    key={seq.id}
                    className="flex items-center justify-between gap-3 border border-slate-200 rounded-lg p-3"
                  >
                    <div>
                      <p className="text-xs font-semibold text-slate-900">{seq.seq_key}</p>
                      <p className="text-xs text-slate-500">Prefix: {seq.prefix}</p>
                    </div>
                    <input
                      type="number"
                      defaultValue={seq.current_value}
                      onBlur={(e) => {
                        if (e.target.value !== seq.current_value) {
                          handleUpdateSequence(seq, e.target.value);
                        }
                      }}
                      className="w-24 rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm font-num text-right"
                    />
                  </div>
                ))}
              </div>
            </Panel>
          )}
        </div>
      )}

      {/* Configurable Project Stages */}
      {tab === 'stages' && (
        <Panel
          title="Configurable Project Workflow Stages"
          subtitle="Drag stages up or down (or use the arrows), rename, activate/deactivate, or add stages, then click Save Stages."
          action={
            isOwner && (
              <Button size="sm" onClick={() => handleSaveSettings()} disabled={saving}>
                <Save className="w-3.5 h-3.5" />
                Save Stages
              </Button>
            )
          }
        >
          {isOwner && (
            <div className="flex gap-2 mb-4">
              <Input
                placeholder="Add new custom stage name..."
                value={newStageName}
                onChange={(e) => setNewStageName(e.target.value)}
              />
              <Button variant="secondary" onClick={handleAddStage}>
                <Plus className="w-4 h-4" />
                Add Stage
              </Button>
            </div>
          )}

          <div className="divide-y divide-slate-200 border border-slate-200 rounded-lg overflow-hidden">
            {draft.projectStages.map((stage, idx) => {
              const isDragging = dragStageIdx === idx;
              const isDropTarget = dragStageIdx !== null && dragOverStageIdx === idx && dragStageIdx !== idx;
              const dropBorderClass = isDropTarget
                ? dragStageIdx! < idx
                  ? 'border-b-2 border-b-[#15803D] bg-emerald-50/40'
                  : 'border-t-2 border-t-[#15803D] bg-emerald-50/40'
                : '';
              return (
                <div
                  key={stage.id}
                  onMouseDown={(e) => {
                    if (!isOwner) return;
                    if (!(e.target as HTMLElement).closest('input, select, textarea, button, label')) {
                      e.currentTarget.draggable = true;
                    }
                  }}
                  onMouseUp={(e) => {
                    e.currentTarget.draggable = false;
                  }}
                  onDragStart={(e) => {
                    if (!isOwner) return;
                    setDragStageIdx(idx);
                    setDragOverStageIdx(idx);
                    e.dataTransfer.effectAllowed = 'move';
                    e.dataTransfer.setData('text/plain', String(idx));
                  }}
                  onDragOver={(e) => {
                    if (!isOwner || dragStageIdx === null) return;
                    e.preventDefault();
                    e.dataTransfer.dropEffect = 'move';
                    if (dragOverStageIdx !== idx) {
                      setDragOverStageIdx(idx);
                    }
                  }}
                  onDrop={(e) => {
                    if (!isOwner) return;
                    e.preventDefault();
                    if (dragStageIdx !== null && dragStageIdx !== idx) {
                      handleMoveStage(dragStageIdx, idx);
                    }
                    setDragStageIdx(null);
                    setDragOverStageIdx(null);
                  }}
                  onDragEnd={(e) => {
                    e.currentTarget.draggable = false;
                    setDragStageIdx(null);
                    setDragOverStageIdx(null);
                  }}
                  className={`flex items-center gap-2.5 px-3 py-2.5 bg-white transition-colors ${
                    isDragging ? 'opacity-45 bg-slate-50' : ''
                  } ${dropBorderClass}`}
                >
                  {isOwner && (
                    <span
                      title="Drag to reorder"
                      className="text-slate-400 hover:text-slate-600 cursor-grab active:cursor-grabbing shrink-0 select-none"
                    >
                      <GripVertical className="w-4 h-4" />
                    </span>
                  )}
                  <span className="text-xs font-num text-slate-400 w-6 shrink-0 select-none">{idx + 1}.</span>
                  <input
                    type="text"
                    value={stage.name}
                    disabled={!isOwner}
                    onChange={(e) => handleStageChange(stage.id, { name: e.target.value })}
                    className="flex-1 min-w-0 text-sm text-slate-900 bg-transparent border-b border-transparent focus:border-slate-400 focus:outline-none py-0.5"
                  />
                  {isOwner && (
                    <div className="inline-flex items-center gap-0.5 shrink-0">
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => handleMoveStage(idx, idx - 1)}
                        title="Move up"
                        aria-label={`Move ${stage.name} up`}
                        className="p-1 rounded text-slate-500 hover:bg-slate-100 hover:text-slate-900 disabled:opacity-25 disabled:cursor-not-allowed cursor-pointer"
                      >
                        <ArrowUp className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === draft.projectStages.length - 1}
                        onClick={() => handleMoveStage(idx, idx + 1)}
                        title="Move down"
                        aria-label={`Move ${stage.name} down`}
                        className="p-1 rounded text-slate-500 hover:bg-slate-100 hover:text-slate-900 disabled:opacity-25 disabled:cursor-not-allowed cursor-pointer"
                      >
                        <ArrowDown className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                  <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 cursor-pointer shrink-0">
                    <input
                      type="checkbox"
                      checked={stage.active}
                      disabled={!isOwner}
                      onChange={(e) => handleStageChange(stage.id, { active: e.target.checked })}
                    />
                    Active
                  </label>
                </div>
              );
            })}
          </div>
        </Panel>
      )}

      {/* Users & Roles */}
      {tab === 'users' && isOwner && (
        <Panel
          title="Users & Role-Based Access Control"
          subtitle="Business Owners have full access including approvals, overrides, payroll, and database setup. Staff accounts handle daily operations."
          action={
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" size="sm" onClick={() => setShowPassModal(true)}>
                Change My Password
              </Button>
              <Button size="sm" onClick={() => setShowUserModal(true)}>
                <UserPlus className="w-3.5 h-3.5" />
                Add User
              </Button>
            </div>
          }
        >
          <DataTable
            data={users}
            columns={[
              { header: 'Username', accessorKey: 'username', cell: ({ getValue }) => <span className="font-num font-semibold">{String(getValue())}</span> },
              { header: 'Full Name', accessorKey: 'fullName' },
              {
                header: 'Role',
                accessorKey: 'role',
                cell: ({ getValue }) => (
                  <StatusText label={String(getValue())} tone={String(getValue()) === 'OWNER' ? 'info' : 'neutral'} />
                ),
              },
              {
                header: 'Status',
                accessorKey: 'active',
                cell: ({ getValue }) => (
                  <StatusText label={getValue() ? 'Active' : 'Disabled'} tone={getValue() ? 'success' : 'danger'} />
                ),
              },
            ]}
            searchPlaceholder="Search users..."
            emptyTitle="No additional users created"
          />
        </Panel>
      )}

      {/* Google Sheets Database Setup & Backup */}
      {tab === 'database' && isOwner && (
        <div className="space-y-6">
          <Panel
            title="Google Sheets Primary Database"
            subtitle="All 28 structured ERP tabs sync directly to your Google Spreadsheet via Service Account or Cloud Run ADC."
            action={
              <Button variant="secondary" size="sm" onClick={handleBackupDownload}>
                <Download className="w-3.5 h-3.5" />
                Export JSON Backup
              </Button>
            }
          >
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 mb-5">
              <div className="border border-slate-200 rounded-lg p-4">
                <p className="text-xs text-slate-500">Storage Mode</p>
                <div className="flex items-center gap-2 mt-1">
                  {dbStatus?.connected ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-700" />
                  ) : (
                    <AlertCircle className="w-4 h-4 text-amber-600" />
                  )}
                  <p className="text-sm font-semibold text-slate-900">
                    {dbStatus?.mode === 'google_sheets' ? 'Google Sheets Live' : 'Temporary Memory Sandbox'}
                  </p>
                </div>
                {dbStatus?.authMethod && (
                  <p className="text-xs text-slate-500 mt-1">Auth: {dbStatus.authMethod}</p>
                )}
              </div>
              <div className="border border-slate-200 rounded-lg p-4">
                <p className="text-xs text-slate-500">Spreadsheet Status</p>
                <p className="text-sm font-semibold text-slate-900 mt-1 truncate">
                  {dbStatus?.spreadsheetTitle || dbStatus?.spreadsheetId || 'Not configured'}
                </p>
                <p className="text-xs text-slate-500 mt-1">
                  {SHEET_NAMES.length - (dbStatus?.missingTabs?.length || 0)} of {SHEET_NAMES.length} required tabs present
                </p>
              </div>
              <div className="border border-slate-200 rounded-lg p-4">
                <p className="text-xs text-slate-500">Header Validation</p>
                <p className="text-sm font-semibold text-slate-900 mt-1">
                  {dbStatus?.headerIssues?.length === 0 ? 'All Headers Valid' : `${dbStatus?.headerIssues?.length || 0} Tabs Need Attention`}
                </p>
                {dbStatus?.error && <p className="text-xs text-red-700 mt-1">{dbStatus.error}</p>}
              </div>
            </div>

            <div className="flex flex-col sm:flex-row gap-3 items-end">
              <div className="flex-1 w-full">
                <FieldLabel>Google Spreadsheet ID</FieldLabel>
                <Input
                  placeholder="Paste the Spreadsheet ID from your Google Sheets URL (or set GOOGLE_SHEET_ID env var)"
                  value={sheetIdInput}
                  onChange={(e) => setSheetIdInput(e.target.value)}
                />
              </div>
              <Button variant="secondary" onClick={handleTestDb} disabled={testingDb}>
                <RefreshCw className={`w-4 h-4 ${testingDb ? 'animate-spin' : ''}`} />
                {testingDb ? 'Testing...' : 'Test Connection'}
              </Button>
              <Button onClick={handleInitSchema} disabled={initingDb}>
                <Database className="w-4 h-4" />
                {initingDb ? 'Initializing...' : 'Auto-Create 28 Tabs & Validate'}
              </Button>
            </div>

            {dbStatus && dbStatus.missingTabs.length > 0 && (
              <div className="mt-4 p-3.5 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900">
                <p className="font-semibold">Missing Tabs ({dbStatus.missingTabs.length}):</p>
                <p className="mt-1 font-num">{dbStatus.missingTabs.join(', ')}</p>
              </div>
            )}
          </Panel>

          <Panel
            title="Environment Variables & Cloud Run Deployment Guide"
            subtitle="Configure these secrets in AI Studio Secrets or Google Cloud Run environment variables."
          >
            <div className="grid grid-cols-1 md:grid-cols-2 gap-5 text-xs text-slate-700 leading-relaxed">
              <div className="space-y-2">
                <p className="font-semibold text-slate-900">Required Environment Variables</p>
                <ul className="space-y-1 font-num bg-slate-50 border border-slate-200 rounded-lg p-3 break-all">
                  <li>GOOGLE_PROJECT_ID=your-gcp-project-id</li>
                  <li>GOOGLE_CLIENT_EMAIL=service-account@project.iam.gserviceaccount.com</li>
                  <li>GOOGLE_PRIVATE_KEY="-----BEGIN PRIVATE KEY-----\n...\n-----END PRIVATE KEY-----\n"</li>
                  <li>GOOGLE_SHEET_ID=your-google-spreadsheet-id</li>
                </ul>
              </div>
              <div className="space-y-2">
                <p className="font-semibold text-slate-900">Setup & Disaster Recovery Steps</p>
                <ol className="list-decimal pl-4 space-y-1.5">
                  <li>Enable the Google Sheets API in Google Cloud Console and create a Service Account key.</li>
                  <li>Share your target Google Spreadsheet with the Service Account email as <strong>Editor</strong>.</li>
                  <li>Add the environment variables above (or attach the Service Account to Cloud Run for ADC), then click <strong>Auto-Create 28 Tabs & Validate</strong>.</li>
                  <li>Download periodic JSON backups from this screen; Google Sheets version history also provides point-in-time recovery.</li>
                </ol>
              </div>
            </div>
          </Panel>
        </div>
      )}

      {/* Audit Log */}
      {tab === 'audit' && isOwner && (
        <Panel
          title="System Audit Log"
          subtitle="Tracks price overrides, inventory import promotions, payroll generation, purchases, cancellations, and settings changes."
          action={
            <Button variant="secondary" size="sm" onClick={loadSettingsData}>
              <RefreshCw className="w-3.5 h-3.5" />
              Refresh
            </Button>
          }
        >
          <DataTable
            data={auditLogs}
            columns={auditCols}
            searchPlaceholder="Search audit log by actor, action, entity..."
            emptyTitle="No audit entries yet"
          />
        </Panel>
      )}
      </div>

      {/* Add User Modal */}
      <Modal
        open={showUserModal}
        onClose={() => setShowUserModal(false)}
        title="Create ERP User Account"
        subtitle="Passwords are hashed server-side with bcrypt before saving."
        maxWidth="max-w-md"
      >
        <form onSubmit={handleCreateUser} className="space-y-4">
          <div>
            <FieldLabel required>Full Name</FieldLabel>
            <Input
              placeholder="e.g., Ramesh Kumar"
              value={userForm.fullName}
              onChange={(e) => setUserForm({ ...userForm, fullName: e.target.value })}
              required
            />
          </div>
          <div>
            <FieldLabel required>Username</FieldLabel>
            <Input
              placeholder="e.g., counter1"
              value={userForm.username}
              onChange={(e) => setUserForm({ ...userForm, username: e.target.value })}
              required
            />
          </div>
          <div>
            <FieldLabel required>Role</FieldLabel>
            <Select
              value={userForm.role}
              onChange={(e) => setUserForm({ ...userForm, role: e.target.value as 'OWNER' | 'STAFF' })}
            >
              <option value="STAFF">Staff / Operator (Daily Operations)</option>
              <option value="OWNER">Business Owner (Full Access)</option>
            </Select>
          </div>
          <div>
            <FieldLabel required>Password (min. 6 characters)</FieldLabel>
            <Input
              type="password"
              minLength={6}
              value={userForm.password}
              onChange={(e) => setUserForm({ ...userForm, password: e.target.value })}
              required
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setShowUserModal(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? 'Creating...' : 'Create User'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Change Password Modal */}
      <Modal
        open={showPassModal}
        onClose={() => setShowPassModal(false)}
        title="Change My Password"
        subtitle={`Updating password for @${user.username}`}
        maxWidth="max-w-md"
      >
        <form onSubmit={handleChangePassword} className="space-y-4">
          <div>
            <FieldLabel required>Current Password</FieldLabel>
            <Input
              type="password"
              value={passForm.currentPassword}
              onChange={(e) => setPassForm({ ...passForm, currentPassword: e.target.value })}
              required
            />
          </div>
          <div>
            <FieldLabel required>New Password (min. 6 characters)</FieldLabel>
            <Input
              type="password"
              minLength={6}
              value={passForm.newPassword}
              onChange={(e) => setPassForm({ ...passForm, newPassword: e.target.value })}
              required
            />
          </div>
          <div>
            <FieldLabel required>Confirm New Password</FieldLabel>
            <Input
              type="password"
              minLength={6}
              value={passForm.confirmPassword}
              onChange={(e) => setPassForm({ ...passForm, confirmPassword: e.target.value })}
              required
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setShowPassModal(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? 'Updating...' : 'Update Password'}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
