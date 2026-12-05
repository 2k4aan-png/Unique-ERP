import React, { useEffect, useMemo, useState } from 'react';
import { Plus, Trash2, CheckCircle2, PackageCheck, Search, Pencil } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { formatDateDDMMYYYY, formatINR, todayISO, WASTAGE_REASONS } from '../../shared/types';
import {
  Button,
  ConfirmDialog,
  FieldLabel,
  Input,
  Modal,
  Panel,
  Select,
  StatusText,
} from '../components/ui/Primitives';

const COMPLETED_STAGES = new Set([
  'Completed',
  'Installation Completed',
  'Final Bill Generated',
  'Partially Paid',
  'Fully Paid',
]);

interface MaterialLineDraft {
  id: string;
  inventory_id: string;
  used_qty: string;
  wasted_qty: string;
  wastage_reason: string;
  notes: string;
}

function createEmptyLine(): MaterialLineDraft {
  return {
    id: `line_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    inventory_id: '',
    used_qty: '',
    wasted_qty: '0',
    wastage_reason: 'Cutting',
    notes: '',
  };
}

export function MaterialUsageWastageModule({
  onNotify,
}: {
  onNotify: (msg: string, tone?: 'info' | 'error') => void;
}) {
  const [projects, setProjects] = useState<Array<Record<string, string>>>([]);
  const [usageLogs, setUsageLogs] = useState<Array<Record<string, string>>>([]);
  const [wastageLogs, setWastageLogs] = useState<Array<Record<string, string>>>([]);
  const [inventory, setInventory] = useState<Array<Record<string, string>>>([]);
  const [loading, setLoading] = useState(true);

  const [search, setSearch] = useState('');
  const [showAllProjects, setShowAllProjects] = useState(false);

  // Modal state for logging materials on a completed project
  const [activeProject, setActiveProject] = useState<Record<string, string> | null>(null);
  const [usageDate, setUsageDate] = useState(todayISO());
  const [lines, setLines] = useState<MaterialLineDraft[]>([createEmptyLine()]);
  const [submitting, setSubmitting] = useState(false);

  // Modal state for editing an existing material usage / wastage entry
  const [editingUsage, setEditingUsage] = useState<Record<string, string> | null>(null);
  const [editForm, setEditForm] = useState({
    usage_date: todayISO(),
    consumed_qty: '',
    wasted_qty: '0',
    wastage_reason: 'Cutting',
    notes: '',
  });
  const [pendingDelete, setPendingDelete] = useState<Record<string, string> | null>(null);

  const loadAll = async () => {
    setLoading(true);
    try {
      const [opRes, pRes, iRes] = await Promise.all([
        apiRequest<{
          usage: Array<Record<string, string>>;
          wastage: Array<Record<string, string>>;
        }>('/api/material-operations'),
        apiRequest<{ projects: Array<Record<string, string>> }>('/api/projects'),
        apiRequest<{ items: Array<Record<string, string>> }>('/api/inventory'),
      ]);
      setUsageLogs(opRes.usage || []);
      setWastageLogs(opRes.wastage || []);
      setProjects(pRes.projects || []);
      setInventory((iRes.items || []).filter((i) => i.active !== 'false'));
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAll();
  }, []);

  const completedProjects = useMemo(
    () => projects.filter((p) => COMPLETED_STAGES.has(p.stage)),
    [projects]
  );

  const displayedProjects = useMemo(() => {
    const base = showAllProjects ? projects : completedProjects;
    const q = search.trim().toLowerCase();
    if (!q) return base;
    return base.filter((p) =>
      [p.project_ref, p.customer_name, p.title, p.area, p.site_address, p.stage]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q))
    );
  }, [projects, completedProjects, showAllProjects, search]);

  const usageByProject = useMemo(() => {
    const map = new Map<string, Array<Record<string, string>>>();
    for (const u of usageLogs) {
      if (!u.project_id) continue;
      const list = map.get(u.project_id) || [];
      list.push(u);
      map.set(u.project_id, list);
    }
    return map;
  }, [usageLogs]);

  const wastageCostByProject = useMemo(() => {
    const map = new Map<string, number>();
    for (const w of wastageLogs) {
      if (!w.project_id) continue;
      map.set(w.project_id, (map.get(w.project_id) || 0) + (Number(w.estimated_cost) || 0));
    }
    return map;
  }, [wastageLogs]);

  const openLogModal = (project: Record<string, string>) => {
    setActiveProject(project);
    setUsageDate(todayISO());
    setLines([createEmptyLine()]);
  };

  const updateLine = (id: string, patch: Partial<MaterialLineDraft>) => {
    setLines((prev) => prev.map((l) => (l.id === id ? { ...l, ...patch } : l)));
  };

  const handleSaveMaterials = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeProject) return;

    const validItems = lines
      .filter((l) => l.inventory_id && (Number(l.used_qty || 0) > 0 || Number(l.wasted_qty || 0) > 0))
      .map((l) => ({
        inventory_id: l.inventory_id,
        used_qty: Number(l.used_qty || 0),
        wasted_qty: Number(l.wasted_qty || 0),
        wastage_reason: l.wastage_reason || 'Cutting',
        notes: l.notes,
      }));

    if (validItems.length === 0) {
      onNotify('Select at least one material and enter a used or wasted quantity.', 'error');
      return;
    }

    setSubmitting(true);
    try {
      await apiRequest('/api/completed-project-materials', {
        method: 'POST',
        body: {
          project_id: activeProject.id,
          usage_date: usageDate,
          items: validItems,
        },
      });
      setActiveProject(null);
      onNotify(`Saved ${validItems.length} material entry(s) for ${activeProject.project_ref}.`);
      await loadAll();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const openEditUsage = (u: Record<string, string>) => {
    const linkedWastage = wastageLogs.find(
      (w) =>
        w.project_id === u.project_id &&
        w.inventory_id === u.inventory_id &&
        w.wastage_date === u.usage_date
    );
    setEditingUsage(u);
    setEditForm({
      usage_date: u.usage_date || todayISO(),
      consumed_qty: u.consumed_qty || '0',
      wasted_qty: u.wasted_qty || '0',
      wastage_reason: linkedWastage?.reason || 'Cutting',
      notes: u.notes || '',
    });
  };

  const handleUpdateUsage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingUsage) return;
    setSubmitting(true);
    try {
      await apiRequest(`/api/material-usage/${editingUsage.id}`, {
        method: 'PUT',
        body: {
          usage_date: editForm.usage_date,
          consumed_qty: Number(editForm.consumed_qty || 0),
          wasted_qty: Number(editForm.wasted_qty || 0),
          wastage_reason: editForm.wastage_reason,
          notes: editForm.notes,
        },
      });
      setEditingUsage(null);
      onNotify(`Updated material usage & wastage for ${editingUsage.item_name}. Stock adjusted.`);
      await loadAll();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const confirmDeleteUsage = async () => {
    if (!pendingDelete) return;
    setSubmitting(true);
    try {
      await apiRequest(`/api/material-usage/${pendingDelete.id}`, { method: 'DELETE' });
      onNotify(`Removed ${pendingDelete.item_name} entry and restored inventory stock.`);
      setPendingDelete(null);
      await loadAll();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-4 sm:space-y-5">
      {/* Header Controls: Search + Completed vs All filter */}
      <div className="bg-white border border-slate-200 rounded-xl p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search completed projects by client, ref, or title..."
            className="pl-9"
          />
        </div>
        <div className="inline-flex p-1 bg-slate-100 rounded-lg self-start sm:self-auto">
          <button
            type="button"
            onClick={() => setShowAllProjects(false)}
            className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer transition-colors ${
              !showAllProjects ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Completed Projects ({completedProjects.length})
          </button>
          <button
            type="button"
            onClick={() => setShowAllProjects(true)}
            className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer transition-colors ${
              showAllProjects ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            All Projects ({projects.length})
          </button>
        </div>
      </div>

      {/* Completed Projects List */}
      <Panel
        title={showAllProjects ? 'All Client Projects — Material Logging' : 'Completed Projects — Log Used & Wasted Materials'}
        subtitle="Once a client's project is completed, log the actual materials used and any wastage here. Inventory stock updates automatically in Google Sheets."
      >
        {loading ? (
          <div className="space-y-3">
            {[1, 2].map((i) => (
              <div key={i} className="h-24 rounded-lg bg-slate-100 animate-pulse" />
            ))}
          </div>
        ) : displayedProjects.length === 0 ? (
          <div className="py-10 text-center space-y-2">
            <PackageCheck className="w-8 h-8 text-slate-300 mx-auto" />
            <p className="text-sm font-semibold text-slate-800">
              {showAllProjects ? 'No projects found' : 'No completed projects yet'}
            </p>
            <p className="text-xs text-slate-500 max-w-md mx-auto">
              {showAllProjects
                ? 'Add a project in Clients & Projects first to log used materials.'
                : 'Mark a project as Completed, Installation Completed, or Paid in Clients & Projects and it will appear here ready for material logging.'}
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            {displayedProjects.map((proj) => {
              const pUsage = usageByProject.get(proj.id) || [];
              const totalUsedEntries = pUsage.length;
              const totalWastedQty = pUsage.reduce((s, u) => s + (Number(u.wasted_qty) || 0), 0);
              const wastageCost = wastageCostByProject.get(proj.id) || 0;

              return (
                <div
                  key={proj.id}
                  className="border border-slate-200 rounded-xl p-4 bg-slate-50/50 space-y-3"
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-num text-xs font-bold text-slate-900 bg-white border border-slate-200 px-2 py-0.5 rounded">
                          {proj.project_ref}
                        </span>
                        <h3 className="text-sm font-bold text-slate-900 truncate">
                          {proj.customer_name} — {proj.title}
                        </h3>
                        <StatusText
                          label={proj.stage}
                          tone={COMPLETED_STAGES.has(proj.stage) ? 'success' : 'info'}
                        />
                      </div>
                      <p className="text-xs text-slate-500 mt-1">
                        {proj.site_address || proj.area || 'Bengaluru'} ·{' '}
                        {totalUsedEntries > 0 ? (
                          <span className="text-slate-700 font-medium">
                            {totalUsedEntries} material entry(s) logged
                            {totalWastedQty > 0 ? ` · Wastage cost ${formatINR(wastageCost)}` : ''}
                          </span>
                        ) : (
                          <span className="text-amber-700 font-medium">Materials not logged yet</span>
                        )}
                      </p>
                    </div>

                    <Button size="sm" onClick={() => openLogModal(proj)} className="w-full sm:w-auto shrink-0">
                      <Plus className="w-3.5 h-3.5" />
                      Log Used Materials
                    </Button>
                  </div>

                  {/* Logged Materials Table for this Completed Project */}
                  {pUsage.length > 0 && (
                    <div className="overflow-x-auto border border-slate-200 rounded-lg bg-white">
                      <table className="w-full text-left text-xs border-collapse">
                        <thead className="bg-slate-100/80 border-b border-slate-200 text-slate-600">
                          <tr>
                            <th className="px-3 py-2 font-semibold">Date</th>
                            <th className="px-3 py-2 font-semibold">Material</th>
                            <th className="px-3 py-2 font-semibold text-right">Used Qty</th>
                            <th className="px-3 py-2 font-semibold text-right">Wasted Qty</th>
                            <th className="px-3 py-2 font-semibold">Notes</th>
                            <th className="px-3 py-2 font-semibold text-center">Actions</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {pUsage.map((u) => (
                            <tr key={u.id}>
                              <td className="px-3 py-2 font-num text-slate-600 whitespace-nowrap">
                                {formatDateDDMMYYYY(u.usage_date)}
                              </td>
                              <td className="px-3 py-2 font-medium text-slate-900">{u.item_name}</td>
                              <td className="px-3 py-2 font-num text-right font-semibold text-slate-900">
                                {u.consumed_qty} {u.unit}
                              </td>
                              <td className="px-3 py-2 font-num text-right">
                                {Number(u.wasted_qty || 0) > 0 ? (
                                  <span className="font-semibold text-red-700">
                                    {u.wasted_qty} {u.unit}
                                  </span>
                                ) : (
                                  <span className="text-slate-400">0</span>
                                )}
                              </td>
                              <td className="px-3 py-2 text-slate-500">{u.notes || '—'}</td>
                              <td className="px-3 py-2 text-center whitespace-nowrap">
                                <div className="inline-flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() => openEditUsage(u)}
                                    className="p-1 text-slate-600 hover:bg-slate-100 rounded cursor-pointer"
                                    title="Edit used & wasted quantity"
                                  >
                                    <Pencil className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setPendingDelete(u)}
                                    className="p-1 text-red-600 hover:bg-red-50 rounded cursor-pointer"
                                    title="Remove entry & restore stock"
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
                </div>
              );
            })}
          </div>
        )}
      </Panel>

      {/* Log Used & Wasted Materials Modal */}
      <Modal
        open={Boolean(activeProject)}
        onClose={() => setActiveProject(null)}
        title={`Log Used Materials · ${activeProject?.project_ref || ''}`}
        subtitle={`${activeProject?.customer_name || ''} — ${activeProject?.title || ''}`}
        maxWidth="max-w-2xl"
      >
        <form onSubmit={handleSaveMaterials} className="space-y-4">
          <div className="max-w-xs">
            <FieldLabel required>Completion / Usage Date</FieldLabel>
            <Input
              type="date"
              value={usageDate}
              onChange={(e) => setUsageDate(e.target.value)}
              required
            />
          </div>

          {inventory.length === 0 ? (
            <div className="p-4 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900">
              No materials found in Inventory Master. Add your aluminium sections, uPVC profiles, glass, or hardware in <strong>Inventory &amp; Rates</strong> first.
            </div>
          ) : (
            <div className="space-y-3">
              {lines.map((line, idx) => (
                <div
                  key={line.id}
                  className="p-3.5 rounded-lg border border-slate-200 bg-slate-50/70 space-y-3"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-700">Material #{idx + 1}</span>
                    {lines.length > 1 && (
                      <button
                        type="button"
                        onClick={() => setLines((prev) => prev.filter((l) => l.id !== line.id))}
                        className="text-xs text-red-600 hover:underline inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Remove
                      </button>
                    )}
                  </div>

                  <div>
                    <FieldLabel required>Select Material</FieldLabel>
                    <Select
                      value={line.inventory_id}
                      onChange={(e) => updateLine(line.id, { inventory_id: e.target.value })}
                      required
                    >
                      <option value="">-- Choose Material from Inventory --</option>
                      {inventory.map((i) => (
                        <option key={i.id} value={i.id}>
                          {i.item_code} · {i.item_name} (Stock: {i.available_stock} {i.unit})
                        </option>
                      ))}
                    </Select>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                    <div>
                      <FieldLabel required>Used Qty</FieldLabel>
                      <Input
                        type="number"
                        step="any"
                        min="0"
                        value={line.used_qty}
                        onChange={(e) => updateLine(line.id, { used_qty: e.target.value })}
                        placeholder="0"
                        required
                      />
                    </div>
                    <div>
                      <FieldLabel>Wasted Qty (Optional)</FieldLabel>
                      <Input
                        type="number"
                        step="any"
                        min="0"
                        value={line.wasted_qty}
                        onChange={(e) => updateLine(line.id, { wasted_qty: e.target.value })}
                        placeholder="0"
                      />
                    </div>
                    {Number(line.wasted_qty || 0) > 0 && (
                      <div className="col-span-2 sm:col-span-1">
                        <FieldLabel>Wastage Reason</FieldLabel>
                        <Select
                          value={line.wastage_reason}
                          onChange={(e) => updateLine(line.id, { wastage_reason: e.target.value })}
                        >
                          {WASTAGE_REASONS.map((r) => (
                            <option key={r} value={r}>
                              {r}
                            </option>
                          ))}
                        </Select>
                      </div>
                    )}
                  </div>

                  <div>
                    <FieldLabel>Notes (Optional)</FieldLabel>
                    <Input
                      value={line.notes}
                      onChange={(e) => updateLine(line.id, { notes: e.target.value })}
                      placeholder="Optional remarks"
                    />
                  </div>
                </div>
              ))}

              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => setLines((prev) => [...prev, createEmptyLine()])}
              >
                <Plus className="w-3.5 h-3.5" />
                Add Another Material
              </Button>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
            <Button type="button" variant="secondary" onClick={() => setActiveProject(null)}>
              Cancel
            </Button>
            <Button type="submit" disabled={submitting || inventory.length === 0}>
              <CheckCircle2 className="w-4 h-4" />
              {submitting ? 'Saving...' : 'Save Material Usage'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Edit Material Usage & Wastage Modal */}
      <Modal
        open={Boolean(editingUsage)}
        onClose={() => setEditingUsage(null)}
        title={`Edit Material Entry · ${editingUsage?.item_name || ''}`}
        subtitle="Updating used or wasted quantities automatically adjusts inventory stock and wastage cost."
        maxWidth="max-w-md"
      >
        <form onSubmit={handleUpdateUsage} className="space-y-4">
          <div>
            <FieldLabel required>Usage Date</FieldLabel>
            <Input
              type="date"
              value={editForm.usage_date}
              onChange={(e) => setEditForm({ ...editForm, usage_date: e.target.value })}
              required
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <FieldLabel required>Used Qty ({editingUsage?.unit || ''})</FieldLabel>
              <Input
                type="number"
                step="any"
                min="0"
                value={editForm.consumed_qty}
                onChange={(e) => setEditForm({ ...editForm, consumed_qty: e.target.value })}
                required
              />
            </div>
            <div>
              <FieldLabel>Wasted Qty ({editingUsage?.unit || ''})</FieldLabel>
              <Input
                type="number"
                step="any"
                min="0"
                value={editForm.wasted_qty}
                onChange={(e) => setEditForm({ ...editForm, wasted_qty: e.target.value })}
              />
            </div>
          </div>
          {Number(editForm.wasted_qty || 0) > 0 && (
            <div>
              <FieldLabel>Wastage Reason</FieldLabel>
              <Select
                value={editForm.wastage_reason}
                onChange={(e) => setEditForm({ ...editForm, wastage_reason: e.target.value })}
              >
                {WASTAGE_REASONS.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </Select>
            </div>
          )}
          <div>
            <FieldLabel>Notes</FieldLabel>
            <Input
              value={editForm.notes}
              onChange={(e) => setEditForm({ ...editForm, notes: e.target.value })}
              placeholder="Optional remarks"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
            <Button type="button" variant="secondary" onClick={() => setEditingUsage(null)}>
              Cancel
            </Button>
            <Button type="submit" disabled={submitting}>
              {submitting ? 'Saving...' : 'Save Changes'}
            </Button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title="Remove Material Entry"
        message={
          pendingDelete
            ? `Remove ${pendingDelete.item_name} (${pendingDelete.consumed_qty} used / ${pendingDelete.wasted_qty || 0} wasted)? Inventory stock will be restored automatically.`
            : ''
        }
        confirmLabel="Remove"
        danger
        loading={submitting}
        onCancel={() => setPendingDelete(null)}
        onConfirm={confirmDeleteUsage}
      />
    </div>
  );
}
