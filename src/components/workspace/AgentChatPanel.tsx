import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  FileCode2,
  FileInput,
  FlaskConical,
  GitCommit,
  GitFork,
  History,
  Loader2,
  Plus,
  RotateCcw,
  Send,
  SlidersHorizontal,
  Trash2,
  Wrench,
} from 'lucide-react';
import { usePlatform } from '../../store/PlatformContext';
import { ROLE_PRESETS } from '../../data/defaults';
import {
  AgentExecutionStepNode,
  AgentExecutionTurn,
  ChatMessage,
  GeminiTextModel,
  TEXT_MODELS,
  WorkspaceTestCaseResult,
  WorkspaceTestSuite,
} from '../../types';
import { parseMarkdownCodeBlocks } from '../../lib/diff';
import { AutoTestGeneratorPanel, TestGenSourceCandidate } from './AutoTestGeneratorPanel';

export interface QueuedTaskRun {
  runId: string;
  stepId: string;
  title: string;
  prompt: string;
  targetFilePath?: string;
}

interface AgentChatPanelProps {
  onOpenHistory?: (checkpointId?: string) => void;
  onOpenCommitModal?: () => void;
  onOpenGraph?: (turnId?: string) => void;
  queuedTask?: QueuedTaskRun | null;
  queuedChatPrompt?: { nonce: number; prompt: string } | null;
  onTaskSettled?: (stepId: string, outcome: 'completed' | 'blocked', note: string) => void;
  sourceCandidates?: TestGenSourceCandidate[];
  testSuites?: WorkspaceTestSuite[];
  runningTests?: boolean;
  onRunTestSuites?: (
    targetSuitePaths?: string[],
    overrideFiles?: Array<{ path: string; content: string; language?: string }>
  ) => Promise<void> | void;
  onOpenFileInEditor?: (filePath: string) => void;
  onOpenTestsTab?: () => void;
  onFixTestFailure?: (suite: WorkspaceTestSuite, testCase: WorkspaceTestCaseResult) => void;
}

interface AppliedEditRecord {
  checkpointId: string;
  shortHash: string;
  filePath: string;
  reverted?: boolean;
}

