import { invalidateAccessToken } from './googleAuth';

export interface DriveUserAbout {
  displayName?: string;
  emailAddress?: string;
  photoLink?: string;
}

export interface DriveStorageQuota {
  limit?: string;
  usage?: string;
  usageInDrive?: string;
  usageInDriveTrash?: string;
}

export interface DriveAboutResponse {
  user?: DriveUserAbout;
  storageQuota?: DriveStorageQuota;
}

export interface DriveFileItem {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  modifiedTime?: string;
  parents?: string[];
  webViewLink?: string;
  iconLink?: string;
  starred?: boolean;
  shared?: boolean;
  trashed?: boolean;
  owners?: Array<{ displayName?: string; emailAddress?: string }>;
}

export interface DriveActivityItem {
  timestamp?: string;
  actionLabel: string;
  actorLabel: string;
  targetName?: string;
}

export type DriveSpaceView = 'my-drive' | 'shared' | 'recent' | 'starred' | 'appdata';

export const DRIVE_FOLDER_MIME = 'application/vnd.google-apps.folder';
const DRIVE_FILES_API = 'https://www.googleapis.com/drive/v3/files';
const DRIVE_UPLOAD_API = 'https://www.googleapis.com/upload/drive/v3/files';
const DRIVE_ABOUT_API = 'https://www.googleapis.com/drive/v3/about';
const DRIVE_ACTIVITY_API = 'https://driveactivity.googleapis.com/v2/activity:query';

const FILE_FIELDS =
  'id,name,mimeType,size,modifiedTime,parents,webViewLink,iconLink,starred,shared,trashed,owners(displayName,emailAddress)';

export class DriveAuthExpiredError extends Error {
  constructor(message = 'Your Google Drive session expired. Please sign in again.') {
    super(message);
    this.name = 'DriveAuthExpiredError';
  }
}

async function driveFetch(
  url: string,
  accessToken: string,
  init: RequestInit = {}
): Promise<Response> {
  const headers = new Headers(init.headers || {});
  headers.set('Authorization', `Bearer ${accessToken}`);
  const res = await fetch(url, { ...init, headers });
  if (res.status === 401) {
    invalidateAccessToken();
    throw new DriveAuthExpiredError();
  }
  if (!res.ok) {
    let errMessage = `Google Drive request failed (${res.status})`;
    try {
      const payload = await res.json();
      if (payload?.error?.message) {
        errMessage = payload.error.message;
      }
    } catch {
      // Ignore parse failure
    }
    throw new Error(errMessage);
  }
  return res;
}

export function isDriveFolder(item: Pick<DriveFileItem, 'mimeType'>): boolean {
  return item.mimeType === DRIVE_FOLDER_MIME;
}

export function isGoogleWorkspaceDoc(mimeType: string): boolean {
  return mimeType.startsWith('application/vnd.google-apps.');
}

export function getWorkspaceExportTarget(
  mimeType: string
): { exportMime: string; extension: string; label: string } | null {
  switch (mimeType) {
    case 'application/vnd.google-apps.document':
      return { exportMime: 'text/markdown', extension: '.md', label: 'Markdown' };
    case 'application/vnd.google-apps.spreadsheet':
      return { exportMime: 'text/csv', extension: '.csv', label: 'CSV' };
    case 'application/vnd.google-apps.presentation':
      return { exportMime: 'text/plain', extension: '.txt', label: 'Text' };
    case 'application/vnd.google-apps.script':
      return {
        exportMime: 'application/vnd.google-apps.script+json',
        extension: '.json',
        label: 'Apps Script JSON',
      };
    default:
      return null;
  }
}

