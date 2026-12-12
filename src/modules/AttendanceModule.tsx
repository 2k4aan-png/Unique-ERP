import React, { useEffect, useMemo, useState } from 'react';
import {
  Plus,
  Save,
  Pencil,
  Trash2,
  ChevronLeft,
  ChevronRight,
  CheckCheck,
  FileSpreadsheet,
  Users,
  CalendarCheck,
  CalendarDays,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { exportRowsToExcel } from '../lib/pdf';
import { formatDateDDMMYYYY, todayISO } from '../../shared/types';
import {
  Button,
  ConfirmDialog,
  FieldLabel,
  Input,
  Modal,
  Panel,
  StatusText,
} from '../components/ui/Primitives';
import { MinimalLoader } from '../components/ui/MinimalLoader';

type AttendanceStatus = 'Present' | 'Half-day' | 'Absent' | 'Leave';

interface AttendanceDraftRow {
  status: AttendanceStatus;
  notes: string;
}

const STATUS_OPTIONS: Array<{
  value: AttendanceStatus;
  short: string;
  activeClass: string;
  idleClass: string;
}> = [
  {
    value: 'Present',
    short: 'P',
    activeClass: 'bg-[#15803D] text-white border-[#15803D]',
    idleClass: 'bg-white text-slate-600 border-slate-200 hover:border-[#15803D]/50 hover:text-[#15803D]',
  },
  {
    value: 'Half-day',
    short: 'H',
    activeClass: 'bg-amber-600 text-white border-amber-600',
    idleClass: 'bg-white text-slate-600 border-slate-200 hover:border-amber-400 hover:text-amber-700',
  },
  {
    value: 'Absent',
    short: 'A',
    activeClass: 'bg-red-600 text-white border-red-600',
    idleClass: 'bg-white text-slate-600 border-slate-200 hover:border-red-300 hover:text-red-700',
  },
  {
    value: 'Leave',
    short: 'L',
    activeClass: 'bg-[#0F172A] text-white border-[#0F172A]',
    idleClass: 'bg-white text-slate-600 border-slate-200 hover:border-slate-400 hover:text-slate-900',
  },
];

function shiftISODate(iso: string, deltaDays: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  if (!y || !m || !d) return todayISO();
  const dt = new Date(y, m - 1, d + deltaDays);
  const yy = dt.getFullYear();
  const mm = String(dt.getMonth() + 1).padStart(2, '0');
  const dd = String(dt.getDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

function formatMonthTitle(yyyyMm: string): string {
  const [y, m] = yyyyMm.split('-').map(Number);
  if (!y || !m) return yyyyMm;
  return new Date(y, m - 1, 1).toLocaleString('en-IN', { month: 'long', year: 'numeric' });
}

function getDaysInMonth(yyyyMm: string): number[] {
  const [y, m] = yyyyMm.split('-').map(Number);
  if (!y || !m) return [];
  const total = new Date(y, m, 0).getDate();
  return Array.from({ length: total }, (_, idx) => idx + 1);
}

export function AttendanceModule({
  onNotify,
}: {
  onNotify: (msg: string, tone?: 'info' | 'error') => void;
}) {
  const [tab, setTab] = useState<'daily' | 'monthly' | 'staff'>('daily');
  const [employees, setEmployees] = useState<Array<Record<string, string>>>([]);
  const [attendance, setAttendance] = useState<Array<Record<string, string>>>([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  // Selected day & month
  const [attDate, setAttDate] = useState(todayISO());
  const [reportMonth, setReportMonth] = useState(todayISO().slice(0, 7));
  const [attDraft, setAttDraft] = useState<Record<string, AttendanceDraftRow>>({});
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);

  // Add / Edit Employee modal (lightweight — attendance tracking only)
  const [showStaffModal, setShowStaffModal] = useState(false);
  const [editingStaffId, setEditingStaffId] = useState('');
  const [staffForm, setStaffForm] = useState({
    name: '',
    mobile: '',
    work_type: 'Fabrication Technician',
    joining_date: todayISO(),
    active: true,
    notes: '',
  });
  const [pendingDeleteStaff, setPendingDeleteStaff] = useState<Record<string, string> | null>(null);

  const activeMonth = tab === 'monthly' ? reportMonth : attDate.slice(0, 7);

  const loadData = async (monthToLoad = activeMonth, dateForDraft = attDate) => {
    try {
      const [empRes, attRes] = await Promise.all([
        apiRequest<{ employees: Array<Record<string, string>> }>('/api/employees'),
        apiRequest<{ attendance: Array<Record<string, string>> }>(`/api/attendance?month=${monthToLoad}`),
      ]);
      const allEmps = empRes.employees || [];
      const monthAtt = attRes.attendance || [];
      setEmployees(allEmps);
      setAttendance(monthAtt);

      const activeEmps = allEmps.filter((e) => e.active !== 'false');
      const nextDraft: Record<string, AttendanceDraftRow> = {};
      for (const emp of activeEmps) {
        const existing = monthAtt.find((a) => a.employee_id === emp.id && a.attendance_date === dateForDraft);
        nextDraft[emp.id] = {
          status: (existing?.status as AttendanceStatus) || 'Present',
          notes: existing?.notes || '',
        };
      }
      setAttDraft(nextDraft);
      setHasUnsavedChanges(false);
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData(activeMonth, attDate);
  }, [activeMonth, attDate]);

  const activeEmployees = useMemo(
    () => employees.filter((e) => e.active !== 'false'),
    [employees]
  );

  // Check if attendance for attDate has already been recorded in Google Sheets
  const isDateAlreadySaved = useMemo(
    () => attendance.some((a) => a.attendance_date === attDate),
    [attendance, attDate]
  );

  const dailyCounts = useMemo(() => {
    let present = 0;
    let halfDay = 0;
    let absent = 0;
    let leave = 0;
    for (const emp of activeEmployees) {
      const st = attDraft[emp.id]?.status || 'Present';
      if (st === 'Present') present += 1;
      else if (st === 'Half-day') halfDay += 1;
      else if (st === 'Absent') absent += 1;
      else if (st === 'Leave') leave += 1;
    }
    return { total: activeEmployees.length, present, halfDay, absent, leave };
  }, [activeEmployees, attDraft]);

  const updateDraft = (empId: string, patch: Partial<AttendanceDraftRow>) => {
    setAttDraft((prev) => ({
      ...prev,
      [empId]: {
        status: prev[empId]?.status || 'Present',
        notes: prev[empId]?.notes || '',
        ...patch,
      },
    }));
    setHasUnsavedChanges(true);
  };

  const handleMarkAll = (status: AttendanceStatus) => {
    const next: Record<string, AttendanceDraftRow> = {};
    for (const emp of activeEmployees) {
      next[emp.id] = {
        status,
        notes: attDraft[emp.id]?.notes || '',
      };
    }
    setAttDraft(next);
    setHasUnsavedChanges(true);
  };

  const handleSaveAttendance = async () => {
    if (activeEmployees.length === 0) return;
    setSubmitting(true);
    try {
      const entries = activeEmployees.map((emp) => ({
        employee_id: emp.id,
        status: attDraft[emp.id]?.status || 'Present',
        overtime_hours: 0,
        notes: attDraft[emp.id]?.notes || '',
      }));
      await apiRequest('/api/attendance/bulk', {
        method: 'POST',
        body: { attendance_date: attDate, entries },
      });
      setHasUnsavedChanges(false);
      onNotify(`Saved attendance for ${formatDateDDMMYYYY(attDate)}.`);
      await loadData(attDate.slice(0, 7), attDate);
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const openAddStaffModal = () => {
    setEditingStaffId('');
    setStaffForm({
      name: '',
      mobile: '',
      work_type: 'Fabrication Technician',
      joining_date: todayISO(),
      active: true,
      notes: '',
    });
    setShowStaffModal(true);
  };

  const openEditStaffModal = (emp: Record<string, string>) => {
    setEditingStaffId(emp.id);
    setStaffForm({
      name: emp.name || '',
      mobile: emp.mobile || '',
      work_type: emp.work_type || 'Staff',
      joining_date: emp.joining_date || todayISO(),
      active: emp.active !== 'false',
      notes: emp.notes || '',
    });
    setShowStaffModal(true);
  };

  const handleSaveStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!staffForm.name.trim()) {
      onNotify('Enter employee name.', 'error');
      return;
    }
    setSubmitting(true);
    try {
      if (editingStaffId) {
        await apiRequest(`/api/employees/${editingStaffId}`, {
          method: 'PUT',
          body: {
            name: staffForm.name.trim(),
            mobile: staffForm.mobile.trim(),
            work_type: staffForm.work_type.trim() || 'Staff',
            joining_date: staffForm.joining_date,
            active: staffForm.active,
            notes: staffForm.notes.trim(),
          },
        });
        onNotify(`Updated ${staffForm.name.trim()}.`);
      } else {
        await apiRequest('/api/employees', {
          method: 'POST',
          body: {
            name: staffForm.name.trim(),
            mobile: staffForm.mobile.trim(),
            work_type: staffForm.work_type.trim() || 'Staff',
            joining_date: staffForm.joining_date || todayISO(),
            payment_type: 'Daily Wages',
            assigned_rate: 0,
            payroll_frequency: 'Monthly',
            notes: staffForm.notes.trim(),
          },
        });
        onNotify(`Added ${staffForm.name.trim()} to staff list.`);
      }
      setShowStaffModal(false);
      setEditingStaffId('');
      await loadData(activeMonth, attDate);
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmDeleteStaff = async () => {
    if (!pendingDeleteStaff) return;
    setSubmitting(true);
    try {
      await apiRequest(`/api/employees/${pendingDeleteStaff.id}`, { method: 'DELETE' });
      onNotify(`Removed ${pendingDeleteStaff.name}.`);
      setPendingDeleteStaff(null);
      await loadData(activeMonth, attDate);
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  // Monthly register calculations
  const monthDays = useMemo(() => getDaysInMonth(reportMonth), [reportMonth]);

  const attendanceByEmpDate = useMemo(() => {
    const map = new Map<string, AttendanceStatus>();
    for (const row of attendance) {
      if (row.employee_id && row.attendance_date) {
        map.set(`${row.employee_id}:${row.attendance_date}`, row.status as AttendanceStatus);
      }
    }
    return map;
  }, [attendance]);

  const monthlySummary = useMemo(() => {
    return activeEmployees.map((emp) => {
      const empRows = attendance.filter(
        (a) => a.employee_id === emp.id && (a.attendance_date || '').startsWith(reportMonth)
      );
      const present = empRows.filter((a) => a.status === 'Present').length;
      const halfDay = empRows.filter((a) => a.status === 'Half-day').length;
      const absent = empRows.filter((a) => a.status === 'Absent').length;
      const leave = empRows.filter((a) => a.status === 'Leave').length;
      const totalWorked = present + halfDay * 0.5;
      const markedDays = present + halfDay + absent + leave;
      const pct = markedDays > 0 ? Math.round((totalWorked / markedDays) * 100) : 0;
      return {
        emp,
        present,
        halfDay,
        absent,
        leave,
        totalWorked,
        markedDays,
        pct,
      };
    });
  }, [activeEmployees, attendance, reportMonth]);

  const handleExportMonthlyExcel = () => {
    if (monthlySummary.length === 0) {
      onNotify('No staff records to export.', 'error');
      return;
    }
    const rows = monthlySummary.map((r) => ({
      Employee: r.emp.name,
      Role: r.emp.work_type || 'Staff',
      Phone: r.emp.mobile || '',
      Month: formatMonthTitle(reportMonth),
      Present: r.present,
      'Half-day': r.halfDay,
      Absent: r.absent,
      Leave: r.leave,
      'Total Days Worked': r.totalWorked,
      'Attendance %': `${r.pct}%`,
    }));
    exportRowsToExcel(rows, `Attendance_${reportMonth}`, `Unique_Attendance_${reportMonth}.xlsx`);
    onNotify(`Exported attendance register for ${formatMonthTitle(reportMonth)}.`);
  };

  return (
    <div className="space-y-5">
      {/* Top Tabs + Quick Add Staff */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="overflow-x-auto no-scrollbar -mx-4 px-4 sm:mx-0 sm:px-0">
          <div className="inline-flex flex-nowrap p-1 bg-slate-200/70 rounded-lg min-w-max">
            <button
              type="button"
              onClick={() => setTab('daily')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 sm:py-1.5 text-xs font-medium rounded-md cursor-pointer transition-colors whitespace-nowrap ${
                tab === 'daily' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <CalendarCheck className="w-3.5 h-3.5" />
              Daily Attendance
            </button>
            <button
              type="button"
              onClick={() => {
                setReportMonth(attDate.slice(0, 7));
                setTab('monthly');
              }}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 sm:py-1.5 text-xs font-medium rounded-md cursor-pointer transition-colors whitespace-nowrap ${
                tab === 'monthly' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <CalendarDays className="w-3.5 h-3.5" />
              Monthly Register
            </button>
            <button
              type="button"
              onClick={() => setTab('staff')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 sm:py-1.5 text-xs font-medium rounded-md cursor-pointer transition-colors whitespace-nowrap ${
                tab === 'staff' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Users className="w-3.5 h-3.5" />
              Employees ({employees.length})
            </button>
          </div>
        </div>

        <Button size="sm" variant="secondary" onClick={openAddStaffModal} className="w-full sm:w-auto">
          <Plus className="w-3.5 h-3.5" />
          Add Employee
        </Button>
      </div>

      {/* TAB 1: DAILY ATTENDANCE */}
      <div key={tab} className="animate-tab-enter">
      {tab === 'daily' && (
        <div className="space-y-4">
          {/* Date Selector & Daily Summary Cards */}
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
            <div className="bg-white border border-slate-200 rounded-xl p-3.5">
              <p className="text-[11px] font-medium text-slate-500">Active Staff</p>
              <p className="text-xl font-bold font-num text-[#0F172A] mt-0.5">{dailyCounts.total}</p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-3.5">
              <p className="text-[11px] font-medium text-slate-500">Present</p>
              <p className="text-xl font-bold font-num text-[#15803D] mt-0.5">{dailyCounts.present}</p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-3.5">
              <p className="text-[11px] font-medium text-slate-500">Half-day</p>
              <p className="text-xl font-bold font-num text-amber-600 mt-0.5">{dailyCounts.halfDay}</p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-3.5">
              <p className="text-[11px] font-medium text-slate-500">Absent</p>
              <p className="text-xl font-bold font-num text-red-600 mt-0.5">{dailyCounts.absent}</p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-3.5 col-span-2 sm:col-span-1">
              <p className="text-[11px] font-medium text-slate-500">On Leave</p>
              <p className="text-xl font-bold font-num text-slate-700 mt-0.5">{dailyCounts.leave}</p>
            </div>
          </div>

          <Panel
            title={`Attendance · ${formatDateDDMMYYYY(attDate)}`}
            subtitle={
              hasUnsavedChanges
                ? 'Unsaved changes — tap Save Attendance to record in Google Sheets.'
                : isDateAlreadySaved
                ? 'Attendance saved for this date. You can edit and re-save anytime.'
                : 'Not saved yet for this date. Mark status and tap Save Attendance.'
            }
            action={
              <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-2 w-full sm:w-auto">
                <div className="inline-flex items-center justify-between rounded-lg border border-slate-300 bg-white overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setAttDate((d) => shiftISODate(d, -1))}
                    className="min-h-[40px] sm:min-h-[34px] px-3 sm:px-2 text-slate-600 hover:bg-slate-100 cursor-pointer"
                    aria-label="Previous day"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <input
                    type="date"
                    value={attDate}
                    onChange={(e) => e.target.value && setAttDate(e.target.value)}
                    className="px-2 py-1.5 text-sm sm:text-xs font-num text-slate-900 bg-transparent focus:outline-none text-center"
                  />
                  <button
                    type="button"
                    onClick={() => setAttDate((d) => shiftISODate(d, 1))}
                    className="min-h-[40px] sm:min-h-[34px] px-3 sm:px-2 text-slate-600 hover:bg-slate-100 cursor-pointer"
                    aria-label="Next day"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>

                <div className="grid grid-cols-2 sm:flex items-center gap-2">
                  {attDate !== todayISO() && (
                    <Button size="sm" variant="secondary" onClick={() => setAttDate(todayISO())} className="w-full sm:w-auto">
                      Today
                    </Button>
                  )}

                  {activeEmployees.length > 0 && (
                    <Button size="sm" variant="secondary" onClick={() => handleMarkAll('Present')} className="w-full sm:w-auto">
                      <CheckCheck className="w-3.5 h-3.5 text-[#15803D]" />
                      All Present
                    </Button>
                  )}

                  <Button
                    size="sm"
                    variant="success"
                    onClick={handleSaveAttendance}
                    disabled={submitting || activeEmployees.length === 0}
                    className={attDate !== todayISO() ? 'col-span-2 sm:col-span-1 w-full sm:w-auto' : 'w-full sm:w-auto'}
                  >
                    <Save className="w-3.5 h-3.5" />
                    {submitting ? 'Saving...' : 'Save Attendance'}
                  </Button>
                </div>
              </div>
            }
          >
            {loading ? (
              <MinimalLoader compact label="Loading attendance..." />
            ) : activeEmployees.length === 0 ? (
              <div className="border border-dashed border-slate-300 rounded-lg py-10 px-4 text-center bg-slate-50/50">
                <p className="text-sm font-semibold text-slate-800">No employees added yet</p>
                <p className="text-xs text-slate-500 mt-1 max-w-sm mx-auto">
                  Add your workers or staff members once, then mark daily attendance in one tap.
                </p>
                <div className="mt-4">
                  <Button size="sm" onClick={openAddStaffModal}>
                    <Plus className="w-3.5 h-3.5" />
                    Add First Employee
                  </Button>
                </div>
              </div>
            ) : (
              <>
                {/* Mobile 1-Tap Attendance Cards */}
                <div className="md:hidden space-y-3">
                  {activeEmployees.map((emp) => {
                    const current = attDraft[emp.id] || { status: 'Present' as AttendanceStatus, notes: '' };
                    return (
                      <div key={`m_${emp.id}`} className="border border-slate-200 rounded-xl p-3.5 bg-white space-y-3">
                        <div className="flex items-baseline justify-between gap-2">
                          <p className="text-sm font-semibold text-slate-900">{emp.name}</p>
                          <p className="text-xs text-slate-500 shrink-0">
                            {emp.work_type || 'Staff'}
                          </p>
                        </div>
                        <div className="grid grid-cols-4 gap-1.5">
                          {STATUS_OPTIONS.map((opt) => {
                            const selected = current.status === opt.value;
                            return (
                              <button
                                key={opt.value}
                                type="button"
                                onClick={() => updateDraft(emp.id, { status: opt.value })}
                                className={`min-h-[42px] px-1.5 py-2 rounded-lg border text-xs font-medium transition-colors cursor-pointer text-center ${
                                  selected ? opt.activeClass : opt.idleClass
                                }`}
                              >
                                {opt.value}
                              </button>
                            );
                          })}
                        </div>
                        <Input
                          value={current.notes}
                          onChange={(e) => updateDraft(emp.id, { notes: e.target.value })}
                          placeholder="Optional note (site, late arrival, reason)..."
                          className="min-h-[40px] text-sm"
                        />
                      </div>
                    );
                  })}
                </div>

                {/* Desktop Attendance Table */}
                <div className="hidden md:block overflow-x-auto border border-slate-200 rounded-lg">
                  <table className="w-full text-left text-xs sm:text-sm border-collapse">
                    <thead className="bg-slate-50 border-b border-slate-200 text-[11px] sm:text-xs text-slate-600">
                      <tr>
                        <th className="px-3.5 py-2.5 font-semibold">Employee</th>
                        <th className="px-3.5 py-2.5 font-semibold">Attendance Status</th>
                        <th className="px-3.5 py-2.5 font-semibold w-56">Notes (Optional)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 bg-white">
                      {activeEmployees.map((emp) => {
                        const current = attDraft[emp.id] || { status: 'Present' as AttendanceStatus, notes: '' };
                        return (
                          <tr key={emp.id} className="hover:bg-slate-50/70">
                            <td className="px-3.5 py-2.5">
                              <p className="font-semibold text-slate-900">{emp.name}</p>
                              <p className="text-[11px] text-slate-500">
                                {emp.work_type || 'Staff'}
                                {emp.mobile ? ` · ${emp.mobile}` : ''}
                              </p>
                            </td>
                            <td className="px-3.5 py-2.5">
                              <div className="flex flex-wrap items-center gap-1.5">
                                {STATUS_OPTIONS.map((opt) => {
                                  const selected = current.status === opt.value;
                                  return (
                                    <button
                                      key={opt.value}
                                      type="button"
                                      onClick={() => updateDraft(emp.id, { status: opt.value })}
                                      className={`px-2.5 py-1.5 rounded-md border text-xs font-medium transition-colors cursor-pointer ${
                                        selected ? opt.activeClass : opt.idleClass
                                      }`}
                                    >
                                      {opt.value}
                                    </button>
                                  );
                                })}
                              </div>
                            </td>
                            <td className="px-3.5 py-2.5">
                              <Input
                                value={current.notes}
                                onChange={(e) => updateDraft(emp.id, { notes: e.target.value })}
                                placeholder="Site, late arrival, reason..."
                                className="min-h-[34px] py-1 text-xs"
                              />
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </Panel>
        </div>
      )}

      {/* TAB 2: MONTHLY REGISTER */}
      {tab === 'monthly' && (
        <div className="space-y-4">
          <Panel
            title={`Monthly Attendance Summary · ${formatMonthTitle(reportMonth)}`}
            subtitle="Total Present, Half-day, Absent, Leave, and day-by-day attendance log for the month."
            action={
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="month"
                  value={reportMonth}
                  onChange={(e) => e.target.value && setReportMonth(e.target.value)}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-num text-slate-900 focus:border-[#15803D] focus:outline-none"
                />
                <Button size="sm" variant="secondary" onClick={handleExportMonthlyExcel}>
                  <FileSpreadsheet className="w-3.5 h-3.5 text-[#15803D]" />
                  Export Excel
                </Button>
              </div>
            }
          >
            {monthlySummary.length === 0 ? (
              <p className="text-xs text-slate-500 py-8 text-center">
                No active employees found. Add staff members to view monthly attendance.
              </p>
            ) : (
              <div className="space-y-5">
                <div className="overflow-x-auto border border-slate-200 rounded-lg">
                  <table className="w-full text-left text-xs sm:text-sm border-collapse">
                    <thead className="bg-slate-50 border-b border-slate-200 text-[11px] sm:text-xs text-slate-600">
                      <tr>
                        <th className="px-3.5 py-2.5 font-semibold">Employee</th>
                        <th className="px-3 py-2.5 font-semibold text-center text-[#15803D]">Present</th>
                        <th className="px-3 py-2.5 font-semibold text-center text-amber-700">Half-day</th>
                        <th className="px-3 py-2.5 font-semibold text-center text-red-600">Absent</th>
                        <th className="px-3 py-2.5 font-semibold text-center text-slate-600">Leave</th>
                        <th className="px-3.5 py-2.5 font-semibold text-right">Days Worked</th>
                        <th className="px-3.5 py-2.5 font-semibold text-right">Attendance %</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 bg-white">
                      {monthlySummary.map((r) => (
                        <tr key={r.emp.id} className="hover:bg-slate-50/70">
                          <td className="px-3.5 py-2.5">
                            <p className="font-semibold text-slate-900">{r.emp.name}</p>
                            <p className="text-[11px] text-slate-500">{r.emp.work_type || 'Staff'}</p>
                          </td>
                          <td className="px-3 py-2.5 text-center font-num font-semibold text-[#15803D]">
                            {r.present}
                          </td>
                          <td className="px-3 py-2.5 text-center font-num font-semibold text-amber-600">
                            {r.halfDay}
                          </td>
                          <td className="px-3 py-2.5 text-center font-num font-semibold text-red-600">
                            {r.absent}
                          </td>
                          <td className="px-3 py-2.5 text-center font-num text-slate-600">{r.leave}</td>
                          <td className="px-3.5 py-2.5 text-right font-num font-bold text-[#0F172A]">
                            {r.totalWorked}
                          </td>
                          <td className="px-3.5 py-2.5 text-right font-num text-xs font-semibold text-slate-700">
                            {r.markedDays > 0 ? `${r.pct}%` : '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Day-by-Day Attendance Grid */}
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                    <p className="text-xs font-semibold text-slate-700">Day-by-Day Sheet (Click any day to edit)</p>
                    <div className="flex items-center gap-3 text-[11px] text-slate-500">
                      <span className="font-semibold text-[#15803D]">P = Present</span>
                      <span className="font-semibold text-amber-600">H = Half-day</span>
                      <span className="font-semibold text-red-600">A = Absent</span>
                      <span className="font-semibold text-slate-700">L = Leave</span>
                    </div>
                  </div>
                  <div className="overflow-x-auto border border-slate-200 rounded-lg">
                    <table className="w-full text-left text-[11px] border-collapse">
                      <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                        <tr>
                          <th className="sticky left-0 z-10 bg-slate-50 px-3 py-2 font-semibold border-r border-slate-200 min-w-[130px]">
                            Employee
                          </th>
                          {monthDays.map((day) => {
                            const iso = `${reportMonth}-${String(day).padStart(2, '0')}`;
                            return (
                              <th key={day} className="px-1 py-2 text-center font-num font-medium min-w-[26px]">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setAttDate(iso);
                                    setTab('daily');
                                  }}
                                  className="hover:text-[#15803D] hover:underline cursor-pointer"
                                  title={`Edit attendance for ${formatDateDDMMYYYY(iso)}`}
                                >
                                  {day}
                                </button>
                              </th>
                            );
                          })}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 bg-white">
                        {activeEmployees.map((emp) => (
                          <tr key={emp.id}>
                            <td className="sticky left-0 z-10 bg-white px-3 py-2 font-medium text-slate-900 border-r border-slate-200 truncate max-w-[160px]">
                              {emp.name}
                            </td>
                            {monthDays.map((day) => {
                              const iso = `${reportMonth}-${String(day).padStart(2, '0')}`;
                              const st = attendanceByEmpDate.get(`${emp.id}:${iso}`);
                              const cell =
                                st === 'Present'
                                  ? { text: 'P', cls: 'text-[#15803D] bg-emerald-50/70 font-bold' }
                                  : st === 'Half-day'
                                  ? { text: 'H', cls: 'text-amber-700 bg-amber-50/80 font-bold' }
                                  : st === 'Absent'
                                  ? { text: 'A', cls: 'text-red-600 bg-red-50/80 font-bold' }
                                  : st === 'Leave'
                                  ? { text: 'L', cls: 'text-slate-700 bg-slate-100 font-bold' }
                                  : { text: '·', cls: 'text-slate-300' };
                              return (
                                <td key={day} className={`px-1 py-2 text-center font-num ${cell.cls}`}>
                                  {cell.text}
                                </td>
                              );
                            })}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            )}
          </Panel>
        </div>
      )}

      {/* TAB 3: STAFF LIST */}
      {tab === 'staff' && (
        <Panel
          title="Employees List"
          subtitle="Manage regular employees tracked in Daily Attendance and synced to Payroll."
          action={
            <Button size="sm" onClick={openAddStaffModal}>
              <Plus className="w-3.5 h-3.5" />
              Add Employee
            </Button>
          }
        >
          {employees.length === 0 ? (
            <div className="border border-dashed border-slate-300 rounded-lg py-10 px-4 text-center bg-slate-50/50">
              <p className="text-sm font-semibold text-slate-800">No staff members yet</p>
              <p className="text-xs text-slate-500 mt-1">
                Add employees here so they appear in your Daily Attendance register.
              </p>
              <div className="mt-4">
                <Button size="sm" onClick={openAddStaffModal}>
                  <Plus className="w-3.5 h-3.5" />
                  Add Employee
                </Button>
              </div>
            </div>
          ) : (
            <div className="overflow-x-auto border border-slate-200 rounded-lg">
              <table className="w-full text-left text-xs sm:text-sm border-collapse">
                <thead className="bg-slate-50 border-b border-slate-200 text-[11px] sm:text-xs text-slate-600">
                  <tr>
                    <th className="px-3.5 py-2.5 font-semibold">Name</th>
                    <th className="px-3.5 py-2.5 font-semibold">Role</th>
                    <th className="px-3.5 py-2.5 font-semibold">Phone</th>
                    <th className="px-3.5 py-2.5 font-semibold">Joined</th>
                    <th className="px-3.5 py-2.5 font-semibold">Status</th>
                    <th className="px-3.5 py-2.5 font-semibold text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 bg-white">
                  {employees.map((emp) => (
                    <tr key={emp.id} className="hover:bg-slate-50/70">
                      <td className="px-3.5 py-2.5">
                        <p className="font-semibold text-slate-900">{emp.name}</p>
                        {emp.notes && <p className="text-[11px] text-slate-500 truncate max-w-xs">{emp.notes}</p>}
                      </td>
                      <td className="px-3.5 py-2.5 text-slate-700">{emp.work_type || 'Staff'}</td>
                      <td className="px-3.5 py-2.5 font-num text-xs text-slate-600">{emp.mobile || '—'}</td>
                      <td className="px-3.5 py-2.5 font-num text-xs text-slate-600">
                        {formatDateDDMMYYYY(emp.joining_date)}
                      </td>
                      <td className="px-3.5 py-2.5">
                        <StatusText
                          label={emp.active !== 'false' ? 'Active' : 'Inactive'}
                          tone={emp.active !== 'false' ? 'success' : 'neutral'}
                        />
                      </td>
                      <td className="px-3.5 py-2.5 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <Button size="sm" variant="secondary" onClick={() => openEditStaffModal(emp)}>
                            <Pencil className="w-3.5 h-3.5" />
                            Edit
                          </Button>
                          <button
                            type="button"
                            onClick={() => setPendingDeleteStaff(emp)}
                            className="p-1.5 text-red-600 hover:bg-red-50 rounded cursor-pointer"
                            title="Remove employee"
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
          )}
        </Panel>
      )}
      </div>

      {/* Add / Edit Employee Modal */}
      <Modal
        open={showStaffModal}
        onClose={() => setShowStaffModal(false)}
        title={editingStaffId ? 'Edit Employee' : 'Add Employee'}
        subtitle="Add staff members for daily attendance tracking."
        maxWidth="max-w-md"
      >
        <form onSubmit={handleSaveStaff} className="space-y-3.5">
          <div>
            <FieldLabel required>Employee Name</FieldLabel>
            <Input
              value={staffForm.name}
              onChange={(e) => setStaffForm({ ...staffForm, name: e.target.value })}
              placeholder="e.g., Ramesh Kumar"
              required
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <FieldLabel>Role / Work Type</FieldLabel>
              <Input
                value={staffForm.work_type}
                onChange={(e) => setStaffForm({ ...staffForm, work_type: e.target.value })}
                placeholder="e.g., Fabricator, Helper, Installer"
              />
            </div>
            <div>
              <FieldLabel>Phone (Optional)</FieldLabel>
              <Input
                value={staffForm.mobile}
                onChange={(e) => setStaffForm({ ...staffForm, mobile: e.target.value })}
                placeholder="10-digit mobile"
                className="font-num"
              />
            </div>
          </div>

          <div>
            <FieldLabel>Joining Date</FieldLabel>
            <Input
              type="date"
              value={staffForm.joining_date}
              onChange={(e) => setStaffForm({ ...staffForm, joining_date: e.target.value })}
            />
          </div>

          <div>
            <FieldLabel>Notes (Optional)</FieldLabel>
            <Input
              value={staffForm.notes}
              onChange={(e) => setStaffForm({ ...staffForm, notes: e.target.value })}
              placeholder="Shift, site, remarks..."
            />
          </div>

          {editingStaffId && (
            <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer pt-1">
              <input
                type="checkbox"
                checked={staffForm.active}
                onChange={(e) => setStaffForm({ ...staffForm, active: e.target.checked })}
              />
              Active (include in Daily Attendance sheet)
            </label>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setShowStaffModal(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={submitting}>
              {submitting ? 'Saving...' : editingStaffId ? 'Update Employee' : 'Add Employee'}
            </Button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(pendingDeleteStaff)}
        title="Remove Employee?"
        message={`Remove ${pendingDeleteStaff?.name || 'this employee'} from your staff list?`}
        confirmLabel="Remove"
        danger
        loading={submitting}
        onCancel={() => setPendingDeleteStaff(null)}
        onConfirm={handleConfirmDeleteStaff}
      />
    </div>
  );
}
