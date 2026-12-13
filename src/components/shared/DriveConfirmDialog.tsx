import React, { useEffect } from 'react';
import { AlertTriangle, FileEdit, Loader2, Trash2, X } from 'lucide-react';

export interface DriveConfirmRequest {
  title: string;
  description: string;
  affectedItems: Array<{ name: string; detail?: string }>;
  confirmLabel: string;
  tone: 'danger' | 'update';
  onConfirm: () => Promise<void> | void;
}

interface DriveConfirmDialogProps {
  request: DriveConfirmRequest | null;
  busy?: boolean;
  onCancel: () => void;
  onProceed: () => void;
}

export function DriveConfirmDialog({
  request,
  busy = false,
  onCancel,
  onProceed,
}: DriveConfirmDialogProps) {
  useEffect(() => {
    if (!request) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) {
        onCancel();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [request, busy, onCancel]);

  if (!request) return null;

  const isDanger = request.tone === 'danger';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !busy) {
          onCancel();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="drive-confirm-title"
        className="w-full max-w-md rounded-lg border border-[#242A35] bg-[#12151B] shadow-2xl overflow-hidden"
      >
        <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-[#242A35] bg-[#181C24]">
          <div className="flex items-center gap-2 min-w-0">
            {isDanger ? (
              <AlertTriangle className="w-4 h-4 text-red-400 shrink-0" />
            ) : (
              <FileEdit className="w-4 h-4 text-[#60A5FA] shrink-0" />
            )}
            <h2 id="drive-confirm-title" className="text-sm font-semibold text-[#F1F5F9] truncate">
              {request.title}
            </h2>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            aria-label="Cancel operation"
            className="p-1 rounded text-[#94A3B8] hover:text-[#F1F5F9] disabled:opacity-40 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-3">
          <p className="text-xs text-[#CBD5E1] leading-relaxed">{request.description}</p>

          {request.affectedItems.length > 0 && (
            <div className="rounded-md border border-[#242A35] bg-[#0B0D11] divide-y divide-[#181C24] max-h-40 overflow-y-auto">
              {request.affectedItems.map((item, idx) => (
                <div key={idx} className="px-3 py-2 text-xs">
                  <div className="font-mono text-[#F1F5F9] truncate">{item.name}</div>
                  {item.detail && (
                    <div className="font-mono text-[10px] text-[#64748B] truncate mt-0.5">
                      {item.detail}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 px-4 py-3 border-t border-[#242A35] bg-[#181C24]">
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="px-3 py-1.5 rounded-md border border-[#242A35] bg-[#12151B] hover:border-[#333C4B] disabled:opacity-45 text-xs text-[#CBD5E1] transition-colors cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onProceed}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md text-xs font-medium text-white transition-colors cursor-pointer disabled:opacity-50 ${
              isDanger
                ? 'bg-red-600 hover:bg-red-500'
                : 'bg-[#3B82F6] hover:bg-[#2563EB]'
            }`}
          >
            {busy ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : isDanger ? (
              <Trash2 className="w-3.5 h-3.5" />
            ) : null}
            <span>{busy ? 'Applying...' : request.confirmLabel}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