export function suggestWorkspacePathForDriveFile(file: Pick<DriveFileItem, 'name' | 'mimeType'>): string {
  const safeName = file.name.replace(/[/\\:*?"<>|]+/g, '-').trim() || 'drive-file';
  const exportInfo = getWorkspaceExportTarget(file.mimeType);
  if (exportInfo) {
    const base = safeName.replace(/\.(gdoc|gsheet|gslides|md|csv|txt|json)$/i, '');
    return `drive/${base}${exportInfo.extension}`;
  }
  return `drive/${safeName}`;
}

export async function fetchDriveAbout(accessToken: string): Promise<DriveAboutResponse> {
  const params = new URLSearchParams({
    fields: 'user(displayName,emailAddress,photoLink),storageQuota(limit,usage,usageInDrive,usageInDriveTrash)',
  });
  const res = await driveFetch(`${DRIVE_ABOUT_API}?${params.toString()}`, accessToken);
  return (await res.json()) as DriveAboutResponse;
}

function escapeDriveQueryValue(val: string): string {
  return val.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

export async function listDriveFiles(
  accessToken: string,
  options: {
    view: DriveSpaceView;
    folderId?: string;
    searchQuery?: string;
    pageToken?: string;
    pageSize?: number;
  }
): Promise<{ files: DriveFileItem[]; nextPageToken?: string }> {
  const params = new URLSearchParams({
    fields: `nextPageToken,files(${FILE_FIELDS})`,
    pageSize: String(options.pageSize ?? 50),
    supportsAllDrives: 'true',
    includeItemsFromAllDrives: 'true',
  });

  const clauses: string[] = ['trashed = false'];
  const trimmedSearch = options.searchQuery?.trim();

  if (options.view === 'appdata') {
    params.set('spaces', 'appDataFolder');
    params.set('orderBy', 'modifiedTime desc');
    if (trimmedSearch) {
      clauses.push(`name contains '${escapeDriveQueryValue(trimmedSearch)}'`);
    }
  } else {
    params.set('spaces', 'drive');
    if (trimmedSearch) {
      clauses.push(`name contains '${escapeDriveQueryValue(trimmedSearch)}'`);
      params.set('orderBy', 'folder,modifiedTime desc');
    } else if (options.view === 'shared') {
      clauses.push('sharedWithMe = true');
      params.set('orderBy', 'folder,modifiedTime desc');
    } else if (options.view === 'starred') {
      clauses.push('starred = true');
      params.set('orderBy', 'folder,name');
    } else if (options.view === 'recent') {
      clauses.push(`mimeType != '${DRIVE_FOLDER_MIME}'`);
      params.set('orderBy', 'viewedByMeTime desc,modifiedTime desc');
    } else {
      const parent = options.folderId || 'root';
      clauses.push(`'${escapeDriveQueryValue(parent)}' in parents`);
      params.set('orderBy', 'folder,name');
    }
  }

  params.set('q', clauses.join(' and '));
  if (options.pageToken) {
    params.set('pageToken', options.pageToken);
  }

  const res = await driveFetch(`${DRIVE_FILES_API}?${params.toString()}`, accessToken);
  const data = (await res.json()) as { files?: DriveFileItem[]; nextPageToken?: string };
  return {
    files: Array.isArray(data.files) ? data.files : [],
    nextPageToken: data.nextPageToken,
  };
}

export async function readDriveFileContent(
  accessToken: string,
  file: DriveFileItem
): Promise<{ content: string; exportedLabel?: string }> {
  if (isDriveFolder(file)) {
    throw new Error('Folders cannot be opened directly in the code editor.');
  }

  const exportTarget = getWorkspaceExportTarget(file.mimeType);
  if (exportTarget) {
    const params = new URLSearchParams({ mimeType: exportTarget.exportMime });
    try {
      const res = await driveFetch(
        `${DRIVE_FILES_API}/${encodeURIComponent(file.id)}/export?${params.toString()}`,
        accessToken
      );
      return { content: await res.text(), exportedLabel: exportTarget.label };
    } catch (err) {
      if (exportTarget.exportMime === 'text/markdown') {
        const fallbackParams = new URLSearchParams({ mimeType: 'text/plain' });
        const fallbackRes = await driveFetch(
          `${DRIVE_FILES_API}/${encodeURIComponent(file.id)}/export?${fallbackParams.toString()}`,
          accessToken
        );
        return { content: await fallbackRes.text(), exportedLabel: 'Plain Text' };
      }
      throw err;
    }
  }

  if (isGoogleWorkspaceDoc(file.mimeType)) {
    throw new Error(`Unsupported Google Workspace format (${file.mimeType}) for text import.`);
  }

  const numericSize = Number(file.size || 0);
  if (numericSize > 2 * 1024 * 1024) {
    throw new Error('File exceeds the 2 MB text editor import limit.');
  }

  const isKnownBinary =
    file.mimeType.startsWith('image/') ||
    file.mimeType.startsWith('video/') ||
    file.mimeType.startsWith('audio/') ||
    file.mimeType === 'application/pdf' ||
    file.mimeType === 'application/zip' ||
    file.mimeType === 'application/octet-stream';

  if (isKnownBinary && !/\.(ts|tsx|js|jsx|json|md|txt|py|css|html|yml|yaml|sql|sh)$/i.test(file.name)) {
    throw new Error(`Binary file (${file.mimeType}) cannot be opened as source code.`);
  }

  const res = await driveFetch(
    `${DRIVE_FILES_API}/${encodeURIComponent(file.id)}?alt=media&supportsAllDrives=true`,
    accessToken
  );
  return { content: await res.text() };
}

function buildMultipartBody(
  metadata: Record<string, unknown>,
  content: string,
  contentType: string
): { body: string; boundary: string } {
  const boundary = `kestrel_drive_${Date.now().toString(36)}`;
  const body =
    `--${boundary}\r\n` +
    `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${JSON.stringify(metadata)}\r\n` +
    `--${boundary}\r\n` +
    `Content-Type: ${contentType}; charset=UTF-8\r\n\r\n` +
    `${content}\r\n` +
    `--${boundary}--`;
  return { body, boundary };
}

export async function createDriveFolder(
  accessToken: string,
  name: string,
  parentId?: string
): Promise<DriveFileItem> {
  const metadata: Record<string, unknown> = {
    name: name.trim(),
    mimeType: DRIVE_FOLDER_MIME,
  };
  if (parentId && parentId !== 'root') {
    metadata.parents = [parentId];
  }
  const res = await driveFetch(
    `${DRIVE_FILES_API}?fields=${encodeURIComponent(FILE_FIELDS)}&supportsAllDrives=true`,
    accessToken,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(metadata),
    }
  );
  return (await res.json()) as DriveFileItem;
}

export async function uploadNewDriveFile(
  accessToken: string,
  params: {
    name: string;
    content: string;
    mimeType?: string;
    parentId?: string;
    inAppData?: boolean;
  }
): Promise<DriveFileItem> {
  const mime = params.mimeType || 'text/plain';
  const metadata: Record<string, unknown> = {
    name: params.name,
    mimeType: mime,
  };
  if (params.inAppData) {
    metadata.parents = ['appDataFolder'];
  } else if (params.parentId && params.parentId !== 'root') {
    metadata.parents = [params.parentId];
  }

  const { body, boundary } = buildMultipartBody(metadata, params.content, mime);
  const res = await driveFetch(
    `${DRIVE_UPLOAD_API}?uploadType=multipart&fields=${encodeURIComponent(FILE_FIELDS)}&supportsAllDrives=true`,
    accessToken,
    {
      method: 'POST',
      headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
      body,
    }
  );
  return (await res.json()) as DriveFileItem;
}

export async function updateDriveFileContent(
  accessToken: string,
  fileId: string,
  params: {
    content: string;
    mimeType?: string;
    name?: string;
  }
): Promise<DriveFileItem> {
  const mime = params.mimeType || 'text/plain';
  const metadata: Record<string, unknown> = {};
  if (params.name) metadata.name = params.name;
  const { body, boundary } = buildMultipartBody(metadata, params.content, mime);
  const res = await driveFetch(
    `${DRIVE_UPLOAD_API}/${encodeURIComponent(fileId)}?uploadType=multipart&fields=${encodeURIComponent(
      FILE_FIELDS
    )}&supportsAllDrives=true`,
    accessToken,
    {
      method: 'PATCH',
      headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
      body,
    }
  );
  return (await res.json()) as DriveFileItem;
}

export async function renameDriveFile(
  accessToken: string,
  fileId: string,
  newName: string
): Promise<DriveFileItem> {
  const res = await driveFetch(
    `${DRIVE_FILES_API}/${encodeURIComponent(fileId)}?fields=${encodeURIComponent(
      FILE_FIELDS
    )}&supportsAllDrives=true`,
    accessToken,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: newName.trim() }),
    }
  );
  return (await res.json()) as DriveFileItem;
}

