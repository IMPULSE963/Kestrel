import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  BookOpen,
  Check,
  Copy,
  GitBranch,
  GitCommit,
  GitFork,
  History,
  Loader2,
  RotateCcw,
  Save,
  Server,
  Settings2,
  ShieldCheck,
  Terminal,
  TestTube2,
  Wand2,
  X,
  Zap,
} from 'lucide-react';
import { usePlatform } from '../../store/PlatformContext';
import { computeLineDiff } from '../../lib/diff';
import { estimateTokens, TokenSegment } from '../../lib/tokens';
import { DEFAULT_ZIP_OPTIONS, exportProjectAsZip, formatBytes } from '../../lib/zipExport';
import { useCollaborativeFile } from '../../hooks/useCollaborativeFile';
import { ContextTokenBar } from '../shared/ContextTokenBar';
import { AgentChatPanel, QueuedTaskRun } from './AgentChatPanel';
import { TestGenSourceCandidate } from './AutoTestGeneratorPanel';
import { FilesystemNavigator } from './FilesystemNavigator';
import { GitHistoryView } from './GitHistoryView';
import { GitCommitModal } from './GitCommitModal';
import { TaskPlanner } from './TaskPlanner';
import { TestRunner } from './TestRunner';
import { TerminalLogEntry, TerminalRunner } from './TerminalRunner';
import { AgentExecutionGraph } from './AgentExecutionGraph';
import {
  GoogleDrivePanel,
} from './GoogleDrivePanel';
import { DriveAutoSyncHeaderBadge } from './DriveAutoSyncHeaderBadge';
import { DriveFolderPickerModal } from './DriveFolderPickerModal';
import { DriveConfirmDialog, DriveConfirmRequest } from '../shared/DriveConfirmDialog';
import { WorkspaceSettingsModal } from './WorkspaceSettingsModal';
import { CollaborativeBar } from './CollaborativeBar';
import { WorkspaceBreadcrumbs } from './WorkspaceBreadcrumbs';
import { getAccessToken } from '../../lib/googleAuth';
import {
  fetchMountableDriveFolderFiles,
  inferMimeFromFilename,
  MountDriveFolderResult,
  updateDriveFileContent,
  uploadNewDriveFile,
} from '../../lib/googleDrive';
import {
  DriveMountSyncStatus,
  LinkedDriveFileMeta,
  MountedDriveDirectory,
  TaskStep,
  WorkspaceTestCaseResult,
  WorkspaceTestRunSummary,
  WorkspaceTestSuite,
} from '../../types';

type LeftTab = 'files' | 'tasks' | 'tests' | 'checkpoints' | 'drive' | 'skills';
type EditorMode = 'code' | 'diff' | 'history' | 'terminal' | 'graph';

function isWorkspaceTestPath(filePath: string): boolean {
  const norm = filePath.replace(/\\/g, '/').toLowerCase();
  return (
    /\.(test|spec)\.(ts|tsx|js|mjs|cjs)$/.test(norm) ||
    (/^tests?\/.+\.(ts|tsx|js|mjs|cjs)$/.test(norm) && !norm.endsWith('.d.ts'))
  );
}

interface QuickProposal {
  action: string;
  summary: string;
  proposedCode?: string;
  notes?: string[];
  text?: string;
  latencyMs: number;
  totalTokens?: number;
  model: string;
}

