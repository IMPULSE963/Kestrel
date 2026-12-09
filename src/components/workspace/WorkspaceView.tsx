import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  BookOpen,
  Check,
  Copy,
  GitBranch,
  GitCommit,
  History,
  Loader2,
  RotateCcw,
  Save,
  Server,
  Settings2,
  ShieldCheck,
  TestTube2,
  Wand2,
  X,
  Zap,
} from 'lucide-react';
import { usePlatform } from '../../store/PlatformContext';
import { computeLineDiff } from '../../lib/diff';
import { estimateTokens, TokenSegment } from '../../lib/tokens';
import { DEFAULT_ZIP_OPTIONS, exportProjectAsZip, formatBytes } from '../../lib/zipExport';
import { useCollaborativeFile } from '../../hooks/useCollaborativeFile';
import { ContextTokenBar } from '../shared/ContextTokenBar';
import { AgentChatPanel, QueuedTaskRun } from './AgentChatPanel';
import { FilesystemNavigator } from './FilesystemNavigator';
import { GitHistoryView } from './GitHistoryView';
import { GitCommitModal } from './GitCommitModal';
import { TaskPlanner } from './TaskPlanner';
import { TestRunner } from './TestRunner';
import { WorkspaceSettingsModal } from './WorkspaceSettingsModal';
import { CollaborativeBar } from './CollaborativeBar';
import { WorkspaceBreadcrumbs } from './WorkspaceBreadcrumbs';
import {
  TaskStep,
  WorkspaceTestCaseResult,
  WorkspaceTestRunSummary,
  WorkspaceTestSuite,
} from '../../types';

type LeftTab = 'files' | 'tasks' | 'tests' | 'checkpoints' | 'skills';
type EditorMode = 'code' | 'diff' | 'history';

function isWorkspaceTestPath(filePath: string): boolean {
  const norm = filePath.replace(/\\/g, '/').toLowerCase();
  return (
    /\.(test|spec)\.(ts|tsx|js|mjs|cjs)$/.test(norm) ||
    (/^tests?\/.+\.(ts|tsx|js|mjs|cjs)$/.test(norm) && !norm.endsWith('.d.ts'))
  );
}

interface QuickProposal {
  action: string;
  summary: string;
  proposedCode?: string;
  notes?: string[];
  text?: string;
  latencyMs: number;
  totalTokens?: number;
  model: string;
}