export function AgentChatPanel({
  onOpenHistory,
  onOpenCommitModal,
  onOpenGraph,
  queuedTask,
  queuedChatPrompt,
  onTaskSettled,
  sourceCandidates = [],
  testSuites = [],
  runningTests = false,
  onRunTestSuites,
  onOpenFileInEditor,
  onOpenTestsTab,
  onFixTestFailure,
}: AgentChatPanelProps) {
  const {
    activeProject,
    files,
    activeFile,
    updateFileContent,
    createFile,
    checkpoints,
    createCheckpoint,
    restoreFileFromCheckpoint,
    skills,
    threads,
    activeThread,
    setActiveThreadId,
    createThread,
    deleteThread,
    updateThread,
    recordTrace,
    agentExecutionTurns,
    addAgentExecutionTurn,
    updateAgentExecutionTurn,
    pushToast,
    setManagedAgentActivity,
    workspaceChatDraft: input,
    setWorkspaceChatDraft: setInput,
    workspaceAttachFile: attachActiveFile,
    setWorkspaceAttachFile: setAttachActiveFile,
  } = usePlatform();

  const [showRoleEditor, setShowRoleEditor] = useState(false);
  const [showTestGenPanel, setShowTestGenPanel] = useState(false);
  const [isStreaming, setIsStreaming] = useState(false);
  const [activeTaskTitle, setActiveTaskTitle] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [appliedEdits, setAppliedEdits] = useState<Record<string, AppliedEditRecord>>({});
  const [expandedThoughts, setExpandedThoughts] = useState<Record<string, boolean>>({});
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const lastHandledRunIdRef = useRef<string | null>(null);
  const lastHandledPromptNonceRef = useRef<number | null>(null);

  const modifiedSourceCount = sourceCandidates.filter((c) => c.isModified).length;

  const handleSaveGeneratedSuites = (
    suites: Array<{ testPath: string; testCode: string; sourcePath: string }>
  ): Array<{ path: string; content: string; language?: string }> => {
    if (suites.length > 0) {
      createCheckpoint(
        `agent(tests): snapshot before writing ${suites.length} unit test suite${
          suites.length === 1 ? '' : 's'
        }`,
        'agent'
      );
    }

    const byPath = new Map<string, { path: string; content: string; language?: string }>(
      files.map((f) => [f.path, { path: f.path, content: f.content, language: f.language }])
    );

    for (const s of suites) {
      const existing = files.find((f) => f.path === s.testPath);
      if (existing) {
        updateFileContent(existing.id, s.testCode);
        byPath.set(s.testPath, {
          path: s.testPath,
          content: s.testCode,
          language: existing.language,
        });
      } else {
        const created = createFile(s.testPath, s.testCode, { activate: false });
        byPath.set(s.testPath, {
          path: created.path,
          content: s.testCode,
          language: created.language,
        });
      }
    }

    return Array.from(byPath.values());
  };

  const latestCheckpoint = checkpoints[0];
  const isActiveFileModified =
    Boolean(latestCheckpoint) &&
    activeFile.path in latestCheckpoint.files &&
    latestCheckpoint.files[activeFile.path] !== activeFile.content;

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [activeThread.messages, isStreaming]);

  const handleRoleChange = (presetId: string) => {
    const preset = ROLE_PRESETS.find((r) => r.id === presetId);
    if (!preset) return;
    updateThread(activeThread.id, (t) => ({
      ...t,
      rolePresetId: preset.id,
      customSystemInstruction: preset.systemInstruction,
      model: preset.defaultModel,
    }));
  };

  const handleModelChange = (model: GeminiTextModel) => {
    updateThread(activeThread.id, (t) => ({ ...t, model }));
  };

  const handleCopyCode = async (key: string, code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 1600);
    } catch {
      pushToast('Clipboard copy failed', 'error');
    }
  };

  const handleApplyToFile = (blockKey: string, code: string, executionTurnId?: string) => {
    // Capture a pre-apply snapshot so the user can revert directly from the agent session
    const cp = createCheckpoint(
      `agent(pre-apply): snapshot before editing ${activeFile.path}`,
      'agent'
    );
    updateFileContent(activeFile.id, code);
    setAppliedEdits((prev) => ({
      ...prev,
      [blockKey]: {
        checkpointId: cp.id,
        shortHash: cp.shortHash || cp.id.slice(-7),
        filePath: activeFile.path,
        reverted: false,
      },
    }));
    if (executionTurnId) {
      updateAgentExecutionTurn(executionTurnId, (turn) => ({
        ...turn,
        nodes: [
          ...turn.nodes,
          {
            id: `action-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            hopIndex: Math.max(0, ...turn.nodes.map((n) => n.hopIndex)),
            kind: 'workspace_action',
            title: 'Applied to File',
            status: 'completed',
            summary: `Updated ${activeFile.path} (snapshot ${cp.shortHash || cp.id.slice(-7)})`,
            filePath: activeFile.path,
            model: turn.model,
            timestamp: new Date().toISOString(),
          },
        ],
      }));
    }
    pushToast(
      `Applied code to ${activeFile.path} (snapshot ${cp.shortHash || cp.id.slice(-7)} saved)`,
      'success'
    );
  };

  const handleRevertAppliedBlock = (blockKey: string) => {
    const record = appliedEdits[blockKey];
    if (!record) return;
    restoreFileFromCheckpoint(record.checkpointId, record.filePath);
    setAppliedEdits((prev) => ({
      ...prev,
      [blockKey]: { ...record, reverted: true },
    }));
  };

  const handleSend = async (overridePrompt?: string, taskRun?: QueuedTaskRun) => {
    const promptText = (overridePrompt ?? input).trim();
    if (!promptText || isStreaming) return;

    const effectiveFile =
      (taskRun?.targetFilePath ? files.find((f) => f.path === taskRun.targetFilePath) : undefined) ||
      activeFile;
    const shouldAttachFile = attachActiveFile || Boolean(taskRun?.targetFilePath);

    const turnId = `turn-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const turnNumber = agentExecutionTurns.length + 1;
    const nowIso = new Date().toISOString();

    const userMsg: ChatMessage = {
      id: `msg-u-${Date.now()}`,
      role: 'user',
      text: promptText,
      attachedFilePath: shouldAttachFile ? effectiveFile.path : undefined,
      timestamp: nowIso,
    };

    const assistantId = `msg-a-${Date.now() + 1}`;
    const placeholderAssistant: ChatMessage = {
      id: assistantId,
      role: 'assistant',
      text: '',
      thoughtSummary: '',
      model: activeThread.model,
      timestamp: nowIso,
      executionTurnId: turnId,
      toolCallCount: 0,
    };

    const initialTurn: AgentExecutionTurn = {
      id: turnId,
      threadId: activeThread.id,
      turnNumber,
      prompt: promptText,
      attachedFilePath: shouldAttachFile ? effectiveFile.path : undefined,
      model: activeThread.model,
      previousInteractionId: activeThread.previousInteractionId,
      source: taskRun ? 'task' : 'chat',
      status: 'running',
      startedAt: nowIso,
      nodes: [
        {
          id: `${turnId}-prompt`,
          hopIndex: 0,
          kind: 'user_prompt',
          title: 'User Prompt',
          status: 'completed',
          summary: promptText.slice(0, 140),
          detail: promptText,
          filePath: shouldAttachFile ? effectiveFile.path : undefined,
          model: activeThread.model,
          timestamp: nowIso,
        },
      ],
    };
    addAgentExecutionTurn(initialTurn);

    const nextTitle =
      activeThread.messages.length === 0
        ? promptText.slice(0, 38) + (promptText.length > 38 ? '...' : '')
        : activeThread.title;

    updateThread(activeThread.id, (t) => ({
      ...t,
      title: nextTitle,
      messages: [...t.messages, userMsg, placeholderAssistant],
      updatedAt: nowIso,
    }));

    if (!overridePrompt) setInput('');
    setIsStreaming(true);
    if (taskRun) {
      setActiveTaskTitle(taskRun.title);
    }
    setManagedAgentActivity(
      'connecting',
      taskRun
        ? `Dispatching task step: ${taskRun.title}`
        : `Opening stream to ${activeThread.model}...`
    );

    const startedAt = Date.now();
    let streamedText = '';
    let streamedThought = '';
    let toolCallCount = 0;
    const thoughtByHop: Record<number, string> = {};
    const textByHop: Record<number, string> = {};
    let taskSettled = false;

    const upsertTurnNode = (node: AgentExecutionStepNode) => {
      updateAgentExecutionTurn(turnId, (turn) => {
        const exists = turn.nodes.some((n) => n.id === node.id);
        return {
          ...turn,
          nodes: exists
            ? turn.nodes.map((n) => (n.id === node.id ? { ...n, ...node } : n))
            : [...turn.nodes, node],
        };
      });
    };

    const completeRunningReasoningInHop = (hopIdx: number) => {
      const targetId = `${turnId}-reasoning-${hopIdx}`;
      updateAgentExecutionTurn(turnId, (turn) => ({
        ...turn,
        nodes: turn.nodes.map((n) =>
          n.id === targetId && n.status === 'running' ? { ...n, status: 'completed' } : n
        ),
      }));
    };

    const summarizeForTask = (raw: string) => {
      const cleaned = raw
        .replace(/```[\s\S]*?```/g, '[code block]')
        .replace(/\s+/g, ' ')
        .trim();
      return cleaned.slice(0, 180) || 'Agent completed sub-task.';
    };

    try {
      const response = await fetch('/api/chat/stream', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: activeThread.model,
          input: promptText,
          systemInstruction: activeThread.customSystemInstruction,
          previousInteractionId: activeThread.previousInteractionId,
          fileContext: shouldAttachFile
            ? { path: effectiveFile.path, content: effectiveFile.content }
            : undefined,
          enabledSkills: skills.filter((s) => s.enabled).map((s) => s.name),
          workspaceFiles: files.map((f) => ({
            path: f.path,
            content: f.content,
            language: f.language,
          })),
          project: {
            id: activeProject.id,
            name: activeProject.name,
            runtimeLabel: activeProject.runtimeLabel,
            template: activeProject.template,
            envVars: activeProject.envVars,
          },
          enableTools: true,
        }),
      });

      if (!response.ok || !response.body) {
        const errBody = await response.text();
        throw new Error(errBody || `Chat request failed with status ${response.status}`);
      }

      setManagedAgentActivity(
        'thinking',
        taskRun ? `Reasoning on step: ${taskRun.title}` : `${activeThread.model} reasoning...`
      );

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const parts = buffer.split('\n\n');
        buffer = parts.pop() || '';

        for (const chunk of parts) {
          const line = chunk.trim();
          if (!line.startsWith('data:')) continue;
          const jsonStr = line.slice(5).trim();
          if (!jsonStr) continue;

          let evt: any;
          try {
            evt = JSON.parse(jsonStr);
          } catch {
            continue;
          }

          const hopIdx = typeof evt.hopIndex === 'number' ? evt.hopIndex : 0;

          if (evt.type === 'interaction-id' && typeof evt.interactionId === 'string') {
            updateAgentExecutionTurn(turnId, (turn) => ({
              ...turn,
              interactionId: evt.interactionId,
            }));
          } else if (evt.type === 'thought' && typeof evt.text === 'string') {
            if (streamedThought.length === 0) {
              setManagedAgentActivity('thinking', `${activeThread.model} thinking...`);
            }
            streamedThought += evt.text;
            thoughtByHop[hopIdx] = (thoughtByHop[hopIdx] || '') + evt.text;
            const currentHopThought = thoughtByHop[hopIdx];

            upsertTurnNode({
              id: `${turnId}-reasoning-${hopIdx}`,
              hopIndex: hopIdx,
              kind: 'reasoning',
              title: hopIdx > 0 ? `Reasoning (Hop ${hopIdx + 1})` : 'Reasoning',
              status: 'running',
              summary: currentHopThought.trim().slice(0, 140),
              detail: currentHopThought,
              model: activeThread.model,
              timestamp: new Date().toISOString(),
            });

            updateThread(activeThread.id, (t) => ({
              ...t,
              messages: t.messages.map((m) =>
                m.id === assistantId ? { ...m, thoughtSummary: streamedThought } : m
              ),
            }));
          } else if (evt.type === 'tool-call' && typeof evt.name === 'string') {
            completeRunningReasoningInHop(hopIdx);
            toolCallCount += 1;
            setManagedAgentActivity('active', `Running tool: ${evt.name}`);

            const argsObj =
              evt.args && typeof evt.args === 'object'
                ? (evt.args as Record<string, unknown>)
                : {};
            const argSummary =
              typeof argsObj.path === 'string'
                ? argsObj.path
                : typeof argsObj.command === 'string'
                ? argsObj.command
                : typeof argsObj.query === 'string'
                ? `query: ${argsObj.query}`
                : Object.keys(argsObj).length > 0
                ? JSON.stringify(argsObj)
                : 'Inspecting active workspace';

            upsertTurnNode({
              id: `${turnId}-tool-${evt.callId || toolCallCount}`,
              hopIndex: hopIdx,
              kind: 'tool_call',
              title: evt.name,
              status: 'running',
              toolName: evt.name,
              toolArgs: argsObj,
              filePath: typeof evt.filePath === 'string' ? evt.filePath : undefined,
              summary: argSummary,
              model: activeThread.model,
              timestamp: new Date().toISOString(),
            });

            updateThread(activeThread.id, (t) => ({
              ...t,
              messages: t.messages.map((m) =>
                m.id === assistantId ? { ...m, toolCallCount } : m
              ),
            }));
          } else if (evt.type === 'tool-result' && typeof evt.name === 'string') {
            const previewStr =
              typeof evt.resultPreview === 'string' ? evt.resultPreview : 'Completed';
            const firstLine = previewStr.split('\n')[0] || previewStr;

            upsertTurnNode({
              id: `${turnId}-tool-${evt.callId || toolCallCount}`,
              hopIndex: hopIdx,
              kind: 'tool_call',
              title: evt.name,
              status: evt.isError ? 'error' : 'completed',
              toolName: evt.name,
              isToolError: Boolean(evt.isError),
              toolResult: previewStr,
              durationMs: typeof evt.durationMs === 'number' ? evt.durationMs : undefined,
              filePath: typeof evt.filePath === 'string' ? evt.filePath : undefined,
              summary: firstLine,
              model: activeThread.model,
              timestamp: new Date().toISOString(),
            });
            setManagedAgentActivity('thinking', `Synthesizing ${evt.name} output...`);
          } else if (evt.type === 'delta' && typeof evt.text === 'string') {
            completeRunningReasoningInHop(hopIdx);
            if (streamedText.length === 0) {
              setManagedAgentActivity(
                'active',
                taskRun
                  ? `Streaming solution for: ${taskRun.title}`
                  : `Streaming from ${activeThread.model}...`
              );
            }
            streamedText += evt.text;
            textByHop[hopIdx] = (textByHop[hopIdx] || '') + evt.text;
            const currentHopText = textByHop[hopIdx];

            upsertTurnNode({
              id: `${turnId}-output-${hopIdx}`,
              hopIndex: hopIdx,
              kind: 'model_output',
              title: 'Model Response',
              status: 'running',
              summary: currentHopText.replace(/\s+/g, ' ').trim().slice(0, 140),
              detail: currentHopText,
              model: activeThread.model,
              timestamp: new Date().toISOString(),
            });

            updateThread(activeThread.id, (t) => ({
              ...t,
              messages: t.messages.map((m) =>
                m.id === assistantId ? { ...m, text: streamedText } : m
              ),
            }));
          } else if (evt.type === 'done') {
            const latencyMs =
              typeof evt.latencyMs === 'number' ? evt.latencyMs : Date.now() - startedAt;

            updateAgentExecutionTurn(turnId, (turn) => {
              const hasOutputNode = turn.nodes.some((n) => n.kind === 'model_output');
              const finalizedNodes = turn.nodes.map((n) =>
                n.status === 'running'
                  ? {
                      ...n,
                      status: 'completed' as const,
                      durationMs:
                        n.kind === 'model_output' && typeof n.durationMs !== 'number'
                          ? latencyMs
                          : n.durationMs,
                      tokens:
                        n.kind === 'model_output' && typeof evt.totalTokens === 'number'
                          ? evt.totalTokens
                          : n.tokens,
                    }
                  : n
              );
              if (!hasOutputNode && streamedText) {
                finalizedNodes.push({
                  id: `${turnId}-output-final`,
                  hopIndex: Math.max(0, ...finalizedNodes.map((n) => n.hopIndex)),
                  kind: 'model_output',
                  title: 'Model Response',
                  status: 'completed',
                  summary: streamedText.replace(/\s+/g, ' ').trim().slice(0, 140),
                  detail: streamedText,
                  model: activeThread.model,
                  durationMs: latencyMs,
                  tokens: evt.totalTokens,
                  timestamp: new Date().toISOString(),
                });
              }
              return {
                ...turn,
                interactionId: evt.interactionId || turn.interactionId,
                status: 'completed',
                finishedAt: new Date().toISOString(),
                latencyMs,
                totalTokens: evt.totalTokens,
                nodes: finalizedNodes,
              };
            });

            updateThread(activeThread.id, (t) => ({
              ...t,
              previousInteractionId: evt.interactionId || t.previousInteractionId,
              messages: t.messages.map((m) =>
                m.id === assistantId
                  ? {
                      ...m,
                      text: streamedText,
                      thoughtSummary: streamedThought || undefined,
                      latencyMs,
                      totalTokens: evt.totalTokens,
                      toolCallCount,
                    }
                  : m
              ),
              updatedAt: new Date().toISOString(),
            }));

            recordTrace({
              pillar: 'workspace',
              action: taskRun
                ? `Task Step: ${taskRun.title}`
                : `Chat (${ROLE_PRESETS.find((r) => r.id === activeThread.rolePresetId)?.name || 'Custom'})`,
              model: activeThread.model,
              interactionId: evt.interactionId,
              latencyMs,
              totalTokens: evt.totalTokens,
              status: 'ok',
              requestSummary: promptText.slice(0, 180),
              responseSummary: streamedText.slice(0, 240),
              steps: Array.isArray(evt.steps) ? evt.steps : [],
            });

            if (taskRun && !taskSettled) {
              taskSettled = true;
              onTaskSettled?.(taskRun.stepId, 'completed', summarizeForTask(streamedText));
            }
          } else if (evt.type === 'error') {
            throw new Error(evt.message || 'Streaming error');
          }
        }
      }

      if (taskRun && !taskSettled) {
        taskSettled = true;
        onTaskSettled?.(taskRun.stepId, 'completed', summarizeForTask(streamedText));
      }
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'Failed to reach Gemini API.';
      updateAgentExecutionTurn(turnId, (turn) => ({
        ...turn,
        status: 'error',
        finishedAt: new Date().toISOString(),
        latencyMs: Date.now() - startedAt,
        nodes: [
          ...turn.nodes.map((n) =>
            n.status === 'running' ? { ...n, status: 'error' as const } : n
          ),
          {
            id: `${turnId}-error`,
            hopIndex: Math.max(0, ...turn.nodes.map((n) => n.hopIndex)),
            kind: 'error',
            title: 'Execution Error',
            status: 'error',
            summary: errMsg.slice(0, 140),
            detail: errMsg,
            model: activeThread.model,
            timestamp: new Date().toISOString(),
          },
        ],
      }));
      updateThread(activeThread.id, (t) => ({
        ...t,
        messages: t.messages.map((m) =>
          m.id === assistantId ? { ...m, error: errMsg, latencyMs: Date.now() - startedAt } : m
        ),
      }));
      recordTrace({
        pillar: 'workspace',
        action: taskRun ? `Task Step: ${taskRun.title}` : 'Chat Stream',
        model: activeThread.model,
        latencyMs: Date.now() - startedAt,
        status: 'error',
        requestSummary: promptText.slice(0, 180),
        responseSummary: '',
        error: errMsg,
      });
      if (taskRun && !taskSettled) {
        taskSettled = true;
        onTaskSettled?.(taskRun.stepId, 'blocked', errMsg.slice(0, 180));
      }
    } finally {
      setIsStreaming(false);
      setActiveTaskTitle(null);
      setManagedAgentActivity('idle');
    }
  };

  useEffect(() => {
    if (!queuedTask || isStreaming) return;
    if (lastHandledRunIdRef.current === queuedTask.runId) return;
    lastHandledRunIdRef.current = queuedTask.runId;
    void handleSend(queuedTask.prompt, queuedTask);
  }, [queuedTask, isStreaming]);

  useEffect(() => {
    if (!queuedChatPrompt || isStreaming) return;
    if (lastHandledPromptNonceRef.current === queuedChatPrompt.nonce) return;
    lastHandledPromptNonceRef.current = queuedChatPrompt.nonce;
    void handleSend(queuedChatPrompt.prompt);
  }, [queuedChatPrompt, isStreaming]);

  const starterPrompts = [
    `Review ${activeFile.path} for modern @google/genai best practices`,
    'Migrate src/legacy-migration.ts to Interactions API',
    'Explain how to chain multi-turn video edits with gemini-omni-1.2-flash',
  ];

  return (
    <aside className="flex h-full flex-col bg-[#12151B] border-l border-[#242A35]">
      {/* Header */}
      <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-[#242A35]">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-[#F1F5F9] truncate">Gemini Coding Agent</h2>
          <p className="text-xs text-[#64748B] truncate">
            Multi-turn Interactions · {activeThread.messages.length} messages
          </p>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => setShowTestGenPanel((v) => !v)}
            title={
              modifiedSourceCount > 0
                ? `Auto-generate unit tests (${modifiedSourceCount} modified source file${
                    modifiedSourceCount === 1 ? '' : 's'
                  })`
                : 'Open automated unit test generator'
            }
            className={`relative p-1.5 rounded-md transition-colors cursor-pointer ${
              showTestGenPanel
                ? 'bg-[#3B82F6]/20 text-[#60A5FA]'
                : modifiedSourceCount > 0
                ? 'text-[#60A5FA] hover:bg-[#181C24]'
                : 'text-[#94A3B8] hover:text-[#F1F5F9] hover:bg-[#181C24]'
            }`}
          >
            <FlaskConical className="w-4 h-4" />
            {modifiedSourceCount > 0 && (
              <span className="absolute -top-0.5 -right-0.5 min-w-[14px] h-[14px] px-0.5 rounded-full bg-[#3B82F6] text-[9px] font-mono font-semibold text-white flex items-center justify-center tabular-nums">
                {modifiedSourceCount}
              </span>
            )}
          </button>
          {onOpenCommitModal && (
            <button
              type="button"
              onClick={onOpenCommitModal}
              title="Stage files and create a conventional Git commit"
              className="p-1.5 rounded-md text-[#94A3B8] hover:text-[#F1F5F9] hover:bg-[#181C24] transition-colors cursor-pointer"
            >
              <GitCommit className="w-4 h-4" />
            </button>
          )}
          {onOpenGraph && (
            <button
              type="button"
              onClick={() => onOpenGraph()}
              title="Open step-by-step Execution Graph"
              className="p-1.5 rounded-md text-[#94A3B8] hover:text-[#F1F5F9] hover:bg-[#181C24] transition-colors cursor-pointer"
            >
              <GitFork className="w-4 h-4" />
            </button>
          )}
          {onOpenHistory && (
            <button
              type="button"
              onClick={() => onOpenHistory()}
              title="Browse Git commit history and previous file states"
              className="p-1.5 rounded-md text-[#94A3B8] hover:text-[#F1F5F9] hover:bg-[#181C24] transition-colors cursor-pointer"
            >
              <History className="w-4 h-4" />
            </button>
          )}
          <button
            type="button"
            onClick={() => createThread()}
            title="New conversation thread"
            className="p-1.5 rounded-md text-[#94A3B8] hover:text-[#F1F5F9] hover:bg-[#181C24] transition-colors cursor-pointer"
          >
            <Plus className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => setShowRoleEditor((v) => !v)}
            title="Configure role and system instruction"
            className={`p-1.5 rounded-md transition-colors cursor-pointer ${
              showRoleEditor
                ? 'bg-[#3B82F6]/20 text-[#60A5FA]'
                : 'text-[#94A3B8] hover:text-[#F1F5F9] hover:bg-[#181C24]'
            }`}
          >
            <SlidersHorizontal className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => deleteThread(activeThread.id)}
            title="Clear or delete thread"
            className="p-1.5 rounded-md text-[#94A3B8] hover:text-red-400 hover:bg-[#181C24] transition-colors cursor-pointer"
          >
            <Trash2 className="w-4 h-4" />
          </button>
        </div>
      </div>

      {showTestGenPanel ? (
        <AutoTestGeneratorPanel
          projectId={activeProject.id}
          projectName={activeProject.name}
          sourceCandidates={sourceCandidates}
          allFiles={files}
          activeModel={activeThread.model}
          activeThreadId={activeThread.id}
          testSuites={testSuites}
          runningTests={runningTests}
          onSaveGeneratedSuites={handleSaveGeneratedSuites}
          onRunTestSuites={(paths, overrideFiles) => onRunTestSuites?.(paths, overrideFiles)}
          onOpenFileInEditor={(path) => onOpenFileInEditor?.(path)}
          onOpenTestsTab={() => onOpenTestsTab?.()}
          onFixTestFailure={(suite, testCase) => onFixTestFailure?.(suite, testCase)}
          onRecordExecutionTurn={(turn) =>
            addAgentExecutionTurn({
              ...turn,
              turnNumber: agentExecutionTurns.length + 1,
            })
          }
          onRecordTrace={(summary, latencyMs, status, model, tokens) =>
            recordTrace({
              pillar: 'workspace',
              action: 'Auto Unit Test Generator',
              model: model as GeminiTextModel,
              latencyMs,
              totalTokens: tokens,
              status,
              requestSummary: summary.slice(0, 180),
              responseSummary: summary.slice(0, 240),
            })
          }
          onToast={pushToast}
          onClose={() => setShowTestGenPanel(false)}
        />
      ) : (
      <>

      {/* Controls: Thread + Model + Role */}
      <div className="px-4 py-2.5 space-y-2 border-b border-[#242A35] bg-[#0F1218]">
        {threads.length > 1 && (
          <div className="flex items-center gap-2">
            <label htmlFor="chat-thread-select" className="text-xs text-[#64748B] w-12 shrink-0">
              Thread
            </label>
            <select
              id="chat-thread-select"
              value={activeThread.id}
              onChange={(e) => setActiveThreadId(e.target.value)}
              className="flex-1 min-w-0 bg-[#181C24] border border-[#242A35] rounded-md px-2 py-1 text-xs text-[#F1F5F9] focus:outline-none focus:border-[#3B82F6]"
            >
              {threads.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.title}
                </option>
              ))}
            </select>
          </div>
        )}

        <div className="flex items-center gap-2">
          <label htmlFor="chat-role-select" className="text-xs text-[#64748B] w-12 shrink-0">
            Role
          </label>
          <select
            id="chat-role-select"
            value={activeThread.rolePresetId}
            onChange={(e) => handleRoleChange(e.target.value)}
            className="flex-1 min-w-0 bg-[#181C24] border border-[#242A35] rounded-md px-2 py-1 text-xs text-[#F1F5F9] focus:outline-none focus:border-[#3B82F6]"
          >
            {ROLE_PRESETS.map((preset) => (
              <option key={preset.id} value={preset.id}>
                {preset.name}
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-center gap-2">
          <label htmlFor="chat-model-select" className="text-xs text-[#64748B] w-12 shrink-0">
            Model
          </label>
          <select
            id="chat-model-select"
            value={activeThread.model}
            onChange={(e) => handleModelChange(e.target.value as GeminiTextModel)}
            className="flex-1 min-w-0 bg-[#181C24] border border-[#242A35] rounded-md px-2 py-1 text-xs font-mono text-[#F1F5F9] focus:outline-none focus:border-[#3B82F6]"
          >
            {TEXT_MODELS.map((m) => (
              <option key={m.id} value={m.id}>
                {m.id} ({m.tier})
              </option>
            ))}
          </select>
        </div>

        {showRoleEditor && (
          <div className="pt-1.5">
            <label className="block text-xs text-[#94A3B8] mb-1">
              System Instruction (applies to every turn)
            </label>
            <textarea
              rows={3}
              value={activeThread.customSystemInstruction}
              onChange={(e) =>
                updateThread(activeThread.id, (t) => ({
                  ...t,
                  rolePresetId: 'custom',
                  customSystemInstruction: e.target.value,
                }))
              }
              className="w-full bg-[#0B0D11] border border-[#242A35] rounded-md px-2.5 py-2 text-xs text-[#F1F5F9] leading-relaxed focus:outline-none focus:border-[#3B82F6] resize-y"
            />
          </div>
        )}
      </div>

      {/* Active Task Step Banner */}
      {activeTaskTitle && (
        <div className="px-4 py-2 border-b border-[#3B82F6]/40 bg-[#3B82F6]/10 flex items-center gap-2 text-xs text-[#93C5FD]">
          <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0 text-[#3B82F6]" />
          <span className="truncate">Executing plan step: {activeTaskTitle}</span>
        </div>
      )}

      {/* Scrollable Thread */}
      <div ref={scrollRef} className="flex-1 overflow-y-auto px-4 py-4 space-y-5">
        {activeThread.messages.length === 0 ? (
          <div className="py-6 space-y-4">
            <div>
              <p className="text-sm font-medium text-[#F1F5F9]">Start a coding session</p>
              <p className="text-xs text-[#94A3B8] mt-1 leading-relaxed">
                Ask questions, refactor active workspace files, or debug complex architecture. Turn
                history chains automatically via server-side interaction state.
              </p>
            </div>
            <div className="space-y-2">
              {starterPrompts.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  onClick={() => handleSend(prompt)}
                  className="w-full text-left px-3 py-2.5 rounded-md border border-[#242A35] bg-[#181C24]/70 hover:bg-[#181C24] hover:border-[#333C4B] text-xs text-[#E2E8F0] transition-colors cursor-pointer"
                >
                  {prompt}
                </button>
              ))}
            </div>
          </div>
        ) : (
          activeThread.messages.map((msg) => {
            const isUser = msg.role === 'user';
            const segments = parseMarkdownCodeBlocks(msg.text);
            const showThought = Boolean(expandedThoughts[msg.id]);

            return (
              <div key={msg.id} className="space-y-1.5">
                <div className="flex items-center justify-between gap-2 text-xs text-[#64748B]">
                  <span className="font-medium text-[#94A3B8]">
                    {isUser ? 'You' : msg.model || 'Gemini'}
                  </span>
                  <span className="font-mono tabular-nums">
                    {msg.attachedFilePath && `ctx: ${msg.attachedFilePath} · `}
                    {typeof msg.latencyMs === 'number' && `${msg.latencyMs}ms`}
                    {typeof msg.totalTokens === 'number' && ` · ${msg.totalTokens} tok`}
                  </span>
                </div>

                {msg.thoughtSummary && (
                  <div className="border border-[#242A35] rounded-md bg-[#0B0D11]/80">
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedThoughts((prev) => ({ ...prev, [msg.id]: !prev[msg.id] }))
                      }
                      className="w-full flex items-center gap-1.5 px-2.5 py-1.5 text-xs text-[#94A3B8] hover:text-[#F1F5F9] cursor-pointer"
                    >
                      {showThought ? (
                        <ChevronDown className="w-3.5 h-3.5" />
                      ) : (
                        <ChevronRight className="w-3.5 h-3.5" />
                      )}
                      <span>Reasoning summary</span>
                    </button>
                    {showThought && (
                      <div className="px-2.5 pb-2.5 text-xs text-[#94A3B8] whitespace-pre-wrap leading-relaxed border-t border-[#242A35] pt-2">
                        {msg.thoughtSummary}
                      </div>
                    )}
                  </div>
                )}

                {msg.error ? (
                  <div className="rounded-md border border-red-900/60 bg-red-950/30 px-3 py-2 text-xs text-red-300">
                    Error: {msg.error}
                  </div>
                ) : (
                  <div
                    className={`rounded-md px-3 py-2.5 text-[13px] leading-relaxed ${
                      isUser
                        ? 'bg-[#181C24] border border-[#242A35] text-[#F1F5F9]'
                        : 'bg-[#0B0D11] border border-[#242A35] text-[#E2E8F0]'
                    }`}
                  >
                    {msg.text === '' && !isUser && isStreaming ? (
                      <span className="inline-flex items-center gap-2 text-xs text-[#94A3B8]">
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-[#3B82F6]" />
                        Generating response...
                      </span>
                    ) : (
                      <div className="space-y-2.5">
                        {segments.map((seg, idx) =>
                          seg.type === 'code' ? (
                            <div
                              key={idx}
                              className="rounded-md border border-[#242A35] bg-[#12151B] overflow-hidden"
                            >
                              <div className="flex items-center justify-between px-2.5 py-1.5 border-b border-[#242A35] bg-[#181C24]/70">
                                <span className="text-[11px] font-mono text-[#94A3B8]">
                                  {seg.language || 'code'}
                                </span>
                                <div className="flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => handleCopyCode(`${msg.id}-${idx}`, seg.content)}
                                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] text-[#94A3B8] hover:text-[#F1F5F9] hover:bg-[#242A35] transition-colors cursor-pointer"
                                  >
                                    {copiedKey === `${msg.id}-${idx}` ? (
                                      <Check className="w-3 h-3 text-emerald-400" />
                                    ) : (
                                      <Copy className="w-3 h-3" />
                                    )}
                                    <span>
                                      {copiedKey === `${msg.id}-${idx}` ? 'Copied' : 'Copy'}
                                    </span>
                                  </button>
                                  {(() => {
                                    const blockKey = `${msg.id}-${idx}`;
                                    const applied = appliedEdits[blockKey];
                                    return (
                                      <>
                                        <button
                                          type="button"
                                          onClick={() =>
                                            handleApplyToFile(
                                              blockKey,
                                              seg.content,
                                              msg.executionTurnId
                                            )
                                          }
                                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] text-[#60A5FA] hover:bg-[#3B82F6]/15 transition-colors cursor-pointer"
                                        >
                                          <FileInput className="w-3 h-3" />
                                          <span>
                                            {applied && !applied.reverted ? 'Re-apply' : 'Apply to File'}
                                          </span>
                                        </button>
                                        {applied && !applied.reverted && (
                                          <button
                                            type="button"
                                            onClick={() => handleRevertAppliedBlock(blockKey)}
                                            title={`Revert ${applied.filePath} back to snapshot ${applied.shortHash}`}
                                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] text-amber-300 hover:bg-amber-950/50 transition-colors cursor-pointer"
                                          >
                                            <RotateCcw className="w-3 h-3" />
                                            <span>Revert</span>
                                          </button>
                                        )}
                                        {applied && onOpenHistory && (
                                          <button
                                            type="button"
                                            onClick={() => onOpenHistory(applied.checkpointId)}
                                            title={`Inspect snapshot ${applied.shortHash} in Git History`}
                                            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] font-mono text-[#94A3B8] hover:text-[#F1F5F9] hover:bg-[#242A35] transition-colors cursor-pointer"
                                          >
                                            <History className="w-3 h-3" />
                                            <span>{applied.shortHash}</span>
                                          </button>
                                        )}
                                      </>
                                    );
                                  })()}
                                </div>
                              </div>
                              <pre className="p-2.5 text-xs font-mono text-[#E2E8F0] overflow-x-auto leading-5">
                                <code>{seg.content}</code>
                              </pre>
                            </div>
                          ) : (
                            <p key={idx} className="whitespace-pre-wrap break-words">
                              {seg.content}
                            </p>
                          )
                        )}
                      </div>
                    )}
                  </div>
                )}

                {!isUser && msg.executionTurnId && onOpenGraph && (
                  <div className="flex items-center justify-between gap-2 pt-0.5 text-[11px] text-[#64748B]">
                    <span className="inline-flex items-center gap-1.5 font-mono tabular-nums">
                      {typeof msg.toolCallCount === 'number' && msg.toolCallCount > 0 && (
                        <span className="inline-flex items-center gap-1 text-amber-400/90">
                          <Wrench className="w-3 h-3" />
                          <span>
                            {msg.toolCallCount} tool call{msg.toolCallCount === 1 ? '' : 's'}
                          </span>
                        </span>
                      )}
                    </span>
                    <button
                      type="button"
                      onClick={() => onOpenGraph(msg.executionTurnId)}
                      className="inline-flex items-center gap-1 text-[#60A5FA] hover:underline cursor-pointer"
                    >
                      <GitFork className="w-3 h-3" />
                      <span>Inspect in Graph</span>
                    </button>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      {/* Modified Files Auto-Test Quick Strip */}
      {modifiedSourceCount > 0 && (
        <div className="px-3 py-1.5 border-t border-[#242A35] bg-[#141923] flex items-center justify-between gap-2 text-xs">
          <span className="text-[#94A3B8] truncate tabular-nums">
            <strong className="text-[#F1F5F9] font-medium">{modifiedSourceCount}</strong> modified
            source file{modifiedSourceCount === 1 ? '' : 's'} ready for unit tests
          </span>
          <button
            type="button"
            onClick={() => setShowTestGenPanel(true)}
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#3B82F6]/15 hover:bg-[#3B82F6]/25 border border-[#3B82F6]/35 text-[11px] font-medium text-[#60A5FA] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <FlaskConical className="w-3 h-3" />
            <span>Generate Tests</span>
          </button>
        </div>
      )}

      {/* Composer */}
      <div className="p-3 border-t border-[#242A35] bg-[#0F1218] space-y-2">
        <div className="flex items-center justify-between gap-2 text-xs">
          <button
            type="button"
            onClick={() => setAttachActiveFile((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-2 py-1 rounded text-xs transition-colors cursor-pointer min-w-0 ${
              attachActiveFile
                ? 'bg-[#3B82F6]/15 text-[#60A5FA]'
                : 'text-[#64748B] hover:text-[#94A3B8]'
            }`}
          >
            <FileCode2 className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate max-w-[165px]">
              {attachActiveFile ? `Context: ${activeFile.path}` : 'Attach active file'}
            </span>
          </button>
          <div className="flex items-center gap-2 shrink-0">
            {isActiveFileModified && latestCheckpoint && (
              <button
                type="button"
                onClick={() => restoreFileFromCheckpoint(latestCheckpoint.id, activeFile.path)}
                title={`Revert ${activeFile.path} to ${latestCheckpoint.shortHash || 'last commit'}`}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-amber-800/50 bg-amber-950/30 text-[11px] text-amber-300 hover:bg-amber-950/60 transition-colors cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Revert File</span>
              </button>
            )}
            <span className="text-[11px] font-mono text-[#64748B]">
              {activeThread.previousInteractionId ? 'State linked' : 'New turn'}
            </span>
          </div>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleSend();
          }}
          className="flex flex-col gap-2"
        >
          <textarea
            rows={3}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                handleSend();
              }
            }}
            placeholder="Ask the agent to review, refactor, or explain code... (Ctrl+Enter)"
            className="w-full rounded-md bg-[#0B0D11] border border-[#242A35] px-3 py-2 text-xs text-[#F1F5F9] placeholder-[#64748B] focus:outline-none focus:border-[#3B82F6] resize-none leading-relaxed"
          />
          <div className="flex items-center justify-between">
            <span className="text-[11px] text-[#64748B]">
              {skills.filter((s) => s.enabled).length} active skills
            </span>
            <button
              type="submit"
              disabled={isStreaming || !input.trim()}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md bg-[#3B82F6] hover:bg-[#2563EB] disabled:opacity-45 disabled:cursor-not-allowed text-xs font-medium text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {isStreaming ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Send className="w-3.5 h-3.5" />
              )}
              <span>{isStreaming ? 'Streaming...' : 'Send'}</span>
            </button>
          </div>
        </form>
      </div>
      </>
      )}
    </aside>
  );
}
