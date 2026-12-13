export type PillarId = 'workspace' | 'studio' | 'lab' | 'settings';

export type GeminiTextModel =
  | 'gemini-3.1-flash-lite'
  | 'gemini-4-hydrogen'
  | 'gemini-4-neon'
  | 'gemini-4-carbon';

export type GeminiModelId = GeminiTextModel | 'gemini-omni-1.2-flash';

export interface TokenBudgetNotifications {
  enableWarning: boolean;
  warningThresholdPct: number;
  enableCritical: boolean;
  criticalThresholdPct: number;
  toastOnThresholdCross: boolean;
}

export interface TokenBudgetConfig {
  manualBudget: number | null;
  includedModels: Record<GeminiModelId, boolean>;
  notifications: TokenBudgetNotifications;
}

export interface ModelSpec {
  id: GeminiTextModel;
  label: string;
  tier: string;
  bestFor: string;
  latencyProfile: 'Ultra-Low' | 'Fast' | 'Balanced' | 'Deep';
}

export const TEXT_MODELS: ModelSpec[] = [
  {
    id: 'gemini-3.1-flash-lite',
    label: 'Gemini 3.1 Flash Lite',
    tier: 'Low Latency',
    bestFor: 'Instant code actions, linting, commit messages, rapid chat',
    latencyProfile: 'Ultra-Low',
  },
  {
    id: 'gemini-4-hydrogen',
    label: 'Gemini 4 Hydrogen',
    tier: 'General',
    bestFor: 'Everyday coding, schema validation, documentation, balanced tasks',
    latencyProfile: 'Fast',
  },
  {
    id: 'gemini-4-neon',
    label: 'Gemini 4 Neon',
    tier: 'Interactive Complex',
    bestFor: 'Multi-file engineering, agentic workflows, complex interactive tasks',
    latencyProfile: 'Balanced',
  },
  {
    id: 'gemini-4-carbon',
    label: 'Gemini 4 Carbon',
    tier: 'Deep Reasoning',
    bestFor: 'Root-cause debugging, system architecture, security & rubric audits',
    latencyProfile: 'Deep',
  },
];

export interface WorkspaceFile {
  id: string;
  path: string;
  language: 'typescript' | 'json' | 'markdown' | 'python' | 'text';
  content: string;
  updatedAt: string;
}

export interface Checkpoint {
  id: string;
  shortHash?: string;
  source?: 'manual' | 'agent' | 'system';
  message: string;
  timestamp: string;
  files: Record<string, string>; // path -> content
}

export type TaskStepStatus = 'pending' | 'in_progress' | 'completed' | 'blocked';

export interface TaskStep {
  id: string;
  title: string;
  detail: string;
  targetFile?: string;
  status: TaskStepStatus;
  agentNote?: string;
  updatedAt: string;
}

export interface TaskPlan {
  goal: string;
  steps: TaskStep[];
  updatedAt: string;
}

export type ManagedAgentStatus = 'connecting' | 'idle' | 'thinking' | 'active' | 'offline';

export interface ManagedAgentState {
  status: ManagedAgentStatus;
  detail: string;
  runtime: string;
  hasApiKey?: boolean;
  latencyMs?: number;
  lastCheckedAt?: string;
}

export type TestCaseStatus = 'idle' | 'running' | 'passed' | 'failed' | 'skipped';

export interface WorkspaceTestCaseResult {
  id: string;
  suiteId: string;
  suitePath: string;
  title: string;
  fullName: string;
  status: TestCaseStatus;
  durationMs?: number;
  error?: string;
}

export interface WorkspaceTestSuite {
  id: string;
  name: string;
  filePath: string;
  kind: 'unit' | 'integrity';
  status: TestCaseStatus;
  durationMs?: number;
  passedCount: number;
  failedCount: number;
  skippedCount: number;
  tests: WorkspaceTestCaseResult[];
  logs: Array<{ level: 'info' | 'warn' | 'error'; text: string }>;
}

export interface WorkspaceTestRunSummary {
  runId: string;
  totalSuites: number;
  totalTests: number;
  passed: number;
  failed: number;
  skipped: number;
  durationMs: number;
  status: 'idle' | 'running' | 'passed' | 'failed';
  activeTestName?: string;
  startedAt?: string;
  finishedAt?: string;
}

