import JSZip from 'jszip';
import {
  AgentSkill,
  ChatThread,
  Checkpoint,
  EvalCase,
  GeminiTextModel,
  McpServerConfig,
  PromptSchemaDraft,
  TaskPlan,
  TokenBudgetConfig,
  WorkflowNode,
  WorkspaceFile,
} from '../types';

export interface ProjectExportSnapshot {
  files: WorkspaceFile[];
  activeFilePath: string;
  checkpoints: Checkpoint[];
  skills: AgentSkill[];
  mcpServers: McpServerConfig[];
  threads: ChatThread[];
  activeThreadId: string;
  workspaceAttachFile: boolean;
  quickAskModel: GeminiTextModel;
  tokenBudgetConfig: TokenBudgetConfig;
  taskPlan: TaskPlan;
  promptSchema: PromptSchemaDraft;
  workflowNodes: WorkflowNode[];
  evalCases: EvalCase[];
}

export interface ProjectZipOptions {
  archiveName: string;
  includeProjectFiles: boolean;
  includeActiveConfigs: boolean;
  includeTaskPlan: boolean;
  includeCheckpoints: boolean;
  includeChatThreads: boolean;
}

export const DEFAULT_ZIP_OPTIONS: ProjectZipOptions = {
  archiveName: `kestrel-project-${new Date().toISOString().slice(0, 10)}`,
  includeProjectFiles: true,
  includeActiveConfigs: true,
  includeTaskPlan: true,
  includeCheckpoints: true,
  includeChatThreads: true,
};

export type ZipEntryCategory = 'file' | 'config' | 'plan' | 'git' | 'chat' | 'manifest';

export interface ZipEntryItem {
  path: string;
  content: string;
  category: ZipEntryCategory;
  bytes: number;
}

export interface ZipExportResult {
  filename: string;
  entryCount: number;
  zipSizeBytes: number;
}

function utf8ByteLength(str: string): number {
  return new TextEncoder().encode(str).length;
}

function sanitizeRelativePath(rawPath: string): string {
  const cleaned = rawPath
    .replace(/\\/g, '/')
    .split('/')
    .filter((seg) => seg && seg !== '.' && seg !== '..')
    .join('/');
  return cleaned || 'untitled.txt';
}

export function sanitizeArchiveName(rawName: string): string {
  const trimmed = rawName.trim().replace(/\.zip$/i, '');
  const safe = trimmed.replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '');
  return safe || `kestrel-project-${new Date().toISOString().slice(0, 10)}`;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function buildProjectZipEntries(
  snapshot: ProjectExportSnapshot,
  options: ProjectZipOptions
): ZipEntryItem[] {
  const entries: ZipEntryItem[] = [];
  const usedPaths = new Set<string>();
  const exportedAt = new Date().toISOString();

  const pushEntry = (rawPath: string, content: string, category: ZipEntryCategory) => {
    const path = sanitizeRelativePath(rawPath);
    if (usedPaths.has(path)) return;
    usedPaths.add(path);
    entries.push({
      path,
      content,
      category,
      bytes: utf8ByteLength(content),
    });
  };

  if (options.includeProjectFiles) {
    for (const file of snapshot.files) {
      pushEntry(file.path, file.content, 'file');
    }
  }

  if (options.includeActiveConfigs) {
    const activeThread =
      snapshot.threads.find((t) => t.id === snapshot.activeThreadId) || snapshot.threads[0];

    const workspaceConfig = {
      schemaVersion: 1,
      exportedAt,
      workspace: {
        activeFilePath: snapshot.activeFilePath,
        attachActiveFileToChat: snapshot.workspaceAttachFile,
        quickAskModel: snapshot.quickAskModel,
      },
      activeAgent: activeThread
        ? {
            id: activeThread.id,
            title: activeThread.title,
            model: activeThread.model,
            rolePresetId: activeThread.rolePresetId,
            customSystemInstruction: activeThread.customSystemInstruction,
          }
        : null,
      tokenBudgetConfig: snapshot.tokenBudgetConfig,
      skills: snapshot.skills,
      studio: {
        promptSchema: snapshot.promptSchema,
        workflowNodes: snapshot.workflowNodes,
        evalCases: snapshot.evalCases,
      },
    };
    pushEntry(
      '.kestrel/workspace-config.json',
      JSON.stringify(workspaceConfig, null, 2) + '\n',
      'config'
    );

    const mcpConfig = {
      mcpServers: Object.fromEntries(
        snapshot.mcpServers.map((server) => [
          server.name,
          {
            url: server.url,
            transport: server.transport,
            tools: server.tools,
            enabled: server.enabled,
          },
        ])
      ),
    };
    pushEntry('.kestrel/mcp.json', JSON.stringify(mcpConfig, null, 2) + '\n', 'config');
  }

  if (options.includeTaskPlan) {
    pushEntry(
      '.kestrel/task-plan.json',
      JSON.stringify(snapshot.taskPlan, null, 2) + '\n',
      'plan'
    );
  }

  if (options.includeCheckpoints) {
    pushEntry(
      '.kestrel/git-checkpoints.json',
      JSON.stringify(
        {
          exportedAt,
          count: snapshot.checkpoints.length,
          checkpoints: snapshot.checkpoints,
        },
        null,
        2
      ) + '\n',
      'git'
    );
  }

  if (options.includeChatThreads) {
    pushEntry(
      '.kestrel/agent-threads.json',
      JSON.stringify(
        {
          exportedAt,
          activeThreadId: snapshot.activeThreadId,
          threads: snapshot.threads,
        },
        null,
        2
      ) + '\n',
      'chat'
    );
  }

  const manifest = {
    format: 'kestrel-portable-archive',
    version: '1.0',
    exportedAt,
    archiveName: sanitizeArchiveName(options.archiveName),
    summary: {
      projectFiles: options.includeProjectFiles ? snapshot.files.length : 0,
      enabledSkills: snapshot.skills.filter((s) => s.enabled).length,
      activeMcpServers: snapshot.mcpServers.filter((m) => m.enabled).length,
      taskSteps: options.includeTaskPlan ? snapshot.taskPlan.steps.length : 0,
      checkpoints: options.includeCheckpoints ? snapshot.checkpoints.length : 0,
      chatThreads: options.includeChatThreads ? snapshot.threads.length : 0,
    },
    entries: entries.map((e) => ({
      path: e.path,
      category: e.category,
      bytes: e.bytes,
    })),
  };

  pushEntry('.kestrel/manifest.json', JSON.stringify(manifest, null, 2) + '\n', 'manifest');

  return entries;
}

export async function exportProjectAsZip(
  snapshot: ProjectExportSnapshot,
  options: ProjectZipOptions
): Promise<ZipExportResult> {
  const entries = buildProjectZipEntries(snapshot, options);
  const zip = new JSZip();

  for (const entry of entries) {
    zip.file(entry.path, entry.content);
  }

  const blob = await zip.generateAsync({
    type: 'blob',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });

  const safeName = sanitizeArchiveName(options.archiveName);
  const filename = `${safeName}.zip`;

  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);

  return {
    filename,
    entryCount: entries.length,
    zipSizeBytes: blob.size,
  };
}
