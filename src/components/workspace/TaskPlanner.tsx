import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  Check,
  CheckCircle2,
  Circle,
  Clock,
  FileCode2,
  ListChecks,
  Loader2,
  Pencil,
  Play,
  PlayCircle,
  Plus,
  RotateCcw,
  Sparkles,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import { usePlatform } from '../../store/PlatformContext';
import { TaskStep, TaskStepStatus } from '../../types';

interface TaskPlannerProps {
  activeRunningStepId: string | null;
  autoRunActive?: boolean;
  onRunStepWithAgent: (step: TaskStep) => void;
  onRunAllPending?: () => void;
  onStopAutoRun?: () => void;
  onOpenFileByPath: (path: string) => void;
}

const STATUS_CYCLE: TaskStepStatus[] = ['pending', 'in_progress', 'completed', 'blocked'];

const STATUS_META: Record<
  TaskStepStatus,
  { label: string; textClass: string; borderClass: string }
> = {
  pending: {
    label: 'Pending',
    textClass: 'text-[#94A3B8]',
    borderClass: 'border-[#242A35]',
  },
  in_progress: {
    label: 'In Progress',
    textClass: 'text-[#60A5FA]',
    borderClass: 'border-[#3B82F6]/60',
  },
  completed: {
    label: 'Done',
    textClass: 'text-emerald-400',
    borderClass: 'border-emerald-800/50',
  },
  blocked: {
    label: 'Blocked',
    textClass: 'text-red-400',
    borderClass: 'border-red-900/60',
  },
};