export interface AgentSkill {
  id: string;
  name: string;
  description: string;
  enabled: boolean;
  installCmd: string;
  covers: string[];
}

export interface McpServerConfig {
  id: string;
  name: string;
  url: string;
  transport: 'http' | 'stdio';
  tools: string[];
  enabled: boolean;
}

export interface RolePreset {
  id: string;
  name: string;
  defaultModel: GeminiTextModel;
  systemInstruction: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  thoughtSummary?: string;
  model?: GeminiTextModel;
  latencyMs?: number;
  totalTokens?: number;
  attachedFilePath?: string;
  timestamp: string;
  error?: string;
  executionTurnId?: string;
  toolCallCount?: number;
}

export interface ChatThread {
  id: string;
  title: string;
  rolePresetId: string;
  customSystemInstruction: string;
  model: GeminiTextModel;
  previousInteractionId?: string;
  messages: ChatMessage[];
  updatedAt: string;
}

export interface VideoGenerationJob {
  id: string;
  prompt: string;
  aspectRatio: '16:9' | '9:16';
  duration: string;
  resolution: '720p' | '1080p';
  sourceImageName?: string;
  sourceImageDataUrl?: string;
  videoDataUrl?: string;
  interactionId?: string;
  parentJobId?: string;
  latencyMs?: number;
  status: 'idle' | 'generating' | 'completed' | 'error';
  error?: string;
  createdAt: string;
}

export type VideoTimelineGenerationMode =
  | 'text-to-video'
  | 'image-to-video'
  | 'interpolate'
  | 'extend';

export type VideoTransitionType =
  | 'cut'
  | 'crossfade'
  | 'dissolve'
  | 'dip-to-black'
  | 'wipe-left'
  | 'omni-morph';

export type VideoTimelineResolution = '360p' | '720p' | '1080p' | '4k';

export interface VideoTimelineFrame {
  dataUrl: string;
  base64: string;
  mimeType: string;
  label: string;
}

export interface VideoTimelineClip {
  id: string;
  title: string;
  prompt: string;
  cameraMotion: string;
  mode: VideoTimelineGenerationMode;
  durationSec: number; // 3..15 (3..10 for interpolate/extend)
  transitionOut: VideoTransitionType;
  transitionDurationSec: number; // 0..2.0
  startFrame?: VideoTimelineFrame;
  endFrame?: VideoTimelineFrame;
  filmstripFrames: string[]; // Extracted data URLs for frame-by-frame strip preview
  videoDataUrl?: string;
  interactionId?: string;
  parentInteractionId?: string;
  latencyMs?: number;
  totalTokens?: number;
  status: 'draft' | 'generating' | 'ready' | 'error';
  error?: string;
  updatedAt: string;
}

export interface WorkflowNode {
  id: string;
  kind: 'trigger' | 'rules' | 'mcp' | 'model' | 'verify';
  label: string;
  detail: string;
  enabled: boolean;
  model?: GeminiTextModel;
  lastOutput?: string;
  lastLatencyMs?: number;
  status?: 'idle' | 'running' | 'passed' | 'error';
}

export interface PromptSchemaDraft {
  systemInstruction: string;
  testInput: string;
  model: GeminiTextModel;
  jsonSchemaText: string;
  lastOutputText?: string;
  lastValidJson?: boolean;
  lastLatencyMs?: number;
  lastTokens?: number;
  lastError?: string;
}

export interface ArenaModelResult {
  model: GeminiTextModel;
  text: string;
  thoughtSummary?: string;
  latencyMs: number;
  totalTokens?: number;
  interactionId?: string;
  error?: string;
}

export interface ArenaRun {
  id: string;
  prompt: string;
  systemInstruction: string;
  results: ArenaModelResult[];
  winnerModel?: GeminiTextModel;
  timestamp: string;
}

export interface EvalCheckResult {
  label: string;
  passed: boolean;
  detail: string;
}

export interface EvalRunResult {
  output: string;
  latencyMs: number;
  totalTokens?: number;
  checks: EvalCheckResult[];
  rubricPassed?: boolean;
  rubricScore?: number;
  rubricRationale?: string;
  passedAll: boolean;
  ranAt: string;
  error?: string;
}

export interface EvalCase {
  id: string;
  name: string;
  prompt: string;
  model: GeminiTextModel;
  requireNoLegacySdk: boolean;
  requireValidJson: boolean;
  mustInclude: string;
  rubric: string;
  lastResult?: EvalRunResult;
}

