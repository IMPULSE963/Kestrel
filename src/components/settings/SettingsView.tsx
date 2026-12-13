import React, { useState } from 'react';
import { Archive, Download, Loader2, RotateCcw } from 'lucide-react';
import { usePlatform } from '../../store/PlatformContext';
import { TokenBudgetConfigPanel } from './TokenBudgetConfigPanel';
import { GoogleDriveSettingsSection } from './GoogleDriveSettingsSection';
import { DEFAULT_ZIP_OPTIONS, exportProjectAsZip, formatBytes } from '../../lib/zipExport';

export function SettingsView() {
  const {
    files,
    activeFile,
    checkpoints,
    skills,
    mcpServers,
    threads,
    activeThread,
    workspaceAttachFile,
    quickAskModel,
    tokenBudgetConfig,
    taskPlan,
    promptSchema,
    workflowNodes,
    evalCases,
    pushToast,
    exportPlatformSnapshot,
    resetPlatformState,
    setActivePillar,
  } = usePlatform();

  const [exportingZip, setExportingZip] = useState(false);

  const handleExportSnapshot = () => {
    const json = exportPlatformSnapshot();
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `kestrel-workspace-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    pushToast('Exported workspace snapshot JSON', 'success');
  };

  const handleExportZip = async () => {
    if (exportingZip) return;
    setExportingZip(true);
    try {
      const result = await exportProjectAsZip(
        {
          files,
          activeFilePath: activeFile.path,
          checkpoints,
          skills,
          mcpServers,
          threads,
          activeThreadId: activeThread.id,
          workspaceAttachFile,
          quickAskModel,
          tokenBudgetConfig,
          taskPlan,
          promptSchema,
          workflowNodes,
          evalCases,
        },
        {
          ...DEFAULT_ZIP_OPTIONS,
          archiveName: `kestrel-project-${new Date().toISOString().slice(0, 10)}`,
        }
      );
      pushToast(
        `Exported ${result.filename} (${result.entryCount} entries · ${formatBytes(
          result.zipSizeBytes
        )})`,
        'success'
      );
    } catch (err) {
      pushToast(
        err instanceof Error ? err.message : 'Failed to export ZIP archive.',
        'error'
      );
    } finally {
      setExportingZip(false);
    }
  };

  return (
    <div className="h-full overflow-y-auto bg-[#0B0D11]">
      <div className="max-w-5xl mx-auto px-6 py-8 space-y-6">
        {/* Page Header */}
        <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#242A35] pb-5">
          <div>
            <h1 className="text-xl font-semibold text-[#F1F5F9]">Platform Settings</h1>
            <p className="text-xs text-[#94A3B8] mt-1">
              Configure manual token budgets, contributing models, Google Drive cloud backups, and
              automated notification thresholds shared across Kestrel.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setActivePillar('workspace')}
            className="px-3.5 py-1.5 rounded-md bg-[#3B82F6] hover:bg-[#2563EB] text-xs font-medium text-white transition-colors whitespace-nowrap cursor-pointer"
          >
            Back to Workspace
          </button>
        </div>

        {/* Token Budget & Notification Configuration Panel */}
        <TokenBudgetConfigPanel />

        {/* Google Drive Sync & Cloud Backups */}
        <GoogleDriveSettingsSection />

        {/* Local Workspace Storage & Portability */}
        <section className="rounded-md border border-[#242A35] bg-[#12151B] p-5 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-sm font-semibold text-[#F1F5F9]">
              Local Browser Storage &amp; Project Portability
            </h2>
            <p className="text-xs text-[#94A3B8] mt-0.5">
              Export all workspace files, active skills, MCP servers, task plans, and token budget
              configs as a portable ZIP archive or raw JSON snapshot.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={exportingZip}
              onClick={handleExportZip}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#3B82F6] hover:bg-[#2563EB] disabled:opacity-50 text-xs font-medium text-white transition-colors whitespace-nowrap cursor-pointer"
            >
              {exportingZip ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Archive className="w-3.5 h-3.5" />
              )}
              <span>{exportingZip ? 'Building ZIP...' : 'Export Project ZIP'}</span>
            </button>
            <button
              type="button"
              onClick={handleExportSnapshot}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-[#242A35] bg-[#181C24] hover:border-[#333C4B] text-xs text-[#E2E8F0] transition-colors whitespace-nowrap cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export JSON</span>
            </button>
            <button
              type="button"
              onClick={resetPlatformState}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-red-900/50 bg-red-950/20 hover:bg-red-950/40 text-xs text-red-300 transition-colors whitespace-nowrap cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reset All Data</span>
            </button>
          </div>
        </section>
      </div>
    </div>
  );
}

