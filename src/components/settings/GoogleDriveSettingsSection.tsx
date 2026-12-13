import React, { useCallback, useEffect, useState } from 'react';
import {
  CloudUpload,
  HardDrive,
  Loader2,
  LogOut,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import { User } from 'firebase/auth';
import { usePlatform } from '../../store/PlatformContext';
import {
  googleSignIn,
  logout,
  subscribeGoogleAuth,
} from '../../lib/googleAuth';
import {
  deleteDriveFilePermanently,
  DriveAboutResponse,
  DriveFileItem,
  fetchDriveAbout,
  formatDriveBytes,
  listDriveFiles,
  updateDriveFileContent,
  uploadNewDriveFile,
} from '../../lib/googleDrive';
import { GoogleSignInButton } from '../shared/GoogleSignInButton';
import { DriveConfirmDialog, DriveConfirmRequest } from '../shared/DriveConfirmDialog';

export function GoogleDriveSettingsSection() {
  const { exportPlatformSnapshot, pushToast } = usePlatform();
  const [authState, setAuthState] = useState<{
    user: User | null;
    accessToken: string | null;
    needsAuth: boolean;
  }>({ user: null, accessToken: null, needsAuth: true });
  const [loggingIn, setLoggingIn] = useState(false);
  const [about, setAbout] = useState<DriveAboutResponse | null>(null);
  const [appDataFiles, setAppDataFiles] = useState<DriveFileItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [confirmRequest, setConfirmRequest] = useState<DriveConfirmRequest | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  useEffect(() => {
    return subscribeGoogleAuth(setAuthState);
  }, []);

  const refreshDriveState = useCallback(async (token: string) => {
    setLoading(true);
    try {
      const [aboutRes, appDataRes] = await Promise.all([
        fetchDriveAbout(token),
        listDriveFiles(token, { view: 'appdata', pageSize: 15 }),
      ]);
      setAbout(aboutRes);
      setAppDataFiles(appDataRes.files);
    } catch (err) {
      pushToast(
        err instanceof Error ? err.message : 'Failed to load Google Drive status.',
        'error'
      );
    } finally {
      setLoading(false);
    }
  }, [pushToast]);

  useEffect(() => {
    if (!authState.accessToken || authState.needsAuth) {
      setAbout(null);
      setAppDataFiles([]);
      return;
    }
    void refreshDriveState(authState.accessToken);
  }, [authState.accessToken, authState.needsAuth, refreshDriveState]);

  const handleSignIn = async () => {
    setLoggingIn(true);
    try {
      const res = await googleSignIn();
      if (res) {
        pushToast(
          `Connected Google Drive (${res.user.email || res.user.displayName || 'Signed in'})`,
          'success'
        );
      }
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Google sign-in failed.', 'error');
    } finally {
      setLoggingIn(false);
    }
  };

  const handleSignOut = async () => {
    await logout();
    pushToast('Disconnected Google Drive', 'info');
  };

  const handleBackupToDriveRoot = async () => {
    if (!authState.accessToken || saving) return;
    setSaving(true);
    try {
      const name = `kestrel-workspace-${new Date().toISOString().slice(0, 10)}.json`;
      await uploadNewDriveFile(authState.accessToken, {
        name,
        content: exportPlatformSnapshot(),
        mimeType: 'application/json',
      });
      pushToast(`Saved "${name}" to Google Drive`, 'success');
    } catch (err) {
      pushToast(
        err instanceof Error ? err.message : 'Failed to save snapshot to Drive.',
        'error'
      );
    } finally {
      setSaving(false);
    }
  };

  const handleSaveToAppData = async () => {
    if (!authState.accessToken || saving) return;
    const filename = 'kestrel-workspace-snapshot.json';
    const existing = appDataFiles.find((f) => f.name === filename);

    if (existing) {
      setConfirmRequest({
        title: 'Overwrite App Data Cloud Backup?',
        description: `Replace "${existing.name}" inside your hidden Kestrel Drive App Data folder with the latest workspace snapshot?`,
        affectedItems: [{ name: existing.name, detail: `Drive ID: ${existing.id}` }],
        confirmLabel: 'Overwrite Backup',
        tone: 'update',
        onConfirm: async () => {
          if (!authState.accessToken) return;
          await updateDriveFileContent(authState.accessToken, existing.id, {
            content: exportPlatformSnapshot(),
            mimeType: 'application/json',
          });
          pushToast('Updated cloud snapshot in Google Drive App Data', 'success');
          await refreshDriveState(authState.accessToken);
        },
      });
      return;
    }

    setSaving(true);
    try {
      await uploadNewDriveFile(authState.accessToken, {
        name: filename,
        content: exportPlatformSnapshot(),
        mimeType: 'application/json',
        inAppData: true,
      });
      pushToast('Saved snapshot to Google Drive App Data', 'success');
      await refreshDriveState(authState.accessToken);
    } catch (err) {
      pushToast(
        err instanceof Error ? err.message : 'Failed to save App Data snapshot.',
        'error'
      );
    } finally {
      setSaving(false);
    }
  };

  const handleRequestDeleteBackup = (file: DriveFileItem) => {
    setConfirmRequest({
      title: 'Delete Cloud Backup from Drive App Data?',
      description: `Permanently delete "${file.name}" from Google Drive App Data? This cannot be undone.`,
      affectedItems: [{ name: file.name, detail: `Drive ID: ${file.id}` }],
      confirmLabel: 'Delete Permanently',
      tone: 'danger',
      onConfirm: async () => {
        if (!authState.accessToken) return;
        await deleteDriveFilePermanently(authState.accessToken, file.id);
        pushToast(`Deleted "${file.name}" from Drive App Data`, 'info');
        await refreshDriveState(authState.accessToken);
      },
    });
  };

  const executeConfirmedAction = async () => {
    if (!confirmRequest || confirmBusy) return;
    setConfirmBusy(true);
    try {
      await confirmRequest.onConfirm();
      setConfirmRequest(null);
    } catch (err) {
      pushToast(
        err instanceof Error ? err.message : 'Google Drive action failed.',
        'error'
      );
    } finally {
      setConfirmBusy(false);
    }
  };

  return (
    <section className="rounded-md border border-[#242A35] bg-[#12151B] p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="p-2 rounded-md border border-[#242A35] bg-[#181C24] text-[#60A5FA] shrink-0">
            <HardDrive className="w-4 h-4" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-[#F1F5F9]">
              Google Drive Sync &amp; Cloud Backups
            </h2>
            <p className="text-xs text-[#94A3B8] mt-0.5">
              Connect Google Drive to import project files into Workspace, push live edits back,
              and back up workspace snapshots to Drive or private App Data.
            </p>
          </div>
        </div>

        {authState.needsAuth ? (
          <GoogleSignInButton onClick={handleSignIn} loading={loggingIn} />
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={saving}
              onClick={handleBackupToDriveRoot}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#3B82F6] hover:bg-[#2563EB] disabled:opacity-50 text-xs font-medium text-white transition-colors cursor-pointer"
            >
              {saving ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <CloudUpload className="w-3.5 h-3.5" />
              )}
              <span>Save Snapshot to Drive</span>
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={handleSaveToAppData}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-[#242A35] bg-[#181C24] hover:border-[#333C4B] disabled:opacity-50 text-xs text-[#E2E8F0] transition-colors cursor-pointer"
            >
              <span>Sync App Data</span>
            </button>
            <button
              type="button"
              onClick={handleSignOut}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-[#242A35] bg-[#0B0D11] hover:border-red-900/60 text-xs text-[#94A3B8] hover:text-red-300 transition-colors cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Disconnect</span>
            </button>
          </div>
        )}
      </div>

      {!authState.needsAuth && (
        <div className="rounded-md border border-[#242A35] bg-[#0B0D11] p-3.5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 min-w-0">
              {about?.user?.photoLink && (
                <img
                  src={about.user.photoLink}
                  alt={about.user.displayName || 'Google user'}
                  className="w-5 h-5 rounded-full border border-[#242A35]"
                  referrerPolicy="no-referrer"
                />
              )}
              <span className="font-medium text-[#F1F5F9] truncate">
                {about?.user?.displayName || authState.user?.displayName || 'Connected Account'}
              </span>
              <span className="font-mono text-[11px] text-[#64748B] truncate">
                {about?.user?.emailAddress || authState.user?.email}
              </span>
            </div>
            <div className="flex items-center gap-2 font-mono text-[11px] text-[#94A3B8] tabular-nums">
              {about?.storageQuota && (
                <span>
                  {formatDriveBytes(about.storageQuota.usage)} /{' '}
                  {about.storageQuota.limit
                    ? formatDriveBytes(about.storageQuota.limit)
                    : 'Unlimited'}
                </span>
              )}
              <button
                type="button"
                onClick={() => authState.accessToken && void refreshDriveState(authState.accessToken)}
                title="Refresh Drive status"
                className="p-1 text-[#64748B] hover:text-[#F1F5F9] cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              </button>
            </div>
          </div>

          {appDataFiles.length > 0 && (
            <div className="border-t border-[#181C24] pt-2.5 space-y-1.5">
              <div className="text-[11px] font-medium text-[#94A3B8]">
                App Data Cloud Backups ({appDataFiles.length})
              </div>
              <div className="divide-y divide-[#181C24]">
                {appDataFiles.map((file) => (
                  <div
                    key={file.id}
                    className="py-1.5 flex items-center justify-between gap-3 text-xs"
                  >
                    <div className="min-w-0">
                      <span className="font-mono text-[#E2E8F0] truncate block">{file.name}</span>
                      <span className="font-mono text-[10px] text-[#64748B] tabular-nums">
                        {formatDriveBytes(file.size)}
                        {file.modifiedTime
                          ? ` · ${new Date(file.modifiedTime).toLocaleString()}`
                          : ''}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleRequestDeleteBackup(file)}
                      title="Delete App Data backup"
                      className="p-1 text-[#64748B] hover:text-red-400 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      <DriveConfirmDialog
        request={confirmRequest}
        busy={confirmBusy}
        onCancel={() => {
          if (!confirmBusy) setConfirmRequest(null);
        }}
        onProceed={() => void executeConfirmedAction()}
      />
    </section>
  );
}
