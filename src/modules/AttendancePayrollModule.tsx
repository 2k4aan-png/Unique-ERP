import React, { useEffect, useState } from 'react';
import { ColumnDef } from '../components/ui/Primitives';
import { Plus, Download, Calculator, Save, Pencil, Trash2 } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { downloadPayrollSlipPdf } from '../lib/pdf';
import { AuthUser, BusinessSettings, formatDateDDMMYYYY, formatINR, todayISO } from '../../shared/types';
import {
  Button,
  ConfirmDialog,
  DataTable,
  FieldLabel,
  Input,
  Modal,
  Panel,
  Select,
  StatusText,
} from '../components/ui/Primitives';

export function AttendancePayrollModule({
  user,
  settings,
  onNotify,
}: {
  user: AuthUser;
  settings: BusinessSettings;
  onNotify: (msg: string, tone?: 'info' | 'error') => void;
}) {
  const [tab, setTab] = useState<'attendance' | 'piecework' | 'payroll'>('attendance');
  const [employees, setEmployees] = useState<Array<Record<string, string>>>([]);
  const [projects, setProjects] = useState<Array<Record<string, string>>>([]);
  const [attendance, setAttendance] = useState<Array<Record<string, string>>>([]);
  const [piecework, setPiecework] = useState<Array<Record<string, string>>>([]);
  const [payroll, setPayroll] = useState<Array<Record<string, string>>>([]);

  // Bulk Daily Attendance state
  const [attDate, setAttDate] = useState(todayISO());
  const [attDraft, setAttDraft] = useState<
    Record<string, { status: 'Present' | 'Absent' | 'Half-day' | 'Leave'; overtime_hours: string; notes: string }>
  >({});

  // Piecework Modal
  const [showPwModal, setShowPwModal] = useState(false);
  const [editingPwId, setEditingPwId] = useState('');
  const [pwForm, setPwForm] = useState({
    employee_id: '',
    project_id: '',
    work_date: todayISO(),
    description: '',
    completed_sqft: '',
    rate_per_sqft: '',
    notes: '',
  });
  const [pendingDelete, setPendingDelete] = useState<{ type: 'piecework' | 'payroll'; id: string; label: string } | null>(null);

  // Payroll Generator state
  const [showPayModal, setShowPayModal] = useState(false);
  const [payEmpId, setPayEmpId] = useState('');
  const [payStart, setPayStart] = useState(todayISO().slice(0, 8) + '01');
  const [payEnd, setPayEnd] = useState(todayISO());
  const [payFreq, setPayFreq] = useState<'Daily' | 'Weekly' | 'Monthly' | 'Custom'>('Monthly');
  const [preview, setPreview] = useState<{
    employee: Record<string, string>;
    payable_days: number;
    overtime_hours: number;
    overtime_pay: number;
    piecework_sqft: number;
    piecework_ids: string[];
    rate_applied: number;
    gross_earnings: number;
    outstanding_advance: number;
  } | null>(null);
  const [advanceDeduction, setAdvanceDeduction] = useState('0');
  const [otherDeductions, setOtherDeductions] = useState('0');
  const [payMethod, setPayMethod] = useState('Cash');
  const [payStatus, setPayStatus] = useState<'Paid' | 'Pending'>('Paid');
  const [payNotes, setPayNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const loadAll = async () => {
    try {
      const month = attDate.slice(0, 7);
      const [eRes, pRes, aRes, pwRes, payRes] = await Promise.all([
        apiRequest<{ employees: Array<Record<string, string>> }>('/api/employees'),
        apiRequest<{ projects: Array<Record<string, string>> }>('/api/projects'),
        apiRequest<{ attendance: Array<Record<string, string>> }>(`/api/attendance?month=${month}`),
        apiRequest<{ records: Array<Record<string, string>> }>('/api/piecework'),
        apiRequest<{ payroll: Array<Record<string, string>> }>('/api/payroll'),
      ]);
      const activeEmps = eRes.employees.filter((e) => e.active !== 'false');
      setEmployees(activeEmps);
      setProjects(pRes.projects);
      setAttendance(aRes.attendance);
      setPiecework(pwRes.records);
      setPayroll(payRes.payroll);

      // Build daily draft for selected attDate
      const draft: typeof attDraft = {};
      for (const emp of activeEmps) {
        const existing = aRes.attendance.find((a) => a.employee_id === emp.id && a.attendance_date === attDate);
        draft[emp.id] = {
          status: (existing?.status as 'Present' | 'Absent' | 'Half-day' | 'Leave') || 'Present',
          overtime_hours: existing?.overtime_hours || '0',
          notes: existing?.notes || '',
        };
      }
      setAttDraft(draft);
    } catch (err) {
      onNotify((err as Error).message, 'error');
    }
  };

  useEffect(() => {
    loadAll();
  }, [attDate]);

  const handleSaveAttendance = async () => {
    setSubmitting(true);
    try {
      const entries = employees.map((emp) => ({
        employee_id: emp.id,
        status: attDraft[emp.id]?.status || 'Present',
        overtime_hours: Number(attDraft[emp.id]?.overtime_hours || 0),
        notes: attDraft[emp.id]?.notes || '',
      }));
      await apiRequest('/api/attendance/bulk', {
        method: 'POST',
        body: { attendance_date: attDate, entries },
      });
      onNotify(`Saved attendance for ${formatDateDDMMYYYY(attDate)}.`);
      await loadAll();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleAddPiecework = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const payload = {
        ...pwForm,
        completed_sqft: Number(pwForm.completed_sqft),
        ...(pwForm.rate_per_sqft ? { rate_per_sqft: Number(pwForm.rate_per_sqft) } : {}),
      };
      if (editingPwId) {
        await apiRequest(`/api/piecework/${editingPwId}`, { method: 'PUT', body: payload });
        onNotify('Piecework record updated.');
      } else {
        await apiRequest('/api/piecework', { method: 'POST', body: payload });
        onNotify('Piecework sq.ft. record saved.');
      }
      setShowPwModal(false);
      setEditingPwId('');
      setPwForm({
        employee_id: '', project_id: '', work_date: todayISO(), description: '', completed_sqft: '', rate_per_sqft: '', notes: '',
      });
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
      if (pendingDelete.type === 'piecework') {
        await apiRequest(`/api/piecework/${pendingDelete.id}`, { method: 'DELETE' });
        onNotify('Piecework record removed.');
      } else {
        await apiRequest(`/api/payroll/${pendingDelete.id}`, { method: 'DELETE' });
        onNotify(`Removed payroll ${pendingDelete.label}.`);
      }
      setPendingDelete(null);
      await loadAll();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handlePreviewPayroll = async () => {
    if (!payEmpId) {
      onNotify('Select an employee first.', 'error');
      return;
    }
    setSubmitting(true);
    try {
      const res = await apiRequest<NonNullable<typeof preview>>('/api/payroll/preview', {
        method: 'POST',
        body: { employee_id: payEmpId, period_start: payStart, period_end: payEnd },
      });
      setPreview(res);
      setAdvanceDeduction('0'); // Never auto-deduct advance! Owner decides manually.
      setOtherDeductions('0');
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmPayroll = async () => {
    if (!preview) return;
    setSubmitting(true);
    try {
      const res = await apiRequest<{ payroll: Record<string, string> }>('/api/payroll', {
        method: 'POST',
        body: {
          employee_id: preview.employee.id,
          period_start: payStart,
          period_end: payEnd,
          frequency: payFreq,
          payable_days: preview.payable_days,
          overtime_hours: preview.overtime_hours,
          overtime_pay: preview.overtime_pay,
          piecework_sqft: preview.piecework_sqft,
          rate_applied: preview.rate_applied,
          gross_earnings: preview.gross_earnings,
          advance_deduction: Number(advanceDeduction) || 0,
          other_deductions: Number(otherDeductions) || 0,
          payment_date: todayISO(),
          payment_method: payMethod,
          payment_status: payStatus,
          piecework_ids: preview.piecework_ids,
          notes: payNotes,
        },
      });
      onNotify(`Generated Payroll ${res.payroll.payroll_no} — Net ${formatINR(res.payroll.net_salary)}.`);
      setShowPayModal(false);
      setPreview(null);
      await loadAll();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const pwCols: ColumnDef<Record<string, string>>[] = [
    { accessorKey: 'work_date', header: 'Date', cell: ({ row }) => <span className="font-num text-xs">{formatDateDDMMYYYY(row.original.work_date)}</span> },
    { accessorKey: 'employee_name', header: 'Employee', cell: ({ row }) => <span className="font-medium text-slate-900">{row.original.employee_name}</span> },
    { accessorKey: 'project_ref', header: 'Project', cell: ({ row }) => <span className="font-num text-xs">{row.original.project_ref || '—'}</span> },
    { accessorKey: 'description', header: 'Work Description' },
    { accessorKey: 'completed_sqft', header: 'Sq.Ft.', cell: ({ row }) => <span className="font-num font-semibold text-xs">{row.original.completed_sqft}</span> },
    { accessorKey: 'rate_per_sqft', header: 'Rate', cell: ({ row }) => <span className="font-num text-xs">{formatINR(row.original.rate_per_sqft)}</span> },
    { accessorKey: 'amount', header: 'Earned', cell: ({ row }) => <span className="font-num font-semibold text-xs text-slate-900">{formatINR(row.original.amount)}</span> },
    {
      accessorKey: 'payroll_id',
      header: 'Payroll Status',
      cell: ({ row }) => (
        <StatusText label={row.original.payroll_id ? 'Included in Payroll' : 'Unpaid'} tone={row.original.payroll_id ? 'success' : 'warning'} />
      ),
    },
    {
      id: 'actions',
      header: 'Actions',
      cell: ({ row }) => (
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => {
              const r = row.original;
              setEditingPwId(r.id);
              setPwForm({
                employee_id: r.employee_id || '',
                project_id: r.project_id || '',
                work_date: r.work_date || todayISO(),
                description: r.description || '',
                completed_sqft: r.completed_sqft || '',
                rate_per_sqft: r.rate_per_sqft || '',
                notes: r.notes || '',
              });
              setShowPwModal(true);
            }}
            className="p-1.5 text-slate-600 hover:bg-slate-100 rounded cursor-pointer"
            title="Edit piecework"
          >
            <Pencil className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() =>
              setPendingDelete({
                type: 'piecework',
                id: row.original.id,
                label: `${row.original.employee_name} (${row.original.completed_sqft} sq.ft.)`,
              })
            }
            className="p-1.5 text-red-600 hover:bg-red-50 rounded cursor-pointer"
            title="Remove piecework"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      ),
    },
  ];

  const payrollCols: ColumnDef<Record<string, string>>[] = [
    { accessorKey: 'payroll_no', header: 'Slip No.', cell: ({ row }) => <span className="font-num font-semibold text-xs">{row.original.payroll_no}</span> },
    {
      accessorKey: 'employee_name',
      header: 'Employee',
      cell: ({ row }) => (
        <div>
          <p className="font-medium text-slate-900">{row.original.employee_name}</p>
          <p className="text-xs text-slate-500">{row.original.payment_type} · {row.original.frequency}</p>
        </div>
      ),
    },
    {
      accessorKey: 'period_start',
      header: 'Period',
      cell: ({ row }) => (
        <span className="font-num text-xs">
          {formatDateDDMMYYYY(row.original.period_start)} – {formatDateDDMMYYYY(row.original.period_end)}
        </span>
      ),
    },
    {
      accessorKey: 'gross_earnings',
      header: 'Gross / Deductions',
      cell: ({ row }) => (
        <div className="font-num text-xs">
          <p className="font-semibold">{formatINR(row.original.gross_earnings)}</p>
          <p className="text-amber-700">Adv Ded: -{formatINR(row.original.advance_deduction)}</p>
        </div>
      ),
    },
    {
      accessorKey: 'net_salary',
      header: 'Net Paid',
      cell: ({ row }) => <span className="font-num font-bold text-emerald-700 text-xs">{formatINR(row.original.net_salary)}</span>,
    },
    {
      accessorKey: 'payment_status',
      header: 'Status',
      cell: ({ row }) => <StatusText label={`${row.original.payment_status} · ${row.original.payment_method}`} tone={row.original.payment_status === 'Paid' ? 'success' : 'warning'} />,
    },
    {
      id: 'actions',
      header: 'Actions',
      cell: ({ row }) => (
        <div className="flex items-center gap-1.5">
          <Button variant="secondary" size="sm" onClick={() => downloadPayrollSlipPdf(row.original, settings)}>
            <Download className="w-3.5 h-3.5" />
            PDF Slip
          </Button>
          {user.role === 'OWNER' && (
            <button
              type="button"
              onClick={() =>
                setPendingDelete({
                  type: 'payroll',
                  id: row.original.id,
                  label: `${row.original.payroll_no} (${row.original.employee_name})`,
                })
              }
              className="p-1.5 text-red-600 hover:bg-red-50 rounded cursor-pointer"
              title="Remove payroll record"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      ),
    },
  ];

  // Monthly attendance summary per employee
  const monthSummary = employees.map((emp) => {
    const recs = attendance.filter((a) => a.employee_id === emp.id);
    const present = recs.filter((r) => r.status === 'Present').length;
    const half = recs.filter((r) => r.status === 'Half-day').length;
    const absent = recs.filter((r) => r.status === 'Absent').length;
    const ot = recs.reduce((s, r) => s + (Number(r.overtime_hours) || 0), 0);
    return { emp, present, half, absent, payableDays: present + half * 0.5, ot };
  });

  const netPreview = preview
    ? Math.max(0, preview.gross_earnings - (Number(advanceDeduction) || 0) - (Number(otherDeductions) || 0))
    : 0;

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="overflow-x-auto no-scrollbar -mx-3.5 px-3.5 sm:mx-0 sm:px-0">
          <div className="inline-flex p-1 bg-slate-200/70 rounded-lg min-w-max">
            <button
              type="button"
              onClick={() => setTab('attendance')}
              className={`px-3.5 py-2 sm:py-1.5 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap ${
                tab === 'attendance' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Daily Attendance &amp; Summary
            </button>
            <button
              type="button"
              onClick={() => setTab('piecework')}
              className={`px-3.5 py-2 sm:py-1.5 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap ${
                tab === 'piecework' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Piecework Sq.Ft. ({piecework.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('payroll')}
              className={`px-3.5 py-2 sm:py-1.5 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap ${
                tab === 'payroll' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Payroll Statements ({payroll.length})
            </button>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              setEditingPwId('');
              setPwForm({
                employee_id: '', project_id: '', work_date: todayISO(), description: '', completed_sqft: '', rate_per_sqft: '', notes: '',
              });
              setShowPwModal(true);
            }}
          >
            <Plus className="w-3.5 h-3.5" />
            Log Piecework Sq.Ft.
          </Button>
          {user.role === 'OWNER' && (
            <Button size="sm" onClick={() => setShowPayModal(true)}>
              <Calculator className="w-3.5 h-3.5" />
              Generate Payroll
            </Button>
          )}
        </div>
      </div>

      {tab === 'attendance' && (
        <div className="space-y-5">
          <Panel
            title="Bulk Daily Attendance Entry"
            subtitle="Mark Present, Absent, Half-day, or Leave and overtime hours. Corrections retain audit history."
            action={
              <div className="flex items-center gap-2">
                <Input
                  type="date"
                  value={attDate}
                  onChange={(e) => setAttDate(e.target.value)}
                  className="w-40 min-h-[34px] py-1 text-xs font-num"
                />
                <Button size="sm" onClick={handleSaveAttendance} disabled={submitting || employees.length === 0}>
                  <Save className="w-3.5 h-3.5" />
                  Save Day Attendance
                </Button>
              </div>
            }
          >
            {employees.length === 0 ? (
              <p className="text-xs text-slate-500 py-6 text-center">Add active employees first in the Employees module.</p>
            ) : (
              <div className="overflow-x-auto border border-slate-200 rounded-lg">
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="bg-slate-50 border-b border-slate-200">
                    <tr>
                      <th className="px-3 py-2 font-semibold text-slate-600">Employee</th>
                      <th className="px-3 py-2 font-semibold text-slate-600">Payment Type</th>
                      <th className="px-3 py-2 font-semibold text-slate-600 w-40">Status</th>
                      <th className="px-3 py-2 font-semibold text-slate-600 w-28">Overtime (Hrs)</th>
                      <th className="px-3 py-2 font-semibold text-slate-600">Notes</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {employees.map((emp) => {
                      const d = attDraft[emp.id] || { status: 'Present', overtime_hours: '0', notes: '' };
                      return (
                        <tr key={emp.id}>
                          <td className="px-3 py-2 font-medium text-slate-900">
                            {emp.name} <span className="text-slate-400 font-num">({emp.employee_code})</span>
                          </td>
                          <td className="px-3 py-2 text-slate-600">{emp.payment_type}</td>
                          <td className="px-3 py-2">
                            <Select
                              value={d.status}
                              onChange={(e) =>
                                setAttDraft({
                                  ...attDraft,
                                  [emp.id]: { ...d, status: e.target.value as 'Present' | 'Absent' | 'Half-day' | 'Leave' },
                                })
                              }
                              className="min-h-[32px] py-1 text-xs"
                            >
                              <option value="Present">Present</option>
                              <option value="Half-day">Half-day</option>
                              <option value="Absent">Absent</option>
                              <option value="Leave">Leave</option>
                            </Select>
                          </td>
                          <td className="px-3 py-2">
                            <Input
                              type="number"
                              min="0"
                              step="0.5"
                              value={d.overtime_hours}
                              onChange={(e) =>
                                setAttDraft({ ...attDraft, [emp.id]: { ...d, overtime_hours: e.target.value } })
                              }
                              className="min-h-[32px] py-1 text-xs font-num"
                            />
                          </td>
                          <td className="px-3 py-2">
                            <Input
                              value={d.notes}
                              onChange={(e) =>
                                setAttDraft({ ...attDraft, [emp.id]: { ...d, notes: e.target.value } })
                              }
                              placeholder="Optional remark"
                              className="min-h-[32px] py-1 text-xs"
                            />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>

          <Panel title={`Monthly Attendance Summary (${attDate.slice(0, 7)})`}>
            <div className="overflow-x-auto border border-slate-200 rounded-lg">
              <table className="w-full text-left text-xs border-collapse">
                <thead className="bg-slate-50 border-b border-slate-200">
                  <tr>
                    <th className="px-3 py-2 font-semibold text-slate-600">Employee</th>
                    <th className="px-3 py-2 font-semibold text-slate-600 text-right">Present</th>
                    <th className="px-3 py-2 font-semibold text-slate-600 text-right">Half-day</th>
                    <th className="px-3 py-2 font-semibold text-slate-600 text-right">Absent</th>
                    <th className="px-3 py-2 font-semibold text-slate-600 text-right">Payable Days</th>
                    <th className="px-3 py-2 font-semibold text-slate-600 text-right">Overtime Hrs</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-num">
                  {monthSummary.map((row) => (
                    <tr key={row.emp.id}>
                      <td className="px-3 py-2 font-sans font-medium text-slate-900">{row.emp.name}</td>
                      <td className="px-3 py-2 text-right text-emerald-700">{row.present}</td>
                      <td className="px-3 py-2 text-right text-amber-700">{row.half}</td>
                      <td className="px-3 py-2 text-right text-red-700">{row.absent}</td>
                      <td className="px-3 py-2 text-right font-bold text-slate-900">{row.payableDays}</td>
                      <td className="px-3 py-2 text-right">{row.ot}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>
        </div>
      )}

      {tab === 'piecework' && (
        <Panel title="Piecework Sq.Ft. Completion Records" subtitle="Wages calculated as Completed Sq.Ft. × Employee's configured rate per sq.ft.">
          <DataTable
            data={piecework}
            columns={pwCols}
            searchPlaceholder="Search employee, project, work..."
            emptyTitle="No piecework records yet"
            emptyDescription="Record completed sq.ft. for piecework employees to include in their payroll calculation."
          />
        </Panel>
      )}

      {tab === 'payroll' && (
        <Panel title="Payroll History & Printable Statements" subtitle="Supports Daily, Weekly, Monthly, and Custom payroll periods with manual advance deduction approval.">
          <DataTable
            data={payroll}
            columns={payrollCols}
            searchPlaceholder="Search payroll slips..."
            emptyTitle="No payroll statements generated yet"
            emptyDescription="Click Generate Payroll to calculate Fixed Salary, Daily Wages, or Piecework earnings and choose whether to deduct any outstanding advance."
          />
        </Panel>
      )}

      {/* Piecework Modal */}
      <Modal
        open={showPwModal}
        onClose={() => {
          setShowPwModal(false);
          setEditingPwId('');
        }}
        title={editingPwId ? 'Edit Piecework Record' : 'Record Completed Piecework (Sq.Ft.)'}
        maxWidth="max-w-lg"
      >
        <form onSubmit={handleAddPiecework} className="space-y-3.5">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <FieldLabel required>Employee</FieldLabel>
              <Select
                value={pwForm.employee_id}
                onChange={(e) => {
                  const id = e.target.value;
                  const emp = employees.find((x) => x.id === id);
                  setPwForm({ ...pwForm, employee_id: id, rate_per_sqft: emp?.assigned_rate || '' });
                }}
                required
              >
                <option value="">-- Choose Employee --</option>
                {employees.map((e) => (
                  <option key={e.id} value={e.id}>{e.name} ({e.payment_type} · ₹{e.assigned_rate})</option>
                ))}
              </Select>
            </div>
            <div>
              <FieldLabel>Linked Project (Optional)</FieldLabel>
              <Select value={pwForm.project_id} onChange={(e) => setPwForm({ ...pwForm, project_id: e.target.value })}>
                <option value="">General Workshop</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>{p.project_ref} · {p.customer_name}</option>
                ))}
              </Select>
            </div>
            <div>
              <FieldLabel required>Completed Sq.Ft.</FieldLabel>
              <Input type="number" step="0.01" min="0.01" value={pwForm.completed_sqft} onChange={(e) => setPwForm({ ...pwForm, completed_sqft: e.target.value })} required />
            </div>
            <div>
              <FieldLabel required>Rate per Sq.Ft. (₹)</FieldLabel>
              <Input type="number" step="0.01" min="0" value={pwForm.rate_per_sqft} onChange={(e) => setPwForm({ ...pwForm, rate_per_sqft: e.target.value })} required />
            </div>
          </div>
          <div>
            <FieldLabel required>Work Description</FieldLabel>
            <Input value={pwForm.description} onChange={(e) => setPwForm({ ...pwForm, description: e.target.value })} placeholder="e.g. uPVC 3-track window fabrication & installation" required />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <FieldLabel>Date</FieldLabel>
              <Input type="date" value={pwForm.work_date} onChange={(e) => setPwForm({ ...pwForm, work_date: e.target.value })} />
            </div>
            <div>
              <FieldLabel>Calculated Wage</FieldLabel>
              <div className="min-h-[40px] flex items-center px-3 rounded-lg bg-slate-100 font-num text-sm font-bold text-slate-900">
                {formatINR((Number(pwForm.completed_sqft) || 0) * (Number(pwForm.rate_per_sqft) || 0))}
              </div>
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                setShowPwModal(false);
                setEditingPwId('');
              }}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={submitting}>
              {submitting ? 'Saving...' : editingPwId ? 'Save Changes' : 'Save Piecework'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Generate Payroll Modal */}
      <Modal open={showPayModal} onClose={() => setShowPayModal(false)} title="Generate Employee Payroll" maxWidth="max-w-2xl">
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <div className="sm:col-span-2">
              <FieldLabel required>Employee</FieldLabel>
              <Select value={payEmpId} onChange={(e) => { setPayEmpId(e.target.value); setPreview(null); }}>
                <option value="">-- Choose Employee --</option>
                {employees.map((e) => (
                  <option key={e.id} value={e.id}>{e.name} ({e.payment_type})</option>
                ))}
              </Select>
            </div>
            <div>
              <FieldLabel required>Period Start</FieldLabel>
              <Input type="date" value={payStart} onChange={(e) => setPayStart(e.target.value)} />
            </div>
            <div>
              <FieldLabel required>Period End</FieldLabel>
              <Input type="date" value={payEnd} onChange={(e) => setPayEnd(e.target.value)} />
            </div>
          </div>

          <div className="flex items-center justify-between">
            <Select value={payFreq} onChange={(e) => setPayFreq(e.target.value as 'Daily' | 'Weekly' | 'Monthly' | 'Custom')} className="w-44 text-xs min-h-[34px]">
              <option value="Daily">Daily</option>
              <option value="Weekly">Weekly</option>
              <option value="Monthly">Monthly</option>
              <option value="Custom">Custom Period</option>
            </Select>
            <Button variant="secondary" size="sm" onClick={handlePreviewPayroll} disabled={!payEmpId || submitting}>
              <Calculator className="w-3.5 h-3.5" />
              Calculate Earnings
            </Button>
          </div>

          {preview && (
            <div className="border border-slate-200 rounded-xl p-4 space-y-4 bg-slate-50/70">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                <div>
                  <p className="text-slate-500">Payment Type</p>
                  <p className="font-semibold text-slate-900 mt-0.5">{preview.employee.payment_type}</p>
                </div>
                <div>
                  <p className="text-slate-500">Payable Days / OT</p>
                  <p className="font-num font-semibold text-slate-900 mt-0.5">
                    {preview.payable_days} d · {preview.overtime_hours} hrs
                  </p>
                </div>
                <div>
                  <p className="text-slate-500">Piecework Sq.Ft.</p>
                  <p className="font-num font-semibold text-slate-900 mt-0.5">{preview.piecework_sqft} sq.ft.</p>
                </div>
                <div>
                  <p className="text-slate-500">Gross Earnings</p>
                  <p className="font-num font-bold text-slate-900 mt-0.5">{formatINR(preview.gross_earnings)}</p>
                </div>
              </div>

              <div className="p-3 rounded-lg bg-white border border-slate-200 space-y-3">
                <p className="text-xs font-semibold text-slate-800">
                  Manual Advance &amp; Deduction Adjustment (Outstanding Advance Balance:{' '}
                  <span className="font-num text-amber-700">{formatINR(preview.outstanding_advance)}</span>)
                </p>
                <p className="text-[11px] text-slate-500">
                  Advances are never deducted automatically. Enter the exact amount you choose to deduct in this payroll period (0 to keep advance untouched).
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <FieldLabel>Advance Deduction (₹)</FieldLabel>
                    <Input
                      type="number"
                      min="0"
                      max={preview.outstanding_advance}
                      step="1"
                      value={advanceDeduction}
                      onChange={(e) => setAdvanceDeduction(e.target.value)}
                    />
                  </div>
                  <div>
                    <FieldLabel>Other Authorised Deductions (₹)</FieldLabel>
                    <Input
                      type="number"
                      min="0"
                      step="1"
                      value={otherDeductions}
                      onChange={(e) => setOtherDeductions(e.target.value)}
                    />
                  </div>
                  <div>
                    <FieldLabel>Net Salary Payable</FieldLabel>
                    <div className="min-h-[40px] flex items-center px-3 rounded-lg bg-slate-900 text-white font-num text-sm font-bold">
                      {formatINR(netPreview)}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <FieldLabel>Payment Method</FieldLabel>
                    <Select value={payMethod} onChange={(e) => setPayMethod(e.target.value)}>
                      {(settings.paymentMethods || ['Cash', 'UPI', 'Bank Transfer', 'Cheque']).map((m) => (
                        <option key={m} value={m}>{m}</option>
                      ))}
                    </Select>
                  </div>
                  <div>
                    <FieldLabel>Payment Status</FieldLabel>
                    <Select value={payStatus} onChange={(e) => setPayStatus(e.target.value as 'Paid' | 'Pending')}>
                      <option value="Paid">Paid</option>
                      <option value="Pending">Pending</option>
                    </Select>
                  </div>
                  <div>
                    <FieldLabel>Notes</FieldLabel>
                    <Input value={payNotes} onChange={(e) => setPayNotes(e.target.value)} />
                  </div>
                </div>
              </div>

              <div className="flex justify-end gap-2">
                <Button variant="secondary" onClick={() => setShowPayModal(false)}>Cancel</Button>
                <Button onClick={handleConfirmPayroll} disabled={submitting}>
                  {submitting ? 'Generating...' : 'Confirm & Save Payroll'}
                </Button>
              </div>
            </div>
          )}
        </div>
      </Modal>

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title={pendingDelete?.type === 'payroll' ? 'Remove Payroll Statement' : 'Remove Piecework Record'}
        message={pendingDelete ? `Remove ${pendingDelete.label} permanently?` : ''}
        confirmLabel="Remove"
        danger
        loading={submitting}
        onCancel={() => setPendingDelete(null)}
        onConfirm={handleConfirmDelete}
      />
    </div>
  );
}