export interface TraceStep {
  type: string;
  summary?: string;
  preview?: string;
}

export interface ExecutionTrace {
  id: string;
  pillar: PillarId;
  action: string;
  model: GeminiModelId;
  interactionId?: string;
  latencyMs: number;
  totalTokens?: number;
  status: 'ok' | 'error';
  requestSummary: string;
  responseSummary: string;
  error?: string;
  steps?: TraceStep[];
  timestamp: string;
}

export interface LinkedDriveFileMeta {
  driveFileId: string;
  driveFileName: string;
  mimeType: string;
}

export type DriveMountSyncStatus = 'idle' | 'pending' | 'syncing' | 'synced' | 'error';

export interface MountedDriveDirectory {
  driveFolderId: string;
  driveFolderName: string;
  mountRootPath: string;
  fileCount: number;
  mountedAt: string;
  autoSync: boolean;
  syncStatus: DriveMountSyncStatus;
  pendingCount: number;
  lastSyncedAt?: string;
  lastAutoSyncedAt?: string;
  lastSyncError?: string;
}

export type ProjectTemplateId =
  | 'gemini-agent'
  | 'react-vite'
  | 'node-express'
  | 'python-service'
  | 'nextjs-app'
  | 'blank'
  | 'clone';
export type ProjectAccentColor = 'blue' | 'emerald' | 'amber' | 'violet' | 'cyan';

export interface ProjectEnvVar {
  id: string;
  key: string;
  value: string;
  isSecret?: boolean;
}

export interface ProjectMetadata {
  id: string;
  name: string;
  description: string;
  template: Exclude<ProjectTemplateId, 'clone'>;
  runtimeLabel: string;
  accentColor: ProjectAccentColor;
  envVars: ProjectEnvVar[];
  collabRoomId: string;
  createdAt: string;
  updatedAt: string;
}

export interface LastDriveAutoSyncInfo {
  timestamp: string;
  folderName: string;
  mountRootPath: string;
  filesPushed: number;
}

export type AgentGraphNodeKind =
  | 'user_prompt'
  | 'reasoning'
  | 'tool_call'
  | 'model_output'
  | 'workspace_action'
  | 'error';

export type AgentGraphNodeStatus = 'running' | 'completed' | 'error';

export interface AgentExecutionStepNode {
  id: string;
  hopIndex: number;
  kind: AgentGraphNodeKind;
  title: string;
  status: AgentGraphNodeStatus;
  summary?: string;
  detail?: string;
  toolName?: string;
  toolArgs?: Record<string, unknown>;
  toolResult?: string;
  isToolError?: boolean;
  filePath?: string;
  model?: string;
  durationMs?: number;
  tokens?: number;
  timestamp: string;
}

export interface AgentExecutionTurn {
  id: string;
  threadId: string;
  turnNumber: number;
  prompt: string;
  attachedFilePath?: string;
  model: GeminiTextModel;
  source: 'chat' | 'task' | 'quick-action';
  interactionId?: string;
  previousInteractionId?: string;
  status: 'running' | 'completed' | 'error';
  startedAt: string;
  finishedAt?: string;
  latencyMs?: number;
  totalTokens?: number;
  nodes: AgentExecutionStepNode[];
}

export interface ProjectEnvironmentSnapshot {
  files: WorkspaceFile[];
  activeFileId: string;
  checkpoints: Checkpoint[];
  skills: AgentSkill[];
  mcpServers: McpServerConfig[];
  threads: ChatThread[];
  activeThreadId: string;
  promptSchema: PromptSchemaDraft;
  workflowNodes: WorkflowNode[];
  arenaRuns: ArenaRun[];
  evalCases: EvalCase[];
  traces: ExecutionTrace[];
  agentExecutionTurns?: AgentExecutionTurn[];
  quickAskModel: GeminiTextModel;
  taskPlan: TaskPlan;
  tokenBudgetConfig: TokenBudgetConfig;
  linkedDriveFiles: Record<string, LinkedDriveFileMeta>;
  mountedDriveDirectories: MountedDriveDirectory[];
  lastDriveAutoSync: LastDriveAutoSyncInfo | null;
}

export interface ProjectEnvironmentStats {
  fileCount: number;
  checkpointCount: number;
  mountedDriveCount: number;
  threadCount: number;
}


