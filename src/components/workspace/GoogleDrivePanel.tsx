import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ChevronDown,
  ChevronRight,
  Cloud,
  CloudUpload,
  ExternalLink,
  FileCode2,
  FileText,
  Folder,
  FolderPlus,
  HardDrive,
  History,
  Import,
  Loader2,
  LogOut,
  Pencil,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  Unlink,
  X,
} from 'lucide-react';
import { User } from 'firebase/auth';
import { AnimatedSyncIcon } from './AnimatedSyncIcon';
import {
  LinkedDriveFileMeta,
  MountedDriveDirectory,
  WorkspaceFile,
} from '../../types';
import {
  googleSignIn,
  logout,
  subscribeGoogleAuth,
} from '../../lib/googleAuth';
import {
  createDriveFolder,
  deleteDriveFilePermanently,
  DriveAboutResponse,
  DriveActivityItem,
  DriveAuthExpiredError,
  DriveFileItem,
  DriveSpaceView,
  fetchDriveAbout,
  fetchDriveActivity,
  formatDriveBytes,
  inferMimeFromFilename,
  isDriveFolder,
  listDriveFiles,
  readDriveFileContent,
  renameDriveFile,
  suggestWorkspacePathForDriveFile,
  trashDriveFile,
  updateDriveFileContent,
  uploadNewDriveFile,
} from '../../lib/googleDrive';
import { GoogleSignInButton } from '../shared/GoogleSignInButton';
import { DriveConfirmDialog, DriveConfirmRequest } from '../shared/DriveConfirmDialog';

export type { LinkedDriveFileMeta, MountedDriveDirectory };

interface GoogleDrivePanelProps {
  activeFile: WorkspaceFile;
  linkedDriveFiles: Record<string, LinkedDriveFileMeta>;
  mountedDirectories: MountedDriveDirectory[];
  onOpenFolderPicker: () => void;
  onRefreshMountedDirectory: (mount: MountedDriveDirectory) => Promise<void>;
  onToggleMountedAutoSync: (mountRootPath: string) => void;
  onPushMountedDirectory: (mount: MountedDriveDirectory) => void;
  onFocusMountedDirectory: (mountRootPath: string) => void;
  onUnmountDirectory: (mountRootPath: string) => void;
  onImportDriveFile: (
    suggestedPath: string,
    content: string,
    driveMeta: LinkedDriveFileMeta
  ) => void;
  onLinkWorkspaceFileToDrive: (workspaceFileId: string, driveMeta: LinkedDriveFileMeta) => void;
  onExportWorkspaceSnapshot: () => string;
  onPushToast: (message: string, tone?: 'info' | 'success' | 'error') => void;
}

interface FolderCrumb {
  id: string;
  name: string;
}

const DRIVE_VIEWS: Array<{ id: DriveSpaceView; label: string }> = [
  { id: 'my-drive', label: 'My Drive' },
  { id: 'shared', label: 'Shared' },
  { id: 'recent', label: 'Recent' },
  { id: 'starred', label: 'Starred' },
  { id: 'appdata', label: 'App Data' },
];

