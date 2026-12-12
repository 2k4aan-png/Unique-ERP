import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  CalendarCheck,
  CreditCard,
  History,
  Pencil,
  Plus,
  Trash2,
  UserPlus,
  Users,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { BusinessSettings, formatDateDDMMYYYY, formatINR, todayISO } from '../../shared/types';
import {
  Button,
  ColumnDef,
  ConfirmDialog,
  DataTable,
  FieldLabel,
  Input,
  Modal,
  Panel,
  Select,
} from '../components/ui/Primitives';
import { MinimalLoader } from '../components/ui/MinimalLoader';

interface PayrollWorker {
  id: string;
  employee_code: string;
  name: string;
  mobile: string;
  work_type: string;
  payment_type: string;
  assigned_rate: string;
  notes: string;
  worker_category: 'TEAM' | 'STAFF' | 'PIECEWORK';
  team_id?: string;
  team_name?: string;
  team_member_ids?: string[];
  team_member_names?: string[];
  team_size?: number;
  total_earned: number;
  total_paid: number;
  balance_due: number;
  work_count: number;
  payout_count: number;
}

interface PayrollTeam {
  id: string;
  name: string;
  head_employee_id: string;
  head_name: string;
  head_mobile: string;
  member_ids: string[];
  member_names: string[];
  team_size: number;
  notes: string;
  total_earned: number;
  total_paid: number;
  balance_due: number;
}

interface StaffEmployeeOption {
  id: string;
  employee_code: string;
  name: string;
  mobile: string;
  work_type: string;
}

interface SqftLine {
  product_name: string;
  sqft: number;
  rate: number;
  amount: number;
}

interface PayrollWorkEntry {
  id: string;
  employee_id: string;
  project_id: string;
  work_date: string;
  description: string;
  amount_num: number;
  sqft_num: number;
  rate_num: number;
  entry_type: 'SQFT' | 'DAY' | 'LUMPSUM' | 'OPENING';
  site_name: string;
  lines: SqftLine[];
  days: number;
  daily_rate: number;
  note: string;
  created_at: string;
}

interface PayrollPayout {
  id: string;
  payroll_no: string;
  employee_id: string;
  employee_name: string;
  payment_date: string;
  payment_method: string;
  amount_num: number;
  notes: string;
  created_at: string;
}

interface ProjectOption {
  id: string;
  project_ref: string;
  title: string;
  customer_name: string;
  area: string;
}

interface WorkerLedgerRow {
  id: string;
  kind: 'work' | 'payout';
  date: string;
  createdAt: string;
  title: string;
  entryType?: 'SQFT' | 'DAY' | 'LUMPSUM' | 'OPENING';
  lines?: SqftLine[];
  subDetail: string;
  earned: number;
  paid: number;
  runningBalance: number;
  rawWork?: PayrollWorkEntry;
  rawPayout?: PayrollPayout;
}

interface SqftLineDraft {
  product_name: string;
  sqft: string;
  rate: string;
}

interface SiteWorkDraft {
  key: string;
  entry_type: 'SQFT' | 'DAY' | 'LUMPSUM';
  work_date: string;
  project_id: string;
  site_name: string;
  description: string;
  days: string;
  daily_rate: string;
  amount: string;
  note: string;
  sqftLines: SqftLineDraft[];
}

