import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Brain,
  Check,
  CheckCircle2,
  Copy,
  FileCode2,
  FolderSearch,
  GitCommit,
  Link2,
  Loader2,
  MessageSquare,
  Play,
  Sparkles,
  Terminal,
  TestTube2,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import {
  AgentExecutionStepNode,
  AgentExecutionTurn,
  AgentGraphNodeKind,
} from '../../types';

interface AgentExecutionGraphProps {
  turns: AgentExecutionTurn[];
  activeThreadId: string;
  focusedTurnId?: string | null;
  onSelectTurnFocus?: (turnId: string | null) => void;
  onOpenFileInEditor: (filePath: string) => void;
  onOpenTestRunner: () => void;
  onOpenTerminal: () => void;
  onDispatchPrompt: (prompt: string) => void;
  onClearGraph: () => void;
}

type NodeFilterMode = 'all' | 'reasoning' | 'tools' | 'errors';

function formatTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString([], {
      hour12: false,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return '--:--:--';
  }
}

function shortenId(id?: string): string {
  if (!id) return '';
  if (id.length <= 14) return id;
  return `${id.slice(0, 6)}…${id.slice(-6)}`;
}

function getKindMeta(kind: AgentGraphNodeKind, toolName?: string) {
  switch (kind) {
    case 'user_prompt':
      return {
        label: 'Prompt',
        Icon: MessageSquare,
        iconClass: 'text-[#94A3B8]',
        ringClass: 'border-[#334155]',
      };
    case 'reasoning':
      return {
        label: 'Reasoning',
        Icon: Brain,
        iconClass: 'text-violet-400',
        ringClass: 'border-violet-500/40',
      };
    case 'tool_call': {
      const Icon =
        toolName === 'run_workspace_tests'
          ? TestTube2
          : toolName === 'run_workspace_command'
          ? Terminal
          : toolName === 'search_workspace' || toolName === 'list_workspace_files'
          ? FolderSearch
          : toolName === 'read_workspace_file'
          ? FileCode2
          : Wrench;
      return {
        label: 'Tool Call',
        Icon,
        iconClass: 'text-amber-400',
        ringClass: 'border-amber-500/40',
      };
    }
    case 'workspace_action':
      return {
        label: 'Workspace Edit',
        Icon: GitCommit,
        iconClass: 'text-emerald-400',
        ringClass: 'border-emerald-500/40',
      };
    case 'error':
      return {
        label: 'Error',
        Icon: AlertCircle,
        iconClass: 'text-red-400',
        ringClass: 'border-red-500/50',
      };
    case 'model_output':
    default:
      return {
        label: 'Response',
        Icon: Sparkles,
        iconClass: 'text-[#60A5FA]',
        ringClass: 'border-[#3B82F6]/40',
      };
  }
}