export function WorkspaceView() {
  const {
    activeProject,
    updateProjectMeta,
    files,
    activeFile,
    setActiveFileId,
    updateFileContent,
    createFile,
    deleteFile,
    renameFile,
    checkpoints,
    createCheckpoint,
    restoreCheckpoint,
    skills,
    toggleSkill,
    mcpServers,
    toggleMcpServer,
    addMcpServer,
    removeMcpServer,
    threads,
    activeThread,
    createThread,
    tokenBudgetCap,
    setTokenBudgetCap,
    tokenBudgetConfig,
    workspaceChatDraft,
    workspaceAttachFile,
    quickAskModel,
    taskPlan,
    updateTaskStepStatus,
    linkedDriveFiles,
    setLinkedDriveFiles,
    mountedDriveDirectories,
    setMountedDriveDirectories,
    lastDriveAutoSync,
    setLastDriveAutoSync,
    promptSchema,
    workflowNodes,
    evalCases,
    recordTrace,
    agentExecutionTurns,
    addAgentExecutionTurn,
    clearAgentExecutionTurns,
    pushToast,
    setManagedAgentActivity,
    exportPlatformSnapshot,
    resetPlatformState,
  } = usePlatform();

  const [leftTab, setLeftTab] = useState<LeftTab>('files');
  const [editorMode, setEditorMode] = useState<EditorMode>('code');
  const [focusedGraphTurnId, setFocusedGraphTurnId] = useState<string | null>(null);
  const [queuedChatPrompt, setQueuedChatPrompt] = useState<{
    nonce: number;
    prompt: string;
  } | null>(null);
  const [directoryFocus, setDirectoryFocus] = useState<{ path: string; nonce: number } | null>(
    null
  );
  const [selectedCheckpointId, setSelectedCheckpointId] = useState<string | null>(
    checkpoints[0]?.id ?? null
  );
  const [queuedTask, setQueuedTask] = useState<QueuedTaskRun | null>(null);
  const [runningTaskStepId, setRunningTaskStepId] = useState<string | null>(null);
  const [autoRunTasks, setAutoRunTasks] = useState(false);
  const autoRunTasksRef = useRef(false);
  autoRunTasksRef.current = autoRunTasks;

  const [commitMessage, setCommitMessage] = useState('');
  const [draftingCommit, setDraftingCommit] = useState(false);
  const [commitModalOpen, setCommitModalOpen] = useState(false);
  const [settingsModalOpen, setSettingsModalOpen] = useState(false);
  const [exportingZip, setExportingZip] = useState(false);

  // Real-time Yjs CRDT collaboration room (isolated per project by default)
  const [collabRoomId, setCollabRoomId] = useState<string>(() => {
    try {
      const fromUrl = new URLSearchParams(window.location.search).get('room')?.trim();
      if (fromUrl) return fromUrl.slice(0, 48);
    } catch {
      // Ignore
    }
    return activeProject.collabRoomId || 'main';
  });
  const [copiedInvite, setCopiedInvite] = useState(false);
  const editorTextareaRef = useRef<HTMLTextAreaElement | null>(null);

  const handleRemoteFileContent = useCallback(
    (mergedContent: string) => {
      updateFileContent(activeFile.id, mergedContent);
    },
    [activeFile.id, updateFileContent]
  );

  const collab = useCollaborativeFile({
    roomId: collabRoomId,
    filePath: activeFile.path,
    currentContent: activeFile.content,
    onRemoteContentChange: handleRemoteFileContent,
    textareaRef: editorTextareaRef,
  });

  const handleChangeCollabRoom = (nextRoom: string) => {
    setCollabRoomId(nextRoom);
    updateProjectMeta(activeProject.id, { collabRoomId: nextRoom });
    try {
      const url = new URL(window.location.href);
      url.searchParams.set('room', nextRoom);
      window.history.replaceState({}, '', url.toString());
    } catch {
      // Ignore history errors in sandboxed iframes
    }
    pushToast(`Joined collaborative room "${nextRoom}"`, 'info');
  };

  const handleCopyInviteLink = async () => {
    try {
      const url = new URL(window.location.href);
      url.searchParams.set('room', collabRoomId);
      await navigator.clipboard.writeText(url.toString());
      setCopiedInvite(true);
      pushToast(`Copied room link for "${collabRoomId}"`, 'success');
      window.setTimeout(() => setCopiedInvite(false), 1800);
    } catch {
      pushToast('Failed to copy collaboration link', 'error');
    }
  };

  const remotePeersByLine = useMemo(() => {
    const map = new Map<number, typeof collab.remotePeers>();
    for (const peer of collab.remotePeers) {
      const list = map.get(peer.line) || [];
      list.push(peer);
      map.set(peer.line, list);
    }
    return map;
  }, [collab.remotePeers]);

  const [newMcpName, setNewMcpName] = useState('');
  const [newMcpUrl, setNewMcpUrl] = useState('');
  const [newMcpTools, setNewMcpTools] = useState('');
  const [copiedSkillId, setCopiedSkillId] = useState<string | null>(null);

  const [quickLoading, setQuickLoading] = useState<string | null>(null);
  const [quickError, setQuickError] = useState<string | null>(null);
  const [proposal, setProposal] = useState<QuickProposal | null>(null);

  const completedTaskCount = useMemo(
    () => taskPlan.steps.filter((s) => s.status === 'completed').length,
    [taskPlan.steps]
  );

  // Linked Workspace <-> Google Drive files for push-back sync (scoped per project)
  const linkedDriveFilesRef = useRef<Record<string, LinkedDriveFileMeta>>({});
  linkedDriveFilesRef.current = linkedDriveFiles;

  // Snapshot of last cloud-synced content per WorkspaceFile.id
  const syncedContentByFileIdRef = useRef<Record<string, string>>(
    Object.fromEntries(
      files
        .filter((f) => Boolean(linkedDriveFiles[f.id]))
        .map((f) => [f.id, f.content])
    )
  );
  const filesRef = useRef(files);
  filesRef.current = files;

  const handleImportDriveFile = useCallback(
    (suggestedPath: string, content: string, driveMeta: LinkedDriveFileMeta) => {
      const existing = files.find(
        (f) => f.path.toLowerCase() === suggestedPath.toLowerCase()
      );
      if (existing) {
        syncedContentByFileIdRef.current[existing.id] = content;
        updateFileContent(existing.id, content);
        setActiveFileId(existing.id);
        setLinkedDriveFiles((prev) => ({ ...prev, [existing.id]: driveMeta }));
      } else {
        const created = createFile(suggestedPath, content);
        syncedContentByFileIdRef.current[created.id] = content;
        setLinkedDriveFiles((prev) => ({ ...prev, [created.id]: driveMeta }));
      }
      setProposal(null);
      setEditorMode('code');
    },
    [files, updateFileContent, setActiveFileId, createFile, setLinkedDriveFiles]
  );

  const handleLinkWorkspaceFileToDrive = useCallback(
    (workspaceFileId: string, driveMeta: LinkedDriveFileMeta) => {
      const target = filesRef.current.find((f) => f.id === workspaceFileId);
      if (target) {
        syncedContentByFileIdRef.current[workspaceFileId] = target.content;
      }
      setLinkedDriveFiles((prev) => ({ ...prev, [workspaceFileId]: driveMeta }));
    },
    [setLinkedDriveFiles]
  );

  const [driveFolderPickerOpen, setDriveFolderPickerOpen] = useState(false);
  const mountedDriveDirectoriesRef = useRef<MountedDriveDirectory[]>([]);
  mountedDriveDirectoriesRef.current = mountedDriveDirectories;

  const [driveConfirmRequest, setDriveConfirmRequest] =
    useState<DriveConfirmRequest | null>(null);
  const [driveConfirmBusy, setDriveConfirmBusy] = useState(false);

  const syncTimersRef = useRef<Record<string, number>>({});
  const activePushInFlightRef = useRef<Set<string>>(new Set());

  const getDirtyFilesForMount = useCallback((mountRootPath: string) => {
    const prefix = `${mountRootPath}/`;
    return filesRef.current.filter((f) => {
      if (!f.path.startsWith(prefix)) return false;
      const synced = syncedContentByFileIdRef.current[f.id];
      return synced === undefined || synced !== f.content;
    });
  }, []);

  const pushMountChangesToDrive = useCallback(
    async (mountRootPath: string, isBackgroundAutoSync: boolean) => {
      const mount = mountedDriveDirectoriesRef.current.find(
        (m) => m.mountRootPath === mountRootPath
      );
      if (!mount) return;
      if (activePushInFlightRef.current.has(mountRootPath)) return;

      const dirtyAtStart = getDirtyFilesForMount(mountRootPath);
      if (dirtyAtStart.length === 0) {
        setMountedDriveDirectories((prev) =>
          prev.map((m) =>
            m.mountRootPath === mountRootPath
              ? { ...m, syncStatus: 'synced', pendingCount: 0, lastSyncError: undefined }
              : m
          )
        );
        return;
      }

      const token = await getAccessToken();
      if (!token) {
        setMountedDriveDirectories((prev) =>
          prev.map((m) =>
            m.mountRootPath === mountRootPath
              ? {
                  ...m,
                  autoSync: false,
                  syncStatus: 'error',
                  lastSyncError: 'Sign in required',
                }
              : m
          )
        );
        pushToast('Google Drive session expired. Sign in again to sync changes.', 'error');
        return;
      }

      activePushInFlightRef.current.add(mountRootPath);
      setMountedDriveDirectories((prev) =>
        prev.map((m) =>
          m.mountRootPath === mountRootPath
            ? { ...m, syncStatus: 'syncing', lastSyncError: undefined }
            : m
        )
      );

      let pushedCount = 0;
      const prefix = `${mountRootPath}/`;

      try {
        for (const fileSnapshot of dirtyAtStart) {
          const currentFile =
            filesRef.current.find((f) => f.id === fileSnapshot.id) || fileSnapshot;
          const contentToPush = currentFile.content;
          const linkedMeta = linkedDriveFilesRef.current[currentFile.id];

          if (linkedMeta) {
            const mime = linkedMeta.mimeType.startsWith('application/vnd.google-apps.')
              ? 'text/markdown'
              : inferMimeFromFilename(linkedMeta.driveFileName);
            await updateDriveFileContent(token, linkedMeta.driveFileId, {
              content: contentToPush,
              mimeType: mime,
            });
          } else {
            const relativeName = currentFile.path.startsWith(prefix)
              ? currentFile.path.slice(prefix.length).replace(/\//g, '-')
              : currentFile.path.split('/').pop() || currentFile.path;
            const created = await uploadNewDriveFile(token, {
              name: relativeName,
              content: contentToPush,
              mimeType: inferMimeFromFilename(relativeName),
              parentId: mount.driveFolderId,
            });
            setLinkedDriveFiles((prev) => ({
              ...prev,
              [currentFile.id]: {
                driveFileId: created.id,
                driveFileName: created.name,
                mimeType: created.mimeType,
              },
            }));
          }

          syncedContentByFileIdRef.current[currentFile.id] = contentToPush;
          pushedCount += 1;
        }

        const remainingDirty = getDirtyFilesForMount(mountRootPath).length;
        const mountedTotal = filesRef.current.filter((f) => f.path.startsWith(prefix)).length;
        const syncTimestamp = new Date().toISOString();

        setMountedDriveDirectories((prev) =>
          prev.map((m) =>
            m.mountRootPath === mountRootPath
              ? {
                  ...m,
                  fileCount: mountedTotal,
                  pendingCount: remainingDirty,
                  syncStatus: remainingDirty > 0 ? 'pending' : 'synced',
                  lastSyncedAt: syncTimestamp,
                  lastAutoSyncedAt:
                    isBackgroundAutoSync && pushedCount > 0 ? syncTimestamp : m.lastAutoSyncedAt,
                  lastSyncError: undefined,
                }
              : m
          )
        );

        if (isBackgroundAutoSync && pushedCount > 0) {
          setLastDriveAutoSync({
            timestamp: syncTimestamp,
            folderName: mount.driveFolderName,
            mountRootPath: mount.mountRootPath,
            filesPushed: pushedCount,
          });
        }

        if (!isBackgroundAutoSync && pushedCount > 0) {
          pushToast(
            `Pushed ${pushedCount} file${pushedCount === 1 ? '' : 's'} to Google Drive "${mount.driveFolderName}"`,
            'success'
          );
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Background Drive sync failed.';
        setMountedDriveDirectories((prev) =>
          prev.map((m) =>
            m.mountRootPath === mountRootPath
              ? { ...m, syncStatus: 'error', lastSyncError: msg }
              : m
          )
        );
        pushToast(`Drive sync error (${mount.mountRootPath}/): ${msg}`, 'error');
      } finally {
        activePushInFlightRef.current.delete(mountRootPath);
      }
    },
    [getDirtyFilesForMount, pushToast]
  );

  // Watch workspace files & mounted directories to update dirty counts and run debounced auto-sync
  useEffect(() => {
    if (mountedDriveDirectories.length === 0) return;

    setMountedDriveDirectories((prev) => {
      let changed = false;
      const next = prev.map((mount) => {
        const prefix = `${mount.mountRootPath}/`;
        const mountFiles = files.filter((f) => f.path.startsWith(prefix));
        const dirty = mountFiles.filter((f) => {
          const synced = syncedContentByFileIdRef.current[f.id];
          return synced === undefined || synced !== f.content;
        });

        const nextPendingCount = dirty.length;
        const nextStatus: DriveMountSyncStatus =
          mount.syncStatus === 'syncing'
            ? 'syncing'
            : nextPendingCount > 0
            ? mount.autoSync
              ? 'pending'
              : mount.syncStatus === 'error'
              ? 'error'
              : 'idle'
            : mount.lastSyncedAt
            ? 'synced'
            : 'idle';

        if (
          mount.pendingCount !== nextPendingCount ||
          mount.syncStatus !== nextStatus ||
          mount.fileCount !== mountFiles.length
        ) {
          changed = true;
          return {
            ...mount,
            fileCount: mountFiles.length,
            pendingCount: nextPendingCount,
            syncStatus: nextStatus,
          };
        }
        return mount;
      });
      return changed ? next : prev;
    });

    for (const mount of mountedDriveDirectories) {
      const existingTimer = syncTimersRef.current[mount.mountRootPath];
      if (existingTimer) {
        window.clearTimeout(existingTimer);
        delete syncTimersRef.current[mount.mountRootPath];
      }

      if (!mount.autoSync || mount.syncStatus === 'syncing') continue;

      const dirty = getDirtyFilesForMount(mount.mountRootPath);
      if (dirty.length > 0) {
        syncTimersRef.current[mount.mountRootPath] = window.setTimeout(() => {
          delete syncTimersRef.current[mount.mountRootPath];
          void pushMountChangesToDrive(mount.mountRootPath, true);
        }, 1500);
      }
    }
  }, [files, mountedDriveDirectories, getDirtyFilesForMount, pushMountChangesToDrive]);

  useEffect(() => {
    return () => {
      for (const timerId of Object.values(syncTimersRef.current)) {
        window.clearTimeout(timerId);
      }
    };
  }, []);

  const applyMountResult = useCallback(
    (
      folder: { id: string; name: string },
      result: MountDriveFolderResult,
      focusExplorer: boolean
    ) => {
      const existingByPath = new Map(files.map((f) => [f.path.toLowerCase(), f]));
      const nextLinks: Record<string, LinkedDriveFileMeta> = {};

      for (const item of result.imported) {
        const match = existingByPath.get(item.workspacePath.toLowerCase());
        const meta: LinkedDriveFileMeta = {
          driveFileId: item.driveFile.id,
          driveFileName: item.driveFile.name,
          mimeType: item.driveFile.mimeType,
        };
        if (match) {
          syncedContentByFileIdRef.current[match.id] = item.content;
          updateFileContent(match.id, item.content);
          nextLinks[match.id] = meta;
        } else {
          const created = createFile(item.workspacePath, item.content);
          syncedContentByFileIdRef.current[created.id] = item.content;
          nextLinks[created.id] = meta;
        }
      }

      if (Object.keys(nextLinks).length > 0) {
        setLinkedDriveFiles((prev) => ({ ...prev, ...nextLinks }));
      }

      setMountedDriveDirectories((prev) => {
        const existingMount = prev.find((m) => m.mountRootPath === result.mountRootPath);
        const mountEntry: MountedDriveDirectory = {
          driveFolderId: folder.id,
          driveFolderName: folder.name,
          mountRootPath: result.mountRootPath,
          fileCount: result.imported.length,
          mountedAt: existingMount?.mountedAt || new Date().toISOString(),
          autoSync: existingMount?.autoSync ?? false,
          syncStatus: 'synced',
          pendingCount: 0,
          lastSyncedAt: new Date().toISOString(),
          lastAutoSyncedAt: existingMount?.lastAutoSyncedAt,
        };
        const filtered = prev.filter((m) => m.mountRootPath !== result.mountRootPath);
        return [mountEntry, ...filtered];
      });

      if (result.imported.length > 0 && focusExplorer) {
        setLeftTab('files');
        setDirectoryFocus({ path: result.mountRootPath, nonce: Date.now() });
        setProposal(null);
        setEditorMode('code');
      }

      const skippedNote =
        result.skippedNames.length > 0
          ? ` (${result.skippedNames.length} binary/unsupported skipped)`
          : '';
      const truncatedNote = result.truncated ? ' · capped at 25 files' : '';

      if (result.imported.length === 0) {
        pushToast(
          `Mounted "${folder.name}" (${result.mountRootPath}/), no text or document files found${skippedNote}`,
          'info'
        );
      } else {
        pushToast(
          `Mounted "${folder.name}" -> ${result.mountRootPath}/ (${result.imported.length} files${skippedNote}${truncatedNote})`,
          'success'
        );
      }
    },
    [files, updateFileContent, createFile, pushToast]
  );

  const handleMountDriveFolder = useCallback(
    (folder: { id: string; name: string }, result: MountDriveFolderResult) => {
      applyMountResult(folder, result, true);
    },
    [applyMountResult]
  );

  const handleRefreshMountedDirectory = useCallback(
    async (mount: MountedDriveDirectory) => {
      const token = await getAccessToken();
      if (!token) {
        pushToast('Sign in to Google Drive again to sync mounted folders.', 'error');
        return;
      }
      const result = await fetchMountableDriveFolderFiles(
        token,
        { id: mount.driveFolderId, name: mount.driveFolderName },
        {
          mountRootPath: mount.mountRootPath,
          includeSubfolders: true,
          maxDepth: 2,
          maxFiles: 25,
        }
      );
      applyMountResult(
        { id: mount.driveFolderId, name: mount.driveFolderName },
        result,
        false
      );
    },
    [applyMountResult, pushToast]
  );

  const handleToggleMountedAutoSync = useCallback(
    (mountRootPath: string) => {
      const target = mountedDriveDirectoriesRef.current.find(
        (m) => m.mountRootPath === mountRootPath
      );
      if (!target) return;

      if (target.autoSync) {
        const timerId = syncTimersRef.current[mountRootPath];
        if (timerId) {
          window.clearTimeout(timerId);
          delete syncTimersRef.current[mountRootPath];
        }
        setMountedDriveDirectories((prev) =>
          prev.map((m) =>
            m.mountRootPath === mountRootPath
              ? { ...m, autoSync: false, syncStatus: m.pendingCount > 0 ? 'idle' : m.syncStatus }
              : m
          )
        );
        pushToast(`Paused background auto-sync for "${mountRootPath}/"`, 'info');
        return;
      }

      const prefix = `${mountRootPath}/`;
      const mountFiles = filesRef.current.filter((f) => f.path.startsWith(prefix));
      const dirtyFiles = getDirtyFilesForMount(mountRootPath);

      setDriveConfirmRequest({
        title: 'Enable Background Auto-Sync to Google Drive?',
        description: `While enabled, Kestrel will automatically push local edits inside "${mountRootPath}/" to overwrite matching files in Google Drive folder "${target.driveFolderName}" after 1.5s of inactivity.`,
        affectedItems: mountFiles.slice(0, 10).map((f) => {
          const linked = linkedDriveFilesRef.current[f.id];
          const isDirty = dirtyFiles.some((d) => d.id === f.id);
          return {
            name: `${f.path}${isDirty ? ' (pending push)' : ''}`,
            detail: linked
              ? `Drive ID: ${linked.driveFileId}`
              : `New file -> will upload to "${target.driveFolderName}"`,
          };
        }),
        confirmLabel: 'Enable Auto-Sync',
        tone: 'update',
        onConfirm: async () => {
          setMountedDriveDirectories((prev) =>
            prev.map((m) =>
              m.mountRootPath === mountRootPath
                ? {
                    ...m,
                    autoSync: true,
                    syncStatus: dirtyFiles.length > 0 ? 'pending' : 'synced',
                  }
                : m
            )
          );
          pushToast(`Enabled background auto-sync for "${mountRootPath}/"`, 'success');
          if (dirtyFiles.length > 0) {
            await pushMountChangesToDrive(mountRootPath, true);
          }
        },
      });
    },
    [getDirtyFilesForMount, pushMountChangesToDrive, pushToast]
  );

  const handlePushMountedDirectory = useCallback(
    (mount: MountedDriveDirectory) => {
      const dirtyFiles = getDirtyFilesForMount(mount.mountRootPath);
      if (dirtyFiles.length === 0) return;

      setDriveConfirmRequest({
        title: 'Push Local Changes to Google Drive?',
        description: `Overwrite or upload ${dirtyFiles.length} modified file${
          dirtyFiles.length === 1 ? '' : 's'
        } from "${mount.mountRootPath}/" to Google Drive folder "${mount.driveFolderName}"?`,
        affectedItems: dirtyFiles.slice(0, 10).map((f) => {
          const linked = linkedDriveFilesRef.current[f.id];
          return {
            name: f.path,
            detail: linked
              ? `Overwrite Drive ID: ${linked.driveFileId}`
              : `Create in "${mount.driveFolderName}"`,
          };
        }),
        confirmLabel: `Push ${dirtyFiles.length} File${dirtyFiles.length === 1 ? '' : 's'}`,
        tone: 'update',
        onConfirm: async () => {
          await pushMountChangesToDrive(mount.mountRootPath, false);
        },
      });
    },
    [getDirtyFilesForMount, pushMountChangesToDrive]
  );

  const handleUnmountDirectory = useCallback(
    (mountRootPath: string) => {
      const timerId = syncTimersRef.current[mountRootPath];
      if (timerId) {
        window.clearTimeout(timerId);
        delete syncTimersRef.current[mountRootPath];
      }
      setMountedDriveDirectories((prev) =>
        prev.filter((m) => m.mountRootPath !== mountRootPath)
      );
      pushToast(`Unmounted cloud directory "${mountRootPath}/"`, 'info');
    },
    [pushToast]
  );

  // Real-time Workspace Test Runner state
  const [suiteResultsById, setSuiteResultsById] = useState<Record<string, WorkspaceTestSuite>>({});
  const [testRunSummary, setTestRunSummary] = useState<WorkspaceTestRunSummary>({
    runId: '',
    totalSuites: 0,
    totalTests: 0,
    passed: 0,
    failed: 0,
    skipped: 0,
    durationMs: 0,
    status: 'idle',
  });
  const [runningTests, setRunningTests] = useState(false);
  const [watchTestsOnEdit, setWatchTestsOnEdit] = useState(false);
  const [includeIntegritySuite, setIncludeIntegritySuite] = useState(true);
  const testAbortRef = useRef<AbortController | null>(null);

  const testSuites = useMemo<WorkspaceTestSuite[]>(() => {
    const unitFiles = files
      .filter((f) => isWorkspaceTestPath(f.path))
      .sort((a, b) => a.path.localeCompare(b.path));

    const list: WorkspaceTestSuite[] = unitFiles.map((f) => {
      const id = `suite:${f.path}`;
      const existing = suiteResultsById[id];
      if (existing) return existing;
      return {
        id,
        name: f.path.split('/').pop() || f.path,
        filePath: f.path,
        kind: 'unit',
        status: 'idle',
        passedCount: 0,
        failedCount: 0,
        skippedCount: 0,
        tests: [],
        logs: [],
      };
    });

    if (includeIntegritySuite) {
      const integrityId = 'suite:__integrity__';
      list.push(
        suiteResultsById[integrityId] || {
          id: integrityId,
          name: 'Workspace Integrity & SDK Compliance',
          filePath: '__integrity__',
          kind: 'integrity',
          status: 'idle',
          passedCount: 0,
          failedCount: 0,
          skippedCount: 0,
          tests: [],
          logs: [],
        }
      );
    }

    return list;
  }, [files, suiteResultsById, includeIntegritySuite]);

  const handleStopTests = useCallback(() => {
    if (testAbortRef.current) {
      testAbortRef.current.abort();
      testAbortRef.current = null;
    }
    setRunningTests(false);
    setManagedAgentActivity('idle');
    setTestRunSummary((prev) =>
      prev.status === 'running'
        ? {
            ...prev,
            status: prev.failed > 0 ? 'failed' : 'idle',
            activeTestName: undefined,
          }
        : prev
    );
  }, [setManagedAgentActivity]);

  const handleRunTestSuites = useCallback(
    async (
      targetSuitePaths?: string[],
      filterPattern?: string,
      overrideFiles?: Array<{ path: string; content: string; language?: string }>
    ) => {
      if (runningTests) return;

      const sourceFilesPayload =
        overrideFiles ||
        files.map((f) => ({ path: f.path, content: f.content, language: f.language }));

      const controller = new AbortController();
      testAbortRef.current = controller;
      setRunningTests(true);
      setManagedAgentActivity('active', 'Executing workspace test suites in real-time');

      const startedIso = new Date().toISOString();
      const targetSet =
        targetSuitePaths && targetSuitePaths.length > 0 ? new Set(targetSuitePaths) : null;

      // Reset targeted suites immediately so live progress starts crisp
      setSuiteResultsById((prev) => {
        const next = { ...prev };
        for (const s of testSuites) {
          if (!targetSet || targetSet.has(s.filePath)) {
            next[s.id] = {
              ...s,
              status: 'running',
              durationMs: undefined,
              passedCount: 0,
              failedCount: 0,
              skippedCount: 0,
              tests: [],
              logs: [],
            };
          }
        }
        if (targetSet) {
          for (const targetPath of targetSet) {
            const suiteId = `suite:${targetPath}`;
            if (!next[suiteId]) {
              next[suiteId] = {
                id: suiteId,
                name: targetPath.split('/').pop() || targetPath,
                filePath: targetPath,
                kind: 'unit',
                status: 'running',
                passedCount: 0,
                failedCount: 0,
                skippedCount: 0,
                tests: [],
                logs: [],
              };
            }
          }
        }
        return next;
      });

      setTestRunSummary({
        runId: `run-${Date.now()}`,
        totalSuites: targetSet ? targetSet.size : testSuites.length,
        totalTests: 0,
        passed: 0,
        failed: 0,
        skipped: 0,
        durationMs: 0,
        status: 'running',
        activeTestName: 'Compiling workspace modules...',
        startedAt: startedIso,
      });

      try {
        const res = await fetch('/api/workspace/tests/run', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            files: sourceFilesPayload,
            targetSuitePaths,
            includeIntegritySuite,
            filterPattern,
          }),
        });

        if (!res.ok || !res.body) {
          throw new Error(`Test runner endpoint returned ${res.status}`);
        }

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const frames = buffer.split('\n\n');
          buffer = frames.pop() || '';

          for (const frame of frames) {
            const line = frame
              .split('\n')
              .find((l) => l.startsWith('data:'));
            if (!line) continue;
            const rawJson = line.slice(5).trim();
            if (!rawJson) continue;

            let evt: any;
            try {
              evt = JSON.parse(rawJson);
            } catch {
              continue;
            }

            if (evt.type === 'suite-start') {
              setSuiteResultsById((prev) => ({
                ...prev,
                [evt.suiteId]: {
                  id: evt.suiteId,
                  name: evt.name,
                  filePath: evt.filePath,
                  kind: evt.kind,
                  status: 'running',
                  passedCount: 0,
                  failedCount: 0,
                  skippedCount: 0,
                  tests: [],
                  logs: [],
                },
              }));
            } else if (evt.type === 'test-start') {
              setTestRunSummary((prev) => ({
                ...prev,
                totalTests: prev.totalTests + 1,
                activeTestName: evt.fullName || evt.title,
              }));
              setSuiteResultsById((prev) => {
                const suite = prev[evt.suiteId];
                if (!suite) return prev;
                const nextCase: WorkspaceTestCaseResult = {
                  id: evt.testId,
                  suiteId: evt.suiteId,
                  suitePath: suite.filePath,
                  title: evt.title,
                  fullName: evt.fullName,
                  status: 'running',
                };
                return {
                  ...prev,
                  [evt.suiteId]: {
                    ...suite,
                    tests: [...suite.tests, nextCase],
                  },
                };
              });
            } else if (evt.type === 'test-result') {
              setTestRunSummary((prev) => ({
                ...prev,
                passed: prev.passed + (evt.status === 'passed' ? 1 : 0),
                failed: prev.failed + (evt.status === 'failed' ? 1 : 0),
                skipped: prev.skipped + (evt.status === 'skipped' ? 1 : 0),
              }));
              setSuiteResultsById((prev) => {
                const suite = prev[evt.suiteId];
                if (!suite) return prev;
                const updatedTests = suite.tests.map((t) =>
                  t.id === evt.testId
                    ? {
                        ...t,
                        status: evt.status,
                        durationMs: evt.durationMs,
                        error: evt.error,
                      }
                    : t
                );
                return {
                  ...prev,
                  [evt.suiteId]: {
                    ...suite,
                    passedCount: updatedTests.filter((t) => t.status === 'passed').length,
                    failedCount: updatedTests.filter((t) => t.status === 'failed').length,
                    skippedCount: updatedTests.filter((t) => t.status === 'skipped').length,
                    tests: updatedTests,
                  },
                };
              });
            } else if (evt.type === 'log') {
              setSuiteResultsById((prev) => {
                const suite = prev[evt.suiteId];
                if (!suite) return prev;
                return {
                  ...prev,
                  [evt.suiteId]: {
                    ...suite,
                    logs: [...suite.logs.slice(-49), { level: evt.level || 'info', text: evt.text }],
                  },
                };
              });
            } else if (evt.type === 'suite-complete') {
              setSuiteResultsById((prev) => {
                const suite = prev[evt.suiteId];
                if (!suite) return prev;
                return {
                  ...prev,
                  [evt.suiteId]: {
                    ...suite,
                    status: evt.status,
                    durationMs: evt.durationMs,
                    passedCount: evt.passedCount,
                    failedCount: evt.failedCount,
                    skippedCount: evt.skippedCount,
                  },
                };
              });
            } else if (evt.type === 'run-complete') {
              setTestRunSummary({
                runId: evt.runId,
                totalSuites: testSuites.length,
                totalTests: evt.totalTests,
                passed: evt.passed,
                failed: evt.failed,
                skipped: evt.skipped,
                durationMs: evt.durationMs,
                status: evt.status,
                startedAt: startedIso,
                finishedAt: new Date().toISOString(),
              });
              recordTrace({
                pillar: 'workspace',
                action: 'Workspace Test Suite Run',
                model: quickAskModel,
                latencyMs: evt.durationMs || 0,
                status: evt.failed > 0 ? 'error' : 'ok',
                requestSummary: `${targetSet ? targetSuitePaths?.join(', ') : 'All suites'}`,
                responseSummary: `${evt.passed} passed, ${evt.failed} failed, ${evt.skipped} skipped (${evt.durationMs}ms)`,
                error: evt.failed > 0 ? `${evt.failed} test failure(s)` : undefined,
              });
            } else if (evt.type === 'error') {
              throw new Error(evt.message || 'Test runner stream failed.');
            }
          }
        }
      } catch (err: any) {
        if (err?.name !== 'AbortError') {
          const msg = err instanceof Error ? err.message : 'Test execution failed.';
          pushToast(msg, 'error');
          setTestRunSummary((prev) => ({
            ...prev,
            status: 'failed',
            activeTestName: undefined,
          }));
        }
      } finally {
        testAbortRef.current = null;
        setRunningTests(false);
        setManagedAgentActivity('idle');
      }
    },
    [
      runningTests,
      files,
      includeIntegritySuite,
      testSuites,
      quickAskModel,
      recordTrace,
      pushToast,
      setManagedAgentActivity,
    ]
  );

  // Real-time Watch Mode: re-run tests automatically (debounced) when workspace code changes
  const watchMountedRef = useRef(false);
  useEffect(() => {
    if (!watchTestsOnEdit) {
      watchMountedRef.current = false;
      return;
    }
    if (!watchMountedRef.current) {
      watchMountedRef.current = true;
      return;
    }
    const timer = window.setTimeout(() => {
      if (!runningTests) {
        void handleRunTestSuites();
      }
    }, 750);
    return () => window.clearTimeout(timer);
    // Intentionally watch file content snapshots without re-triggering on run state changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [watchTestsOnEdit, files]);

  const handleCreateTestFile = (filePath: string) => {
    const existing = files.find((f) => f.path === filePath);
    if (existing) {
      setActiveFileId(existing.id);
      setEditorMode('code');
      pushToast(`Opened existing ${filePath}`, 'info');
      return;
    }
    const starter = `describe('${filePath}', () => {\n  it('passes baseline assertion', () => {\n    expect(1 + 1).toBe(2);\n  });\n});\n`;
    createFile(filePath, starter);
    setEditorMode('code');
    pushToast(`Created test suite ${filePath}`, 'success');
  };

  // Interactive Terminal & Build Command Runner state (isolated per project via keyed App viewport)
  const [terminalEntries, setTerminalEntries] = useState<TerminalLogEntry[]>(() => [
    {
      id: `term-init-${Date.now()}`,
      kind: 'system',
      text: `Kestrel Isolated Sandbox · ${activeProject.name} (${activeProject.runtimeLabel}) — type "help" or click a build runner above.`,
      timestamp: new Date().toISOString(),
    },
  ]);
  const [terminalCwd, setTerminalCwd] = useState('');
  const [terminalHistory, setTerminalHistory] = useState<string[]>([]);
  const [terminalRunning, setTerminalRunning] = useState(false);
  const [terminalLastExit, setTerminalLastExit] = useState<{
    code: number | null;
    durationMs: number | null;
  }>({ code: null, durationMs: null });
  const terminalAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      terminalAbortRef.current?.abort();
    };
  }, []);

  const appendTerminalEntry = useCallback(
    (entry: Omit<TerminalLogEntry, 'id' | 'timestamp'> & { timestamp?: string }) => {
      setTerminalEntries((prev) => {
        const next: TerminalLogEntry = {
          id: `term-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          timestamp: entry.timestamp || new Date().toISOString(),
          ...entry,
        };
        const combined = [...prev, next];
        return combined.length > 400 ? combined.slice(combined.length - 400) : combined;
      });
    },
    []
  );

  const handleClearTerminal = useCallback(() => {
    setTerminalEntries([]);
    setTerminalLastExit({ code: null, durationMs: null });
  }, []);

  const handleStopTerminalCommand = useCallback(() => {
    if (terminalAbortRef.current) {
      terminalAbortRef.current.abort();
      terminalAbortRef.current = null;
    }
    setTerminalRunning(false);
    appendTerminalEntry({
      kind: 'stderr',
      text: '^C Process aborted by user.',
    });
    setTerminalLastExit({ code: 130, durationMs: null });
  }, [appendTerminalEntry]);

  const handleRunTerminalCommand = useCallback(
    async (rawCommand: string) => {
      const cmd = rawCommand.trim();
      if (!cmd || terminalRunning) return;

      setTerminalHistory((prev) => {
        const filtered = prev.filter((item) => item !== cmd);
        return [...filtered.slice(-49), cmd];
      });

      appendTerminalEntry({
        kind: 'command',
        text: cmd,
        cwd: terminalCwd,
      });

      const controller = new AbortController();
      terminalAbortRef.current = controller;
      setTerminalRunning(true);

      try {
        const res = await fetch('/api/workspace/terminal/exec', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            command: cmd,
            cwd: terminalCwd,
            files: files.map((f) => ({ path: f.path, content: f.content, language: f.language })),
            project: {
              id: activeProject.id,
              name: activeProject.name,
              runtimeLabel: activeProject.runtimeLabel,
              template: activeProject.template,
              envVars: activeProject.envVars,
            },
          }),
        });

        if (!res.ok || !res.body) {
          throw new Error(`Terminal runner returned HTTP ${res.status}`);
        }

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const frames = buffer.split('\n\n');
          buffer = frames.pop() || '';

          for (const frame of frames) {
            const line = frame
              .split('\n')
              .find((l) => l.startsWith('data:'));
            if (!line) continue;
            const rawJson = line.slice(5).trim();
            if (!rawJson) continue;

            let evt: {
              type: string;
              text?: string;
              cwd?: string;
              code?: number;
              durationMs?: number;
            };
            try {
              evt = JSON.parse(rawJson);
            } catch {
              continue;
            }

            if (evt.type === 'clear') {
              setTerminalEntries([]);
            } else if (evt.type === 'cwd' && typeof evt.cwd === 'string') {
              setTerminalCwd(evt.cwd);
            } else if (evt.type === 'stdout' && typeof evt.text === 'string') {
              appendTerminalEntry({ kind: 'stdout', text: evt.text });
            } else if (evt.type === 'stderr' && typeof evt.text === 'string') {
              appendTerminalEntry({ kind: 'stderr', text: evt.text });
            } else if (evt.type === 'exit') {
              const code = typeof evt.code === 'number' ? evt.code : 0;
              const durationMs = typeof evt.durationMs === 'number' ? evt.durationMs : 0;
              setTerminalLastExit({ code, durationMs });
              appendTerminalEntry({
                kind: 'status',
                text: `Exited with code ${code}`,
                exitCode: code,
                durationMs,
              });
            }
          }
        }
      } catch (err: unknown) {
        const isAbort = err instanceof Error && err.name === 'AbortError';
        if (!isAbort) {
          const msg = err instanceof Error ? err.message : 'Terminal execution failed.';
          appendTerminalEntry({ kind: 'stderr', text: msg });
          setTerminalLastExit({ code: 1, durationMs: null });
          pushToast(msg, 'error');
        }
      } finally {
        terminalAbortRef.current = null;
        setTerminalRunning(false);
      }
    },
    [
      terminalRunning,
      terminalCwd,
      files,
      activeProject.id,
      activeProject.name,
      activeProject.runtimeLabel,
      activeProject.template,
      activeProject.envVars,
      appendTerminalEntry,
      pushToast,
    ]
  );

  const handleFixTestFailureWithAgent = (
    suite: WorkspaceTestSuite,
    testCase: WorkspaceTestCaseResult
  ) => {
    if (suite.kind === 'unit') {
      const target = files.find((f) => f.path === suite.filePath);
      if (target) {
        setActiveFileId(target.id);
        setEditorMode('code');
      }
    }
    setQueuedTask({
      runId: `fix-test-${Date.now()}`,
      stepId: testCase.id,
      title: `Fix test: ${testCase.title}`,
      targetFilePath: suite.kind === 'unit' ? suite.filePath : activeFile.path,
      prompt: [
        `Fix the failing test in ${suite.kind === 'unit' ? suite.filePath : 'workspace checks'}:`,
        `Test: ${testCase.fullName}`,
        `Error: ${testCase.error || 'Assertion failed'}`,
        'Explain the root cause and provide the corrected implementation.',
      ].join('\n'),
    });
  };

  const handleRunStepWithAgent = (step: TaskStep, force = false) => {
    if (runningTaskStepId && !force) return;

    if (step.targetFile) {
      const target = files.find((f) => f.path === step.targetFile);
      if (target) {
        setActiveFileId(target.id);
        setProposal(null);
        setEditorMode('code');
      }
    }

    updateTaskStepStatus(step.id, 'in_progress');
    setRunningTaskStepId(step.id);

    const promptLines = [
      `Execute task plan sub-task: "${step.title}"`,
      taskPlan.goal ? `Overall goal: ${taskPlan.goal}` : '',
      step.detail ? `Instructions: ${step.detail}` : '',
      step.targetFile ? `Target file: ${step.targetFile}` : '',
      'Provide clear, complete code changes ready to apply to the file.',
    ].filter(Boolean);

    setQueuedTask({
      runId: `run-${Date.now()}`,
      stepId: step.id,
      title: step.title,
      targetFilePath: step.targetFile,
      prompt: promptLines.join('\n'),
    });
  };

  const handleRunAllPendingTasks = () => {
    if (runningTaskStepId) return;
    const firstPending = taskPlan.steps.find((s) => s.status === 'pending');
    if (!firstPending) return;
    setAutoRunTasks(true);
    autoRunTasksRef.current = true;
    handleRunStepWithAgent(firstPending);
  };

  const handleStopAutoRunTasks = () => {
    setAutoRunTasks(false);
    autoRunTasksRef.current = false;
    pushToast('Auto-run paused after current sub-task', 'info');
  };

  const handleTaskSettled = (
    stepId: string,
    outcome: 'completed' | 'blocked',
    note: string
  ) => {
    updateTaskStepStatus(stepId, outcome, note);
    setRunningTaskStepId(null);

    if (outcome === 'blocked') {
      setAutoRunTasks(false);
      autoRunTasksRef.current = false;
      pushToast('Planned sub-task blocked due to agent error', 'error');
      return;
    }

    if (autoRunTasksRef.current) {
      const nextStep = taskPlan.steps.find(
        (s) => s.id !== stepId && s.status === 'pending'
      );
      if (nextStep) {
        window.setTimeout(() => {
          if (autoRunTasksRef.current) {
            handleRunStepWithAgent(nextStep, true);
          }
        }, 250);
        return;
      }
      setAutoRunTasks(false);
      autoRunTasksRef.current = false;
      pushToast('All planned sub-tasks completed by agent', 'success');
      return;
    }

    pushToast('Agent completed planned sub-task', 'success');
  };

  const latestCheckpoint = checkpoints[0];

  const modifiedPaths = useMemo(() => {
    const set = new Set<string>();
    const baseFiles = latestCheckpoint?.files || {};
    const workingPaths = new Set<string>();
    for (const file of files) {
      workingPaths.add(file.path);
      if (baseFiles[file.path] !== file.content) {
        set.add(file.path);
      }
    }
    for (const basePath of Object.keys(baseFiles)) {
      if (!workingPaths.has(basePath)) {
        set.add(basePath);
      }
    }
    return set;
  }, [files, latestCheckpoint]);

  const sourceCandidatesForTests = useMemo<TestGenSourceCandidate[]>(() => {
    const baseFiles = latestCheckpoint?.files || {};
    return files
      .filter((f) => !isWorkspaceTestPath(f.path))
      .filter((f) => /\.(ts|tsx|js|jsx|mjs|cjs)$/i.test(f.path))
      .map((f) => {
        const hasBase = f.path in baseFiles;
        const baseContent = hasBase ? baseFiles[f.path] : '';
        const isNew = Boolean(latestCheckpoint) && !hasBase;
        const isModified = Boolean(latestCheckpoint) ? baseContent !== f.content : false;

        if (!isModified && !isNew) {
          return {
            file: f,
            isModified: false,
            isNew: false,
            addedLines: 0,
            removedLines: 0,
            diffSummary: '',
          };
        }

        const diff = computeLineDiff(baseContent, f.content);
        const addedLines = diff.filter((d) => d.type === 'added').length;
        const removedLines = diff.filter((d) => d.type === 'removed').length;
        const changedLines = diff
          .filter((d) => d.type !== 'same')
          .slice(0, 80)
          .map((d) => `${d.type === 'added' ? '+' : '-'} ${d.text}`)
          .join('\n');

        return {
          file: f,
          isModified: true,
          isNew,
          addedLines,
          removedLines,
          diffSummary: changedLines,
        };
      })
      .sort((a, b) => {
        if (a.isModified !== b.isModified) return a.isModified ? -1 : 1;
        return a.file.path.localeCompare(b.file.path);
      });
  }, [files, latestCheckpoint]);

  const checkpointDiff = useMemo(() => {
    const base = latestCheckpoint?.files[activeFile.path] ?? '';
    return computeLineDiff(base, activeFile.content);
  }, [latestCheckpoint, activeFile]);

  const proposalDiff = useMemo(() => {
    if (!proposal?.proposedCode) return [];
    return computeLineDiff(activeFile.content, proposal.proposedCode);
  }, [activeFile.content, proposal]);

  const lineCount = activeFile.content.split('\n').length;

  const runQuickAction = async (
    action: 'explain' | 'refactor' | 'fix-bugs' | 'check-deprecated' | 'generate-tests'
  ) => {
    if (quickLoading) return;
    setQuickLoading(action);
    setQuickError(null);
    setManagedAgentActivity('thinking', `Running Quick Action: ${action} (${activeFile.path})`);

    try {
      const selectedModel = quickAskModel;
      const res = await fetch('/api/quick-action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action,
          code: activeFile.content,
          filePath: activeFile.path,
          language: activeFile.language,
          model: selectedModel,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Quick action failed.');
      }

      const resolvedModel = data.model || selectedModel;
      setProposal({
        action,
        summary: data.summary || `${action} completed`,
        proposedCode: data.proposedCode,
        notes: data.notes,
        text: data.text,
        latencyMs: data.latencyMs,
        totalTokens: data.totalTokens,
        model: resolvedModel,
      });

      const quickTurnId = `turn-qa-${Date.now()}`;
      const quickNow = new Date().toISOString();
      const quickNodes = [
        {
          id: `${quickTurnId}-prompt`,
          hopIndex: 0,
          kind: 'user_prompt' as const,
          title: `Quick Action: ${action}`,
          status: 'completed' as const,
          summary: `${action} on ${activeFile.path}`,
          filePath: activeFile.path,
          model: resolvedModel,
          timestamp: quickNow,
        },
        ...(data.thoughtSummary
          ? [
              {
                id: `${quickTurnId}-reasoning-0`,
                hopIndex: 0,
                kind: 'reasoning' as const,
                title: 'Reasoning',
                status: 'completed' as const,
                summary: String(data.thoughtSummary).slice(0, 140),
                detail: String(data.thoughtSummary),
                model: resolvedModel,
                timestamp: quickNow,
              },
            ]
          : []),
        {
          id: `${quickTurnId}-output-0`,
          hopIndex: 0,
          kind: 'model_output' as const,
          title: data.proposedCode ? 'Proposed Code Edit' : 'Analysis Output',
          status: 'completed' as const,
          summary: (data.summary || data.text || `${action} completed`).slice(0, 140),
          detail: data.text || data.summary,
          filePath: activeFile.path,
          model: resolvedModel,
          durationMs: data.latencyMs,
          tokens: data.totalTokens,
          timestamp: quickNow,
        },
      ];
      addAgentExecutionTurn({
        id: quickTurnId,
        threadId: activeThread.id,
        turnNumber: agentExecutionTurns.length + 1,
        prompt: `Quick Action (${action}) on ${activeFile.path}`,
        attachedFilePath: activeFile.path,
        model: resolvedModel,
        interactionId: data.interactionId,
        source: 'quick-action',
        status: 'completed',
        startedAt: quickNow,
        finishedAt: quickNow,
        latencyMs: data.latencyMs,
        totalTokens: data.totalTokens,
        nodes: quickNodes,
      });

      recordTrace({
        pillar: 'workspace',
        action: `Quick Action: ${action}`,
        model: resolvedModel,
        interactionId: data.interactionId,
        latencyMs: data.latencyMs,
        totalTokens: data.totalTokens,
        status: 'ok',
        requestSummary: `${action} on ${activeFile.path}`,
        responseSummary: (data.summary || data.text || '').slice(0, 240),
        steps: data.steps,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Quick action failed.';
      setQuickError(msg);
      recordTrace({
        pillar: 'workspace',
        action: `Quick Action: ${action}`,
        model: quickAskModel,
        latencyMs: 0,
        status: 'error',
        requestSummary: `${action} on ${activeFile.path}`,
        responseSummary: '',
        error: msg,
      });
    } finally {
      setQuickLoading(null);
      setManagedAgentActivity('idle');
    }
  };

  const handleDraftCommitMessage = async () => {
    if (draftingCommit) return;
    setDraftingCommit(true);
    try {
      const summaryContext =
        modifiedPaths.size > 0
          ? Array.from(modifiedPaths)
              .map((p) => {
                const file = files.find((f) => f.path === p);
                return `Modified ${p} (${file?.content.split('\n').length || 0} lines):\n${file?.content.slice(0, 600) || ''}`;
              })
              .join('\n\n')
          : `Active file ${activeFile.path}:\n${activeFile.content.slice(0, 600)}`;

      const selectedModel = quickAskModel;
      const res = await fetch('/api/quick-action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'commit-message',
          filePath: activeFile.path,
          extraContext: summaryContext,
          model: selectedModel,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to draft commit message.');
      const cleanMsg = String(data.text || '')
        .replace(/^["'`]+|["'`]+$/g, '')
        .split('\n')[0]
        .trim();
      setCommitMessage(cleanMsg || 'chore(workspace): update project files');
      recordTrace({
        pillar: 'workspace',
        action: 'Draft Commit Message',
        model: data.model || selectedModel,
        interactionId: data.interactionId,
        latencyMs: data.latencyMs,
        totalTokens: data.totalTokens,
        status: 'ok',
        requestSummary: `Diff summary for ${modifiedPaths.size} modified files`,
        responseSummary: cleanMsg,
      });
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Commit draft failed', 'error');
    } finally {
      setDraftingCommit(false);
    }
  };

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

  const handleQuickExportZip = async () => {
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

  const handleAddMcp = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newMcpName.trim() || !newMcpUrl.trim()) return;
    const tools = newMcpTools
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    addMcpServer(newMcpName, newMcpUrl, tools);
    setNewMcpName('');
    setNewMcpUrl('');
    setNewMcpTools('');
    pushToast('Added MCP server configuration', 'success');
  };

  const workspaceTokenTelemetry = useMemo(() => {
    const agentsMd = files.find((f) => f.path === 'AGENTS.md')?.content || '';
    const enabledSkillNames = skills.filter((s) => s.enabled).map((s) => s.name);
    const rulesText = `${activeThread.customSystemInstruction}\n${agentsMd}\n${enabledSkillNames.join(', ')}`;
    const fileText = workspaceAttachFile ? activeFile.content : '';
    const threadText =
      activeThread.messages.map((m) => m.text).join('\n') +
      (workspaceChatDraft ? `\n${workspaceChatDraft}` : '');

    const segments: TokenSegment[] = [
      {
        id: 'rules',
        label: 'System & Rules',
        tokens: estimateTokens(rulesText),
        colorClass: 'bg-sky-500',
        dotColorClass: 'bg-sky-400',
        detail: `Role + AGENTS.md + ${enabledSkillNames.length} skills`,
      },
      {
        id: 'file',
        label: 'Active File',
        tokens: estimateTokens(fileText),
        colorClass: 'bg-[#3B82F6]',
        dotColorClass: 'bg-[#60A5FA]',
        detail: workspaceAttachFile ? activeFile.path : 'Detached from chat context',
      },
      {
        id: 'thread',
        label: 'Thread & Draft',
        tokens: estimateTokens(threadText),
        colorClass: 'bg-indigo-400',
        dotColorClass: 'bg-indigo-400',
        detail: `${activeThread.messages.length} turns${workspaceChatDraft ? ' + live draft' : ''}`,
      },
    ];

    const lastTurnTokens = [...activeThread.messages]
      .reverse()
      .find((m) => typeof m.totalTokens === 'number')?.totalTokens;

    return {
      segments,
      rawContext: `${rulesText}\n\n${fileText}\n\n${threadText}`.trim(),
      lastTurnTokens,
    };
  }, [
    files,
    skills,
    activeThread,
    activeFile,
    workspaceAttachFile,
    workspaceChatDraft,
  ]);

  return (
    <div className="h-full flex flex-col bg-[#0B0D11] overflow-hidden">
      <ContextTokenBar
        scopeLabel="Workspace Context"
        model={activeThread.model}
        segments={workspaceTokenTelemetry.segments}
        rawContextForVerify={workspaceTokenTelemetry.rawContext}
        customBudgetCap={tokenBudgetCap}
        onChangeBudgetCap={setTokenBudgetCap}
        lastReportedApiTokens={workspaceTokenTelemetry.lastTurnTokens}
        warningActionLabel="New Chat Thread"
        onWarningAction={() => {
          createThread();
          pushToast('Started a fresh thread to free context tokens', 'info');
        }}
      />

      <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-[336px_minmax(0,1fr)_400px] bg-[#0B0D11] overflow-hidden">
        {/* LEFT RAIL: Files / Tasks / Tests / Git / Drive / Skills */}
        <aside className="flex flex-col bg-[#12151B] border-r border-[#242A35] min-h-0 overflow-hidden">
        {/* Segmented Tabs */}
        <div className="p-2 border-b border-[#242A35]">
          <div className="grid grid-cols-6 gap-0.5 p-0.5 rounded-md bg-[#0B0D11] border border-[#242A35]">
            <button
              type="button"
              onClick={() => setLeftTab('files')}
              className={`px-1 py-1.5 rounded text-[11px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
                leftTab === 'files'
                  ? 'bg-[#181C24] text-[#F1F5F9]'
                  : 'text-[#94A3B8] hover:text-[#F1F5F9]'
              }`}
            >
              Files
            </button>
            <button
              type="button"
              onClick={() => setLeftTab('tasks')}
              title={`${completedTaskCount} of ${taskPlan.steps.length} tasks completed`}
              className={`px-1 py-1.5 rounded text-[11px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
                leftTab === 'tasks'
                  ? 'bg-[#181C24] text-[#F1F5F9]'
                  : 'text-[#94A3B8] hover:text-[#F1F5F9]'
              }`}
            >
              Tasks
              {taskPlan.steps.length > 0 && (
                <span className="ml-0.5 font-mono text-[10px] text-[#64748B] tabular-nums">
                  {completedTaskCount}/{taskPlan.steps.length}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => setLeftTab('tests')}
              title="Real-time Workspace Test Runner"
              className={`px-1 py-1.5 rounded text-[11px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
                leftTab === 'tests'
                  ? 'bg-[#181C24] text-[#F1F5F9]'
                  : 'text-[#94A3B8] hover:text-[#F1F5F9]'
              }`}
            >
              Tests
              {testRunSummary.failed > 0 ? (
                <span className="ml-0.5 font-mono text-[10px] text-red-400 tabular-nums">
                  {testRunSummary.failed}
                </span>
              ) : testRunSummary.passed > 0 ? (
                <span className="ml-0.5 font-mono text-[10px] text-emerald-400 tabular-nums">
                  {testRunSummary.passed}
                </span>
              ) : null}
            </button>
            <button
              type="button"
              onClick={() => setLeftTab('checkpoints')}
              className={`px-1 py-1.5 rounded text-[11px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
                leftTab === 'checkpoints'
                  ? 'bg-[#181C24] text-[#F1F5F9]'
                  : 'text-[#94A3B8] hover:text-[#F1F5F9]'
              }`}
            >
              Git
              {modifiedPaths.size > 0 && (
                <span className="ml-0.5 font-mono text-[10px] text-[#60A5FA] tabular-nums">
                  {modifiedPaths.size}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => setLeftTab('drive')}
              title="Google Drive Explorer & Workspace Sync"
              className={`px-1 py-1.5 rounded text-[11px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
                leftTab === 'drive'
                  ? 'bg-[#181C24] text-[#F1F5F9]'
                  : 'text-[#94A3B8] hover:text-[#F1F5F9]'
              }`}
            >
              Drive
            </button>
            <button
              type="button"
              onClick={() => setLeftTab('skills')}
              className={`px-1 py-1.5 rounded text-[11px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
                leftTab === 'skills'
                  ? 'bg-[#181C24] text-[#F1F5F9]'
                  : 'text-[#94A3B8] hover:text-[#F1F5F9]'
              }`}
            >
              Skills
            </button>
          </div>
        </div>

        {/* TAB: FILES */}
        {leftTab === 'files' && (
          <FilesystemNavigator
            files={files}
            activeFileId={activeFile.id}
            modifiedPaths={modifiedPaths}
            directoryFocus={directoryFocus}
            onSelectFile={(fileId) => {
              setActiveFileId(fileId);
              setProposal(null);
            }}
            onCreateFile={createFile}
            onRenameFile={renameFile}
            onDeleteFile={deleteFile}
            onExportZip={handleQuickExportZip}
            exportingZip={exportingZip}
            onOpenWorkspaceSettings={() => setSettingsModalOpen(true)}
            onResetWorkspace={resetPlatformState}
            onOpenDriveFolderPicker={() => setDriveFolderPickerOpen(true)}
            mountedDriveCount={mountedDriveDirectories.length}
            mountedDirectories={mountedDriveDirectories}
            onToggleMountedAutoSync={handleToggleMountedAutoSync}
            onPushMountedDirectory={handlePushMountedDirectory}
          />
        )}

        {/* TAB: TASK PLANNER */}
        {leftTab === 'tasks' && (
          <TaskPlanner
            activeRunningStepId={runningTaskStepId}
            autoRunActive={autoRunTasks}
            onRunStepWithAgent={handleRunStepWithAgent}
            onRunAllPending={handleRunAllPendingTasks}
            onStopAutoRun={handleStopAutoRunTasks}
            onOpenFileByPath={(path) => {
              const match = files.find((f) => f.path === path);
              if (match) {
                setActiveFileId(match.id);
                setProposal(null);
                setEditorMode('code');
              }
            }}
          />
        )}

        {/* TAB: REAL-TIME TEST RUNNER */}
        {leftTab === 'tests' && (
          <TestRunner
            suites={testSuites}
            summary={testRunSummary}
            isRunning={runningTests}
            watchOnEdit={watchTestsOnEdit}
            includeIntegritySuite={includeIntegritySuite}
            onToggleWatchOnEdit={() => setWatchTestsOnEdit((v) => !v)}
            onToggleIntegritySuite={() => setIncludeIntegritySuite((v) => !v)}
            onRunSuites={(targetPaths, filterPat) => void handleRunTestSuites(targetPaths, filterPat)}
            onStopRun={handleStopTests}
            onClearResults={() => {
              setSuiteResultsById({});
              setTestRunSummary({
                runId: '',
                totalSuites: testSuites.length,
                totalTests: 0,
                passed: 0,
                failed: 0,
                skipped: 0,
                durationMs: 0,
                status: 'idle',
              });
            }}
            onOpenFileByPath={(path) => {
              const match = files.find((f) => f.path === path);
              if (match) {
                setActiveFileId(match.id);
                setProposal(null);
                setEditorMode('code');
              }
            }}
            onCreateTestFile={handleCreateTestFile}
            onFixFailureWithAgent={handleFixTestFailureWithAgent}
          />
        )}

        {/* TAB: CHECKPOINTS & GIT */}
        {leftTab === 'checkpoints' && (
          <div className="flex-1 overflow-y-auto p-3 space-y-4">
            <button
              type="button"
              onClick={() => setCommitModalOpen(true)}
              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-md bg-[#3B82F6] hover:bg-[#2563EB] text-xs font-medium text-white transition-colors cursor-pointer"
            >
              <GitCommit className="w-3.5 h-3.5" />
              <span>
                Stage &amp; Commit{modifiedPaths.size > 0 ? ` (${modifiedPaths.size})` : ''}
              </span>
            </button>

            <div className="space-y-2 border-t border-[#242A35] pt-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-[#F1F5F9]">Quick Snapshot</span>
                <span className="text-[11px] font-mono text-[#64748B] tabular-nums">
                  {modifiedPaths.size} changed
                </span>
              </div>
              <textarea
                rows={2}
                value={commitMessage}
                onChange={(e) => setCommitMessage(e.target.value)}
                placeholder="feat(agent): refine interactions handler"
                className="w-full bg-[#0B0D11] border border-[#242A35] rounded-md px-2.5 py-2 text-xs text-[#F1F5F9] placeholder-[#64748B] focus:outline-none focus:border-[#3B82F6] resize-none"
              />
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleDraftCommitMessage}
                  disabled={draftingCommit}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-md border border-[#242A35] bg-[#181C24] hover:border-[#333C4B] text-xs text-[#E2E8F0] transition-colors cursor-pointer"
                >
                  {draftingCommit ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-[#3B82F6]" />
                  ) : (
                    <Zap className="w-3.5 h-3.5 text-[#60A5FA]" />
                  )}
                  <span>Draft Msg</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    createCheckpoint(commitMessage || 'chore(workspace): manual snapshot');
                    setCommitMessage('');
                  }}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-md bg-[#3B82F6] hover:bg-[#2563EB] text-xs font-medium text-white transition-colors cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>Save</span>
                </button>
              </div>
            </div>

            <div className="border-t border-[#242A35] pt-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-medium text-[#94A3B8]">
                  <History className="w-3.5 h-3.5" />
                  <span>Commit History</span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    if (!selectedCheckpointId && checkpoints[0]) {
                      setSelectedCheckpointId(checkpoints[0].id);
                    }
                    setEditorMode('history');
                  }}
                  className="text-[11px] text-[#60A5FA] hover:underline cursor-pointer"
                >
                  Open History
                </button>
              </div>
              <div className="space-y-2">
                {checkpoints.map((cp, index) => {
                  const isSelected = editorMode === 'history' && selectedCheckpointId === cp.id;
                  const shortHash =
                    cp.shortHash || cp.id.replace(/[^a-zA-Z0-9]/g, '').slice(-7).padStart(7, '0');
                  return (
                    <div
                      key={cp.id}
                      className={`p-2.5 rounded-md border transition-colors space-y-1.5 ${
                        isSelected
                          ? 'border-[#3B82F6] bg-[#181C24]'
                          : 'border-[#242A35] bg-[#0B0D11] hover:border-[#333C4B]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedCheckpointId(cp.id);
                          setEditorMode('history');
                        }}
                        className="w-full text-left space-y-1 cursor-pointer"
                      >
                        <div className="flex items-center justify-between gap-1.5">
                          <span className="font-mono text-[11px] text-[#60A5FA]">{shortHash}</span>
                          <div className="flex items-center gap-1">
                            {index === 0 && (
                              <span className="font-mono text-[9px] text-[#60A5FA] px-1 rounded bg-[#3B82F6]/15">
                                HEAD
                              </span>
                            )}
                            {cp.source === 'agent' && (
                              <span className="font-mono text-[9px] text-indigo-300 px-1 rounded bg-indigo-950/60">
                                agent
                              </span>
                            )}
                          </div>
                        </div>
                        <p className="text-xs text-[#F1F5F9] leading-snug line-clamp-2">
                          {cp.message}
                        </p>
                      </button>
                      <div className="flex items-center justify-between text-[11px] text-[#64748B] font-mono tabular-nums">
                        <span>{new Date(cp.timestamp).toLocaleTimeString()}</span>
                        <span>{Object.keys(cp.files).length} files</span>
                      </div>
                      <div className="flex items-center justify-between gap-2 pt-0.5">
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedCheckpointId(cp.id);
                            setEditorMode('history');
                          }}
                          className="text-[11px] text-[#94A3B8] hover:text-[#F1F5F9] cursor-pointer"
                        >
                          Browse files
                        </button>
                        {index > 0 && (
                          <button
                            type="button"
                            onClick={() => restoreCheckpoint(cp.id)}
                            className="inline-flex items-center gap-1 text-[11px] text-[#60A5FA] hover:underline cursor-pointer"
                          >
                            <RotateCcw className="w-3 h-3" />
                            <span>Revert all</span>
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {/* TAB: GOOGLE DRIVE */}
        {leftTab === 'drive' && (
          <GoogleDrivePanel
            activeFile={activeFile}
            linkedDriveFiles={linkedDriveFiles}
            mountedDirectories={mountedDriveDirectories}
            onOpenFolderPicker={() => setDriveFolderPickerOpen(true)}
            onRefreshMountedDirectory={handleRefreshMountedDirectory}
            onToggleMountedAutoSync={handleToggleMountedAutoSync}
            onPushMountedDirectory={handlePushMountedDirectory}
            onFocusMountedDirectory={(mountRootPath) => {
              setLeftTab('files');
              setDirectoryFocus({ path: mountRootPath, nonce: Date.now() });
            }}
            onUnmountDirectory={handleUnmountDirectory}
            onImportDriveFile={handleImportDriveFile}
            onLinkWorkspaceFileToDrive={handleLinkWorkspaceFileToDrive}
            onExportWorkspaceSnapshot={exportPlatformSnapshot}
            onPushToast={pushToast}
          />
        )}

        {/* TAB: SKILLS, RULES & MCP */}
        {leftTab === 'skills' && (
          <div className="flex-1 overflow-y-auto p-3 space-y-4">
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-[#F1F5F9]">Gemini Agent Skills</span>
                <button
                  type="button"
                  onClick={() => {
                    const agentsMd = files.find((f) => f.path === 'AGENTS.md');
                    if (agentsMd) setActiveFileId(agentsMd.id);
                  }}
                  className="text-[11px] text-[#60A5FA] hover:underline cursor-pointer"
                >
                  Edit AGENTS.md
                </button>
              </div>
              <div className="space-y-2">
                {skills.map((skill) => (
                  <div
                    key={skill.id}
                    className="p-2.5 rounded-md border border-[#242A35] bg-[#0B0D11] space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-mono font-medium text-[#F1F5F9] truncate">
                        {skill.name}
                      </span>
                      <button
                        type="button"
                        onClick={() => toggleSkill(skill.id)}
                        className={`px-2 py-0.5 rounded text-[11px] font-medium transition-colors cursor-pointer ${
                          skill.enabled
                            ? 'bg-emerald-950/60 text-emerald-400 border border-emerald-800/60'
                            : 'bg-[#181C24] text-[#94A3B8] border border-[#242A35]'
                        }`}
                      >
                        {skill.enabled ? 'Enabled' : 'Off'}
                      </button>
                    </div>
                    <p className="text-[11px] text-[#94A3B8] leading-relaxed">
                      {skill.description}
                    </p>
                    <button
                      type="button"
                      onClick={async () => {
                        await navigator.clipboard.writeText(skill.installCmd);
                        setCopiedSkillId(skill.id);
                        window.setTimeout(() => setCopiedSkillId(null), 1500);
                      }}
                      className="inline-flex items-center gap-1 text-[11px] font-mono text-[#64748B] hover:text-[#F1F5F9] cursor-pointer"
                    >
                      {copiedSkillId === skill.id ? (
                        <Check className="w-3 h-3 text-emerald-400" />
                      ) : (
                        <Copy className="w-3 h-3" />
                      )}
                      <span>
                        {copiedSkillId === skill.id ? 'Copied CLI command' : 'Copy CLI install'}
                      </span>
                    </button>
                  </div>
                ))}
              </div>
            </div>

            <div className="border-t border-[#242A35] pt-3 space-y-2.5">
              <div className="flex items-center gap-1.5 text-xs font-medium text-[#F1F5F9]">
                <Server className="w-3.5 h-3.5 text-[#94A3B8]" />
                <span>MCP Servers</span>
              </div>
              {mcpServers.map((server) => (
                <div
                  key={server.id}
                  className="p-2.5 rounded-md border border-[#242A35] bg-[#0B0D11] space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-mono text-[#F1F5F9]">{server.name}</span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => toggleMcpServer(server.id)}
                        className={`text-[11px] font-medium cursor-pointer ${
                          server.enabled ? 'text-emerald-400' : 'text-[#64748B]'
                        }`}
                      >
                        {server.enabled ? 'Active' : 'Paused'}
                      </button>
                      {server.id !== 'mcp-gemini-docs' && (
                        <button
                          type="button"
                          onClick={() => removeMcpServer(server.id)}
                          className="text-[#64748B] hover:text-red-400 cursor-pointer"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  </div>
                  <p className="text-[11px] font-mono text-[#64748B] truncate">{server.url}</p>
                  <p className="text-[11px] text-[#94A3B8]">
                    Tools: {server.tools.join(' · ')}
                  </p>
                </div>
              ))}

              <form onSubmit={handleAddMcp} className="space-y-1.5 pt-1">
                <input
                  type="text"
                  value={newMcpName}
                  onChange={(e) => setNewMcpName(e.target.value)}
                  placeholder="Server name (e.g. repoSearch)"
                  className="w-full bg-[#0B0D11] border border-[#242A35] rounded px-2 py-1.5 text-xs text-[#F1F5F9] placeholder-[#64748B] focus:outline-none focus:border-[#3B82F6]"
                />
                <input
                  type="url"
                  value={newMcpUrl}
                  onChange={(e) => setNewMcpUrl(e.target.value)}
                  placeholder="https://mcp-endpoint.example.com"
                  className="w-full bg-[#0B0D11] border border-[#242A35] rounded px-2 py-1.5 text-xs font-mono text-[#F1F5F9] placeholder-[#64748B] focus:outline-none focus:border-[#3B82F6]"
                />
                <input
                  type="text"
                  value={newMcpTools}
                  onChange={(e) => setNewMcpTools(e.target.value)}
                  placeholder="Tools (comma-separated)"
                  className="w-full bg-[#0B0D11] border border-[#242A35] rounded px-2 py-1.5 text-xs text-[#F1F5F9] placeholder-[#64748B] focus:outline-none focus:border-[#3B82F6]"
                />
                <button
                  type="submit"
                  className="w-full py-1.5 rounded-md border border-[#242A35] bg-[#181C24] hover:border-[#333C4B] text-xs text-[#F1F5F9] transition-colors cursor-pointer"
                >
                  Add MCP Server
                </button>
              </form>
            </div>

            <div className="border-t border-[#242A35] pt-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-medium text-[#F1F5F9]">
                  <Archive className="w-3.5 h-3.5 text-[#60A5FA]" />
                  <span>Workspace Portability</span>
                </div>
                <button
                  type="button"
                  onClick={() => setSettingsModalOpen(true)}
                  className="text-[11px] text-[#60A5FA] hover:underline cursor-pointer"
                >
                  Configure
                </button>
              </div>
              <p className="text-[11px] text-[#94A3B8] leading-relaxed">
                Bundle all {files.length} workspace files with active skills, MCP servers, task
                plan, and budget configs into a portable ZIP archive.
              </p>
              <button
                type="button"
                disabled={exportingZip}
                onClick={handleQuickExportZip}
                className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-md bg-[#3B82F6] hover:bg-[#2563EB] disabled:opacity-50 text-xs font-medium text-white transition-colors cursor-pointer"
              >
                {exportingZip ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Archive className="w-3.5 h-3.5" />
                )}
                <span>{exportingZip ? 'Building ZIP...' : 'Export Project ZIP'}</span>
              </button>
            </div>
          </div>
        )}
      </aside>

      {/* CENTER CANVAS: Editor + Low-Latency Intelligence Bar + Diff Proposals */}
      <section className="flex flex-col min-w-0 min-h-0 bg-[#0B0D11]">
        {/* File Header Bar with Dynamic Breadcrumbs */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2 border-b border-[#242A35] bg-[#12151B]">
          <WorkspaceBreadcrumbs
            files={files}
            activeFile={activeFile}
            modifiedPaths={modifiedPaths}
            lineCount={lineCount}
            onSelectFile={(fileId) => {
              setActiveFileId(fileId);
              setProposal(null);
              setEditorMode('code');
            }}
            onNavigateDirectory={(dirPath) => {
              setLeftTab('files');
              setDirectoryFocus({ path: dirPath, nonce: Date.now() });
              pushToast(
                dirPath ? `Navigated Explorer to ${dirPath}/` : 'Navigated Explorer to workspace root',
                'info'
              );
            }}
          />

          <div className="flex items-center gap-2 flex-wrap">
            <DriveAutoSyncHeaderBadge
              mountedDirectories={mountedDriveDirectories}
              lastAutoSync={lastDriveAutoSync}
              onOpenDriveTab={() => setLeftTab('drive')}
              onOpenFolderPicker={() => setDriveFolderPickerOpen(true)}
              onToggleMountedAutoSync={handleToggleMountedAutoSync}
              onPushMountedDirectory={handlePushMountedDirectory}
            />

            <button
              type="button"
              onClick={() => setSettingsModalOpen(true)}
              title="Workspace settings and ZIP project export"
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-[#242A35] bg-[#181C24] hover:border-[#333C4B] text-xs font-medium text-[#CBD5E1] hover:text-[#F1F5F9] transition-colors whitespace-nowrap cursor-pointer"
            >
              <Settings2 className="w-3.5 h-3.5 text-[#94A3B8]" />
              <span>Workspace Settings</span>
            </button>

            <button
              type="button"
              onClick={() => setCommitModalOpen(true)}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                modifiedPaths.size > 0
                  ? 'border-[#3B82F6]/60 bg-[#3B82F6]/15 text-[#93C5FD] hover:bg-[#3B82F6]/25'
                  : 'border-[#242A35] bg-[#181C24] text-[#CBD5E1] hover:border-[#333C4B]'
              }`}
            >
              <GitCommit className="w-3.5 h-3.5" />
              <span>
                Commit{modifiedPaths.size > 0 ? ` (${modifiedPaths.size})` : ''}
              </span>
            </button>

            <div className="flex items-center gap-1 p-0.5 rounded-md bg-[#0B0D11] border border-[#242A35]">
              <button
                type="button"
                onClick={() => setEditorMode('code')}
                className={`px-2.5 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  editorMode === 'code'
                    ? 'bg-[#181C24] text-[#F1F5F9]'
                    : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                }`}
              >
                Code
              </button>
              <button
                type="button"
                onClick={() => setEditorMode('diff')}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  editorMode === 'diff'
                    ? 'bg-[#181C24] text-[#F1F5F9]'
                    : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                }`}
              >
                <GitBranch className="w-3 h-3" />
                <span>Diff</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  if (!selectedCheckpointId && checkpoints[0]) {
                    setSelectedCheckpointId(checkpoints[0].id);
                  }
                  setEditorMode('history');
                }}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  editorMode === 'history'
                    ? 'bg-[#181C24] text-[#F1F5F9]'
                    : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                }`}
              >
                <History className="w-3 h-3" />
                <span>History ({checkpoints.length})</span>
              </button>
              <button
                type="button"
                onClick={() => setEditorMode('terminal')}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  editorMode === 'terminal'
                    ? 'bg-[#181C24] text-[#F1F5F9]'
                    : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                }`}
              >
                <Terminal className="w-3 h-3" />
                <span>Terminal</span>
                {terminalRunning && (
                  <span className="w-1.5 h-1.5 rounded-full bg-[#3B82F6] animate-pulse" />
                )}
              </button>
              <button
                type="button"
                onClick={() => setEditorMode('graph')}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  editorMode === 'graph'
                    ? 'bg-[#181C24] text-[#F1F5F9]'
                    : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                }`}
              >
                <GitFork className="w-3 h-3" />
                <span>
                  Graph{agentExecutionTurns.length > 0 ? ` (${agentExecutionTurns.length})` : ''}
                </span>
                {agentExecutionTurns.some((t) => t.status === 'running') && (
                  <span className="w-1.5 h-1.5 rounded-full bg-[#3B82F6] animate-pulse" />
                )}
              </button>
            </div>
          </div>
        </div>

        {/* Quick Intelligence Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 border-b border-[#242A35] bg-[#0F1218]">
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="inline-flex items-center gap-1 text-xs text-[#94A3B8] mr-1 whitespace-nowrap">
              <Zap className="w-3.5 h-3.5 text-[#60A5FA]" />
              <span>Quick Actions:</span>
            </span>
            {[
              { id: 'explain', label: 'Explain', icon: BookOpen },
              { id: 'refactor', label: 'Refactor', icon: Wand2 },
              { id: 'fix-bugs', label: 'Fix & Migrate', icon: ShieldCheck },
              { id: 'check-deprecated', label: 'SDK Audit', icon: AlertTriangle },
              { id: 'generate-tests', label: 'Write Tests', icon: TestTube2 },
            ].map((item) => {
              const Icon = item.icon;
              const isBusy = quickLoading === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  disabled={Boolean(quickLoading)}
                  onClick={() => runQuickAction(item.id as any)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-[#242A35] bg-[#181C24] hover:border-[#3B82F6]/60 hover:text-[#F1F5F9] disabled:opacity-50 text-xs text-[#E2E8F0] transition-colors whitespace-nowrap cursor-pointer"
                >
                  {isBusy ? (
                    <Loader2 className="w-3 h-3 animate-spin text-[#3B82F6]" />
                  ) : (
                    <Icon className="w-3 h-3 text-[#94A3B8]" />
                  )}
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>
          <span className="text-[11px] font-mono text-[#64748B] whitespace-nowrap">
            {quickAskModel}
          </span>
        </div>

        {/* Real-Time Yjs Collaboration & Presence Bar */}
        <CollaborativeBar
          roomId={collabRoomId}
          onChangeRoomId={handleChangeCollabRoom}
          connectionStatus={collab.connectionStatus}
          peers={collab.peers}
          remotePeers={collab.remotePeers}
          localPeer={collab.localPeer}
          onChangeLocalName={collab.setLocalName}
          crdtOpsCount={collab.crdtOpsCount}
          onCopyInviteLink={handleCopyInviteLink}
          copiedInvite={copiedInvite}
        />

        {/* Quick Action Error Banner */}
        {quickError && (
          <div className="mx-4 mt-3 px-3 py-2 rounded-md border border-red-900/60 bg-red-950/30 flex items-center justify-between gap-2 text-xs text-red-300">
            <span>{quickError}</span>
            <button
              type="button"
              onClick={() => setQuickError(null)}
              className="text-red-300 hover:text-white cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Quick Action Proposal / Analysis Drawer */}
        {proposal && (
          <div className="mx-4 mt-3 rounded-md border border-[#242A35] bg-[#12151B] overflow-hidden shrink-0 max-h-[45%] flex flex-col">
            <div className="flex items-center justify-between gap-2 px-3.5 py-2 border-b border-[#242A35] bg-[#181C24]">
              <div className="min-w-0">
                <span className="text-xs font-medium text-[#F1F5F9]">{proposal.summary}</span>
                <span className="ml-2 text-[11px] font-mono text-[#94A3B8] tabular-nums">
                  {proposal.model} · {proposal.latencyMs}ms
                  {proposal.totalTokens ? ` · ${proposal.totalTokens} tok` : ''}
                </span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {proposal.proposedCode && (
                  <button
                    type="button"
                    onClick={() => {
                      createCheckpoint(
                        `agent(${proposal.action}): snapshot before editing ${activeFile.path}`,
                        'agent'
                      );
                      updateFileContent(activeFile.id, proposal.proposedCode!);
                      pushToast(`Applied ${proposal.action} to ${activeFile.path}`, 'success');
                      setProposal(null);
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#3B82F6] hover:bg-[#2563EB] text-xs font-medium text-white transition-colors whitespace-nowrap cursor-pointer"
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>Apply Changes</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setProposal(null)}
                  className="p-1 rounded text-[#94A3B8] hover:text-[#F1F5F9] cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            <div className="overflow-y-auto p-3 space-y-2.5 text-xs">
              {proposal.notes && proposal.notes.length > 0 && (
                <ul className="list-disc pl-4 space-y-1 text-[#CBD5E1]">
                  {proposal.notes.map((n, idx) => (
                    <li key={idx}>{n}</li>
                  ))}
                </ul>
              )}

              {proposal.proposedCode ? (
                <div className="rounded border border-[#242A35] bg-[#0B0D11] font-mono text-[12px] overflow-x-auto">
                  {proposalDiff.map((line, i) => (
                    <div
                      key={i}
                      className={`px-3 py-0.5 whitespace-pre ${
                        line.type === 'added'
                          ? 'bg-emerald-950/40 text-emerald-300'
                          : line.type === 'removed'
                          ? 'bg-red-950/40 text-red-300'
                          : 'text-[#94A3B8]'
                      }`}
                    >
                      <span className="inline-block w-4 select-none opacity-60">
                        {line.type === 'added' ? '+' : line.type === 'removed' ? '-' : ' '}
                      </span>
                      {line.text}
                    </div>
                  ))}
                </div>
              ) : (
                <div className="whitespace-pre-wrap text-[#E2E8F0] leading-relaxed">
                  {proposal.text}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Code Editor, Checkpoint Diff, Git History, Interactive Terminal, or Execution Graph */}
        <div className="flex-1 min-h-0 overflow-hidden flex flex-col">
          {editorMode === 'graph' ? (
            <AgentExecutionGraph
              turns={agentExecutionTurns}
              activeThreadId={activeThread.id}
              focusedTurnId={focusedGraphTurnId}
              onSelectTurnFocus={setFocusedGraphTurnId}
              onOpenFileInEditor={(filePath) => {
                const match = files.find((f) => f.path === filePath);
                if (match) {
                  setActiveFileId(match.id);
                  setProposal(null);
                  setEditorMode('code');
                } else {
                  pushToast(`File ${filePath} is not in workspace`, 'info');
                }
              }}
              onOpenTestRunner={() => setLeftTab('tests')}
              onOpenTerminal={() => setEditorMode('terminal')}
              onDispatchPrompt={(prompt) => {
                setQueuedChatPrompt({ nonce: Date.now(), prompt });
              }}
              onClearGraph={clearAgentExecutionTurns}
            />
          ) : editorMode === 'terminal' ? (
            <TerminalRunner
              project={activeProject}
              files={files}
              entries={terminalEntries}
              cwd={terminalCwd}
              commandHistory={terminalHistory}
              running={terminalRunning}
              lastExitCode={terminalLastExit.code}
              lastDurationMs={terminalLastExit.durationMs}
              onRunCommand={handleRunTerminalCommand}
              onStopCommand={handleStopTerminalCommand}
              onClear={handleClearTerminal}
            />
          ) : editorMode === 'history' ? (
            <GitHistoryView
              selectedCheckpointId={selectedCheckpointId}
              onSelectCheckpointId={setSelectedCheckpointId}
              onOpenFileInEditor={(filePath) => {
                const match = files.find((f) => f.path === filePath);
                if (match) {
                  setActiveFileId(match.id);
                }
                setEditorMode('code');
              }}
            />
          ) : editorMode === 'code' ? (
            <div className="flex-1 flex min-h-0 overflow-auto bg-[#0B0D11]">
              {/* Line Numbers with Live Remote Collaborator Cursor Indicators */}
              <div
                aria-hidden="true"
                className="select-none py-4 pl-3 pr-2.5 text-right font-mono text-xs leading-6 text-[#475569] tabular-nums bg-[#0B0D11] border-r border-[#181C24] shrink-0"
              >
                {Array.from({ length: lineCount }, (_, idx) => {
                  const lineNum = idx + 1;
                  const linePeers = remotePeersByLine.get(lineNum);
                  const primaryPeer = linePeers?.[0];
                  return (
                    <div
                      key={idx}
                      title={
                        linePeers
                          ? linePeers
                              .map((p) => `${p.name} (Ln ${p.line}, Col ${p.col})`)
                              .join(', ')
                          : undefined
                      }
                      className="flex items-center justify-end gap-1.5 pr-1"
                      style={
                        primaryPeer
                          ? {
                              borderRight: `2px solid ${primaryPeer.color}`,
                              color: primaryPeer.color,
                            }
                          : undefined
                      }
                    >
                      <span>{lineNum}</span>
                    </div>
                  );
                })}
              </div>
              <textarea
                ref={editorTextareaRef}
                spellCheck={false}
                value={activeFile.content}
                onChange={(e) => {
                  const nextVal = e.target.value;
                  collab.applyLocalTextChange(nextVal);
                  updateFileContent(activeFile.id, nextVal);
                  collab.updateCursor(
                    e.currentTarget.selectionStart,
                    e.currentTarget.selectionEnd,
                    nextVal
                  );
                }}
                onSelect={(e) => {
                  collab.updateCursor(
                    e.currentTarget.selectionStart,
                    e.currentTarget.selectionEnd,
                    activeFile.content
                  );
                }}
                onKeyUp={(e) => {
                  collab.updateCursor(
                    e.currentTarget.selectionStart,
                    e.currentTarget.selectionEnd,
                    activeFile.content
                  );
                }}
                onClick={(e) => {
                  collab.updateCursor(
                    e.currentTarget.selectionStart,
                    e.currentTarget.selectionEnd,
                    activeFile.content
                  );
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Tab') {
                    e.preventDefault();
                    const el = e.currentTarget;
                    const start = el.selectionStart;
                    const end = el.selectionEnd;
                    const next =
                      activeFile.content.slice(0, start) + '  ' + activeFile.content.slice(end);
                    collab.applyLocalTextChange(next);
                    updateFileContent(activeFile.id, next);
                    requestAnimationFrame(() => {
                      el.selectionStart = el.selectionEnd = start + 2;
                      collab.updateCursor(start + 2, start + 2, next);
                    });
                  }
                }}
                aria-label={`Code editor for ${activeFile.path}`}
                className="flex-1 min-w-0 w-full h-full py-4 px-4 bg-[#0B0D11] text-[#F1F5F9] font-mono text-[13px] leading-6 focus:outline-none resize-none whitespace-pre overflow-x-auto"
              />
            </div>
          ) : (
            <div className="flex-1 overflow-auto bg-[#0B0D11] p-4">
              <div className="mb-3 flex items-center justify-between text-xs text-[#94A3B8]">
                <span>
                  Comparing working tree against checkpoint:{' '}
                  <strong className="text-[#F1F5F9]">{latestCheckpoint?.message}</strong>
                </span>
                <span className="font-mono tabular-nums">
                  +{checkpointDiff.filter((l) => l.type === 'added').length} / -
                  {checkpointDiff.filter((l) => l.type === 'removed').length}
                </span>
              </div>
              <div className="rounded-md border border-[#242A35] bg-[#12151B] font-mono text-xs overflow-x-auto">
                {checkpointDiff.map((line, i) => (
                  <div
                    key={i}
                    className={`flex px-3 py-0.5 whitespace-pre leading-6 ${
                      line.type === 'added'
                        ? 'bg-emerald-950/35 text-emerald-300'
                        : line.type === 'removed'
                        ? 'bg-red-950/35 text-red-300'
                        : 'text-[#94A3B8]'
                    }`}
                  >
                    <span className="w-10 shrink-0 text-right pr-3 select-none opacity-45 tabular-nums">
                      {line.oldLine ?? ''}
                    </span>
                    <span className="w-10 shrink-0 text-right pr-3 select-none opacity-45 tabular-nums">
                      {line.newLine ?? ''}
                    </span>
                    <span className="w-4 shrink-0 select-none">
                      {line.type === 'added' ? '+' : line.type === 'removed' ? '-' : ' '}
                    </span>
                    <span>{line.text}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </section>

      {/* RIGHT PANEL: Multi-turn Gemini Coding Agent Chat */}
      <AgentChatPanel
        queuedTask={queuedTask}
        queuedChatPrompt={queuedChatPrompt}
        onTaskSettled={handleTaskSettled}
        sourceCandidates={sourceCandidatesForTests}
        testSuites={testSuites}
        runningTests={runningTests}
        onRunTestSuites={(paths, overrideFiles) =>
          handleRunTestSuites(paths, undefined, overrideFiles)
        }
        onOpenFileInEditor={(filePath) => {
          const match = files.find((f) => f.path === filePath);
          if (match) {
            setActiveFileId(match.id);
            setProposal(null);
            setEditorMode('code');
          } else {
            pushToast(`File ${filePath} is not in workspace`, 'info');
          }
        }}
        onOpenTestsTab={() => setLeftTab('tests')}
        onFixTestFailure={handleFixTestFailureWithAgent}
        onOpenGraph={(turnId) => {
          setFocusedGraphTurnId(turnId || null);
          setEditorMode('graph');
        }}
        onOpenHistory={(cpId) => {
          if (cpId) {
            setSelectedCheckpointId(cpId);
          } else if (!selectedCheckpointId && checkpoints[0]) {
            setSelectedCheckpointId(checkpoints[0].id);
          }
          setEditorMode('history');
        }}
        onOpenCommitModal={() => setCommitModalOpen(true)}
      />
      </div>

      {/* Stage & Conventional Commit Modal */}
      {commitModalOpen && (
        <GitCommitModal
          onClose={() => setCommitModalOpen(false)}
          onCommitted={(cpId) => {
            setSelectedCheckpointId(cpId);
          }}
        />
      )}

      {/* Workspace Settings & ZIP Portability Modal */}
      {settingsModalOpen && (
        <WorkspaceSettingsModal
          onClose={() => setSettingsModalOpen(false)}
          onExportJsonSnapshot={handleExportSnapshot}
        />
      )}

      {/* Google Drive Folder Picker Modal */}
      {driveFolderPickerOpen && (
        <DriveFolderPickerModal
          onClose={() => setDriveFolderPickerOpen(false)}
          onMountFolder={handleMountDriveFolder}
          onPushToast={pushToast}
        />
      )}

      {/* Explicit Confirmation Dialog for Drive Auto-Sync / Push Mutations */}
      <DriveConfirmDialog
        request={driveConfirmRequest}
        busy={driveConfirmBusy}
        onCancel={() => {
          if (!driveConfirmBusy) setDriveConfirmRequest(null);
        }}
        onProceed={async () => {
          if (!driveConfirmRequest || driveConfirmBusy) return;
          setDriveConfirmBusy(true);
          try {
            await driveConfirmRequest.onConfirm();
            setDriveConfirmRequest(null);
          } catch (err) {
            pushToast(
              err instanceof Error ? err.message : 'Google Drive operation failed.',
              'error'
            );
          } finally {
            setDriveConfirmBusy(false);
          }
        }}
      />
    </div>
  );
}
