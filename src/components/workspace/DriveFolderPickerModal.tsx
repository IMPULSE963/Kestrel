import React, { useCallback, useEffect, useState } from 'react';
import {
  Check,
  ChevronRight,
  Folder,
  FolderOpen,
  FolderPlus,
  HardDrive,
  Loader2,
  RefreshCw,
  Search,
  Users,
  X,
} from 'lucide-react';
import { User } from 'firebase/auth';
import { googleSignIn, subscribeGoogleAuth } from '../../lib/googleAuth';
import {
  createDriveFolder,
  DriveAuthExpiredError,
  DriveFileItem,
  fetchMountableDriveFolderFiles,
  listDriveFolders,
  MountDriveFolderResult,
  sanitizeMountSegment,
} from '../../lib/googleDrive';
import { GoogleSignInButton } from '../shared/GoogleSignInButton';

interface FolderCrumb {
  id: string;
  name: string;
}

interface DriveFolderPickerModalProps {
  onClose: () => void;
  onMountFolder: (
    folder: { id: string; name: string },
    result: MountDriveFolderResult
  ) => void;
  onPushToast: (message: string, tone?: 'info' | 'success' | 'error') => void;
}

export function DriveFolderPickerModal({
  onClose,
  onMountFolder,
  onPushToast,
}: DriveFolderPickerModalProps) {
  const [authState, setAuthState] = useState<{
    user: User | null;
    accessToken: string | null;
    needsAuth: boolean;
  }>({ user: null, accessToken: null, needsAuth: true });
  const [loggingIn, setLoggingIn] = useState(false);

  const [scope, setScope] = useState<'my-drive' | 'shared'>('my-drive');
  const [crumbs, setCrumbs] = useState<FolderCrumb[]>([{ id: 'root', name: 'My Drive' }]);
  const [folders, setFolders] = useState<DriveFileItem[]>([]);
  const [selectedFolder, setSelectedFolder] = useState<DriveFileItem | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');

  const [loadingFolders, setLoadingFolders] = useState(false);
  const [mounting, setMounting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [includeSubfolders, setIncludeSubfolders] = useState(true);
  const [mountAlias, setMountAlias] = useState('');

  const [showNewFolder, setShowNewFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [creatingFolder, setCreatingFolder] = useState(false);

  useEffect(() => {
    return subscribeGoogleAuth(setAuthState);
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !mounting) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mounting, onClose]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(searchQuery.trim());
    }, 240);
    return () => window.clearTimeout(timer);
  }, [searchQuery]);

  const currentParent = crumbs[crumbs.length - 1] || { id: 'root', name: 'My Drive' };
  const targetFolder: { id: string; name: string } | null = selectedFolder
    ? { id: selectedFolder.id, name: selectedFolder.name }
    : scope === 'my-drive' && currentParent.id !== 'root'
    ? currentParent
    : null;

  useEffect(() => {
    if (targetFolder) {
      setMountAlias(sanitizeMountSegment(targetFolder.name));
    } else {
      setMountAlias('');
    }
  }, [targetFolder?.id, targetFolder?.name]);

  const loadFolders = useCallback(
    async (token: string) => {
      setLoadingFolders(true);
      setErrorMsg(null);
      try {
        const list = await listDriveFolders(token, {
          parentId: currentParent.id,
          sharedOnly: scope === 'shared',
          searchQuery: debouncedQuery || undefined,
          pageSize: 60,
        });
        setFolders(list);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to list Google Drive folders.';
        setErrorMsg(msg);
        if (!(err instanceof DriveAuthExpiredError)) {
          onPushToast(msg, 'error');
        }
      } finally {
        setLoadingFolders(false);
      }
    },
    [currentParent.id, scope, debouncedQuery, onPushToast]
  );

  useEffect(() => {
    if (!authState.accessToken || authState.needsAuth) {
      setFolders([]);
      return;
    }
    void loadFolders(authState.accessToken);
  }, [authState.accessToken, authState.needsAuth, loadFolders]);

  const handleSignIn = async () => {
    setLoggingIn(true);
    setErrorMsg(null);
    try {
      const res = await googleSignIn();
      if (res) {
        onPushToast(
          `Connected Google Drive as ${res.user.email || res.user.displayName || 'Google user'}`,
          'success'
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Google sign-in failed.';
      setErrorMsg(msg);
    } finally {
      setLoggingIn(false);
    }
  };

  const handleEnterFolder = (folder: DriveFileItem) => {
    setScope('my-drive');
    setSearchQuery('');
    setSelectedFolder(null);
    setCrumbs((prev) => [...prev, { id: folder.id, name: folder.name }]);
  };

  const handleCreateFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = newFolderName.trim();
    if (!cleaned || !authState.accessToken || creatingFolder) return;
    setCreatingFolder(true);
    try {
      const created = await createDriveFolder(
        authState.accessToken,
        cleaned,
        scope === 'my-drive' ? currentParent.id : 'root'
      );
      setNewFolderName('');
      setShowNewFolder(false);
      setSelectedFolder(created);
      onPushToast(`Created folder "${created.name}" in Drive`, 'success');
      await loadFolders(authState.accessToken);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to create folder.';
      setErrorMsg(msg);
      onPushToast(msg, 'error');
    } finally {
      setCreatingFolder(false);
    }
  };

  const handleConfirmMount = async () => {
    if (!authState.accessToken || !targetFolder || mounting) return;
    setMounting(true);
    setErrorMsg(null);
    try {
      const sanitizedAlias = sanitizeMountSegment(mountAlias || targetFolder.name);
      const result = await fetchMountableDriveFolderFiles(authState.accessToken, targetFolder, {
        mountRootPath: `drive/${sanitizedAlias}`,
        includeSubfolders,
        maxDepth: includeSubfolders ? 2 : 0,
        maxFiles: 25,
      });
      onMountFolder(targetFolder, result);
      onClose();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to mount Google Drive folder.';
      setErrorMsg(msg);
      onPushToast(msg, 'error');
    } finally {
      setMounting(false);
    }
  };

  const resolvedMountPreview = targetFolder
    ? `drive/${sanitizeMountSegment(mountAlias || targetFolder.name)}/`
    : 'Select a folder to mount';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !mounting) {
          onClose();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="drive-folder-picker-title"
        className="w-full max-w-2xl max-h-[86vh] flex flex-col rounded-lg border border-[#242A35] bg-[#12151B] shadow-2xl overflow-hidden"
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 px-5 py-3.5 border-b border-[#242A35] bg-[#181C24]">
          <div className="flex items-center gap-2.5 min-w-0">
            <HardDrive className="w-4 h-4 text-[#60A5FA] shrink-0" />
            <div className="min-w-0">
              <h2
                id="drive-folder-picker-title"
                className="text-sm font-semibold text-[#F1F5F9] truncate"
              >
                Mount Google Drive Folder
              </h2>
              <p className="text-xs text-[#94A3B8] truncate">
                Select a remote cloud directory to mount directly into your Workspace Explorer.
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={mounting}
            onClick={onClose}
            aria-label="Close Google Drive folder picker"
            className="p-1.5 rounded-md text-[#94A3B8] hover:text-[#F1F5F9] hover:bg-[#242A35] disabled:opacity-40 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        {authState.needsAuth ? (
          <div className="p-8 flex flex-col items-center text-center space-y-4">
            <div className="p-3 rounded-lg border border-[#242A35] bg-[#0B0D11] text-[#60A5FA]">
              <FolderOpen className="w-6 h-6" />
            </div>
            <div className="space-y-1 max-w-md">
              <h3 className="text-sm font-semibold text-[#F1F5F9]">
                Sign in to browse Google Drive folders
              </h3>
              <p className="text-xs text-[#94A3B8] leading-relaxed">
                With your permission, Kestrel will list your Google Drive directories and mount
                selected code or document files into your active Workspace.
              </p>
            </div>
            {errorMsg && (
              <div className="rounded border border-red-900/60 bg-red-950/30 px-3 py-2 text-xs text-red-300">
                {errorMsg}
              </div>
            )}
            <GoogleSignInButton onClick={handleSignIn} loading={loggingIn} />
          </div>
        ) : (
          <div className="flex-1 min-h-0 flex flex-col p-4 space-y-3 overflow-hidden">
            {/* Controls Row */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex items-center gap-1 p-0.5 rounded-md bg-[#0B0D11] border border-[#242A35]">
                <button
                  type="button"
                  onClick={() => {
                    setScope('my-drive');
                    setSelectedFolder(null);
                    setCrumbs([{ id: 'root', name: 'My Drive' }]);
                  }}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-medium transition-colors cursor-pointer ${
                    scope === 'my-drive'
                      ? 'bg-[#181C24] text-[#F1F5F9]'
                      : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                  }`}
                >
                  <HardDrive className="w-3 h-3" />
                  <span>My Drive</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setScope('shared');
                    setSelectedFolder(null);
                  }}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-medium transition-colors cursor-pointer ${
                    scope === 'shared'
                      ? 'bg-[#181C24] text-[#F1F5F9]'
                      : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                  }`}
                >
                  <Users className="w-3 h-3" />
                  <span>Shared with me</span>
                </button>
              </div>

              <div className="flex items-center gap-1.5 flex-1 min-w-[200px] max-w-xs">
                <div className="relative flex-1">
                  <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Filter folders..."
                    aria-label="Filter Drive folders"
                    className="w-full bg-[#0B0D11] border border-[#242A35] rounded-md pl-8 pr-7 py-1.5 text-xs text-[#F1F5F9] placeholder-[#64748B] focus:outline-none focus:border-[#3B82F6]"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery('')}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-[#64748B] hover:text-[#F1F5F9] cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => setShowNewFolder((v) => !v)}
                  title="Create new folder in current location"
                  className="p-1.5 rounded-md border border-[#242A35] bg-[#181C24] hover:border-[#333C4B] text-[#94A3B8] hover:text-[#F1F5F9] cursor-pointer"
                >
                  <FolderPlus className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() =>
                    authState.accessToken && void loadFolders(authState.accessToken)
                  }
                  title="Refresh folder list"
                  className="p-1.5 rounded-md border border-[#242A35] bg-[#181C24] hover:border-[#333C4B] text-[#94A3B8] hover:text-[#F1F5F9] cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loadingFolders ? 'animate-spin' : ''}`} />
                </button>
              </div>
            </div>

            {showNewFolder && (
              <form
                onSubmit={handleCreateFolder}
                className="flex items-center gap-2 p-2 rounded-md border border-[#242A35] bg-[#0B0D11]"
              >
                <input
                  type="text"
                  autoFocus
                  value={newFolderName}
                  onChange={(e) => setNewFolderName(e.target.value)}
                  placeholder="New folder name..."
                  className="flex-1 min-w-0 bg-[#12151B] border border-[#3B82F6] rounded px-2.5 py-1 text-xs text-[#F1F5F9] focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={creatingFolder || !newFolderName.trim()}
                  className="px-3 py-1 rounded bg-[#3B82F6] hover:bg-[#2563EB] disabled:opacity-45 text-xs font-medium text-white cursor-pointer"
                >
                  {creatingFolder ? 'Creating...' : 'Create'}
                </button>
              </form>
            )}

            {/* Breadcrumbs */}
            {scope === 'my-drive' && !debouncedQuery && (
              <div className="flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-[#242A35] bg-[#0B0D11] text-xs overflow-x-auto no-scrollbar shrink-0">
                {crumbs.map((c, idx) => {
                  const isLast = idx === crumbs.length - 1;
                  return (
                    <React.Fragment key={c.id}>
                      {idx > 0 && <ChevronRight className="w-3.5 h-3.5 text-[#475569] shrink-0" />}
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedFolder(null);
                          setCrumbs((prev) => prev.slice(0, idx + 1));
                        }}
                        className={`whitespace-nowrap cursor-pointer ${
                          isLast
                            ? 'text-[#F1F5F9] font-medium'
                            : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                        }`}
                      >
                        {c.name}
                      </button>
                    </React.Fragment>
                  );
                })}
              </div>
            )}

            {errorMsg && (
              <div className="rounded border border-red-900/60 bg-red-950/30 px-3 py-2 text-xs text-red-300">
                {errorMsg}
              </div>
            )}

            {/* Folder List */}
            <div className="flex-1 min-h-[220px] overflow-y-auto rounded-md border border-[#242A35] bg-[#0B0D11] divide-y divide-[#181C24]">
              {loadingFolders ? (
                <div className="h-full min-h-[200px] flex items-center justify-center gap-2 text-xs text-[#94A3B8]">
                  <Loader2 className="w-4 h-4 animate-spin text-[#3B82F6]" />
                  <span>Loading folders from Google Drive...</span>
                </div>
              ) : folders.length === 0 ? (
                <div className="h-full min-h-[200px] flex flex-col items-center justify-center px-4 text-center space-y-1">
                  <p className="text-xs text-[#94A3B8]">
                    {debouncedQuery
                      ? `No Drive folders matching "${debouncedQuery}".`
                      : 'No subfolders inside this directory.'}
                  </p>
                  {scope === 'my-drive' && currentParent.id !== 'root' && !debouncedQuery && (
                    <p className="text-[11px] text-[#64748B]">
                      You can still mount "{currentParent.name}" using the button below.
                    </p>
                  )}
                </div>
              ) : (
                folders.map((folder) => {
                  const isSelected = selectedFolder?.id === folder.id;
                  return (
                    <div
                      key={folder.id}
                      onClick={() => setSelectedFolder(folder)}
                      onDoubleClick={() => handleEnterFolder(folder)}
                      className={`flex items-center justify-between gap-2 px-3 py-2 text-xs transition-colors cursor-pointer ${
                        isSelected
                          ? 'bg-[#1D283A]/70 text-[#F1F5F9]'
                          : 'text-[#CBD5E1] hover:bg-[#181C24]'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0 flex-1">
                        {isSelected ? (
                          <FolderOpen className="w-4 h-4 text-[#60A5FA] shrink-0" />
                        ) : (
                          <Folder className="w-4 h-4 text-[#60A5FA] shrink-0" />
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="font-medium truncate">{folder.name}</div>
                          {folder.modifiedTime && (
                            <div className="text-[10px] font-mono text-[#64748B]">
                              Modified {new Date(folder.modifiedTime).toLocaleDateString()}
                            </div>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        {isSelected && <Check className="w-3.5 h-3.5 text-[#60A5FA]" />}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleEnterFolder(folder);
                          }}
                          title={`Open "${folder.name}"`}
                          className="inline-flex items-center gap-0.5 px-2 py-1 rounded border border-[#242A35] bg-[#12151B] hover:border-[#3B82F6]/60 text-[11px] text-[#94A3B8] hover:text-[#F1F5F9] cursor-pointer"
                        >
                          <span>Open</span>
                          <ChevronRight className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Mount Target Options */}
            <div className="rounded-md border border-[#242A35] bg-[#0B0D11] p-3 space-y-2.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
                <div className="space-y-1">
                  <label
                    htmlFor="drive-mount-alias"
                    className="block text-[11px] font-medium text-[#94A3B8]"
                  >
                    Workspace Mount Folder (<span className="font-mono text-[#CBD5E1]">drive/…</span>)
                  </label>
                  <input
                    id="drive-mount-alias"
                    type="text"
                    disabled={!targetFolder}
                    value={mountAlias}
                    onChange={(e) => setMountAlias(e.target.value)}
                    placeholder="Select a Drive folder above"
                    className="w-full bg-[#12151B] border border-[#242A35] rounded px-2.5 py-1.5 text-xs font-mono text-[#F1F5F9] placeholder-[#64748B] focus:outline-none focus:border-[#3B82F6] disabled:opacity-50"
                  />
                </div>

                <label className="inline-flex items-start gap-2 text-xs text-[#CBD5E1] cursor-pointer pt-2 sm:pt-4">
                  <input
                    type="checkbox"
                    checked={includeSubfolders}
                    onChange={(e) => setIncludeSubfolders(e.target.checked)}
                    className="mt-0.5 accent-[#3B82F6]"
                  />
                  <span>Include nested subfolders (up to 25 text/doc files)</span>
                </label>
              </div>
              <div className="text-[11px] font-mono text-[#64748B] truncate">
                Mount target: <span className="text-[#93C5FD]">{resolvedMountPreview}</span>
              </div>
            </div>
          </div>
        )}

        {/* Footer */}
        <div className="flex items-center justify-between gap-3 px-5 py-3 border-t border-[#242A35] bg-[#181C24]">
          <span className="text-[11px] text-[#94A3B8] truncate">
            {targetFolder
              ? `Selected: ${targetFolder.name}`
              : authState.needsAuth
              ? 'Sign in with Google to continue'
              : 'Click a Drive folder or navigate into one to mount'}
          </span>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={mounting}
              onClick={onClose}
              className="px-3 py-1.5 rounded-md border border-[#242A35] bg-[#12151B] hover:border-[#333C4B] text-xs text-[#CBD5E1] cursor-pointer"
            >
              Cancel
            </button>
            {!authState.needsAuth && (
              <button
                type="button"
                disabled={!targetFolder || mounting}
                onClick={() => void handleConfirmMount()}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-md bg-[#3B82F6] hover:bg-[#2563EB] disabled:opacity-45 disabled:cursor-not-allowed text-xs font-medium text-white transition-colors cursor-pointer"
              >
                {mounting ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <FolderOpen className="w-3.5 h-3.5" />
                )}
                <span>{mounting ? 'Mounting...' : 'Mount Folder'}</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
