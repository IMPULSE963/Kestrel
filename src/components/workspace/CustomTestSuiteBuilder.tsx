import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  ArrowDown,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  FileCode2,
  FileJson,
  FolderPlus,
  Layers,
  Loader2,
  Play,
  Plus,
  Save,
  Trash2,
} from 'lucide-react';
import { WorkspaceTestSuite } from '../../types';
import {
  buildSuiteManifestPayload,
  buildSuiteMarkdownReport,
  compileMergedTestSuiteCode,
  CustomTestSuiteGroup,
  DEFAULT_SUITE_EXPORT_CONFIG,
  downloadTextFile,
  exportCustomSuiteAsZip,
  normalizeSuiteOutputPath,
  slugifySuiteName,
  SuiteBundleLayout,
  TestSuiteMemberSource,
} from '../../lib/testSuiteExport';
import { AnimatedCollapse } from './AnimatedCollapse';
import { TestStatusIcon } from './TestStatusIcon';

interface CustomTestSuiteBuilderProps {
  projectName: string;
  availableMembers: TestSuiteMemberSource[];
  suiteGroups: CustomTestSuiteGroup[];
  onChangeSuiteGroups: React.Dispatch<React.SetStateAction<CustomTestSuiteGroup[]>>;
  testSuites: WorkspaceTestSuite[];
  runningTests: boolean;
  onSaveFilesToWorkspace: (
    filesToSave: Array<{ testPath: string; testCode: string; sourcePath: string }>
  ) => Array<{ path: string; content: string; language?: string }>;
  onRunTestSuites: (
    targetSuitePaths?: string[],
    overrideFiles?: Array<{ path: string; content: string; language?: string }>
  ) => Promise<void> | void;
  onOpenFileInEditor: (filePath: string) => void;
  onToast: (message: string, tone?: 'info' | 'success' | 'error') => void;
}

function formatByteSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function CustomTestSuiteBuilder({
  projectName,
  availableMembers,
  suiteGroups,
  onChangeSuiteGroups,
  testSuites,
  runningTests,
  onSaveFilesToWorkspace,
  onRunTestSuites,
  onOpenFileInEditor,
  onToast,
}: CustomTestSuiteBuilderProps) {
  const [expandedGroupId, setExpandedGroupId] = useState<string | null>(
    () => suiteGroups[0]?.id ?? null
  );
  const [creatingNew, setCreatingNew] = useState(false);
  const [newName, setNewName] = useState('');
  const [newDescription, setNewDescription] = useState('');
  const [newOutputPath, setNewOutputPath] = useState('');
  const [newLayout, setNewLayout] = useState<SuiteBundleLayout>('multi-file');
  const [newSelectedPaths, setNewSelectedPaths] = useState<string[]>(() =>
    availableMembers.filter((m) => m.isGenerated).map((m) => m.testPath)
  );
  const [previewGroupId, setPreviewGroupId] = useState<string | null>(null);
  const [exportingGroupId, setExportingGroupId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [exitingGroupIds, setExitingGroupIds] = useState<Record<string, boolean>>({});
  const [exitingMemberKeys, setExitingMemberKeys] = useState<Record<string, boolean>>({});
  const exitTimersRef = useRef<number[]>([]);

  useEffect(() => {
    return () => {
      exitTimersRef.current.forEach((id) => window.clearTimeout(id));
    };
  }, []);

  const membersByPath = useMemo(() => {
    const map = new Map<string, TestSuiteMemberSource>();
    for (const m of availableMembers) {
      map.set(m.testPath, m);
    }
    return map;
  }, [availableMembers]);

  const generatedMembers = useMemo(
    () => availableMembers.filter((m) => m.isGenerated),
    [availableMembers]
  );

  const handleCreateGroup = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = newName.trim();
    if (!cleanName) {
      onToast('Enter a suite name first.', 'info');
      return;
    }
    const now = new Date().toISOString();
    const id = `suite-grp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const memberPaths =
      newSelectedPaths.length > 0
        ? newSelectedPaths
        : availableMembers.slice(0, 3).map((m) => m.testPath);

    const nextGroup: CustomTestSuiteGroup = {
      id,
      name: cleanName,
      description: newDescription.trim(),
      outputPath: normalizeSuiteOutputPath(newOutputPath, cleanName),
      memberTestPaths: memberPaths,
      exportConfig: {
        ...DEFAULT_SUITE_EXPORT_CONFIG,
        layout: newLayout,
      },
      createdAt: now,
      updatedAt: now,
    };

    onChangeSuiteGroups((prev) => [nextGroup, ...prev]);
    setExpandedGroupId(id);
    setCreatingNew(false);
    setNewName('');
    setNewDescription('');
    setNewOutputPath('');
    onToast(`Created test suite "${cleanName}"`, 'success');
  };

  const handleGroupAllGenerated = () => {
    const pool = generatedMembers.length > 0 ? generatedMembers : availableMembers;
    if (pool.length === 0) {
      onToast('Generate or add unit test files first.', 'info');
      return;
    }
    const now = new Date().toISOString();
    const label =
      generatedMembers.length > 0
        ? `Generated Changes (${new Date().toLocaleTimeString([], {
            hour: '2-digit',
            minute: '2-digit',
          })})`
        : 'Workspace Regression Suite';
    const id = `suite-grp-${Date.now()}`;
    const group: CustomTestSuiteGroup = {
      id,
      name: label,
      description: `Grouped ${pool.length} unit test file${pool.length === 1 ? '' : 's'} for batch verification and export.`,
      outputPath: normalizeSuiteOutputPath('', label),
      memberTestPaths: pool.map((m) => m.testPath),
      exportConfig: { ...DEFAULT_SUITE_EXPORT_CONFIG },
      createdAt: now,
      updatedAt: now,
    };
    onChangeSuiteGroups((prev) => [group, ...prev]);
    setExpandedGroupId(id);
    onToast(`Grouped ${pool.length} test file(s) into "${label}"`, 'success');
  };

  const handleAutoGroupByDirectory = () => {
    const pool = availableMembers;
    if (pool.length === 0) {
      onToast('No unit test files available to group.', 'info');
      return;
    }

    const buckets = new Map<string, TestSuiteMemberSource[]>();
    for (const m of pool) {
      const parts = m.testPath.split('/');
      const dirKey = parts.length > 1 ? parts.slice(0, -1).join('/') : 'root';
      const list = buckets.get(dirKey) || [];
      list.push(m);
      buckets.set(dirKey, list);
    }

    const now = new Date().toISOString();
    const created: CustomTestSuiteGroup[] = [];
    for (const [dirKey, members] of buckets.entries()) {
      const suiteTitle = dirKey === 'root' ? 'Root Unit Suite' : `${dirKey} Suite`;
      created.push({
        id: `suite-dir-${slugifySuiteName(dirKey)}-${Date.now().toString(36)}`,
        name: suiteTitle,
        description: `Directory-grouped suite covering ${members.length} file(s) under ${dirKey}.`,
        outputPath: normalizeSuiteOutputPath(
          `tests/suites/${slugifySuiteName(dirKey)}.test.ts`,
          suiteTitle
        ),
        memberTestPaths: members.map((m) => m.testPath),
        exportConfig: { ...DEFAULT_SUITE_EXPORT_CONFIG },
        createdAt: now,
        updatedAt: now,
      });
    }

    onChangeSuiteGroups((prev) => {
      const existingNames = new Set(prev.map((g) => g.name));
      const fresh = created.filter((g) => !existingNames.has(g.name));
      return [...fresh, ...prev];
    });
    if (created[0]) setExpandedGroupId(created[0].id);
    onToast(`Auto-grouped ${pool.length} tests into ${created.length} suite(s)`, 'success');
  };

  const updateGroup = (
    groupId: string,
    updater: (g: CustomTestSuiteGroup) => CustomTestSuiteGroup
  ) => {
    const now = new Date().toISOString();
    onChangeSuiteGroups((prev) =>
      prev.map((g) => (g.id === groupId ? { ...updater(g), updatedAt: now } : g))
    );
  };

  const deleteGroup = (groupId: string) => {
    if (exitingGroupIds[groupId]) return;
    setExitingGroupIds((prev) => ({ ...prev, [groupId]: true }));
    const timer = window.setTimeout(() => {
      onChangeSuiteGroups((prev) => prev.filter((g) => g.id !== groupId));
      setExitingGroupIds((prev) => {
        const next = { ...prev };
        delete next[groupId];
        return next;
      });
      if (expandedGroupId === groupId) setExpandedGroupId(null);
      onToast('Removed custom test suite group', 'info');
    }, 165);
    exitTimersRef.current.push(timer);
  };

  const removeMemberFromGroup = (groupId: string, testPath: string) => {
    const key = `${groupId}::${testPath}`;
    if (exitingMemberKeys[key]) return;
    setExitingMemberKeys((prev) => ({ ...prev, [key]: true }));
    const timer = window.setTimeout(() => {
      updateGroup(groupId, (g) => ({
        ...g,
        memberTestPaths: g.memberTestPaths.filter((p) => p !== testPath),
      }));
      setExitingMemberKeys((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
    }, 155);
    exitTimersRef.current.push(timer);
  };

  const resolveGroupMembers = (group: CustomTestSuiteGroup): TestSuiteMemberSource[] =>
    group.memberTestPaths
      .map((p) => membersByPath.get(p))
      .filter((m): m is TestSuiteMemberSource => Boolean(m));

  const handleSaveGroupToWorkspace = async (
    group: CustomTestSuiteGroup,
    runAfter: boolean
  ) => {
    const members = resolveGroupMembers(group);
    if (members.length === 0) {
      onToast('Add at least one test file to this suite first.', 'info');
      return;
    }

    let filesToSave: Array<{ testPath: string; testCode: string; sourcePath: string }>;
    let runTargets: string[];

    if (group.exportConfig.layout === 'merged') {
      const outPath = normalizeSuiteOutputPath(group.outputPath, group.name);
      const compiled = compileMergedTestSuiteCode(group.name, outPath, members);
      filesToSave = [
        {
          testPath: outPath,
          testCode: compiled,
          sourcePath: members.map((m) => m.sourcePath).join(', '),
        },
      ];
      runTargets = [outPath];
    } else {
      filesToSave = members.map((m) => ({
        testPath: m.testPath,
        testCode: m.testCode,
        sourcePath: m.sourcePath,
      }));
      runTargets = members.map((m) => m.testPath);
    }

    const nextWorkspaceFiles = onSaveFilesToWorkspace(filesToSave);
    onToast(
      `Saved ${filesToSave.length} file${filesToSave.length === 1 ? '' : 's'} for "${group.name}"`,
      'success'
    );

    if (runAfter) {
      await onRunTestSuites(runTargets, nextWorkspaceFiles);
    }
  };

  const handleExportZip = async (group: CustomTestSuiteGroup) => {
    const members = resolveGroupMembers(group);
    if (members.length === 0) {
      onToast('Add at least one test file before exporting.', 'info');
      return;
    }
    setExportingGroupId(group.id);
    try {
      const res = await exportCustomSuiteAsZip(group, members, projectName);
      onToast(
        `Exported ${res.filename} (${res.entryCount} files, ${formatByteSize(res.sizeBytes)})`,
        'success'
      );
    } catch (err) {
      onToast(
        err instanceof Error ? err.message : 'Failed to export test suite ZIP.',
        'error'
      );
    } finally {
      setExportingGroupId(null);
    }
  };

  const handleExportMergedFile = (group: CustomTestSuiteGroup) => {
    const members = resolveGroupMembers(group);
    if (members.length === 0) {
      onToast('Add at least one test file before exporting.', 'info');
      return;
    }
    const outPath = normalizeSuiteOutputPath(group.outputPath, group.name);
    const filename = outPath.split('/').pop() || `${slugifySuiteName(group.name)}.test.ts`;
    const compiled = compileMergedTestSuiteCode(group.name, outPath, members);
    const bytes = downloadTextFile(filename, compiled, 'text/typescript;charset=utf-8');
    onToast(`Downloaded ${filename} (${formatByteSize(bytes)})`, 'success');
  };

  const handleExportJsonManifest = (group: CustomTestSuiteGroup) => {
    const members = resolveGroupMembers(group);
    const manifest = buildSuiteManifestPayload(group, members, projectName);
    const filename = `${slugifySuiteName(group.name)}.suite.json`;
    const bytes = downloadTextFile(
      filename,
      JSON.stringify(manifest, null, 2) + '\n',
      'application/json;charset=utf-8'
    );
    onToast(`Downloaded ${filename} (${formatByteSize(bytes)})`, 'success');
  };

  const handleCopyMarkdownReport = async (group: CustomTestSuiteGroup) => {
    const members = resolveGroupMembers(group);
    const md = buildSuiteMarkdownReport(group, members, projectName);
    try {
      await navigator.clipboard.writeText(md);
      setCopiedId(group.id);
      window.setTimeout(() => setCopiedId(null), 1600);
      onToast(`Copied suite report for "${group.name}"`, 'success');
    } catch {
      onToast('Clipboard copy failed', 'error');
    }
  };

  return (
    <div className="space-y-3">
      {/* Toolbar Controls */}
      <div className="rounded-md border border-[#242A35] bg-[#0B0D11] p-2.5 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-medium text-[#F1F5F9]">
            Custom Test Suites ({suiteGroups.length})
          </span>
          <span className="text-[11px] font-mono text-[#64748B] tabular-nums">
            {availableMembers.length} available test{availableMembers.length === 1 ? '' : 's'}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              setCreatingNew((v) => !v);
              setNewSelectedPaths(
                (generatedMembers.length > 0 ? generatedMembers : availableMembers.slice(0, 3)).map(
                  (m) => m.testPath
                )
              );
            }}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#3B82F6] hover:bg-[#2563EB] text-[11px] font-medium text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-3 h-3" />
            <span>New Suite</span>
          </button>
          <button
            type="button"
            onClick={handleGroupAllGenerated}
            className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[#242A35] bg-[#181C24] hover:border-[#333C4B] text-[11px] text-[#E2E8F0] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Layers className="w-3 h-3 text-[#60A5FA]" />
            <span>
              {generatedMembers.length > 0
                ? `Group Generated (${generatedMembers.length})`
                : 'Group All Tests'}
            </span>
          </button>
          <button
            type="button"
            onClick={handleAutoGroupByDirectory}
            className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[#242A35] bg-[#181C24] hover:border-[#333C4B] text-[11px] text-[#E2E8F0] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <FolderPlus className="w-3 h-3 text-[#94A3B8]" />
            <span>Auto-Group by Folder</span>
          </button>
        </div>

        {/* Inline Create Custom Suite Form */}
        <AnimatedCollapse open={creatingNew}>
          <form
            onSubmit={handleCreateGroup}
            className="pt-2.5 mt-1 border-t border-[#181C24] space-y-2.5"
          >
            <div className="space-y-1.5">
              <input
                type="text"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="Suite name (e.g., Auth & Diff Regression)"
                className="w-full bg-[#12151B] border border-[#242A35] rounded px-2.5 py-1.5 text-xs text-[#F1F5F9] placeholder-[#64748B] focus:outline-none focus:border-[#3B82F6]"
              />
              <input
                type="text"
                value={newDescription}
                onChange={(e) => setNewDescription(e.target.value)}
                placeholder="Optional description or release target..."
                className="w-full bg-[#12151B] border border-[#242A35] rounded px-2.5 py-1.5 text-xs text-[#F1F5F9] placeholder-[#64748B] focus:outline-none focus:border-[#3B82F6]"
              />
              <div className="grid grid-cols-2 gap-1.5">
                <input
                  type="text"
                  value={newOutputPath}
                  onChange={(e) => setNewOutputPath(e.target.value)}
                  placeholder="tests/suites/custom.test.ts"
                  className="bg-[#12151B] border border-[#242A35] rounded px-2 py-1 text-[11px] font-mono text-[#F1F5F9] placeholder-[#64748B] focus:outline-none focus:border-[#3B82F6]"
                />
                <select
                  value={newLayout}
                  onChange={(e) => setNewLayout(e.target.value as SuiteBundleLayout)}
                  className="bg-[#12151B] border border-[#242A35] rounded px-2 py-1 text-[11px] text-[#F1F5F9] focus:outline-none focus:border-[#3B82F6]"
                >
                  <option value="multi-file">Multi-file bundle</option>
                  <option value="merged">Consolidated .test.ts</option>
                </select>
              </div>
            </div>

            {availableMembers.length > 0 && (
              <div className="rounded border border-[#242A35] bg-[#12151B] max-h-32 overflow-y-auto divide-y divide-[#181C24]">
                {availableMembers.map((m) => {
                  const checked = newSelectedPaths.includes(m.testPath);
                  return (
                    <label
                      key={m.testPath}
                      className="flex items-center justify-between gap-2 px-2.5 py-1.5 text-[11px] cursor-pointer hover:bg-[#181C24]/50"
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setNewSelectedPaths((prev) =>
                              prev.includes(m.testPath)
                                ? prev.filter((p) => p !== m.testPath)
                                : [...prev, m.testPath]
                            )
                          }
                          className="accent-[#3B82F6]"
                        />
                        <span className="font-mono text-[#E2E8F0] truncate">{m.testPath}</span>
                      </span>
                      <span className="text-[10px] font-mono text-[#64748B] shrink-0">
                        {m.isGenerated ? 'generated' : 'workspace'}
                      </span>
                    </label>
                  );
                })}
              </div>
            )}

            <div className="flex items-center justify-end gap-1.5">
              <button
                type="button"
                onClick={() => setCreatingNew(false)}
                className="px-2.5 py-1 rounded text-[11px] text-[#94A3B8] hover:text-[#F1F5F9] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-3 py-1 rounded bg-[#3B82F6] hover:bg-[#2563EB] text-[11px] font-medium text-white cursor-pointer"
              >
                Create Suite
              </button>
            </div>
          </form>
        </AnimatedCollapse>
      </div>

      {/* Empty State */}
      {suiteGroups.length === 0 ? (
        <div className="rounded-md border border-[#242A35] bg-[#0B0D11] px-4 py-6 text-center space-y-2">
          <p className="text-xs font-medium text-[#E2E8F0]">No custom test suites configured yet</p>
          <p className="text-[11px] text-[#64748B] leading-relaxed">
            Group newly generated unit tests or existing workspace specs into named suites for
            batch execution and portable export (ZIP, consolidated TypeScript, JSON, or Markdown).
          </p>
        </div>
      ) : (
        <div className="space-y-2.5">
          {suiteGroups.map((group, groupIdx) => {
            const isExpanded = expandedGroupId === group.id;
            const isGroupExiting = Boolean(exitingGroupIds[group.id]);
            const members = resolveGroupMembers(group);
            const missingCount = group.memberTestPaths.length - members.length;
            const isPreviewOpen = previewGroupId === group.id;
            const mergedOutputPath = normalizeSuiteOutputPath(group.outputPath, group.name);
            const mergedPreviewCode = isPreviewOpen
              ? compileMergedTestSuiteCode(group.name, mergedOutputPath, members)
              : '';

            // Aggregate live runner status for members in this suite
            const targetPathsToInspect =
              group.exportConfig.layout === 'merged'
                ? [mergedOutputPath]
                : members.map((m) => m.testPath);
            const matchingLiveSuites = testSuites.filter((ts) =>
              targetPathsToInspect.includes(ts.filePath)
            );
            const livePassed = matchingLiveSuites.reduce((sum, s) => sum + s.passedCount, 0);
            const liveFailed = matchingLiveSuites.reduce((sum, s) => sum + s.failedCount, 0);
            const isAnyRunning = matchingLiveSuites.some((s) => s.status === 'running');
            const hasRunResults = matchingLiveSuites.some((s) => s.status !== 'idle');

            return (
              <div
                key={group.id}
                style={
                  !isGroupExiting
                    ? ({
                        '--stagger-delay': `${Math.min(groupIdx * 35, 175)}ms`,
                      } as React.CSSProperties)
                    : undefined
                }
                className={`rounded-md border border-[#242A35] bg-[#0B0D11] overflow-hidden ${
                  isGroupExiting ? 'animate-suite-item-out' : 'animate-suite-item-in'
                }`}
              >
                {/* Suite Header */}
                <div className="px-3 py-2.5 border-b border-[#181C24] space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedGroupId((prev) => (prev === group.id ? null : group.id))
                      }
                      className="flex items-center gap-1.5 min-w-0 text-left cursor-pointer"
                    >
                      {isExpanded ? (
                        <ChevronDown className="w-3.5 h-3.5 text-[#64748B] shrink-0" />
                      ) : (
                        <ChevronRight className="w-3.5 h-3.5 text-[#64748B] shrink-0" />
                      )}
                      <span className="text-xs font-semibold text-[#F1F5F9] truncate">
                        {group.name}
                      </span>
                    </button>

                    <div className="flex items-center gap-2 shrink-0 text-[11px] font-mono tabular-nums">
                      <span className="text-[#94A3B8]">
                        {members.length} file{members.length === 1 ? '' : 's'}
                      </span>
                      <button
                        type="button"
                        onClick={() => deleteGroup(group.id)}
                        title="Delete custom suite group"
                        className="p-1 text-[#64748B] hover:text-red-400 transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2 text-[11px] text-[#64748B]">
                    <span className="truncate font-mono">
                      {group.exportConfig.layout === 'merged'
                        ? `Consolidated -> ${mergedOutputPath}`
                        : 'Multi-file directory layout'}
                    </span>
                    {hasRunResults && (
                      <span className="inline-flex items-center gap-1.5 font-mono tabular-nums shrink-0">
                        <TestStatusIcon
                          status={isAnyRunning ? 'running' : liveFailed > 0 ? 'failed' : 'passed'}
                          sizeClass="w-3 h-3"
                        />
                        <span className={liveFailed > 0 ? 'text-red-300' : 'text-emerald-300'}>
                          {livePassed}P / {liveFailed}F
                        </span>
                      </span>
                    )}
                  </div>

                  {group.description && (
                    <p className="text-[11px] text-[#94A3B8] leading-relaxed">
                      {group.description}
                    </p>
                  )}

                  {/* Quick Workspace & Export Strip */}
                  <div className="flex flex-wrap items-center gap-1.5 pt-1">
                    <button
                      type="button"
                      disabled={members.length === 0}
                      onClick={() => handleSaveGroupToWorkspace(group, false)}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[#242A35] bg-[#181C24] hover:border-[#333C4B] disabled:opacity-45 text-[11px] text-[#E2E8F0] transition-colors whitespace-nowrap cursor-pointer"
                    >
                      <Save className="w-3 h-3" />
                      <span>Save</span>
                    </button>
                    <button
                      type="button"
                      disabled={members.length === 0 || runningTests}
                      onClick={() => handleSaveGroupToWorkspace(group, true)}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#3B82F6]/15 hover:bg-[#3B82F6]/25 border border-[#3B82F6]/40 disabled:opacity-45 text-[11px] text-[#60A5FA] transition-colors whitespace-nowrap cursor-pointer"
                    >
                      <Play className="w-3 h-3" />
                      <span>Run Suite</span>
                    </button>
                    <button
                      type="button"
                      disabled={members.length === 0 || exportingGroupId === group.id}
                      onClick={() => handleExportZip(group)}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#3B82F6] hover:bg-[#2563EB] disabled:opacity-45 text-[11px] font-medium text-white transition-colors whitespace-nowrap cursor-pointer"
                    >
                      {exportingGroupId === group.id ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <Archive className="w-3 h-3" />
                      )}
                      <span>Export ZIP</span>
                    </button>
                    <button
                      type="button"
                      disabled={members.length === 0}
                      onClick={() => handleExportMergedFile(group)}
                      title="Download consolidated .test.ts file"
                      className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[#242A35] bg-[#181C24] hover:border-[#333C4B] disabled:opacity-45 text-[11px] text-[#CBD5E1] transition-colors whitespace-nowrap cursor-pointer"
                    >
                      <Download className="w-3 h-3" />
                      <span>.test.ts</span>
                    </button>
                    <button
                      type="button"
                      disabled={members.length === 0}
                      onClick={() => handleExportJsonManifest(group)}
                      title="Download suite manifest JSON"
                      className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[#242A35] bg-[#181C24] hover:border-[#333C4B] disabled:opacity-45 text-[11px] text-[#CBD5E1] transition-colors whitespace-nowrap cursor-pointer"
                    >
                      <FileJson className="w-3 h-3" />
                      <span>JSON</span>
                    </button>
                    <button
                      type="button"
                      disabled={members.length === 0}
                      onClick={() => handleCopyMarkdownReport(group)}
                      title="Copy Markdown summary report"
                      className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[#242A35] bg-[#181C24] hover:border-[#333C4B] disabled:opacity-45 text-[11px] text-[#CBD5E1] transition-colors whitespace-nowrap cursor-pointer"
                    >
                      {copiedId === group.id ? (
                        <Check className="w-3 h-3 text-emerald-400" />
                      ) : (
                        <Copy className="w-3 h-3" />
                      )}
                      <span>{copiedId === group.id ? 'Copied' : 'Report'}</span>
                    </button>
                  </div>
                </div>

                {/* Expanded Suite Customization Drawer */}
                <AnimatedCollapse open={isExpanded}>
                  <div className="p-3 bg-[#12151B] space-y-3 border-t border-[#181C24]">
                    {/* Metadata & Output Path */}
                    <div className="space-y-2">
                      <div className="grid grid-cols-1 gap-1.5">
                        <label className="block text-[11px] text-[#94A3B8]">
                          Suite Name
                          <input
                            type="text"
                            value={group.name}
                            onChange={(e) =>
                              updateGroup(group.id, (g) => ({ ...g, name: e.target.value }))
                            }
                            className="mt-1 w-full bg-[#0B0D11] border border-[#242A35] rounded px-2 py-1 text-xs text-[#F1F5F9] focus:outline-none focus:border-[#3B82F6]"
                          />
                        </label>
                        <label className="block text-[11px] text-[#94A3B8]">
                          Consolidated Suite Output Path
                          <input
                            type="text"
                            value={group.outputPath}
                            onChange={(e) =>
                              updateGroup(group.id, (g) => ({ ...g, outputPath: e.target.value }))
                            }
                            className="mt-1 w-full bg-[#0B0D11] border border-[#242A35] rounded px-2 py-1 text-[11px] font-mono text-[#F1F5F9] focus:outline-none focus:border-[#3B82F6]"
                          />
                        </label>
                      </div>
                    </div>

                    {/* Bundle & Export Options */}
                    <div className="space-y-1.5 pt-1 border-t border-[#181C24]">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="text-[#94A3B8]">Export &amp; Save Layout</span>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() =>
                              updateGroup(group.id, (g) => ({
                                ...g,
                                exportConfig: { ...g.exportConfig, layout: 'multi-file' },
                              }))
                            }
                            className={`px-2 py-0.5 rounded text-[11px] cursor-pointer ${
                              group.exportConfig.layout === 'multi-file'
                                ? 'bg-[#3B82F6]/20 text-[#60A5FA]'
                                : 'text-[#64748B] hover:text-[#94A3B8]'
                            }`}
                          >
                            Multi-file
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              updateGroup(group.id, (g) => ({
                                ...g,
                                exportConfig: { ...g.exportConfig, layout: 'merged' },
                              }))
                            }
                            className={`px-2 py-0.5 rounded text-[11px] cursor-pointer ${
                              group.exportConfig.layout === 'merged'
                                ? 'bg-[#3B82F6]/20 text-[#60A5FA]'
                                : 'text-[#64748B] hover:text-[#94A3B8]'
                            }`}
                          >
                            Consolidated
                          </button>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 gap-1 text-[11px] text-[#94A3B8]">
                        <label className="inline-flex items-center gap-2 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={group.exportConfig.includeVitestConfig}
                            onChange={(e) =>
                              updateGroup(group.id, (g) => ({
                                ...g,
                                exportConfig: {
                                  ...g.exportConfig,
                                  includeVitestConfig: e.target.checked,
                                },
                              }))
                            }
                            className="accent-[#3B82F6]"
                          />
                          <span>Include vitest.config.ts &amp; package.json in ZIP</span>
                        </label>
                        <label className="inline-flex items-center gap-2 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={group.exportConfig.includeManifest}
                            onChange={(e) =>
                              updateGroup(group.id, (g) => ({
                                ...g,
                                exportConfig: {
                                  ...g.exportConfig,
                                  includeManifest: e.target.checked,
                                },
                              }))
                            }
                            className="accent-[#3B82F6]"
                          />
                          <span>Include suite-manifest.json metadata</span>
                        </label>
                        <label className="inline-flex items-center gap-2 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={group.exportConfig.includeReadme}
                            onChange={(e) =>
                              updateGroup(group.id, (g) => ({
                                ...g,
                                exportConfig: {
                                  ...g.exportConfig,
                                  includeReadme: e.target.checked,
                                },
                              }))
                            }
                            className="accent-[#3B82F6]"
                          />
                          <span>Include Markdown coverage README.md</span>
                        </label>
                      </div>
                    </div>

                    {/* Member Ordering & Assignment */}
                    <div className="space-y-1.5 pt-1 border-t border-[#181C24]">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="text-[#94A3B8]">
                          Suite Members ({members.length}
                          {missingCount > 0 ? `, ${missingCount} missing` : ''})
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setPreviewGroupId((prev) => (prev === group.id ? null : group.id))
                          }
                          className="inline-flex items-center gap-1 text-[#60A5FA] hover:underline cursor-pointer"
                        >
                          <FileCode2 className="w-3 h-3" />
                          <span>{isPreviewOpen ? 'Hide Preview' : 'Preview Consolidated'}</span>
                        </button>
                      </div>

                      {/* Ordered selected members */}
                      {members.length > 0 && (
                        <div className="rounded border border-[#242A35] bg-[#0B0D11] divide-y divide-[#181C24] overflow-hidden">
                          {members.map((m, idx) => {
                            const memberExiting = Boolean(
                              exitingMemberKeys[`${group.id}::${m.testPath}`]
                            );
                            return (
                            <div
                              key={m.testPath}
                              style={
                                !memberExiting
                                  ? ({
                                      '--stagger-delay': `${Math.min(idx * 20, 100)}ms`,
                                    } as React.CSSProperties)
                                  : undefined
                              }
                              className={`flex items-center justify-between gap-2 px-2.5 py-1.5 text-[11px] ${
                                memberExiting ? 'animate-suite-item-out' : 'animate-test-row-in'
                              }`}
                            >
                              <div className="min-w-0 flex items-center gap-2">
                                <span className="font-mono text-[#64748B] tabular-nums w-4">
                                  {idx + 1}.
                                </span>
                                <button
                                  type="button"
                                  onClick={() => onOpenFileInEditor(m.testPath)}
                                  className="font-mono text-[#E2E8F0] hover:text-[#60A5FA] truncate cursor-pointer"
                                >
                                  {m.testPath}
                                </button>
                              </div>
                              <div className="flex items-center gap-1 shrink-0">
                                <button
                                  type="button"
                                  disabled={idx === 0}
                                  onClick={() =>
                                    updateGroup(group.id, (g) => {
                                      const next = [...g.memberTestPaths];
                                      const currPos = next.indexOf(m.testPath);
                                      if (currPos > 0) {
                                        [next[currPos - 1], next[currPos]] = [
                                          next[currPos],
                                          next[currPos - 1],
                                        ];
                                      }
                                      return { ...g, memberTestPaths: next };
                                    })
                                  }
                                  title="Move up"
                                  className="p-0.5 text-[#64748B] hover:text-[#F1F5F9] disabled:opacity-30 cursor-pointer"
                                >
                                  <ArrowUp className="w-3 h-3" />
                                </button>
                                <button
                                  type="button"
                                  disabled={idx === members.length - 1}
                                  onClick={() =>
                                    updateGroup(group.id, (g) => {
                                      const next = [...g.memberTestPaths];
                                      const currPos = next.indexOf(m.testPath);
                                      if (currPos >= 0 && currPos < next.length - 1) {
                                        [next[currPos], next[currPos + 1]] = [
                                          next[currPos + 1],
                                          next[currPos],
                                        ];
                                      }
                                      return { ...g, memberTestPaths: next };
                                    })
                                  }
                                  title="Move down"
                                  className="p-0.5 text-[#64748B] hover:text-[#F1F5F9] disabled:opacity-30 cursor-pointer"
                                >
                                  <ArrowDown className="w-3 h-3" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => removeMemberFromGroup(group.id, m.testPath)}
                                  title="Remove from suite"
                                  className="p-0.5 text-[#64748B] hover:text-red-400 cursor-pointer"
                                >
                                  <Trash2 className="w-3 h-3" />
                                </button>
                              </div>
                            </div>
                          );
                          })}
                        </div>
                      )}

                      {/* Available tests not yet in this suite */}
                      {availableMembers.some((m) => !group.memberTestPaths.includes(m.testPath)) && (
                        <div className="pt-1 space-y-1">
                          <span className="text-[10px] text-[#64748B]">
                            Add tests to suite:
                          </span>
                          <div className="flex flex-wrap gap-1">
                            {availableMembers
                              .filter((m) => !group.memberTestPaths.includes(m.testPath))
                              .map((m) => (
                                <button
                                  key={m.testPath}
                                  type="button"
                                  onClick={() =>
                                    updateGroup(group.id, (g) => ({
                                      ...g,
                                      memberTestPaths: [...g.memberTestPaths, m.testPath],
                                    }))
                                  }
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-[#242A35] bg-[#0B0D11] hover:border-[#3B82F6]/50 text-[10px] font-mono text-[#CBD5E1] transition-colors animate-test-row-in cursor-pointer"
                                >
                                  <Plus className="w-2.5 h-2.5 text-[#60A5FA]" />
                                  <span>{m.testPath}</span>
                                </button>
                              ))}
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Consolidated Preview Code */}
                    <AnimatedCollapse open={isPreviewOpen}>
                      <div className="rounded border border-[#242A35] bg-[#0B0D11] overflow-hidden">
                        <div className="flex items-center justify-between px-2.5 py-1.5 border-b border-[#181C24] text-[11px] font-mono text-[#94A3B8]">
                          <span>{mergedOutputPath}</span>
                          <span>{mergedPreviewCode.split('\n').length} lines</span>
                        </div>
                        <pre className="p-2.5 max-h-56 overflow-auto text-[11px] font-mono text-[#E2E8F0] leading-5">
                          <code>{mergedPreviewCode}</code>
                        </pre>
                      </div>
                    </AnimatedCollapse>
                  </div>
                </AnimatedCollapse>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
