import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  FileCode2,
  Folder,
  FolderOpen,
  FolderRoot,
} from 'lucide-react';
import { WorkspaceFile } from '../../types';

interface WorkspaceBreadcrumbsProps {
  files: WorkspaceFile[];
  activeFile: WorkspaceFile;
  modifiedPaths: Set<string>;
  lineCount: number;
  onSelectFile: (fileId: string) => void;
  onNavigateDirectory: (dirPath: string) => void;
}

export function WorkspaceBreadcrumbs({
  files,
  activeFile,
  modifiedPaths,
  lineCount,
  onSelectFile,
  onNavigateDirectory,
}: WorkspaceBreadcrumbsProps) {
  const [openMenu, setOpenMenu] = useState<string | null>(null);
  const navRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    setOpenMenu(null);
  }, [activeFile.id, activeFile.path]);

  useEffect(() => {
    if (!openMenu) return;
    const onPointerDown = (e: MouseEvent) => {
      if (navRef.current && !navRef.current.contains(e.target as Node)) {
        setOpenMenu(null);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenMenu(null);
    };
    document.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [openMenu]);

  const segments = useMemo(
    () => activeFile.path.split('/').filter(Boolean),
    [activeFile.path]
  );

  const sortedFiles = useMemo(
    () => [...files].sort((a, b) => a.path.localeCompare(b.path)),
    [files]
  );

  const parentDirs = segments.slice(0, -1);
  const fileName = segments[segments.length - 1] || activeFile.path;
  const parentDirPath = parentDirs.join('/');

  const siblingFilesInCurrentDir = useMemo(() => {
    return sortedFiles.filter((f) => {
      const lastSlash = f.path.lastIndexOf('/');
      const dir = lastSlash === -1 ? '' : f.path.slice(0, lastSlash);
      return dir === parentDirPath;
    });
  }, [sortedFiles, parentDirPath]);

  const getFilesInDirectory = (dirPath: string) => {
    if (!dirPath) return sortedFiles;
    const prefix = `${dirPath}/`;
    return sortedFiles.filter((f) => f.path.startsWith(prefix));
  };

  return (
    <nav
      ref={navRef}
      aria-label="Workspace file path"
      className="flex items-center gap-2 min-w-0"
    >
      <ol className="flex items-center gap-0.5 min-w-0">
        {/* Root Project Directory Segment */}
        <li className="relative shrink-0">
          <button
            type="button"
            onClick={() => {
              onNavigateDirectory('');
              setOpenMenu(null);
            }}
            title="Navigate to workspace root in File Explorer"
            className="inline-flex items-center gap-1 px-1.5 py-1 rounded text-xs font-mono text-[#94A3B8] hover:text-[#F1F5F9] hover:bg-[#181C24] transition-colors whitespace-nowrap cursor-pointer"
          >
            <FolderRoot className="w-3.5 h-3.5 text-[#64748B]" />
            <span>workspace</span>
          </button>
        </li>

        {/* Parent Directory Segments (click navigates Explorer; chevron lists files) */}
        {parentDirs.map((dirSegment, idx) => {
          const fullDirPath = parentDirs.slice(0, idx + 1).join('/');
          const menuId = `dir:${fullDirPath}`;
          const isOpen = openMenu === menuId;
          const dirFiles = getFilesInDirectory(fullDirPath);

          return (
            <React.Fragment key={fullDirPath}>
              <li aria-hidden="true" className="text-[#475569] shrink-0">
                <ChevronRight className="w-3.5 h-3.5" />
              </li>
              <li className="relative shrink-0 flex items-center">
                <button
                  type="button"
                  onClick={() => {
                    onNavigateDirectory(fullDirPath);
                    setOpenMenu(null);
                  }}
                  title={`Open "${fullDirPath}/" directory in File Explorer (${dirFiles.length} file${dirFiles.length === 1 ? '' : 's'})`}
                  className="inline-flex items-center gap-1 pl-1.5 pr-1 py-1 rounded-l text-xs font-mono text-[#94A3B8] hover:text-[#F1F5F9] hover:bg-[#181C24] transition-colors whitespace-nowrap cursor-pointer"
                >
                  {isOpen ? (
                    <FolderOpen className="w-3.5 h-3.5 text-[#60A5FA]" />
                  ) : (
                    <Folder className="w-3.5 h-3.5 text-[#64748B]" />
                  )}
                  <span>{dirSegment}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setOpenMenu((prev) => (prev === menuId ? null : menuId))}
                  aria-label={`List files inside ${fullDirPath}`}
                  aria-expanded={isOpen}
                  className="p-1 rounded-r text-[#64748B] hover:text-[#F1F5F9] hover:bg-[#181C24] transition-colors cursor-pointer"
                >
                  <ChevronDown className="w-3 h-3" />
                </button>

                {isOpen && (
                  <div className="absolute left-0 top-full mt-1 z-40 w-60 max-h-64 overflow-y-auto rounded-md border border-[#242A35] bg-[#12151B] shadow-xl py-1">
                    <div className="px-2.5 py-1.5 border-b border-[#242A35]/80 flex items-center justify-between gap-2">
                      <span className="text-[10px] font-mono uppercase tracking-wider text-[#64748B] truncate">
                        {fullDirPath}/
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          onNavigateDirectory(fullDirPath);
                          setOpenMenu(null);
                        }}
                        className="text-[10px] text-[#60A5FA] hover:underline whitespace-nowrap cursor-pointer"
                      >
                        Show in Explorer
                      </button>
                    </div>
                    {dirFiles.map((file) => {
                      const isSelected = file.id === activeFile.id;
                      const relPath = file.path.slice(fullDirPath.length + 1);
                      return (
                        <button
                          key={file.id}
                          type="button"
                          onClick={() => {
                            onSelectFile(file.id);
                            setOpenMenu(null);
                          }}
                          className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 text-left text-xs font-mono transition-colors cursor-pointer ${
                            isSelected
                              ? 'bg-[#181C24] text-[#F1F5F9]'
                              : 'text-[#CBD5E1] hover:bg-[#181C24]/70 hover:text-[#F1F5F9]'
                          }`}
                        >
                          <span className="truncate">{relPath}</span>
                          <span className="flex items-center gap-1 shrink-0">
                            {modifiedPaths.has(file.path) && (
                              <span className="text-[10px] font-semibold text-amber-400">M</span>
                            )}
                            {isSelected && <Check className="w-3 h-3 text-[#60A5FA]" />}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </li>
            </React.Fragment>
          );
        })}

        {/* Active File Leaf Segment */}
        <li aria-hidden="true" className="text-[#475569] shrink-0">
          <ChevronRight className="w-3.5 h-3.5" />
        </li>
        <li className="relative min-w-0">
          <button
            type="button"
            onClick={() => setOpenMenu((prev) => (prev === 'leaf-file' ? null : 'leaf-file'))}
            aria-current="page"
            aria-expanded={openMenu === 'leaf-file'}
            title={`Active file: ${activeFile.path}`}
            className="inline-flex items-center gap-1.5 px-1.5 py-1 rounded text-xs font-mono font-medium text-[#F1F5F9] hover:bg-[#181C24] transition-colors whitespace-nowrap max-w-full cursor-pointer"
          >
            <FileCode2 className="w-3.5 h-3.5 text-[#60A5FA] shrink-0" />
            <span className="truncate">{fileName}</span>
            {modifiedPaths.has(activeFile.path) && (
              <span
                title="Modified since last checkpoint"
                className="text-[10px] font-semibold text-amber-400 shrink-0"
              >
                M
              </span>
            )}
            <ChevronDown className="w-3 h-3 text-[#64748B] shrink-0" />
          </button>

          {openMenu === 'leaf-file' && (
            <div className="absolute left-0 top-full mt-1 z-40 w-60 max-h-64 overflow-y-auto rounded-md border border-[#242A35] bg-[#12151B] shadow-xl py-1">
              <div className="px-2.5 py-1.5 border-b border-[#242A35]/80 text-[10px] font-mono uppercase tracking-wider text-[#64748B]">
                {parentDirPath ? `Siblings in ${parentDirPath}/` : 'Root Files'}
              </div>
              {siblingFilesInCurrentDir.map((file) => {
                const isSelected = file.id === activeFile.id;
                const base = file.path.includes('/')
                  ? file.path.slice(file.path.lastIndexOf('/') + 1)
                  : file.path;
                return (
                  <button
                    key={file.id}
                    type="button"
                    onClick={() => {
                      onSelectFile(file.id);
                      setOpenMenu(null);
                    }}
                    className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 text-left text-xs font-mono transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-[#181C24] text-[#F1F5F9]'
                        : 'text-[#CBD5E1] hover:bg-[#181C24]/70 hover:text-[#F1F5F9]'
                    }`}
                  >
                    <span className="truncate">{base}</span>
                    <span className="flex items-center gap-1 shrink-0">
                      {modifiedPaths.has(file.path) && (
                        <span className="text-[10px] font-semibold text-amber-400">M</span>
                      )}
                      {isSelected && <Check className="w-3 h-3 text-[#60A5FA]" />}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </li>
      </ol>

      <span className="hidden xl:inline text-[11px] text-[#64748B] font-mono tabular-nums whitespace-nowrap shrink-0">
        {activeFile.language} · {lineCount} lines
      </span>
    </nav>
  );
}
