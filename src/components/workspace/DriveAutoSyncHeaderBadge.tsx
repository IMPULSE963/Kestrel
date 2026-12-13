import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  Clock,
  Cloud,
  CloudOff,
  CloudUpload,
  FolderPlus,
  HardDrive,
} from 'lucide-react';
import { MountedDriveDirectory } from '../../types';
import { AnimatedSyncIcon } from './AnimatedSyncIcon';

export interface LastDriveAutoSyncInfo {
  timestamp: string;
  folderName: string;
  mountRootPath: string;
  filesPushed: number;
}

interface DriveAutoSyncHeaderBadgeProps {
  mountedDirectories: MountedDriveDirectory[];
  lastAutoSync: LastDriveAutoSyncInfo | null;
  onOpenDriveTab: () => void;
  onOpenFolderPicker: () => void;
  onToggleMountedAutoSync: (mountRootPath: string) => void;
  onPushMountedDirectory: (mount: MountedDriveDirectory) => void;
}

function formatExactTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleTimeString([], {
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function formatExactDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString([], {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function DriveAutoSyncHeaderBadge({
  mountedDirectories,
  lastAutoSync,
  onOpenDriveTab,
  onOpenFolderPicker,
  onToggleMountedAutoSync,
  onPushMountedDirectory,
}: DriveAutoSyncHeaderBadgeProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const summary = useMemo(() => {
    const totalMounts = mountedDirectories.length;
    const autoSyncMounts = mountedDirectories.filter((m) => m.autoSync);
    const syncingMount = mountedDirectories.find((m) => m.syncStatus === 'syncing');
    const errorMount = mountedDirectories.find((m) => m.syncStatus === 'error');
    const pendingMounts = mountedDirectories.filter((m) => m.autoSync && m.pendingCount > 0);
    const totalPendingAuto = pendingMounts.reduce((sum, m) => sum + m.pendingCount, 0);
    const totalDirty = mountedDirectories.reduce((sum, m) => sum + m.pendingCount, 0);

    // Derive latest auto-sync ISO timestamp from either explicit event or mount records
    let latestIso = lastAutoSync?.timestamp || null;
    for (const mount of mountedDirectories) {
      if (mount.lastAutoSyncedAt && (!latestIso || mount.lastAutoSyncedAt > latestIso)) {
        latestIso = mount.lastAutoSyncedAt;
      }
    }

    let state: 'syncing' | 'error' | 'pending' | 'active' | 'manual' | 'unmounted' = 'unmounted';
    if (syncingMount) {
      state = 'syncing';
    } else if (errorMount) {
      state = 'error';
    } else if (totalPendingAuto > 0) {
      state = 'pending';
    } else if (autoSyncMounts.length > 0) {
      state = 'active';
    } else if (totalMounts > 0) {
      state = 'manual';
    }

    return {
      state,
      totalMounts,
      autoSyncCount: autoSyncMounts.length,
      totalPendingAuto,
      totalDirty,
      latestIso,
      errorMessage: errorMount?.lastSyncError,
    };
  }, [mountedDirectories, lastAutoSync]);

  const exactTimeLabel = summary.latestIso ? formatExactTime(summary.latestIso) : 'Never';
  const exactFullLabel = summary.latestIso
    ? formatExactDateTime(summary.latestIso)
    : 'No background auto-sync completed yet';

  const visual = useMemo(() => {
    switch (summary.state) {
      case 'syncing':
        return {
          label: 'Drive Syncing',
          badgeClass:
            'border-[#3B82F6]/60 bg-[#3B82F6]/15 text-[#93C5FD] hover:border-[#3B82F6]',
          dividerClass: 'border-[#3B82F6]/35',
          timeClass: 'text-[#BFDBFE]',
        };
      case 'error':
        return {
          label: 'Drive Error',
          badgeClass:
            'border-red-800/70 bg-red-950/30 text-red-300 hover:border-red-700',
          dividerClass: 'border-red-800/40',
          timeClass: 'text-red-200',
        };
      case 'pending':
        return {
          label: `Auto-Sync (${summary.totalPendingAuto})`,
          badgeClass:
            'border-amber-700/60 bg-amber-950/25 text-amber-200 hover:border-amber-600',
          dividerClass: 'border-amber-800/40',
          timeClass: 'text-amber-300/90',
        };
      case 'active':
        return {
          label: 'Auto-Sync',
          badgeClass:
            'border-emerald-700/60 bg-emerald-950/25 text-emerald-300 hover:border-emerald-600',
          dividerClass: 'border-emerald-800/40',
          timeClass: 'text-emerald-200',
        };
      case 'manual':
        return {
          label: 'Drive Manual',
          badgeClass:
            'border-[#242A35] bg-[#181C24] text-[#CBD5E1] hover:border-[#333C4B]',
          dividerClass: 'border-[#242A35]',
          timeClass: 'text-[#94A3B8]',
        };
      default:
        return {
          label: 'Drive Idle',
          badgeClass:
            'border-[#242A35] bg-[#181C24] text-[#94A3B8] hover:border-[#333C4B] hover:text-[#CBD5E1]',
          dividerClass: 'border-[#242A35]',
          timeClass: 'text-[#64748B]',
        };
    }
  }, [summary.state, summary.totalPendingAuto]);

  const renderStatusIcon = () => {
    switch (summary.state) {
      case 'syncing':
        return <AnimatedSyncIcon spinning className="w-3.5 h-3.5 text-[#60A5FA]" />;
      case 'error':
        return <AlertCircle className="w-3.5 h-3.5 text-red-400 shrink-0" />;
      case 'pending':
        return (
          <span className="relative flex items-center justify-center w-3.5 h-3.5 shrink-0">
            <span className="absolute inline-flex h-2.5 w-2.5 rounded-full bg-amber-400/50 animate-ping" />
            <CloudUpload className="relative w-3.5 h-3.5 text-amber-400" />
          </span>
        );
      case 'active':
        return (
          <span className="relative flex items-center gap-1.5 shrink-0">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
            <Cloud className="w-3.5 h-3.5 text-emerald-400" />
          </span>
        );
      case 'manual':
        return <HardDrive className="w-3.5 h-3.5 text-[#94A3B8] shrink-0" />;
      default:
        return <CloudOff className="w-3.5 h-3.5 text-[#64748B] shrink-0" />;
    }
  };

  return (
    <div ref={containerRef} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-label={`Google Drive status: ${visual.label}. Last auto-sync: ${exactFullLabel}`}
        title={`Google Drive: ${visual.label} · Last auto-sync: ${exactFullLabel}`}
        className={`inline-flex items-center gap-2 px-2.5 py-1.5 rounded-md border text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${visual.badgeClass}`}
      >
        {renderStatusIcon()}
        <span>{visual.label}</span>
        <span
          className={`inline-flex items-center gap-1 pl-2 border-l font-mono text-[11px] tabular-nums ${visual.dividerClass} ${visual.timeClass}`}
        >
          <Clock className="w-3 h-3 opacity-80 shrink-0" />
          <span>{exactTimeLabel}</span>
        </span>
        <ChevronDown className="w-3 h-3 opacity-65 shrink-0" />
      </button>

      {open && (
        <div className="absolute right-0 top-full mt-1.5 z-50 w-84 rounded-md border border-[#242A35] bg-[#12151B] shadow-2xl overflow-hidden">
          {/* Header */}
          <div className="px-3.5 py-2.5 border-b border-[#242A35] bg-[#181C24] flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <HardDrive className="w-3.5 h-3.5 text-[#60A5FA] shrink-0" />
              <span className="text-xs font-semibold text-[#F1F5F9] truncate">
                Google Drive Auto-Sync
              </span>
            </div>
            <span className="text-[11px] font-mono text-[#94A3B8] shrink-0">
              {summary.autoSyncCount}/{summary.totalMounts} active
            </span>
          </div>

          <div className="p-3.5 space-y-3 text-xs">
            {/* Exact Last Auto-Sync Readout */}
            <div className="rounded border border-[#242A35] bg-[#0B0D11] px-3 py-2 space-y-1">
              <div className="flex items-center justify-between gap-2 text-[11px]">
                <span className="text-[#64748B] font-medium">Last Successful Auto-Sync</span>
                {summary.latestIso ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                ) : (
                  <Clock className="w-3.5 h-3.5 text-[#64748B] shrink-0" />
                )}
              </div>
              <div className="font-mono text-xs font-medium text-[#F1F5F9] tabular-nums">
                {summary.latestIso ? formatExactDateTime(summary.latestIso) : 'No auto-sync yet'}
              </div>
              {lastAutoSync && (
                <div className="text-[11px] text-[#94A3B8] font-mono truncate">
                  {lastAutoSync.mountRootPath}/ · pushed {lastAutoSync.filesPushed}{' '}
                  {lastAutoSync.filesPushed === 1 ? 'file' : 'files'}
                </div>
              )}
              {summary.errorMessage && (
                <div className="text-[11px] text-red-300 pt-0.5">{summary.errorMessage}</div>
              )}
            </div>

            {/* Mounted Folders Quick Status */}
            {mountedDirectories.length > 0 ? (
              <div className="space-y-1.5 max-h-48 overflow-y-auto">
                <div className="text-[10px] font-mono uppercase tracking-wider text-[#64748B]">
                  Mounted Cloud Folders
                </div>
                {mountedDirectories.map((mount) => {
                  const isSyncing = mount.syncStatus === 'syncing';
                  return (
                    <div
                      key={mount.mountRootPath}
                      className="rounded border border-[#242A35] bg-[#0B0D11] px-2.5 py-2 space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-[11px] font-mono text-[#F1F5F9] truncate">
                            {mount.mountRootPath}/
                          </div>
                          <div className="text-[10px] font-mono text-[#64748B] tabular-nums">
                            {mount.lastAutoSyncedAt
                              ? `Auto-synced ${formatExactTime(mount.lastAutoSyncedAt)}`
                              : mount.pendingCount > 0
                              ? `${mount.pendingCount} modified locally`
                              : 'Awaiting edit'}
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          {mount.pendingCount > 0 && !isSyncing && (
                            <button
                              type="button"
                              onClick={() => onPushMountedDirectory(mount)}
                              title={`Push ${mount.pendingCount} modified files`}
                              className="p-1 rounded border border-[#242A35] bg-[#181C24] hover:border-[#3B82F6]/60 text-[#93C5FD] cursor-pointer"
                            >
                              <CloudUpload className="w-3 h-3" />
                            </button>
                          )}
                          <button
                            type="button"
                            role="switch"
                            aria-checked={mount.autoSync}
                            disabled={isSyncing}
                            onClick={() => onToggleMountedAutoSync(mount.mountRootPath)}
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[10px] font-mono transition-colors cursor-pointer ${
                              isSyncing
                                ? 'border-[#3B82F6]/60 bg-[#3B82F6]/15 text-[#93C5FD]'
                                : mount.autoSync
                                ? 'border-emerald-700/60 bg-emerald-950/40 text-emerald-300'
                                : 'border-[#242A35] bg-[#181C24] text-[#94A3B8] hover:text-[#F1F5F9]'
                            }`}
                          >
                            {isSyncing && (
                              <AnimatedSyncIcon spinning className="w-2.5 h-2.5 text-[#60A5FA]" />
                            )}
                            <span>{isSyncing ? 'Syncing' : mount.autoSync ? 'Auto' : 'Off'}</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <p className="text-[11px] text-[#94A3B8] leading-relaxed">
                Mount a Google Drive folder and enable Background Auto-Sync to automatically push
                workspace edits to the cloud.
              </p>
            )}

            {/* Quick Navigation Actions */}
            <div className="flex items-center gap-2 pt-1 border-t border-[#242A35]">
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  onOpenFolderPicker();
                }}
                className="flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded border border-[#242A35] bg-[#181C24] hover:border-[#3B82F6]/60 text-[11px] font-medium text-[#E2E8F0] transition-colors cursor-pointer"
              >
                <FolderPlus className="w-3.5 h-3.5 text-[#60A5FA]" />
                <span>Mount Folder</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  onOpenDriveTab();
                }}
                className="flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded bg-[#3B82F6] hover:bg-[#2563EB] text-[11px] font-medium text-white transition-colors cursor-pointer"
              >
                <Cloud className="w-3.5 h-3.5" />
                <span>Drive Panel</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
