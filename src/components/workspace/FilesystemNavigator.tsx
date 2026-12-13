import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  Check,
  ChevronsDownUp,
  ChevronsUpDown,
  CloudUpload,
  FilePlus,
  FolderOpen,
  FolderTree,
  HardDrive,
  HelpCircle,
  List,
  Loader2,
  Pencil,
  RotateCcw,
  Search,
  Settings2,
  Trash2,
  X,
} from 'lucide-react';
import { MountedDriveDirectory, WorkspaceFile } from '../../types';
import { buildFileTree, FileTreeNode, filterFilesByGlob } from '../../lib/glob';
import { FileTree, getFileIcon } from './FileTree';
import { AnimatedSyncIcon } from './AnimatedSyncIcon';

export interface FilesystemNavigatorProps {
  files: WorkspaceFile[];
  activeFileId: string;
  modifiedPaths: Set<string>;
  directoryFocus?: { path: string; nonce: number } | null;
  onSelectFile: (fileId: string) => void;
  onCreateFile: (path: string, initialContent?: string) => void;
  onRenameFile: (fileId: string, newPath: string) => void;
  onDeleteFile: (fileId: string) => void;
  onExportZip: () => void;
  exportingZip?: boolean;
  onOpenWorkspaceSettings: () => void;
  onResetWorkspace: () => void;
  onOpenDriveFolderPicker?: () => void;
  mountedDriveCount?: number;
  mountedDirectories?: MountedDriveDirectory[];
  onToggleMountedAutoSync?: (mountRootPath: string) => void;
  onPushMountedDirectory?: (mount: MountedDriveDirectory) => void;
}

const GLOB_PRESETS: Array<{ label: string; pattern: string; title: string }> = [
  { label: 'All', pattern: '', title: 'Show all project files' },
  { label: '**/*.ts', pattern: '**/*.ts', title: 'All TypeScript files' },
  { label: 'src/**', pattern: 'src/**', title: 'All files inside src/' },
  { label: '*.{json,md}', pattern: '*.{json,md}', title: 'JSON and Markdown config/docs' },
];

const GLOB_CHEATSHEET: Array<{ pattern: string; desc: string }> = [
  { pattern: '**/*.ts', desc: 'TypeScript files in any directory' },
  { pattern: 'src/*.ts', desc: 'Direct children of src/' },
  { pattern: '*.{ts,json}', desc: 'Multiple extensions with braces' },
  { pattern: 'src/**, !**/*.test.ts', desc: 'Include & exclude with comma + !' },
  { pattern: '!*.md', desc: 'Exclude Markdown files' },
];

function collectFolderPaths(nodes: FileTreeNode[]): string[] {
  const dirs: string[] = [];
  for (const node of nodes) {
    if (node.kind === 'folder') {
      dirs.push(node.path);
      dirs.push(...collectFolderPaths(node.children));
    }
  }
  return dirs;
}

function getStarterTemplateForPath(filePath: string): string {
  const lower = filePath.toLowerCase();
  if (lower.endsWith('.json')) {
    return '{\n  "name": "kestrel-config"\n}\n';
  }
  if (lower.endsWith('.md')) {
    const title = filePath.split('/').pop()?.replace(/\.md$/i, '') || 'Notes';
    return `# ${title}\n\n`;
  }
  if (lower.endsWith('.py')) {
    return '# Created in Kestrel Workspace\n\ndef main() -> None:\n    pass\n';
  }
  if (lower.endsWith('.css')) {
    return '/* Created in Kestrel Workspace */\n';
  }
  return '// Created in Kestrel Workspace\n';
}

