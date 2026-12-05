import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Code2,
  Eye,
  FileCode2,
  FileDiff,
  GitCommit,
  History,
  RotateCcw,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import { usePlatform } from '../../store/PlatformContext';
import { computeLineDiff } from '../../lib/diff';
import { Checkpoint } from '../../types';

interface GitHistoryViewProps {
  selectedCheckpointId: string | null;
  onSelectCheckpointId: (id: string) => void;
  onOpenFileInEditor: (filePath: string) => void;
}

type SourceFilter = 'all' | 'manual' | 'agent';
type InspectorView = 'snapshot' | 'diff-current' | 'diff-parent';
type FileListFilter = 'all' | 'changed';

interface CommitFileEntry {
  path: string;
  status: 'added' | 'modified' | 'deleted' | 'unchanged';
  differsFromWorking: boolean;
  snapshotContent?: string;
  parentContent?: string;
}

function getShortHash(cp: Checkpoint): string {
  if (cp.shortHash) return cp.shortHash;
  return cp.id.replace(/[^a-zA-Z0-9]/g, '').slice(-7).padStart(7, '0');
}

function formatCommitTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function computeCommitStats(current: Checkpoint, parent?: Checkpoint) {
  const currentPaths = new Set(Object.keys(current.files));
  const parentPaths = new Set(Object.keys(parent?.files || {}));
  let added = 0;
  let modified = 0;
  let deleted = 0;

  if (!parent) {
    return { added: currentPaths.size, modified: 0, deleted: 0 };
  }

  for (const p of currentPaths) {
    if (!parentPaths.has(p)) {
      added += 1;
    } else if (current.files[p] !== parent.files[p]) {
      modified += 1;
    }
  }
  for (const p of parentPaths) {
    if (!currentPaths.has(p)) {
      deleted += 1;
    }
  }
  return { added, modified, deleted };
}

