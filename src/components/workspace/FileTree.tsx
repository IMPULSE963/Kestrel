import React, { useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  FileCode2,
  FileJson,
  FilePlus,
  FileText,
  Folder,
  FolderOpen,
  Pencil,
  Trash2,
  X,
} from 'lucide-react';
import { WorkspaceFile } from '../../types';
import { FileTreeNode } from '../../lib/glob';

export interface FileTreeProps {
  nodes: FileTreeNode[];
  activeFileId: string;
  highlightedFileId?: string | null;
  modifiedPaths: Set<string>;
  collapsedDirs: Set<string>;
  forceExpandAll?: boolean;
  canDelete: boolean;
  renamingId: string | null;
  renameValue: string;
  onToggleDir: (dirPath: string) => void;
  onSelectFile: (fileId: string) => void;
  onStartRename: (file: WorkspaceFile) => void;
  onRenameChange: (value: string) => void;
  onCommitRename: (fileId: string, newPath: string) => void;
  onCancelRename: () => void;
  onDeleteFile: (fileId: string) => void;
  onCreateFileInFolder: (folderPath: string) => void;
}

export function getFileIcon(language: WorkspaceFile['language']) {
  switch (language) {
    case 'json':
      return <FileJson className="w-3.5 h-3.5 shrink-0 text-amber-400/80" />;
    case 'markdown':
    case 'text':
      return <FileText className="w-3.5 h-3.5 shrink-0 text-sky-400/80" />;
    default:
      return <FileCode2 className="w-3.5 h-3.5 shrink-0 text-[#60A5FA]/85" />;
  }
}

export function FileTree({
  nodes,
  activeFileId,
  highlightedFileId,
  modifiedPaths,
  collapsedDirs,
  forceExpandAll = false,
  canDelete,
  renamingId,
  renameValue,
  onToggleDir,
  onSelectFile,
  onStartRename,
  onRenameChange,
  onCommitRename,
  onCancelRename,
  onDeleteFile,
  onCreateFileInFolder,
}: FileTreeProps) {
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);

  const renderNodes = (items: FileTreeNode[], depth: number): React.ReactNode => {
    return items.map((node) => {
      if (node.kind === 'folder') {
        const isOpen = forceExpandAll || !collapsedDirs.has(node.path);
        return (
          <div key={`dir:${node.path}`} role="treeitem" aria-expanded={isOpen}>
            <div
              style={{ paddingLeft: `${8 + depth * 14}px` }}
              className="group flex items-center justify-between gap-1 pr-2 py-1.5 text-xs text-[#94A3B8] hover:text-[#F1F5F9] hover:bg-[#181C24]/40 transition-colors"
            >
              <button
                type="button"
                onClick={() => onToggleDir(node.path)}
                className="flex items-center gap-1.5 min-w-0 flex-1 text-left cursor-pointer"
              >
                {isOpen ? (
                  <ChevronDown className="w-3 h-3 text-[#64748B] shrink-0" />
                ) : (
                  <ChevronRight className="w-3 h-3 text-[#64748B] shrink-0" />
                )}
                {isOpen ? (
                  <FolderOpen className="w-3.5 h-3.5 text-[#60A5FA]/75 shrink-0" />
                ) : (
                  <Folder className="w-3.5 h-3.5 text-[#64748B] shrink-0" />
                )}
                <span className="font-mono truncate">{node.name}</span>
              </button>

              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => onCreateFileInFolder(node.path)}
                  title={`New file inside ${node.path}/`}
                  className="opacity-0 group-hover:opacity-100 p-0.5 text-[#64748B] hover:text-[#60A5FA] transition-opacity cursor-pointer"
                >
                  <FilePlus className="w-3 h-3" />
                </button>
                <span className="font-mono text-[10px] text-[#64748B] tabular-nums min-w-[14px] text-right">
                  {node.fileCount}
                </span>
              </div>
            </div>

            {isOpen && (
              <div role="group" className="relative">
                <span
                  aria-hidden="true"
                  style={{ left: `${14 + depth * 14}px` }}
                  className="pointer-events-none absolute top-0 bottom-0 w-px bg-[#1E2430]"
                />
                {renderNodes(node.children, depth + 1)}
              </div>
            )}
          </div>
        );
      }

      const file = node.file;
      const isActive = file.id === activeFileId;
      const isModified = modifiedPaths.has(file.path);
      const isRenaming = renamingId === file.id;
      const isHighlighted = highlightedFileId === file.id;
      const isConfirmingDelete = pendingDeleteId === file.id;

      return (
        <div
          key={file.id}
          role="treeitem"
          aria-selected={isActive}
          style={{ paddingLeft: `${10 + depth * 14}px` }}
          className={`group flex items-center justify-between gap-1.5 pr-2 py-1.5 text-xs transition-colors ${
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
                onCommitRename(file.id, renameValue);
              }}
              className="flex items-center gap-1 flex-1 min-w-0"
            >
              <input
                type="text"
                autoFocus
                value={renameValue}
                onChange={(e) => onRenameChange(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') onCancelRename();
                }}
                onBlur={onCancelRename}
                className="flex-1 min-w-0 bg-[#0B0D11] border border-[#3B82F6] rounded px-1.5 py-0.5 text-xs font-mono text-[#F1F5F9] focus:outline-none"
              />
            </form>
          ) : (
            <button
              type="button"
              onClick={() => {
                setPendingDeleteId(null);
                onSelectFile(file.id);
              }}
              title={file.path}
              className="flex items-center gap-2 flex-1 min-w-0 text-left cursor-pointer"
            >
              {getFileIcon(file.language)}
              <span className="font-mono truncate">{node.name}</span>
            </button>
          )}

          <div className="flex items-center gap-1 shrink-0">
            {isConfirmingDelete ? (
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => {
                    onDeleteFile(file.id);
                    setPendingDeleteId(null);
                  }}
                  title="Confirm delete file"
                  className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-red-950/70 border border-red-800/60 text-[10px] font-medium text-red-200 hover:bg-red-900/80 cursor-pointer"
                >
                  <Check className="w-2.5 h-2.5" />
                  <span>Del</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPendingDeleteId(null)}
                  title="Cancel delete"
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
                    setPendingDeleteId(null);
                    onStartRename(file);
                  }}
                  title="Rename file"
                  className="opacity-0 group-hover:opacity-100 p-0.5 text-[#64748B] hover:text-[#F1F5F9] transition-opacity cursor-pointer"
                >
                  <Pencil className="w-3 h-3" />
                </button>
                {canDelete && (
                  <button
                    type="button"
                    onClick={() => setPendingDeleteId(file.id)}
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
    });
  };

  return (
    <div role="tree" aria-label="Project file tree">
      {renderNodes(nodes, 0)}
    </div>
  );
}
