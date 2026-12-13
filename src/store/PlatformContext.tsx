import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  AgentExecutionTurn,
  AgentSkill,
  ArenaRun,
  ChatThread,
  Checkpoint,
  EvalCase,
  ExecutionTrace,
  GeminiModelId,
  GeminiTextModel,
  LastDriveAutoSyncInfo,
  LinkedDriveFileMeta,
  ManagedAgentState,
  ManagedAgentStatus,
  McpServerConfig,
  MountedDriveDirectory,
  PillarId,
  ProjectAccentColor,
  ProjectEnvironmentSnapshot,
  ProjectEnvironmentStats,
  ProjectEnvVar,
  ProjectMetadata,
  ProjectTemplateId,
  PromptSchemaDraft,
  TaskPlan,
  TaskStepStatus,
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
import {
  buildProjectEnvironmentFromTemplate,
  deleteProjectEnvironment,
  loadOrInitializeProjectsRegistry,
  loadProjectEnvironment,
  PROJECT_TEMPLATES,
  ProjectsRegistry,
  readProjectStats,
  saveProjectEnvironment,
  saveProjectsRegistry,
} from '../lib/projects';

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

export interface CreateProjectInput {
  name: string;
  description?: string;
  template: ProjectTemplateId;
  runtimeLabel?: string;
  accentColor?: ProjectAccentColor;
  envVars?: ProjectEnvVar[];
}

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

function loadInitialProjectBootstrap(): {
  registry: ProjectsRegistry;
  env: ProjectEnvironmentSnapshot;
} {
  const registry = loadOrInitializeProjectsRegistry();
  const activeMeta =
    registry.projects.find((p) => p.id === registry.activeProjectId) ||
    registry.projects[0];
  const env = loadProjectEnvironment(activeMeta);
  return { registry, env };
}

interface ToastItem {
  id: string;
  message: string;
  tone: 'info' | 'success' | 'error';
}

interface PlatformContextValue {
  projects: ProjectMetadata[];
  activeProject: ProjectMetadata;
  projectStatsById: Record<string, ProjectEnvironmentStats>;
  switchProject: (projectId: string) => void;
  createProject: (input: CreateProjectInput) => ProjectMetadata;
  updateProjectMeta: (
    projectId: string,
    patch: Partial<
      Pick<
        ProjectMetadata,
        'name' | 'description' | 'runtimeLabel' | 'accentColor' | 'envVars' | 'collabRoomId'
      >
    >
  ) => void;
  duplicateProject: (sourceProjectId: string, newName?: string) => ProjectMetadata;
  deleteProject: (projectId: string) => void;

  activePillar: PillarId;
  setActivePillar: (pillar: PillarId) => void;

  files: WorkspaceFile[];
  activeFileId: string;
  activeFile: WorkspaceFile;
  setActiveFileId: (id: string) => void;
  updateFileContent: (id: string, content: string) => void;
  createFile: (
    path: string,
    initialContent?: string,
    options?: { activate?: boolean }
  ) => WorkspaceFile;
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

  agentExecutionTurns: AgentExecutionTurn[];
  addAgentExecutionTurn: (turn: AgentExecutionTurn) => void;
  updateAgentExecutionTurn: (
    turnId: string,
    updater: (turn: AgentExecutionTurn) => AgentExecutionTurn
  ) => void;
  clearAgentExecutionTurns: () => void;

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

  linkedDriveFiles: Record<string, LinkedDriveFileMeta>;
  setLinkedDriveFiles: React.Dispatch<
    React.SetStateAction<Record<string, LinkedDriveFileMeta>>
  >;
  mountedDriveDirectories: MountedDriveDirectory[];
  setMountedDriveDirectories: React.Dispatch<React.SetStateAction<MountedDriveDirectory[]>>;
  lastDriveAutoSync: LastDriveAutoSyncInfo | null;
  setLastDriveAutoSync: React.Dispatch<React.SetStateAction<LastDriveAutoSyncInfo | null>>;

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
  const [bootstrap] = useState(() => loadInitialProjectBootstrap());

