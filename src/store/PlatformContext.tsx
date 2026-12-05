import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  AgentSkill,
  ArenaRun,
  ChatThread,
  Checkpoint,
  EvalCase,
  ExecutionTrace,
  GeminiModelId,
  GeminiTextModel,
  ManagedAgentState,
  ManagedAgentStatus,
  McpServerConfig,
  PillarId,
  PromptSchemaDraft,
  TaskPlan,
  TaskStepStatus,
  TEXT_MODELS,
  TokenBudgetConfig,
  VideoGenerationJob,
  VideoTimelineClip,
  WorkflowNode,
  WorkspaceFile,
} from '../types';
import {
  DEFAULT_CHECKPOINTS,
  DEFAULT_EVAL_CASES,
  DEFAULT_FILES,
  DEFAULT_MCP_SERVERS,
  DEFAULT_PROMPT_SCHEMA,
  DEFAULT_SKILLS,
  DEFAULT_THREADS,
  DEFAULT_WORKFLOW_NODES,
  ROLE_PRESETS,
} from '../data/defaults';
import { detectLanguageFromPath } from '../lib/diff';
import {
  DEFAULT_TOKEN_BUDGET_CONFIG,
  estimateTokens,
  formatTokenCount,
  getTokenAlertLevel,
  MODEL_CONTEXT_WINDOWS,
  TokenAlertLevel,
  TokenSegment,
} from '../lib/tokens';

export type StudioTabId = 'timeline' | 'video' | 'schema' | 'workflow';
export type LabTabId = 'arena' | 'runner' | 'evals' | 'traces';

export interface LiveContextUsage {
  scopeLabel: string;
  model: GeminiModelId;
  segments: TokenSegment[];
  totalTokens: number;
  modelLimit: number;
  effectiveLimit: number;
  ratio: number;
  pct: number;
  remainingTokens: number;
  isModelIncluded: boolean;
  alertLevel: TokenAlertLevel;
  rawContext: string;
  lastReportedApiTokens?: number;
}

const STORAGE_KEY = 'kestrel_platform_state_v1';

interface PersistedState {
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
  quickAskModel: GeminiTextModel;
  taskPlan: TaskPlan;
  tokenBudgetCap?: number | null;
  tokenBudgetConfig: TokenBudgetConfig;
}

const VALID_TEXT_MODELS = new Set<GeminiTextModel>(TEXT_MODELS.map((m) => m.id));
const DEFAULT_QUICK_ASK_MODEL: GeminiTextModel = 'gemini-3.1-flash-lite';
const DEFAULT_TASK_PLAN: TaskPlan = {
  goal: 'Audit workspace for legacy Gemini SDK patterns and verify structured review schema',
  updatedAt: new Date().toISOString(),
  steps: [
    {
      id: 'step-starter-1',
      title: 'Audit legacy migration file',
      detail: 'Inspect src/legacy-migration.ts for deprecated SDK imports and gemini-1.5 usage.',
      targetFile: 'src/legacy-migration.ts',
      status: 'pending',
      updatedAt: new Date().toISOString(),
    },
    {
      id: 'step-starter-2',
      title: 'Refactor to Interactions API',
      detail: 'Migrate legacy calls to @google/genai ai.interactions.create using Gemini 4 models.',
      targetFile: 'src/agent.ts',
      status: 'pending',
      updatedAt: new Date().toISOString(),
    },
    {
      id: 'step-starter-3',
      title: 'Verify structured output schema',
      detail: 'Confirm schemas/review.schema.json covers all required review fields.',
      targetFile: 'schemas/review.schema.json',
      status: 'pending',
      updatedAt: new Date().toISOString(),
    },
  ],
};

const DEFAULT_TIMELINE_CLIPS: VideoTimelineClip[] = [
  {
    id: 'clip-shot-1',
    title: 'Shot 01 · Establishing',
    prompt:
      'Cinematic wide shot of a sleek glass architecture studio at blue hour, warm desk lamps glowing inside while rain streaks softly across the window glass, subtle atmospheric mist.',
    cameraMotion: 'Slow Dolly In',
    mode: 'text-to-video',
    durationSec: 6,
    transitionOut: 'crossfade',
    transitionDurationSec: 0.75,
    filmstripFrames: [],
    status: 'draft',
    updatedAt: new Date().toISOString(),
  },
  {
    id: 'clip-shot-2',
    title: 'Shot 02 · Detail Motion',
    prompt:
      'Close-up tracking shot gliding over a brushed aluminum hardware prototype rotating slowly on a dark slate workbench, soft rim reflections shifting smoothly across bevelled edges.',
    cameraMotion: 'Orbit Right',
    mode: 'text-to-video',
    durationSec: 5,
    transitionOut: 'dip-to-black',
    transitionDurationSec: 0.5,
    filmstripFrames: [],
    status: 'draft',
    updatedAt: new Date().toISOString(),
  },
  {
    id: 'clip-shot-3',
    title: 'Shot 03 · Pull-Back Finale',
    prompt:
      'Continue the scene as the camera cranes smoothly upward and pulls back to reveal the entire illuminated engineering bay and skyline through the panoramic windows.',
    cameraMotion: 'Crane Pull-Back',
    mode: 'extend',
    durationSec: 6,
    transitionOut: 'cut',
    transitionDurationSec: 0,
    filmstripFrames: [],
    status: 'draft',
    updatedAt: new Date().toISOString(),
  },
];

