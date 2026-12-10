import React, { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, ChevronUp, ChevronsUpDown, Search, X } from 'lucide-react';
import { clsx } from 'clsx';
import { twMerge } from 'tailwind-merge';

export interface ColumnDef<TData, TValue = unknown> {
  id?: string;
  header: string | (() => React.ReactNode);
  accessorKey?: keyof TData & string;
  enableSorting?: boolean;
  cell?: (ctx: {
    row: { original: TData; index: number };
    getValue: () => TValue;
  }) => React.ReactNode;
}

export function cn(...inputs: Array<string | undefined | null | false>) {
  return twMerge(clsx(inputs));
}

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger' | 'success';
  size?: 'sm' | 'md';
}

export function Button({
  variant = 'primary',
  size = 'md',
  className,
  ...props
}: ButtonProps) {
  const base =
    'inline-flex items-center justify-center gap-1.5 font-medium rounded-lg transition-all duration-150 ease-out active:scale-[0.97] whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900 disabled:opacity-50 disabled:cursor-not-allowed disabled:active:scale-100 cursor-pointer';
  const variants = {
    primary: 'bg-[#0F172A] text-white hover:bg-slate-800',
    secondary: 'bg-white text-slate-800 border border-slate-300 hover:bg-slate-50',
    ghost: 'text-slate-700 hover:bg-slate-100',
    danger: 'bg-red-600 text-white hover:bg-red-700',
    success: 'bg-[#15803D] text-white hover:bg-[#166534]',
  };
  const sizes = {
    sm: 'text-[11px] sm:text-xs px-2.5 sm:px-3 py-1.5 min-h-[32px] sm:min-h-[34px]',
    md: 'text-xs sm:text-sm px-3 sm:px-4 py-1.5 sm:py-2 min-h-[36px] sm:min-h-[38px]',
  };
  return <button className={cn(base, variants[variant], sizes[size], className)} {...props} />;
}

export function FieldLabel({ children, required }: { children: React.ReactNode; required?: boolean }) {
  return (
    <label className="block text-[11px] sm:text-xs font-medium text-slate-600 mb-1">
      {children}
      {required && <span className="text-red-600 ml-0.5">*</span>}
    </label>
  );
}

export function Input({ className, ...props }: React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      className={cn(
        'w-full min-h-[36px] sm:min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-[13px] sm:text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#15803D] focus:outline-none focus:ring-2 focus:ring-[#15803D]/15 disabled:bg-slate-100 disabled:text-slate-500',
        className
      )}
      {...props}
    />
  );
}

export function Select({ className, ...props }: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select
      className={cn(
        'w-full min-h-[36px] sm:min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-[13px] sm:text-sm text-slate-900 focus:border-[#15803D] focus:outline-none focus:ring-2 focus:ring-[#15803D]/15 disabled:bg-slate-100',
        className
      )}
      {...props}
    />
  );
}

export function Textarea({ className, ...props }: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <textarea
      className={cn(
        'w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-[13px] sm:text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#15803D] focus:outline-none focus:ring-2 focus:ring-[#15803D]/15',
        className
      )}
      {...props}
    />
  );
}

export function Panel({
  title,
  subtitle,
  action,
  children,
  className,
}: {
  title?: string;
  subtitle?: string;
  action?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section className={cn('bg-white border border-slate-200 rounded-xl overflow-hidden', className)}>
      {(title || action) && (
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 sm:gap-3 px-3 py-2.5 sm:px-5 sm:py-3.5 border-b border-slate-200">
          <div className="min-w-0">
            {title && <h3 className="text-sm sm:text-base font-semibold text-slate-900">{title}</h3>}
            {subtitle && <p className="text-[11px] sm:text-xs text-slate-500 mt-0.5 leading-snug">{subtitle}</p>}
          </div>
          {action && <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 shrink-0">{action}</div>}
        </div>
      )}
      <div className="p-3 sm:p-5">{children}</div>
    </section>
  );
}

export function Modal({
  open,
  onClose,
  title,
  subtitle,
  maxWidth = 'max-w-2xl',
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  maxWidth?: string;
  children: React.ReactNode;
}) {
  React.useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, onClose]);

  if (!open || typeof document === 'undefined') return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-900/50 backdrop-blur-[1.5px] p-3 sm:p-5 overflow-y-auto animate-modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className={cn(
          'w-full bg-white rounded-xl border border-slate-200 shadow-xl my-auto flex flex-col max-h-[88dvh] sm:max-h-[90vh] animate-modal-panel',
          maxWidth
        )}
      >
        <div className="flex items-start justify-between gap-3 px-4 py-3 sm:px-5 sm:py-4 border-b border-slate-200 shrink-0">
          <div className="min-w-0">
            <h3 className="text-sm sm:text-base font-semibold text-slate-900">{title}</h3>
            {subtitle && <p className="text-[11px] sm:text-xs text-slate-500 mt-0.5 leading-snug">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dialog"
            className="p-1.5 -mr-1 rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900 cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-4 sm:p-5 overflow-y-auto">{children}</div>
      </div>
    </div>,
    document.body
  );
}