  const [projects, setProjects] = useState<ProjectMetadata[]>(bootstrap.registry.projects);
  const [activeProjectId, setActiveProjectId] = useState<string>(
    bootstrap.registry.activeProjectId
  );

  const activeProject = useMemo(
    () => projects.find((p) => p.id === activeProjectId) || projects[0],
    [projects, activeProjectId]
  );

  const [activePillar, setActivePillar] = useState<PillarId>('workspace');
  const [files, setFiles] = useState<WorkspaceFile[]>(bootstrap.env.files);
  const [activeFileId, setActiveFileId] = useState<string>(bootstrap.env.activeFileId);
  const [checkpoints, setCheckpoints] = useState<Checkpoint[]>(bootstrap.env.checkpoints);
  const [skills, setSkills] = useState<AgentSkill[]>(bootstrap.env.skills);
  const [mcpServers, setMcpServers] = useState<McpServerConfig[]>(bootstrap.env.mcpServers);
  const [threads, setThreads] = useState<ChatThread[]>(bootstrap.env.threads);
  const [activeThreadId, setActiveThreadId] = useState<string>(bootstrap.env.activeThreadId);
  const [videoJobs, setVideoJobs] = useState<VideoGenerationJob[]>([]);
  const [timelineClips, setTimelineClips] = useState<VideoTimelineClip[]>(DEFAULT_TIMELINE_CLIPS);
  const [promptSchema, setPromptSchema] = useState<PromptSchemaDraft>(bootstrap.env.promptSchema);
  const [workflowNodes, setWorkflowNodes] = useState<WorkflowNode[]>(bootstrap.env.workflowNodes);
  const [arenaRuns, setArenaRuns] = useState<ArenaRun[]>(bootstrap.env.arenaRuns);
  const [evalCases, setEvalCases] = useState<EvalCase[]>(bootstrap.env.evalCases);
  const [traces, setTraces] = useState<ExecutionTrace[]>(bootstrap.env.traces);
  const [agentExecutionTurns, setAgentExecutionTurns] = useState<AgentExecutionTurn[]>(
    bootstrap.env.agentExecutionTurns || []
  );
  const [quickAskModel, setQuickAskModel] = useState<GeminiTextModel>(bootstrap.env.quickAskModel);
  const [taskPlan, setTaskPlan] = useState<TaskPlan>(bootstrap.env.taskPlan);
  const [tokenBudgetConfig, setTokenBudgetConfig] = useState<TokenBudgetConfig>(
    bootstrap.env.tokenBudgetConfig
  );
  const [linkedDriveFiles, setLinkedDriveFiles] = useState<Record<string, LinkedDriveFileMeta>>(
    bootstrap.env.linkedDriveFiles
  );
  const [mountedDriveDirectories, setMountedDriveDirectories] = useState<MountedDriveDirectory[]>(
    bootstrap.env.mountedDriveDirectories
  );
  const [lastDriveAutoSync, setLastDriveAutoSync] = useState<LastDriveAutoSyncInfo | null>(
    bootstrap.env.lastDriveAutoSync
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

  // Build live snapshot of current active project's isolated environment
  const buildCurrentEnvSnapshot = useCallback((): ProjectEnvironmentSnapshot => {
    return {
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
      agentExecutionTurns: agentExecutionTurns.slice(-30),
      quickAskModel,
      taskPlan,
      tokenBudgetConfig,
      linkedDriveFiles,
      mountedDriveDirectories,
      lastDriveAutoSync,
    };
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
    agentExecutionTurns,
    quickAskModel,
    taskPlan,
    tokenBudgetConfig,
    linkedDriveFiles,
    mountedDriveDirectories,
    lastDriveAutoSync,
  ]);

  // Persist project registry immediately when projects or activeProjectId change
  useEffect(() => {
    saveProjectsRegistry({
      activeProjectId: activeProject.id,
      projects,
    });
  }, [projects, activeProject.id]);

  // Persist active project's isolated environment to its dedicated storage key (debounced 300ms)
  useEffect(() => {
    const targetId = activeProject.id;
    const timer = window.setTimeout(() => {
      saveProjectEnvironment(targetId, buildCurrentEnvSnapshot());
    }, 300);
    return () => window.clearTimeout(timer);
  }, [activeProject.id, buildCurrentEnvSnapshot]);

  const hydrateEnvSnapshot = useCallback((env: ProjectEnvironmentSnapshot) => {
    setFiles(env.files);
    setActiveFileId(env.activeFileId);
    setCheckpoints(env.checkpoints);
    setSkills(env.skills);
    setMcpServers(env.mcpServers);
    setThreads(env.threads);
    setActiveThreadId(env.activeThreadId);
    setPromptSchema(env.promptSchema);
    setWorkflowNodes(env.workflowNodes);
    setArenaRuns(env.arenaRuns);
    setEvalCases(env.evalCases);
    setTraces(env.traces);
    setAgentExecutionTurns(env.agentExecutionTurns || []);
    setQuickAskModel(env.quickAskModel);
    setTaskPlan(env.taskPlan);
    setTokenBudgetConfig(env.tokenBudgetConfig);
    setLinkedDriveFiles(env.linkedDriveFiles || {});
    setMountedDriveDirectories(env.mountedDriveDirectories || []);
    setLastDriveAutoSync(env.lastDriveAutoSync || null);
    setWorkspaceChatDraft('');
    setVideoJobs([]);
    setTimelineClips(DEFAULT_TIMELINE_CLIPS);
  }, []);

  const switchProject = useCallback(
    (targetProjectId: string) => {
      if (targetProjectId === activeProject.id) return;
      const targetMeta = projects.find((p) => p.id === targetProjectId);
      if (!targetMeta) return;

      // Flush outgoing project's isolated environment cleanly before loading incoming project
      const outgoingSnapshot = buildCurrentEnvSnapshot();
      saveProjectEnvironment(activeProject.id, outgoingSnapshot);

      const now = new Date().toISOString();
      const nextEnv = loadProjectEnvironment(targetMeta);
      setProjects((prev) =>
        prev.map((p) => (p.id === activeProject.id ? { ...p, updatedAt: now } : p))
      );
      setActiveProjectId(targetMeta.id);
      hydrateEnvSnapshot(nextEnv);
      pushToast(`Switched to isolated project "${targetMeta.name}"`, 'info');
    },
    [activeProject.id, projects, buildCurrentEnvSnapshot, hydrateEnvSnapshot, pushToast]
  );

  const createProject = useCallback(
    (input: CreateProjectInput): ProjectMetadata => {
      const now = new Date().toISOString();
      const newId = `proj-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const cleanName = input.name.trim() || `Project ${projects.length + 1}`;

      // Flush current active project first
      const currentSnapshot = buildCurrentEnvSnapshot();
      saveProjectEnvironment(activeProject.id, currentSnapshot);

      let resolvedTemplate: Exclude<ProjectTemplateId, 'clone'> = 'gemini-agent';
      let newEnv: ProjectEnvironmentSnapshot;

      if (input.template === 'clone') {
        resolvedTemplate = activeProject.template;
        newEnv = structuredClone(currentSnapshot);
        // Isolate Drive auto-sync & IDs on clone so clones don't collide
        newEnv.mountedDriveDirectories = newEnv.mountedDriveDirectories.map((m) => ({
          ...m,
          autoSync: false,
          syncStatus: 'idle',
        }));
        newEnv.lastDriveAutoSync = null;
      } else {
        resolvedTemplate = input.template;
        newEnv = buildProjectEnvironmentFromTemplate(resolvedTemplate, cleanName, newId);
      }

      const tplSpec =
        PROJECT_TEMPLATES.find((t) => t.id === resolvedTemplate) || PROJECT_TEMPLATES[0];

      const defaultEnvVars: ProjectEnvVar[] =
        input.envVars && input.envVars.length > 0
          ? input.envVars
          : input.template === 'clone'
          ? activeProject.envVars.map((v, idx) => ({
              ...v,
              id: `env-${Date.now()}-${idx}`,
            }))
          : tplSpec.defaultEnvVars.map((v, idx) => ({
              id: `env-${Date.now()}-${idx}`,
              key: v.key,
              value: v.value,
              isSecret: v.isSecret,
            }));

      const newMeta: ProjectMetadata = {
        id: newId,
        name: cleanName,
        description:
          input.description?.trim() ||
          (input.template === 'clone'
            ? `Isolated clone of ${activeProject.name}`
            : tplSpec.subtitle),
        template: resolvedTemplate,
        runtimeLabel: input.runtimeLabel?.trim() || tplSpec.runtimeLabel,
        accentColor: input.accentColor || tplSpec.defaultAccent,
        envVars: defaultEnvVars,
        collabRoomId: `proj-${newId.slice(-6)}`,
        createdAt: now,
        updatedAt: now,
      };

      saveProjectEnvironment(newId, newEnv);
      setProjects((prev) => [newMeta, ...prev]);
      setActiveProjectId(newId);
      hydrateEnvSnapshot(newEnv);
      pushToast(`Created isolated project "${cleanName}"`, 'success');
      return newMeta;
    },
    [
      projects.length,
      activeProject,
      buildCurrentEnvSnapshot,
      hydrateEnvSnapshot,
      pushToast,
    ]
  );

  const updateProjectMeta = useCallback(
    (
      projectId: string,
      patch: Partial<
        Pick<
          ProjectMetadata,
          'name' | 'description' | 'runtimeLabel' | 'accentColor' | 'envVars' | 'collabRoomId'
        >
      >
    ) => {
      const now = new Date().toISOString();
      setProjects((prev) =>
        prev.map((p) => (p.id === projectId ? { ...p, ...patch, updatedAt: now } : p))
      );
    },
    []
  );

  const duplicateProject = useCallback(
    (sourceProjectId: string, newName?: string): ProjectMetadata => {
      const sourceMeta = projects.find((p) => p.id === sourceProjectId) || activeProject;
      const sourceEnv =
        sourceMeta.id === activeProject.id
          ? buildCurrentEnvSnapshot()
          : loadProjectEnvironment(sourceMeta);

      saveProjectEnvironment(activeProject.id, buildCurrentEnvSnapshot());

      const now = new Date().toISOString();
      const newId = `proj-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const clonedEnv = structuredClone(sourceEnv);
      clonedEnv.mountedDriveDirectories = clonedEnv.mountedDriveDirectories.map((m) => ({
        ...m,
        autoSync: false,
        syncStatus: 'idle',
      }));
      clonedEnv.lastDriveAutoSync = null;

      const copyMeta: ProjectMetadata = {
        ...sourceMeta,
        id: newId,
        name: newName?.trim() || `${sourceMeta.name} Copy`,
        description: sourceMeta.description,
        envVars: sourceMeta.envVars.map((v, idx) => ({
          ...v,
          id: `env-${Date.now()}-${idx}`,
        })),
        collabRoomId: `proj-${newId.slice(-6)}`,
        createdAt: now,
        updatedAt: now,
      };

      saveProjectEnvironment(newId, clonedEnv);
      setProjects((prev) => [copyMeta, ...prev]);
      setActiveProjectId(newId);
      hydrateEnvSnapshot(clonedEnv);
      pushToast(`Cloned "${sourceMeta.name}" into isolated environment`, 'success');
      return copyMeta;
    },
    [projects, activeProject, buildCurrentEnvSnapshot, hydrateEnvSnapshot, pushToast]
  );

  const deleteProject = useCallback(
    (projectId: string) => {
      if (projects.length <= 1) {
        pushToast('At least one project environment must remain.', 'error');
        return;
      }
      const target = projects.find((p) => p.id === projectId);
      if (!target) return;

      const remaining = projects.filter((p) => p.id !== projectId);
      deleteProjectEnvironment(projectId);

      if (projectId === activeProject.id && remaining[0]) {
        const nextEnv = loadProjectEnvironment(remaining[0]);
        setActiveProjectId(remaining[0].id);
        hydrateEnvSnapshot(nextEnv);
      }
      setProjects(remaining);
      pushToast(`Deleted isolated project "${target.name}"`, 'info');
    },
    [projects, activeProject.id, hydrateEnvSnapshot, pushToast]
  );

  const projectStatsById = useMemo(() => {
    const stats: Record<string, ProjectEnvironmentStats> = {};
    for (const proj of projects) {
      if (proj.id === activeProject.id) {
        stats[proj.id] = {
          fileCount: files.length,
          checkpointCount: checkpoints.length,
          mountedDriveCount: mountedDriveDirectories.length,
          threadCount: threads.length,
        };
      } else {
        stats[proj.id] = readProjectStats(proj.id);
      }
    }
    return stats;
  }, [
    projects,
    activeProject.id,
    files.length,
    checkpoints.length,
    mountedDriveDirectories.length,
    threads.length,
  ]);

  const activeFile = files.find((f) => f.id === activeFileId) || files[0];
  const activeThread = threads.find((t) => t.id === activeThreadId) || threads[0];

  const updateFileContent = useCallback((id: string, content: string) => {
    const updatedAt = new Date().toISOString();
    setFiles((prev) => prev.map((f) => (f.id === id ? { ...f, content, updatedAt } : f)));
  }, []);

  const createFile = useCallback(
    (filePath: string, initialContent = '', options?: { activate?: boolean }) => {
      const cleanPath = filePath.trim().replace(/^\/+/, '') || `untitled-${Date.now()}.ts`;
      const newFile: WorkspaceFile = {
        id: `file-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        path: cleanPath,
        language: detectLanguageFromPath(cleanPath),
        content: initialContent,
        updatedAt: new Date().toISOString(),
      };
      setFiles((prev) => [...prev, newFile]);
      if (options?.activate !== false) {
        setActiveFileId(newFile.id);
      }
      return newFile;
    },
    []
  );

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

  const addAgentExecutionTurn = useCallback((turn: AgentExecutionTurn) => {
    setAgentExecutionTurns((prev) => [...prev.slice(-29), turn]);
  }, []);

  const updateAgentExecutionTurn = useCallback(
    (turnId: string, updater: (turn: AgentExecutionTurn) => AgentExecutionTurn) => {
      setAgentExecutionTurns((prev) =>
        prev.map((turn) => (turn.id === turnId ? updater(turn) : turn))
      );
    },
    []
  );

  const clearAgentExecutionTurns = useCallback(() => {
    setAgentExecutionTurns([]);
  }, []);

  const exportPlatformSnapshot = useCallback(() => {
    return JSON.stringify(
      {
        exportedAt: new Date().toISOString(),
        project: {
          id: activeProject.id,
          name: activeProject.name,
          template: activeProject.template,
          runtimeLabel: activeProject.runtimeLabel,
          envVars: activeProject.envVars.map((v) => ({
            key: v.key,
            value: v.isSecret ? '••••••••' : v.value,
          })),
        },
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
  }, [activeProject, files, checkpoints, skills, mcpServers, promptSchema, workflowNodes, evalCases, traces]);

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
    const freshEnv = buildProjectEnvironmentFromTemplate(
      activeProject.template,
      activeProject.name,
      activeProject.id
    );
    saveProjectEnvironment(activeProject.id, freshEnv);
    hydrateEnvSnapshot(freshEnv);
    pushToast(`Reset isolated environment for "${activeProject.name}"`, 'info');
  }, [activeProject.template, activeProject.name, activeProject.id, hydrateEnvSnapshot, pushToast]);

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
        projects,
        activeProject,
        projectStatsById,
        switchProject,
        createProject,
        updateProjectMeta,
        duplicateProject,
        deleteProject,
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
        agentExecutionTurns,
        addAgentExecutionTurn,
        updateAgentExecutionTurn,
        clearAgentExecutionTurns,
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
        linkedDriveFiles,
        setLinkedDriveFiles,
        mountedDriveDirectories,
        setMountedDriveDirectories,
        lastDriveAutoSync,
        setLastDriveAutoSync,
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