export function GitHistoryView({
  selectedCheckpointId,
  onSelectCheckpointId,
  onOpenFileInEditor,
}: GitHistoryViewProps) {
  const {
    checkpoints,
    files,
    activeFile,
    restoreCheckpoint,
    restoreFileFromCheckpoint,
  } = usePlatform();

  const [logSearch, setLogSearch] = useState('');
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>('all');
  const [fileListFilter, setFileListFilter] = useState<FileListFilter>('all');
  const [inspectorView, setInspectorView] = useState<InspectorView>('snapshot');
  const [selectedFilePath, setSelectedFilePath] = useState<string>(activeFile.path);
  const [confirmRestoreAll, setConfirmRestoreAll] = useState(false);

  const workingFileMap = useMemo(() => {
    return Object.fromEntries(files.map((f) => [f.path, f.content]));
  }, [files]);

  const filteredCheckpoints = useMemo(() => {
    const q = logSearch.trim().toLowerCase();
    return checkpoints.filter((cp) => {
      if (sourceFilter === 'agent' && cp.source !== 'agent') return false;
      if (sourceFilter === 'manual' && cp.source === 'agent') return false;
      if (!q) return true;
      const hash = getShortHash(cp).toLowerCase();
      if (cp.message.toLowerCase().includes(q) || hash.includes(q)) return true;
      return Object.keys(cp.files).some((path) => path.toLowerCase().includes(q));
    });
  }, [checkpoints, logSearch, sourceFilter]);

  const activeCheckpoint = useMemo(() => {
    return (
      checkpoints.find((c) => c.id === selectedCheckpointId) ||
      filteredCheckpoints[0] ||
      checkpoints[0] ||
      null
    );
  }, [checkpoints, selectedCheckpointId, filteredCheckpoints]);

  const activeIndex = useMemo(() => {
    if (!activeCheckpoint) return -1;
    return checkpoints.findIndex((c) => c.id === activeCheckpoint.id);
  }, [checkpoints, activeCheckpoint]);

  const parentCheckpoint =
    activeIndex >= 0 && activeIndex + 1 < checkpoints.length
      ? checkpoints[activeIndex + 1]
      : undefined;

  const commitFiles = useMemo<CommitFileEntry[]>(() => {
    if (!activeCheckpoint) return [];
    const allPaths = new Set<string>([
      ...Object.keys(activeCheckpoint.files),
      ...Object.keys(parentCheckpoint?.files || {}),
    ]);

    const entries: CommitFileEntry[] = [];
    for (const path of Array.from(allPaths).sort((a, b) => a.localeCompare(b))) {
      const inCurrent = path in activeCheckpoint.files;
      const inParent = parentCheckpoint ? path in parentCheckpoint.files : false;
      const snapshotContent = inCurrent ? activeCheckpoint.files[path] : undefined;
      const parentContent = inParent && parentCheckpoint ? parentCheckpoint.files[path] : undefined;

      let status: CommitFileEntry['status'] = 'unchanged';
      if (!parentCheckpoint) {
        status = 'added';
      } else if (inCurrent && !inParent) {
        status = 'added';
      } else if (!inCurrent && inParent) {
        status = 'deleted';
      } else if (snapshotContent !== parentContent) {
        status = 'modified';
      }

      const differsFromWorking = inCurrent
        ? workingFileMap[path] !== snapshotContent
        : path in workingFileMap;

      entries.push({
        path,
        status,
        differsFromWorking,
        snapshotContent,
        parentContent,
      });
    }
    return entries;
  }, [activeCheckpoint, parentCheckpoint, workingFileMap]);

  const visibleCommitFiles = useMemo(() => {
    if (fileListFilter === 'all') return commitFiles;
    const changed = commitFiles.filter((f) => f.status !== 'unchanged');
    return changed.length > 0 ? changed : commitFiles;
  }, [commitFiles, fileListFilter]);

  // Keep selectedFilePath valid whenever the selected commit changes
  useEffect(() => {
    setConfirmRestoreAll(false);
    if (visibleCommitFiles.length === 0) return;
    const stillPresent = visibleCommitFiles.some((f) => f.path === selectedFilePath);
    if (!stillPresent) {
      const firstChanged = visibleCommitFiles.find((f) => f.status !== 'unchanged');
      setSelectedFilePath((firstChanged || visibleCommitFiles[0]).path);
    }
  }, [activeCheckpoint?.id, visibleCommitFiles, selectedFilePath]);

  const selectedEntry = useMemo(() => {
    return (
      commitFiles.find((f) => f.path === selectedFilePath) ||
      visibleCommitFiles[0] ||
      null
    );
  }, [commitFiles, visibleCommitFiles, selectedFilePath]);

  const diffVsCurrent = useMemo(() => {
    if (!selectedEntry) return [];
    const historical = selectedEntry.snapshotContent ?? '';
    const working = workingFileMap[selectedEntry.path] ?? '';
    return computeLineDiff(historical, working);
  }, [selectedEntry, workingFileMap]);

  const diffVsParent = useMemo(() => {
    if (!selectedEntry) return [];
    const parentText = selectedEntry.parentContent ?? '';
    const snapshotText = selectedEntry.snapshotContent ?? '';
    return computeLineDiff(parentText, snapshotText);
  }, [selectedEntry]);

  if (!activeCheckpoint) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center p-8 text-center text-xs text-[#94A3B8]">
        <History className="w-6 h-6 text-[#64748B] mb-2" />
        <p>No commits recorded yet. Save a checkpoint from the Git rail to start tracking history.</p>
      </div>
    );
  }

  const activeHash = getShortHash(activeCheckpoint);
  const changedCount = commitFiles.filter((f) => f.status !== 'unchanged').length;
  const currentDiffStats = {
    added: diffVsCurrent.filter((l) => l.type === 'added').length,
    removed: diffVsCurrent.filter((l) => l.type === 'removed').length,
  };
  const parentDiffStats = {
    added: diffVsParent.filter((l) => l.type === 'added').length,
    removed: diffVsParent.filter((l) => l.type === 'removed').length,
  };

  return (
    <div className="flex-1 min-h-0 grid grid-cols-1 xl:grid-cols-[270px_minmax(0,1fr)] bg-[#0B0D11] overflow-hidden">
      {/* LEFT: Commit Log Timeline */}
      <div className="flex flex-col min-h-0 border-r border-[#242A35] bg-[#0F1218]">
        <div className="p-2.5 border-b border-[#242A35] space-y-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={logSearch}
              onChange={(e) => setLogSearch(e.target.value)}
              placeholder="Search commits, hash, file..."
              aria-label="Search commit history"
              className="w-full bg-[#0B0D11] border border-[#242A35] rounded-md pl-8 pr-7 py-1.5 text-xs text-[#F1F5F9] placeholder-[#64748B] focus:outline-none focus:border-[#3B82F6]"
            />
            {logSearch && (
              <button
                type="button"
                onClick={() => setLogSearch('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-[#64748B] hover:text-[#F1F5F9] cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>

          <div className="flex items-center justify-between gap-1">
            <div className="inline-flex items-center gap-1">
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'manual', label: 'Manual' },
                  { id: 'agent', label: 'Agent' },
                ] as const
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setSourceFilter(item.id)}
                  className={`px-2 py-0.5 rounded border text-[10px] font-medium transition-colors cursor-pointer ${
                    sourceFilter === item.id
                      ? 'bg-[#181C24] border-[#3B82F6]/70 text-[#F1F5F9]'
                      : 'bg-[#0B0D11] border-[#242A35] text-[#94A3B8] hover:text-[#F1F5F9]'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
            <span className="text-[10px] font-mono text-[#64748B] tabular-nums">
              {filteredCheckpoints.length} commits
            </span>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-[#1A1F29]">
          {filteredCheckpoints.length === 0 ? (
            <div className="p-5 text-center text-xs text-[#64748B]">
              No matching commits found.
            </div>
          ) : (
            filteredCheckpoints.map((cp) => {
              const idx = checkpoints.findIndex((c) => c.id === cp.id);
              const parent = idx >= 0 && idx + 1 < checkpoints.length ? checkpoints[idx + 1] : undefined;
              const stats = computeCommitStats(cp, parent);
              const hash = getShortHash(cp);
              const isSelected = cp.id === activeCheckpoint.id;
              const isHead = idx === 0;

              return (
                <button
                  key={cp.id}
                  type="button"
                  onClick={() => onSelectCheckpointId(cp.id)}
                  className={`w-full text-left px-3 py-2.5 transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-[#181C24] text-[#F1F5F9]'
                      : 'hover:bg-[#141820] text-[#CBD5E1]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <GitCommit
                        className={`w-3.5 h-3.5 shrink-0 ${
                          isSelected ? 'text-[#60A5FA]' : 'text-[#64748B]'
                        }`}
                      />
                      <span className="font-mono text-[11px] text-[#60A5FA]">{hash}</span>
                      {isHead && (
                        <span className="px-1.5 py-0.2 rounded bg-[#3B82F6]/20 border border-[#3B82F6]/40 text-[9px] font-mono font-semibold text-[#60A5FA]">
                          HEAD
                        </span>
                      )}
                      {cp.source === 'agent' && (
                        <span className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded bg-indigo-950/60 border border-indigo-700/40 text-[9px] font-mono text-indigo-300">
                          <Sparkles className="w-2.5 h-2.5" />
                          agent
                        </span>
                      )}
                    </div>
                    <span className="text-[10px] font-mono text-[#64748B] tabular-nums shrink-0">
                      {Object.keys(cp.files).length}f
                    </span>
                  </div>

                  <p className="mt-1 text-xs text-[#E2E8F0] leading-snug line-clamp-2">
                    {cp.message}
                  </p>

                  <div className="mt-1.5 flex items-center justify-between gap-2 text-[10px] font-mono text-[#64748B] tabular-nums">
                    <span className="truncate">{formatCommitTime(cp.timestamp)}</span>
                    <span className="flex items-center gap-1.5 shrink-0">
                      {stats.added > 0 && <span className="text-emerald-400">+{stats.added}</span>}
                      {stats.modified > 0 && <span className="text-amber-400">~{stats.modified}</span>}
                      {stats.deleted > 0 && <span className="text-red-400">-{stats.deleted}</span>}
                    </span>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>

      {/* RIGHT: Commit File Browser & Historical State Inspector */}
      <div className="flex flex-col min-w-0 min-h-0 bg-[#0B0D11]">
        {/* Commit Summary Header */}
        <div className="px-4 py-3 border-b border-[#242A35] bg-[#12151B] flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="font-mono text-xs font-semibold text-[#60A5FA]">{activeHash}</span>
              <span className="text-xs font-semibold text-[#F1F5F9] break-words">
                {activeCheckpoint.message}
              </span>
            </div>
            <div className="flex items-center gap-3 text-[11px] font-mono text-[#64748B] tabular-nums">
              <span>{formatCommitTime(activeCheckpoint.timestamp)}</span>
              <span>·</span>
              <span>{Object.keys(activeCheckpoint.files).length} files in snapshot</span>
              <span>·</span>
              <span>{changedCount} changed vs parent</span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {confirmRestoreAll ? (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    restoreCheckpoint(activeCheckpoint.id);
                    setConfirmRestoreAll(false);
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-amber-600 hover:bg-amber-500 text-xs font-medium text-white transition-colors whitespace-nowrap cursor-pointer"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>Confirm Revert All</span>
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmRestoreAll(false)}
                  className="px-2 py-1.5 rounded-md border border-[#242A35] bg-[#181C24] text-xs text-[#94A3B8] hover:text-[#F1F5F9] cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmRestoreAll(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-[#242A35] bg-[#181C24] hover:border-[#3B82F6]/60 text-xs font-medium text-[#E2E8F0] transition-colors whitespace-nowrap cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5 text-[#60A5FA]" />
                <span>Revert Workspace to Commit</span>
              </button>
            )}
          </div>
        </div>

        {/* Files Strip & File State Controls */}
        <div className="px-4 py-2 border-b border-[#242A35] bg-[#0F1218] space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setFileListFilter('all')}
                className={`px-2 py-0.5 rounded border text-[11px] transition-colors cursor-pointer ${
                  fileListFilter === 'all'
                    ? 'bg-[#181C24] border-[#3B82F6]/70 text-[#F1F5F9]'
                    : 'bg-[#0B0D11] border-[#242A35] text-[#94A3B8] hover:text-[#F1F5F9]'
                }`}
              >
                All Snapshot Files ({commitFiles.length})
              </button>
              <button
                type="button"
                onClick={() => setFileListFilter('changed')}
                className={`px-2 py-0.5 rounded border text-[11px] transition-colors cursor-pointer ${
                  fileListFilter === 'changed'
                    ? 'bg-[#181C24] border-[#3B82F6]/70 text-[#F1F5F9]'
                    : 'bg-[#0B0D11] border-[#242A35] text-[#94A3B8] hover:text-[#F1F5F9]'
                }`}
              >
                Changed ({changedCount})
              </button>
            </div>

            <div className="flex items-center gap-1 p-0.5 rounded-md bg-[#0B0D11] border border-[#242A35]">
              <button
                type="button"
                onClick={() => setInspectorView('snapshot')}
                className={`inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  inspectorView === 'snapshot'
                    ? 'bg-[#181C24] text-[#F1F5F9]'
                    : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                }`}
              >
                <Eye className="w-3 h-3" />
                <span>Snapshot</span>
              </button>
              <button
                type="button"
                onClick={() => setInspectorView('diff-current')}
                className={`inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  inspectorView === 'diff-current'
                    ? 'bg-[#181C24] text-[#F1F5F9]'
                    : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                }`}
              >
                <FileDiff className="w-3 h-3" />
                <span>vs Working</span>
              </button>
              <button
                type="button"
                onClick={() => setInspectorView('diff-parent')}
                disabled={!parentCheckpoint}
                className={`inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium transition-colors whitespace-nowrap disabled:opacity-40 cursor-pointer ${
                  inspectorView === 'diff-parent'
                    ? 'bg-[#181C24] text-[#F1F5F9]'
                    : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                }`}
              >
                <FileDiff className="w-3 h-3" />
                <span>vs Parent</span>
              </button>
            </div>
          </div>

          {/* Clickable file tabs within this commit */}
          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
            {visibleCommitFiles.map((entry) => {
              const isSelected = selectedEntry?.path === entry.path;
              const statusTag =
                entry.status === 'added'
                  ? { label: 'A', cls: 'text-emerald-400' }
                  : entry.status === 'modified'
                  ? { label: 'M', cls: 'text-amber-400' }
                  : entry.status === 'deleted'
                  ? { label: 'D', cls: 'text-red-400' }
                  : null;

              return (
                <button
                  key={entry.path}
                  type="button"
                  onClick={() => setSelectedFilePath(entry.path)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-xs font-mono whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-[#181C24] border-[#3B82F6] text-[#F1F5F9]'
                      : 'bg-[#0B0D11] border-[#242A35] text-[#94A3B8] hover:text-[#F1F5F9] hover:border-[#333C4B]'
                  }`}
                >
                  <FileCode2 className="w-3 h-3 text-[#64748B]" />
                  <span>{entry.path}</span>
                  {statusTag && (
                    <span className={`text-[10px] font-semibold ${statusTag.cls}`}>
                      {statusTag.label}
                    </span>
                  )}
                  {entry.differsFromWorking && (
                    <span
                      title="Differs from current working file"
                      className="text-[10px] text-[#60A5FA]"
                    >
                      •
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* Selected Historical File Action Subbar */}
        {selectedEntry && (
          <div className="px-4 py-2 border-b border-[#242A35] bg-[#12151B]/60 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0 text-xs">
              <span className="font-mono text-[#F1F5F9] truncate">{selectedEntry.path}</span>
              <span className="font-mono text-[11px] text-[#64748B] whitespace-nowrap tabular-nums">
                {selectedEntry.snapshotContent !== undefined
                  ? `${selectedEntry.snapshotContent.split('\n').length} lines @ ${activeHash}`
                  : `Deleted in ${activeHash}`}
              </span>
              {inspectorView === 'diff-current' && (
                <span className="font-mono text-[11px] tabular-nums whitespace-nowrap">
                  <span className="text-emerald-400">+{currentDiffStats.added}</span>{' '}
                  <span className="text-red-400">-{currentDiffStats.removed}</span>
                </span>
              )}
              {inspectorView === 'diff-parent' && parentCheckpoint && (
                <span className="font-mono text-[11px] tabular-nums whitespace-nowrap">
                  <span className="text-emerald-400">+{parentDiffStats.added}</span>{' '}
                  <span className="text-red-400">-{parentDiffStats.removed}</span>
                </span>
              )}
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => onOpenFileInEditor(selectedEntry.path)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#242A35] bg-[#181C24] hover:border-[#333C4B] text-[11px] text-[#CBD5E1] transition-colors cursor-pointer"
              >
                <Code2 className="w-3 h-3" />
                <span>Open in Editor</span>
              </button>
              {selectedEntry.snapshotContent !== undefined && (
                <button
                  type="button"
                  disabled={!selectedEntry.differsFromWorking}
                  onClick={() =>
                    restoreFileFromCheckpoint(activeCheckpoint.id, selectedEntry.path)
                  }
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#3B82F6] hover:bg-[#2563EB] disabled:opacity-40 disabled:cursor-not-allowed text-[11px] font-medium text-white transition-colors cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>
                    {selectedEntry.differsFromWorking
                      ? `Revert File to ${activeHash}`
                      : 'Matches Working File'}
                  </span>
                </button>
              )}
            </div>
          </div>
        )}

        {/* Code / Diff Viewport */}
        <div className="flex-1 overflow-auto font-mono text-xs leading-6 bg-[#0B0D11]">
          {!selectedEntry ? (
            <div className="p-6 text-center text-[#64748B]">Select a file to inspect its state.</div>
          ) : inspectorView === 'snapshot' ? (
            selectedEntry.snapshotContent !== undefined ? (
              <div className="min-w-max py-2">
                {selectedEntry.snapshotContent.split('\n').map((line, i) => (
                  <div
                    key={i}
                    className="flex hover:bg-[#12151B] px-2"
                  >
                    <span className="w-12 pr-3 text-right select-none text-[#475569] tabular-nums shrink-0">
                      {i + 1}
                    </span>
                    <span className="text-[#E2E8F0] whitespace-pre">{line || ' '}</span>
                  </div>
                ))}
              </div>
            ) : (
              <div className="p-6 text-center text-[#94A3B8]">
                This file was deleted in commit <span className="text-[#60A5FA]">{activeHash}</span>.
              </div>
            )
          ) : inspectorView === 'diff-current' ? (
            !selectedEntry.differsFromWorking ? (
              <div className="p-6 text-center text-[#94A3B8]">
                Working copy of <span className="text-[#F1F5F9]">{selectedEntry.path}</span> is
                identical to commit <span className="text-[#60A5FA]">{activeHash}</span>.
              </div>
            ) : (
              <div className="min-w-max py-2">
                {diffVsCurrent.map((line, i) => (
                  <div
                    key={i}
                    className={`flex px-3 whitespace-pre ${
                      line.type === 'added'
                        ? 'bg-emerald-950/35 text-emerald-200'
                        : line.type === 'removed'
                        ? 'bg-red-950/35 text-red-200'
                        : 'text-[#94A3B8]'
                    }`}
                  >
                    <span className="w-10 pr-2 text-right select-none text-[#475569] tabular-nums shrink-0">
                      {line.oldLine ?? ''}
                    </span>
                    <span className="w-10 pr-2 text-right select-none text-[#475569] tabular-nums shrink-0">
                      {line.newLine ?? ''}
                    </span>
                    <span className="w-4 select-none shrink-0">
                      {line.type === 'added' ? '+' : line.type === 'removed' ? '-' : ' '}
                    </span>
                    <span>{line.text || ' '}</span>
                  </div>
                ))}
              </div>
            )
          ) : (
            <div className="min-w-max py-2">
              {diffVsParent.every((l) => l.type === 'same') ? (
                <div className="p-6 text-center text-[#94A3B8]">
                  No changes to <span className="text-[#F1F5F9]">{selectedEntry.path}</span> in this
                  commit relative to its parent.
                </div>
              ) : (
                diffVsParent.map((line, i) => (
                  <div
                    key={i}
                    className={`flex px-3 whitespace-pre ${
                      line.type === 'added'
                        ? 'bg-emerald-950/35 text-emerald-200'
                        : line.type === 'removed'
                        ? 'bg-red-950/35 text-red-200'
                        : 'text-[#94A3B8]'
                    }`}
                  >
                    <span className="w-10 pr-2 text-right select-none text-[#475569] tabular-nums shrink-0">
                      {line.oldLine ?? ''}
                    </span>
                    <span className="w-10 pr-2 text-right select-none text-[#475569] tabular-nums shrink-0">
                      {line.newLine ?? ''}
                    </span>
                    <span className="w-4 select-none shrink-0">
                      {line.type === 'added' ? '+' : line.type === 'removed' ? '-' : ' '}
                    </span>
                    <span>{line.text || ' '}</span>
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