function makeSiteWorkDraft(
  defaultDate: string,
  mode: 'SQFT' | 'DAY' | 'LUMPSUM' = 'SQFT',
  defaultDailyRate = '',
  defaultSqftRate = ''
): SiteWorkDraft {
  return {
    key: `site_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    entry_type: mode,
    work_date: defaultDate,
    project_id: '',
    site_name: '',
    description: '',
    days: '',
    daily_rate: defaultDailyRate,
    amount: '',
    note: '',
    sqftLines: [{ product_name: '', sqft: '', rate: defaultSqftRate }],
  };
}

function calcSiteDraftTotals(site: SiteWorkDraft): { area: number; total: number } {
  if (site.entry_type === 'SQFT') {
    const area = site.sqftLines.reduce((s, ln) => s + (Number(ln.sqft) || 0), 0);
    const total = site.sqftLines.reduce((s, ln) => s + (Number(ln.sqft) || 0) * (Number(ln.rate) || 0), 0);
    return { area, total };
  }
  if (site.entry_type === 'DAY') {
    return { area: 0, total: (Number(site.days) || 0) * (Number(site.daily_rate) || 0) };
  }
  return { area: 0, total: Number(site.amount) || 0 };
}

function monthStartISO(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
}

export function PayrollModule({
  settings,
  onNotify,
}: {
  settings: BusinessSettings;
  onNotify: (msg: string, tone?: 'info' | 'error') => void;
}) {
  const [workers, setWorkers] = useState<PayrollWorker[]>([]);
  const [teams, setTeams] = useState<PayrollTeam[]>([]);
  const [allStaffEmployees, setAllStaffEmployees] = useState<StaffEmployeeOption[]>([]);
  const [workEntries, setWorkEntries] = useState<PayrollWorkEntry[]>([]);
  const [payouts, setPayouts] = useState<PayrollPayout[]>([]);
  const [projects, setProjects] = useState<ProjectOption[]>([]);
  const [initialLoading, setInitialLoading] = useState(true);
  const [selectedWorkerId, setSelectedWorkerId] = useState<string>('');
  const [directoryTab, setDirectoryTab] = useState<'ALL' | 'TEAM' | 'STAFF' | 'PIECEWORK'>('ALL');
  const [submitting, setSubmitting] = useState(false);

  // Create / Edit Team modal (assign Team Head + Members from existing Employees list)
  const [showTeamModal, setShowTeamModal] = useState(false);
  const [editingTeamId, setEditingTeamId] = useState('');
  const [teamForm, setTeamForm] = useState({
    name: '',
    head_employee_id: '',
    member_ids: [] as string[],
    notes: '',
  });

  // Add Piecework / Fitting Worker modal (or edit worker payroll rate / details)
  const [showWorkerModal, setShowWorkerModal] = useState(false);
  const [editingWorkerId, setEditingWorkerId] = useState('');
  const [editingWorkerCategory, setEditingWorkerCategory] = useState<'TEAM' | 'STAFF' | 'PIECEWORK'>('PIECEWORK');
  const [workerForm, setWorkerForm] = useState({
    name: '',
    mobile: '',
    work_type: 'Fitting / Piecework',
    payment_type: 'Piecework' as 'Piecework' | 'Daily Wages' | 'Fixed Salary',
    assigned_rate: '',
    opening_balance: '',
    notes: '',
  });

  // Add / Edit Work Entry modal (Supports Multiple Sites at once in Add mode)
  const [showWorkModal, setShowWorkModal] = useState(false);
  const [editingWorkId, setEditingWorkId] = useState('');
  const [workEmployeeId, setWorkEmployeeId] = useState('');
  const [workDefaultDate, setWorkDefaultDate] = useState(todayISO());
  const [siteDrafts, setSiteDrafts] = useState<SiteWorkDraft[]>(() => [makeSiteWorkDraft(todayISO())]);

  // Attendance pull helper inside By Day mode (scoped per site key)
  const [attFrom, setAttFrom] = useState(monthStartISO());
  const [attTo, setAttTo] = useState(todayISO());
  const [pullingAttKey, setPullingAttKey] = useState('');
  const [attSummaryBySite, setAttSummaryBySite] = useState<
    Record<string, { note: string; teamOption: { days: number; count: number } | null }>
  >({});

  // Brought Forward Balance modal
  const [showOpeningModal, setShowOpeningModal] = useState(false);
  const [openingForm, setOpeningForm] = useState({
    employee_id: '',
    work_date: todayISO(),
    amount: '',
    note: 'Brought forward from physical book',
  });

  // Record / Edit Payout modal
  const [showPayModal, setShowPayModal] = useState(false);
  const [editingPayId, setEditingPayId] = useState('');
  const [payForm, setPayForm] = useState({
    employee_id: '',
    payment_date: todayISO(),
    amount: '',
    payment_method: 'Cash',
    notes: '',
  });

  const [pendingDelete, setPendingDelete] = useState<{
    kind: 'work' | 'payout' | 'worker' | 'team';
    id: string;
    label: string;
  } | null>(null);

  const loadAll = async () => {
    try {
      const res = await apiRequest<{
        workers: PayrollWorker[];
        teams: PayrollTeam[];
        allStaffEmployees: StaffEmployeeOption[];
        workEntries: PayrollWorkEntry[];
        payouts: PayrollPayout[];
        projects: ProjectOption[];
      }>('/api/payroll-book');
      setWorkers(res.workers || []);
      setTeams(res.teams || []);
      setAllStaffEmployees(res.allStaffEmployees || []);
      setWorkEntries(res.workEntries || []);
      setPayouts(res.payouts || []);
      setProjects(res.projects || []);
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setInitialLoading(false);
    }
  };

  useEffect(() => {
    loadAll();
  }, []);

  const teamWorkers = useMemo(
    () => workers.filter((w) => w.worker_category === 'TEAM'),
    [workers]
  );

  const staffWorkers = useMemo(
    () => workers.filter((w) => w.worker_category === 'STAFF'),
    [workers]
  );

  const pieceworkWorkers = useMemo(
    () => workers.filter((w) => w.worker_category === 'PIECEWORK'),
    [workers]
  );

  const visibleWorkers = useMemo(() => {
    if (directoryTab === 'TEAM') return teamWorkers;
    if (directoryTab === 'STAFF') return staffWorkers;
    if (directoryTab === 'PIECEWORK') return pieceworkWorkers;
    return workers;
  }, [directoryTab, workers, teamWorkers, staffWorkers, pieceworkWorkers]);

  // Map of employee_id -> team name for other teams (prevents double-assigning an employee to two teams)
  const takenByOtherTeamMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const t of teams) {
      if (t.id === editingTeamId) continue;
      map.set(t.head_employee_id, t.name);
      for (const mid of t.member_ids) {
        map.set(mid, t.name);
      }
    }
    return map;
  }, [teams, editingTeamId]);

  const selectedWorker = useMemo(
    () => workers.find((w) => w.id === selectedWorkerId) || null,
    [workers, selectedWorkerId]
  );

  const workTargetWorker = useMemo(
    () => workers.find((w) => w.id === workEmployeeId) || null,
    [workers, workEmployeeId]
  );

  const payTargetWorker = useMemo(
    () => workers.find((w) => w.id === payForm.employee_id) || null,
    [workers, payForm.employee_id]
  );

  // Build chronological running ledger for the selected Team Head / Worker
  const workerLedger = useMemo<WorkerLedgerRow[]>(() => {
    if (!selectedWorkerId) return [];
    const wItems: WorkerLedgerRow[] = workEntries
      .filter((w) => w.employee_id === selectedWorkerId)
      .map((w) => {
        let title = w.description || 'Work entry';
        let subDetail = w.note || '';
        if (w.entry_type === 'SQFT') {
          title = w.site_name ? `${w.site_name} · Sq.Ft. Work` : 'Window / Fabrication Work (Sq.Ft.)';
        } else if (w.entry_type === 'DAY') {
          title = w.site_name ? `${w.site_name} · Daily Wage` : 'Daily Wage Work';
          const ratePart = `${w.days} day${w.days === 1 ? '' : 's'} × ${formatINR(w.daily_rate)}/day`;
          subDetail = [ratePart, w.note].filter(Boolean).join(' · ');
        } else if (w.entry_type === 'LUMPSUM') {
          title = w.site_name ? `${w.site_name} · Lumpsum` : w.description || 'Lumpsum Contract';
          subDetail = [w.site_name && w.description ? w.description : '', w.note].filter(Boolean).join(' · ');
        } else {
          title = 'Brought Forward Balance';
          subDetail = w.note || '';
        }
        return {
          id: w.id,
          kind: 'work',
          date: w.work_date || (w.created_at || '').slice(0, 10),
          createdAt: w.created_at || '',
          title,
          entryType: w.entry_type,
          lines: w.lines,
          subDetail,
          earned: w.amount_num,
          paid: 0,
          runningBalance: 0,
          rawWork: w,
        };
      });

    const pItems: WorkerLedgerRow[] = payouts
      .filter((p) => p.employee_id === selectedWorkerId)
      .map((p) => ({
        id: p.id,
        kind: 'payout',
        date: p.payment_date || (p.created_at || '').slice(0, 10),
        createdAt: p.created_at || '',
        title: `Paid via ${p.payment_method || 'Cash'}`,
        subDetail: [p.payroll_no, p.notes].filter(Boolean).join(' · '),
        earned: 0,
        paid: p.amount_num,
        runningBalance: 0,
        rawPayout: p,
      }));

    // Oldest to newest; Work entries before Payments on the same date so balance deducts cleanly
    const combined = [...wItems, ...pItems].sort((a, b) => {
      const dateCmp = (a.date || '').localeCompare(b.date || '');
      if (dateCmp !== 0) return dateCmp;
      if (a.kind !== b.kind) return a.kind === 'work' ? -1 : 1;
      return (a.createdAt || '').localeCompare(b.createdAt || '');
    });

    let running = 0;
    return combined.map((row) => {
      running = Number((running + row.earned - row.paid).toFixed(2));
      return { ...row, runningBalance: running };
    });
  }, [selectedWorkerId, workEntries, payouts]);

  const totalEarnedAll = workers.reduce((s, w) => s + w.total_earned, 0);
  const totalPaidAll = workers.reduce((s, w) => s + w.total_paid, 0);
  const totalBalanceAll = workers.reduce((s, w) => s + w.balance_due, 0);

  const batchSummary = useMemo(() => {
    let totalArea = 0;
    let grandTotal = 0;
    for (const site of siteDrafts) {
      const t = calcSiteDraftTotals(site);
      totalArea += t.area;
      grandTotal += t.total;
    }
    return { totalArea, grandTotal };
  }, [siteDrafts]);

  const openAddWorkerModal = () => {
    setEditingWorkerId('');
    setEditingWorkerCategory('PIECEWORK');
    setWorkerForm({
      name: '',
      mobile: '',
      work_type: 'Fitting / Piecework',
      payment_type: 'Piecework',
      assigned_rate: '',
      opening_balance: '',
      notes: '',
    });
    setShowWorkerModal(true);
  };

  const openEditWorkerModal = (w: PayrollWorker) => {
    setEditingWorkerId(w.id);
    setEditingWorkerCategory(w.worker_category || 'STAFF');
    setWorkerForm({
      name: w.name || '',
      mobile: w.mobile || '',
      work_type: w.work_type || (w.worker_category === 'PIECEWORK' ? 'Fitting / Piecework' : 'Staff'),
      payment_type:
        w.payment_type === 'Daily Wages' || w.payment_type === 'Fixed Salary'
          ? w.payment_type
          : 'Piecework',
      assigned_rate: w.assigned_rate || '',
      opening_balance: '',
      notes: w.notes || '',
    });
    setShowWorkerModal(true);
  };

  const openAddWorkModal = (defaultEmpId = '') => {
    const empId = defaultEmpId || selectedWorkerId || visibleWorkers[0]?.id || workers[0]?.id || '';
    const emp = workers.find((w) => w.id === empId);
    const initialMode: 'SQFT' | 'DAY' | 'LUMPSUM' =
      emp?.worker_category === 'PIECEWORK' || emp?.worker_category === 'TEAM'
        ? 'SQFT'
        : emp?.payment_type === 'Daily Wages'
        ? 'DAY'
        : 'SQFT';
    const defaultDailyRate =
      emp && emp.payment_type === 'Daily Wages' && Number(emp.assigned_rate) > 0 ? emp.assigned_rate : '';
    const defaultSqftRate =
      emp && emp.payment_type === 'Piecework' && Number(emp.assigned_rate) > 0 ? emp.assigned_rate : '';
    const today = todayISO();
    setEditingWorkId('');
    setWorkEmployeeId(empId);
    setWorkDefaultDate(today);
    setAttSummaryBySite({});
    setSiteDrafts([makeSiteWorkDraft(today, initialMode, defaultDailyRate, defaultSqftRate)]);
    setShowWorkModal(true);
  };

  const openEditWorkModal = (entry: PayrollWorkEntry) => {
    if (entry.entry_type === 'OPENING') {
      setOpeningForm({
        employee_id: entry.employee_id,
        work_date: entry.work_date || todayISO(),
        amount: String(entry.amount_num || ''),
        note: entry.note || '',
      });
      setEditingWorkId(entry.id);
      setShowOpeningModal(true);
      return;
    }
    const entryDate = entry.work_date || todayISO();
    setEditingWorkId(entry.id);
    setWorkEmployeeId(entry.employee_id);
    setWorkDefaultDate(entryDate);
    setAttSummaryBySite({});
    setSiteDrafts([
      {
        key: `edit_${entry.id}`,
        entry_type: entry.entry_type,
        work_date: entryDate,
        project_id: entry.project_id || '',
        site_name: entry.site_name || '',
        description: entry.description || '',
        days: entry.days ? String(entry.days) : '',
        daily_rate: entry.daily_rate ? String(entry.daily_rate) : '',
        amount: entry.entry_type === 'LUMPSUM' ? String(entry.amount_num || '') : '',
        note: entry.note || '',
        sqftLines:
          entry.lines && entry.lines.length > 0
            ? entry.lines.map((l) => ({
                product_name: l.product_name,
                sqft: String(l.sqft),
                rate: String(l.rate),
              }))
            : [{ product_name: entry.description || '', sqft: String(entry.sqft_num || ''), rate: String(entry.rate_num || '') }],
      },
    ]);
    setShowWorkModal(true);
  };

  const updateSiteDraft = (key: string, updater: (prev: SiteWorkDraft) => SiteWorkDraft) => {
    setSiteDrafts((prev) => prev.map((s) => (s.key === key ? updater(s) : s)));
  };

  const handleAddAnotherSite = () => {
    const emp = workers.find((w) => w.id === workEmployeeId);
    const lastSite = siteDrafts[siteDrafts.length - 1];
    const nextMode: 'SQFT' | 'DAY' | 'LUMPSUM' = lastSite?.entry_type || 'SQFT';
    const defaultDailyRate =
      lastSite?.daily_rate ||
      (emp && emp.payment_type === 'Daily Wages' && Number(emp.assigned_rate) > 0 ? emp.assigned_rate : '');
    const defaultSqftRate =
      lastSite?.sqftLines?.[0]?.rate ||
      (emp && emp.payment_type === 'Piecework' && Number(emp.assigned_rate) > 0 ? emp.assigned_rate : '');
    setSiteDrafts((prev) => [
      ...prev,
      makeSiteWorkDraft(workDefaultDate, nextMode, defaultDailyRate, defaultSqftRate),
    ]);
  };

  const openAddPayoutModal = (defaultEmpId = '') => {
    setEditingPayId('');
    setPayForm({
      employee_id: defaultEmpId || selectedWorkerId || workers[0]?.id || '',
      payment_date: todayISO(),
      amount: '',
      payment_method: settings.paymentMethods[0] || 'Cash',
      notes: '',
    });
    setShowPayModal(true);
  };

  const openEditPayoutModal = (pay: PayrollPayout) => {
    setEditingPayId(pay.id);
    setPayForm({
      employee_id: pay.employee_id,
      payment_date: pay.payment_date || todayISO(),
      amount: String(pay.amount_num || ''),
      payment_method: pay.payment_method || 'Cash',
      notes: pay.notes || '',
    });
    setShowPayModal(true);
  };

  const openCreateTeamModal = () => {
    setEditingTeamId('');
    setTeamForm({
      name: '',
      head_employee_id: '',
      member_ids: [],
      notes: '',
    });
    setShowTeamModal(true);
  };

  const openEditTeamModal = (teamId: string) => {
    const t = teams.find((x) => x.id === teamId);
    if (!t) return;
    setEditingTeamId(t.id);
    setTeamForm({
      name: t.name,
      head_employee_id: t.head_employee_id,
      member_ids: [...t.member_ids],
      notes: t.notes || '',
    });
    setShowTeamModal(true);
  };

  const handleSaveTeam = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!teamForm.name.trim()) {
      onNotify('Enter a team name.', 'error');
      return;
    }
    if (!teamForm.head_employee_id) {
      onNotify('Select a Team Head from your Employees list.', 'error');
      return;
    }
    setSubmitting(true);
    try {
      const payload = {
        name: teamForm.name.trim(),
        head_employee_id: teamForm.head_employee_id,
        member_ids: teamForm.member_ids.filter((id) => id !== teamForm.head_employee_id),
        notes: teamForm.notes.trim(),
      };
      if (editingTeamId) {
        await apiRequest(`/api/payroll-book/teams/${editingTeamId}`, { method: 'PUT', body: payload });
        onNotify(`Team "${payload.name}" updated.`);
      } else {
        await apiRequest('/api/payroll-book/teams', { method: 'POST', body: payload });
        onNotify(`Created team "${payload.name}". Only the Team Head will appear in Payroll.`);
      }
      setShowTeamModal(false);
      setEditingTeamId('');
      await loadAll();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handlePullAttendanceDays = async (siteKey: string) => {
    if (!workEmployeeId) {
      onNotify('Select an employee or team head first.', 'error');
      return;
    }
    setPullingAttKey(siteKey);
    try {
      const res = await apiRequest<{
        presentDays: number;
        halfDays: number;
        absentDays: number;
        payableDays: number;
        isTeamHead?: boolean;
        teamMemberCount?: number;
        teamPayableDays?: number;
      }>(
        `/api/payroll-book/attendance-days?employee_id=${encodeURIComponent(workEmployeeId)}&from=${encodeURIComponent(attFrom)}&to=${encodeURIComponent(attTo)}`
      );
      updateSiteDraft(siteKey, (s) => ({ ...s, days: String(res.payableDays || '') }));
      const note =
        res.isTeamHead && res.teamMemberCount && res.teamMemberCount > 1
          ? `Head: ${res.payableDays} day${res.payableDays === 1 ? '' : 's'} · Team total (${res.teamMemberCount} members): ${res.teamPayableDays || 0} man-days`
          : `${res.presentDays} present, ${res.halfDays} half-day → ${res.payableDays} payable day${res.payableDays === 1 ? '' : 's'}`;
      const teamOption =
        res.isTeamHead && res.teamMemberCount && res.teamMemberCount > 1 && (res.teamPayableDays || 0) > 0
          ? { days: res.teamPayableDays || 0, count: res.teamMemberCount }
          : null;
      setAttSummaryBySite((prev) => ({ ...prev, [siteKey]: { note, teamOption } }));
      if (res.payableDays === 0 && !res.teamPayableDays) {
        onNotify('No attendance marked in the chosen dates.', 'info');
      }
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setPullingAttKey('');
    }
  };

  const handleSaveWorker = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      if (editingWorkerId) {
        const body =
          editingWorkerCategory !== 'PIECEWORK'
            ? {
                payment_type: workerForm.payment_type,
                assigned_rate: Number(workerForm.assigned_rate) || 0,
              }
            : {
                name: workerForm.name,
                mobile: workerForm.mobile,
                work_type: workerForm.work_type || 'Fitting / Piecework',
                payment_type: 'Piecework',
                assigned_rate: Number(workerForm.assigned_rate) || 0,
                notes: workerForm.notes,
              };
        await apiRequest(`/api/employees/${editingWorkerId}`, {
          method: 'PUT',
          body,
        });
        onNotify(editingWorkerCategory === 'STAFF' ? 'Payroll rate updated.' : 'Piecework worker updated.');
      } else {
        await apiRequest('/api/payroll-book/workers', {
          method: 'POST',
          body: {
            name: workerForm.name,
            mobile: workerForm.mobile,
            work_type: workerForm.work_type || 'Fitting / Piecework',
            payment_type: 'Piecework',
            assigned_rate: Number(workerForm.assigned_rate) || 0,
            opening_balance: Number(workerForm.opening_balance) || 0,
            notes: workerForm.notes,
          },
        });
        onNotify(`Added ${workerForm.name} as Piecework / Fitting worker.`);
      }
      setShowWorkerModal(false);
      setEditingWorkerId('');
      await loadAll();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSaveWork = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!workEmployeeId) {
      onNotify('Please select a Team Head or Worker.', 'error');
      return;
    }

    const builtEntries: Array<Record<string, unknown>> = [];
    for (let idx = 0; idx < siteDrafts.length; idx++) {
      const site = siteDrafts[idx];
      const prefix = siteDrafts.length > 1 ? `Site ${idx + 1}: ` : '';
      const entryPayload: Record<string, unknown> = {
        project_id: site.project_id,
        work_date: site.work_date || workDefaultDate,
        entry_type: site.entry_type,
        site_name: site.site_name.trim(),
        note: site.note.trim(),
      };

      if (site.entry_type === 'SQFT') {
        if (!site.site_name.trim()) {
          onNotify(`${prefix}Enter a site name.`, 'error');
          return;
        }
        const validLines = site.sqftLines
          .map((ln) => ({
            product_name: ln.product_name.trim(),
            sqft: Number(ln.sqft) || 0,
            rate: Number(ln.rate) || 0,
          }))
          .filter((ln) => ln.product_name && ln.sqft > 0);
        if (validLines.length === 0) {
          onNotify(`${prefix}Add at least one window/product with Sq.Ft. and rate.`, 'error');
          return;
        }
        entryPayload.lines = validLines;
      } else if (site.entry_type === 'DAY') {
        if ((Number(site.days) || 0) <= 0 || (Number(site.daily_rate) || 0) <= 0) {
          onNotify(`${prefix}Enter valid days worked and daily rate.`, 'error');
          return;
        }
        entryPayload.days = Number(site.days);
        entryPayload.daily_rate = Number(site.daily_rate);
      } else {
        if ((Number(site.amount) || 0) <= 0) {
          onNotify(`${prefix}Enter a valid lumpsum amount.`, 'error');
          return;
        }
        entryPayload.description = site.description.trim();
        entryPayload.amount = Number(site.amount);
      }

      builtEntries.push(entryPayload);
    }

    setSubmitting(true);
    try {
      if (editingWorkId) {
        await apiRequest(`/api/payroll-book/work/${editingWorkId}`, {
          method: 'PUT',
          body: { employee_id: workEmployeeId, ...builtEntries[0] },
        });
        onNotify('Work entry updated.');
      } else if (builtEntries.length === 1) {
        await apiRequest('/api/payroll-book/work', {
          method: 'POST',
          body: { employee_id: workEmployeeId, ...builtEntries[0] },
        });
        onNotify('Work entry added to worker ledger.');
      } else {
        await apiRequest('/api/payroll-book/work/bulk', {
          method: 'POST',
          body: { employee_id: workEmployeeId, entries: builtEntries },
        });
        onNotify(`Added ${builtEntries.length} site work entries to worker ledger.`);
      }
      setShowWorkModal(false);
      setEditingWorkId('');
      await loadAll();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSaveOpeningBalance = async (e: React.FormEvent) => {
    e.preventDefault();
    const amt = Number(openingForm.amount) || 0;
    if (!openingForm.employee_id || amt <= 0) {
      onNotify('Enter a valid brought-forward amount.', 'error');
      return;
    }
    setSubmitting(true);
    try {
      const body = {
        employee_id: openingForm.employee_id,
        work_date: openingForm.work_date,
        entry_type: 'OPENING',
        description: 'Brought Forward Balance',
        amount: amt,
        note: openingForm.note,
      };
      if (editingWorkId) {
        await apiRequest(`/api/payroll-book/work/${editingWorkId}`, { method: 'PUT', body });
        onNotify('Brought forward balance updated.');
      } else {
        await apiRequest('/api/payroll-book/work', { method: 'POST', body });
        onNotify('Brought forward balance added.');
      }
      setShowOpeningModal(false);
      setEditingWorkId('');
      await loadAll();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSavePayout = async (e: React.FormEvent) => {
    e.preventDefault();
    const amt = Number(payForm.amount) || 0;
    if (!payForm.employee_id || amt <= 0) {
      onNotify('Enter a valid payment amount.', 'error');
      return;
    }
    setSubmitting(true);
    try {
      if (editingPayId) {
        await apiRequest(`/api/payroll-book/payouts/${editingPayId}`, {
          method: 'PUT',
          body: {
            payment_date: payForm.payment_date,
            amount: amt,
            payment_method: payForm.payment_method,
            notes: payForm.notes,
          },
        });
        onNotify('Payment updated (Operating Expense synced).');
      } else {
        await apiRequest('/api/payroll-book/payouts', {
          method: 'POST',
          body: {
            employee_id: payForm.employee_id,
            payment_date: payForm.payment_date,
            amount: amt,
            payment_method: payForm.payment_method,
            notes: payForm.notes,
          },
        });
        onNotify('Payment deducted & logged in Operating Expenses.');
      }
      setShowPayModal(false);
      setEditingPayId('');
      await loadAll();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!pendingDelete) return;
    setSubmitting(true);
    try {
      if (pendingDelete.kind === 'work') {
        await apiRequest(`/api/payroll-book/work/${pendingDelete.id}`, { method: 'DELETE' });
        onNotify('Work entry removed.');
      } else if (pendingDelete.kind === 'payout') {
        await apiRequest(`/api/payroll-book/payouts/${pendingDelete.id}`, { method: 'DELETE' });
        onNotify('Payment & linked Operating Expense removed.');
      } else if (pendingDelete.kind === 'team') {
        await apiRequest(`/api/payroll-book/teams/${pendingDelete.id}`, { method: 'DELETE' });
        onNotify(`Team "${pendingDelete.label}" dissolved. Members now appear individually in Payroll.`);
        setShowTeamModal(false);
        setEditingTeamId('');
      } else {
        await apiRequest(`/api/payroll-book/workers/${pendingDelete.id}`, { method: 'DELETE' });
        onNotify(`Removed piecework worker ${pendingDelete.label}.`);
        if (selectedWorkerId === pendingDelete.id) setSelectedWorkerId('');
      }
      setPendingDelete(null);
      await loadAll();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const workerCols: ColumnDef<PayrollWorker>[] = [
    {
      header: 'Team Head / Employee / Worker',
      accessorKey: 'name',
      cell: ({ row }) => {
        const w = row.original;
        const isTeam = w.worker_category === 'TEAM';
        const isPiecework = w.worker_category === 'PIECEWORK';
        return (
          <button
            type="button"
            onClick={() => setSelectedWorkerId(w.id)}
            className="text-left group cursor-pointer"
          >
            <p className="font-semibold text-slate-900 group-hover:text-blue-700 group-hover:underline">
              {w.name}
              {isTeam && w.team_name ? (
                <span className="font-normal text-slate-500"> · {w.team_name}</span>
              ) : null}
            </p>
            <p className="text-xs text-slate-500">
              <span
                className={
                  isTeam
                    ? 'text-slate-900 font-semibold'
                    : isPiecework
                    ? 'text-blue-700 font-medium'
                    : 'text-emerald-700 font-medium'
                }
              >
                {isTeam
                  ? `Team Head (${w.team_size || 1})`
                  : isPiecework
                  ? 'Piecework / Fitting'
                  : 'Employee'}
              </span>
              {isTeam && w.team_member_names && w.team_member_names.length > 0
                ? ` · Team: ${w.team_member_names.join(', ')}`
                : [w.work_type, w.mobile].filter(Boolean).length > 0
                ? ` · ${[w.work_type, w.mobile].filter(Boolean).join(' · ')}`
                : ''}
            </p>
          </button>
        );
      },
    },
    {
      header: 'Total Earned',
      accessorKey: 'total_earned',
      cell: ({ getValue }) => <span className="font-num">{formatINR(Number(getValue() || 0))}</span>,
    },
    {
      header: 'Total Paid',
      accessorKey: 'total_paid',
      cell: ({ getValue }) => <span className="font-num text-emerald-700">{formatINR(Number(getValue() || 0))}</span>,
    },
    {
      header: 'Balance Left',
      accessorKey: 'balance_due',
      cell: ({ getValue }) => {
        const due = Number(getValue() || 0);
        return (
          <span
            className={`font-num font-bold ${
              due > 0 ? 'text-amber-700' : due < 0 ? 'text-blue-700' : 'text-emerald-700'
            }`}
          >
            {due < 0 ? `Adv ${formatINR(Math.abs(due))}` : formatINR(due)}
          </span>
        );
      },
    },
    {
      header: 'Actions',
      id: 'actions',
      cell: ({ row }) => (
        <div className="flex items-center gap-1.5">
          <Button size="sm" variant="secondary" onClick={() => setSelectedWorkerId(row.original.id)}>
            <BookOpen className="w-3.5 h-3.5" />
            Ledger
          </Button>
          <Button size="sm" variant="secondary" onClick={() => openAddWorkModal(row.original.id)}>
            <Plus className="w-3.5 h-3.5" />
            Work
          </Button>
          <Button size="sm" onClick={() => openAddPayoutModal(row.original.id)}>
            <CreditCard className="w-3.5 h-3.5" />
            Pay
          </Button>
        </div>
      ),
    },
  ];

  if (initialLoading) {
    return <MinimalLoader label="Loading payroll book..." />;
  }

  return (
    <div className="space-y-5">
      {selectedWorker ? (
        /* ---------- WORKER RUNNING LEDGER BOOK VIEW ---------- */
        <div key={selectedWorker.id} className="space-y-4 sm:space-y-5 animate-tab-enter">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white border border-slate-200 rounded-xl p-4 sm:px-5">
            <div className="flex items-start sm:items-center gap-3 min-w-0">
              <Button variant="secondary" size="sm" onClick={() => setSelectedWorkerId('')}>
                <ArrowLeft className="w-4 h-4" />
                Back
              </Button>
              <div className="min-w-0">
                <h2 className="text-base font-bold text-slate-900 truncate">
                  {selectedWorker.name}
                  {selectedWorker.worker_category === 'TEAM' && selectedWorker.team_name
                    ? ` · ${selectedWorker.team_name}`
                    : ''}
                </h2>
                <p className="text-xs text-slate-500">
                  {selectedWorker.worker_category === 'TEAM'
                    ? [
                        `Team Head (Paid for whole team of ${selectedWorker.team_size || 1})`,
                        selectedWorker.team_member_names && selectedWorker.team_member_names.length > 0
                          ? `Members: ${selectedWorker.team_member_names.join(', ')}`
                          : 'No members added yet',
                        selectedWorker.mobile,
                      ]
                        .filter(Boolean)
                        .join(' · ')
                    : [
                        selectedWorker.worker_category === 'PIECEWORK'
                          ? 'Piecework / Fitting Worker'
                          : 'Employee (From Employees List)',
                        selectedWorker.work_type,
                        selectedWorker.mobile,
                        Number(selectedWorker.assigned_rate || 0) > 0
                          ? `Default rate: ${formatINR(selectedWorker.assigned_rate)}`
                          : '',
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {selectedWorker.worker_category === 'TEAM' && selectedWorker.team_id && (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => openEditTeamModal(selectedWorker.team_id!)}
                >
                  <Users className="w-3.5 h-3.5" />
                  Edit Team
                </Button>
              )}
              <Button variant="secondary" size="sm" onClick={() => openEditWorkerModal(selectedWorker)}>
                <Pencil className="w-3.5 h-3.5" />
                {selectedWorker.worker_category === 'PIECEWORK' ? 'Edit Worker' : 'Pay Rate'}
              </Button>
              {selectedWorker.worker_category === 'PIECEWORK' && (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() =>
                    setPendingDelete({
                      kind: 'worker',
                      id: selectedWorker.id,
                      label: selectedWorker.name,
                    })
                  }
                  className="text-red-600 hover:bg-red-50"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Remove
                </Button>
              )}
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  setEditingWorkId('');
                  setOpeningForm({
                    employee_id: selectedWorker.id,
                    work_date: todayISO(),
                    amount: '',
                    note: 'Brought forward from physical book',
                  });
                  setShowOpeningModal(true);
                }}
              >
                <History className="w-3.5 h-3.5" />
                Brought Forward
              </Button>
              <Button variant="secondary" size="sm" onClick={() => openAddWorkModal(selectedWorker.id)}>
                <Plus className="w-3.5 h-3.5" />
                Add Work
              </Button>
              <Button size="sm" onClick={() => openAddPayoutModal(selectedWorker.id)}>
                <CreditCard className="w-3.5 h-3.5" />
                Record Payment
              </Button>
            </div>
          </div>

          {/* 3-Card Worker Balance Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <p className="text-xs text-slate-500">Total Work Earned</p>
              <p className="text-lg font-bold font-num text-slate-900 mt-1">
                {formatINR(selectedWorker.total_earned)}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <p className="text-xs text-slate-500">Total Paid</p>
              <p className="text-lg font-bold font-num text-emerald-700 mt-1">
                {formatINR(selectedWorker.total_paid)}
              </p>
            </div>
            <div className="bg-white border border-slate-900/20 rounded-xl p-4">
              <p className="text-xs text-slate-600 font-medium">
                {selectedWorker.balance_due < 0 ? 'Advance Paid (Extra)' : 'Balance Left to Pay'}
              </p>
              <p
                className={`text-lg font-bold font-num mt-1 ${
                  selectedWorker.balance_due > 0
                    ? 'text-amber-700'
                    : selectedWorker.balance_due < 0
                    ? 'text-blue-700'
                    : 'text-emerald-700'
                }`}
              >
                {formatINR(Math.abs(selectedWorker.balance_due))}
              </p>
            </div>
          </div>

          {/* Book-Style Running Ledger Table */}
          <Panel
            title="Running Account Ledger"
            subtitle="Site work entries add to the balance and cash/UPI payouts deduct line by line."
          >
            {workerLedger.length === 0 ? (
              <div className="border border-dashed border-slate-300 rounded-lg py-10 px-4 text-center space-y-2 bg-slate-50/50">
                <p className="text-sm font-semibold text-slate-800">No work or payment entries yet</p>
                <p className="text-xs text-slate-500 max-w-md mx-auto">
                  Log site work by Sq.Ft., Daily Wage, or Lumpsum—or add a Brought Forward balance from your paper book.
                </p>
                <div className="flex flex-wrap justify-center gap-2 pt-2">
                  <Button variant="secondary" size="sm" onClick={() => openAddWorkModal(selectedWorker.id)}>
                    Add First Work Entry
                  </Button>
                  <Button size="sm" onClick={() => openAddPayoutModal(selectedWorker.id)}>
                    Record Payment
                  </Button>
                </div>
              </div>
            ) : (
              <>
                {/* Mobile Card Ledger View (zero horizontal scrolling on phones) */}
                <div className="md:hidden divide-y divide-slate-200 border border-slate-200 rounded-xl bg-white overflow-hidden">
                  {workerLedger.map((row) => (
                    <div key={`m_${row.kind}_${row.id}`} className="p-3.5 space-y-2.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-xs font-num text-slate-500">{formatDateDDMMYYYY(row.date)}</p>
                          <p className="text-sm font-semibold text-slate-900 mt-0.5 leading-snug">{row.title}</p>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() =>
                              row.kind === 'work' && row.rawWork
                                ? openEditWorkModal(row.rawWork)
                                : row.rawPayout && openEditPayoutModal(row.rawPayout)
                            }
                            className="min-h-[36px] min-w-[36px] flex items-center justify-center text-slate-600 hover:bg-slate-100 rounded-lg cursor-pointer"
                            title="Edit entry"
                          >
                            <Pencil className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setPendingDelete({
                                kind: row.kind,
                                id: row.id,
                                label: row.title,
                              })
                            }
                            className="min-h-[36px] min-w-[36px] flex items-center justify-center text-red-600 hover:bg-red-50 rounded-lg cursor-pointer"
                            title="Delete entry"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>

                      {row.entryType === 'SQFT' && row.lines && row.lines.length > 0 && (
                        <div className="rounded-lg bg-slate-50 px-3 py-2 space-y-1 text-xs text-slate-700">
                          {row.lines.map((ln, idx) => (
                            <div key={idx} className="flex items-baseline justify-between gap-2">
                              <span className="min-w-0">
                                <span className="font-medium text-slate-900">{ln.product_name}</span>{' '}
                                <span className="font-num text-slate-500">({ln.sqft} × {formatINR(ln.rate)})</span>
                              </span>
                              <span className="font-num font-semibold text-slate-900 shrink-0">{formatINR(ln.amount)}</span>
                            </div>
                          ))}
                        </div>
                      )}

                      {row.subDetail && <p className="text-xs text-slate-500 leading-relaxed">{row.subDetail}</p>}

                      <div className="grid grid-cols-3 gap-2 pt-2 border-t border-slate-100 text-xs">
                        <div>
                          <p className="text-[11px] text-slate-400">Earned (+)</p>
                          <p className="font-num font-semibold text-slate-900 mt-0.5">
                            {row.earned > 0 ? `+ ${formatINR(row.earned)}` : '—'}
                          </p>
                        </div>
                        <div>
                          <p className="text-[11px] text-slate-400">Paid (−)</p>
                          <p className="font-num font-semibold text-emerald-700 mt-0.5">
                            {row.paid > 0 ? `− ${formatINR(row.paid)}` : '—'}
                          </p>
                        </div>
                        <div className="text-right">
                          <p className="text-[11px] text-slate-400">Balance</p>
                          <p
                            className={`font-num font-bold mt-0.5 ${
                              row.runningBalance > 0
                                ? 'text-amber-700'
                                : row.runningBalance < 0
                                ? 'text-blue-700'
                                : 'text-emerald-700'
                            }`}
                          >
                            {row.runningBalance < 0
                              ? `Adv ${formatINR(Math.abs(row.runningBalance))}`
                              : formatINR(row.runningBalance)}
                          </p>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>

                {/* Desktop Table Ledger View */}
                <div className="hidden md:block overflow-x-auto border border-slate-200 rounded-lg">
                  <table className="w-full text-left text-xs sm:text-sm border-collapse">
                    <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                      <tr>
                        <th className="px-3.5 py-2.5 font-semibold whitespace-nowrap">Date</th>
                        <th className="px-3.5 py-2.5 font-semibold">Site / Work Breakdown or Payment</th>
                        <th className="px-3.5 py-2.5 font-semibold text-right whitespace-nowrap">Earned (+)</th>
                        <th className="px-3.5 py-2.5 font-semibold text-right whitespace-nowrap">Paid (−)</th>
                        <th className="px-3.5 py-2.5 font-semibold text-right whitespace-nowrap">Balance</th>
                        <th className="px-3.5 py-2.5 font-semibold text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 bg-white">
                      {workerLedger.map((row) => (
                        <tr key={`${row.kind}_${row.id}`} className="hover:bg-slate-50/80">
                          <td className="px-3.5 py-3 font-num text-xs text-slate-600 whitespace-nowrap align-top">
                            {formatDateDDMMYYYY(row.date)}
                          </td>
                          <td className="px-3.5 py-3 align-top">
                            <p className="font-medium text-slate-900">{row.title}</p>
                            {row.entryType === 'SQFT' && row.lines && row.lines.length > 0 && (
                              <div className="mt-1 space-y-0.5 text-xs text-slate-600">
                                {row.lines.map((ln, idx) => (
                                  <p key={idx} className="font-num">
                                    {ln.product_name} · {ln.sqft} sq.ft × {formatINR(ln.rate)} = {formatINR(ln.amount)}
                                  </p>
                                ))}
                              </div>
                            )}
                            {row.subDetail && <p className="text-xs text-slate-500 mt-0.5">{row.subDetail}</p>}
                          </td>
                          <td className="px-3.5 py-3 text-right font-num whitespace-nowrap align-top">
                            {row.earned > 0 ? (
                              <span className="font-semibold text-slate-900">+ {formatINR(row.earned)}</span>
                            ) : (
                              <span className="text-slate-300">—</span>
                            )}
                          </td>
                          <td className="px-3.5 py-3 text-right font-num whitespace-nowrap align-top">
                            {row.paid > 0 ? (
                              <span className="font-semibold text-emerald-700">− {formatINR(row.paid)}</span>
                            ) : (
                              <span className="text-slate-300">—</span>
                            )}
                          </td>
                          <td className="px-3.5 py-3 text-right font-num font-bold whitespace-nowrap align-top">
                            <span
                              className={
                                row.runningBalance > 0
                                  ? 'text-amber-700'
                                  : row.runningBalance < 0
                                  ? 'text-blue-700'
                                  : 'text-emerald-700'
                              }
                            >
                              {row.runningBalance < 0
                                ? `Adv ${formatINR(Math.abs(row.runningBalance))}`
                                : formatINR(row.runningBalance)}
                            </span>
                          </td>
                          <td className="px-3.5 py-3 text-right whitespace-nowrap align-top">
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() =>
                                  row.kind === 'work' && row.rawWork
                                    ? openEditWorkModal(row.rawWork)
                                    : row.rawPayout && openEditPayoutModal(row.rawPayout)
                                }
                                className="p-1.5 text-slate-600 hover:bg-slate-100 rounded cursor-pointer"
                                title="Edit entry"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setPendingDelete({
                                    kind: row.kind,
                                    id: row.id,
                                    label: row.title,
                                  })
                                }
                                className="p-1.5 text-red-600 hover:bg-red-50 rounded cursor-pointer"
                                title="Delete entry"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </Panel>
        </div>
      ) : (
        /* ---------- PAYROLL OVERVIEW DIRECTORY ---------- */
        <>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="bg-white border border-slate-200 rounded-xl p-4 flex items-center justify-between sm:block gap-3">
              <p className="text-xs text-slate-500">Total Work Earned</p>
              <p className="text-lg font-bold font-num text-slate-900 sm:mt-1">{formatINR(totalEarnedAll)}</p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4 flex items-center justify-between sm:block gap-3">
              <p className="text-xs text-slate-500">Total Paid Out</p>
              <p className="text-lg font-bold font-num text-emerald-700 sm:mt-1">{formatINR(totalPaidAll)}</p>
            </div>
            <div className="bg-white border border-slate-900/20 rounded-xl p-4 flex items-center justify-between sm:block gap-3">
              <p className="text-xs text-slate-600 font-medium">Total Balance Left to Pay</p>
              <p className={`text-lg font-bold font-num sm:mt-1 ${totalBalanceAll > 0 ? 'text-amber-700' : 'text-emerald-700'}`}>
                {formatINR(Math.max(0, totalBalanceAll))}
              </p>
            </div>
          </div>

          <Panel
            title="Payroll Ledger"
            subtitle="Group employees into a Team under one Team Head to pay the whole team through him, or track individual employees and Piecework / Fitting workers."
            action={
              <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2 w-full sm:w-auto">
                <Button variant="secondary" size="sm" onClick={openCreateTeamModal} className="w-full sm:w-auto">
                  <Users className="w-3.5 h-3.5" />
                  Create Team
                </Button>
                <Button variant="secondary" size="sm" onClick={openAddWorkerModal} className="w-full sm:w-auto">
                  <UserPlus className="w-3.5 h-3.5" />
                  Add Piecework
                </Button>
                <Button variant="secondary" size="sm" onClick={() => openAddWorkModal()} className="w-full sm:w-auto">
                  <Plus className="w-3.5 h-3.5" />
                  Add Work
                </Button>
                <Button size="sm" onClick={() => openAddPayoutModal()} className="w-full sm:w-auto">
                  <CreditCard className="w-3.5 h-3.5" />
                  Record Payment
                </Button>
              </div>
            }
          >
            <div className="mb-4 space-y-2">
              <div className="overflow-x-auto no-scrollbar -mx-4 px-4 sm:mx-0 sm:px-0">
                <div className="inline-flex flex-nowrap p-1 bg-slate-200/70 rounded-lg min-w-max">
                  {(
                    [
                      ['ALL', `All (${workers.length})`],
                      ['TEAM', `Teams (${teamWorkers.length})`],
                      ['STAFF', `Employees (${staffWorkers.length})`],
                      ['PIECEWORK', `Piecework / Fitting (${pieceworkWorkers.length})`],
                    ] as const
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setDirectoryTab(key)}
                      className={`px-3 py-2 sm:py-1.5 text-xs font-medium rounded-md cursor-pointer transition-colors whitespace-nowrap ${
                        directoryTab === key
                          ? 'bg-white text-slate-900 shadow-sm'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
              <p className="text-xs text-slate-500 leading-relaxed">
                {directoryTab === 'TEAM'
                  ? 'Pay only the Team Head as a whole — teammates are automatically folded under him.'
                  : directoryTab === 'STAFF'
                  ? 'Employees from Attendance → Employees not assigned to a team.'
                  : directoryTab === 'PIECEWORK'
                  ? 'Fitting & piecework workers only (not included in Daily Attendance).'
                  : 'Tap any name to open their running account ledger.'}
              </p>
            </div>

            {directoryTab === 'TEAM' && teams.length > 0 && (
              <div className="mb-4 grid grid-cols-1 md:grid-cols-2 gap-3">
                {teams.map((t) => (
                  <div
                    key={t.id}
                    className="border border-slate-200 rounded-xl p-3.5 bg-slate-50/60 flex items-start justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-slate-900 truncate">{t.name}</p>
                      <p className="text-xs text-slate-700 mt-0.5">
                        Team Head (Paid): <strong className="text-slate-900">{t.head_name}</strong>
                      </p>
                      <p className="text-xs text-slate-500 mt-0.5">
                        {t.member_names.length > 0
                          ? `Teammates (${t.member_names.length}): ${t.member_names.join(', ')}`
                          : 'No teammates assigned yet'}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <Button size="sm" variant="secondary" onClick={() => setSelectedWorkerId(t.head_employee_id)}>
                        Ledger
                      </Button>
                      <Button size="sm" variant="secondary" onClick={() => openEditTeamModal(t.id)}>
                        <Pencil className="w-3.5 h-3.5" />
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <DataTable
              data={visibleWorkers}
              columns={workerCols}
              searchPlaceholder="Search by name, team, role, or phone..."
              emptyTitle={
                directoryTab === 'TEAM'
                  ? 'No teams created yet'
                  : directoryTab === 'STAFF'
                  ? 'No individual employees left unassigned'
                  : directoryTab === 'PIECEWORK'
                  ? 'No piecework / fitting workers added yet'
                  : 'No employees or piecework workers yet'
              }
              emptyDescription={
                directoryTab === 'TEAM'
                  ? 'Group employees from Attendance → Employees under one Team Head so you pay only him as a whole.'
                  : directoryTab === 'STAFF'
                  ? 'All current employees are grouped into teams, or add more employees in Attendance → Employees.'
                  : 'Add a Piecework / Fitting worker to track Sq.Ft. or lumpsum fitting work and payments separately from Daily Attendance.'
              }
              emptyAction={
                directoryTab === 'TEAM' ? (
                  <Button size="sm" onClick={openCreateTeamModal}>
                    Create First Team
                  </Button>
                ) : directoryTab !== 'STAFF' ? (
                  <Button size="sm" onClick={openAddWorkerModal}>
                    Add Piecework / Fitting Worker
                  </Button>
                ) : undefined
              }
            />
          </Panel>
        </>
      )}

      {/* Create / Edit Team Modal */}
      <Modal
        open={showTeamModal}
        onClose={() => {
          setShowTeamModal(false);
          setEditingTeamId('');
        }}
        title={editingTeamId ? 'Edit Team' : 'Create Employee Team'}
        subtitle="Pick one Team Head and his teammates from your existing Employees list. You will pay only the Team Head as a whole."
        maxWidth="max-w-lg"
      >
        <form onSubmit={handleSaveTeam} className="space-y-4">
          {allStaffEmployees.length === 0 ? (
            <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50 p-4 text-xs text-slate-600">
              No regular employees found yet. Add your employees in <strong>Attendance → Employees</strong> first, then group them into a team here.
            </div>
          ) : (
            <>
              <div>
                <FieldLabel required>Team Name</FieldLabel>
                <Input
                  value={teamForm.name}
                  onChange={(e) => setTeamForm({ ...teamForm, name: e.target.value })}
                  placeholder="e.g., Fabrication Team, Site Fitting Team A"
                  required
                />
              </div>

              <div>
                <FieldLabel required>Team Head (Who manages the team &amp; receives full payment)</FieldLabel>
                <Select
                  value={teamForm.head_employee_id}
                  onChange={(e) => {
                    const nextHead = e.target.value;
                    setTeamForm((prev) => ({
                      ...prev,
                      head_employee_id: nextHead,
                      member_ids: prev.member_ids.filter((id) => id !== nextHead),
                    }));
                  }}
                  required
                >
                  <option value="">-- Select Team Head from Employees --</option>
                  {allStaffEmployees.map((emp) => {
                    const otherTeam = takenByOtherTeamMap.get(emp.id);
                    return (
                      <option key={emp.id} value={emp.id} disabled={Boolean(otherTeam)}>
                        {emp.name}
                        {emp.work_type ? ` (${emp.work_type})` : ''}
                        {otherTeam ? ` — already in ${otherTeam}` : ''}
                      </option>
                    );
                  })}
                </Select>
              </div>

              <div>
                <FieldLabel>Team Members (Folded under Team Head in Payroll)</FieldLabel>
                <div className="border border-slate-200 rounded-lg divide-y divide-slate-100 max-h-52 overflow-y-auto bg-white">
                  {allStaffEmployees
                    .filter((emp) => emp.id !== teamForm.head_employee_id)
                    .map((emp) => {
                      const otherTeam = takenByOtherTeamMap.get(emp.id);
                      const checked = teamForm.member_ids.includes(emp.id);
                      return (
                        <label
                          key={emp.id}
                          className={`flex items-center justify-between gap-2 px-3 py-2.5 text-xs ${
                            otherTeam
                              ? 'opacity-50 cursor-not-allowed bg-slate-50'
                              : 'cursor-pointer hover:bg-slate-50'
                          }`}
                        >
                          <span className="flex items-center gap-2.5 min-w-0">
                            <input
                              type="checkbox"
                              disabled={Boolean(otherTeam)}
                              checked={checked}
                              onChange={(e) => {
                                const isChecked = e.target.checked;
                                setTeamForm((prev) => ({
                                  ...prev,
                                  member_ids: isChecked
                                    ? [...prev.member_ids, emp.id]
                                    : prev.member_ids.filter((id) => id !== emp.id),
                                }));
                              }}
                            />
                            <span className="font-medium text-slate-900 truncate">{emp.name}</span>
                            <span className="text-slate-500 truncate">{emp.work_type}</span>
                          </span>
                          {otherTeam && (
                            <span className="text-[11px] text-slate-500 shrink-0">In {otherTeam}</span>
                          )}
                        </label>
                      );
                    })}
                  {allStaffEmployees.filter((emp) => emp.id !== teamForm.head_employee_id).length === 0 && (
                    <p className="p-3 text-xs text-slate-500">
                      Add more employees in Attendance → Employees to assign teammates under this Team Head.
                    </p>
                  )}
                </div>
              </div>

              {teamForm.head_employee_id && (
                <div className="rounded-lg bg-slate-50 border border-slate-200 px-3.5 py-2.5 text-xs text-slate-700">
                  <strong>How this works:</strong> Only{' '}
                  <strong>
                    {allStaffEmployees.find((e) => e.id === teamForm.head_employee_id)?.name || 'the Team Head'}
                  </strong>{' '}
                  will show up in Payroll to record work and payments for the whole team (
                  {1 + teamForm.member_ids.length} member{1 + teamForm.member_ids.length === 1 ? '' : 's'}). Everyone still
                  stays individually visible in Daily Attendance.
                </div>
              )}

              <div>
                <FieldLabel>Notes (Optional)</FieldLabel>
                <Input
                  value={teamForm.notes}
                  onChange={(e) => setTeamForm({ ...teamForm, notes: e.target.value })}
                  placeholder="e.g., Team head distributes weekly payment among teammates"
                />
              </div>
            </>
          )}

          <div className="flex items-center justify-between gap-2 pt-2">
            <div>
              {editingTeamId && (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() =>
                    setPendingDelete({
                      kind: 'team',
                      id: editingTeamId,
                      label: teamForm.name || 'this team',
                    })
                  }
                  className="text-red-600 hover:bg-red-50"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Dissolve Team
                </Button>
              )}
            </div>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="secondary"
                onClick={() => {
                  setShowTeamModal(false);
                  setEditingTeamId('');
                }}
              >
                Cancel
              </Button>
              {allStaffEmployees.length > 0 && (
                <Button type="submit" disabled={submitting}>
                  {submitting ? 'Saving...' : editingTeamId ? 'Save Team' : 'Create Team'}
                </Button>
              )}
            </div>
          </div>
        </form>
      </Modal>

      {/* Add Piecework / Fitting Worker Modal (or Edit Payroll Rate for Regular Employee / Team Head) */}
      <Modal
        open={showWorkerModal}
        onClose={() => {
          setShowWorkerModal(false);
          setEditingWorkerId('');
        }}
        title={
          editingWorkerId
            ? editingWorkerCategory !== 'PIECEWORK'
              ? 'Update Default Payroll Rate'
              : 'Edit Piecework / Fitting Worker'
            : 'Add Piecework / Fitting Worker'
        }
        subtitle={
          editingWorkerId && editingWorkerCategory !== 'PIECEWORK'
            ? 'Employee name, phone, and role are synced from Attendance → Employees. Set their default payroll calculation rate here.'
            : 'For fitting workers or fitting team heads paid by Sq.Ft. or lumpsum. They appear only in Payroll and will not be added to Daily Attendance.'
        }
        maxWidth="max-w-lg"
      >
        <form onSubmit={handleSaveWorker} className="space-y-3.5">
          {editingWorkerId && editingWorkerCategory !== 'PIECEWORK' ? (
            <>
              <div className="rounded-lg bg-slate-50 border border-slate-200 px-3.5 py-2.5 text-xs">
                <p className="font-semibold text-slate-900">{workerForm.name}</p>
                <p className="text-slate-500 mt-0.5">
                  {[workerForm.work_type, workerForm.mobile].filter(Boolean).join(' · ') || 'Regular Employee'}
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <FieldLabel>Usual Pay Basis</FieldLabel>
                  <Select
                    value={workerForm.payment_type}
                    onChange={(e) =>
                      setWorkerForm({
                        ...workerForm,
                        payment_type: e.target.value as 'Piecework' | 'Daily Wages' | 'Fixed Salary',
                      })
                    }
                  >
                    <option value="Daily Wages">Daily Wage</option>
                    <option value="Piecework">Sq.Ft. / Piecework</option>
                    <option value="Fixed Salary">Lumpsum / Fixed</option>
                  </Select>
                </div>
                <div>
                  <FieldLabel>Default Rate (₹)</FieldLabel>
                  <Input
                    type="number"
                    step="0.5"
                    min="0"
                    placeholder="e.g., 800 per day"
                    value={workerForm.assigned_rate}
                    onChange={(e) => setWorkerForm({ ...workerForm, assigned_rate: e.target.value })}
                  />
                </div>
              </div>
            </>
          ) : (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <FieldLabel required>Worker / Fitting Head Name</FieldLabel>
                  <Input
                    value={workerForm.name}
                    onChange={(e) => setWorkerForm({ ...workerForm, name: e.target.value })}
                    placeholder="e.g., Imran (Fitting Head)"
                    required
                  />
                </div>
                <div>
                  <FieldLabel>Mobile</FieldLabel>
                  <Input
                    value={workerForm.mobile}
                    onChange={(e) => setWorkerForm({ ...workerForm, mobile: e.target.value })}
                    placeholder="10-digit mobile"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <FieldLabel>Work / Specialty</FieldLabel>
                  <Input
                    value={workerForm.work_type}
                    onChange={(e) => setWorkerForm({ ...workerForm, work_type: e.target.value })}
                    placeholder="Fitting / Piecework, Window Fitter..."
                  />
                </div>
                <div>
                  <FieldLabel>Default Rate per Sq.Ft. (₹, Optional)</FieldLabel>
                  <Input
                    type="number"
                    step="0.5"
                    min="0"
                    placeholder="e.g., 35"
                    value={workerForm.assigned_rate}
                    onChange={(e) => setWorkerForm({ ...workerForm, assigned_rate: e.target.value })}
                  />
                </div>
              </div>

              {!editingWorkerId && (
                <div>
                  <FieldLabel>Brought Forward Balance (₹, Optional)</FieldLabel>
                  <Input
                    type="number"
                    step="0.01"
                    min="0"
                    placeholder="Existing amount owed from your physical book (e.g., 59240)"
                    value={workerForm.opening_balance}
                    onChange={(e) => setWorkerForm({ ...workerForm, opening_balance: e.target.value })}
                  />
                </div>
              )}

              <div>
                <FieldLabel>Notes (Optional)</FieldLabel>
                <Input
                  value={workerForm.notes}
                  onChange={(e) => setWorkerForm({ ...workerForm, notes: e.target.value })}
                  placeholder="e.g., Handles 3-member fitting team"
                />
              </div>
            </>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                setShowWorkerModal(false);
                setEditingWorkerId('');
              }}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={submitting}>
              {submitting
                ? 'Saving...'
                : editingWorkerId
                ? 'Save Changes'
                : 'Add Piecework Worker'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Add / Edit Work Entry Modal (Supports Multiple Sites at Once) */}
      <Modal
        open={showWorkModal}
        onClose={() => {
          setShowWorkModal(false);
          setEditingWorkId('');
        }}
        title={
          editingWorkId
            ? 'Edit Work Entry'
            : siteDrafts.length > 1
            ? `Add Work Entries (${siteDrafts.length} Sites)`
            : 'Add Work Entry'
        }
        subtitle="Log one or multiple sites at once — each site can be calculated by Sq.Ft., Days worked, or Lumpsum."
        maxWidth="max-w-3xl"
      >
        <form onSubmit={handleSaveWork} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <FieldLabel required>Team Head / Employee / Worker</FieldLabel>
              <Select
                value={workEmployeeId}
                onChange={(e) => {
                  const nextId = e.target.value;
                  const emp = workers.find((w) => w.id === nextId);
                  setWorkEmployeeId(nextId);
                  setAttSummaryBySite({});
                  if (emp && Number(emp.assigned_rate) > 0) {
                    setSiteDrafts((prev) =>
                      prev.map((s) => ({
                        ...s,
                        daily_rate:
                          !s.daily_rate && emp.payment_type === 'Daily Wages' ? emp.assigned_rate : s.daily_rate,
                        sqftLines: s.sqftLines.map((ln) => ({
                          ...ln,
                          rate: !ln.rate && emp.payment_type === 'Piecework' ? emp.assigned_rate : ln.rate,
                        })),
                      }))
                    );
                  }
                }}
                required
              >
                <option value="">-- Select Team Head, Employee, or Worker --</option>
                {teamWorkers.length > 0 && (
                  <optgroup label="Team Heads (Paid for Whole Team)">
                    {teamWorkers.map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.name} — {w.team_name || 'Team'} ({w.team_size || 1} members)
                      </option>
                    ))}
                  </optgroup>
                )}
                {staffWorkers.length > 0 && (
                  <optgroup label="Individual Employees (From Employees List)">
                    {staffWorkers.map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.name} ({w.work_type || 'Employee'})
                      </option>
                    ))}
                  </optgroup>
                )}
                {pieceworkWorkers.length > 0 && (
                  <optgroup label="Piecework / Fitting Workers">
                    {pieceworkWorkers.map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.name} ({w.work_type || 'Fitting / Piecework'})
                      </option>
                    ))}
                  </optgroup>
                )}
              </Select>
            </div>
            <div>
              <FieldLabel required>{siteDrafts.length > 1 ? 'Default Work Date' : 'Work Date'}</FieldLabel>
              <Input
                type="date"
                value={workDefaultDate}
                onChange={(e) => {
                  const nextDate = e.target.value;
                  const prevDefault = workDefaultDate;
                  setWorkDefaultDate(nextDate);
                  setSiteDrafts((prev) =>
                    prev.map((s) => (s.work_date === prevDefault || !s.work_date ? { ...s, work_date: nextDate } : s))
                  );
                }}
                required
              />
            </div>
          </div>

          {/* Site Work Blocks */}
          <div className="space-y-3.5">
            {siteDrafts.map((site, siteIdx) => {
              const siteTotals = calcSiteDraftTotals(site);
              const attInfo = attSummaryBySite[site.key];
              const isMulti = siteDrafts.length > 1;
              return (
                <div
                  key={site.key}
                  className={`space-y-3.5 ${
                    isMulti ? 'border border-slate-200 rounded-xl p-3.5 sm:p-4 bg-slate-50/40' : 'pt-2 border-t border-slate-200'
                  }`}
                >
                  {/* Site Block Header (shown clearly when multiple sites or with mode switch) */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2.5">
                      {isMulti && (
                        <span className="text-xs font-bold text-slate-900">
                          Site {siteIdx + 1}
                          {site.site_name.trim() ? (
                            <span className="font-normal text-slate-500"> · {site.site_name.trim()}</span>
                          ) : null}
                        </span>
                      )}
                      <div className="inline-flex p-0.5 bg-slate-200/70 rounded-lg">
                        {(
                          [
                            ['SQFT', 'By Sq.Ft.'],
                            ['DAY', 'By Day'],
                            ['LUMPSUM', 'Lumpsum'],
                          ] as const
                        ).map(([mode, lbl]) => (
                          <button
                            key={mode}
                            type="button"
                            onClick={() => updateSiteDraft(site.key, (s) => ({ ...s, entry_type: mode }))}
                            className={`px-3 py-1 text-xs font-medium rounded-md cursor-pointer transition-colors ${
                              site.entry_type === mode
                                ? 'bg-white text-slate-900 shadow-sm'
                                : 'text-slate-600 hover:text-slate-900'
                            }`}
                          >
                            {lbl}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      {isMulti && (
                        <span className="text-xs font-num font-bold text-slate-900">
                          {formatINR(siteTotals.total)}
                        </span>
                      )}
                      {!editingWorkId && isMulti && (
                        <button
                          type="button"
                          onClick={() => setSiteDrafts((prev) => prev.filter((s) => s.key !== site.key))}
                          className="inline-flex items-center gap-1 px-2 py-1 text-xs text-red-600 hover:bg-red-50 rounded-md cursor-pointer"
                          title={`Remove Site ${siteIdx + 1}`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>Remove</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Site Name + Existing Project + Optional Per-Site Date when multi-site */}
                  <div className={`grid grid-cols-1 gap-3 ${isMulti ? 'sm:grid-cols-12' : 'sm:grid-cols-2'}`}>
                    <div className={isMulti ? 'sm:col-span-5' : ''}>
                      <FieldLabel required={site.entry_type === 'SQFT'}>Site Name</FieldLabel>
                      <Input
                        value={site.site_name}
                        onChange={(e) => updateSiteDraft(site.key, (s) => ({ ...s, site_name: e.target.value }))}
                        placeholder="e.g., Azgar Bhai Site — Chikkabettahalli"
                        required={site.entry_type === 'SQFT'}
                      />
                    </div>
                    <div className={isMulti ? 'sm:col-span-4' : ''}>
                      <FieldLabel>Or Pick Existing Project</FieldLabel>
                      <Select
                        value={site.project_id}
                        onChange={(e) => {
                          const pid = e.target.value;
                          const proj = projects.find((p) => p.id === pid);
                          updateSiteDraft(site.key, (s) => ({
                            ...s,
                            project_id: pid,
                            site_name: proj
                              ? [proj.customer_name, proj.title, proj.area].filter(Boolean).join(' — ')
                              : s.site_name,
                          }));
                        }}
                      >
                        <option value="">-- Optional Project Link --</option>
                        {projects.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.project_ref} · {p.customer_name || p.title}
                          </option>
                        ))}
                      </Select>
                    </div>
                    {isMulti && (
                      <div className="sm:col-span-3">
                        <FieldLabel>Date</FieldLabel>
                        <Input
                          type="date"
                          value={site.work_date}
                          onChange={(e) => updateSiteDraft(site.key, (s) => ({ ...s, work_date: e.target.value }))}
                          required
                        />
                      </div>
                    )}
                  </div>

                  {/* MODE 1: BY SQ.FT. */}
                  {site.entry_type === 'SQFT' && (
                    <div className="space-y-2.5 pt-2 border-t border-slate-200/80">
                      <div className="flex items-center justify-between">
                        <FieldLabel required>Products / Windows &amp; Sq.Ft. Rates</FieldLabel>
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          onClick={() =>
                            updateSiteDraft(site.key, (s) => ({
                              ...s,
                              sqftLines: [
                                ...s.sqftLines,
                                { product_name: '', sqft: '', rate: s.sqftLines[s.sqftLines.length - 1]?.rate || '' },
                              ],
                            }))
                          }
                        >
                          + Add Product Line
                        </Button>
                      </div>
                      <div className="space-y-3 sm:space-y-2">
                        {site.sqftLines.map((ln, idx) => {
                          const lineTotal = (Number(ln.sqft) || 0) * (Number(ln.rate) || 0);
                          return (
                            <div
                              key={idx}
                              className="grid grid-cols-12 gap-2.5 sm:gap-2 items-center p-3 sm:p-0 rounded-lg sm:rounded-none border sm:border-0 border-slate-200 bg-white sm:bg-transparent"
                            >
                              <div className="col-span-12 sm:col-span-5">
                                <Input
                                  placeholder="e.g., 3-Track Sliding Window"
                                  value={ln.product_name}
                                  onChange={(e) =>
                                    updateSiteDraft(site.key, (s) => ({
                                      ...s,
                                      sqftLines: s.sqftLines.map((x, i) =>
                                        i === idx ? { ...x, product_name: e.target.value } : x
                                      ),
                                    }))
                                  }
                                  required
                                />
                              </div>
                              <div className="col-span-6 sm:col-span-2">
                                <Input
                                  type="number"
                                  step="0.01"
                                  min="0.01"
                                  placeholder="Sq.Ft."
                                  value={ln.sqft}
                                  onChange={(e) =>
                                    updateSiteDraft(site.key, (s) => ({
                                      ...s,
                                      sqftLines: s.sqftLines.map((x, i) =>
                                        i === idx ? { ...x, sqft: e.target.value } : x
                                      ),
                                    }))
                                  }
                                  required
                                />
                              </div>
                              <div className="col-span-6 sm:col-span-2">
                                <Input
                                  type="number"
                                  step="0.01"
                                  min="0"
                                  placeholder="Rate ₹"
                                  value={ln.rate}
                                  onChange={(e) =>
                                    updateSiteDraft(site.key, (s) => ({
                                      ...s,
                                      sqftLines: s.sqftLines.map((x, i) =>
                                        i === idx ? { ...x, rate: e.target.value } : x
                                      ),
                                    }))
                                  }
                                  required
                                />
                              </div>
                              <div className="col-span-8 sm:col-span-2 flex sm:block items-center justify-between sm:text-right font-num text-xs font-semibold text-slate-900">
                                <span className="sm:hidden text-slate-500 font-sans font-normal">Line total</span>
                                <span>{formatINR(lineTotal)}</span>
                              </div>
                              <div className="col-span-4 sm:col-span-1 flex justify-end">
                                {site.sqftLines.length > 1 && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      updateSiteDraft(site.key, (s) => ({
                                        ...s,
                                        sqftLines: s.sqftLines.filter((_, i) => i !== idx),
                                      }))
                                    }
                                    className="inline-flex items-center gap-1 px-2 py-1.5 sm:p-1.5 text-xs text-red-600 hover:bg-red-50 rounded cursor-pointer"
                                    title="Remove line"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                    <span className="sm:hidden">Remove</span>
                                  </button>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>

                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 rounded-lg bg-white border border-slate-200 px-3.5 py-2.5 text-xs">
                        <span className="text-slate-600 font-num">
                          Site Area: <strong className="text-slate-900">{siteTotals.area.toFixed(2)} sq.ft</strong>
                        </span>
                        <span className="text-slate-600">
                          Site Total:{' '}
                          <strong className="font-num text-sm text-slate-950">{formatINR(siteTotals.total)}</strong>
                        </span>
                      </div>
                    </div>
                  )}

                  {/* MODE 2: BY DAY */}
                  {site.entry_type === 'DAY' && (
                    <div className="space-y-3 pt-2 border-t border-slate-200/80">
                      {workTargetWorker?.worker_category !== 'PIECEWORK' && (
                        <div className="rounded-lg bg-white border border-slate-200 p-3.5 space-y-2.5">
                          <p className="text-xs font-medium text-slate-700">Optional: Pull days from Attendance register</p>
                          <div className="grid grid-cols-1 sm:flex sm:flex-wrap items-center gap-2">
                            <Input
                              type="date"
                              value={attFrom}
                              onChange={(e) => setAttFrom(e.target.value)}
                              className="w-full sm:w-36"
                            />
                            <span className="hidden sm:inline text-xs text-slate-500">to</span>
                            <Input
                              type="date"
                              value={attTo}
                              onChange={(e) => setAttTo(e.target.value)}
                              className="w-full sm:w-36"
                            />
                            <Button
                              type="button"
                              variant="secondary"
                              size="sm"
                              onClick={() => handlePullAttendanceDays(site.key)}
                              disabled={pullingAttKey === site.key}
                              className="w-full sm:w-auto"
                            >
                              <CalendarCheck className="w-3.5 h-3.5" />
                              {pullingAttKey === site.key ? 'Checking...' : 'Pull from Attendance'}
                            </Button>
                          </div>
                          {attInfo?.note && (
                            <div className="flex flex-wrap items-center gap-2">
                              <p className="text-xs text-emerald-700 font-medium">{attInfo.note}</p>
                              {attInfo.teamOption && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateSiteDraft(site.key, (s) => ({
                                      ...s,
                                      days: String(attInfo.teamOption!.days),
                                    }))
                                  }
                                  className="text-xs font-semibold text-blue-700 hover:underline cursor-pointer"
                                >
                                  Use {attInfo.teamOption.days} team days
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      )}

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        <div>
                          <FieldLabel required>Days Worked</FieldLabel>
                          <Input
                            type="number"
                            step="0.5"
                            min="0.5"
                            placeholder="e.g., 6 or 5.5"
                            value={site.days}
                            onChange={(e) => updateSiteDraft(site.key, (s) => ({ ...s, days: e.target.value }))}
                            required
                          />
                        </div>
                        <div>
                          <FieldLabel required>Rate per Day (₹)</FieldLabel>
                          <Input
                            type="number"
                            step="1"
                            min="1"
                            placeholder="e.g., 800"
                            value={site.daily_rate}
                            onChange={(e) => updateSiteDraft(site.key, (s) => ({ ...s, daily_rate: e.target.value }))}
                            required
                          />
                        </div>
                        <div>
                          <FieldLabel>Calculated Total</FieldLabel>
                          <div className="min-h-[44px] sm:min-h-[38px] flex items-center px-3.5 rounded-lg bg-slate-100 font-num font-bold text-slate-900 text-sm">
                            {formatINR(siteTotals.total)}
                          </div>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* MODE 3: LUMPSUM */}
                  {site.entry_type === 'LUMPSUM' && (
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-slate-200/80">
                      <div className="sm:col-span-2">
                        <FieldLabel required>Work / Job Description</FieldLabel>
                        <Input
                          value={site.description}
                          onChange={(e) => updateSiteDraft(site.key, (s) => ({ ...s, description: e.target.value }))}
                          placeholder="e.g., Complete balcony glass & door installation"
                          required
                        />
                      </div>
                      <div>
                        <FieldLabel required>Fixed Amount (₹)</FieldLabel>
                        <Input
                          type="number"
                          step="0.01"
                          min="0.01"
                          placeholder="e.g., 15000"
                          value={site.amount}
                          onChange={(e) => updateSiteDraft(site.key, (s) => ({ ...s, amount: e.target.value }))}
                          required
                        />
                      </div>
                    </div>
                  )}

                  <div>
                    <FieldLabel>Notes (Optional)</FieldLabel>
                    <Input
                      value={site.note}
                      onChange={(e) => updateSiteDraft(site.key, (s) => ({ ...s, note: e.target.value }))}
                      placeholder="Any extra remark for this site"
                    />
                  </div>
                </div>
              );
            })}
          </div>

          {/* Add Another Site Button (Create Mode Only) */}
          {!editingWorkId && (
            <button
              type="button"
              onClick={handleAddAnotherSite}
              className="w-full min-h-[44px] py-2.5 px-4 rounded-xl border border-dashed border-slate-300 hover:border-slate-500 hover:bg-slate-50 text-xs font-semibold text-slate-700 hover:text-slate-950 transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Add Another Site</span>
            </button>
          )}

          {/* Combined Grand Total Summary (Shown cleanly whenever 2+ sites are added) */}
          {!editingWorkId && siteDrafts.length > 1 && (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 rounded-xl bg-slate-900 text-white px-4 py-3 text-xs">
              <span className="font-medium">
                {siteDrafts.length} Sites Ready to Save
                {batchSummary.totalArea > 0 ? (
                  <span className="text-slate-300 font-num"> · {batchSummary.totalArea.toFixed(2)} total sq.ft</span>
                ) : null}
              </span>
              <span className="font-num text-sm font-bold">
                Combined Total: {formatINR(batchSummary.grandTotal)}
              </span>
            </div>
          )}

          <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-1">
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                setShowWorkModal(false);
                setEditingWorkId('');
              }}
              className="w-full sm:w-auto"
            >
              Cancel
            </Button>
            <Button type="submit" disabled={submitting} className="w-full sm:w-auto">
              {submitting
                ? 'Saving...'
                : editingWorkId
                ? 'Update Work Entry'
                : siteDrafts.length > 1
                ? `Save All ${siteDrafts.length} Sites`
                : 'Save Work Entry'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Brought Forward Balance Modal */}
      <Modal
        open={showOpeningModal}
        onClose={() => {
          setShowOpeningModal(false);
          setEditingWorkId('');
        }}
        title={editingWorkId ? 'Edit Brought Forward Balance' : 'Add Brought Forward Balance'}
        subtitle="Transfer an existing pending balance from your handwritten book."
        maxWidth="max-w-md"
      >
        <form onSubmit={handleSaveOpeningBalance} className="space-y-3.5">
          <div>
            <FieldLabel required>As of Date</FieldLabel>
            <Input
              type="date"
              value={openingForm.work_date}
              onChange={(e) => setOpeningForm({ ...openingForm, work_date: e.target.value })}
              required
            />
          </div>
          <div>
            <FieldLabel required>Brought Forward Amount (₹)</FieldLabel>
            <Input
              type="number"
              step="0.01"
              min="0.01"
              placeholder="e.g., 59240"
              value={openingForm.amount}
              onChange={(e) => setOpeningForm({ ...openingForm, amount: e.target.value })}
              required
            />
          </div>
          <div>
            <FieldLabel>Note</FieldLabel>
            <Input
              value={openingForm.note}
              onChange={(e) => setOpeningForm({ ...openingForm, note: e.target.value })}
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                setShowOpeningModal(false);
                setEditingWorkId('');
              }}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={submitting}>
              {submitting ? 'Saving...' : 'Save Balance'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Record / Edit Payment Deduction Modal */}
      <Modal
        open={showPayModal}
        onClose={() => {
          setShowPayModal(false);
          setEditingPayId('');
        }}
        title={editingPayId ? 'Edit Payment' : 'Record Payment'}
        subtitle="Deducts from the worker's running balance and logs automatically in Operating Expenses."
        maxWidth="max-w-md"
      >
        <form onSubmit={handleSavePayout} className="space-y-3.5">
          <div>
            <FieldLabel required>Team Head / Employee / Worker</FieldLabel>
            <Select
              value={payForm.employee_id}
              onChange={(e) => setPayForm({ ...payForm, employee_id: e.target.value })}
              disabled={Boolean(editingPayId)}
              required
            >
              <option value="">-- Select Team Head, Employee, or Worker --</option>
              {teamWorkers.length > 0 && (
                <optgroup label="Team Heads (Paid for Whole Team)">
                  {teamWorkers.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name} — {w.team_name || 'Team'} ({w.team_size || 1} members)
                    </option>
                  ))}
                </optgroup>
              )}
              {staffWorkers.length > 0 && (
                <optgroup label="Individual Employees">
                  {staffWorkers.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name}
                    </option>
                  ))}
                </optgroup>
              )}
              {pieceworkWorkers.length > 0 && (
                <optgroup label="Piecework / Fitting Workers">
                  {pieceworkWorkers.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name}
                    </option>
                  ))}
                </optgroup>
              )}
            </Select>
            {payTargetWorker && !editingPayId && (
              <p className="text-xs text-slate-500 mt-1">
                Current balance left:{' '}
                <span className="font-num font-semibold text-amber-700">
                  {formatINR(payTargetWorker.balance_due)}
                </span>
              </p>
            )}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <FieldLabel required>Payment Date</FieldLabel>
              <Input
                type="date"
                value={payForm.payment_date}
                onChange={(e) => setPayForm({ ...payForm, payment_date: e.target.value })}
                required
              />
            </div>
            <div>
              <FieldLabel required>Amount Paid (₹)</FieldLabel>
              <Input
                type="number"
                step="0.01"
                min="0.01"
                placeholder="e.g., 10000"
                value={payForm.amount}
                onChange={(e) => setPayForm({ ...payForm, amount: e.target.value })}
                required
              />
            </div>
          </div>

          <div>
            <FieldLabel required>Payment Mode</FieldLabel>
            <Select
              value={payForm.payment_method}
              onChange={(e) => setPayForm({ ...payForm, payment_method: e.target.value })}
            >
              {settings.paymentMethods.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </Select>
          </div>

          <div>
            <FieldLabel>Notes (Optional)</FieldLabel>
            <Input
              value={payForm.notes}
              onChange={(e) => setPayForm({ ...payForm, notes: e.target.value })}
              placeholder="e.g., Weekly cash paid to team head"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                setShowPayModal(false);
                setEditingPayId('');
              }}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={submitting}>
              {submitting ? 'Saving...' : editingPayId ? 'Update Payment' : 'Save & Deduct Payment'}
            </Button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title={
          pendingDelete?.kind === 'work'
            ? 'Remove Work Entry'
            : pendingDelete?.kind === 'payout'
            ? 'Remove Payment'
            : pendingDelete?.kind === 'team'
            ? 'Dissolve Team'
            : 'Remove Piecework Worker'
        }
        message={
          pendingDelete?.kind === 'work'
            ? `Remove "${pendingDelete.label}"? The worker's running balance will update immediately.`
            : pendingDelete?.kind === 'payout'
            ? `Remove payment "${pendingDelete?.label || ''}"? Both this payroll entry and its linked Operating Expense will be removed.`
            : pendingDelete?.kind === 'team'
            ? `Dissolve "${pendingDelete?.label || ''}"? No employees or ledger entries will be deleted—members will simply appear individually in Payroll again.`
            : `Remove "${pendingDelete?.label || ''}" from Piecework / Fitting workers?`
        }
        confirmLabel={pendingDelete?.kind === 'team' ? 'Dissolve Team' : 'Remove'}
        danger
        loading={submitting}
        onCancel={() => setPendingDelete(null)}
        onConfirm={handleConfirmDelete}
      />
    </div>
  );
}