export async function trashDriveFile(accessToken: string, fileId: string): Promise<void> {
  await driveFetch(
    `${DRIVE_FILES_API}/${encodeURIComponent(fileId)}?supportsAllDrives=true`,
    accessToken,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ trashed: true }),
    }
  );
}

export async function deleteDriveFilePermanently(
  accessToken: string,
  fileId: string
): Promise<void> {
  await driveFetch(
    `${DRIVE_FILES_API}/${encodeURIComponent(fileId)}?supportsAllDrives=true`,
    accessToken,
    {
      method: 'DELETE',
    }
  );
}

export async function fetchDriveActivity(
  accessToken: string,
  fileId?: string
): Promise<DriveActivityItem[]> {
  const body: Record<string, unknown> = {
    pageSize: 12,
  };
  if (fileId) {
    body.itemName = `items/${fileId}`;
  } else {
    body.ancestorName = 'items/root';
  }

  const res = await driveFetch(DRIVE_ACTIVITY_API, accessToken, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = (await res.json()) as {
    activities?: Array<{
      timestamp?: string;
      timeRange?: { endTime?: string };
      primaryActionDetail?: Record<string, unknown>;
      actors?: Array<{ user?: { knownUser?: { personName?: string; isCurrentUser?: boolean } } }>;
      targets?: Array<{ driveItem?: { title?: string } }>;
    }>;
  };

  return (data.activities || []).map((act) => {
    const detailKeys = Object.keys(act.primaryActionDetail || {});
    const rawAction = detailKeys[0] || 'activity';
    const actionLabel = rawAction.charAt(0).toUpperCase() + rawAction.slice(1);
    const knownUser = act.actors?.[0]?.user?.knownUser;
    const actorLabel = knownUser?.isCurrentUser
      ? 'You'
      : knownUser?.personName || 'Collaborator';
    const targetName = act.targets?.[0]?.driveItem?.title;
    return {
      timestamp: act.timestamp || act.timeRange?.endTime,
      actionLabel,
      actorLabel,
      targetName,
    };
  });
}

export function formatDriveBytes(bytesInput?: string | number): string {
  const num = typeof bytesInput === 'string' ? Number(bytesInput) : bytesInput ?? 0;
  if (!Number.isFinite(num) || num <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const exp = Math.min(units.length - 1, Math.floor(Math.log(num) / Math.log(1024)));
  const val = num / Math.pow(1024, exp);
  return `${val >= 10 || exp === 0 ? val.toFixed(0) : val.toFixed(1)} ${units[exp]}`;
}

export function inferMimeFromFilename(filename: string): string {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.json')) return 'application/json';
  if (lower.endsWith('.md')) return 'text/markdown';
  if (lower.endsWith('.csv')) return 'text/csv';
  if (lower.endsWith('.html')) return 'text/html';
  if (lower.endsWith('.css')) return 'text/css';
  return 'text/plain';
}

export function sanitizeMountSegment(name: string): string {
  return name
    .trim()
    .replace(/[/\\:*?"<>|]+/g, '-')
    .replace(/\s+/g, '-')
    .replace(/^-+|-+$/g, '') || 'drive-folder';
}

export async function listDriveFolders(
  accessToken: string,
  options: {
    parentId?: string;
    sharedOnly?: boolean;
    searchQuery?: string;
    pageSize?: number;
  } = {}
): Promise<DriveFileItem[]> {
  const params = new URLSearchParams({
    spaces: 'drive',
    fields: `files(${FILE_FIELDS})`,
    pageSize: String(options.pageSize ?? 50),
    orderBy: 'name',
    supportsAllDrives: 'true',
    includeItemsFromAllDrives: 'true',
  });

  const clauses: string[] = [
    `mimeType = '${DRIVE_FOLDER_MIME}'`,
    'trashed = false',
  ];

  const q = options.searchQuery?.trim();
  if (q) {
    clauses.push(`name contains '${escapeDriveQueryValue(q)}'`);
  } else if (options.sharedOnly) {
    clauses.push('sharedWithMe = true');
  } else {
    const parent = options.parentId || 'root';
    clauses.push(`'${escapeDriveQueryValue(parent)}' in parents`);
  }

  params.set('q', clauses.join(' and '));
  const res = await driveFetch(`${DRIVE_FILES_API}?${params.toString()}`, accessToken);
  const data = (await res.json()) as { files?: DriveFileItem[] };
  return Array.isArray(data.files) ? data.files : [];
}

export interface MountedDriveFilePayload {
  workspacePath: string;
  content: string;
  driveFile: DriveFileItem;
}

export interface MountDriveFolderResult {
  mountRootPath: string;
  imported: MountedDriveFilePayload[];
  skippedNames: string[];
  truncated: boolean;
}

export async function fetchMountableDriveFolderFiles(
  accessToken: string,
  folder: { id: string; name: string },
  options: {
    mountRootPath?: string;
    includeSubfolders?: boolean;
    maxDepth?: number;
    maxFiles?: number;
  } = {}
): Promise<MountDriveFolderResult> {
  const mountRootPath =
    (options.mountRootPath || `drive/${sanitizeMountSegment(folder.name)}`)
      .replace(/^\/+|\/+$/g, '') || `drive/${sanitizeMountSegment(folder.name)}`;
  const includeSubfolders = options.includeSubfolders ?? true;
  const maxDepth = includeSubfolders ? (options.maxDepth ?? 2) : 0;
  const maxFiles = options.maxFiles ?? 25;

  const imported: MountedDriveFilePayload[] = [];
  const skippedNames: string[] = [];
  let truncated = false;

  const walk = async (folderId: string, relPrefix: string, depth: number): Promise<void> => {
    if (imported.length >= maxFiles) {
      truncated = true;
      return;
    }

    const res = await listDriveFiles(accessToken, {
      view: 'my-drive',
      folderId,
      pageSize: 50,
    });

    for (const item of res.files) {
      if (imported.length >= maxFiles) {
        truncated = true;
        return;
      }

      if (isDriveFolder(item)) {
        if (depth < maxDepth) {
          const nextSeg = sanitizeMountSegment(item.name);
          await walk(item.id, relPrefix ? `${relPrefix}/${nextSeg}` : nextSeg, depth + 1);
        }
        continue;
      }

      try {
        const { content } = await readDriveFileContent(accessToken, item);
        const safeName = item.name.replace(/[/\\:*?"<>|]+/g, '-').trim() || 'untitled';
        const exportInfo = getWorkspaceExportTarget(item.mimeType);
        const finalName = exportInfo
          ? `${safeName.replace(/\.(gdoc|gsheet|gslides|md|csv|txt|json)$/i, '')}${exportInfo.extension}`
          : safeName;
        const workspacePath = relPrefix
          ? `${mountRootPath}/${relPrefix}/${finalName}`
          : `${mountRootPath}/${finalName}`;

        imported.push({
          workspacePath,
          content,
          driveFile: item,
        });
      } catch {
        skippedNames.push(item.name);
      }
    }
  };

  await walk(folder.id, '', 0);

  return {
    mountRootPath,
    imported,
    skippedNames,
    truncated,
  };
}

