import React from 'react';

/**
 * Clean, minimalist centered loading view for tab switches and initial page fetches.
 */
export function MinimalLoader({
  label = 'Loading...',
  compact = false,
}: {
  label?: string;
  compact?: boolean;
}) {
  return (
    <div
      role="status"
      aria-live="polite"
      className={`w-full flex flex-col items-center justify-center gap-3 select-none animate-tab-enter ${
        compact ? 'py-12' : 'min-h-[52vh] py-16'
      }`}
    >
      <div className="relative w-9 h-9 flex items-center justify-center">
        <span className="absolute inset-0 rounded-full border-2 border-slate-200" />
        <span className="absolute inset-0 rounded-full border-2 border-transparent border-t-[#15803D] border-r-[#0F172A]/40 animate-spin" />
      </div>
      <p className="text-xs sm:text-sm font-medium text-slate-600 tracking-wide">{label}</p>
    </div>
  );
}

/**
 * Minimalist translucent overlay shown while edits/saves/deletes sync to Google Sheets
 * so the interface never feels frozen and prevents accidental repeat edits.
 */
export function UpdatingOverlay({
  visible,
  label = 'Updating...',
  sublabel = 'Syncing your changes',
}: {
  visible: boolean;
  label?: string;
  sublabel?: string;
}) {
  if (!visible) return null;
  return (
    <div
      role="status"
      aria-live="assertive"
      className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-900/20 backdrop-blur-[2px] animate-modal-backdrop"
    >
      <div className="bg-white border border-slate-200/90 shadow-xl rounded-2xl px-6 py-4 flex items-center gap-3.5 min-w-[210px] animate-modal-panel">
        <div className="relative w-7 h-7 shrink-0 flex items-center justify-center">
          <span className="absolute inset-0 rounded-full border-2 border-slate-200" />
          <span className="absolute inset-0 rounded-full border-2 border-transparent border-t-[#15803D] animate-spin" />
        </div>
        <div className="min-w-0">
          <p className="text-sm font-semibold text-[#0F172A] leading-tight">{label}</p>
          <p className="text-[11px] text-slate-500 mt-0.5 leading-tight">{sublabel}</p>
        </div>
      </div>
    </div>
  );
}