function SvgArrowRight({ active = false }: { active?: boolean }) {
  return (
    <svg
      width="28"
      height="16"
      viewBox="0 0 28 16"
      fill="none"
      aria-hidden="true"
      className="shrink-0"
    >
      <path
        d="M1 8H24"
        stroke={active ? '#3B82F6' : '#334155'}
        strokeWidth="1.5"
        strokeDasharray={active ? '3 3' : undefined}
      />
      <path
        d="M20 3.5L25.5 8L20 12.5"
        stroke={active ? '#3B82F6' : '#475569'}
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function SvgArrowDown({ active = false }: { active?: boolean }) {
  return (
    <svg
      width="16"
      height="20"
      viewBox="0 0 16 20"
      fill="none"
      aria-hidden="true"
      className="shrink-0 mx-auto"
    >
      <path
        d="M8 1V16"
        stroke={active ? '#3B82F6' : '#334155'}
        strokeWidth="1.5"
        strokeDasharray={active ? '3 3' : undefined}
      />
      <path
        d="M4 12.5L8 17.5L12 12.5"
        stroke={active ? '#3B82F6' : '#475569'}
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function AgentExecutionGraph({
  turns,
  activeThreadId,
  focusedTurnId,
  onSelectTurnFocus,
  onOpenFileInEditor,
  onOpenTestRunner,
  onOpenTerminal,
  onDispatchPrompt,
  onClearGraph,
}: AgentExecutionGraphProps) {
  const [threadScope, setThreadScope] = useState<'current' | 'all'>('all');
  const [filterMode, setFilterMode] = useState<NodeFilterMode>('all');
  const [selectedRef, setSelectedRef] = useState<{ turnId: string; nodeId: string } | null>(null);
  const [copiedPayload, setCopiedPayload] = useState(false);

  const canvasRef = useRef<HTMLDivElement | null>(null);
  const turnElementRefs = useRef<Record<string, HTMLDivElement | null>>({});

  const visibleTurns = useMemo(() => {
    const scoped =
      threadScope === 'current'
        ? turns.filter((t) => t.threadId === activeThreadId)
        : turns;

    if (filterMode === 'all') return scoped;
    return scoped.filter((t) =>
      t.nodes.some((n) => {
        if (filterMode === 'reasoning') return n.kind === 'reasoning';
        if (filterMode === 'tools') return n.kind === 'tool_call';
        if (filterMode === 'errors') return n.kind === 'error' || n.status === 'error' || n.isToolError;
        return true;
      })
    );
  }, [turns, threadScope, activeThreadId, filterMode]);

  // Auto-select the newest turn's latest active/tool/reasoning node when turns change
  useEffect(() => {
    if (visibleTurns.length === 0) {
      setSelectedRef(null);
      return;
    }

    if (focusedTurnId) {
      const targetTurn = visibleTurns.find((t) => t.id === focusedTurnId);
      if (targetTurn && targetTurn.nodes.length > 0) {
        const preferredNode =
          targetTurn.nodes.find((n) => n.kind === 'tool_call') ||
          targetTurn.nodes.find((n) => n.kind === 'reasoning') ||
          targetTurn.nodes[targetTurn.nodes.length - 1];
        setSelectedRef({ turnId: targetTurn.id, nodeId: preferredNode.id });
        const el = turnElementRefs.current[targetTurn.id];
        el?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        return;
      }
    }

    const stillExists =
      selectedRef &&
      visibleTurns.some(
        (t) => t.id === selectedRef.turnId && t.nodes.some((n) => n.id === selectedRef.nodeId)
      );

    const lastTurn = visibleTurns[visibleTurns.length - 1];
    if (!stillExists || lastTurn.status === 'running') {
      const lastNode = lastTurn.nodes[lastTurn.nodes.length - 1];
      if (lastNode) {
        setSelectedRef({ turnId: lastTurn.id, nodeId: lastNode.id });
      }
    }
  }, [visibleTurns, focusedTurnId, selectedRef]);

  const selectedTurn = useMemo(
    () => (selectedRef ? visibleTurns.find((t) => t.id === selectedRef.turnId) || null : null),
    [visibleTurns, selectedRef]
  );

  const selectedNode = useMemo(
    () =>
      selectedTurn && selectedRef
        ? selectedTurn.nodes.find((n) => n.id === selectedRef.nodeId) || null
        : null,
    [selectedTurn, selectedRef]
  );

  const stats = useMemo(() => {
    let toolCalls = 0;
    let reasoningNodes = 0;
    let totalLatency = 0;
    let totalTokens = 0;
    for (const t of visibleTurns) {
      totalLatency += t.latencyMs || 0;
      totalTokens += t.totalTokens || 0;
      for (const n of t.nodes) {
        if (n.kind === 'tool_call') toolCalls += 1;
        if (n.kind === 'reasoning') reasoningNodes += 1;
      }
    }
    return { toolCalls, reasoningNodes, totalLatency, totalTokens };
  }, [visibleTurns]);

  const handleCopyNodePayload = async (node: AgentExecutionStepNode, turn: AgentExecutionTurn) => {
    try {
      await navigator.clipboard.writeText(
        JSON.stringify(
          {
            turnNumber: turn.turnNumber,
            model: turn.model,
            interactionId: turn.interactionId,
            previousInteractionId: turn.previousInteractionId,
            node,
          },
          null,
          2
        )
      );
      setCopiedPayload(true);
      window.setTimeout(() => setCopiedPayload(false), 1600);
    } catch {
      // Ignore clipboard failure
    }
  };

  const nodePassesFilter = (node: AgentExecutionStepNode) => {
    if (filterMode === 'all') return true;
    if (filterMode === 'reasoning') return node.kind === 'reasoning';
    if (filterMode === 'tools') return node.kind === 'tool_call';
    if (filterMode === 'errors') {
      return node.kind === 'error' || node.status === 'error' || Boolean(node.isToolError);
    }
    return true;
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col bg-[#07090D]">
      {/* Control & Metrics Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 border-b border-[#242A35] bg-[#12151B]">
        <div className="flex items-center gap-3 min-w-0">
          <h3 className="text-xs font-semibold text-[#F1F5F9] whitespace-nowrap">
            Execution Graph
          </h3>
          <div className="hidden sm:flex items-center gap-2 text-xs text-[#94A3B8] font-mono tabular-nums truncate">
            <span>{visibleTurns.length} turn{visibleTurns.length === 1 ? '' : 's'}</span>
            <span aria-hidden="true" className="text-[#475569]">·</span>
            <span>{stats.reasoningNodes} reasoning</span>
            <span aria-hidden="true" className="text-[#475569]">·</span>
            <span>{stats.toolCalls} tool call{stats.toolCalls === 1 ? '' : 's'}</span>
            {stats.totalLatency > 0 && (
              <>
                <span aria-hidden="true" className="text-[#475569]">·</span>
                <span>{stats.totalLatency}ms</span>
              </>
            )}
            {stats.totalTokens > 0 && (
              <>
                <span aria-hidden="true" className="text-[#475569]">·</span>
                <span>{stats.totalTokens.toLocaleString()} tok</span>
              </>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {/* Thread Scope Toggle */}
          <div className="flex items-center p-0.5 rounded-md bg-[#0B0D11] border border-[#242A35]">
            <button
              type="button"
              onClick={() => setThreadScope('all')}
              className={`px-2 py-1 rounded text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                threadScope === 'all'
                  ? 'bg-[#181C24] text-[#F1F5F9]'
                  : 'text-[#94A3B8] hover:text-[#F1F5F9]'
              }`}
            >
              All Runs
            </button>
            <button
              type="button"
              onClick={() => setThreadScope('current')}
              className={`px-2 py-1 rounded text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                threadScope === 'current'
                  ? 'bg-[#181C24] text-[#F1F5F9]'
                  : 'text-[#94A3B8] hover:text-[#F1F5F9]'
              }`}
            >
              Active Thread
            </button>
          </div>

          {/* Step Kind Filter */}
          <div className="flex items-center p-0.5 rounded-md bg-[#0B0D11] border border-[#242A35]">
            {(
              [
                { id: 'all', label: 'All Steps' },
                { id: 'reasoning', label: 'Reasoning' },
                { id: 'tools', label: 'Tools' },
                { id: 'errors', label: 'Errors' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setFilterMode(opt.id)}
                className={`px-2 py-1 rounded text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  filterMode === opt.id
                    ? 'bg-[#181C24] text-[#F1F5F9]'
                    : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {turns.length > 0 && (
            <button
              type="button"
              onClick={onClearGraph}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-[#242A35] bg-[#181C24] hover:border-[#333C4B] text-[11px] font-medium text-[#CBD5E1] whitespace-nowrap shrink-0 transition-colors cursor-pointer"
            >
              <Trash2 className="w-3 h-3 text-[#94A3B8]" />
              <span>Clear</span>
            </button>
          )}
        </div>
      </div>

      {/* Turn Jump Rail when multiple turns exist */}
      {visibleTurns.length > 1 && (
        <div className="flex items-center gap-1.5 px-4 py-1.5 border-b border-[#181C24] bg-[#0B0D11] overflow-x-auto">
          <span className="text-[11px] text-[#64748B] shrink-0 mr-1">Turns:</span>
          {visibleTurns.map((t) => {
            const isSelectedTurn = selectedTurn?.id === t.id;
            const toolCount = t.nodes.filter((n) => n.kind === 'tool_call').length;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => {
                  onSelectTurnFocus?.(t.id);
                  const firstTarget = t.nodes[t.nodes.length - 1];
                  if (firstTarget) {
                    setSelectedRef({ turnId: t.id, nodeId: firstTarget.id });
                  }
                  turnElementRefs.current[t.id]?.scrollIntoView({
                    behavior: 'smooth',
                    block: 'nearest',
                  });
                }}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded border text-[11px] font-mono tabular-nums whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  isSelectedTurn
                    ? 'border-[#3B82F6] bg-[#3B82F6]/12 text-[#93C5FD]'
                    : 'border-[#242A35] bg-[#12151B] text-[#94A3B8] hover:text-[#F1F5F9]'
                }`}
              >
                {t.status === 'running' && (
                  <Loader2 className="w-3 h-3 animate-spin text-[#3B82F6]" />
                )}
                <span>T{t.turnNumber}</span>
                {toolCount > 0 && <span className="text-amber-400">· {toolCount}t</span>}
              </button>
            );
          })}
        </div>
      )}

      {/* Main Split: Visual DAG Canvas + Node Inspector */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        {/* DAG Flow Canvas */}
        <div
          ref={canvasRef}
          className="flex-1 min-w-0 overflow-auto p-5 bg-[#07090D]"
          style={{
            backgroundImage:
              'radial-gradient(rgba(148, 163, 184, 0.08) 1px, transparent 1px)',
            backgroundSize: '20px 20px',
          }}
        >
          {visibleTurns.length === 0 ? (
            <div className="h-full min-h-[340px] flex items-center justify-center">
              <div className="max-w-lg w-full rounded-lg border border-[#242A35] bg-[#12151B] p-6 space-y-4">
                <div className="space-y-1.5">
                  <h4 className="text-sm font-semibold text-[#F1F5F9]">
                    No execution traces captured in this project yet
                  </h4>
                  <p className="text-xs text-[#94A3B8] leading-relaxed">
                    Start a multi-turn conversation in the Gemini Coding Agent or run a Quick
                    Action to visualize live reasoning hops, workspace tool calls, and persistent
                    interaction state links across turns.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() =>
                      onDispatchPrompt(
                        'List workspace files, run the test suite, and report any issues or improvements.'
                      )
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md bg-[#3B82F6] hover:bg-[#2563EB] text-xs font-medium text-white transition-colors whitespace-nowrap cursor-pointer"
                  >
                    <Play className="w-3.5 h-3.5 fill-current" />
                    <span>Inspect Files &amp; Run Tests</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onDispatchPrompt(
                        'Run npm run build using the workspace command tool and summarize any build diagnostics.'
                      )
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md border border-[#242A35] bg-[#181C24] hover:border-[#333C4B] text-xs font-medium text-[#E2E8F0] transition-colors whitespace-nowrap cursor-pointer"
                  >
                    <Terminal className="w-3.5 h-3.5 text-[#60A5FA]" />
                    <span>Run Build Verification</span>
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-3 max-w-full">
              {visibleTurns.map((turn, turnIdx) => {
                const prevTurn = turnIdx > 0 ? visibleTurns[turnIdx - 1] : null;
                const isChainedFromPrev =
                  Boolean(turn.previousInteractionId) &&
                  Boolean(prevTurn?.interactionId) &&
                  turn.previousInteractionId === prevTurn?.interactionId;

                const promptNode = turn.nodes.find((n) => n.kind === 'user_prompt');
                const hopIndices = Array.from(
                  new Set(
                    turn.nodes
                      .filter((n) => n.kind !== 'user_prompt' && n.kind !== 'workspace_action')
                      .map((n) => n.hopIndex)
                  )
                ).sort((a, b) => a - b);
                const actionNodes = turn.nodes.filter((n) => n.kind === 'workspace_action');

                return (
                  <React.Fragment key={turn.id}>
                    {/* Inter-Turn State Link Connector */}
                    {turnIdx > 0 && (
                      <div className="flex flex-col items-start pl-8 py-0.5">
                        <div className="flex items-center gap-2 text-[11px] font-mono text-[#64748B]">
                          <SvgArrowDown active={turn.status === 'running'} />
                          {isChainedFromPrev ? (
                            <span className="inline-flex items-center gap-1 text-[#60A5FA]">
                              <Link2 className="w-3 h-3" />
                              <span>
                                State chain: {shortenId(turn.previousInteractionId)}
                              </span>
                            </span>
                          ) : (
                            <span>Next interaction turn</span>
                          )}
                        </div>
                      </div>
                    )}

                    {/* Turn Execution Stage */}
                    <div
                      ref={(el) => {
                        turnElementRefs.current[turn.id] = el;
                      }}
                      className={`rounded-lg border p-4 bg-[#12151B]/95 transition-colors space-y-3.5 ${
                        turn.status === 'running'
                          ? 'border-[#3B82F6]/60'
                          : turn.status === 'error'
                          ? 'border-red-900/60'
                          : 'border-[#242A35]'
                      }`}
                    >
                      {/* Turn Metadata Header (Unboxed, tabular-nums) */}
                      <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-[#1D222C]">
                        <div className="flex items-center gap-2 text-xs min-w-0">
                          <span className="font-mono font-semibold text-[#F1F5F9] tabular-nums">
                            Turn {String(turn.turnNumber).padStart(2, '0')}
                          </span>
                          <span aria-hidden="true" className="text-[#475569]">·</span>
                          <span className="font-mono text-[#94A3B8]">{turn.model}</span>
                          <span aria-hidden="true" className="text-[#475569]">·</span>
                          <span className="text-[#94A3B8] capitalize">
                            {turn.source.replace('-', ' ')}
                          </span>
                          {turn.interactionId && (
                            <>
                              <span aria-hidden="true" className="text-[#475569]">·</span>
                              <span
                                title={turn.interactionId}
                                className="font-mono text-[11px] text-[#64748B]"
                              >
                                id: {shortenId(turn.interactionId)}
                              </span>
                            </>
                          )}
                        </div>

                        <div className="flex items-center gap-2 text-xs font-mono tabular-nums">
                          {typeof turn.latencyMs === 'number' && (
                            <span className="text-[#94A3B8]">{turn.latencyMs}ms</span>
                          )}
                          {typeof turn.totalTokens === 'number' && (
                            <>
                              <span aria-hidden="true" className="text-[#475569]">·</span>
                              <span className="text-[#94A3B8]">{turn.totalTokens} tok</span>
                            </>
                          )}
                          <span aria-hidden="true" className="text-[#475569]">·</span>
                          {turn.status === 'running' ? (
                            <span className="inline-flex items-center gap-1 text-[#60A5FA]">
                              <Loader2 className="w-3 h-3 animate-spin" />
                              <span>Running</span>
                            </span>
                          ) : turn.status === 'error' ? (
                            <span className="inline-flex items-center gap-1 text-red-400">
                              <AlertCircle className="w-3 h-3" />
                              <span>Error</span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-emerald-400">
                              <CheckCircle2 className="w-3 h-3" />
                              <span>Completed</span>
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Horizontal DAG Node Flow */}
                      <div className="overflow-x-auto pb-1">
                        <div className="inline-flex items-center gap-1.5 min-w-max">
                          {/* 1. User Prompt Entry Node */}
                          {promptNode && nodePassesFilter(promptNode) && (
                            <>
                              <GraphNodeCard
                                node={promptNode}
                                selected={
                                  selectedRef?.turnId === turn.id &&
                                  selectedRef?.nodeId === promptNode.id
                                }
                                onClick={() => {
                                  onSelectTurnFocus?.(null);
                                  setSelectedRef({ turnId: turn.id, nodeId: promptNode.id });
                                }}
                              />
                              {hopIndices.length > 0 && (
                                <SvgArrowRight active={turn.status === 'running'} />
                              )}
                            </>
                          )}

                          {/* 2. Per-Hop Reasoning -> Tool Call Fan-Out -> Output */}
                          {hopIndices.map((hopIdx, pos) => {
                            const hopNodes = turn.nodes.filter(
                              (n) =>
                                n.hopIndex === hopIdx &&
                                n.kind !== 'user_prompt' &&
                                n.kind !== 'workspace_action' &&
                                nodePassesFilter(n)
                            );
                            if (hopNodes.length === 0) return null;

                            const reasoningNode = hopNodes.find((n) => n.kind === 'reasoning');
                            const toolNodes = hopNodes.filter((n) => n.kind === 'tool_call');
                            const outputOrErrorNodes = hopNodes.filter(
                              (n) => n.kind === 'model_output' || n.kind === 'error'
                            );

                            const hasNextHop = pos < hopIndices.length - 1;
                            const isHopActive = hopNodes.some((n) => n.status === 'running');

                            return (
                              <React.Fragment key={`${turn.id}-hop-${hopIdx}`}>
                                <div className="inline-flex items-center gap-1.5 rounded-md border border-[#1E2430] bg-[#0B0D11]/80 p-2">
                                  {reasoningNode && (
                                    <>
                                      <GraphNodeCard
                                        node={reasoningNode}
                                        badgeLabel={
                                          hopIndices.length > 1 ? `Hop ${hopIdx + 1}` : undefined
                                        }
                                        selected={
                                          selectedRef?.turnId === turn.id &&
                                          selectedRef?.nodeId === reasoningNode.id
                                        }
                                        onClick={() => {
                                          onSelectTurnFocus?.(null);
                                          setSelectedRef({
                                            turnId: turn.id,
                                            nodeId: reasoningNode.id,
                                          });
                                        }}
                                      />
                                      {(toolNodes.length > 0 || outputOrErrorNodes.length > 0) && (
                                        <SvgArrowRight active={reasoningNode.status === 'running'} />
                                      )}
                                    </>
                                  )}

                                  {toolNodes.length > 0 && (
                                    <>
                                      <div className="flex flex-col gap-2">
                                        {toolNodes.map((toolNode) => (
                                          <GraphNodeCard
                                            key={toolNode.id}
                                            node={toolNode}
                                            selected={
                                              selectedRef?.turnId === turn.id &&
                                              selectedRef?.nodeId === toolNode.id
                                            }
                                            onClick={() => {
                                              onSelectTurnFocus?.(null);
                                              setSelectedRef({
                                                turnId: turn.id,
                                                nodeId: toolNode.id,
                                              });
                                            }}
                                          />
                                        ))}
                                      </div>
                                      {outputOrErrorNodes.length > 0 && (
                                        <SvgArrowRight
                                          active={toolNodes.some((n) => n.status === 'running')}
                                        />
                                      )}
                                    </>
                                  )}

                                  {outputOrErrorNodes.map((outNode, outIdx) => (
                                    <React.Fragment key={outNode.id}>
                                      {outIdx > 0 && <SvgArrowRight />}
                                      <GraphNodeCard
                                        node={outNode}
                                        selected={
                                          selectedRef?.turnId === turn.id &&
                                          selectedRef?.nodeId === outNode.id
                                        }
                                        onClick={() => {
                                          onSelectTurnFocus?.(null);
                                          setSelectedRef({ turnId: turn.id, nodeId: outNode.id });
                                        }}
                                      />
                                    </React.Fragment>
                                  ))}
                                </div>

                                {(hasNextHop || actionNodes.length > 0) && (
                                  <SvgArrowRight active={isHopActive} />
                                )}
                              </React.Fragment>
                            );
                          })}

                          {/* 3. Workspace Actions (e.g. Applied Code to File) */}
                          {actionNodes.filter(nodePassesFilter).map((actNode, actIdx, arr) => (
                            <React.Fragment key={actNode.id}>
                              <GraphNodeCard
                                node={actNode}
                                selected={
                                  selectedRef?.turnId === turn.id &&
                                  selectedRef?.nodeId === actNode.id
                                }
                                onClick={() => {
                                  onSelectTurnFocus?.(null);
                                  setSelectedRef({ turnId: turn.id, nodeId: actNode.id });
                                }}
                              />
                              {actIdx < arr.length - 1 && <SvgArrowRight />}
                            </React.Fragment>
                          ))}
                        </div>
                      </div>
                    </div>
                  </React.Fragment>
                );
              })}
            </div>
          )}
        </div>

        {/* Right Node Inspector Drawer */}
        {selectedNode && selectedTurn && (
          <aside className="w-[330px] shrink-0 border-l border-[#242A35] bg-[#12151B] flex flex-col min-h-0">
            <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 border-b border-[#242A35]">
              <div className="flex items-center gap-2 min-w-0">
                {(() => {
                  const meta = getKindMeta(selectedNode.kind, selectedNode.toolName);
                  const Icon = meta.Icon;
                  return (
                    <>
                      <Icon className={`w-4 h-4 shrink-0 ${meta.iconClass}`} />
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-[#F1F5F9] truncate">
                          {selectedNode.title}
                        </div>
                        <div className="text-[11px] font-mono text-[#64748B] tabular-nums">
                          Turn {selectedTurn.turnNumber} · Hop {selectedNode.hopIndex + 1} ·{' '}
                          {formatTime(selectedNode.timestamp)}
                        </div>
                      </div>
                    </>
                  );
                })()}
              </div>
              <button
                type="button"
                onClick={() => setSelectedRef(null)}
                title="Close inspector"
                className="p-1 rounded text-[#94A3B8] hover:text-[#F1F5F9] hover:bg-[#181C24] cursor-pointer shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-3.5 space-y-3.5 text-xs">
              {/* Unboxed Metadata Row */}
              <div className="grid grid-cols-2 gap-y-1.5 gap-x-3 text-[11px] pb-3 border-b border-[#242A35]">
                <div>
                  <span className="text-[#64748B] block">Status</span>
                  <span
                    className={`font-mono font-medium ${
                      selectedNode.status === 'error' || selectedNode.isToolError
                        ? 'text-red-400'
                        : selectedNode.status === 'running'
                        ? 'text-[#60A5FA]'
                        : 'text-emerald-400'
                    }`}
                  >
                    {selectedNode.isToolError
                      ? 'Tool Error'
                      : selectedNode.status === 'running'
                      ? 'Running'
                      : selectedNode.status === 'error'
                      ? 'Failed'
                      : 'Completed'}
                  </span>
                </div>
                <div>
                  <span className="text-[#64748B] block">Model</span>
                  <span className="font-mono text-[#E2E8F0] truncate block">
                    {selectedNode.model || selectedTurn.model}
                  </span>
                </div>
                {typeof selectedNode.durationMs === 'number' && (
                  <div>
                    <span className="text-[#64748B] block">Duration</span>
                    <span className="font-mono text-[#E2E8F0] tabular-nums">
                      {selectedNode.durationMs}ms
                    </span>
                  </div>
                )}
                {typeof selectedNode.tokens === 'number' && (
                  <div>
                    <span className="text-[#64748B] block">Tokens</span>
                    <span className="font-mono text-[#E2E8F0] tabular-nums">
                      {selectedNode.tokens.toLocaleString()}
                    </span>
                  </div>
                )}
              </div>

              {selectedTurn.interactionId && (
                <div className="space-y-1 text-[11px] font-mono">
                  <div className="flex items-center justify-between gap-2 text-[#64748B]">
                    <span>Interaction ID</span>
                    <span className="text-[#CBD5E1] truncate max-w-[180px]" title={selectedTurn.interactionId}>
                      {selectedTurn.interactionId}
                    </span>
                  </div>
                  {selectedTurn.previousInteractionId && (
                    <div className="flex items-center justify-between gap-2 text-[#64748B]">
                      <span>Previous ID</span>
                      <span
                        className="text-[#60A5FA] truncate max-w-[180px]"
                        title={selectedTurn.previousInteractionId}
                      >
                        {selectedTurn.previousInteractionId}
                      </span>
                    </div>
                  )}
                </div>
              )}

              {selectedNode.summary && (
                <div className="space-y-1">
                  <div className="text-[11px] font-medium text-[#94A3B8]">Summary</div>
                  <div className="rounded-md border border-[#242A35] bg-[#0B0D11] p-2.5 text-xs text-[#E2E8F0] leading-relaxed whitespace-pre-wrap break-words">
                    {selectedNode.summary}
                  </div>
                </div>
              )}

              {selectedNode.toolArgs && Object.keys(selectedNode.toolArgs).length > 0 && (
                <div className="space-y-1">
                  <div className="text-[11px] font-medium text-[#94A3B8]">Tool Arguments</div>
                  <pre className="rounded-md border border-[#242A35] bg-[#0B0D11] p-2.5 font-mono text-[11px] text-[#CBD5E1] overflow-x-auto leading-5">
                    {JSON.stringify(selectedNode.toolArgs, null, 2)}
                  </pre>
                </div>
              )}

              {selectedNode.toolResult && (
                <div className="space-y-1">
                  <div className="text-[11px] font-medium text-[#94A3B8]">Tool Output</div>
                  <pre
                    className={`rounded-md border p-2.5 font-mono text-[11px] overflow-x-auto max-h-64 leading-5 whitespace-pre-wrap break-words ${
                      selectedNode.isToolError
                        ? 'border-red-900/60 bg-red-950/25 text-red-200'
                        : 'border-[#242A35] bg-[#0B0D11] text-[#CBD5E1]'
                    }`}
                  >
                    {selectedNode.toolResult}
                  </pre>
                </div>
              )}

              {selectedNode.detail && (
                <div className="space-y-1">
                  <div className="text-[11px] font-medium text-[#94A3B8]">
                    {selectedNode.kind === 'reasoning' ? 'Reasoning Trace' : 'Payload Detail'}
                  </div>
                  <div className="rounded-md border border-[#242A35] bg-[#0B0D11] p-2.5 text-xs text-[#CBD5E1] leading-relaxed whitespace-pre-wrap break-words max-h-72 overflow-y-auto">
                    {selectedNode.detail}
                  </div>
                </div>
              )}
            </div>

            {/* Action Footer */}
            <div className="p-3 border-t border-[#242A35] bg-[#0F1218] flex flex-wrap items-center gap-2">
              {selectedNode.filePath && (
                <button
                  type="button"
                  onClick={() => onOpenFileInEditor(selectedNode.filePath!)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-[#3B82F6] hover:bg-[#2563EB] text-[11px] font-medium text-white whitespace-nowrap shrink-0 transition-colors cursor-pointer"
                >
                  <FileCode2 className="w-3.5 h-3.5" />
                  <span>Open {selectedNode.filePath}</span>
                </button>
              )}

              {selectedNode.toolName === 'run_workspace_tests' && (
                <button
                  type="button"
                  onClick={onOpenTestRunner}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-[#242A35] bg-[#181C24] hover:border-[#333C4B] text-[11px] font-medium text-[#E2E8F0] whitespace-nowrap shrink-0 transition-colors cursor-pointer"
                >
                  <TestTube2 className="w-3.5 h-3.5 text-emerald-400" />
                  <span>Open Test Runner</span>
                </button>
              )}

              {selectedNode.toolName === 'run_workspace_command' && (
                <button
                  type="button"
                  onClick={onOpenTerminal}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-[#242A35] bg-[#181C24] hover:border-[#333C4B] text-[11px] font-medium text-[#E2E8F0] whitespace-nowrap shrink-0 transition-colors cursor-pointer"
                >
                  <Terminal className="w-3.5 h-3.5 text-[#60A5FA]" />
                  <span>Open Terminal</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => void handleCopyNodePayload(selectedNode, selectedTurn)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-[#242A35] bg-[#181C24] hover:border-[#333C4B] text-[11px] font-medium text-[#CBD5E1] whitespace-nowrap shrink-0 transition-colors cursor-pointer ml-auto"
              >
                {copiedPayload ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-400" />
                    <span className="text-emerald-300">Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5 text-[#94A3B8]" />
                    <span>Copy JSON</span>
                  </>
                )}
              </button>
            </div>
          </aside>
        )}
      </div>
    </div>
  );
}

interface GraphNodeCardProps {
  node: AgentExecutionStepNode;
  badgeLabel?: string;
  selected: boolean;
  onClick: () => void;
}

function GraphNodeCard({ node, badgeLabel, selected, onClick }: GraphNodeCardProps) {
  const meta = getKindMeta(node.kind, node.toolName);
  const Icon = meta.Icon;
  const isError = node.status === 'error' || Boolean(node.isToolError);

  return (
    <button
      type="button"
      onClick={onClick}
      className={`w-[210px] text-left rounded-md border p-2.5 transition-colors cursor-pointer shrink-0 ${
        selected
          ? 'border-[#3B82F6] bg-[#181C24]'
          : isError
          ? 'border-red-800/70 bg-red-950/20 hover:border-red-600/70'
          : 'border-[#242A35] bg-[#12151B] hover:border-[#3A4354]'
      }`}
    >
      <div className="flex items-center justify-between gap-2 mb-1">
        <div className="flex items-center gap-1.5 min-w-0">
          <Icon className={`w-3.5 h-3.5 shrink-0 ${meta.iconClass}`} />
          <span className="text-[11px] font-semibold text-[#F1F5F9] truncate">
            {node.title}
          </span>
        </div>
        {node.status === 'running' ? (
          <Loader2 className="w-3 h-3 animate-spin text-[#3B82F6] shrink-0" />
        ) : isError ? (
          <AlertCircle className="w-3 h-3 text-red-400 shrink-0" />
        ) : (
          <CheckCircle2 className="w-3 h-3 text-emerald-400/80 shrink-0" />
        )}
      </div>

      <p className="text-[11px] text-[#94A3B8] line-clamp-2 leading-snug min-h-[30px]">
        {node.summary || node.detail || meta.label}
      </p>

      <div className="mt-1.5 pt-1.5 border-t border-[#1D222C] flex items-center justify-between gap-2 text-[10px] font-mono text-[#64748B] tabular-nums">
        <span className="truncate">
          {badgeLabel ? `${badgeLabel} · ` : ''}
          {node.filePath || meta.label}
        </span>
        {typeof node.durationMs === 'number' && <span>{node.durationMs}ms</span>}
      </div>
    </button>
  );
}
