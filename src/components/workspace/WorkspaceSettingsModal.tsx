import React, { useEffect, useMemo, useState } from 'react';
import {
  Archive,
  Check,
  Download,
  FileCode2,
  FileJson,
  FolderArchive,
  GitBranch,
  ListChecks,
  Loader2,
  MessageSquare,
  RotateCcw,
  Settings2,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { usePlatform } from '../../store/PlatformContext';
import {
  buildProjectZipEntries,
  DEFAULT_ZIP_OPTIONS,
  exportProjectAsZip,
  formatBytes,
  ProjectExportSnapshot,
  ProjectZipOptions,
  sanitizeArchiveName,
  ZipEntryCategory,
} from '../../lib/zipExport';
import { formatTokenCount } from '../../lib/tokens';

interface WorkspaceSettingsModalProps {
  onClose: () => void;
  onExportJsonSnapshot: () => void;
}

const CATEGORY_BADGE: Record<ZipEntryCategory, { label: string; className: string }> = {
  file: { label: 'SRC', className: 'text-[#60A5FA]' },
  config: { label: 'CFG', className: 'text-emerald-400' },
  plan: { label: 'PLAN', className: 'text-sky-400' },
  git: { label: 'GIT', className: 'text-amber-400' },
  chat: { label: 'CHAT', className: 'text-indigo-400' },
  manifest: { label: 'META', className: 'text-[#94A3B8]' },
};

export function WorkspaceSettingsModal({
  onClose,
  onExportJsonSnapshot,
}: WorkspaceSettingsModalProps) {
  const {
    activeProject,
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
    setActivePillar,
    resetPlatformState,
    pushToast,
  } = usePlatform();

  const [options, setOptions] = useState<ProjectZipOptions>(() => ({
    ...DEFAULT_ZIP_OPTIONS,
    archiveName: `${sanitizeArchiveName(activeProject.name)}-${new Date()
      .toISOString()
      .slice(0, 10)}`,
  }));
  const [exporting, setExporting] = useState(false);
  const [lastExportSummary, setLastExportSummary] = useState<string | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const snapshot: ProjectExportSnapshot = useMemo(
    () => ({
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
    }),
    [
      files,
      activeFile.path,
      checkpoints,
      skills,
      mcpServers,
      threads,
      activeThread.id,
      workspaceAttachFile,
      quickAskModel,
      tokenBudgetConfig,
      taskPlan,
      promptSchema,
      workflowNodes,
      evalCases,
    ]
  );

  const previewEntries = useMemo(
    () => buildProjectZipEntries(snapshot, options),
    [snapshot, options]
  );

  const totalRawBytes = useMemo(
    () => previewEntries.reduce((sum, entry) => sum + entry.bytes, 0),
    [previewEntries]
  );

  const hasContentSelected =
    options.includeProjectFiles ||
    options.includeActiveConfigs ||
    options.includeTaskPlan ||
    options.includeCheckpoints ||
    options.includeChatThreads;

  const handleExportZip = async () => {
    if (exporting || !hasContentSelected) return;
    setExporting(true);
    try {
      const result = await exportProjectAsZip(snapshot, options);
      const summary = `${result.filename} (${result.entryCount} entries · ${formatBytes(
        result.zipSizeBytes
      )})`;
      setLastExportSummary(summary);
      pushToast(`Exported ${summary}`, 'success');
    } catch (err) {
      pushToast(
        err instanceof Error ? err.message : 'Failed to build ZIP archive.',
        'error'
      );
    } finally {
      setExporting(false);
    }
  };

  const toggleOption = (
    key: keyof Omit<ProjectZipOptions, 'archiveName'>
  ) => {
    setOptions((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const enabledSkillsCount = skills.filter((s) => s.enabled).length;
  const activeMcpCount = mcpServers.filter((m) => m.enabled).length;
  const resolvedFilename = `${sanitizeArchiveName(options.archiveName)}.zip`;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="workspace-settings-title"
        className="w-full max-w-3xl max-h-[88vh] flex flex-col rounded-lg border border-[#242A35] bg-[#12151B] shadow-2xl overflow-hidden"
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 px-5 py-3.5 border-b border-[#242A35] bg-[#181C24]">
          <div className="flex items-center gap-2.5 min-w-0">
            <Settings2 className="w-4 h-4 text-[#60A5FA] shrink-0" />
            <div className="min-w-0">
              <h2
                id="workspace-settings-title"
                className="text-sm font-semibold text-[#F1F5F9] truncate"
              >
                Workspace Settings &amp; Portability
              </h2>
              <p className="text-xs text-[#94A3B8] truncate">
                Package project files and active workspace configurations into a portable ZIP archive.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close workspace settings"
            className="p-1.5 rounded-md text-[#94A3B8] hover:text-[#F1F5F9] hover:bg-[#242A35] transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-5">
          {/* Active Workspace Config Snapshot */}
          <section className="rounded-md border border-[#242A35] bg-[#0B0D11] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-medium text-[#F1F5F9]">
                <SlidersHorizontal className="w-3.5 h-3.5 text-[#60A5FA]" />
                <span>
                  Isolated Environment: {activeProject.name} ({activeProject.runtimeLabel} ·{' '}
                  {activeProject.envVars.length} ENV)
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  setActivePillar('settings');
                }}
                className="text-xs text-[#60A5FA] hover:underline whitespace-nowrap cursor-pointer"
              >
                Open Token Budget Settings
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              <div className="rounded border border-[#242A35] bg-[#12151B] px-3 py-2">
                <span className="block text-[10px] uppercase tracking-wider text-[#64748B]">
                  Agent Model
                </span>
                <span className="block text-xs font-mono text-[#F1F5F9] truncate mt-0.5">
                  {activeThread.model}
                </span>
              </div>
              <div className="rounded border border-[#242A35] bg-[#12151B] px-3 py-2">
                <span className="block text-[10px] uppercase tracking-wider text-[#64748B]">
                  Quick Ask
                </span>
                <span className="block text-xs font-mono text-[#F1F5F9] truncate mt-0.5">
                  {quickAskModel}
                </span>
              </div>
              <div className="rounded border border-[#242A35] bg-[#12151B] px-3 py-2">
                <span className="block text-[10px] uppercase tracking-wider text-[#64748B]">
                  Skills &amp; MCP
                </span>
                <span className="block text-xs font-mono text-[#F1F5F9] tabular-nums mt-0.5">
                  {enabledSkillsCount}/{skills.length} · {activeMcpCount} MCP
                </span>
              </div>
              <div className="rounded border border-[#242A35] bg-[#12151B] px-3 py-2">
                <span className="block text-[10px] uppercase tracking-wider text-[#64748B]">
                  Token Cap
                </span>
                <span className="block text-xs font-mono text-[#F1F5F9] tabular-nums mt-0.5">
                  {tokenBudgetConfig.manualBudget
                    ? formatTokenCount(tokenBudgetConfig.manualBudget)
                    : 'Model default'}
                </span>
              </div>
            </div>
          </section>

          {/* ZIP Archive Builder */}
          <section className="rounded-md border border-[#242A35] bg-[#0B0D11] overflow-hidden">
            <div className="px-4 py-3 border-b border-[#242A35] bg-[#141821] flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <FolderArchive className="w-4 h-4 text-[#60A5FA]" />
                <div>
                  <h3 className="text-xs font-semibold text-[#F1F5F9]">
                    Export Project State as ZIP Archive
                  </h3>
                  <p className="text-[11px] text-[#94A3B8]">
                    Bundles source files at their exact paths alongside portable{' '}
                    <code className="font-mono text-[#CBD5E1]">.kestrel/</code> config files.
                  </p>
                </div>
              </div>
              <span className="text-[11px] font-mono text-[#94A3B8] tabular-nums">
                {previewEntries.length} entries · {formatBytes(totalRawBytes)} raw
              </span>
            </div>

            <div className="p-4 grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* Left: Archive Name & Inclusion Toggles */}
              <div className="space-y-3">
                <div className="space-y-1">
                  <label
                    htmlFor="zip-archive-name"
                    className="block text-xs font-medium text-[#CBD5E1]"
                  >
                    Archive Name
                  </label>
                  <div className="flex items-center rounded-md border border-[#242A35] bg-[#12151B] focus-within:border-[#3B82F6] overflow-hidden">
                    <input
                      id="zip-archive-name"
                      type="text"
                      value={options.archiveName}
                      onChange={(e) =>
                        setOptions((prev) => ({ ...prev, archiveName: e.target.value }))
                      }
                      placeholder="kestrel-project"
                      className="flex-1 min-w-0 bg-transparent px-2.5 py-1.5 text-xs font-mono text-[#F1F5F9] focus:outline-none"
                    />
                    <span className="px-2.5 py-1.5 text-xs font-mono text-[#64748B] border-l border-[#242A35] bg-[#0B0D11]">
                      .zip
                    </span>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <span className="block text-xs font-medium text-[#CBD5E1]">
                    Included State
                  </span>

                  {[
                    {
                      key: 'includeProjectFiles' as const,
                      label: 'Project Files',
                      detail: `${files.length} workspace source files`,
                      icon: FileCode2,
                    },
                    {
                      key: 'includeActiveConfigs' as const,
                      label: 'Active Configs',
                      detail: 'Skills, MCP servers, token budget, agent & studio rules',
                      icon: FileJson,
                    },
                    {
                      key: 'includeTaskPlan' as const,
                      label: 'Task Plan Checklist',
                      detail: `${taskPlan.steps.length} sub-tasks & agent status`,
                      icon: ListChecks,
                    },
                    {
                      key: 'includeCheckpoints' as const,
                      label: 'Git Checkpoints',
                      detail: `${checkpoints.length} commit snapshots`,
                      icon: GitBranch,
                    },
                    {
                      key: 'includeChatThreads' as const,
                      label: 'Agent Chat Sessions',
                      detail: `${threads.length} thread${threads.length === 1 ? '' : 's'}`,
                      icon: MessageSquare,
                    },
                  ].map((item) => {
                    const Icon = item.icon;
                    const checked = options[item.key];
                    return (
                      <label
                        key={item.key}
                        className={`flex items-start gap-2.5 p-2 rounded-md border transition-colors cursor-pointer ${
                          checked
                            ? 'border-[#3B82F6]/45 bg-[#12151B]'
                            : 'border-[#242A35] bg-[#0B0D11] opacity-70 hover:opacity-100'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleOption(item.key)}
                          className="mt-0.5 accent-[#3B82F6] cursor-pointer"
                        />
                        <Icon className="w-3.5 h-3.5 text-[#94A3B8] mt-0.5 shrink-0" />
                        <div className="min-w-0">
                          <span className="block text-xs font-medium text-[#F1F5F9]">
                            {item.label}
                          </span>
                          <span className="block text-[11px] text-[#64748B] leading-snug">
                            {item.detail}
                          </span>
                        </div>
                      </label>
                    );
                  })}
                </div>
              </div>

              {/* Right: Archive Manifest Preview */}
              <div className="flex flex-col rounded-md border border-[#242A35] bg-[#12151B] overflow-hidden min-h-[260px]">
                <div className="px-3 py-2 border-b border-[#242A35] bg-[#181C24] flex items-center justify-between gap-2">
                  <span className="text-[11px] font-mono text-[#CBD5E1] truncate">
                    {resolvedFilename}
                  </span>
                  <span className="text-[10px] font-mono text-[#64748B] whitespace-nowrap">
                    DEFLATE
                  </span>
                </div>
                <div className="flex-1 overflow-y-auto divide-y divide-[#242A35]/60 max-h-[270px]">
                  {previewEntries.map((entry) => {
                    const badge = CATEGORY_BADGE[entry.category];
                    return (
                      <div
                        key={entry.path}
                        className="px-3 py-1.5 flex items-center justify-between gap-2 text-[11px]"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className={`font-mono text-[9px] font-semibold w-8 shrink-0 ${badge.className}`}
                          >
                            {badge.label}
                          </span>
                          <span className="font-mono text-[#E2E8F0] truncate" title={entry.path}>
                            {entry.path}
                          </span>
                        </div>
                        <span className="font-mono text-[10px] text-[#64748B] tabular-nums shrink-0">
                          {formatBytes(entry.bytes)}
                        </span>
                      </div>
                    );
                  })}
                </div>
                {lastExportSummary && (
                  <div className="px-3 py-2 border-t border-emerald-900/50 bg-emerald-950/25 flex items-center gap-1.5 text-[11px] text-emerald-300">
                    <Check className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">Downloaded {lastExportSummary}</span>
                  </div>
                )}
              </div>
            </div>
          </section>

          {/* Maintenance Row */}
          <section className="rounded-md border border-[#242A35] bg-[#0B0D11] px-4 py-3 flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-xs font-medium text-[#F1F5F9]">Workspace Backup &amp; Reset</p>
              <p className="text-[11px] text-[#64748B]">
                Export a single raw JSON snapshot or restore starter workspace files and configs.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onExportJsonSnapshot}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-[#242A35] bg-[#181C24] hover:border-[#333C4B] text-xs text-[#E2E8F0] transition-colors whitespace-nowrap cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>JSON Snapshot</span>
              </button>
              {confirmReset ? (
                <div className="inline-flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      resetPlatformState();
                      setConfirmReset(false);
                      onClose();
                    }}
                    className="px-2.5 py-1.5 rounded-md bg-red-600 hover:bg-red-500 text-xs font-medium text-white whitespace-nowrap cursor-pointer"
                  >
                    Confirm Reset
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmReset(false)}
                    className="px-2 py-1.5 rounded-md text-xs text-[#94A3B8] hover:text-[#F1F5F9] cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmReset(true)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-red-900/50 bg-red-950/20 hover:bg-red-950/40 text-xs text-red-300 transition-colors whitespace-nowrap cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Reset Workspace</span>
                </button>
              )}
            </div>
          </section>
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-[#242A35] bg-[#181C24] flex flex-wrap items-center justify-between gap-3">
          <span className="text-[11px] text-[#94A3B8]">
            {hasContentSelected
              ? `Ready to archive ${previewEntries.length} items into ${resolvedFilename}`
              : 'Select at least one category to export.'}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 rounded-md border border-[#242A35] bg-[#12151B] hover:border-[#333C4B] text-xs text-[#CBD5E1] transition-colors whitespace-nowrap cursor-pointer"
            >
              Close
            </button>
            <button
              type="button"
              disabled={exporting || !hasContentSelected}
              onClick={handleExportZip}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-md bg-[#3B82F6] hover:bg-[#2563EB] disabled:opacity-45 disabled:cursor-not-allowed text-xs font-medium text-white transition-colors whitespace-nowrap cursor-pointer"
            >
              {exporting ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Archive className="w-3.5 h-3.5" />
              )}
              <span>{exporting ? 'Building ZIP...' : 'Export ZIP Archive'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