export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = 'Confirm',
  danger = false,
  loading = false,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  danger?: boolean;
  loading?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <Modal open={open} onClose={onCancel} title={title} maxWidth="max-w-md">
      <p className="text-sm text-slate-600 leading-relaxed">{message}</p>
      <div className="flex justify-end gap-2 mt-6">
        <Button variant="secondary" onClick={onCancel} disabled={loading}>
          Cancel
        </Button>
        <Button variant={danger ? 'danger' : 'primary'} onClick={onConfirm} disabled={loading}>
          {loading ? 'Processing...' : confirmLabel}
        </Button>
      </div>
    </Modal>
  );
}

/**
 * High-density DataTable with client-side search, sorting, and pagination.
 */
export function DataTable<TData extends object>({
  data,
  columns,
  searchPlaceholder = 'Search records...',
  emptyTitle = 'No records found',
  emptyDescription = 'Records added to this module will appear here.',
  emptyAction,
  pageSize = 15,
  toolbarExtra,
}: {
  data: TData[];
  columns: ColumnDef<TData, any>[];
  searchPlaceholder?: string;
  emptyTitle?: string;
  emptyDescription?: string;
  emptyAction?: React.ReactNode;
  pageSize?: number;
  toolbarExtra?: React.ReactNode;
}) {
  const [sortCol, setSortCol] = useState<string>('');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [globalFilter, setGlobalFilter] = useState('');
  const [pageIndex, setPageIndex] = useState(0);

  const filteredData = useMemo(() => {
    const q = globalFilter.trim().toLowerCase();
    if (!q) return data;
    return data.filter((row) =>
      Object.values(row as Record<string, unknown>).some((v) =>
        v !== null && v !== undefined && String(v).toLowerCase().includes(q)
      )
    );
  }, [data, globalFilter]);

  const sortedData = useMemo(() => {
    if (!sortCol) return filteredData;
    const copy = [...filteredData];
    copy.sort((a, b) => {
      const av = (a as Record<string, unknown>)[sortCol];
      const bv = (b as Record<string, unknown>)[sortCol];
      const an = Number(av);
      const bn = Number(bv);
      let cmp = 0;
      if (av !== '' && bv !== '' && Number.isFinite(an) && Number.isFinite(bn)) {
        cmp = an - bn;
      } else {
        cmp = String(av ?? '').localeCompare(String(bv ?? ''), undefined, { numeric: true, sensitivity: 'base' });
      }
      return sortDir === 'asc' ? cmp : -cmp;
    });
    return copy;
  }, [filteredData, sortCol, sortDir]);

  const pageCount = Math.max(1, Math.ceil(sortedData.length / pageSize));
  const safePageIndex = Math.min(pageIndex, pageCount - 1);
  const pageRows = useMemo(
    () => sortedData.slice(safePageIndex * pageSize, (safePageIndex + 1) * pageSize),
    [sortedData, safePageIndex, pageSize]
  );

  const toggleSort = (accessorKey?: string) => {
    if (!accessorKey) return;
    if (sortCol !== accessorKey) {
      setSortCol(accessorKey);
      setSortDir('asc');
    } else if (sortDir === 'asc') {
      setSortDir('desc');
    } else {
      setSortCol('');
    }
    setPageIndex(0);
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
        <div className="relative w-full sm:w-72">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={globalFilter}
            onChange={(e) => {
              setGlobalFilter(e.target.value);
              setPageIndex(0);
            }}
            placeholder={searchPlaceholder}
            className="w-full min-h-[34px] sm:min-h-[36px] pl-9 pr-3 py-1 text-xs sm:text-sm border border-slate-300 rounded-lg bg-white text-slate-900 placeholder:text-slate-400 focus:border-[#15803D] focus:outline-none focus:ring-2 focus:ring-[#15803D]/15"
          />
        </div>
        {toolbarExtra && <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 w-full sm:w-auto">{toolbarExtra}</div>}
      </div>

      {pageRows.length === 0 ? (
        <div className="border border-dashed border-slate-300 rounded-lg py-8 px-4 text-center bg-slate-50/50">
          <p className="text-xs sm:text-sm font-semibold text-slate-800">{emptyTitle}</p>
          <p className="text-[11px] sm:text-xs text-slate-500 mt-1 max-w-md mx-auto">{emptyDescription}</p>
          {emptyAction && <div className="mt-3">{emptyAction}</div>}
        </div>
      ) : (
        <>
          <div className="-mx-3 px-3 sm:mx-0 sm:px-0 overflow-x-auto">
            <div className="inline-block min-w-full align-middle border border-slate-200 rounded-lg overflow-hidden">
              <table className="w-full text-left border-collapse text-xs sm:text-sm">
                <thead className="bg-slate-50 border-b border-slate-200">
                  <tr>
                    {columns.map((col, idx) => {
                      const key = col.id || col.accessorKey || String(idx);
                      const canSort = Boolean(col.accessorKey) && col.enableSorting !== false;
                      const sorted = sortCol === col.accessorKey ? sortDir : false;
                      return (
                        <th
                          key={key}
                          onClick={canSort ? () => toggleSort(col.accessorKey) : undefined}
                          className={cn(
                            'px-2 sm:px-3.5 py-2 text-[11px] sm:text-xs font-semibold text-slate-600 whitespace-nowrap select-none',
                            canSort && 'cursor-pointer hover:text-slate-900'
                          )}
                        >
                          <div className="inline-flex items-center gap-1">
                            {typeof col.header === 'function' ? col.header() : col.header}
                            {canSort &&
                              (sorted === 'asc' ? (
                                <ChevronUp className="w-3 h-3" />
                              ) : sorted === 'desc' ? (
                                <ChevronDown className="w-3 h-3" />
                              ) : (
                                <ChevronsUpDown className="w-3 h-3 text-slate-400" />
                              ))}
                          </div>
                        </th>
                      );
                    })}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 bg-white">
                  {pageRows.map((rowData, rIdx) => (
                    <tr key={String((rowData as Record<string, unknown>).id || rIdx)} className="hover:bg-slate-50/80 transition-colors">
                      {columns.map((col, cIdx) => {
                        const key = col.id || col.accessorKey || String(cIdx);
                        const rawVal = col.accessorKey
                          ? (rowData as Record<string, unknown>)[col.accessorKey]
                          : undefined;
                        return (
                          <td key={key} className="px-2 sm:px-3.5 py-2 text-slate-800 align-middle">
                            {col.cell
                              ? col.cell({
                                  row: { original: rowData, index: safePageIndex * pageSize + rIdx },
                                  getValue: () => rawVal,
                                })
                              : rawVal !== null && rawVal !== undefined
                              ? String(rawVal)
                              : '—'}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {pageCount > 1 && (
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 pt-1">
              <span className="tabular-nums">
                Showing {pageRows.length} of {sortedData.length} · Page {safePageIndex + 1}/{pageCount}
              </span>
              <div className="flex items-center gap-1.5">
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => setPageIndex((p) => Math.max(0, p - 1))}
                  disabled={safePageIndex <= 0}
                >
                  Previous
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => setPageIndex((p) => Math.min(pageCount - 1, p + 1))}
                  disabled={safePageIndex >= pageCount - 1}
                >
                  Next
                </Button>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}

/**
 * Clean unboxed semantic status text (no pill clutter, explicit text label + subtle color).
 */
export function StatusText({
  label,
  tone = 'neutral',
}: {
  label: string;
  tone?: 'neutral' | 'success' | 'warning' | 'danger' | 'info';
}) {
  const tones = {
    neutral: 'text-slate-700',
    success: 'text-[#15803D]',
    warning: 'text-amber-700',
    danger: 'text-red-700',
    info: 'text-slate-800',
  };
  return <span className={cn('text-xs font-semibold whitespace-nowrap', tones[tone])}>{label}</span>;
}

