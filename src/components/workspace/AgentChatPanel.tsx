import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  FileCode2,
  FileInput,
  GitCommit,
  History,
  Loader2,
  Plus,
  RotateCcw,
  Send,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react';
import { usePlatform } from '../../store/PlatformContext';
import { ROLE_PRESETS } from '../../data/defaults';
import { ChatMessage, GeminiTextModel, TEXT_MODELS } from '../../types';
import { parseMarkdownCodeBlocks } from '../../lib/diff';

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
  queuedTask?: QueuedTaskRun | null;
  onTaskSettled?: (stepId: string, outcome: 'completed' | 'blocked', note: string) => void;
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
  queuedTask,
  onTaskSettled,
}: AgentChatPanelProps) {
  const {
    files,
    activeFile,
    updateFileContent,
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
    pushToast,
    setManagedAgentActivity,
    workspaceChatDraft: input,
    setWorkspaceChatDraft: setInput,
    workspaceAttachFile: attachActiveFile,
    setWorkspaceAttachFile: setAttachActiveFile,
  } = usePlatform();

  const [showRoleEditor, setShowRoleEditor] = useState(false);
  const [isStreaming, setIsStreaming] = useState(false);
  const [activeTaskTitle, setActiveTaskTitle] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [appliedEdits, setAppliedEdits] = useState<Record<string, AppliedEditRecord>>({});
  const [expandedThoughts, setExpandedThoughts] = useState<Record<string, boolean>>({});
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const lastHandledRunIdRef = useRef<string | null>(null);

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

  const handleApplyToFile = (blockKey: string, code: string) => {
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

    const userMsg: ChatMessage = {
      id: `msg-u-${Date.now()}`,
      role: 'user',
      text: promptText,
      attachedFilePath: shouldAttachFile ? effectiveFile.path : undefined,
      timestamp: new Date().toISOString(),
    };

    const assistantId = `msg-a-${Date.now() + 1}`;
    const placeholderAssistant: ChatMessage = {
      id: assistantId,
      role: 'assistant',
      text: '',
      thoughtSummary: '',
      model: activeThread.model,
      timestamp: new Date().toISOString(),
    };

    const nextTitle =
      activeThread.messages.length === 0
        ? promptText.slice(0, 38) + (promptText.length > 38 ? '...' : '')
        : activeThread.title;

    updateThread(activeThread.id, (t) => ({
      ...t,
      title: nextTitle,
      messages: [...t.messages, userMsg, placeholderAssistant],
      updatedAt: new Date().toISOString(),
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
    let taskSettled = false;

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

          if (evt.type === 'delta' && typeof evt.text === 'string') {
            if (streamedText.length === 0) {
              setManagedAgentActivity(
                'active',
                taskRun
                  ? `Streaming solution for: ${taskRun.title}`
                  : `Streaming from ${activeThread.model}...`
              );
            }
            streamedText += evt.text;
            updateThread(activeThread.id, (t) => ({
              ...t,
              messages: t.messages.map((m) =>
                m.id === assistantId ? { ...m, text: streamedText } : m
              ),
            }));
          } else if (evt.type === 'thought' && typeof evt.text === 'string') {
            if (streamedThought.length === 0) {
              setManagedAgentActivity('thinking', `${activeThread.model} thinking...`);
            }
            streamedThought += evt.text;
            updateThread(activeThread.id, (t) => ({
              ...t,
              messages: t.messages.map((m) =>
                m.id === assistantId ? { ...m, thoughtSummary: streamedThought } : m
              ),
            }));
          } else if (evt.type === 'done') {
            const latencyMs = typeof evt.latencyMs === 'number' ? evt.latencyMs : Date.now() - startedAt;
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
                                          onClick={() => handleApplyToFile(blockKey, seg.content)}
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
              </div>
            );
          })
        )}
      </div>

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
    </aside>
  );
}
