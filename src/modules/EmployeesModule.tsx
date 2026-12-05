import React, { useEffect, useState } from 'react';
import { ColumnDef } from '../components/ui/Primitives';
import { Plus, Wallet, Pencil, Trash2 } from 'lucide-react';
import { apiRequest } from '../lib/api';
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

export function EmployeesModule({
  user,
  settings,
  onNotify,
}: {
  user: AuthUser;
  settings: BusinessSettings;
  onNotify: (msg: string, tone?: 'info' | 'error') => void;
}) {
  const [employees, setEmployees] = useState<Array<Record<string, string>>>([]);
  const [showModal, setShowModal] = useState(false);
  const [editingId, setEditingId] = useState('');
  const [form, setForm] = useState({
    name: '',
    mobile: '',
    address: '',
    joining_date: todayISO(),
    work_type: 'Fabrication Technician',
    payment_type: 'Daily Wages' as 'Fixed Salary' | 'Daily Wages' | 'Piecework',
    assigned_rate: '',
    payroll_frequency: 'Monthly' as 'Daily' | 'Weekly' | 'Monthly' | 'Custom',
    active: true,
    notes: '',
  });

  const [advEmployee, setAdvEmployee] = useState<Record<string, string> | null>(null);
  const [advForm, setAdvForm] = useState({
    amount: '',
    payment_date: todayISO(),
    payment_method: 'Cash',
    notes: '',
  });
  const [pendingDelete, setPendingDelete] = useState<Record<string, string> | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const loadEmployees = async () => {
    try {
      const res = await apiRequest<{ employees: Array<Record<string, string>> }>('/api/employees');
      setEmployees(res.employees);
    } catch (err) {
      onNotify((err as Error).message, 'error');
    }
  };

  useEffect(() => {
    loadEmployees();
  }, []);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      if (editingId) {
        await apiRequest(`/api/employees/${editingId}`, {
          method: 'PUT',
          body: { ...form, assigned_rate: Number(form.assigned_rate) },
        });
        onNotify('Employee updated (rate change history preserved).');
      } else {
        await apiRequest('/api/employees', {
          method: 'POST',
          body: { ...form, assigned_rate: Number(form.assigned_rate) },
        });
        onNotify('Employee added.');
      }
      setShowModal(false);
      setEditingId('');
      await loadEmployees();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRecordAdvance = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!advEmployee) return;
    setSubmitting(true);
    try {
      await apiRequest(`/api/employees/${advEmployee.id}/advance`, {
        method: 'POST',
        body: { ...advForm, amount: Number(advForm.amount) },
      });
      setAdvEmployee(null);
      setAdvForm({ amount: '', payment_date: todayISO(), payment_method: 'Cash', notes: '' });
      onNotify('Salary advance recorded separately. It will only be deducted from payroll when manually approved.');
      await loadEmployees();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmDeleteEmployee = async () => {
    if (!pendingDelete) return;
    setSubmitting(true);
    try {
      await apiRequest(`/api/employees/${pendingDelete.id}`, { method: 'DELETE' });
      onNotify(`Removed employee ${pendingDelete.name}.`);
      setPendingDelete(null);
      await loadEmployees();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const cols: ColumnDef<Record<string, string>>[] = [
    { accessorKey: 'employee_code', header: 'ID', cell: ({ row }) => <span className="font-num font-semibold text-xs">{row.original.employee_code}</span> },
    {
      accessorKey: 'name',
      header: 'Employee',
      cell: ({ row }) => (
        <div>
          <p className="font-medium text-slate-900">{row.original.name}</p>
          <p className="text-xs text-slate-500 font-num">{row.original.mobile} · Joined {formatDateDDMMYYYY(row.original.joining_date)}</p>
        </div>
      ),
    },
    { accessorKey: 'work_type', header: 'Work Type' },
    {
      accessorKey: 'payment_type',
      header: 'Payment Mode & Rate',
      cell: ({ row }) => {
        const pt = row.original.payment_type;
        const unit = pt === 'Fixed Salary' ? '/month' : pt === 'Daily Wages' ? '/day' : '/sq.ft.';
        return (
          <div>
            <p className="text-xs font-medium text-slate-800">{pt} ({row.original.payroll_frequency})</p>
            <p className="text-xs font-num font-semibold text-slate-900">{formatINR(row.original.assigned_rate)} {unit}</p>
          </div>
        );
      },
    },
    {
      accessorKey: 'advance_balance',
      header: 'Outstanding Advance',
      cell: ({ row }) => {
        const adv = Number(row.original.advance_balance || 0);
        return (
          <span className={`font-num text-xs font-semibold ${adv > 0 ? 'text-amber-700' : 'text-slate-400'}`}>
            {formatINR(adv)}
          </span>
        );
      },
    },
    {
      accessorKey: 'active',
      header: 'Status',
      cell: ({ row }) => (
        <StatusText label={row.original.active !== 'false' ? 'Active' : 'Inactive'} tone={row.original.active !== 'false' ? 'success' : 'neutral'} />
      ),
    },
    {
      id: 'actions',
      header: 'Actions',
      cell: ({ row }) =>
        user.role === 'OWNER' ? (
          <div className="flex items-center gap-1.5">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                const r = row.original;
                setEditingId(r.id);
                setForm({
                  name: r.name,
                  mobile: r.mobile,
                  address: r.address,
                  joining_date: r.joining_date,
                  work_type: r.work_type,
                  payment_type: r.payment_type as 'Fixed Salary' | 'Daily Wages' | 'Piecework',
                  assigned_rate: r.assigned_rate,
                  payroll_frequency: (r.payroll_frequency || 'Monthly') as 'Daily' | 'Weekly' | 'Monthly' | 'Custom',
                  active: r.active !== 'false',
                  notes: r.notes || '',
                });
                setShowModal(true);
              }}
            >
              <Pencil className="w-3.5 h-3.5" />
              Edit
            </Button>
            <Button size="sm" variant="secondary" onClick={() => setAdvEmployee(row.original)}>
              <Wallet className="w-3.5 h-3.5" />
              Advance
            </Button>
            <button
              type="button"
              onClick={() => setPendingDelete(row.original)}
              className="p-1.5 text-red-600 hover:bg-red-50 rounded cursor-pointer"
              title="Remove employee"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        ) : (
          <span className="text-xs text-slate-400">Owner only</span>
        ),
    },
  ];

  return (
    <div className="space-y-5">
      <Panel
        title="Employee Directory"
        subtitle="Supports Fixed Salary, Daily Wages, and Piecework (₹ per Sq.Ft.) with historical rate tracking and separate salary advances."
        action={
          user.role === 'OWNER' && (
            <Button
              size="sm"
              onClick={() => {
                setEditingId('');
                setForm({
                  name: '',
                  mobile: '',
                  address: '',
                  joining_date: todayISO(),
                  work_type: 'Fabrication Technician',
                  payment_type: 'Daily Wages',
                  assigned_rate: '',
                  payroll_frequency: 'Monthly',
                  active: true,
                  notes: '',
                });
                setShowModal(true);
              }}
            >
              <Plus className="w-3.5 h-3.5" />
              Add Employee
            </Button>
          )
        }
      >
        <DataTable
          data={employees}
          columns={cols}
          searchPlaceholder="Search employee name, ID, work type..."
          emptyTitle="No employees registered"
          emptyDescription="Add fixed-salary, daily-wage, or piecework employees to track daily attendance, sq.ft. output, advances, and payroll."
        />
      </Panel>

      <Modal open={showModal} onClose={() => setShowModal(false)} title={editingId ? 'Edit Employee' : 'Add New Employee'}>
        <form onSubmit={handleSave} className="space-y-3.5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <FieldLabel required>Full Name</FieldLabel>
              <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
            </div>
            <div>
              <FieldLabel required>Mobile Number</FieldLabel>
              <Input value={form.mobile} onChange={(e) => setForm({ ...form, mobile: e.target.value })} required />
            </div>
            <div>
              <FieldLabel required>Work Type / Role</FieldLabel>
              <Input value={form.work_type} onChange={(e) => setForm({ ...form, work_type: e.target.value })} placeholder="Fabricator / Installer / Helper / Operator" required />
            </div>
            <div>
              <FieldLabel>Joining Date</FieldLabel>
              <Input type="date" value={form.joining_date} onChange={(e) => setForm({ ...form, joining_date: e.target.value })} />
            </div>
            <div>
              <FieldLabel required>Payment Type</FieldLabel>
              <Select value={form.payment_type} onChange={(e) => setForm({ ...form, payment_type: e.target.value as 'Fixed Salary' | 'Daily Wages' | 'Piecework' })}>
                <option value="Fixed Salary">Fixed Salary (Monthly)</option>
                <option value="Daily Wages">Daily Wages (Per Day)</option>
                <option value="Piecework">Piecework (₹ Per Sq.Ft.)</option>
              </Select>
            </div>
            <div>
              <FieldLabel required>
                Assigned Rate (₹ {form.payment_type === 'Fixed Salary' ? '/ month' : form.payment_type === 'Daily Wages' ? '/ day' : '/ sq.ft.'})
              </FieldLabel>
              <Input type="number" step="0.01" min="0" value={form.assigned_rate} onChange={(e) => setForm({ ...form, assigned_rate: e.target.value })} required />
            </div>
            <div>
              <FieldLabel>Payroll Frequency</FieldLabel>
              <Select value={form.payroll_frequency} onChange={(e) => setForm({ ...form, payroll_frequency: e.target.value as 'Daily' | 'Weekly' | 'Monthly' | 'Custom' })}>
                <option value="Daily">Daily</option>
                <option value="Weekly">Weekly</option>
                <option value="Monthly">Monthly</option>
                <option value="Custom">Custom Period</option>
              </Select>
            </div>
            <div>
              <FieldLabel>Address</FieldLabel>
              <Input value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} />
            </div>
          </div>
          <div>
            <FieldLabel>Notes</FieldLabel>
            <Input value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setShowModal(false)}>Cancel</Button>
            <Button type="submit" disabled={submitting}>{submitting ? 'Saving...' : 'Save Employee'}</Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(advEmployee)}
        onClose={() => setAdvEmployee(null)}
        title={`Give Salary Advance · ${advEmployee?.name || ''}`}
        subtitle={`Current Outstanding Advance: ${formatINR(advEmployee?.advance_balance || 0)} · Advances are never auto-deducted without approval.`}
        maxWidth="max-w-md"
      >
        <form onSubmit={handleRecordAdvance} className="space-y-3.5">
          <div>
            <FieldLabel required>Advance Amount (₹)</FieldLabel>
            <Input type="number" step="1" min="1" value={advForm.amount} onChange={(e) => setAdvForm({ ...advForm, amount: e.target.value })} required />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <FieldLabel required>Date</FieldLabel>
              <Input type="date" value={advForm.payment_date} onChange={(e) => setAdvForm({ ...advForm, payment_date: e.target.value })} required />
            </div>
            <div>
              <FieldLabel required>Payment Method</FieldLabel>
              <Select value={advForm.payment_method} onChange={(e) => setAdvForm({ ...advForm, payment_method: e.target.value })}>
                {(settings.paymentMethods || ['Cash', 'UPI', 'Bank Transfer', 'Cheque']).map((m) => (
                  <option key={m} value={m}>{m}</option>
                ))}
              </Select>
            </div>
          </div>
          <div>
            <FieldLabel>Notes</FieldLabel>
            <Input value={advForm.notes} onChange={(e) => setAdvForm({ ...advForm, notes: e.target.value })} />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setAdvEmployee(null)}>Cancel</Button>
            <Button type="submit" disabled={submitting}>{submitting ? 'Saving...' : 'Record Advance'}</Button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title="Remove Employee"
        message={pendingDelete ? `Remove employee "${pendingDelete.name}" (${pendingDelete.employee_code})?` : ''}
        confirmLabel="Remove"
        danger
        loading={submitting}
        onCancel={() => setPendingDelete(null)}
        onConfirm={handleConfirmDeleteEmployee}
      />
    </div>
  );
}