function loadInitialState(): PersistedState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<PersistedState>;
      if (Array.isArray(parsed.files) && parsed.files.length > 0) {
        return {
          files: parsed.files,
          activeFileId: parsed.activeFileId || parsed.files[0].id,
          checkpoints:
            Array.isArray(parsed.checkpoints) && parsed.checkpoints.length > 0
              ? parsed.checkpoints
              : DEFAULT_CHECKPOINTS,
          skills:
            Array.isArray(parsed.skills) && parsed.skills.length > 0
              ? parsed.skills
              : DEFAULT_SKILLS,
          mcpServers:
            Array.isArray(parsed.mcpServers) && parsed.mcpServers.length > 0
              ? parsed.mcpServers
              : DEFAULT_MCP_SERVERS,
          threads:
            Array.isArray(parsed.threads) && parsed.threads.length > 0
              ? parsed.threads
              : DEFAULT_THREADS,
          activeThreadId:
            parsed.activeThreadId ||
            (Array.isArray(parsed.threads) && parsed.threads[0]?.id) ||
            DEFAULT_THREADS[0].id,
          promptSchema: parsed.promptSchema || DEFAULT_PROMPT_SCHEMA,
          workflowNodes:
            Array.isArray(parsed.workflowNodes) && parsed.workflowNodes.length > 0
              ? parsed.workflowNodes
              : DEFAULT_WORKFLOW_NODES,
          arenaRuns: Array.isArray(parsed.arenaRuns) ? parsed.arenaRuns : [],
          evalCases:
            Array.isArray(parsed.evalCases) && parsed.evalCases.length > 0
              ? parsed.evalCases
              : DEFAULT_EVAL_CASES,
          traces: Array.isArray(parsed.traces) ? parsed.traces : [],
          quickAskModel:
            parsed.quickAskModel && VALID_TEXT_MODELS.has(parsed.quickAskModel)
              ? parsed.quickAskModel
              : DEFAULT_QUICK_ASK_MODEL,
          taskPlan:
            parsed.taskPlan && Array.isArray(parsed.taskPlan.steps)
              ? parsed.taskPlan
              : DEFAULT_TASK_PLAN,
          tokenBudgetConfig: parsed.tokenBudgetConfig
            ? {
                manualBudget:
                  typeof parsed.tokenBudgetConfig.manualBudget === 'number'
                    ? parsed.tokenBudgetConfig.manualBudget
                    : null,
                includedModels: {
                  ...DEFAULT_TOKEN_BUDGET_CONFIG.includedModels,
                  ...(parsed.tokenBudgetConfig.includedModels || {}),
                },
                notifications: {
                  ...DEFAULT_TOKEN_BUDGET_CONFIG.notifications,
                  ...(parsed.tokenBudgetConfig.notifications || {}),
                },
              }
            : {
                ...DEFAULT_TOKEN_BUDGET_CONFIG,
                manualBudget:
                  typeof parsed.tokenBudgetCap === 'number' ? parsed.tokenBudgetCap : null,
              },
        };
      }
    }
  } catch {
    // Fall back to clean defaults if localStorage is corrupt or unavailable
  }

  return {
    files: DEFAULT_FILES,
    activeFileId: DEFAULT_FILES[1].id, // Open src/agent.ts initially
    checkpoints: DEFAULT_CHECKPOINTS,
    skills: DEFAULT_SKILLS,
    mcpServers: DEFAULT_MCP_SERVERS,
    threads: DEFAULT_THREADS,
    activeThreadId: DEFAULT_THREADS[0].id,
    promptSchema: DEFAULT_PROMPT_SCHEMA,
    workflowNodes: DEFAULT_WORKFLOW_NODES,
    arenaRuns: [],
    evalCases: DEFAULT_EVAL_CASES,
    traces: [],
    quickAskModel: DEFAULT_QUICK_ASK_MODEL,
    taskPlan: DEFAULT_TASK_PLAN,
    tokenBudgetConfig: DEFAULT_TOKEN_BUDGET_CONFIG,
  };
}

interface ToastItem {
  id: string;
  message: string;
  tone: 'info' | 'success' | 'error';
}

interface PlatformContextValue {
  activePillar: PillarId;
  setActivePillar: (pillar: PillarId) => void;

  files: WorkspaceFile[];
  activeFileId: string;
  activeFile: WorkspaceFile;
  setActiveFileId: (id: string) => void;
  updateFileContent: (id: string, content: string) => void;
  createFile: (path: string, initialContent?: string) => WorkspaceFile;
  deleteFile: (id: string) => void;
  renameFile: (id: string, newPath: string) => void;

  checkpoints: Checkpoint[];
  createCheckpoint: (
    message: string,
    source?: Checkpoint['source'],
    stagedPaths?: string[]
  ) => Checkpoint;
  restoreCheckpoint: (checkpointId: string) => void;
  restoreFileFromCheckpoint: (checkpointId: string, filePath: string) => void;

  skills: AgentSkill[];
  toggleSkill: (id: string) => void;

  mcpServers: McpServerConfig[];
  toggleMcpServer: (id: string) => void;
  addMcpServer: (name: string, url: string, tools: string[]) => void;
  removeMcpServer: (id: string) => void;

  threads: ChatThread[];
  activeThreadId: string;
  activeThread: ChatThread;
  setActiveThreadId: (id: string) => void;
  createThread: () => ChatThread;
  deleteThread: (id: string) => void;
  updateThread: (id: string, updater: (thread: ChatThread) => ChatThread) => void;