export function TaskPlanner({
  activeRunningStepId,
  autoRunActive = false,
  onRunStepWithAgent,
  onRunAllPending,
  onStopAutoRun,
  onOpenFileByPath,
}: TaskPlannerProps) {
  const {
    files,
    taskPlan,
    setTaskPlan,
    updateTaskStepStatus,
    quickAskModel,
    managedAgent,
    recordTrace,
    pushToast,
    setManagedAgentActivity,
  } = usePlatform();

  const [goalInput, setGoalInput] = useState(taskPlan.goal);
  const [planning, setPlanning] = useState(false);
  const [planError, setPlanError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<'all' | TaskStepStatus>('all');

  // Inline add-step form
  const [showAddForm, setShowAddForm] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newDetail, setNewDetail] = useState('');
  const [newTargetFile, setNewTargetFile] = useState('');

  // Inline step editor
  const [editingStepId, setEditingStepId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editDetail, setEditDetail] = useState('');
  const [editTargetFile, setEditTargetFile] = useState('');

  useEffect(() => {
    setGoalInput(taskPlan.goal);
  }, [taskPlan.goal]);

  const counts = useMemo(() => {
    const total = taskPlan.steps.length;
    let completed = 0;
    let inProgress = 0;
    let blocked = 0;
    let pending = 0;
    for (const s of taskPlan.steps) {
      if (s.status === 'completed') completed += 1;
      else if (s.status === 'in_progress') inProgress += 1;
      else if (s.status === 'blocked') blocked += 1;
      else pending += 1;
    }
    const pct = total > 0 ? Math.round((completed / total) * 100) : 0;
    return { total, completed, inProgress, blocked, pending, pct };
  }, [taskPlan.steps]);

  const visibleSteps = useMemo(() => {
    if (statusFilter === 'all') return taskPlan.steps;
    return taskPlan.steps.filter((s) => s.status === statusFilter);
  }, [taskPlan.steps, statusFilter]);

  const nextPendingStep = useMemo(
    () => taskPlan.steps.find((s) => s.status === 'pending') ?? null,
    [taskPlan.steps]
  );

  const filePathSet = useMemo(() => new Set(files.map((f) => f.path)), [files]);

  const handleBreakdownRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    const request = goalInput.trim();
    if (!request || planning) return;

    setPlanning(true);
    setPlanError(null);
    setManagedAgentActivity('thinking', `Breaking down task plan (${quickAskModel})...`);

    try {
      const workspaceFileList = files.map((f) => `${f.path} (${f.language})`).join('\n');
      const res = await fetch('/api/quick-action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'plan-tasks',
          model: quickAskModel,
          filePath: workspaceFileList,
          extraContext: request,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to generate task breakdown.');
      }

      const now = new Date().toISOString();
      const rawSteps: Array<{ title?: string; detail?: string; targetFile?: string }> =
        Array.isArray(data.planSteps) ? data.planSteps : [];

      if (rawSteps.length === 0) {
        throw new Error('Model returned an empty checklist. Try a more specific request.');
      }

      const generatedSteps: TaskStep[] = rawSteps.map((s, idx) => {
        const rawTarget = typeof s.targetFile === 'string' ? s.targetFile.trim() : '';
        return {
          id: `step-${Date.now()}-${idx}`,
          title: (s.title || `Sub-task ${idx + 1}`).trim(),
          detail: (s.detail || '').trim(),
          targetFile: rawTarget || undefined,
          status: 'pending',
          updatedAt: now,
        };
      });

      const resolvedGoal =
        typeof data.goalSummary === 'string' && data.goalSummary.trim()
          ? data.goalSummary.trim()
          : request;

      setTaskPlan({
        goal: resolvedGoal,
        steps: generatedSteps,
        updatedAt: now,
      });
      setGoalInput(resolvedGoal);
      setStatusFilter('all');

      recordTrace({
        pillar: 'workspace',
        action: 'Task Planner Breakdown',
        model: data.model || quickAskModel,
        interactionId: data.interactionId,
        latencyMs: data.latencyMs || 0,
        totalTokens: data.totalTokens,
        status: 'ok',
        requestSummary: request.slice(0, 180),
        responseSummary: `Generated ${generatedSteps.length} sub-tasks for: ${resolvedGoal}`,
        steps: data.steps,
      });
      pushToast(`Generated ${generatedSteps.length}-step task plan`, 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to break down task.';
      setPlanError(msg);
      recordTrace({
        pillar: 'workspace',
        action: 'Task Planner Breakdown',
        model: quickAskModel,
        latencyMs: 0,
        status: 'error',
        requestSummary: request.slice(0, 180),
        responseSummary: '',
        error: msg,
      });
    } finally {
      setPlanning(false);
      setManagedAgentActivity('idle');
    }
  };

  const handleCycleStatus = (step: TaskStep) => {
    const idx = STATUS_CYCLE.indexOf(step.status);
    const next = STATUS_CYCLE[(idx + 1) % STATUS_CYCLE.length];
    updateTaskStepStatus(step.id, next);
  };

  const handleMoveStep = (stepId: string, direction: -1 | 1) => {
    setTaskPlan((prev) => {
      const idx = prev.steps.findIndex((s) => s.id === stepId);
      const targetIdx = idx + direction;
      if (idx === -1 || targetIdx < 0 || targetIdx >= prev.steps.length) return prev;
      const copy = [...prev.steps];
      const [moved] = copy.splice(idx, 1);
      copy.splice(targetIdx, 0, moved);
      return { ...prev, steps: copy, updatedAt: new Date().toISOString() };
    });
  };

  const handleDeleteStep = (stepId: string) => {
    setTaskPlan((prev) => ({
      ...prev,
      steps: prev.steps.filter((s) => s.id !== stepId),
      updatedAt: new Date().toISOString(),
    }));
  };

  const handleAddManualStep = (e: React.FormEvent) => {
    e.preventDefault();
    const title = newTitle.trim();
    if (!title) return;
    const now = new Date().toISOString();
    const step: TaskStep = {
      id: `step-${Date.now()}`,
      title,
      detail: newDetail.trim() || 'Execute this sub-task and verify changes in workspace.',
      targetFile: newTargetFile.trim() || undefined,
      status: 'pending',
      updatedAt: now,
    };
    setTaskPlan((prev) => ({
      goal: prev.goal || goalInput.trim() || 'Workspace implementation checklist',
      steps: [...prev.steps, step],
      updatedAt: now,
    }));
    setNewTitle('');
    setNewDetail('');
    setNewTargetFile('');
    setShowAddForm(false);
    pushToast('Added sub-task to checklist', 'info');
  };

  const startEditingStep = (step: TaskStep) => {
    setEditingStepId(step.id);
    setEditTitle(step.title);
    setEditDetail(step.detail);
    setEditTargetFile(step.targetFile || '');
  };

  const saveEditingStep = (stepId: string) => {
    const trimmed = editTitle.trim();
    if (!trimmed) return;
    const now = new Date().toISOString();
    setTaskPlan((prev) => ({
      ...prev,
      steps: prev.steps.map((s) =>
        s.id === stepId
          ? {
              ...s,
              title: trimmed,
              detail: editDetail.trim(),
              targetFile: editTargetFile.trim() || undefined,
              updatedAt: now,
            }
          : s
      ),
      updatedAt: now,
    }));
    setEditingStepId(null);
  };

  const handleClearCompleted = () => {
    setTaskPlan((prev) => ({
      ...prev,
      steps: prev.steps.filter((s) => s.status !== 'completed'),
      updatedAt: new Date().toISOString(),
    }));
  };

  const handleResetAllStatuses = () => {
    if (activeRunningStepId) return;
    const now = new Date().toISOString();
    setTaskPlan((prev) => ({
      ...prev,
      updatedAt: now,
      steps: prev.steps.map((s) => ({
        ...s,
        status: 'pending',
        agentNote: undefined,
        updatedAt: now,
      })),
    }));
    pushToast('Reset all sub-tasks to pending', 'info');
  };

  const renderStatusIcon = (step: TaskStep) => {
    const isActivelyRunning = activeRunningStepId === step.id;
    if (isActivelyRunning) {
      return <Loader2 className="w-3.5 h-3.5 text-[#3B82F6] animate-spin" />;
    }
    switch (step.status) {
      case 'completed':
        return <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />;
      case 'in_progress':
        return <Clock className="w-3.5 h-3.5 text-[#60A5FA]" />;
      case 'blocked':
        return <AlertCircle className="w-3.5 h-3.5 text-red-400" />;
      default:
        return <Circle className="w-3.5 h-3.5 text-[#64748B]" />;
    }
  };

  return (
    <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
      {/* Goal / Request Breakdown Form */}
      <form
        onSubmit={handleBreakdownRequest}
        className="p-3 border-b border-[#242A35] space-y-2 shrink-0 bg-[#12151B]"
      >
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#F1F5F9]">
            <ListChecks className="w-3.5 h-3.5 text-[#60A5FA]" />
            <span>Task Planner</span>
          </span>
          <span className="text-[10px] font-mono text-[#64748B] truncate max-w-[125px]">
            {quickAskModel}
          </span>
        </div>

        <textarea
          rows={2}
          value={goalInput}
          onChange={(e) => setGoalInput(e.target.value)}
          placeholder="Describe a high-level engineering request to break into steps..."
          className="w-full bg-[#0B0D11] border border-[#242A35] rounded-md px-2.5 py-2 text-xs text-[#F1F5F9] placeholder-[#64748B] focus:outline-none focus:border-[#3B82F6] resize-none leading-relaxed"
        />

        {planError && (
          <div className="px-2 py-1.5 rounded border border-red-900/60 bg-red-950/30 text-[11px] text-red-300 flex items-start justify-between gap-1.5">
            <span className="leading-snug">{planError}</span>
            <button
              type="button"
              onClick={() => setPlanError(null)}
              className="text-red-300 hover:text-white shrink-0 cursor-pointer"
            >
              <X className="w-3 h-3" />
            </button>
          </div>
        )}

        <div className="flex items-center gap-1.5">
          <button
            type="submit"
            disabled={planning || !goalInput.trim()}
            className="flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-md bg-[#3B82F6] hover:bg-[#2563EB] disabled:opacity-45 disabled:cursor-not-allowed text-xs font-medium text-white transition-colors whitespace-nowrap cursor-pointer"
          >
            {planning ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Sparkles className="w-3.5 h-3.5" />
            )}
            <span>{planning ? 'Planning...' : 'Break Down'}</span>
          </button>
          <button
            type="button"
            onClick={() => setShowAddForm((v) => !v)}
            title="Add sub-task manually"
            className={`inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-md border text-xs transition-colors whitespace-nowrap cursor-pointer ${
              showAddForm
                ? 'border-[#3B82F6] bg-[#3B82F6]/15 text-[#93C5FD]'
                : 'border-[#242A35] bg-[#181C24] text-[#CBD5E1] hover:border-[#333C4B]'
            }`}
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Step</span>
          </button>
        </div>
      </form>

      {/* Progress Bar + Quick Controls */}
      <div className="px-3 py-2.5 border-b border-[#242A35] bg-[#0F1218] space-y-2 shrink-0">
        <div className="flex items-center justify-between gap-2 text-[11px]">
          <span className="font-mono text-[#E2E8F0] tabular-nums">
            {counts.completed}/{counts.total} done ({counts.pct}%)
          </span>
          <div className="flex items-center gap-2 font-mono text-[10px] tabular-nums">
            {counts.inProgress > 0 && (
              <span className="text-[#60A5FA]">{counts.inProgress} active</span>
            )}
            {counts.blocked > 0 && (
              <span className="text-red-400">{counts.blocked} blocked</span>
            )}
          </div>
        </div>

        <div className="h-1.5 w-full rounded-full bg-[#0B0D11] border border-[#242A35] overflow-hidden flex">
          {counts.total > 0 && (
            <>
              <div
                className="h-full bg-emerald-500 transition-all duration-300"
                style={{ width: `${(counts.completed / counts.total) * 100}%` }}
              />
              <div
                className="h-full bg-[#3B82F6] transition-all duration-300"
                style={{ width: `${(counts.inProgress / counts.total) * 100}%` }}
              />
              <div
                className="h-full bg-red-500 transition-all duration-300"
                style={{ width: `${(counts.blocked / counts.total) * 100}%` }}
              />
            </>
          )}
        </div>

        <div className="flex items-center justify-between gap-1.5">
          <select
            aria-label="Filter sub-tasks by status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'all' | TaskStepStatus)}
            className="bg-[#181C24] border border-[#242A35] rounded px-2 py-1 text-[11px] text-[#CBD5E1] focus:outline-none focus:border-[#3B82F6]"
          >
            <option value="all">All ({counts.total})</option>
            <option value="pending">Pending ({counts.pending})</option>
            <option value="in_progress">In Progress ({counts.inProgress})</option>
            <option value="completed">Done ({counts.completed})</option>
            <option value="blocked">Blocked ({counts.blocked})</option>
          </select>

          <div className="flex items-center gap-1">
            {counts.completed > 0 && !activeRunningStepId && (
              <button
                type="button"
                onClick={handleClearCompleted}
                title="Remove completed sub-tasks"
                className="px-1.5 py-1 rounded border border-[#242A35] bg-[#181C24] hover:border-[#333C4B] text-[11px] text-[#94A3B8] hover:text-[#F1F5F9] transition-colors whitespace-nowrap cursor-pointer"
              >
                Prune
              </button>
            )}
            {(counts.completed > 0 || counts.blocked > 0) && !activeRunningStepId && (
              <button
                type="button"
                onClick={handleResetAllStatuses}
                title="Reset all sub-tasks back to pending"
                className="p-1 rounded border border-[#242A35] bg-[#181C24] hover:border-[#333C4B] text-[#94A3B8] hover:text-[#F1F5F9] transition-colors cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
              </button>
            )}
            {autoRunActive && onStopAutoRun ? (
              <button
                type="button"
                onClick={onStopAutoRun}
                title="Stop after current sub-task completes"
                className="inline-flex items-center gap-1 px-2 py-1 rounded bg-red-950/50 border border-red-800/60 hover:bg-red-950/80 text-[11px] font-medium text-red-200 transition-colors whitespace-nowrap cursor-pointer"
              >
                <Square className="w-3 h-3" />
                <span>Stop</span>
              </button>
            ) : (
              <>
                <button
                  type="button"
                  disabled={!nextPendingStep || Boolean(activeRunningStepId)}
                  onClick={() => {
                    if (nextPendingStep) onRunStepWithAgent(nextPendingStep);
                  }}
                  title={
                    nextPendingStep
                      ? `Run next pending step: ${nextPendingStep.title}`
                      : 'No pending steps left'
                  }
                  className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#181C24] border border-[#242A35] hover:border-[#3B82F6]/60 disabled:opacity-40 disabled:cursor-not-allowed text-[11px] font-medium text-[#CBD5E1] hover:text-[#F1F5F9] transition-colors whitespace-nowrap cursor-pointer"
                >
                  <Play className="w-3 h-3 text-[#60A5FA]" />
                  <span>Next</span>
                </button>
                {onRunAllPending && (
                  <button
                    type="button"
                    disabled={!nextPendingStep || Boolean(activeRunningStepId)}
                    onClick={onRunAllPending}
                    title={`Sequentially execute all ${counts.pending} pending sub-tasks with the agent`}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#181C24] border border-[#3B82F6]/50 hover:bg-[#3B82F6]/20 disabled:opacity-40 disabled:cursor-not-allowed text-[11px] font-medium text-[#93C5FD] transition-colors whitespace-nowrap cursor-pointer"
                  >
                    {activeRunningStepId ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <PlayCircle className="w-3 h-3" />
                    )}
                    <span>Run All</span>
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      </div>

      {/* Manual Add Form */}
      {showAddForm && (
        <form
          onSubmit={handleAddManualStep}
          className="p-3 border-b border-[#242A35] bg-[#141821] space-y-2 shrink-0"
        >
          <input
            type="text"
            value={newTitle}
            onChange={(e) => setNewTitle(e.target.value)}
            placeholder="Sub-task title (e.g. Add Zod validation)"
            className="w-full bg-[#0B0D11] border border-[#242A35] rounded px-2 py-1.5 text-xs text-[#F1F5F9] placeholder-[#64748B] focus:outline-none focus:border-[#3B82F6]"
          />
          <textarea
            rows={2}
            value={newDetail}
            onChange={(e) => setNewDetail(e.target.value)}
            placeholder="Implementation detail for the agent (optional)"
            className="w-full bg-[#0B0D11] border border-[#242A35] rounded px-2 py-1.5 text-[11px] text-[#E2E8F0] placeholder-[#64748B] focus:outline-none focus:border-[#3B82F6] resize-none"
          />
          <div className="flex items-center gap-1.5">
            <select
              value={newTargetFile}
              onChange={(e) => setNewTargetFile(e.target.value)}
              className="flex-1 min-w-0 bg-[#0B0D11] border border-[#242A35] rounded px-2 py-1 text-[11px] font-mono text-[#CBD5E1] focus:outline-none focus:border-[#3B82F6]"
            >
              <option value="">No target file</option>
              {files.map((f) => (
                <option key={f.id} value={f.path}>
                  {f.path}
                </option>
              ))}
            </select>
            <button
              type="submit"
              disabled={!newTitle.trim()}
              className="px-2.5 py-1 rounded bg-[#3B82F6] hover:bg-[#2563EB] disabled:opacity-45 text-[11px] font-medium text-white whitespace-nowrap cursor-pointer"
            >
              Add
            </button>
          </div>
        </form>
      )}

      {/* Checklist */}
      <div className="flex-1 overflow-y-auto p-3 space-y-2">
        {visibleSteps.length === 0 ? (
          <div className="py-8 px-3 text-center space-y-2 border border-dashed border-[#242A35] rounded-md bg-[#0B0D11]/60">
            <p className="text-xs font-medium text-[#CBD5E1]">
              {taskPlan.steps.length === 0
                ? 'No planned sub-tasks yet'
                : `No ${STATUS_META[statusFilter as TaskStepStatus]?.label.toLowerCase()} steps`}
            </p>
            <p className="text-[11px] text-[#64748B] leading-relaxed">
              {taskPlan.steps.length === 0
                ? 'Enter a high-level goal above and click Break Down to generate an executable checklist.'
                : 'Switch the status filter to view other steps in your plan.'}
            </p>
          </div>
        ) : (
          visibleSteps.map((step) => {
            const globalIdx = taskPlan.steps.findIndex((s) => s.id === step.id);
            const isRunning = activeRunningStepId === step.id;
            const isEditing = editingStepId === step.id;
            const meta = STATUS_META[step.status];
            const hasMatchingFile = Boolean(step.targetFile && filePathSet.has(step.targetFile));

            return (
              <div
                key={step.id}
                className={`rounded-md border p-2.5 space-y-2 transition-colors ${
                  isRunning
                    ? 'border-[#3B82F6] bg-[#181C24]'
                    : `${meta.borderClass} bg-[#0B0D11] hover:border-[#333C4B]`
                }`}
              >
                {isEditing ? (
                  <div className="space-y-1.5">
                    <input
                      type="text"
                      value={editTitle}
                      onChange={(e) => setEditTitle(e.target.value)}
                      className="w-full bg-[#12151B] border border-[#242A35] rounded px-2 py-1 text-xs text-[#F1F5F9] focus:outline-none focus:border-[#3B82F6]"
                    />
                    <textarea
                      rows={2}
                      value={editDetail}
                      onChange={(e) => setEditDetail(e.target.value)}
                      className="w-full bg-[#12151B] border border-[#242A35] rounded px-2 py-1 text-[11px] text-[#E2E8F0] focus:outline-none focus:border-[#3B82F6] resize-none"
                    />
                    <select
                      value={editTargetFile}
                      onChange={(e) => setEditTargetFile(e.target.value)}
                      className="w-full bg-[#12151B] border border-[#242A35] rounded px-2 py-1 text-[11px] font-mono text-[#CBD5E1] focus:outline-none focus:border-[#3B82F6]"
                    >
                      <option value="">No target file</option>
                      {files.map((f) => (
                        <option key={f.id} value={f.path}>
                          {f.path}
                        </option>
                      ))}
                    </select>
                    <div className="flex items-center justify-end gap-1.5 pt-0.5">
                      <button
                        type="button"
                        onClick={() => setEditingStepId(null)}
                        className="px-2 py-1 rounded text-[11px] text-[#94A3B8] hover:text-[#F1F5F9] cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        onClick={() => saveEditingStep(step.id)}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#3B82F6] hover:bg-[#2563EB] text-[11px] font-medium text-white cursor-pointer"
                      >
                        <Check className="w-3 h-3" />
                        <span>Save</span>
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="flex items-start gap-2">
                      <button
                        type="button"
                        onClick={() => handleCycleStatus(step)}
                        disabled={isRunning}
                        title={`Status: ${meta.label} (click to cycle)`}
                        className="mt-0.5 shrink-0 hover:opacity-80 disabled:cursor-wait cursor-pointer"
                      >
                        {renderStatusIcon(step)}
                      </button>

                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex items-start justify-between gap-1.5">
                          <p
                            className={`text-xs font-medium leading-snug ${
                              step.status === 'completed'
                                ? 'line-through text-[#64748B]'
                                : 'text-[#F1F5F9]'
                            }`}
                          >
                            <span className="font-mono text-[10px] text-[#64748B] mr-1.5 tabular-nums">
                              {String(globalIdx + 1).padStart(2, '0')}
                            </span>
                            {step.title}
                          </p>
                        </div>

                        {step.detail && (
                          <p className="text-[11px] text-[#94A3B8] leading-relaxed">
                            {step.detail}
                          </p>
                        )}
                      </div>
                    </div>

                    {step.targetFile && (
                      <div className="pl-5">
                        {hasMatchingFile ? (
                          <button
                            type="button"
                            onClick={() => onOpenFileByPath(step.targetFile!)}
                            className="inline-flex items-center gap-1 text-[11px] font-mono text-[#60A5FA] hover:underline truncate max-w-full cursor-pointer"
                          >
                            <FileCode2 className="w-3 h-3 shrink-0" />
                            <span className="truncate">{step.targetFile}</span>
                          </button>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-[11px] font-mono text-[#64748B] truncate max-w-full">
                            <FileCode2 className="w-3 h-3 shrink-0" />
                            <span className="truncate">{step.targetFile}</span>
                          </span>
                        )}
                      </div>
                    )}

                    {isRunning && (
                      <div className="ml-5 px-2 py-1.5 rounded bg-[#3B82F6]/10 border border-[#3B82F6]/40 flex items-center gap-1.5 text-[11px] text-[#93C5FD]">
                        <Loader2 className="w-3 h-3 animate-spin shrink-0 text-[#3B82F6]" />
                        <span className="truncate">
                          Agent {managedAgent.status}: {managedAgent.detail}
                        </span>
                      </div>
                    )}

                    {step.agentNote && !isRunning && (
                      <div className="ml-5 px-2 py-1.5 rounded bg-[#12151B] border border-[#242A35] text-[11px] text-[#CBD5E1] leading-snug">
                        <span className="text-[10px] font-mono uppercase tracking-wider text-[#64748B] block mb-0.5">
                          Agent Result
                        </span>
                        <p className="line-clamp-3">{step.agentNote}</p>
                      </div>
                    )}

                    <div className="pl-5 pt-0.5 flex items-center justify-between gap-1.5">
                      <select
                        aria-label={`Status for ${step.title}`}
                        value={step.status}
                        disabled={isRunning}
                        onChange={(e) =>
                          updateTaskStepStatus(step.id, e.target.value as TaskStepStatus)
                        }
                        className={`bg-[#12151B] border border-[#242A35] rounded px-1.5 py-0.5 text-[10px] font-mono focus:outline-none focus:border-[#3B82F6] ${meta.textClass}`}
                      >
                        <option value="pending">pending</option>
                        <option value="in_progress">in_progress</option>
                        <option value="completed">completed</option>
                        <option value="blocked">blocked</option>
                      </select>

                      <div className="flex items-center gap-0.5">
                        <button
                          type="button"
                          disabled={Boolean(activeRunningStepId)}
                          onClick={() => onRunStepWithAgent(step)}
                          title="Execute this sub-task with the Gemini Coding Agent"
                          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] font-medium text-[#60A5FA] hover:bg-[#3B82F6]/15 disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
                        >
                          {isRunning ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <Play className="w-3 h-3" />
                          )}
                          <span>{isRunning ? 'Running' : 'Run'}</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => handleMoveStep(step.id, -1)}
                          disabled={globalIdx <= 0}
                          title="Move up"
                          className="p-1 rounded text-[#64748B] hover:text-[#F1F5F9] disabled:opacity-30 cursor-pointer"
                        >
                          <ArrowUp className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleMoveStep(step.id, 1)}
                          disabled={globalIdx >= taskPlan.steps.length - 1}
                          title="Move down"
                          className="p-1 rounded text-[#64748B] hover:text-[#F1F5F9] disabled:opacity-30 cursor-pointer"
                        >
                          <ArrowDown className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => startEditingStep(step)}
                          title="Edit step"
                          className="p-1 rounded text-[#64748B] hover:text-[#F1F5F9] cursor-pointer"
                        >
                          <Pencil className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteStep(step.id)}
                          disabled={isRunning}
                          title="Delete step"
                          className="p-1 rounded text-[#64748B] hover:text-red-400 disabled:opacity-30 cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  </>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