export function GoogleDrivePanel({
  activeFile,
  linkedDriveFiles,
  mountedDirectories,
  onOpenFolderPicker,
  onRefreshMountedDirectory,
  onToggleMountedAutoSync,
  onPushMountedDirectory,
  onFocusMountedDirectory,
  onUnmountDirectory,
  onImportDriveFile,
  onLinkWorkspaceFileToDrive,
  onExportWorkspaceSnapshot,
  onPushToast,
}: GoogleDrivePanelProps) {
  const [refreshingMountPath, setRefreshingMountPath] = useState<string | null>(null);
  const [authState, setAuthState] = useState<{
    user: User | null;
    accessToken: string | null;
    needsAuth: boolean;
  }>({ user: null, accessToken: null, needsAuth: true });
  const [isLoggingIn, setIsLoggingIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [view, setView] = useState<DriveSpaceView>('my-drive');
  const [folderStack, setFolderStack] = useState<FolderCrumb[]>([
    { id: 'root', name: 'My Drive' },
  ]);
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');

  const [about, setAbout] = useState<DriveAboutResponse | null>(null);
  const [items, setItems] = useState<DriveFileItem[]>([]);
  const [nextPageToken, setNextPageToken] = useState<string | undefined>(undefined);
  const [loadingList, setLoadingList] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [busyItemId, setBusyItemId] = useState<string | null>(null);
  const [syncingUpload, setSyncingUpload] = useState(false);
  const [listError, setListError] = useState<string | null>(null);

  const [showNewFolder, setShowNewFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [creatingFolder, setCreatingFolder] = useState(false);

  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');

  const [showActivity, setShowActivity] = useState(false);
  const [activityTarget, setActivityTarget] = useState<{ id?: string; label: string }>({
    label: 'Recent Drive Activity',
  });
  const [activities, setActivities] = useState<DriveActivityItem[]>([]);
  const [loadingActivity, setLoadingActivity] = useState(false);

  const [confirmRequest, setConfirmRequest] = useState<DriveConfirmRequest | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  const searchTimeoutRef = useRef<number | null>(null);

  useEffect(() => {
    return subscribeGoogleAuth((next) => {
      setAuthState(next);
    });
  }, []);

  useEffect(() => {
    if (searchTimeoutRef.current) window.clearTimeout(searchTimeoutRef.current);
    searchTimeoutRef.current = window.setTimeout(() => {
      setDebouncedQuery(searchQuery.trim());
    }, 280);
    return () => {
      if (searchTimeoutRef.current) window.clearTimeout(searchTimeoutRef.current);
    };
  }, [searchQuery]);

  const currentFolder = folderStack[folderStack.length - 1] || { id: 'root', name: 'My Drive' };
  const linkedMeta = linkedDriveFiles[activeFile.id];

  const handleApiError = useCallback(
    (err: unknown, fallback: string) => {
      const msg = err instanceof Error ? err.message : fallback;
      if (err instanceof DriveAuthExpiredError) {
        setAuthError(msg);
      }
      setListError(msg);
      onPushToast(msg, 'error');
    },
    [onPushToast]
  );

  const loadAbout = useCallback(async (token: string) => {
    try {
      const data = await fetchDriveAbout(token);
      setAbout(data);
    } catch {
      // Non-blocking metadata call
    }
  }, []);

  const loadFiles = useCallback(
    async (token: string, append = false, pageTok?: string) => {
      if (append) {
        setLoadingMore(true);
      } else {
        setLoadingList(true);
        setListError(null);
      }
      try {
        const res = await listDriveFiles(token, {
          view,
          folderId: currentFolder.id,
          searchQuery: debouncedQuery || undefined,
          pageToken: pageTok,
          pageSize: 40,
        });
        setItems((prev) => (append ? [...prev, ...res.files] : res.files));
        setNextPageToken(res.nextPageToken);
      } catch (err) {
        handleApiError(err, 'Failed to load Google Drive files.');
      } finally {
        setLoadingList(false);
        setLoadingMore(false);
      }
    },
    [view, currentFolder.id, debouncedQuery, handleApiError]
  );

  useEffect(() => {
    if (!authState.accessToken || authState.needsAuth) {
      setItems([]);
      setAbout(null);
      setNextPageToken(undefined);
      return;
    }
    void loadAbout(authState.accessToken);
    void loadFiles(authState.accessToken, false);
  }, [authState.accessToken, authState.needsAuth, loadAbout, loadFiles]);

  const handleSignIn = async () => {
    setIsLoggingIn(true);
    setAuthError(null);
    try {
      const result = await googleSignIn();
      if (result) {
        onPushToast(
          `Connected Google Drive as ${result.user.email || result.user.displayName || 'Google user'}`,
          'success'
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Google sign-in failed.';
      setAuthError(msg);
      onPushToast(msg, 'error');
    } finally {
      setIsLoggingIn(false);
    }
  };

  const handleSignOut = async () => {
    await logout();
    setItems([]);
    setAbout(null);
    setActivities([]);
    onPushToast('Signed out of Google Drive', 'info');
  };

  const handleOpenFolder = (folder: DriveFileItem) => {
    setView('my-drive');
    setSearchQuery('');
    setFolderStack((prev) => [...prev, { id: folder.id, name: folder.name }]);
  };

  const handleImportFile = async (file: DriveFileItem) => {
    if (!authState.accessToken || busyItemId) return;
    setBusyItemId(file.id);
    try {
      const { content, exportedLabel } = await readDriveFileContent(authState.accessToken, file);
      const targetPath = suggestWorkspacePathForDriveFile(file);
      onImportDriveFile(targetPath, content, {
        driveFileId: file.id,
        driveFileName: file.name,
        mimeType: file.mimeType,
      });
      onPushToast(
        exportedLabel
          ? `Imported "${file.name}" (${exportedLabel}) to ${targetPath}`
          : `Imported "${file.name}" to ${targetPath}`,
        'success'
      );
    } catch (err) {
      handleApiError(err, `Failed to import "${file.name}" from Drive.`);
    } finally {
      setBusyItemId(null);
    }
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
        view === 'my-drive' ? currentFolder.id : 'root'
      );
      setNewFolderName('');
      setShowNewFolder(false);
      onPushToast(`Created Drive folder "${created.name}"`, 'success');
      await loadFiles(authState.accessToken, false);
    } catch (err) {
      handleApiError(err, 'Failed to create Drive folder.');
    } finally {
      setCreatingFolder(false);
    }
  };

  const handlePushActiveFileAsNew = async () => {
    if (!authState.accessToken || syncingUpload) return;
    const baseName = activeFile.path.split('/').pop() || activeFile.path;
    const targetInAppData = view === 'appdata';
    const existingCollision = items.find(
      (item) => !isDriveFolder(item) && item.name.toLowerCase() === baseName.toLowerCase()
    );

    if (existingCollision) {
      setConfirmRequest({
        title: 'Overwrite Existing Drive File?',
        description: `A file named "${existingCollision.name}" already exists in this Drive location. Confirm to overwrite its contents with "${activeFile.path}".`,
        affectedItems: [
          {
            name: existingCollision.name,
            detail: `Drive ID: ${existingCollision.id}`,
          },
        ],
        confirmLabel: 'Overwrite File',
        tone: 'update',
        onConfirm: async () => {
          if (!authState.accessToken) return;
          const updated = await updateDriveFileContent(
            authState.accessToken,
            existingCollision.id,
            {
              content: activeFile.content,
              mimeType: inferMimeFromFilename(baseName),
            }
          );
          onLinkWorkspaceFileToDrive(activeFile.id, {
            driveFileId: updated.id,
            driveFileName: updated.name,
            mimeType: updated.mimeType,
          });
          onPushToast(`Updated "${updated.name}" in Google Drive`, 'success');
          await loadFiles(authState.accessToken, false);
        },
      });
      return;
    }

    setSyncingUpload(true);
    try {
      const created = await uploadNewDriveFile(authState.accessToken, {
        name: baseName,
        content: activeFile.content,
        mimeType: inferMimeFromFilename(baseName),
        parentId: view === 'my-drive' ? currentFolder.id : 'root',
        inAppData: targetInAppData,
      });
      onLinkWorkspaceFileToDrive(activeFile.id, {
        driveFileId: created.id,
        driveFileName: created.name,
        mimeType: created.mimeType,
      });
      onPushToast(`Saved "${created.name}" to Google Drive`, 'success');
      await loadFiles(authState.accessToken, false);
    } catch (err) {
      handleApiError(err, 'Failed to save file to Google Drive.');
    } finally {
      setSyncingUpload(false);
    }
  };

  const handleUpdateLinkedDriveFile = () => {
    if (!authState.accessToken || !linkedMeta) return;
    setConfirmRequest({
      title: 'Update Linked Google Drive File?',
      description: `This will overwrite the contents of "${linkedMeta.driveFileName}" in Google Drive with your local edits from "${activeFile.path}".`,
      affectedItems: [
        {
          name: linkedMeta.driveFileName,
          detail: `Drive ID: ${linkedMeta.driveFileId}`,
        },
      ],
      confirmLabel: 'Update Drive File',
      tone: 'update',
      onConfirm: async () => {
        if (!authState.accessToken) return;
        const mime = linkedMeta.mimeType.startsWith('application/vnd.google-apps.')
          ? 'text/markdown'
          : inferMimeFromFilename(linkedMeta.driveFileName);
        const updated = await updateDriveFileContent(
          authState.accessToken,
          linkedMeta.driveFileId,
          {
            content: activeFile.content,
            mimeType: mime,
          }
        );
        onPushToast(`Pushed updates to "${updated.name}" in Drive`, 'success');
        await loadFiles(authState.accessToken, false);
      },
    });
  };

  const handleBackupWorkspaceSnapshot = async () => {
    if (!authState.accessToken || syncingUpload) return;
    const json = onExportWorkspaceSnapshot();
    const isAppData = view === 'appdata';
    const snapshotName = isAppData
      ? 'kestrel-workspace-snapshot.json'
      : `kestrel-workspace-${new Date().toISOString().slice(0, 10)}.json`;

    const existing = items.find((i) => !isDriveFolder(i) && i.name === snapshotName);
    if (existing) {
      setConfirmRequest({
        title: 'Overwrite Drive Workspace Backup?',
        description: `Replace existing "${existing.name}" in ${
          isAppData ? 'Drive App Data' : currentFolder.name
        } with your current Kestrel workspace snapshot?`,
        affectedItems: [{ name: existing.name, detail: `Drive ID: ${existing.id}` }],
        confirmLabel: 'Overwrite Backup',
        tone: 'update',
        onConfirm: async () => {
          if (!authState.accessToken) return;
          await updateDriveFileContent(authState.accessToken, existing.id, {
            content: json,
            mimeType: 'application/json',
          });
          onPushToast(`Updated "${existing.name}" in Drive`, 'success');
          await loadFiles(authState.accessToken, false);
        },
      });
      return;
    }

    setSyncingUpload(true);
    try {
      const created = await uploadNewDriveFile(authState.accessToken, {
        name: snapshotName,
        content: json,
        mimeType: 'application/json',
        parentId: view === 'my-drive' ? currentFolder.id : 'root',
        inAppData: isAppData,
      });
      onPushToast(`Backed up workspace as "${created.name}"`, 'success');
      await loadFiles(authState.accessToken, false);
    } catch (err) {
      handleApiError(err, 'Failed to back up workspace to Google Drive.');
    } finally {
      setSyncingUpload(false);
    }
  };

  const requestRenameDriveItem = (file: DriveFileItem) => {
    const trimmed = renameDraft.trim();
    setRenamingId(null);
    if (!trimmed || trimmed === file.name || !authState.accessToken) return;
    setConfirmRequest({
      title: 'Rename Google Drive Item?',
      description: `Rename "${file.name}" to "${trimmed}" in Google Drive?`,
      affectedItems: [
        {
          name: `${file.name} -> ${trimmed}`,
          detail: `Drive ID: ${file.id}`,
        },
      ],
      confirmLabel: 'Rename',
      tone: 'update',
      onConfirm: async () => {
        if (!authState.accessToken) return;
        const updated = await renameDriveFile(authState.accessToken, file.id, trimmed);
        onPushToast(`Renamed to "${updated.name}"`, 'success');
        await loadFiles(authState.accessToken, false);
      },
    });
  };

  const requestTrashDriveItem = (file: DriveFileItem) => {
    setConfirmRequest({
      title: 'Move to Google Drive Trash?',
      description: `Are you sure you want to move "${file.name}" to Google Drive Trash?`,
      affectedItems: [
        {
          name: file.name,
          detail: `${isDriveFolder(file) ? 'Folder' : 'File'} · ID: ${file.id}`,
        },
      ],
      confirmLabel: 'Move to Trash',
      tone: 'danger',
      onConfirm: async () => {
        if (!authState.accessToken) return;
        await trashDriveFile(authState.accessToken, file.id);
        onPushToast(`Moved "${file.name}" to Drive Trash`, 'info');
        await loadFiles(authState.accessToken, false);
      },
    });
  };

  const requestPermanentDeleteItem = (file: DriveFileItem) => {
    setConfirmRequest({
      title: 'Permanently Delete from Google Drive?',
      description: `This will permanently delete "${file.name}" from Google Drive and bypass Trash. This action cannot be undone.`,
      affectedItems: [
        {
          name: file.name,
          detail: `Drive ID: ${file.id}`,
        },
      ],
      confirmLabel: 'Delete Permanently',
      tone: 'danger',
      onConfirm: async () => {
        if (!authState.accessToken) return;
        await deleteDriveFilePermanently(authState.accessToken, file.id);
        onPushToast(`Permanently deleted "${file.name}"`, 'info');
        await loadFiles(authState.accessToken, false);
      },
    });
  };

  const handleLoadActivity = async (targetFile?: DriveFileItem) => {
    if (!authState.accessToken) return;
    setShowActivity(true);
    setActivityTarget({
      id: targetFile?.id,
      label: targetFile ? `Activity: ${targetFile.name}` : 'Recent Drive Activity',
    });
    setLoadingActivity(true);
    try {
      const list = await fetchDriveActivity(authState.accessToken, targetFile?.id);
      setActivities(list);
    } catch (err) {
      handleApiError(err, 'Failed to load Drive activity.');
    } finally {
      setLoadingActivity(false);
    }
  };

  const executeConfirmedAction = async () => {
    if (!confirmRequest || confirmBusy) return;
    setConfirmBusy(true);
    try {
      await confirmRequest.onConfirm();
      setConfirmRequest(null);
    } catch (err) {
      handleApiError(err, 'Drive operation failed.');
    } finally {
      setConfirmBusy(false);
    }
  };

  const quotaMetrics = useMemo(() => {
    const used = Number(about?.storageQuota?.usage || 0);
    const limit = Number(about?.storageQuota?.limit || 0);
    const pct = limit > 0 ? Math.min(100, (used / limit) * 100) : 0;
    return {
      usedLabel: formatDriveBytes(used),
      limitLabel: limit > 0 ? formatDriveBytes(limit) : 'Unlimited',
      pct,
    };
  }, [about]);

  if (authState.needsAuth) {
    return (
      <div className="flex-1 flex flex-col min-h-0 overflow-y-auto p-3.5 bg-[#12151B]">
        <div className="rounded-md border border-[#242A35] bg-[#0B0D11] p-4 space-y-4">
          <div className="flex items-start gap-2.5">
            <div className="p-2 rounded-md border border-[#242A35] bg-[#181C24] text-[#60A5FA] shrink-0">
              <HardDrive className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="text-xs font-semibold text-[#F1F5F9]">Connect Google Drive</h3>
              <p className="text-[11px] text-[#94A3B8] leading-relaxed mt-1">
                Sign in with your Google account to browse Drive folders, import files into
                Kestrel Workspace, push code updates back to Drive, and store workspace backups.
              </p>
            </div>
          </div>

          <ul className="space-y-1.5 text-[11px] text-[#CBD5E1] border-t border-[#181C24] pt-3">
            <li className="flex items-center gap-2">
              <Import className="w-3.5 h-3.5 text-[#60A5FA] shrink-0" />
              <span>Import code, JSON, Docs, and Sheets into Workspace</span>
            </li>
            <li className="flex items-center gap-2">
              <CloudUpload className="w-3.5 h-3.5 text-[#60A5FA] shrink-0" />
              <span>Push edits &amp; workspace snapshots directly to Drive</span>
            </li>
            <li className="flex items-center gap-2">
              <History className="w-3.5 h-3.5 text-[#60A5FA] shrink-0" />
              <span>Inspect Drive activity and manage files safely</span>
            </li>
          </ul>

          {authError && (
            <div className="rounded border border-red-900/60 bg-red-950/30 px-2.5 py-2 text-[11px] text-red-300">
              {authError}
            </div>
          )}

          <div className="pt-1 flex flex-col items-center gap-2">
            <GoogleSignInButton onClick={handleSignIn} loading={isLoggingIn} />
            <button
              type="button"
              onClick={onOpenFolderPicker}
              className="text-[11px] text-[#60A5FA] hover:underline cursor-pointer"
            >
              Open Folder Picker Modal
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 flex flex-col min-h-0 overflow-hidden bg-[#12151B]">
      {/* Connected Google Account & Storage Bar */}
      <div className="p-2.5 border-b border-[#242A35] space-y-2 shrink-0">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            {about?.user?.photoLink ? (
              <img
                src={about.user.photoLink}
                alt={about.user.displayName || 'Google account'}
                className="w-5 h-5 rounded-full border border-[#242A35] shrink-0"
                referrerPolicy="no-referrer"
              />
            ) : (
              <HardDrive className="w-4 h-4 text-[#60A5FA] shrink-0" />
            )}
            <div className="min-w-0">
              <div className="text-[11px] font-medium text-[#F1F5F9] truncate">
                {about?.user?.displayName || authState.user?.displayName || 'Google Drive'}
              </div>
              <div className="text-[10px] font-mono text-[#64748B] truncate">
                {about?.user?.emailAddress || authState.user?.email || 'Connected'}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => authState.accessToken && void loadFiles(authState.accessToken, false)}
              title="Refresh Drive files"
              className="p-1 rounded text-[#94A3B8] hover:text-[#F1F5F9] hover:bg-[#181C24] cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingList ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={handleSignOut}
              title="Sign out of Google Drive"
              className="p-1 rounded text-[#94A3B8] hover:text-red-300 hover:bg-[#181C24] cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {about?.storageQuota && (
          <div className="space-y-1">
            <div className="h-1 w-full rounded-full bg-[#0B0D11] overflow-hidden border border-[#242A35]/70">
              <div
                className="h-full bg-[#3B82F6] transition-all duration-200"
                style={{ width: `${quotaMetrics.pct}%` }}
              />
            </div>
            <div className="flex items-center justify-between text-[10px] font-mono text-[#64748B] tabular-nums">
              <span>{quotaMetrics.usedLabel} used</span>
              <span>{quotaMetrics.limitLabel}</span>
            </div>
          </div>
        )}

        {/* Drive View Selector */}
        <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
          {DRIVE_VIEWS.map((v) => {
            const active = view === v.id;
            return (
              <button
                key={v.id}
                type="button"
                onClick={() => {
                  setView(v.id);
                  if (v.id === 'my-drive') {
                    setFolderStack([{ id: 'root', name: 'My Drive' }]);
                  }
                }}
                className={`px-2 py-0.5 rounded border text-[10px] font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#181C24] border-[#3B82F6]/60 text-[#F1F5F9]'
                    : 'bg-[#0B0D11] border-[#242A35] text-[#94A3B8] hover:text-[#F1F5F9]'
                }`}
              >
                {v.label}
              </button>
            );
          })}
        </div>

        {/* Search & Folder Creation */}
        <div className="flex items-center gap-1.5">
          <div className="relative flex-1 min-w-0">
            <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search Drive files..."
              aria-label="Search Google Drive files"
              className="w-full bg-[#0B0D11] border border-[#242A35] rounded pl-8 pr-7 py-1.5 text-xs text-[#F1F5F9] placeholder-[#64748B] focus:outline-none focus:border-[#3B82F6]"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Clear Drive search"
                className="absolute right-2 top-1/2 -translate-y-1/2 text-[#64748B] hover:text-[#F1F5F9] cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>
          {view !== 'appdata' && (
            <button
              type="button"
              onClick={() => setShowNewFolder((v) => !v)}
              title="New folder in current Drive directory"
              className={`p-1.5 rounded border transition-colors cursor-pointer ${
                showNewFolder
                  ? 'border-[#3B82F6]/60 bg-[#1D283A] text-[#60A5FA]'
                  : 'border-[#242A35] bg-[#0B0D11] text-[#94A3B8] hover:text-[#F1F5F9]'
              }`}
            >
              <FolderPlus className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={onOpenFolderPicker}
            title="Select and mount a remote Google Drive directory"
            className="inline-flex items-center gap-1 px-2 py-1.5 rounded border border-[#3B82F6]/50 bg-[#3B82F6]/15 hover:bg-[#3B82F6]/25 text-[11px] font-medium text-[#93C5FD] transition-colors whitespace-nowrap cursor-pointer"
          >
            <Folder className="w-3 h-3" />
            <span>Mount</span>
          </button>
        </div>

        {/* Mounted Cloud Directories */}
        {mountedDirectories.length > 0 && (
          <div className="rounded border border-[#242A35] bg-[#0B0D11] p-2 space-y-1.5">
            <div className="flex items-center justify-between text-[10px] font-medium text-[#94A3B8]">
              <span>Mounted Cloud Directories ({mountedDirectories.length})</span>
              <button
                type="button"
                onClick={onOpenFolderPicker}
                className="text-[#60A5FA] hover:underline cursor-pointer"
              >
                + Mount
              </button>
            </div>
            <div className="space-y-1.5">
              {mountedDirectories.map((mount) => {
                const isPulling = refreshingMountPath === mount.mountRootPath;
                const isPushing = mount.syncStatus === 'syncing';
                const statusLabel =
                  mount.syncStatus === 'syncing'
                    ? 'Pushing changes...'
                    : mount.syncStatus === 'pending'
                    ? `${mount.pendingCount} pending push`
                    : mount.syncStatus === 'error'
                    ? mount.lastSyncError || 'Sync failed'
                    : mount.pendingCount > 0
                    ? `${mount.pendingCount} modified locally`
                    : mount.lastSyncedAt
                    ? `Synced ${new Date(mount.lastSyncedAt).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}`
                    : `${mount.fileCount} files`;

                return (
                  <div
                    key={mount.mountRootPath}
                    className="rounded border border-[#181C24] bg-[#12151B] px-2 py-1.5 text-[11px] space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <button
                        type="button"
                        onClick={() => onFocusMountedDirectory(mount.mountRootPath)}
                        title={`View ${mount.mountRootPath} in Files Explorer`}
                        className="min-w-0 flex-1 text-left cursor-pointer"
                      >
                        <div className="font-mono text-[#E2E8F0] truncate">
                          {mount.mountRootPath}/
                        </div>
                        <div
                          className={`text-[10px] truncate tabular-nums ${
                            mount.syncStatus === 'error'
                              ? 'text-red-400'
                              : mount.syncStatus === 'syncing'
                              ? 'text-[#60A5FA]'
                              : mount.pendingCount > 0
                              ? 'text-amber-300'
                              : 'text-[#64748B]'
                          }`}
                        >
                          {mount.driveFolderName} · {statusLabel}
                        </div>
                      </button>
                      <div className="flex items-center gap-0.5 shrink-0">
                        {mount.pendingCount > 0 && !isPushing && (
                          <button
                            type="button"
                            onClick={() => onPushMountedDirectory(mount)}
                            title="Push local changes to Google Drive now"
                            className="p-1 text-amber-300 hover:text-[#60A5FA] cursor-pointer"
                          >
                            <CloudUpload className="w-3 h-3" />
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={isPulling || isPushing}
                          onClick={async () => {
                            setRefreshingMountPath(mount.mountRootPath);
                            try {
                              await onRefreshMountedDirectory(mount);
                            } finally {
                              setRefreshingMountPath(null);
                            }
                          }}
                          title="Pull latest files from Google Drive folder"
                          className="p-1 text-[#94A3B8] hover:text-[#60A5FA] disabled:opacity-45 cursor-pointer"
                        >
                          <AnimatedSyncIcon
                            spinning={isPulling || isPushing}
                            className={`w-3 h-3 ${isPushing ? 'text-[#60A5FA]' : ''}`}
                          />
                        </button>
                        <button
                          type="button"
                          onClick={() => onUnmountDirectory(mount.mountRootPath)}
                          title="Unmount remote directory link"
                          className="p-1 text-[#64748B] hover:text-red-400 cursor-pointer"
                        >
                          <Unlink className="w-3 h-3" />
                        </button>
                      </div>
                    </div>

                    {/* Background Auto-Sync Toggle */}
                    <div className="flex items-center justify-between gap-2 pt-1 border-t border-[#181C24]">
                      <span className="text-[10px] text-[#94A3B8]">
                        Background auto-sync to cloud
                      </span>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={mount.autoSync}
                        aria-label={`Toggle background auto-sync for ${mount.mountRootPath}`}
                        onClick={() => onToggleMountedAutoSync(mount.mountRootPath)}
                        className={`inline-flex items-center gap-1.5 px-1.5 py-0.5 rounded border text-[10px] font-medium transition-colors cursor-pointer ${
                          isPushing
                            ? 'border-[#3B82F6]/60 bg-[#3B82F6]/15 text-[#93C5FD]'
                            : mount.autoSync
                            ? 'border-emerald-500/50 bg-emerald-950/40 text-emerald-300'
                            : 'border-[#242A35] bg-[#0B0D11] text-[#94A3B8] hover:text-[#F1F5F9]'
                        }`}
                      >
                        {isPushing ? (
                          <AnimatedSyncIcon spinning className="w-2.5 h-2.5 text-[#60A5FA]" />
                        ) : (
                          <span
                            className={`w-1.5 h-1.5 rounded-full ${
                              mount.autoSync ? 'bg-emerald-400' : 'bg-[#475569]'
                            }`}
                          />
                        )}
                        <span>
                          {isPushing ? 'Syncing...' : mount.autoSync ? 'Auto-Sync On' : 'Off'}
                        </span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {showNewFolder && (
          <form onSubmit={handleCreateFolder} className="flex items-center gap-1.5">
            <input
              type="text"
              autoFocus
              value={newFolderName}
              onChange={(e) => setNewFolderName(e.target.value)}
              placeholder="New folder name..."
              className="flex-1 min-w-0 bg-[#0B0D11] border border-[#3B82F6] rounded px-2 py-1 text-xs text-[#F1F5F9] focus:outline-none"
            />
            <button
              type="submit"
              disabled={creatingFolder || !newFolderName.trim()}
              className="px-2.5 py-1 rounded bg-[#3B82F6] hover:bg-[#2563EB] disabled:opacity-45 text-[11px] font-medium text-white cursor-pointer"
            >
              {creatingFolder ? '...' : 'Create'}
            </button>
          </form>
        )}

        {/* Active File & Workspace Snapshot Push Actions */}
        <div className="rounded border border-[#242A35] bg-[#0B0D11] p-2 space-y-1.5">
          <div className="flex items-center justify-between gap-2 text-[10px]">
            <span className="font-mono text-[#94A3B8] truncate" title={activeFile.path}>
              Active: <span className="text-[#F1F5F9]">{activeFile.path}</span>
            </span>
            {linkedMeta && (
              <span className="font-mono text-emerald-400 shrink-0">Linked</span>
            )}
          </div>
          <div className="flex items-center gap-1.5">
            {linkedMeta ? (
              <button
                type="button"
                disabled={syncingUpload}
                onClick={handleUpdateLinkedDriveFile}
                title={`Overwrite "${linkedMeta.driveFileName}" in Drive`}
                className="flex-1 inline-flex items-center justify-center gap-1 px-2 py-1 rounded bg-[#3B82F6] hover:bg-[#2563EB] disabled:opacity-50 text-[11px] font-medium text-white transition-colors whitespace-nowrap cursor-pointer"
              >
                <CloudUpload className="w-3 h-3" />
                <span>Update in Drive</span>
              </button>
            ) : (
              <button
                type="button"
                disabled={syncingUpload}
                onClick={handlePushActiveFileAsNew}
                title={`Upload ${activeFile.path} to current Drive location`}
                className="flex-1 inline-flex items-center justify-center gap-1 px-2 py-1 rounded bg-[#3B82F6] hover:bg-[#2563EB] disabled:opacity-50 text-[11px] font-medium text-white transition-colors whitespace-nowrap cursor-pointer"
              >
                {syncingUpload ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <CloudUpload className="w-3 h-3" />
                )}
                <span>Save to Drive</span>
              </button>
            )}
            <button
              type="button"
              disabled={syncingUpload}
              onClick={handleBackupWorkspaceSnapshot}
              title="Save full Kestrel Workspace JSON backup to Drive"
              className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[#242A35] bg-[#181C24] hover:border-[#333C4B] disabled:opacity-50 text-[11px] text-[#CBD5E1] transition-colors whitespace-nowrap cursor-pointer"
            >
              <Cloud className="w-3 h-3 text-[#60A5FA]" />
              <span>Backup</span>
            </button>
          </div>
        </div>
      </div>

      {/* Folder Breadcrumb Strip */}
      {view === 'my-drive' && !debouncedQuery && (
        <div className="px-2.5 py-1.5 border-b border-[#242A35]/80 bg-[#0F1218] flex items-center gap-1 overflow-x-auto no-scrollbar text-[11px] shrink-0">
          {folderStack.map((crumb, idx) => {
            const isLast = idx === folderStack.length - 1;
            return (
              <React.Fragment key={crumb.id}>
                {idx > 0 && <ChevronRight className="w-3 h-3 text-[#475569] shrink-0" />}
                <button
                  type="button"
                  onClick={() => setFolderStack((prev) => prev.slice(0, idx + 1))}
                  className={`truncate max-w-[110px] cursor-pointer ${
                    isLast
                      ? 'text-[#F1F5F9] font-medium'
                      : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                  }`}
                >
                  {crumb.name}
                </button>
              </React.Fragment>
            );
          })}
        </div>
      )}

      {/* Drive Files & Folders Viewport */}
      <div className="flex-1 overflow-y-auto p-2 space-y-1">
        {listError && (
          <div className="rounded border border-red-900/60 bg-red-950/30 p-2 text-[11px] text-red-300">
            {listError}
          </div>
        )}

        {loadingList ? (
          <div className="py-10 flex flex-col items-center justify-center gap-2 text-xs text-[#94A3B8]">
            <Loader2 className="w-4 h-4 animate-spin text-[#3B82F6]" />
            <span>Loading Google Drive...</span>
          </div>
        ) : items.length === 0 ? (
          <div className="py-10 text-center px-3 space-y-1.5">
            <p className="text-xs text-[#94A3B8]">
              {debouncedQuery
                ? `No Drive items matching "${debouncedQuery}".`
                : view === 'appdata'
                ? 'No Kestrel backups stored in Drive App Data yet.'
                : 'This Google Drive view is empty.'}
            </p>
          </div>
        ) : (
          <>
            {items.map((item) => {
              const folder = isDriveFolder(item);
              const isBusy = busyItemId === item.id;
              const isRenaming = renamingId === item.id;

              return (
                <div
                  key={item.id}
                  className="group rounded border border-[#242A35]/70 bg-[#0B0D11] hover:border-[#333C4B] px-2.5 py-2 space-y-1.5 transition-colors"
                >
                  <div className="flex items-start justify-between gap-1.5">
                    {isRenaming ? (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          requestRenameDriveItem(item);
                        }}
                        className="flex-1 flex items-center gap-1 min-w-0"
                      >
                        <input
                          type="text"
                          autoFocus
                          value={renameDraft}
                          onChange={(e) => setRenameDraft(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Escape') setRenamingId(null);
                          }}
                          className="flex-1 min-w-0 bg-[#12151B] border border-[#3B82F6] rounded px-1.5 py-0.5 text-xs text-[#F1F5F9] focus:outline-none"
                        />
                        <button
                          type="submit"
                          className="px-1.5 py-0.5 rounded bg-[#3B82F6] text-[10px] text-white cursor-pointer"
                        >
                          OK
                        </button>
                      </form>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          if (folder) {
                            handleOpenFolder(item);
                          } else {
                            void handleImportFile(item);
                          }
                        }}
                        className="flex items-start gap-2 min-w-0 flex-1 text-left cursor-pointer"
                      >
                        {isBusy ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin text-[#3B82F6] mt-0.5 shrink-0" />
                        ) : folder ? (
                          <Folder className="w-3.5 h-3.5 text-[#60A5FA] mt-0.5 shrink-0" />
                        ) : item.mimeType.startsWith('application/vnd.google-apps.') ? (
                          <Sparkles className="w-3.5 h-3.5 text-emerald-400 mt-0.5 shrink-0" />
                        ) : /\.(ts|tsx|js|jsx|json|py|md|css|html)$/i.test(item.name) ? (
                          <FileCode2 className="w-3.5 h-3.5 text-[#94A3B8] mt-0.5 shrink-0" />
                        ) : (
                          <FileText className="w-3.5 h-3.5 text-[#94A3B8] mt-0.5 shrink-0" />
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="text-xs text-[#F1F5F9] truncate">{item.name}</div>
                          <div className="text-[10px] font-mono text-[#64748B] truncate tabular-nums">
                            {folder ? 'Folder' : formatDriveBytes(item.size)}
                            {item.modifiedTime
                              ? ` · ${new Date(item.modifiedTime).toLocaleDateString()}`
                              : ''}
                          </div>
                        </div>
                      </button>
                    )}
                  </div>

                  {!isRenaming && (
                    <div className="flex items-center justify-between gap-1 pt-0.5 border-t border-[#181C24]">
                      <div className="flex items-center gap-1">
                        {!folder && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleImportFile(item)}
                            title="Import into Kestrel Workspace editor"
                            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#181C24] hover:text-[#F1F5F9] text-[10px] text-[#93C5FD] cursor-pointer"
                          >
                            <Import className="w-2.5 h-2.5" />
                            <span>Open</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => void handleLoadActivity(item)}
                          title="Inspect Drive activity for this item"
                          className="p-1 rounded text-[#64748B] hover:text-[#CBD5E1] cursor-pointer"
                        >
                          <Activity className="w-3 h-3" />
                        </button>
                        {item.webViewLink && (
                          <a
                            href={item.webViewLink}
                            target="_blank"
                            rel="noopener noreferrer"
                            title="Open in Google Drive"
                            className="p-1 rounded text-[#64748B] hover:text-[#CBD5E1]"
                          >
                            <ExternalLink className="w-3 h-3" />
                          </a>
                        )}
                      </div>

                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            setRenamingId(item.id);
                            setRenameDraft(item.name);
                          }}
                          title="Rename Drive item"
                          className="p-1 rounded text-[#64748B] hover:text-[#F1F5F9] cursor-pointer"
                        >
                          <Pencil className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            view === 'appdata'
                              ? requestPermanentDeleteItem(item)
                              : requestTrashDriveItem(item)
                          }
                          title={view === 'appdata' ? 'Delete permanently' : 'Move to Drive Trash'}
                          className="p-1 rounded text-[#64748B] hover:text-red-400 cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}

            {nextPageToken && (
              <button
                type="button"
                disabled={loadingMore}
                onClick={() =>
                  authState.accessToken && void loadFiles(authState.accessToken, true, nextPageToken)
                }
                className="w-full py-1.5 rounded border border-[#242A35] bg-[#0B0D11] hover:border-[#333C4B] text-[11px] text-[#CBD5E1] cursor-pointer"
              >
                {loadingMore ? 'Loading more...' : 'Load More Files'}
              </button>
            )}
          </>
        )}
      </div>

      {/* Drive Activity Drawer */}
      <div className="shrink-0 border-t border-[#242A35] bg-[#0F1218]">
        <button
          type="button"
          onClick={() => {
            if (!showActivity && activities.length === 0) {
              void handleLoadActivity();
            } else {
              setShowActivity((v) => !v);
            }
          }}
          className="w-full flex items-center justify-between px-3 py-1.5 text-[11px] text-[#94A3B8] hover:text-[#F1F5F9] cursor-pointer"
        >
          <span className="inline-flex items-center gap-1.5 truncate">
            <History className="w-3 h-3 text-[#64748B] shrink-0" />
            <span className="truncate">{activityTarget.label}</span>
          </span>
          {showActivity ? (
            <ChevronDown className="w-3.5 h-3.5 text-[#64748B] shrink-0" />
          ) : (
            <ChevronRight className="w-3.5 h-3.5 text-[#64748B] shrink-0" />
          )}
        </button>

        {showActivity && (
          <div className="max-h-36 overflow-y-auto border-t border-[#242A35] bg-[#0B0D11] px-2.5 py-2 space-y-1.5">
            {loadingActivity ? (
              <div className="flex items-center gap-1.5 text-[11px] text-[#94A3B8]">
                <Loader2 className="w-3 h-3 animate-spin text-[#3B82F6]" />
                <span>Loading Drive activity...</span>
              </div>
            ) : activities.length === 0 ? (
              <p className="text-[11px] text-[#64748B]">No recent Drive activity found.</p>
            ) : (
              activities.map((act, idx) => (
                <div key={idx} className="text-[11px] border-b border-[#181C24] pb-1 last:border-b-0">
                  <div className="text-[#E2E8F0] truncate">
                    <span className="text-[#60A5FA]">{act.actorLabel}</span> · {act.actionLabel}
                    {act.targetName ? ` · ${act.targetName}` : ''}
                  </div>
                  {act.timestamp && (
                    <div className="text-[10px] font-mono text-[#64748B]">
                      {new Date(act.timestamp).toLocaleString()}
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        )}
      </div>

      <DriveConfirmDialog
        request={confirmRequest}
        busy={confirmBusy}
        onCancel={() => {
          if (!confirmBusy) setConfirmRequest(null);
        }}
        onProceed={() => void executeConfirmedAction()}
      />
    </div>
  );
}