  // Session video jobs & timeline clips (stored in memory to keep localStorage fast & within quota)
  videoJobs: VideoGenerationJob[];
  addVideoJob: (job: VideoGenerationJob) => void;
  updateVideoJob: (id: string, patch: Partial<VideoGenerationJob>) => void;
  timelineClips: VideoTimelineClip[];
  setTimelineClips: React.Dispatch<React.SetStateAction<VideoTimelineClip[]>>;

  promptSchema: PromptSchemaDraft;
  setPromptSchema: React.Dispatch<React.SetStateAction<PromptSchemaDraft>>;

  workflowNodes: WorkflowNode[];
  setWorkflowNodes: React.Dispatch<React.SetStateAction<WorkflowNode[]>>;

  arenaRuns: ArenaRun[];
  addArenaRun: (run: ArenaRun) => void;
  setArenaWinner: (runId: string, model: ArenaRun['winnerModel']) => void;

  evalCases: EvalCase[];
  setEvalCases: React.Dispatch<React.SetStateAction<EvalCase[]>>;

  traces: ExecutionTrace[];
  recordTrace: (trace: Omit<ExecutionTrace, 'id' | 'timestamp'>) => void;
  clearTraces: () => void;

  toasts: ToastItem[];
  pushToast: (message: string, tone?: 'info' | 'success' | 'error') => void;
  dismissToast: (id: string) => void;

  tokenBudgetCap: number | null;
  setTokenBudgetCap: (cap: number | null) => void;
  tokenBudgetConfig: TokenBudgetConfig;
  setTokenBudgetConfig: React.Dispatch<React.SetStateAction<TokenBudgetConfig>>;

  quickAskModel: GeminiTextModel;
  setQuickAskModel: (model: GeminiTextModel) => void;

  taskPlan: TaskPlan;
  setTaskPlan: React.Dispatch<React.SetStateAction<TaskPlan>>;
  updateTaskStepStatus: (
    stepId: string,
    status: TaskStepStatus,
    agentNote?: string
  ) => void;

  workspaceChatDraft: string;
  setWorkspaceChatDraft: (draft: string) => void;
  workspaceAttachFile: boolean;
  setWorkspaceAttachFile: React.Dispatch<React.SetStateAction<boolean>>;

  studioTab: StudioTabId;
  setStudioTab: (tab: StudioTabId) => void;
  studioVideoDraft: string;
  setStudioVideoDraft: (draft: string) => void;
  studioHasImage: boolean;
  setStudioHasImage: (hasImage: boolean) => void;

  labTab: LabTabId;
  setLabTab: (tab: LabTabId) => void;
  activeLabExperiment: string;
  setActiveLabExperiment: (name: string) => void;

  managedAgent: ManagedAgentState;
  setManagedAgentActivity: (status: ManagedAgentStatus, detail?: string) => void;
  checkManagedAgentHealth: () => Promise<void>;

  liveContextUsage: LiveContextUsage;

  exportPlatformSnapshot: () => string;
  resetPlatformState: () => void;
}

const PlatformContext = createContext<PlatformContextValue | null>(null);