export function WorkspaceView() {
  const {
    files,
    activeFile,
    setActiveFileId,
    updateFileContent,
    createFile,
    deleteFile,
    renameFile,
    checkpoints,
    createCheckpoint,
    restoreCheckpoint,
    skills,
    toggleSkill,
    mcpServers,
    toggleMcpServer,
    addMcpServer,
    removeMcpServer,
    threads,
    activeThread,
    createThread,
    tokenBudgetCap,
    setTokenBudgetCap,
    tokenBudgetConfig,
    workspaceChatDraft,
    workspaceAttachFile,
    quickAskModel,
    taskPlan,
    updateTaskStepStatus,
    promptSchema,
    workflowNodes,
    evalCases,
    recordTrace,
    pushToast,
    setManagedAgentActivity,
    exportPlatformSnapshot,
    resetPlatformState,
  } = usePlatform();

  const [leftTab, setLeftTab] = useState<LeftTab>('files');
  const [editorMode, setEditorMode] = useState<EditorMode>('code');
  const [directoryFocus, setDirectoryFocus] = useState<{ path: string; nonce: number } | null>(
    null
  );
  const [selectedCheckpointId, setSelectedCheckpointId] = useState<string | null>(
    checkpoints[0]?.id ?? null
  );
  const [queuedTask, setQueuedTask] = useState<QueuedTaskRun | null>(null);
  const [runningTaskStepId, setRunningTaskStepId] = useState<string | null>(null);
  const [autoRunTasks, setAutoRunTasks] = useState(false);
  const autoRunTasksRef = useRef(false);
  autoRunTasksRef.current = autoRunTasks;

  const [commitMessage, setCommitMessage] = useState('');
  const [draftingCommit, setDraftingCommit] = useState(false);
  const [commitModalOpen, setCommitModalOpen] = useState(false);
  const [settingsModalOpen, setSettingsModalOpen] = useState(false);
  const [exportingZip, setExportingZip] = useState(false);

  // Real-time Yjs CRDT collaboration room (synced with ?room= query param)
  const [collabRoomId, setCollabRoomId] = useState<string>(() => {
    try {
      const fromUrl = new URLSearchParams(window.location.search).get('room')?.trim();
      if (fromUrl) return fromUrl.slice(0, 48);
    } catch {
      // Ignore
    }
    return 'main';
  });
  const [copiedInvite, setCopiedInvite] = useState(false);
  const editorTextareaRef = useRef<HTMLTextAreaElement | null>(null);

  const handleRemoteFileContent = useCallback(
    (mergedContent: string) => {
      updateFileContent(activeFile.id, mergedContent);
    },
    [activeFile.id, updateFileContent]
  );

  const collab = useCollaborativeFile({
    roomId: collabRoomId,
    filePath: activeFile.path,
    currentContent: activeFile.content,
    onRemoteContentChange: handleRemoteFileContent,
    textareaRef: editorTextareaRef,
  });

  const handleChangeCollabRoom = (nextRoom: string) => {
    setCollabRoomId(nextRoom);
    try {
      const url = new URL(window.location.href);
      url.searchParams.set('room', nextRoom);
      window.history.replaceState({}, '', url.toString());
    } catch {
      // Ignore history errors in sandboxed iframes
    }
    pushToast(`Joined collaborative room "${nextRoom}"`, 'info');
  };

  const handleCopyInviteLink = async () => {
    try {
      const url = new URL(window.location.href);
      url.searchParams.set('room', collabRoomId);
      await navigator.clipboard.writeText(url.toString());
      setCopiedInvite(true);
      pushToast(`Copied room link for "${collabRoomId}"`, 'success');
      window.setTimeout(() => setCopiedInvite(false), 1800);
    } catch {
      pushToast('Failed to copy collaboration link', 'error');
    }
  };

  const remotePeersByLine = useMemo(() => {
    const map = new Map<number, typeof collab.remotePeers>();
    for (const peer of collab.remotePeers) {
      const list = map.get(peer.line) || [];
      list.push(peer);
      map.set(peer.line, list);
    }
    return map;
  }, [collab.remotePeers]);

  const [newMcpName, setNewMcpName] = useState('');
  const [newMcpUrl, setNewMcpUrl] = useState('');
  const [newMcpTools, setNewMcpTools] = useState('');
  const [copiedSkillId, setCopiedSkillId] = useState<string | null>(null);

  const [quickLoading, setQuickLoading] = useState<string | null>(null);
  const [quickError, setQuickError] = useState<string | null>(null);
  const [proposal, setProposal] = useState<QuickProposal | null>(null);

  const completedTaskCount = useMemo(
    () => taskPlan.steps.filter((s) => s.status === 'completed').length,
    [taskPlan.steps]
  );

  // Real-time Workspace Test Runner state
  const [suiteResultsById, setSuiteResultsById] = useState<Record<string, WorkspaceTestSuite>>({});
  const [testRunSummary, setTestRunSummary] = useState<WorkspaceTestRunSummary>({
    runId: '',
    totalSuites: 0,
    totalTests: 0,
    passed: 0,
    failed: 0,
    skipped: 0,
    durationMs: 0,
    status: 'idle',
  });
  const [runningTests, setRunningTests] = useState(false);
  const [watchTestsOnEdit, setWatchTestsOnEdit] = useState(false);
  const [includeIntegritySuite, setIncludeIntegritySuite] = useState(true);
  const testAbortRef = useRef<AbortController | null>(null);

  const testSuites = useMemo<WorkspaceTestSuite[]>(() => {
    const unitFiles = files
      .filter((f) => isWorkspaceTestPath(f.path))
      .sort((a, b) => a.path.localeCompare(b.path));

    const list: WorkspaceTestSuite[] = unitFiles.map((f) => {
      const id = `suite:${f.path}`;
      const existing = suiteResultsById[id];
      if (existing) return existing;
      return {
        id,
        name: f.path.split('/').pop() || f.path,
        filePath: f.path,
        kind: 'unit',
        status: 'idle',
        passedCount: 0,
        failedCount: 0,
        skippedCount: 0,
        tests: [],
        logs: [],
      };
    });

    if (includeIntegritySuite) {
      const integrityId = 'suite:__integrity__';
      list.push(
        suiteResultsById[integrityId] || {
          id: integrityId,
          name: 'Workspace Integrity & SDK Compliance',
          filePath: '__integrity__',
          kind: 'integrity',
          status: 'idle',
          passedCount: 0,
          failedCount: 0,
          skippedCount: 0,
          tests: [],
          logs: [],
        }
      );
    }

    return list;
  }, [files, suiteResultsById, includeIntegritySuite]);

  const handleStopTests = useCallback(() => {
    if (testAbortRef.current) {
      testAbortRef.current.abort();
      testAbortRef.current = null;
    }
    setRunningTests(false);
    setManagedAgentActivity('idle');
    setTestRunSummary((prev) =>
      prev.status === 'running'
        ? {
            ...prev,
            status: prev.failed > 0 ? 'failed' : 'idle',
            activeTestName: undefined,
          }
        : prev
    );
  }, [setManagedAgentActivity]);

  const handleRunTestSuites = useCallback(
    async (targetSuitePaths?: string[], filterPattern?: string) => {
      if (runningTests) return;

      const controller = new AbortController();
      testAbortRef.current = controller;
      setRunningTests(true);
      setManagedAgentActivity('active', 'Executing workspace test suites in real-time');

      const startedIso = new Date().toISOString();
      const targetSet =
        targetSuitePaths && targetSuitePaths.length > 0 ? new Set(targetSuitePaths) : null;

      // Reset targeted suites immediately so live progress starts crisp
      setSuiteResultsById((prev) => {
        const next = { ...prev };
        for (const s of testSuites) {
          if (!targetSet || targetSet.has(s.filePath)) {
            next[s.id] = {
              ...s,
              status: 'running',
              durationMs: undefined,
              passedCount: 0,
              failedCount: 0,
              skippedCount: 0,
              tests: [],
              logs: [],
            };
          }
        }
        return next;
      });

      setTestRunSummary({
        runId: `run-${Date.now()}`,
        totalSuites: targetSet ? targetSet.size : testSuites.length,
        totalTests: 0,
        passed: 0,
        failed: 0,
        skipped: 0,
        durationMs: 0,
        status: 'running',
        activeTestName: 'Compiling workspace modules...',
        startedAt: startedIso,
      });

      try {
        const res = await fetch('/api/workspace/tests/run', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            files: files.map((f) => ({ path: f.path, content: f.content, language: f.language })),
            targetSuitePaths,
            includeIntegritySuite,
            filterPattern,
          }),
        });

        if (!res.ok || !res.body) {
          throw new Error(`Test runner endpoint returned ${res.status}`);
        }

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const frames = buffer.split('\n\n');
          buffer = frames.pop() || '';

          for (const frame of frames) {
            const line = frame
              .split('\n')
              .find((l) => l.startsWith('data:'));
            if (!line) continue;
            const rawJson = line.slice(5).trim();
            if (!rawJson) continue;

            let evt: any;
            try {
              evt = JSON.parse(rawJson);
            } catch {
              continue;
            }

            if (evt.type === 'suite-start') {
              setSuiteResultsById((prev) => ({
                ...prev,
                [evt.suiteId]: {
                  id: evt.suiteId,
                  name: evt.name,
                  filePath: evt.filePath,
                  kind: evt.kind,
                  status: 'running',
                  passedCount: 0,
                  failedCount: 0,
                  skippedCount: 0,
                  tests: [],
                  logs: [],
                },
              }));
            } else if (evt.type === 'test-start') {
              setTestRunSummary((prev) => ({
                ...prev,
                totalTests: prev.totalTests + 1,
                activeTestName: evt.fullName || evt.title,
              }));
              setSuiteResultsById((prev) => {
                const suite = prev[evt.suiteId];
                if (!suite) return prev;
                const nextCase: WorkspaceTestCaseResult = {
                  id: evt.testId,
                  suiteId: evt.suiteId,
                  suitePath: suite.filePath,
                  title: evt.title,
                  fullName: evt.fullName,
                  status: 'running',
                };
                return {
                  ...prev,
                  [evt.suiteId]: {
                    ...suite,
                    tests: [...suite.tests, nextCase],
                  },
                };
              });
            } else if (evt.type === 'test-result') {
              setTestRunSummary((prev) => ({
                ...prev,
                passed: prev.passed + (evt.status === 'passed' ? 1 : 0),
                failed: prev.failed + (evt.status === 'failed' ? 1 : 0),
                skipped: prev.skipped + (evt.status === 'skipped' ? 1 : 0),
              }));
              setSuiteResultsById((prev) => {
                const suite = prev[evt.suiteId];
                if (!suite) return prev;
                const updatedTests = suite.tests.map((t) =>
                  t.id === evt.testId
                    ? {
                        ...t,
                        status: evt.status,
                        durationMs: evt.durationMs,
                        error: evt.error,
                      }
                    : t
                );
                return {
                  ...prev,
                  [evt.suiteId]: {
                    ...suite,
                    passedCount: updatedTests.filter((t) => t.status === 'passed').length,
                    failedCount: updatedTests.filter((t) => t.status === 'failed').length,
                    skippedCount: updatedTests.filter((t) => t.status === 'skipped').length,
                    tests: updatedTests,
                  },
                };
              });
            } else if (evt.type === 'log') {
              setSuiteResultsById((prev) => {
                const suite = prev[evt.suiteId];
                if (!suite) return prev;
                return {
                  ...prev,
                  [evt.suiteId]: {
                    ...suite,
                    logs: [...suite.logs.slice(-49), { level: evt.level || 'info', text: evt.text }],
                  },
                };
              });
            } else if (evt.type === 'suite-complete') {
              setSuiteResultsById((prev) => {
                const suite = prev[evt.suiteId];
                if (!suite) return prev;
                return {
                  ...prev,
                  [evt.suiteId]: {
                    ...suite,
                    status: evt.status,
                    durationMs: evt.durationMs,
                    passedCount: evt.passedCount,
                    failedCount: evt.failedCount,
                    skippedCount: evt.skippedCount,
                  },
                };
              });
            } else if (evt.type === 'run-complete') {
              setTestRunSummary({
                runId: evt.runId,
                totalSuites: testSuites.length,
                totalTests: evt.totalTests,
                passed: evt.passed,
                failed: evt.failed,
                skipped: evt.skipped,
                durationMs: evt.durationMs,
                status: evt.status,
                startedAt: startedIso,
                finishedAt: new Date().toISOString(),
              });
              recordTrace({
                pillar: 'workspace',
                action: 'Workspace Test Suite Run',
                model: quickAskModel,
                latencyMs: evt.durationMs || 0,
                status: evt.failed > 0 ? 'error' : 'ok',
                requestSummary: `${targetSet ? targetSuitePaths?.join(', ') : 'All suites'}`,
                responseSummary: `${evt.passed} passed, ${evt.failed} failed, ${evt.skipped} skipped (${evt.durationMs}ms)`,
                error: evt.failed > 0 ? `${evt.failed} test failure(s)` : undefined,
              });
            } else if (evt.type === 'error') {
              throw new Error(evt.message || 'Test runner stream failed.');
            }
          }
        }
      } catch (err: any) {
        if (err?.name !== 'AbortError') {
          const msg = err instanceof Error ? err.message : 'Test execution failed.';
          pushToast(msg, 'error');
          setTestRunSummary((prev) => ({
            ...prev,
            status: 'failed',
            activeTestName: undefined,
          }));
        }
      } finally {
        testAbortRef.current = null;
        setRunningTests(false);
        setManagedAgentActivity('idle');
      }
    },
    [
      runningTests,
      files,
      includeIntegritySuite,
      testSuites,
      quickAskModel,
      recordTrace,
      pushToast,
      setManagedAgentActivity,
    ]
  );

  // Real-time Watch Mode: re-run tests automatically (debounced) when workspace code changes
  const watchMountedRef = useRef(false);
  useEffect(() => {
    if (!watchTestsOnEdit) {
      watchMountedRef.current = false;
      return;
    }
    if (!watchMountedRef.current) {
      watchMountedRef.current = true;
      return;
    }
    const timer = window.setTimeout(() => {
      if (!runningTests) {
        void handleRunTestSuites();
      }
    }, 750);
    return () => window.clearTimeout(timer);
    // Intentionally watch file content snapshots without re-triggering on run state changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [watchTestsOnEdit, files]);

  const handleCreateTestFile = (filePath: string) => {
    const existing = files.find((f) => f.path === filePath);
    if (existing) {
      setActiveFileId(existing.id);
      setEditorMode('code');
      pushToast(`Opened existing ${filePath}`, 'info');
      return;
    }
    const starter = `describe('${filePath}', () => {\n  it('passes baseline assertion', () => {\n    expect(1 + 1).toBe(2);\n  });\n});\n`;
    createFile(filePath, starter);
    setEditorMode('code');
    pushToast(`Created test suite ${filePath}`, 'success');
  };

  const handleFixTestFailureWithAgent = (
    suite: WorkspaceTestSuite,
    testCase: WorkspaceTestCaseResult
  ) => {
    if (suite.kind === 'unit') {
      const target = files.find((f) => f.path === suite.filePath);
      if (target) {
        setActiveFileId(target.id);
        setEditorMode('code');
      }
    }
    setQueuedTask({
      runId: `fix-test-${Date.now()}`,
      stepId: testCase.id,
      title: `Fix test: ${testCase.title}`,
      targetFilePath: suite.kind === 'unit' ? suite.filePath : activeFile.path,
      prompt: [
        `Fix the failing test in ${suite.kind === 'unit' ? suite.filePath : 'workspace checks'}:`,
        `Test: ${testCase.fullName}`,
        `Error: ${testCase.error || 'Assertion failed'}`,
        'Explain the root cause and provide the corrected implementation.',
      ].join('\n'),
    });
  };

  const handleRunStepWithAgent = (step: TaskStep, force = false) => {
    if (runningTaskStepId && !force) return;

    if (step.targetFile) {
      const target = files.find((f) => f.path === step.targetFile);
      if (target) {
        setActiveFileId(target.id);
        setProposal(null);
        setEditorMode('code');
      }
    }

    updateTaskStepStatus(step.id, 'in_progress');
    setRunningTaskStepId(step.id);

    const promptLines = [
      `Execute task plan sub-task: "${step.title}"`,
      taskPlan.goal ? `Overall goal: ${taskPlan.goal}` : '',
      step.detail ? `Instructions: ${step.detail}` : '',
      step.targetFile ? `Target file: ${step.targetFile}` : '',
      'Provide clear, complete code changes ready to apply to the file.',
    ].filter(Boolean);

    setQueuedTask({
      runId: `run-${Date.now()}`,
      stepId: step.id,
      title: step.title,
      targetFilePath: step.targetFile,
      prompt: promptLines.join('\n'),
    });
  };

  const handleRunAllPendingTasks = () => {
    if (runningTaskStepId) return;
    const firstPending = taskPlan.steps.find((s) => s.status === 'pending');
    if (!firstPending) return;
    setAutoRunTasks(true);
    autoRunTasksRef.current = true;
    handleRunStepWithAgent(firstPending);
  };

  const handleStopAutoRunTasks = () => {
    setAutoRunTasks(false);
    autoRunTasksRef.current = false;
    pushToast('Auto-run paused after current sub-task', 'info');
  };

  const handleTaskSettled = (
    stepId: string,
    outcome: 'completed' | 'blocked',
    note: string
  ) => {
    updateTaskStepStatus(stepId, outcome, note);
    setRunningTaskStepId(null);

    if (outcome === 'blocked') {
      setAutoRunTasks(false);
      autoRunTasksRef.current = false;
      pushToast('Planned sub-task blocked due to agent error', 'error');
      return;
    }

    if (autoRunTasksRef.current) {
      const nextStep = taskPlan.steps.find(
        (s) => s.id !== stepId && s.status === 'pending'
      );
      if (nextStep) {
        window.setTimeout(() => {
          if (autoRunTasksRef.current) {
            handleRunStepWithAgent(nextStep, true);
          }
        }, 250);
        return;
      }
      setAutoRunTasks(false);
      autoRunTasksRef.current = false;
      pushToast('All planned sub-tasks completed by agent', 'success');
      return;
    }

    pushToast('Agent completed planned sub-task', 'success');
  };

  const latestCheckpoint = checkpoints[0];

  const modifiedPaths = useMemo(() => {
    const set = new Set<string>();
    const baseFiles = latestCheckpoint?.files || {};
    const workingPaths = new Set<string>();
    for (const file of files) {
      workingPaths.add(file.path);
      if (baseFiles[file.path] !== file.content) {
        set.add(file.path);
      }
    }
    for (const basePath of Object.keys(baseFiles)) {
      if (!workingPaths.has(basePath)) {
        set.add(basePath);
      }
    }
    return set;
  }, [files, latestCheckpoint]);

  const checkpointDiff = useMemo(() => {
    const base = latestCheckpoint?.files[activeFile.path] ?? '';
    return computeLineDiff(base, activeFile.content);
  }, [latestCheckpoint, activeFile]);

  const proposalDiff = useMemo(() => {
    if (!proposal?.proposedCode) return [];
    return computeLineDiff(activeFile.content, proposal.proposedCode);
  }, [activeFile.content, proposal]);

  const lineCount = activeFile.content.split('\n').length;

  const runQuickAction = async (
    action: 'explain' | 'refactor' | 'fix-bugs' | 'check-deprecated' | 'generate-tests'
  ) => {
    if (quickLoading) return;
    setQuickLoading(action);
    setQuickError(null);
    setManagedAgentActivity('thinking', `Running Quick Action: ${action} (${activeFile.path})`);

    try {
      const selectedModel = quickAskModel;
      const res = await fetch('/api/quick-action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action,
          code: activeFile.content,
          filePath: activeFile.path,
          language: activeFile.language,
          model: selectedModel,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Quick action failed.');
      }

      const resolvedModel = data.model || selectedModel;
      setProposal({
        action,
        summary: data.summary || `${action} completed`,
        proposedCode: data.proposedCode,
        notes: data.notes,
        text: data.text,
        latencyMs: data.latencyMs,
        totalTokens: data.totalTokens,
        model: resolvedModel,
      });

      recordTrace({
        pillar: 'workspace',
        action: `Quick Action: ${action}`,
        model: resolvedModel,
        interactionId: data.interactionId,
        latencyMs: data.latencyMs,
        totalTokens: data.totalTokens,
        status: 'ok',
        requestSummary: `${action} on ${activeFile.path}`,
        responseSummary: (data.summary || data.text || '').slice(0, 240),
        steps: data.steps,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Quick action failed.';
      setQuickError(msg);
      recordTrace({
        pillar: 'workspace',
        action: `Quick Action: ${action}`,
        model: quickAskModel,
        latencyMs: 0,
        status: 'error',
        requestSummary: `${action} on ${activeFile.path}`,
        responseSummary: '',
        error: msg,
      });
    } finally {
      setQuickLoading(null);
      setManagedAgentActivity('idle');
    }
  };

  const handleDraftCommitMessage = async () => {
    if (draftingCommit) return;
    setDraftingCommit(true);
    try {
      const summaryContext =
        modifiedPaths.size > 0
          ? Array.from(modifiedPaths)
              .map((p) => {
                const file = files.find((f) => f.path === p);
                return `Modified ${p} (${file?.content.split('\n').length || 0} lines):\n${file?.content.slice(0, 600) || ''}`;
              })
              .join('\n\n')
          : `Active file ${activeFile.path}:\n${activeFile.content.slice(0, 600)}`;

      const selectedModel = quickAskModel;
      const res = await fetch('/api/quick-action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'commit-message',
          filePath: activeFile.path,
          extraContext: summaryContext,
          model: selectedModel,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to draft commit message.');
      const cleanMsg = String(data.text || '')
        .replace(/^["'`]+|["'`]+$/g, '')
        .split('\n')[0]
        .trim();
      setCommitMessage(cleanMsg || 'chore(workspace): update project files');
      recordTrace({
        pillar: 'workspace',
        action: 'Draft Commit Message',
        model: data.model || selectedModel,
        interactionId: data.interactionId,
        latencyMs: data.latencyMs,
        totalTokens: data.totalTokens,
        status: 'ok',
        requestSummary: `Diff summary for ${modifiedPaths.size} modified files`,
        responseSummary: cleanMsg,
      });
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Commit draft failed', 'error');
    } finally {
      setDraftingCommit(false);
    }
  };

  const handleExportSnapshot = () => {
    const json = exportPlatformSnapshot();
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `kestrel-workspace-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    pushToast('Exported workspace snapshot JSON', 'success');
  };

  const handleQuickExportZip = async () => {
    if (exportingZip) return;
    setExportingZip(true);
    try {
      const result = await exportProjectAsZip(
        {
          files,
          activeFilePath: activeFile.path,
          checkpoints,
          skills,
          mcpServers,
          threads,
          activeThreadId: activeThread.id,
          workspaceAttachFile,
          quickAskModel,
          tokenBudgetConfig,
          taskPlan,
          promptSchema,
          workflowNodes,
          evalCases,
        },
        {
          ...DEFAULT_ZIP_OPTIONS,
          archiveName: `kestrel-project-${new Date().toISOString().slice(0, 10)}`,
        }
      );
      pushToast(
        `Exported ${result.filename} (${result.entryCount} entries · ${formatBytes(
          result.zipSizeBytes
        )})`,
        'success'
      );
    } catch (err) {
      pushToast(
        err instanceof Error ? err.message : 'Failed to export ZIP archive.',
        'error'
      );
    } finally {
      setExportingZip(false);
    }
  };

  const handleAddMcp = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newMcpName.trim() || !newMcpUrl.trim()) return;
    const tools = newMcpTools
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    addMcpServer(newMcpName, newMcpUrl, tools);
    setNewMcpName('');
    setNewMcpUrl('');
    setNewMcpTools('');
    pushToast('Added MCP server configuration', 'success');
  };

  const workspaceTokenTelemetry = useMemo(() => {
    const agentsMd = files.find((f) => f.path === 'AGENTS.md')?.content || '';
    const enabledSkillNames = skills.filter((s) => s.enabled).map((s) => s.name);
    const rulesText = `${activeThread.customSystemInstruction}\n${agentsMd}\n${enabledSkillNames.join(', ')}`;
    const fileText = workspaceAttachFile ? activeFile.content : '';
    const threadText =
      activeThread.messages.map((m) => m.text).join('\n') +
      (workspaceChatDraft ? `\n${workspaceChatDraft}` : '');

    const segments: TokenSegment[] = [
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

    const lastTurnTokens = [...activeThread.messages]
      .reverse()
      .find((m) => typeof m.totalTokens === 'number')?.totalTokens;

    return {
      segments,
      rawContext: `${rulesText}\n\n${fileText}\n\n${threadText}`.trim(),
      lastTurnTokens,
    };
  }, [
    files,
    skills,
    activeThread,
    activeFile,
    workspaceAttachFile,
    workspaceChatDraft,
  ]);

  return (
    <div className="h-full flex flex-col bg-[#0B0D11] overflow-hidden">
      <ContextTokenBar
        scopeLabel="Workspace Context"
        model={activeThread.model}
        segments={workspaceTokenTelemetry.segments}
        rawContextForVerify={workspaceTokenTelemetry.rawContext}
        customBudgetCap={tokenBudgetCap}
        onChangeBudgetCap={setTokenBudgetCap}
        lastReportedApiTokens={workspaceTokenTelemetry.lastTurnTokens}
        warningActionLabel="New Chat Thread"
        onWarningAction={() => {
          createThread();
          pushToast('Started a fresh thread to free context tokens', 'info');
        }}
      />

      <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-[308px_minmax(0,1fr)_400px] bg-[#0B0D11] overflow-hidden">
        {/* LEFT RAIL: Files / Tasks / Tests / Checkpoints / Skills & MCP */}
        <aside className="flex flex-col bg-[#12151B] border-r border-[#242A35] min-h-0 overflow-hidden">
        {/* Segmented Tabs */}
        <div className="p-2 border-b border-[#242A35]">
          <div className="grid grid-cols-5 gap-0.5 p-0.5 rounded-md bg-[#0B0D11] border border-[#242A35]">
            <button
              type="button"
              onClick={() => setLeftTab('files')}
              className={`px-1 py-1.5 rounded text-[11px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
                leftTab === 'files'
                  ? 'bg-[#181C24] text-[#F1F5F9]'
                  : 'text-[#94A3B8] hover:text-[#F1F5F9]'
              }`}
            >
              Files
            </button>
            <button
              type="button"
              onClick={() => setLeftTab('tasks')}
              title={`${completedTaskCount} of ${taskPlan.steps.length} tasks completed`}
              className={`px-1 py-1.5 rounded text-[11px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
                leftTab === 'tasks'
                  ? 'bg-[#181C24] text-[#F1F5F9]'
                  : 'text-[#94A3B8] hover:text-[#F1F5F9]'
              }`}
            >
              Tasks
              {taskPlan.steps.length > 0 && (
                <span className="ml-0.5 font-mono text-[10px] text-[#64748B] tabular-nums">
                  {completedTaskCount}/{taskPlan.steps.length}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => setLeftTab('tests')}
              title="Real-time Workspace Test Runner"
              className={`px-1 py-1.5 rounded text-[11px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
                leftTab === 'tests'
                  ? 'bg-[#181C24] text-[#F1F5F9]'
                  : 'text-[#94A3B8] hover:text-[#F1F5F9]'
              }`}
            >
              Tests
              {testRunSummary.failed > 0 ? (
                <span className="ml-0.5 font-mono text-[10px] text-red-400 tabular-nums">
                  {testRunSummary.failed}
                </span>
              ) : testRunSummary.passed > 0 ? (
                <span className="ml-0.5 font-mono text-[10px] text-emerald-400 tabular-nums">
                  {testRunSummary.passed}
                </span>
              ) : null}
            </button>
            <button
              type="button"
              onClick={() => setLeftTab('checkpoints')}
              className={`px-1 py-1.5 rounded text-[11px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
                leftTab === 'checkpoints'
                  ? 'bg-[#181C24] text-[#F1F5F9]'
                  : 'text-[#94A3B8] hover:text-[#F1F5F9]'
              }`}
            >
              Git
              {modifiedPaths.size > 0 && (
                <span className="ml-0.5 font-mono text-[10px] text-[#60A5FA] tabular-nums">
                  {modifiedPaths.size}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => setLeftTab('skills')}
              className={`px-1 py-1.5 rounded text-[11px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
                leftTab === 'skills'
                  ? 'bg-[#181C24] text-[#F1F5F9]'
                  : 'text-[#94A3B8] hover:text-[#F1F5F9]'
              }`}
            >
              Skills
            </button>
          </div>
        </div>

        {/* TAB: FILES */}
        {leftTab === 'files' && (
          <FilesystemNavigator
            files={files}
            activeFileId={activeFile.id}
            modifiedPaths={modifiedPaths}
            directoryFocus={directoryFocus}
            onSelectFile={(fileId) => {
              setActiveFileId(fileId);
              setProposal(null);
            }}
            onCreateFile={createFile}
            onRenameFile={renameFile}
            onDeleteFile={deleteFile}
            onExportZip={handleQuickExportZip}
            exportingZip={exportingZip}
            onOpenWorkspaceSettings={() => setSettingsModalOpen(true)}
            onResetWorkspace={resetPlatformState}
          />
        )}

        {/* TAB: TASK PLANNER */}
        {leftTab === 'tasks' && (
          <TaskPlanner
            activeRunningStepId={runningTaskStepId}
            autoRunActive={autoRunTasks}
            onRunStepWithAgent={handleRunStepWithAgent}
            onRunAllPending={handleRunAllPendingTasks}
            onStopAutoRun={handleStopAutoRunTasks}
            onOpenFileByPath={(path) => {
              const match = files.find((f) => f.path === path);
              if (match) {
                setActiveFileId(match.id);
                setProposal(null);
                setEditorMode('code');
              }
            }}
          />
        )}

        {/* TAB: REAL-TIME TEST RUNNER */}
        {leftTab === 'tests' && (
          <TestRunner
            suites={testSuites}
            summary={testRunSummary}
            isRunning={runningTests}
            watchOnEdit={watchTestsOnEdit}
            includeIntegritySuite={includeIntegritySuite}
            onToggleWatchOnEdit={() => setWatchTestsOnEdit((v) => !v)}
            onToggleIntegritySuite={() => setIncludeIntegritySuite((v) => !v)}
            onRunSuites={(targetPaths, filterPat) => void handleRunTestSuites(targetPaths, filterPat)}
            onStopRun={handleStopTests}
            onClearResults={() => {
              setSuiteResultsById({});
              setTestRunSummary({
                runId: '',
                totalSuites: testSuites.length,
                totalTests: 0,
                passed: 0,
                failed: 0,
                skipped: 0,
                durationMs: 0,
                status: 'idle',
              });
            }}
            onOpenFileByPath={(path) => {
              const match = files.find((f) => f.path === path);
              if (match) {
                setActiveFileId(match.id);
                setProposal(null);
                setEditorMode('code');
              }
            }}
            onCreateTestFile={handleCreateTestFile}
            onFixFailureWithAgent={handleFixTestFailureWithAgent}
          />
        )}

        {/* TAB: CHECKPOINTS & GIT */}
        {leftTab === 'checkpoints' && (
          <div className="flex-1 overflow-y-auto p-3 space-y-4">
            <button
              type="button"
              onClick={() => setCommitModalOpen(true)}
              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-md bg-[#3B82F6] hover:bg-[#2563EB] text-xs font-medium text-white transition-colors cursor-pointer"
            >
              <GitCommit className="w-3.5 h-3.5" />
              <span>
                Stage &amp; Commit{modifiedPaths.size > 0 ? ` (${modifiedPaths.size})` : ''}
              </span>
            </button>

            <div className="space-y-2 border-t border-[#242A35] pt-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-[#F1F5F9]">Quick Snapshot</span>
                <span className="text-[11px] font-mono text-[#64748B] tabular-nums">
                  {modifiedPaths.size} changed
                </span>
              </div>
              <textarea
                rows={2}
                value={commitMessage}
                onChange={(e) => setCommitMessage(e.target.value)}
                placeholder="feat(agent): refine interactions handler"
                className="w-full bg-[#0B0D11] border border-[#242A35] rounded-md px-2.5 py-2 text-xs text-[#F1F5F9] placeholder-[#64748B] focus:outline-none focus:border-[#3B82F6] resize-none"
              />
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleDraftCommitMessage}
                  disabled={draftingCommit}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-md border border-[#242A35] bg-[#181C24] hover:border-[#333C4B] text-xs text-[#E2E8F0] transition-colors cursor-pointer"
                >
                  {draftingCommit ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-[#3B82F6]" />
                  ) : (
                    <Zap className="w-3.5 h-3.5 text-[#60A5FA]" />
                  )}
                  <span>Draft Msg</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    createCheckpoint(commitMessage || 'chore(workspace): manual snapshot');
                    setCommitMessage('');
                  }}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-md bg-[#3B82F6] hover:bg-[#2563EB] text-xs font-medium text-white transition-colors cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>Save</span>
                </button>
              </div>
            </div>

            <div className="border-t border-[#242A35] pt-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-medium text-[#94A3B8]">
                  <History className="w-3.5 h-3.5" />
                  <span>Commit History</span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    if (!selectedCheckpointId && checkpoints[0]) {
                      setSelectedCheckpointId(checkpoints[0].id);
                    }
                    setEditorMode('history');
                  }}
                  className="text-[11px] text-[#60A5FA] hover:underline cursor-pointer"
                >
                  Open History
                </button>
              </div>
              <div className="space-y-2">
                {checkpoints.map((cp, index) => {
                  const isSelected = editorMode === 'history' && selectedCheckpointId === cp.id;
                  const shortHash =
                    cp.shortHash || cp.id.replace(/[^a-zA-Z0-9]/g, '').slice(-7).padStart(7, '0');
                  return (
                    <div
                      key={cp.id}
                      className={`p-2.5 rounded-md border transition-colors space-y-1.5 ${
                        isSelected
                          ? 'border-[#3B82F6] bg-[#181C24]'
                          : 'border-[#242A35] bg-[#0B0D11] hover:border-[#333C4B]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedCheckpointId(cp.id);
                          setEditorMode('history');
                        }}
                        className="w-full text-left space-y-1 cursor-pointer"
                      >
                        <div className="flex items-center justify-between gap-1.5">
                          <span className="font-mono text-[11px] text-[#60A5FA]">{shortHash}</span>
                          <div className="flex items-center gap-1">
                            {index === 0 && (
                              <span className="font-mono text-[9px] text-[#60A5FA] px-1 rounded bg-[#3B82F6]/15">
                                HEAD
                              </span>
                            )}
                            {cp.source === 'agent' && (
                              <span className="font-mono text-[9px] text-indigo-300 px-1 rounded bg-indigo-950/60">
                                agent
                              </span>
                            )}
                          </div>
                        </div>
                        <p className="text-xs text-[#F1F5F9] leading-snug line-clamp-2">
                          {cp.message}
                        </p>
                      </button>
                      <div className="flex items-center justify-between text-[11px] text-[#64748B] font-mono tabular-nums">
                        <span>{new Date(cp.timestamp).toLocaleTimeString()}</span>
                        <span>{Object.keys(cp.files).length} files</span>
                      </div>
                      <div className="flex items-center justify-between gap-2 pt-0.5">
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedCheckpointId(cp.id);
                            setEditorMode('history');
                          }}
                          className="text-[11px] text-[#94A3B8] hover:text-[#F1F5F9] cursor-pointer"
                        >
                          Browse files
                        </button>
                        {index > 0 && (
                          <button
                            type="button"
                            onClick={() => restoreCheckpoint(cp.id)}
                            className="inline-flex items-center gap-1 text-[11px] text-[#60A5FA] hover:underline cursor-pointer"
                          >
                            <RotateCcw className="w-3 h-3" />
                            <span>Revert all</span>
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {/* TAB: SKILLS, RULES & MCP */}
        {leftTab === 'skills' && (
          <div className="flex-1 overflow-y-auto p-3 space-y-4">
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-[#F1F5F9]">Gemini Agent Skills</span>
                <button
                  type="button"
                  onClick={() => {
                    const agentsMd = files.find((f) => f.path === 'AGENTS.md');
                    if (agentsMd) setActiveFileId(agentsMd.id);
                  }}
                  className="text-[11px] text-[#60A5FA] hover:underline cursor-pointer"
                >
                  Edit AGENTS.md
                </button>
              </div>
              <div className="space-y-2">
                {skills.map((skill) => (
                  <div
                    key={skill.id}
                    className="p-2.5 rounded-md border border-[#242A35] bg-[#0B0D11] space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-mono font-medium text-[#F1F5F9] truncate">
                        {skill.name}
                      </span>
                      <button
                        type="button"
                        onClick={() => toggleSkill(skill.id)}
                        className={`px-2 py-0.5 rounded text-[11px] font-medium transition-colors cursor-pointer ${
                          skill.enabled
                            ? 'bg-emerald-950/60 text-emerald-400 border border-emerald-800/60'
                            : 'bg-[#181C24] text-[#94A3B8] border border-[#242A35]'
                        }`}
                      >
                        {skill.enabled ? 'Enabled' : 'Off'}
                      </button>
                    </div>
                    <p className="text-[11px] text-[#94A3B8] leading-relaxed">
                      {skill.description}
                    </p>
                    <button
                      type="button"
                      onClick={async () => {
                        await navigator.clipboard.writeText(skill.installCmd);
                        setCopiedSkillId(skill.id);
                        window.setTimeout(() => setCopiedSkillId(null), 1500);
                      }}
                      className="inline-flex items-center gap-1 text-[11px] font-mono text-[#64748B] hover:text-[#F1F5F9] cursor-pointer"
                    >
                      {copiedSkillId === skill.id ? (
                        <Check className="w-3 h-3 text-emerald-400" />
                      ) : (
                        <Copy className="w-3 h-3" />
                      )}
                      <span>
                        {copiedSkillId === skill.id ? 'Copied CLI command' : 'Copy CLI install'}
                      </span>
                    </button>
                  </div>
                ))}
              </div>
            </div>

            <div className="border-t border-[#242A35] pt-3 space-y-2.5">
              <div className="flex items-center gap-1.5 text-xs font-medium text-[#F1F5F9]">
                <Server className="w-3.5 h-3.5 text-[#94A3B8]" />
                <span>MCP Servers</span>
              </div>
              {mcpServers.map((server) => (
                <div
                  key={server.id}
                  className="p-2.5 rounded-md border border-[#242A35] bg-[#0B0D11] space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-mono text-[#F1F5F9]">{server.name}</span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => toggleMcpServer(server.id)}
                        className={`text-[11px] font-medium cursor-pointer ${
                          server.enabled ? 'text-emerald-400' : 'text-[#64748B]'
                        }`}
                      >
                        {server.enabled ? 'Active' : 'Paused'}
                      </button>
                      {server.id !== 'mcp-gemini-docs' && (
                        <button
                          type="button"
                          onClick={() => removeMcpServer(server.id)}
                          className="text-[#64748B] hover:text-red-400 cursor-pointer"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  </div>
                  <p className="text-[11px] font-mono text-[#64748B] truncate">{server.url}</p>
                  <p className="text-[11px] text-[#94A3B8]">
                    Tools: {server.tools.join(' · ')}
                  </p>
                </div>
              ))}

              <form onSubmit={handleAddMcp} className="space-y-1.5 pt-1">
                <input
                  type="text"
                  value={newMcpName}
                  onChange={(e) => setNewMcpName(e.target.value)}
                  placeholder="Server name (e.g. repoSearch)"
                  className="w-full bg-[#0B0D11] border border-[#242A35] rounded px-2 py-1.5 text-xs text-[#F1F5F9] placeholder-[#64748B] focus:outline-none focus:border-[#3B82F6]"
                />
                <input
                  type="url"
                  value={newMcpUrl}
                  onChange={(e) => setNewMcpUrl(e.target.value)}
                  placeholder="https://mcp-endpoint.example.com"
                  className="w-full bg-[#0B0D11] border border-[#242A35] rounded px-2 py-1.5 text-xs font-mono text-[#F1F5F9] placeholder-[#64748B] focus:outline-none focus:border-[#3B82F6]"
                />
                <input
                  type="text"
                  value={newMcpTools}
                  onChange={(e) => setNewMcpTools(e.target.value)}
                  placeholder="Tools (comma-separated)"
                  className="w-full bg-[#0B0D11] border border-[#242A35] rounded px-2 py-1.5 text-xs text-[#F1F5F9] placeholder-[#64748B] focus:outline-none focus:border-[#3B82F6]"
                />
                <button
                  type="submit"
                  className="w-full py-1.5 rounded-md border border-[#242A35] bg-[#181C24] hover:border-[#333C4B] text-xs text-[#F1F5F9] transition-colors cursor-pointer"
                >
                  Add MCP Server
                </button>
              </form>
            </div>

            <div className="border-t border-[#242A35] pt-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-medium text-[#F1F5F9]">
                  <Archive className="w-3.5 h-3.5 text-[#60A5FA]" />
                  <span>Workspace Portability</span>
                </div>
                <button
                  type="button"
                  onClick={() => setSettingsModalOpen(true)}
                  className="text-[11px] text-[#60A5FA] hover:underline cursor-pointer"
                >
                  Configure
                </button>
              </div>
              <p className="text-[11px] text-[#94A3B8] leading-relaxed">
                Bundle all {files.length} workspace files with active skills, MCP servers, task
                plan, and budget configs into a portable ZIP archive.
              </p>
              <button
                type="button"
                disabled={exportingZip}
                onClick={handleQuickExportZip}
                className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-md bg-[#3B82F6] hover:bg-[#2563EB] disabled:opacity-50 text-xs font-medium text-white transition-colors cursor-pointer"
              >
                {exportingZip ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Archive className="w-3.5 h-3.5" />
                )}
                <span>{exportingZip ? 'Building ZIP...' : 'Export Project ZIP'}</span>
              </button>
            </div>
          </div>
        )}
      </aside>

      {/* CENTER CANVAS: Editor + Low-Latency Intelligence Bar + Diff Proposals */}
      <section className="flex flex-col min-w-0 min-h-0 bg-[#0B0D11]">
        {/* File Header Bar with Dynamic Breadcrumbs */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2 border-b border-[#242A35] bg-[#12151B]">
          <WorkspaceBreadcrumbs
            files={files}
            activeFile={activeFile}
            modifiedPaths={modifiedPaths}
            lineCount={lineCount}
            onSelectFile={(fileId) => {
              setActiveFileId(fileId);
              setProposal(null);
              setEditorMode('code');
            }}
            onNavigateDirectory={(dirPath) => {
              setLeftTab('files');
              setDirectoryFocus({ path: dirPath, nonce: Date.now() });
              pushToast(
                dirPath ? `Navigated Explorer to ${dirPath}/` : 'Navigated Explorer to workspace root',
                'info'
              );
            }}
          />

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setSettingsModalOpen(true)}
              title="Workspace settings and ZIP project export"
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-[#242A35] bg-[#181C24] hover:border-[#333C4B] text-xs font-medium text-[#CBD5E1] hover:text-[#F1F5F9] transition-colors whitespace-nowrap cursor-pointer"
            >
              <Settings2 className="w-3.5 h-3.5 text-[#94A3B8]" />
              <span>Workspace Settings</span>
            </button>

            <button
              type="button"
              onClick={() => setCommitModalOpen(true)}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                modifiedPaths.size > 0
                  ? 'border-[#3B82F6]/60 bg-[#3B82F6]/15 text-[#93C5FD] hover:bg-[#3B82F6]/25'
                  : 'border-[#242A35] bg-[#181C24] text-[#CBD5E1] hover:border-[#333C4B]'
              }`}
            >
              <GitCommit className="w-3.5 h-3.5" />
              <span>
                Commit{modifiedPaths.size > 0 ? ` (${modifiedPaths.size})` : ''}
              </span>
            </button>

            <div className="flex items-center gap-1 p-0.5 rounded-md bg-[#0B0D11] border border-[#242A35]">
              <button
                type="button"
                onClick={() => setEditorMode('code')}
                className={`px-2.5 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  editorMode === 'code'
                    ? 'bg-[#181C24] text-[#F1F5F9]'
                    : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                }`}
              >
                Code
              </button>
              <button
                type="button"
                onClick={() => setEditorMode('diff')}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  editorMode === 'diff'
                    ? 'bg-[#181C24] text-[#F1F5F9]'
                    : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                }`}
              >
                <GitBranch className="w-3 h-3" />
                <span>Diff</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  if (!selectedCheckpointId && checkpoints[0]) {
                    setSelectedCheckpointId(checkpoints[0].id);
                  }
                  setEditorMode('history');
                }}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  editorMode === 'history'
                    ? 'bg-[#181C24] text-[#F1F5F9]'
                    : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                }`}
              >
                <History className="w-3 h-3" />
                <span>History ({checkpoints.length})</span>
              </button>
            </div>
          </div>
        </div>

        {/* Quick Intelligence Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 border-b border-[#242A35] bg-[#0F1218]">
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="inline-flex items-center gap-1 text-xs text-[#94A3B8] mr-1 whitespace-nowrap">
              <Zap className="w-3.5 h-3.5 text-[#60A5FA]" />
              <span>Quick Actions:</span>
            </span>
            {[
              { id: 'explain', label: 'Explain', icon: BookOpen },
              { id: 'refactor', label: 'Refactor', icon: Wand2 },
              { id: 'fix-bugs', label: 'Fix & Migrate', icon: ShieldCheck },
              { id: 'check-deprecated', label: 'SDK Audit', icon: AlertTriangle },
              { id: 'generate-tests', label: 'Write Tests', icon: TestTube2 },
            ].map((item) => {
              const Icon = item.icon;
              const isBusy = quickLoading === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  disabled={Boolean(quickLoading)}
                  onClick={() => runQuickAction(item.id as any)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-[#242A35] bg-[#181C24] hover:border-[#3B82F6]/60 hover:text-[#F1F5F9] disabled:opacity-50 text-xs text-[#E2E8F0] transition-colors whitespace-nowrap cursor-pointer"
                >
                  {isBusy ? (
                    <Loader2 className="w-3 h-3 animate-spin text-[#3B82F6]" />
                  ) : (
                    <Icon className="w-3 h-3 text-[#94A3B8]" />
                  )}
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>
          <span className="text-[11px] font-mono text-[#64748B] whitespace-nowrap">
            {quickAskModel}
          </span>
        </div>

        {/* Real-Time Yjs Collaboration & Presence Bar */}
        <CollaborativeBar
          roomId={collabRoomId}
          onChangeRoomId={handleChangeCollabRoom}
          connectionStatus={collab.connectionStatus}
          peers={collab.peers}
          remotePeers={collab.remotePeers}
          localPeer={collab.localPeer}
          onChangeLocalName={collab.setLocalName}
          crdtOpsCount={collab.crdtOpsCount}
          onCopyInviteLink={handleCopyInviteLink}
          copiedInvite={copiedInvite}
        />

        {/* Quick Action Error Banner */}
        {quickError && (
          <div className="mx-4 mt-3 px-3 py-2 rounded-md border border-red-900/60 bg-red-950/30 flex items-center justify-between gap-2 text-xs text-red-300">
            <span>{quickError}</span>
            <button
              type="button"
              onClick={() => setQuickError(null)}
              className="text-red-300 hover:text-white cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Quick Action Proposal / Analysis Drawer */}
        {proposal && (
          <div className="mx-4 mt-3 rounded-md border border-[#242A35] bg-[#12151B] overflow-hidden shrink-0 max-h-[45%] flex flex-col">
            <div className="flex items-center justify-between gap-2 px-3.5 py-2 border-b border-[#242A35] bg-[#181C24]">
              <div className="min-w-0">
                <span className="text-xs font-medium text-[#F1F5F9]">{proposal.summary}</span>
                <span className="ml-2 text-[11px] font-mono text-[#94A3B8] tabular-nums">
                  {proposal.model} · {proposal.latencyMs}ms
                  {proposal.totalTokens ? ` · ${proposal.totalTokens} tok` : ''}
                </span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {proposal.proposedCode && (
                  <button
                    type="button"
                    onClick={() => {
                      createCheckpoint(
                        `agent(${proposal.action}): snapshot before editing ${activeFile.path}`,
                        'agent'
                      );
                      updateFileContent(activeFile.id, proposal.proposedCode!);
                      pushToast(`Applied ${proposal.action} to ${activeFile.path}`, 'success');
                      setProposal(null);
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#3B82F6] hover:bg-[#2563EB] text-xs font-medium text-white transition-colors whitespace-nowrap cursor-pointer"
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>Apply Changes</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setProposal(null)}
                  className="p-1 rounded text-[#94A3B8] hover:text-[#F1F5F9] cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            <div className="overflow-y-auto p-3 space-y-2.5 text-xs">
              {proposal.notes && proposal.notes.length > 0 && (
                <ul className="list-disc pl-4 space-y-1 text-[#CBD5E1]">
                  {proposal.notes.map((n, idx) => (
                    <li key={idx}>{n}</li>
                  ))}
                </ul>
              )}

              {proposal.proposedCode ? (
                <div className="rounded border border-[#242A35] bg-[#0B0D11] font-mono text-[12px] overflow-x-auto">
                  {proposalDiff.map((line, i) => (
                    <div
                      key={i}
                      className={`px-3 py-0.5 whitespace-pre ${
                        line.type === 'added'
                          ? 'bg-emerald-950/40 text-emerald-300'
                          : line.type === 'removed'
                          ? 'bg-red-950/40 text-red-300'
                          : 'text-[#94A3B8]'
                      }`}
                    >
                      <span className="inline-block w-4 select-none opacity-60">
                        {line.type === 'added' ? '+' : line.type === 'removed' ? '-' : ' '}
                      </span>
                      {line.text}
                    </div>
                  ))}
                </div>
              ) : (
                <div className="whitespace-pre-wrap text-[#E2E8F0] leading-relaxed">
                  {proposal.text}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Code Editor, Checkpoint Diff, or Full Git History View */}
        <div className="flex-1 min-h-0 overflow-hidden flex flex-col">
          {editorMode === 'history' ? (
            <GitHistoryView
              selectedCheckpointId={selectedCheckpointId}
              onSelectCheckpointId={setSelectedCheckpointId}
              onOpenFileInEditor={(filePath) => {
                const match = files.find((f) => f.path === filePath);
                if (match) {
                  setActiveFileId(match.id);
                }
                setEditorMode('code');
              }}
            />
          ) : editorMode === 'code' ? (
            <div className="flex-1 flex min-h-0 overflow-auto bg-[#0B0D11]">
              {/* Line Numbers with Live Remote Collaborator Cursor Indicators */}
              <div
                aria-hidden="true"
                className="select-none py-4 pl-3 pr-2.5 text-right font-mono text-xs leading-6 text-[#475569] tabular-nums bg-[#0B0D11] border-r border-[#181C24] shrink-0"
              >
                {Array.from({ length: lineCount }, (_, idx) => {
                  const lineNum = idx + 1;
                  const linePeers = remotePeersByLine.get(lineNum);
                  const primaryPeer = linePeers?.[0];
                  return (
                    <div
                      key={idx}
                      title={
                        linePeers
                          ? linePeers
                              .map((p) => `${p.name} (Ln ${p.line}, Col ${p.col})`)
                              .join(', ')
                          : undefined
                      }
                      className="flex items-center justify-end gap-1.5 pr-1"
                      style={
                        primaryPeer
                          ? {
                              borderRight: `2px solid ${primaryPeer.color}`,
                              color: primaryPeer.color,
                            }
                          : undefined
                      }
                    >
                      <span>{lineNum}</span>
                    </div>
                  );
                })}
              </div>
              <textarea
                ref={editorTextareaRef}
                spellCheck={false}
                value={activeFile.content}
                onChange={(e) => {
                  const nextVal = e.target.value;
                  collab.applyLocalTextChange(nextVal);
                  updateFileContent(activeFile.id, nextVal);
                  collab.updateCursor(
                    e.currentTarget.selectionStart,
                    e.currentTarget.selectionEnd,
                    nextVal
                  );
                }}
                onSelect={(e) => {
                  collab.updateCursor(
                    e.currentTarget.selectionStart,
                    e.currentTarget.selectionEnd,
                    activeFile.content
                  );
                }}
                onKeyUp={(e) => {
                  collab.updateCursor(
                    e.currentTarget.selectionStart,
                    e.currentTarget.selectionEnd,
                    activeFile.content
                  );
                }}
                onClick={(e) => {
                  collab.updateCursor(
                    e.currentTarget.selectionStart,
                    e.currentTarget.selectionEnd,
                    activeFile.content
                  );
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Tab') {
                    e.preventDefault();
                    const el = e.currentTarget;
                    const start = el.selectionStart;
                    const end = el.selectionEnd;
                    const next =
                      activeFile.content.slice(0, start) + '  ' + activeFile.content.slice(end);
                    collab.applyLocalTextChange(next);
                    updateFileContent(activeFile.id, next);
                    requestAnimationFrame(() => {
                      el.selectionStart = el.selectionEnd = start + 2;
                      collab.updateCursor(start + 2, start + 2, next);
                    });
                  }
                }}
                aria-label={`Code editor for ${activeFile.path}`}
                className="flex-1 min-w-0 w-full h-full py-4 px-4 bg-[#0B0D11] text-[#F1F5F9] font-mono text-[13px] leading-6 focus:outline-none resize-none whitespace-pre overflow-x-auto"
              />
            </div>
          ) : (
            <div className="flex-1 overflow-auto bg-[#0B0D11] p-4">
              <div className="mb-3 flex items-center justify-between text-xs text-[#94A3B8]">
                <span>
                  Comparing working tree against checkpoint:{' '}
                  <strong className="text-[#F1F5F9]">{latestCheckpoint?.message}</strong>
                </span>
                <span className="font-mono tabular-nums">
                  +{checkpointDiff.filter((l) => l.type === 'added').length} / -
                  {checkpointDiff.filter((l) => l.type === 'removed').length}
                </span>
              </div>
              <div className="rounded-md border border-[#242A35] bg-[#12151B] font-mono text-xs overflow-x-auto">
                {checkpointDiff.map((line, i) => (
                  <div
                    key={i}
                    className={`flex px-3 py-0.5 whitespace-pre leading-6 ${
                      line.type === 'added'
                        ? 'bg-emerald-950/35 text-emerald-300'
                        : line.type === 'removed'
                        ? 'bg-red-950/35 text-red-300'
                        : 'text-[#94A3B8]'
                    }`}
                  >
                    <span className="w-10 shrink-0 text-right pr-3 select-none opacity-45 tabular-nums">
                      {line.oldLine ?? ''}
                    </span>
                    <span className="w-10 shrink-0 text-right pr-3 select-none opacity-45 tabular-nums">
                      {line.newLine ?? ''}
                    </span>
                    <span className="w-4 shrink-0 select-none">
                      {line.type === 'added' ? '+' : line.type === 'removed' ? '-' : ' '}
                    </span>
                    <span>{line.text}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </section>

      {/* RIGHT PANEL: Multi-turn Gemini Coding Agent Chat */}
      <AgentChatPanel
        queuedTask={queuedTask}
        onTaskSettled={handleTaskSettled}
        onOpenHistory={(cpId) => {
          if (cpId) {
            setSelectedCheckpointId(cpId);
          } else if (!selectedCheckpointId && checkpoints[0]) {
            setSelectedCheckpointId(checkpoints[0].id);
          }
          setEditorMode('history');
        }}
        onOpenCommitModal={() => setCommitModalOpen(true)}
      />
      </div>

      {/* Stage & Conventional Commit Modal */}
      {commitModalOpen && (
        <GitCommitModal
          onClose={() => setCommitModalOpen(false)}
          onCommitted={(cpId) => {
            setSelectedCheckpointId(cpId);
          }}
        />
      )}

      {/* Workspace Settings & ZIP Portability Modal */}
      {settingsModalOpen && (
        <WorkspaceSettingsModal
          onClose={() => setSettingsModalOpen(false)}
          onExportJsonSnapshot={handleExportSnapshot}
        />
      )}
    </div>
  );
}