export function FilesystemNavigator({
  files,
  activeFileId,
  modifiedPaths,
  directoryFocus,
  onSelectFile,
  onCreateFile,
  onRenameFile,
  onDeleteFile,
  onExportZip,
  exportingZip = false,
  onOpenWorkspaceSettings,
  onResetWorkspace,
  onOpenDriveFolderPicker,
  mountedDriveCount = 0,
  mountedDirectories = [],
  onToggleMountedAutoSync,
  onPushMountedDirectory,
}: FilesystemNavigatorProps) {
  const [query, setQuery] = useState('');
  const [onlyModified, setOnlyModified] = useState(false);
  const [viewMode, setViewMode] = useState<'tree' | 'flat'>('tree');
  const [collapsedDirs, setCollapsedDirs] = useState<Set<string>>(() => new Set());
  const [showGlobHelp, setShowGlobHelp] = useState(false);
  const [showNewFileInput, setShowNewFileInput] = useState(false);
  const [newFilePath, setNewFilePath] = useState('');
  const [newFileError, setNewFileError] = useState<string | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [flatPendingDeleteId, setFlatPendingDeleteId] = useState<string | null>(null);
  const [highlightedIdx, setHighlightedIdx] = useState<number>(-1);

  const searchInputRef = useRef<HTMLInputElement>(null);
  const newFileInputRef = useRef<HTMLInputElement>(null);

  const globResult = useMemo(() => filterFilesByGlob(files, query), [files, query]);

  const visibleFiles = useMemo(() => {
    if (!onlyModified) return globResult.matches;
    return globResult.matches.filter((f) => modifiedPaths.has(f.path));
  }, [globResult.matches, onlyModified, modifiedPaths]);

  const fileTree = useMemo(() => buildFileTree(visibleFiles), [visibleFiles]);
  const allFolderPaths = useMemo(() => collectFolderPaths(fileTree), [fileTree]);

  const isFiltered = Boolean(query.trim()) || onlyModified;

  // Detect if current query is a scoped directory filter (e.g. "src/**")
  const scopedDir = useMemo(() => {
    const trimmed = query.trim();
    const match = trimmed.match(/^([^*?{},!]+)\/\*\*$/);
    return match ? match[1] : null;
  }, [query]);

  // Flat ordered list of visible files matching display order for keyboard navigation
  const orderedVisibleFiles = useMemo(() => {
    if (viewMode === 'flat') {
      return [...visibleFiles].sort((a, b) => a.path.localeCompare(b.path));
    }
    const list: WorkspaceFile[] = [];
    const walk = (nodes: FileTreeNode[]) => {
      for (const node of nodes) {
        if (node.kind === 'folder') {
          if (isFiltered || !collapsedDirs.has(node.path)) {
            walk(node.children);
          }
        } else {
          list.push(node.file);
        }
      }
    };
    walk(fileTree);
    return list;
  }, [viewMode, visibleFiles, fileTree, collapsedDirs, isFiltered]);

  useEffect(() => {
    setHighlightedIdx(query.trim() && orderedVisibleFiles.length > 0 ? 0 : -1);
  }, [query, onlyModified, orderedVisibleFiles.length]);

  // Respond to parent-directory click navigation from WorkspaceBreadcrumbs
  useEffect(() => {
    if (!directoryFocus) return;
    const cleanDir = directoryFocus.path.replace(/^\/+|\/+$/g, '');
    setOnlyModified(false);
    setViewMode('tree');
    if (!cleanDir) {
      setQuery('');
      setCollapsedDirs(new Set());
      return;
    }
    setQuery(`${cleanDir}/**`);
    const parts = cleanDir.split('/');
    setCollapsedDirs((prev) => {
      const next = new Set(prev);
      let acc = '';
      for (const part of parts) {
        acc = acc ? `${acc}/${part}` : part;
        next.delete(acc);
      }
      return next;
    });
  }, [directoryFocus]);

  const toggleDir = (dirPath: string) => {
    setCollapsedDirs((prev) => {
      const next = new Set(prev);
      if (next.has(dirPath)) {
        next.delete(dirPath);
      } else {
        next.add(dirPath);
      }
      return next;
    });
  };

  const handleToggleCollapseAll = () => {
    if (allFolderPaths.length === 0) return;
    if (collapsedDirs.size >= allFolderPaths.length) {
      setCollapsedDirs(new Set());
    } else {
      setCollapsedDirs(new Set(allFolderPaths));
    }
  };

  const handleCreateFileInFolder = (folderPath: string) => {
    setCollapsedDirs((prev) => {
      const next = new Set(prev);
      next.delete(folderPath);
      return next;
    });
    setNewFilePath(`${folderPath}/`);
    setNewFileError(null);
    setShowNewFileInput(true);
    requestAnimationFrame(() => {
      const el = newFileInputRef.current;
      if (el) {
        el.focus();
        el.setSelectionRange(el.value.length, el.value.length);
      }
    });
  };

  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (orderedVisibleFiles.length === 0) return;
      setHighlightedIdx((prev) =>
        prev < orderedVisibleFiles.length - 1 ? prev + 1 : 0
      );
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (orderedVisibleFiles.length === 0) return;
      setHighlightedIdx((prev) =>
        prev > 0 ? prev - 1 : orderedVisibleFiles.length - 1
      );
    } else if (e.key === 'Enter') {
      if (orderedVisibleFiles.length > 0) {
        e.preventDefault();
        const target =
          orderedVisibleFiles[highlightedIdx >= 0 ? highlightedIdx : 0];
        if (target) {
          onSelectFile(target.id);
        }
      }
    } else if (e.key === 'Escape') {
      if (query) {
        e.preventDefault();
        setQuery('');
      } else if (showGlobHelp) {
        e.preventDefault();
        setShowGlobHelp(false);
      }
    }
  };

  const handleCreateSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = newFilePath
      .trim()
      .replace(/\\/g, '/')
      .replace(/^\/+|\/+$/g, '');
    if (!cleaned) return;

    if (files.some((f) => f.path.toLowerCase() === cleaned.toLowerCase())) {
      setNewFileError(`"${cleaned}" already exists.`);
      return;
    }

    onCreateFile(cleaned, getStarterTemplateForPath(cleaned));
    setNewFilePath('');
    setNewFileError(null);
    setShowNewFileInput(false);
  };

  const highlightedFileId =
    highlightedIdx >= 0 ? orderedVisibleFiles[highlightedIdx]?.id ?? null : null;

  const renderFlatRow = (file: WorkspaceFile) => {
    const isActive = file.id === activeFileId;
    const isModified = modifiedPaths.has(file.path);
    const isRenaming = renamingId === file.id;
    const isHighlighted = highlightedFileId === file.id;
    const isConfirmingDelete = flatPendingDeleteId === file.id;
    const dirPrefix = file.path.includes('/')
      ? file.path.slice(0, file.path.lastIndexOf('/') + 1)
      : '';
    const baseName = file.path.includes('/')
      ? file.path.slice(file.path.lastIndexOf('/') + 1)
      : file.path;

    return (
      <div
        key={file.id}
        className={`group flex items-center justify-between gap-1.5 px-2.5 py-1.5 text-xs transition-colors ${
          isActive
            ? 'bg-[#181C24] text-[#F1F5F9]'
            : isHighlighted
            ? 'bg-[#1D283A]/70 text-[#F1F5F9]'
            : 'text-[#94A3B8] hover:bg-[#181C24]/50 hover:text-[#F1F5F9]'
        }`}
      >
        {isRenaming ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              onRenameFile(file.id, renameValue);
              setRenamingId(null);
            }}
            className="flex items-center gap-1 flex-1 min-w-0"
          >
            <input
              type="text"
              autoFocus
              value={renameValue}
              onChange={(e) => setRenameValue(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') setRenamingId(null);
              }}
              onBlur={() => setRenamingId(null)}
              className="flex-1 min-w-0 bg-[#0B0D11] border border-[#3B82F6] rounded px-1.5 py-0.5 text-xs font-mono text-[#F1F5F9] focus:outline-none"
            />
          </form>
        ) : (
          <button
            type="button"
            onClick={() => {
              setFlatPendingDeleteId(null);
              onSelectFile(file.id);
            }}
            title={file.path}
            className="flex items-center gap-2 flex-1 min-w-0 text-left cursor-pointer"
          >
            {getFileIcon(file.language)}
            <span className="font-mono truncate">
              {dirPrefix && <span className="text-[#64748B]">{dirPrefix}</span>}
              <span>{baseName}</span>
            </span>
          </button>
        )}

        <div className="flex items-center gap-1 shrink-0">
          {isConfirmingDelete ? (
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => {
                  onDeleteFile(file.id);
                  setFlatPendingDeleteId(null);
                }}
                className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-red-950/70 border border-red-800/60 text-[10px] font-medium text-red-200 hover:bg-red-900/80 cursor-pointer"
              >
                <Check className="w-2.5 h-2.5" />
                <span>Del</span>
              </button>
              <button
                type="button"
                onClick={() => setFlatPendingDeleteId(null)}
                className="p-0.5 text-[#94A3B8] hover:text-[#F1F5F9] cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          ) : (
            <>
              {isModified && (
                <span
                  title="Modified since last checkpoint"
                  className="font-mono text-[11px] font-semibold text-amber-400"
                >
                  M
                </span>
              )}
              <button
                type="button"
                onClick={() => {
                  setFlatPendingDeleteId(null);
                  setRenamingId(file.id);
                  setRenameValue(file.path);
                }}
                title="Rename file"
                className="opacity-0 group-hover:opacity-100 p-0.5 text-[#64748B] hover:text-[#F1F5F9] transition-opacity cursor-pointer"
              >
                <Pencil className="w-3 h-3" />
              </button>
              {files.length > 1 && (
                <button
                  type="button"
                  onClick={() => setFlatPendingDeleteId(file.id)}
                  title="Delete file"
                  className="opacity-0 group-hover:opacity-100 p-0.5 text-[#64748B] hover:text-red-400 transition-opacity cursor-pointer"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              )}
            </>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="flex-1 flex flex-col min-h-0" aria-label="Filesystem Navigator">
      {/* Glob Search + File Creation Controls */}
      <div className="p-2.5 border-b border-[#242A35] space-y-2">
        <div className="flex items-center gap-1.5">
          <div className="relative flex-1 min-w-0">
            <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              ref={searchInputRef}
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={handleSearchKeyDown}
              placeholder="Glob or path (e.g. **/*.ts)"
              aria-label="Filter files with glob pattern"
              className="w-full bg-[#0B0D11] border border-[#242A35] rounded-md pl-8 pr-12 py-1.5 text-xs font-mono text-[#F1F5F9] placeholder-[#64748B] placeholder:font-sans focus:outline-none focus:border-[#3B82F6]"
            />
            <div className="absolute right-1.5 top-1/2 -translate-y-1/2 flex items-center gap-1">
              {globResult.isGlob && (
                <span
                  title="Glob pattern matching active"
                  className="text-[9px] font-mono font-semibold tracking-wider text-[#60A5FA] select-none"
                >
                  GLOB
                </span>
              )}
              {query && (
                <button
                  type="button"
                  onClick={() => {
                    setQuery('');
                    searchInputRef.current?.focus();
                  }}
                  title="Clear filter"
                  className="p-0.5 text-[#64748B] hover:text-[#F1F5F9] cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={() => setShowGlobHelp((v) => !v)}
            title="Glob pattern syntax help"
            className={`p-1.5 rounded-md border transition-colors cursor-pointer ${
              showGlobHelp
                ? 'bg-[#1D283A] border-[#3B82F6]/60 text-[#60A5FA]'
                : 'bg-[#181C24] border-[#242A35] text-[#94A3B8] hover:text-[#F1F5F9]'
            }`}
          >
            <HelpCircle className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={() => {
              setShowNewFileInput((v) => !v);
              setNewFilePath(scopedDir ? `${scopedDir}/` : '');
              setNewFileError(null);
            }}
            title="Create new file (supports nested paths like src/utils/helper.ts)"
            className={`p-1.5 rounded-md border transition-colors cursor-pointer ${
              showNewFileInput
                ? 'bg-[#1D283A] border-[#3B82F6]/60 text-[#60A5FA]'
                : 'bg-[#181C24] border-[#242A35] text-[#94A3B8] hover:text-[#F1F5F9]'
            }`}
          >
            <FilePlus className="w-3.5 h-3.5" />
          </button>

          {onOpenDriveFolderPicker && (
            <button
              type="button"
              onClick={onOpenDriveFolderPicker}
              title={
                mountedDriveCount > 0
                  ? `Mount Google Drive folder (${mountedDriveCount} mounted)`
                  : 'Mount remote Google Drive folder'
              }
              className={`p-1.5 rounded-md border transition-colors cursor-pointer ${
                mountedDriveCount > 0
                  ? 'bg-[#1D283A] border-[#3B82F6]/60 text-[#60A5FA]'
                  : 'bg-[#181C24] border-[#242A35] text-[#94A3B8] hover:text-[#F1F5F9]'
              }`}
            >
              <HardDrive className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {/* Quick Glob Presets */}
        <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
          {GLOB_PRESETS.map((preset) => {
            const isSelected = query.trim() === preset.pattern && !onlyModified;
            return (
              <button
                key={preset.label}
                type="button"
                title={preset.title}
                onClick={() => {
                  setQuery(preset.pattern);
                  setOnlyModified(false);
                }}
                className={`px-1.5 py-0.5 rounded border text-[10px] font-mono whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  isSelected
                    ? 'bg-[#181C24] border-[#3B82F6]/70 text-[#F1F5F9]'
                    : 'bg-[#0B0D11] border-[#242A35] text-[#94A3B8] hover:text-[#F1F5F9] hover:border-[#333C4B]'
                }`}
              >
                {preset.label}
              </button>
            );
          })}
          {modifiedPaths.size > 0 && (
            <button
              type="button"
              title="Show only files modified since last checkpoint"
              onClick={() => setOnlyModified((v) => !v)}
              className={`px-1.5 py-0.5 rounded border text-[10px] font-mono whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                onlyModified
                  ? 'bg-amber-950/40 border-amber-500/60 text-amber-300'
                  : 'bg-[#0B0D11] border-[#242A35] text-amber-400/80 hover:text-amber-300'
              }`}
            >
              M ({modifiedPaths.size})
            </button>
          )}
        </div>

        {/* Scoped Directory Banner (when navigated via Breadcrumbs) */}
        {scopedDir && (
          <div className="flex items-center justify-between gap-2 px-2 py-1 rounded border border-[#3B82F6]/40 bg-[#3B82F6]/10 text-[11px]">
            <span className="inline-flex items-center gap-1.5 font-mono text-[#93C5FD] truncate">
              <FolderOpen className="w-3 h-3 shrink-0" />
              <span className="truncate">{scopedDir}/</span>
            </span>
            <button
              type="button"
              onClick={() => setQuery('')}
              className="text-[10px] text-[#93C5FD] hover:text-white whitespace-nowrap cursor-pointer"
            >
              Show all
            </button>
          </div>
        )}

        {/* Glob Syntax Reference Drawer */}
        {showGlobHelp && (
          <div className="rounded-md border border-[#242A35] bg-[#0B0D11] p-2 space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-[#94A3B8]">
                Glob Patterns (click to apply)
              </span>
              <button
                type="button"
                onClick={() => setShowGlobHelp(false)}
                className="text-[#64748B] hover:text-[#F1F5F9] cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
            <div className="space-y-1">
              {GLOB_CHEATSHEET.map((item) => (
                <button
                  key={item.pattern}
                  type="button"
                  onClick={() => {
                    setQuery(item.pattern);
                    setShowGlobHelp(false);
                    searchInputRef.current?.focus();
                  }}
                  className="w-full flex items-center justify-between gap-2 px-1.5 py-1 rounded hover:bg-[#181C24] text-left transition-colors cursor-pointer"
                >
                  <code className="text-[10px] font-mono text-[#60A5FA] whitespace-nowrap">
                    {item.pattern}
                  </code>
                  <span className="text-[10px] text-[#64748B] truncate">
                    {item.desc}
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* New File Inline Input */}
        {showNewFileInput && (
          <form onSubmit={handleCreateSubmit} className="space-y-1">
            <div className="flex items-center gap-1.5">
              <input
                ref={newFileInputRef}
                type="text"
                autoFocus
                value={newFilePath}
                onChange={(e) => {
                  setNewFilePath(e.target.value);
                  if (newFileError) setNewFileError(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    setShowNewFileInput(false);
                    setNewFileError(null);
                  }
                }}
                placeholder="src/utils/helper.ts"
                className="flex-1 min-w-0 bg-[#0B0D11] border border-[#3B82F6] rounded px-2 py-1 text-xs font-mono text-[#F1F5F9] focus:outline-none"
              />
              <button
                type="submit"
                className="px-2 py-1 rounded bg-[#3B82F6] hover:bg-[#2563EB] text-xs font-medium text-white cursor-pointer"
              >
                Add
              </button>
            </div>
            {newFileError && (
              <p className="text-[10px] font-mono text-red-400">{newFileError}</p>
            )}
          </form>
        )}
      </div>

      {/* Match Count + Collapse/Expand + Tree/Flat Toggle */}
      <div className="px-3 py-1.5 border-b border-[#242A35]/70 bg-[#0F1218] flex items-center justify-between gap-2">
        <span className="text-[11px] font-mono text-[#64748B] tabular-nums truncate">
          {isFiltered
            ? `${visibleFiles.length} of ${files.length} files`
            : `${files.length} files · ${allFolderPaths.length} dirs`}
        </span>
        <div className="flex items-center gap-1 shrink-0">
          {viewMode === 'tree' && allFolderPaths.length > 0 && !isFiltered && (
            <button
              type="button"
              onClick={handleToggleCollapseAll}
              title={
                collapsedDirs.size >= allFolderPaths.length
                  ? 'Expand all folders'
                  : 'Collapse all folders'
              }
              className="p-1 rounded border border-[#242A35] bg-[#0B0D11] text-[#64748B] hover:text-[#F1F5F9] transition-colors cursor-pointer"
            >
              {collapsedDirs.size >= allFolderPaths.length ? (
                <ChevronsUpDown className="w-3 h-3" />
              ) : (
                <ChevronsDownUp className="w-3 h-3" />
              )}
            </button>
          )}
          <div className="inline-flex items-center rounded border border-[#242A35] bg-[#0B0D11] p-0.5">
            <button
              type="button"
              onClick={() => setViewMode('tree')}
              title="Nested directory tree"
              className={`p-1 rounded transition-colors cursor-pointer ${
                viewMode === 'tree'
                  ? 'bg-[#181C24] text-[#F1F5F9]'
                  : 'text-[#64748B] hover:text-[#94A3B8]'
              }`}
            >
              <FolderTree className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={() => setViewMode('flat')}
              title="Flat path list"
              className={`p-1 rounded transition-colors cursor-pointer ${
                viewMode === 'flat'
                  ? 'bg-[#181C24] text-[#F1F5F9]'
                  : 'text-[#64748B] hover:text-[#94A3B8]'
              }`}
            >
              <List className="w-3 h-3" />
            </button>
          </div>
        </div>
      </div>

      {/* Glob Error Banner */}
      {globResult.error && (
        <div className="mx-2.5 mt-2 px-2.5 py-1.5 rounded border border-red-900/60 bg-red-950/30 text-[11px] text-red-300 font-mono">
          {globResult.error}
        </div>
      )}

      {/* Nested FileTree / Flat List Viewport */}
      <div className="flex-1 overflow-y-auto py-1">
        {visibleFiles.length === 0 ? (
          <div className="px-3 py-6 text-center space-y-2">
            <p className="text-xs text-[#94A3B8]">
              No files match{' '}
              <span className="font-mono text-[#F1F5F9]">
                {query.trim() || 'current filter'}
              </span>
            </p>
            <button
              type="button"
              onClick={() => {
                setQuery('');
                setOnlyModified(false);
                searchInputRef.current?.focus();
              }}
              className="px-2.5 py-1 rounded-md border border-[#242A35] bg-[#181C24] hover:border-[#3B82F6]/60 text-xs text-[#E2E8F0] transition-colors cursor-pointer"
            >
              Clear filter
            </button>
          </div>
        ) : viewMode === 'tree' ? (
          <FileTree
            nodes={fileTree}
            activeFileId={activeFileId}
            highlightedFileId={highlightedFileId}
            modifiedPaths={modifiedPaths}
            collapsedDirs={collapsedDirs}
            forceExpandAll={isFiltered}
            canDelete={files.length > 1}
            renamingId={renamingId}
            renameValue={renameValue}
            onToggleDir={toggleDir}
            onSelectFile={onSelectFile}
            onStartRename={(file) => {
              setRenamingId(file.id);
              setRenameValue(file.path);
            }}
            onRenameChange={setRenameValue}
            onCommitRename={(fileId, newPath) => {
              onRenameFile(fileId, newPath);
              setRenamingId(null);
            }}
            onCancelRename={() => setRenamingId(null)}
            onDeleteFile={onDeleteFile}
            onCreateFileInFolder={handleCreateFileInFolder}
          />
        ) : (
          orderedVisibleFiles.map((file) => renderFlatRow(file))
        )}
      </div>

      {/* Mounted Google Drive Cloud Directories & Auto-Sync Status */}
      {mountedDirectories.length > 0 && (
        <div className="border-t border-[#242A35] bg-[#0F1218] px-2.5 py-2 space-y-1.5">
          <div className="flex items-center justify-between text-[10px] font-medium text-[#94A3B8]">
            <span className="inline-flex items-center gap-1">
              <HardDrive className="w-3 h-3 text-[#60A5FA]" />
              <span>Cloud Mounts ({mountedDirectories.length})</span>
            </span>
            {onOpenDriveFolderPicker && (
              <button
                type="button"
                onClick={onOpenDriveFolderPicker}
                className="text-[#60A5FA] hover:underline cursor-pointer"
              >
                + Mount
              </button>
            )}
          </div>
          <div className="space-y-1 max-h-24 overflow-y-auto">
            {mountedDirectories.map((mount) => (
              <div
                key={mount.mountRootPath}
                className="flex items-center justify-between gap-1.5 rounded border border-[#242A35] bg-[#0B0D11] px-2 py-1 text-[10px]"
              >
                <button
                  type="button"
                  onClick={() => setQuery(`${mount.mountRootPath}/**`)}
                  title={`Focus ${mount.mountRootPath}/`}
                  className="min-w-0 flex-1 text-left cursor-pointer"
                >
                  <span className="font-mono text-[#E2E8F0] truncate block">
                    {mount.mountRootPath}/
                  </span>
                  <span
                    className={`truncate block tabular-nums ${
                      mount.syncStatus === 'error'
                        ? 'text-red-400'
                        : mount.syncStatus === 'syncing'
                        ? 'text-[#60A5FA]'
                        : mount.pendingCount > 0
                        ? 'text-amber-300'
                        : 'text-[#64748B]'
                    }`}
                  >
                    {mount.syncStatus === 'syncing'
                      ? 'Syncing to Drive...'
                      : mount.syncStatus === 'pending'
                      ? `${mount.pendingCount} pending push`
                      : mount.syncStatus === 'error'
                      ? 'Sync error'
                      : mount.pendingCount > 0
                      ? `${mount.pendingCount} modified`
                      : 'In sync'}
                  </span>
                </button>
                <div className="flex items-center gap-1 shrink-0">
                  {onPushMountedDirectory &&
                    mount.pendingCount > 0 &&
                    mount.syncStatus !== 'syncing' && (
                      <button
                        type="button"
                        onClick={() => onPushMountedDirectory(mount)}
                        title="Push pending edits to Drive"
                        className="p-0.5 text-amber-300 hover:text-[#60A5FA] cursor-pointer"
                      >
                        <CloudUpload className="w-3 h-3" />
                      </button>
                    )}
                  {onToggleMountedAutoSync && (
                    <button
                      type="button"
                      role="switch"
                      aria-checked={mount.autoSync}
                      aria-label={`Toggle background auto-sync for ${mount.mountRootPath}`}
                      onClick={() => onToggleMountedAutoSync(mount.mountRootPath)}
                      className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border font-medium transition-colors cursor-pointer ${
                        mount.syncStatus === 'syncing'
                          ? 'border-[#3B82F6]/60 bg-[#3B82F6]/15 text-[#93C5FD]'
                          : mount.autoSync
                          ? 'border-emerald-500/50 bg-emerald-950/40 text-emerald-300'
                          : 'border-[#242A35] bg-[#12151B] text-[#94A3B8] hover:text-[#F1F5F9]'
                      }`}
                    >
                      {mount.syncStatus === 'syncing' ? (
                        <AnimatedSyncIcon spinning className="w-2.5 h-2.5 text-[#60A5FA]" />
                      ) : (
                        <span
                          className={`w-1.5 h-1.5 rounded-full ${
                            mount.autoSync ? 'bg-emerald-400' : 'bg-[#475569]'
                          }`}
                        />
                      )}
                      <span>
                        {mount.syncStatus === 'syncing'
                          ? 'Syncing'
                          : mount.autoSync
                          ? 'Auto'
                          : 'Off'}
                      </span>
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Footer Actions */}
      <div className="p-2.5 border-t border-[#242A35] flex items-center justify-between gap-1.5">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={exportingZip}
            onClick={onExportZip}
            title="Export all project files and active configs as a single ZIP archive"
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-[#242A35] bg-[#181C24] hover:border-[#3B82F6]/60 disabled:opacity-50 text-xs text-[#E2E8F0] transition-colors whitespace-nowrap cursor-pointer"
          >
            {exportingZip ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin text-[#60A5FA]" />
            ) : (
              <Archive className="w-3.5 h-3.5 text-[#60A5FA]" />
            )}
            <span>{exportingZip ? 'Zipping...' : 'Export ZIP'}</span>
          </button>
          <button
            type="button"
            onClick={onOpenWorkspaceSettings}
            title="Configure ZIP export and workspace settings"
            className="p-1.5 rounded-md border border-[#242A35] bg-[#181C24] hover:border-[#333C4B] text-[#94A3B8] hover:text-[#F1F5F9] transition-colors cursor-pointer"
          >
            <Settings2 className="w-3.5 h-3.5" />
          </button>
        </div>
        <button
          type="button"
          onClick={onResetWorkspace}
          className="inline-flex items-center gap-1 px-2 py-1.5 rounded-md text-xs text-[#94A3B8] hover:text-[#F1F5F9] transition-colors whitespace-nowrap cursor-pointer"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          <span>Reset</span>
        </button>
      </div>
    </div>
  );
}