export function PlatformProvider({ children }: { children: React.ReactNode }) {
  const [initial] = useState<PersistedState>(() => loadInitialState());

  const [activePillar, setActivePillar] = useState<PillarId>('workspace');
  const [files, setFiles] = useState<WorkspaceFile[]>(initial.files);
  const [activeFileId, setActiveFileId] = useState<string>(initial.activeFileId);
  const [checkpoints, setCheckpoints] = useState<Checkpoint[]>(initial.checkpoints);
  const [skills, setSkills] = useState<AgentSkill[]>(initial.skills);
  const [mcpServers, setMcpServers] = useState<McpServerConfig[]>(initial.mcpServers);
  const [threads, setThreads] = useState<ChatThread[]>(initial.threads);
  const [activeThreadId, setActiveThreadId] = useState<string>(initial.activeThreadId);
  const [videoJobs, setVideoJobs] = useState<VideoGenerationJob[]>([]);
  const [timelineClips, setTimelineClips] = useState<VideoTimelineClip[]>(DEFAULT_TIMELINE_CLIPS);
  const [promptSchema, setPromptSchema] = useState<PromptSchemaDraft>(initial.promptSchema);
  const [workflowNodes, setWorkflowNodes] = useState<WorkflowNode[]>(initial.workflowNodes);
  const [arenaRuns, setArenaRuns] = useState<ArenaRun[]>(initial.arenaRuns);
  const [evalCases, setEvalCases] = useState<EvalCase[]>(initial.evalCases);
  const [traces, setTraces] = useState<ExecutionTrace[]>(initial.traces);
  const [quickAskModel, setQuickAskModel] = useState<GeminiTextModel>(initial.quickAskModel);
  const [taskPlan, setTaskPlan] = useState<TaskPlan>(initial.taskPlan);
  const [tokenBudgetConfig, setTokenBudgetConfig] = useState<TokenBudgetConfig>(
    initial.tokenBudgetConfig
  );
  const tokenBudgetCap = tokenBudgetConfig.manualBudget;
  const setTokenBudgetCap = useCallback((cap: number | null) => {
    setTokenBudgetConfig((prev) => ({ ...prev, manualBudget: cap }));
  }, []);
  const [workspaceChatDraft, setWorkspaceChatDraft] = useState<string>('');
  const [workspaceAttachFile, setWorkspaceAttachFile] = useState<boolean>(true);
  const [studioTab, setStudioTab] = useState<StudioTabId>('timeline');
  const [studioVideoDraft, setStudioVideoDraft] = useState<string>('');
  const [studioHasImage, setStudioHasImage] = useState<boolean>(false);
  const [labTab, setLabTab] = useState<LabTabId>('arena');
  const [activeLabExperiment, setActiveLabExperiment] = useState<string>(
    'Parallel Model Comparison'
  );
  const [managedAgent, setManagedAgent] = useState<ManagedAgentState>({
    status: 'connecting',
    detail: 'Connecting to remote managed agent...',
    runtime: 'Gemini Interactions',
  });
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const setManagedAgentActivity = useCallback(
    (status: ManagedAgentStatus, detail?: string) => {
      setManagedAgent((prev) => ({
        ...prev,
        status,
        detail:
          detail ??
          (status === 'idle'
            ? 'Connected · Ready for requests'
            : status === 'thinking'
            ? 'Reasoning through request...'
            : status === 'active'
            ? 'Streaming agent response...'
            : status === 'connecting'
            ? 'Connecting to remote managed agent...'
            : 'Remote managed agent unavailable'),
      }));
    },
    []
  );

  const checkManagedAgentHealth = useCallback(async () => {
    const started = performance.now();
    setManagedAgent((prev) =>
      prev.status === 'active' || prev.status === 'thinking'
        ? prev
        : {
            ...prev,
            status: 'connecting',
            detail: 'Checking remote managed agent health...',
          }
    );
    try {
      const res = await fetch('/api/health', { cache: 'no-store' });
      const latencyMs = Math.max(1, Math.round(performance.now() - started));
      if (!res.ok) {
        throw new Error(`Health endpoint returned ${res.status}`);
      }
      const data = (await res.json()) as {
        ok?: boolean;
        hasApiKey?: boolean;
        runtime?: string;
      };
      const hasApiKey = Boolean(data.hasApiKey);
      setManagedAgent((prev) => {
        const isBusy = prev.status === 'active' || prev.status === 'thinking';
        return {
          status: !hasApiKey ? 'offline' : isBusy ? prev.status : 'idle',
          detail: !hasApiKey
            ? 'GEMINI_API_KEY missing in environment'
            : isBusy
            ? prev.detail
            : 'Connected · Ready for requests',
          runtime: data.runtime || 'Gemini Interactions',
          hasApiKey,
          latencyMs,
          lastCheckedAt: new Date().toISOString(),
        };
      });
    } catch {
      setManagedAgent((prev) => ({
        ...prev,
        status: 'offline',
        detail: 'Unable to reach remote agent server',
        lastCheckedAt: new Date().toISOString(),
      }));
    }
  }, []);

  useEffect(() => {
    void checkManagedAgentHealth();
    const interval = window.setInterval(() => {
      void checkManagedAgentHealth();
    }, 45000);
    return () => window.clearInterval(interval);
  }, [checkManagedAgentHealth]);

  const pushToast = useCallback(
    (message: string, tone: 'info' | 'success' | 'error' = 'info') => {
      const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      setToasts((prev) => [...prev.slice(-3), { id, message, tone }]);
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 3600);
    },
    []
  );

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  // Persist to localStorage (debounced 350ms)
  useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        const snapshot: PersistedState = {
          files,
          activeFileId,
          checkpoints: checkpoints.slice(0, 25),
          skills,
          mcpServers,
          threads: threads.slice(0, 20),
          activeThreadId,
          promptSchema,
          workflowNodes,
          arenaRuns: arenaRuns.slice(0, 15),
          evalCases,
          traces: traces.slice(0, 80),
          quickAskModel,
          taskPlan,
          tokenBudgetConfig,
        };
        localStorage.setItem(STORAGE_KEY, JSON.stringify(snapshot));
      } catch {
        // Ignore quota errors cleanly
      }
    }, 350);
    return () => window.clearTimeout(timer);
  }, [
    files,
    activeFileId,
    checkpoints,
    skills,
    mcpServers,
    threads,
    activeThreadId,
    promptSchema,
    workflowNodes,
    arenaRuns,
    evalCases,
    traces,
    quickAskModel,
    taskPlan,
    tokenBudgetConfig,
  ]);

  const activeFile = files.find((f) => f.id === activeFileId) || files[0];
  const activeThread = threads.find((t) => t.id === activeThreadId) || threads[0];

  const updateFileContent = useCallback((id: string, content: string) => {
    const updatedAt = new Date().toISOString();
    setFiles((prev) => prev.map((f) => (f.id === id ? { ...f, content, updatedAt } : f)));
  }, []);

  const createFile = useCallback((filePath: string, initialContent = '') => {
    const cleanPath = filePath.trim().replace(/^\/+/, '') || `untitled-${Date.now()}.ts`;
    const newFile: WorkspaceFile = {
      id: `file-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      path: cleanPath,
      language: detectLanguageFromPath(cleanPath),
      content: initialContent,
      updatedAt: new Date().toISOString(),
    };
    setFiles((prev) => [...prev, newFile]);
    setActiveFileId(newFile.id);
    return newFile;
  }, []);

  const deleteFile = useCallback(
    (id: string) => {
      setFiles((prev) => {
        if (prev.length <= 1) return prev;
        const remaining = prev.filter((f) => f.id !== id);
        if (activeFileId === id && remaining[0]) {
          setActiveFileId(remaining[0].id);
        }
        return remaining;
      });
    },
    [activeFileId]
  );

  const renameFile = useCallback((id: string, newPath: string) => {
    const clean = newPath.trim().replace(/^\/+/, '');
    if (!clean) return;
    setFiles((prev) =>
      prev.map((f) =>
        f.id === id
          ? {
              ...f,
              path: clean,
              language: detectLanguageFromPath(clean),
              updatedAt: new Date().toISOString(),
            }
          : f
      )
    );
  }, []);

  const createCheckpoint = useCallback(
    (message: string, source: Checkpoint['source'] = 'manual', stagedPaths?: string[]) => {
      const cleanMsg = message.trim() || 'checkpoint: workspace snapshot';
      const now = Date.now();
      // Deterministic 7-char hex-like hash derived from timestamp + message
      let h = 2166136261 ^ now;
      for (let i = 0; i < cleanMsg.length; i++) {
        h ^= cleanMsg.charCodeAt(i);
        h = Math.imul(h, 16777619);
      }
      const shortHash = ((h >>> 0).toString(16).padStart(7, '0') + now.toString(16)).slice(0, 7);

      const workingMap = Object.fromEntries(files.map((f) => [f.path, f.content]));
      let snapshotFiles: Record<string, string>;

      if (stagedPaths && stagedPaths.length > 0) {
        // Merge only staged file additions, modifications, and deletions onto HEAD
        snapshotFiles = { ...(checkpoints[0]?.files || {}) };
        for (const path of stagedPaths) {
          if (path in workingMap) {
            snapshotFiles[path] = workingMap[path];
          } else {
            delete snapshotFiles[path];
          }
        }
      } else {
        snapshotFiles = workingMap;
      }

      const cp: Checkpoint = {
        id: `cp-${now}-${shortHash.slice(0, 4)}`,
        shortHash,
        source,
        message: cleanMsg,
        timestamp: new Date(now).toISOString(),
        files: snapshotFiles,
      };
      setCheckpoints((prev) => [cp, ...prev]);
      if (source !== 'agent') {
        const firstLine = cp.message.split('\n')[0];
        pushToast(`Committed ${shortHash}: ${firstLine}`, 'success');
      }
      return cp;
    },
    [files, checkpoints, pushToast]
  );

  const restoreCheckpoint = useCallback(
    (checkpointId: string) => {
      const target = checkpoints.find((c) => c.id === checkpointId);
      if (!target) return;
      const restoredFiles: WorkspaceFile[] = Object.entries(target.files).map(
        ([filePath, content], idx) => ({
          id: `file-restored-${idx}-${Date.now()}`,
          path: filePath,
          language: detectLanguageFromPath(filePath),
          content,
          updatedAt: new Date().toISOString(),
        })
      );
      if (restoredFiles.length > 0) {
        setFiles(restoredFiles);
        setActiveFileId(restoredFiles[0].id);
        pushToast(
          `Reverted workspace to ${target.shortHash || target.id.slice(-7)}: ${target.message}`,
          'info'
        );
      }
    },
    [checkpoints, pushToast]
  );

  const restoreFileFromCheckpoint = useCallback(
    (checkpointId: string, filePath: string) => {
      const target = checkpoints.find((c) => c.id === checkpointId);
      if (!target || !(filePath in target.files)) return;
      const content = target.files[filePath];
      const updatedAt = new Date().toISOString();

      const existing = files.find((f) => f.path === filePath);
      if (existing) {
        setFiles((prev) =>
          prev.map((f) => (f.id === existing.id ? { ...f, content, updatedAt } : f))
        );
        setActiveFileId(existing.id);
      } else {
        const recreated: WorkspaceFile = {
          id: `file-reverted-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          path: filePath,
          language: detectLanguageFromPath(filePath),
          content,
          updatedAt,
        };
        setFiles((prev) => [...prev, recreated]);
        setActiveFileId(recreated.id);
      }

      pushToast(
        `Reverted ${filePath} to ${target.shortHash || target.id.slice(-7)}`,
        'success'
      );
    },
    [checkpoints, files, pushToast]
  );

  const toggleSkill = useCallback((id: string) => {
    setSkills((prev) => prev.map((s) => (s.id === id ? { ...s, enabled: !s.enabled } : s)));
  }, []);

  const toggleMcpServer = useCallback((id: string) => {
    setMcpServers((prev) => prev.map((m) => (m.id === id ? { ...m, enabled: !m.enabled } : m)));
  }, []);

  const addMcpServer = useCallback((name: string, url: string, tools: string[]) => {
    const server: McpServerConfig = {
      id: `mcp-${Date.now()}`,
      name: name.trim(),
      url: url.trim(),
      transport: 'http',
      tools: tools.length > 0 ? tools : ['search_docs'],
      enabled: true,
    };
    setMcpServers((prev) => [...prev, server]);
  }, []);

  const removeMcpServer = useCallback((id: string) => {
    setMcpServers((prev) => prev.filter((m) => m.id !== id));
  }, []);

  const createThread = useCallback(() => {
    const thread: ChatThread = {
      id: `thread-${Date.now()}`,
      title: `Agent Session ${threads.length + 1}`,
      rolePresetId: ROLE_PRESETS[0].id,
      customSystemInstruction: ROLE_PRESETS[0].systemInstruction,
      model: ROLE_PRESETS[0].defaultModel,
      messages: [],
      updatedAt: new Date().toISOString(),
    };
    setThreads((prev) => [thread, ...prev]);
    setActiveThreadId(thread.id);
    return thread;
  }, [threads.length]);

  const deleteThread = useCallback(
    (id: string) => {
      setThreads((prev) => {
        if (prev.length <= 1) {
          const fresh: ChatThread = {
            ...prev[0],
            messages: [],
            previousInteractionId: undefined,
            updatedAt: new Date().toISOString(),
          };
          return [fresh];
        }
        const remaining = prev.filter((t) => t.id !== id);
        if (activeThreadId === id && remaining[0]) {
          setActiveThreadId(remaining[0].id);
        }
        return remaining;
      });
    },
    [activeThreadId]
  );

  const updateThread = useCallback(
    (id: string, updater: (thread: ChatThread) => ChatThread) => {
      setThreads((prev) => prev.map((t) => (t.id === id ? updater(t) : t)));
    },
    []
  );

  const addVideoJob = useCallback((job: VideoGenerationJob) => {
    setVideoJobs((prev) => [job, ...prev]);
  }, []);

  const updateVideoJob = useCallback((id: string, patch: Partial<VideoGenerationJob>) => {
    setVideoJobs((prev) => prev.map((j) => (j.id === id ? { ...j, ...patch } : j)));
  }, []);

  const addArenaRun = useCallback((run: ArenaRun) => {
    setArenaRuns((prev) => [run, ...prev.slice(0, 14)]);
  }, []);

  const setArenaWinner = useCallback(
    (runId: string, model: ArenaRun['winnerModel']) => {
      setArenaRuns((prev) =>
        prev.map((r) => (r.id === runId ? { ...r, winnerModel: model } : r))
      );
      if (model) {
        updateThread(activeThread.id, (t) => ({ ...t, model }));
        pushToast(`Promoted ${model} to active Workspace Agent chat`, 'success');
      }
    },
    [activeThread.id, updateThread, pushToast]
  );

  const recordTrace = useCallback((trace: Omit<ExecutionTrace, 'id' | 'timestamp'>) => {
    const entry: ExecutionTrace = {
      ...trace,
      id: `tr-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      timestamp: new Date().toISOString(),
    };
    setTraces((prev) => [entry, ...prev.slice(0, 79)]);
  }, []);

  const clearTraces = useCallback(() => {
    setTraces([]);
  }, []);

  const exportPlatformSnapshot = useCallback(() => {
    return JSON.stringify(
      {
        exportedAt: new Date().toISOString(),
        files,
        checkpoints,
        skills,
        mcpServers,
        promptSchema,
        workflowNodes,
        evalCases,
        traces,
      },
      null,
      2
    );
  }, [files, checkpoints, skills, mcpServers, promptSchema, workflowNodes, evalCases, traces]);

  const updateTaskStepStatus = useCallback(
    (stepId: string, status: TaskStepStatus, agentNote?: string) => {
      const now = new Date().toISOString();
      setTaskPlan((prev) => ({
        ...prev,
        updatedAt: now,
        steps: prev.steps.map((s) =>
          s.id === stepId
            ? {
                ...s,
                status,
                agentNote: agentNote !== undefined ? agentNote : s.agentNote,
                updatedAt: now,
              }
            : s
        ),
      }));
    },
    []
  );

  const resetPlatformState = useCallback(() => {
    localStorage.removeItem(STORAGE_KEY);
    setFiles(DEFAULT_FILES);
    setActiveFileId(DEFAULT_FILES[1].id);
    setCheckpoints(DEFAULT_CHECKPOINTS);
    setSkills(DEFAULT_SKILLS);
    setMcpServers(DEFAULT_MCP_SERVERS);
    setThreads(DEFAULT_THREADS);
    setActiveThreadId(DEFAULT_THREADS[0].id);
    setPromptSchema(DEFAULT_PROMPT_SCHEMA);
    setWorkflowNodes(DEFAULT_WORKFLOW_NODES);
    setArenaRuns([]);
    setEvalCases(DEFAULT_EVAL_CASES);
    setTraces([]);
    setVideoJobs([]);
    setTimelineClips(DEFAULT_TIMELINE_CLIPS);
    setQuickAskModel(DEFAULT_QUICK_ASK_MODEL);
    setTaskPlan(DEFAULT_TASK_PLAN);
    setTokenBudgetConfig(DEFAULT_TOKEN_BUDGET_CONFIG);
    pushToast('Reset workspace to starter configuration', 'info');
  }, [pushToast]);

  const liveContextUsage: LiveContextUsage = useMemo(() => {
    const agentsMd = files.find((f) => f.path === 'AGENTS.md')?.content || '';
    const enabledSkillNames = skills.filter((s) => s.enabled).map((s) => s.name);

    let scopeLabel = 'Workspace';
    let model: GeminiModelId = activeThread.model;
    let segments: TokenSegment[] = [];
    let rawContext = '';
    let lastReportedApiTokens: number | undefined;

    if (activePillar === 'studio') {
      if (studioTab === 'timeline') {
        scopeLabel = 'Studio · Video Timeline';
        model = 'gemini-omni-1.2-flash';
        const keyframeCount = timelineClips.reduce(
          (sum, c) => sum + (c.startFrame ? 1 : 0) + (c.endFrame ? 1 : 0),
          0
        );
        const clipPromptsText = timelineClips
          .map((c) => `${c.title}: ${c.prompt} (${c.cameraMotion}, ${c.durationSec}s)`)
          .join('\n');
        const renderedCount = timelineClips.filter((c) => c.status === 'ready').length;
        segments = [
          {
            id: 'timeline-keyframes',
            label: 'Keyframe Images',
            tokens: keyframeCount * 258,
            colorClass: 'bg-sky-500',
            dotColorClass: 'bg-sky-400',
            detail: `${keyframeCount} keyframe${keyframeCount === 1 ? '' : 's'} attached`,
          },
          {
            id: 'timeline-prompts',
            label: 'Clip Prompts & Motion',
            tokens: estimateTokens(clipPromptsText),
            colorClass: 'bg-[#3B82F6]',
            dotColorClass: 'bg-[#60A5FA]',
            detail: `${timelineClips.length} timeline clip${timelineClips.length === 1 ? '' : 's'}`,
          },
          {
            id: 'timeline-chain',
            label: 'Rendered Omni Clips',
            tokens: renderedCount * 128,
            colorClass: 'bg-indigo-400',
            dotColorClass: 'bg-indigo-400',
            detail: `${renderedCount} / ${timelineClips.length} clips rendered`,
          },
        ];
        rawContext = clipPromptsText;
        lastReportedApiTokens = [...timelineClips]
          .reverse()
          .find((c) => typeof c.totalTokens === 'number')?.totalTokens;
      } else if (studioTab === 'video') {
        scopeLabel = 'Studio · Video';
        model = 'gemini-omni-1.2-flash';
        const priorChainText = videoJobs.map((j) => j.prompt).join('\n');
        segments = [
          {
            id: 'image-frame',
            label: 'Source Image Frame',
            tokens: studioHasImage ? 258 : 0,
            colorClass: 'bg-sky-500',
            dotColorClass: 'bg-sky-400',
            detail: studioHasImage ? 'Uploaded frame (258 visual tok)' : 'No image uploaded',
          },
          {
            id: 'motion-prompt',
            label: 'Motion & Edit Prompt',
            tokens: estimateTokens(studioVideoDraft),
            colorClass: 'bg-[#3B82F6]',
            dotColorClass: 'bg-[#60A5FA]',
            detail: 'Live animation & follow-up prompt',
          },
          {
            id: 'render-chain',
            label: 'Session Render Chain',
            tokens: estimateTokens(priorChainText),
            colorClass: 'bg-indigo-400',
            dotColorClass: 'bg-indigo-400',
            detail: `${videoJobs.length} video turn${videoJobs.length === 1 ? '' : 's'}`,
          },
        ];
        rawContext = `${studioVideoDraft}\n${priorChainText}`.trim();
      } else if (studioTab === 'schema') {
        scopeLabel = 'Studio · Schema';
        model = promptSchema.model;
        segments = [
          {
            id: 'sys-inst',
            label: 'System Instruction',
            tokens: estimateTokens(promptSchema.systemInstruction),
            colorClass: 'bg-sky-500',
            dotColorClass: 'bg-sky-400',
            detail: 'Persona & constraints',
          },
          {
            id: 'json-schema',
            label: 'JSON Schema',
            tokens: estimateTokens(promptSchema.jsonSchemaText),
            colorClass: 'bg-[#3B82F6]',
            dotColorClass: 'bg-[#60A5FA]',
            detail: 'response_format grammar',
          },
          {
            id: 'test-input',
            label: 'Test Input',
            tokens: estimateTokens(promptSchema.testInput),
            colorClass: 'bg-indigo-400',
            dotColorClass: 'bg-indigo-400',
            detail: 'Live prompt payload',
          },
        ];
        rawContext = `${promptSchema.systemInstruction}\n\n${promptSchema.jsonSchemaText}\n\n${promptSchema.testInput}`.trim();
        lastReportedApiTokens = promptSchema.lastTokens;
      } else {
        scopeLabel = 'Studio · Pipeline';
        const enabledNodes = workflowNodes.filter((n) => n.enabled);
        model = enabledNodes.find((n) => n.model)?.model || 'gemini-4-neon';
        const stagesText = enabledNodes.map((n) => `${n.label}: ${n.detail}`).join('\n');
        const rulesEnabled = enabledNodes.some((n) => n.kind === 'rules');
        const triggerEnabled = enabledNodes.some((n) => n.kind === 'trigger');
        segments = [
          {
            id: 'wf-file',
            label: 'Trigger File',
            tokens: triggerEnabled ? estimateTokens(activeFile.content) : 0,
            colorClass: 'bg-sky-500',
            dotColorClass: 'bg-sky-400',
            detail: triggerEnabled ? activeFile.path : 'Trigger stage disabled',
          },
          {
            id: 'wf-rules',
            label: 'AGENTS.md & Skills',
            tokens: rulesEnabled ? estimateTokens(`${agentsMd}\n${enabledSkillNames.join(', ')}`) : 0,
            colorClass: 'bg-[#3B82F6]',
            dotColorClass: 'bg-[#60A5FA]',
            detail: rulesEnabled ? `${enabledSkillNames.length} skills injected` : 'Rules stage disabled',
          },
          {
            id: 'wf-stages',
            label: 'Pipeline Instructions',
            tokens: estimateTokens(stagesText),
            colorClass: 'bg-indigo-400',
            dotColorClass: 'bg-indigo-400',
            detail: `${enabledNodes.length} enabled stages`,
          },
        ];
        rawContext = `${triggerEnabled ? activeFile.content : ''}\n\n${rulesEnabled ? agentsMd : ''}\n\n${stagesText}`.trim();
      }
    } else {
      scopeLabel = activePillar === 'workspace' ? 'Workspace' : 'Workspace (Active)';
      model = activeThread.model;
      const rulesText = `${activeThread.customSystemInstruction}\n${agentsMd}\n${enabledSkillNames.join(', ')}`;
      const fileText = workspaceAttachFile ? activeFile.content : '';
      const threadText =
        activeThread.messages.map((m) => m.text).join('\n') +
        (workspaceChatDraft ? `\n${workspaceChatDraft}` : '');
      segments = [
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
      rawContext = `${rulesText}\n\n${fileText}\n\n${threadText}`.trim();
      lastReportedApiTokens = [...activeThread.messages]
        .reverse()
        .find((m) => typeof m.totalTokens === 'number')?.totalTokens;
    }

    const totalTokens = segments.reduce((sum, s) => sum + s.tokens, 0);
    const isModelIncluded = Boolean(tokenBudgetConfig.includedModels[model]);
    const modelLimit = MODEL_CONTEXT_WINDOWS[model]?.contextWindow ?? 1_048_576;
    const effectiveLimit =
      isModelIncluded && tokenBudgetConfig.manualBudget
        ? Math.min(tokenBudgetConfig.manualBudget, modelLimit)
        : modelLimit;
    const ratio = effectiveLimit > 0 ? totalTokens / effectiveLimit : 0;
    const pct = Math.min(100, ratio * 100);
    const remainingTokens = Math.max(0, effectiveLimit - totalTokens);
    const alertLevel: TokenAlertLevel = isModelIncluded
      ? getTokenAlertLevel(ratio, tokenBudgetConfig.notifications)
      : 'nominal';

    return {
      scopeLabel,
      model,
      segments,
      totalTokens,
      modelLimit,
      effectiveLimit,
      ratio,
      pct,
      remainingTokens,
      isModelIncluded,
      alertLevel,
      rawContext,
      lastReportedApiTokens,
    };
  }, [
    activePillar,
    studioTab,
    files,
    skills,
    activeFile,
    activeThread,
    workspaceAttachFile,
    workspaceChatDraft,
    videoJobs,
    timelineClips,
    studioHasImage,
    studioVideoDraft,
    promptSchema,
    workflowNodes,
    tokenBudgetConfig,
  ]);

  // Centralized threshold-crossing auto-toast alert (fires once per upward threshold crossing)
  const prevAlertRankRef = useRef<number>(0);
  useEffect(() => {
    const rankMap: Record<TokenAlertLevel, number> = {
      nominal: 0,
      warning: 1,
      critical: 2,
      exceeded: 3,
    };
    const currentRank = rankMap[liveContextUsage.alertLevel];
    const { notifications } = tokenBudgetConfig;
    if (
      liveContextUsage.isModelIncluded &&
      notifications.toastOnThresholdCross &&
      currentRank > prevAlertRankRef.current
    ) {
      if (liveContextUsage.alertLevel === 'exceeded') {
        pushToast(
          `${liveContextUsage.scopeLabel} exceeded ${formatTokenCount(
            liveContextUsage.effectiveLimit
          )} token budget (${formatTokenCount(liveContextUsage.totalTokens)} tok).`,
          'error'
        );
      } else if (liveContextUsage.alertLevel === 'critical') {
        pushToast(
          `${liveContextUsage.scopeLabel} reached ${liveContextUsage.pct.toFixed(
            0
          )}% of token budget (${notifications.criticalThresholdPct}% critical threshold).`,
          'error'
        );
      } else if (liveContextUsage.alertLevel === 'warning') {
        pushToast(
          `${liveContextUsage.scopeLabel} reached ${liveContextUsage.pct.toFixed(
            0
          )}% of token budget (${notifications.warningThresholdPct}% warning threshold).`,
          'info'
        );
      }
    }
    prevAlertRankRef.current = currentRank;
  }, [
    liveContextUsage.alertLevel,
    liveContextUsage.isModelIncluded,
    liveContextUsage.scopeLabel,
    liveContextUsage.effectiveLimit,
    liveContextUsage.totalTokens,
    liveContextUsage.pct,
    tokenBudgetConfig,
    pushToast,
  ]);

  return (
    <PlatformContext.Provider
      value={{
        activePillar,
        setActivePillar,
        files,
        activeFileId,
        activeFile,
        setActiveFileId,
        updateFileContent,
        createFile,
        deleteFile,
        renameFile,
        checkpoints,
        createCheckpoint,
        restoreCheckpoint,
        restoreFileFromCheckpoint,
        skills,
        toggleSkill,
        mcpServers,
        toggleMcpServer,
        addMcpServer,
        removeMcpServer,
        threads,
        activeThreadId,
        activeThread,
        setActiveThreadId,
        createThread,
        deleteThread,
        updateThread,
        videoJobs,
        addVideoJob,
        updateVideoJob,
        timelineClips,
        setTimelineClips,
        promptSchema,
        setPromptSchema,
        workflowNodes,
        setWorkflowNodes,
        arenaRuns,
        addArenaRun,
        setArenaWinner,
        evalCases,
        setEvalCases,
        traces,
        recordTrace,
        clearTraces,
        toasts,
        pushToast,
        dismissToast,
        tokenBudgetCap,
        setTokenBudgetCap,
        tokenBudgetConfig,
        setTokenBudgetConfig,
        quickAskModel,
        setQuickAskModel,
        taskPlan,
        setTaskPlan,
        updateTaskStepStatus,
        workspaceChatDraft,
        setWorkspaceChatDraft,
        workspaceAttachFile,
        setWorkspaceAttachFile,
        studioTab,
        setStudioTab,
        studioVideoDraft,
        setStudioVideoDraft,
        studioHasImage,
        setStudioHasImage,
        labTab,
        setLabTab,
        activeLabExperiment,
        setActiveLabExperiment,
        managedAgent,
        setManagedAgentActivity,
        checkManagedAgentHealth,
        liveContextUsage,
        exportPlatformSnapshot,
        resetPlatformState,
      }}
    >
      {children}
    </PlatformContext.Provider>
  );
}

export function usePlatform() {
  const ctx = useContext(PlatformContext);
  if (!ctx) {
    throw new Error('usePlatform must be used within a PlatformProvider');
  }
  return ctx;
}
