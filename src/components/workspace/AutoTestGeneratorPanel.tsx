import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  ChevronDown,
  ChevronRight,
  Code2,
  ExternalLink,
  FlaskConical,
  Layers,
  Loader2,
  Play,
  Save,
  Sparkles,
  Wrench,
  X,
  XCircle,
} from 'lucide-react';
import {
  AgentExecutionStepNode,
  AgentExecutionTurn,
  GeminiTextModel,
  WorkspaceFile,
  WorkspaceTestCaseResult,
  WorkspaceTestSuite,
} from '../../types';
import { computeLineDiff } from '../../lib/diff';
import {
  CustomTestSuiteGroup,
  DEFAULT_SUITE_EXPORT_CONFIG,
  loadCustomTestSuiteGroups,
  normalizeSuiteOutputPath,
  saveCustomTestSuiteGroups,
  TestSuiteMemberSource,
} from '../../lib/testSuiteExport';
import { CustomTestSuiteBuilder } from './CustomTestSuiteBuilder';
import { AnimatedCollapse } from './AnimatedCollapse';
import { TestStatusIcon } from './TestStatusIcon';

export interface TestGenSourceCandidate {
  file: WorkspaceFile;
  isModified: boolean;
  isNew: boolean;
  addedLines: number;
  removedLines: number;
  diffSummary: string;
}

export interface GeneratedTestSuiteItem {
  sourcePath: string;
  testPath: string;
  rationale: string;
  testCasesCovered: string[];
  testCode: string;
  syntaxValid: boolean;
  syntaxError?: string;
  isUpdate: boolean;
}

interface AutoTestGeneratorPanelProps {
  projectId: string;
  projectName: string;
  sourceCandidates: TestGenSourceCandidate[];
  allFiles: WorkspaceFile[];
  activeModel: GeminiTextModel;
  activeThreadId: string;
  testSuites: WorkspaceTestSuite[];
  runningTests: boolean;
  onSaveGeneratedSuites: (
    suites: Array<{ testPath: string; testCode: string; sourcePath: string }>
  ) => Array<{ path: string; content: string; language?: string }>;
  onRunTestSuites: (
    targetSuitePaths?: string[],
    overrideFiles?: Array<{ path: string; content: string; language?: string }>
  ) => Promise<void> | void;
  onOpenFileInEditor: (filePath: string) => void;
  onOpenTestsTab: () => void;
  onFixTestFailure: (suite: WorkspaceTestSuite, testCase: WorkspaceTestCaseResult) => void;
  onRecordExecutionTurn: (turn: AgentExecutionTurn) => void;
  onRecordTrace: (summary: string, latencyMs: number, status: 'ok' | 'error', model: string, tokens?: number) => void;
  onToast: (message: string, tone?: 'info' | 'success' | 'error') => void;
  onClose: () => void;
}

function getCompanionTestPath(sourcePath: string): string {
  const clean = sourcePath.replace(/\\/g, '/').replace(/^\/+/, '');
  if (/\.(tsx|jsx|ts|js|mjs|cjs)$/i.test(clean)) {
    return clean.replace(/\.(tsx|jsx|ts|js|mjs|cjs)$/i, '.test.$1');
  }
  return `${clean}.test.ts`;
}

function isTestFilePath(filePath: string): boolean {
  const norm = filePath.replace(/\\/g, '/').toLowerCase();
  return (
    /\.(test|spec)\.(ts|tsx|js|jsx|mjs|cjs)$/.test(norm) ||
    (/^tests?\/.+\.(ts|tsx|js|jsx|mjs|cjs)$/.test(norm) && !norm.endsWith('.d.ts'))
  );
}

export function AutoTestGeneratorPanel({
  projectId,
  projectName,
  sourceCandidates,
  allFiles,
  activeModel,
  activeThreadId,
  testSuites,
  runningTests,
  onSaveGeneratedSuites,
  onRunTestSuites,
  onOpenFileInEditor,
  onOpenTestsTab,
  onFixTestFailure,
  onRecordExecutionTurn,
  onRecordTrace,
  onToast,
  onClose,
}: AutoTestGeneratorPanelProps) {
  const modifiedCandidates = useMemo(
    () => sourceCandidates.filter((c) => c.isModified),
    [sourceCandidates]
  );

  const [panelTab, setPanelTab] = useState<'generate' | 'suites'>('generate');
  const [suiteGroups, setSuiteGroups] = useState<CustomTestSuiteGroup[]>(() =>
    loadCustomTestSuiteGroups(projectId)
  );

  const [scope, setScope] = useState<'modified' | 'all'>(() =>
    modifiedCandidates.length > 0 ? 'modified' : 'all'
  );
  const [selectedPaths, setSelectedPaths] = useState<string[]>(() => {
    const initial = modifiedCandidates.length > 0 ? modifiedCandidates : sourceCandidates.slice(0, 1);
    return initial.slice(0, 5).map((c) => c.file.path);
  });

  const [generating, setGenerating] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [generationMeta, setGenerationMeta] = useState<{
    summary: string;
    model: string;
    latencyMs: number;
    totalTokens?: number;
  } | null>(null);
  const [generatedSuites, setGeneratedSuites] = useState<GeneratedTestSuiteItem[]>([]);
  const [savedCodeByPath, setSavedCodeByPath] = useState<Record<string, string>>({});
  const [expandedCodePaths, setExpandedCodePaths] = useState<Record<string, boolean>>({});
  const [previewModeByPath, setPreviewModeByPath] = useState<Record<string, 'code' | 'diff'>>({});
  const [exitingSuitePaths, setExitingSuitePaths] = useState<Record<string, boolean>>({});
  const exitTimersRef = useRef<number[]>([]);

  useEffect(() => {
    return () => {
      exitTimersRef.current.forEach((id) => window.clearTimeout(id));
    };
  }, []);

  const handleDismissGeneratedSuite = (testPath: string) => {
    if (exitingSuitePaths[testPath]) return;
    setExitingSuitePaths((prev) => ({ ...prev, [testPath]: true }));
    const timer = window.setTimeout(() => {
      setGeneratedSuites((prev) => prev.filter((s) => s.testPath !== testPath));
      setExitingSuitePaths((prev) => {
        const next = { ...prev };
        delete next[testPath];
        return next;
      });
    }, 165);
    exitTimersRef.current.push(timer);
  };

  useEffect(() => {
    setSuiteGroups(loadCustomTestSuiteGroups(projectId));
  }, [projectId]);

  useEffect(() => {
    saveCustomTestSuiteGroups(projectId, suiteGroups);
  }, [projectId, suiteGroups]);

  const availableSuiteMembers = useMemo<TestSuiteMemberSource[]>(() => {
    const byPath = new Map<string, TestSuiteMemberSource>();

    for (const f of allFiles) {
      if (!isTestFilePath(f.path)) continue;
      byPath.set(f.path, {
        testPath: f.path,
        sourcePath: f.path.replace(/\.(test|spec)\.(ts|tsx|js|jsx|mjs|cjs)$/i, '.$2'),
        testCode: f.content,
        syntaxValid: true,
        isGenerated: false,
      });
    }

    for (const s of generatedSuites) {
      byPath.set(s.testPath, {
        testPath: s.testPath,
        sourcePath: s.sourcePath,
        testCode: s.testCode,
        rationale: s.rationale,
        testCasesCovered: s.testCasesCovered,
        syntaxValid: s.syntaxValid,
        isGenerated: true,
      });
    }

    return Array.from(byPath.values()).sort((a, b) => {
      if (Boolean(a.isGenerated) !== Boolean(b.isGenerated)) {
        return a.isGenerated ? -1 : 1;
      }
      return a.testPath.localeCompare(b.testPath);
    });
  }, [allFiles, generatedSuites]);

  const handleGroupGeneratedSuites = () => {
    if (generatedSuites.length === 0) return;
    const now = new Date().toISOString();
    const label = `Generated Suite (${new Date().toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
    })})`;
    const group: CustomTestSuiteGroup = {
      id: `suite-grp-${Date.now()}`,
      name: label,
      description:
        generationMeta?.summary ||
        `Custom suite grouping ${generatedSuites.length} generated unit test file(s).`,
      outputPath: normalizeSuiteOutputPath('', label),
      memberTestPaths: generatedSuites.map((s) => s.testPath),
      exportConfig: { ...DEFAULT_SUITE_EXPORT_CONFIG },
      createdAt: now,
      updatedAt: now,
    };
    setSuiteGroups((prev) => [group, ...prev]);
    setPanelTab('suites');
    onToast(`Grouped ${generatedSuites.length} suite(s) into "${label}"`, 'success');
  };

  // Keep selectedPaths aligned cleanly when modified files change before any generation
  useEffect(() => {
    if (generatedSuites.length > 0) return;
    if (scope === 'modified' && modifiedCandidates.length > 0) {
      setSelectedPaths((prev) => {
        const validPrev = prev.filter((p) =>
          modifiedCandidates.some((c) => c.file.path === p)
        );
        return validPrev.length > 0
          ? validPrev
          : modifiedCandidates.slice(0, 5).map((c) => c.file.path);
      });
    }
  }, [modifiedCandidates, scope, generatedSuites.length]);

  const visibleCandidates = scope === 'modified' ? modifiedCandidates : sourceCandidates;

  const toggleSelectPath = (filePath: string) => {
    setSelectedPaths((prev) =>
      prev.includes(filePath) ? prev.filter((p) => p !== filePath) : [...prev, filePath]
    );
  };

  const handleGenerate = async (autoSaveAndRun: boolean) => {
    const targets = sourceCandidates.filter((c) => selectedPaths.includes(c.file.path)).slice(0, 6);
    if (targets.length === 0 || generating) {
      if (targets.length === 0) {
        onToast('Select at least one source file to generate tests.', 'info');
      }
      return;
    }

    setGenerating(true);
    setErrorMsg(null);
    const startedAt = Date.now();
    const startedIso = new Date().toISOString();

    try {
      const payloadTargets = targets.map((c) => {
        const companionPath = getCompanionTestPath(c.file.path);
        const existingTestFile = allFiles.find((f) => f.path === companionPath);
        return {
          path: c.file.path,
          content: c.file.content,
          language: c.file.language,
          diffSummary: c.diffSummary,
          isNew: c.isNew,
          addedLines: c.addedLines,
          removedLines: c.removedLines,
          existingTestPath: companionPath,
          existingTestContent: existingTestFile?.content,
        };
      });

      const res = await fetch('/api/workspace/tests/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: activeModel,
          targets: payloadTargets,
          allFiles: allFiles.map((f) => ({
            path: f.path,
            content: f.content,
            language: f.language,
          })),
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Automated unit test generation failed.');
      }

      const suites: GeneratedTestSuiteItem[] = Array.isArray(data.suites) ? data.suites : [];
      const resolvedModel: GeminiTextModel =
        (typeof data.model === 'string' ? (data.model as GeminiTextModel) : activeModel);
      const latencyMs = typeof data.latencyMs === 'number' ? data.latencyMs : Date.now() - startedAt;

      setGeneratedSuites(suites);
      setGenerationMeta({
        summary: data.summary || `Generated ${suites.length} unit test suite(s).`,
        model: resolvedModel,
        latencyMs,
        totalTokens: data.totalTokens,
      });

      if (suites.length > 0) {
        setExpandedCodePaths({ [suites[0].testPath]: true });
      }

      const turnId = `turn-testgen-${Date.now()}`;
      const finishedIso = new Date().toISOString();
      const nodes: AgentExecutionStepNode[] = [
        {
          id: `${turnId}-prompt`,
          hopIndex: 0,
          kind: 'user_prompt',
          title: 'Auto Test Generator',
          status: 'completed',
          summary: `Target ${targets.length} file(s): ${targets.map((t) => t.file.path).join(', ')}`,
          filePath: targets[0]?.file.path,
          model: resolvedModel,
          timestamp: startedIso,
        },
      ];

      if (data.thoughtSummary) {
        nodes.push({
          id: `${turnId}-reasoning`,
          hopIndex: 0,
          kind: 'reasoning',
          title: 'Test Coverage Reasoning',
          status: 'completed',
          summary: String(data.thoughtSummary).slice(0, 140),
          detail: String(data.thoughtSummary),
          model: resolvedModel,
          timestamp: finishedIso,
        });
      }

      nodes.push({
        id: `${turnId}-tool`,
        hopIndex: 0,
        kind: 'tool_call',
        title: 'Tool: generate_unit_tests',
        toolName: 'generate_unit_tests',
        status: suites.some((s) => !s.syntaxValid) ? 'error' : 'completed',
        summary: `Generated ${suites.length} test suite(s) via Vitest schema`,
        detail: suites
          .map((s) => `${s.testPath} (${s.testCasesCovered.length} cases)`)
          .join('\n'),
        filePath: suites[0]?.testPath,
        durationMs: latencyMs,
        timestamp: finishedIso,
      });

      nodes.push({
        id: `${turnId}-output`,
        hopIndex: 0,
        kind: 'model_output',
        title: 'Generated Test Suites',
        status: 'completed',
        summary: String(data.summary || `Generated ${suites.length} unit test suite(s)`).slice(
          0,
          140
        ),
        detail: suites.map((s) => `${s.testPath}: ${s.rationale}`).join('\n'),
        filePath: suites[0]?.testPath,
        model: resolvedModel,
        durationMs: latencyMs,
        tokens: data.totalTokens,
        timestamp: finishedIso,
      });

      onRecordExecutionTurn({
        id: turnId,
        threadId: activeThreadId,
        turnNumber: 1,
        prompt: `Auto-generate unit tests for ${targets.map((t) => t.file.path).join(', ')}`,
        attachedFilePath: targets[0]?.file.path,
        model: resolvedModel,
        interactionId: data.interactionId,
        source: 'quick-action',
        status: 'completed',
        startedAt: startedIso,
        finishedAt: finishedIso,
        latencyMs,
        totalTokens: data.totalTokens,
        nodes,
      });

      onRecordTrace(
        `Generated ${suites.length} unit test suite(s) for ${targets
          .map((t) => t.file.path)
          .join(', ')}`,
        latencyMs,
        'ok',
        resolvedModel,
        data.totalTokens
      );

      if (autoSaveAndRun && suites.length > 0) {
        const runnable = suites.map((s) => ({
          testPath: s.testPath,
          testCode: s.testCode,
          sourcePath: s.sourcePath,
        }));
        const nextFiles = onSaveGeneratedSuites(runnable);
        setSavedCodeByPath((prev) => {
          const updated = { ...prev };
          for (const s of suites) {
            updated[s.testPath] = s.testCode;
          }
          return updated;
        });
        await onRunTestSuites(
          suites.map((s) => s.testPath),
          nextFiles
        );
      } else {
        onToast(
          `Generated ${suites.length} unit test suite${suites.length === 1 ? '' : 's'}`,
          'success'
        );
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Test generation failed.';
      setErrorMsg(message);
      onRecordTrace(`Auto test generation failed: ${message}`, Date.now() - startedAt, 'error', activeModel);
      onToast(message, 'error');
    } finally {
      setGenerating(false);
    }
  };

  const handleSaveSingle = async (suite: GeneratedTestSuiteItem, runAfter: boolean) => {
    const nextFiles = onSaveGeneratedSuites([
      {
        testPath: suite.testPath,
        testCode: suite.testCode,
        sourcePath: suite.sourcePath,
      },
    ]);
    setSavedCodeByPath((prev) => ({ ...prev, [suite.testPath]: suite.testCode }));
    onToast(`Saved ${suite.testPath}`, 'success');
    if (runAfter) {
      await onRunTestSuites([suite.testPath], nextFiles);
    }
  };

  const handleSaveAndRunAll = async () => {
    if (generatedSuites.length === 0) return;
    const nextFiles = onSaveGeneratedSuites(
      generatedSuites.map((s) => ({
        testPath: s.testPath,
        testCode: s.testCode,
        sourcePath: s.sourcePath,
      }))
    );
    setSavedCodeByPath((prev) => {
      const updated = { ...prev };
      for (const s of generatedSuites) {
        updated[s.testPath] = s.testCode;
      }
      return updated;
    });
    await onRunTestSuites(
      generatedSuites.map((s) => s.testPath),
      nextFiles
    );
  };

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-[#12151B] animate-agent-subpanel-in">
      {/* Sub-header */}
      <div className="flex items-center justify-between gap-2 px-4 py-2.5 border-b border-[#242A35] bg-[#0F1218]">
        <div className="flex items-center gap-2 min-w-0">
          <FlaskConical className="w-4 h-4 text-[#3B82F6] shrink-0" />
          <div className="min-w-0">
            <h3 className="text-xs font-semibold text-[#F1F5F9] truncate">
              Automated Unit Test Generator
            </h3>
            <p className="text-[11px] text-[#64748B] truncate tabular-nums">
              {modifiedCandidates.length} modified file{modifiedCandidates.length === 1 ? '' : 's'} ·{' '}
              {suiteGroups.length} custom suite{suiteGroups.length === 1 ? '' : 's'}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          title="Return to Agent Chat"
          className="inline-flex items-center gap-1 px-2 py-1 rounded text-xs text-[#94A3B8] hover:text-[#F1F5F9] hover:bg-[#181C24] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <X className="w-3.5 h-3.5" />
          <span>Chat</span>
        </button>
      </div>

      {/* Mode Tabs */}
      <div className="px-3.5 py-2 border-b border-[#242A35] bg-[#0F1218]/60 flex items-center gap-1.5">
        <button
          type="button"
          onClick={() => setPanelTab('generate')}
          className={`flex-1 px-2.5 py-1.5 rounded text-xs font-medium transition-colors whitespace-nowrap cursor-pointer tabular-nums ${
            panelTab === 'generate'
              ? 'bg-[#181C24] text-[#F1F5F9] border border-[#2D3544]'
              : 'text-[#94A3B8] hover:text-[#F1F5F9]'
          }`}
        >
          Generate ({generatedSuites.length})
        </button>
        <button
          type="button"
          onClick={() => setPanelTab('suites')}
          className={`flex-1 px-2.5 py-1.5 rounded text-xs font-medium transition-colors whitespace-nowrap cursor-pointer tabular-nums ${
            panelTab === 'suites'
              ? 'bg-[#181C24] text-[#F1F5F9] border border-[#2D3544]'
              : 'text-[#94A3B8] hover:text-[#F1F5F9]'
          }`}
        >
          Suites &amp; Export ({suiteGroups.length})
        </button>
      </div>

      {/* Scrollable Body */}
      <div className="flex-1 overflow-y-auto px-3.5 py-3 space-y-3.5">
        {panelTab === 'suites' ? (
          <div key="tab-suites" className="animate-modal-content">
            <CustomTestSuiteBuilder
              projectName={projectName}
              availableMembers={availableSuiteMembers}
              suiteGroups={suiteGroups}
              onChangeSuiteGroups={setSuiteGroups}
              testSuites={testSuites}
              runningTests={runningTests}
              onSaveFilesToWorkspace={onSaveGeneratedSuites}
              onRunTestSuites={onRunTestSuites}
              onOpenFileInEditor={onOpenFileInEditor}
              onToast={onToast}
            />
          </div>
        ) : (
        <div key="tab-generate" className="space-y-3.5 animate-modal-content">
        {/* Target Scope + Selection */}
        <div className="rounded-md border border-[#242A35] bg-[#0B0D11] overflow-hidden">
          <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-[#242A35] bg-[#181C24]/50">
            <div className="flex items-center gap-1 text-xs">
              <button
                type="button"
                onClick={() => {
                  setScope('modified');
                  setSelectedPaths(modifiedCandidates.slice(0, 5).map((c) => c.file.path));
                }}
                className={`px-2 py-1 rounded text-xs transition-colors whitespace-nowrap cursor-pointer ${
                  scope === 'modified'
                    ? 'bg-[#3B82F6]/20 text-[#60A5FA] font-medium'
                    : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                }`}
              >
                Modified ({modifiedCandidates.length})
              </button>
              <button
                type="button"
                onClick={() => {
                  setScope('all');
                  if (selectedPaths.length === 0 && sourceCandidates.length > 0) {
                    setSelectedPaths([sourceCandidates[0].file.path]);
                  }
                }}
                className={`px-2 py-1 rounded text-xs transition-colors whitespace-nowrap cursor-pointer ${
                  scope === 'all'
                    ? 'bg-[#3B82F6]/20 text-[#60A5FA] font-medium'
                    : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                }`}
              >
                All Source ({sourceCandidates.length})
              </button>
            </div>
            <div className="flex items-center gap-2 text-[11px]">
              <button
                type="button"
                onClick={() =>
                  setSelectedPaths(visibleCandidates.slice(0, 6).map((c) => c.file.path))
                }
                className="text-[#60A5FA] hover:underline cursor-pointer whitespace-nowrap"
              >
                Select all
              </button>
              <button
                type="button"
                onClick={() => setSelectedPaths([])}
                className="text-[#64748B] hover:text-[#94A3B8] cursor-pointer whitespace-nowrap"
              >
                Clear
              </button>
            </div>
          </div>

          {visibleCandidates.length === 0 ? (
            <div className="px-3 py-5 text-center space-y-2">
              <p className="text-xs text-[#94A3B8]">
                No modified source files compared to your latest checkpoint.
              </p>
              {sourceCandidates.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setScope('all');
                    setSelectedPaths([sourceCandidates[0].file.path]);
                  }}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded border border-[#242A35] bg-[#181C24] hover:border-[#333C4B] text-xs text-[#E2E8F0] transition-colors cursor-pointer"
                >
                  Browse All {sourceCandidates.length} Source Files
                </button>
              )}
            </div>
          ) : (
            <div className="divide-y divide-[#181C24] max-h-48 overflow-y-auto">
              {visibleCandidates.map((cand) => {
                const checked = selectedPaths.includes(cand.file.path);
                const companionPath = getCompanionTestPath(cand.file.path);
                const hasExistingTest = allFiles.some((f) => f.path === companionPath);
                return (
                  <label
                    key={cand.file.id}
                    className={`flex items-start gap-2.5 px-3 py-2 cursor-pointer transition-colors ${
                      checked ? 'bg-[#3B82F6]/8' : 'hover:bg-[#181C24]/50'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleSelectPath(cand.file.path)}
                      className="mt-0.5 accent-[#3B82F6] cursor-pointer"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-mono text-[#F1F5F9] truncate">
                          {cand.file.path}
                        </span>
                        <span className="text-[11px] font-mono tabular-nums shrink-0 text-[#94A3B8]">
                          {cand.isNew ? (
                            <span className="text-emerald-400">new</span>
                          ) : cand.isModified ? (
                            <span>
                              <span className="text-emerald-400">+{cand.addedLines}</span>{' '}
                              <span className="text-red-400">-{cand.removedLines}</span>
                            </span>
                          ) : (
                            'clean'
                          )}
                        </span>
                      </div>
                      <div className="text-[11px] font-mono text-[#64748B] truncate mt-0.5">
                        -&gt; {companionPath} ({hasExistingTest ? 'update existing' : 'new suite'})
                      </div>
                    </div>
                  </label>
                );
              })}
            </div>
          )}
        </div>

        {/* Action Bar */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={generating || selectedPaths.length === 0}
            onClick={() => handleGenerate(false)}
            className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-md border border-[#242A35] bg-[#181C24] hover:border-[#333C4B] disabled:opacity-45 disabled:cursor-not-allowed text-xs font-medium text-[#E2E8F0] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {generating ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin text-[#3B82F6]" />
            ) : (
              <Sparkles className="w-3.5 h-3.5 text-[#3B82F6]" />
            )}
            <span>{generating ? 'Generating...' : 'Generate Preview'}</span>
          </button>
          <button
            type="button"
            disabled={generating || runningTests || selectedPaths.length === 0}
            onClick={() => handleGenerate(true)}
            className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-md bg-[#3B82F6] hover:bg-[#2563EB] disabled:opacity-45 disabled:cursor-not-allowed text-xs font-medium text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {generating || runningTests ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Play className="w-3.5 h-3.5" />
            )}
            <span>Generate &amp; Run</span>
          </button>
        </div>

        {errorMsg && (
          <div className="rounded-md border border-red-900/60 bg-red-950/30 px-3 py-2 text-xs text-red-300 flex items-start gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{errorMsg}</span>
          </div>
        )}

        {/* Generated Suites Output */}
        {generationMeta && (
          <div className="space-y-3">
            <div className="rounded-md border border-[#242A35] bg-[#0B0D11] px-3 py-2.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-[#F1F5F9]">
                  {generatedSuites.length} Test Suite{generatedSuites.length === 1 ? '' : 's'} Ready
                </span>
                <span className="text-[11px] font-mono text-[#64748B] tabular-nums">
                  {generationMeta.model} · {generationMeta.latencyMs}ms
                  {typeof generationMeta.totalTokens === 'number' &&
                    ` · ${generationMeta.totalTokens} tok`}
                </span>
              </div>
              <p className="text-xs text-[#94A3B8] leading-relaxed">{generationMeta.summary}</p>
              {generatedSuites.length > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-[#181C24]">
                  <div className="flex items-center gap-2.5">
                    <button
                      type="button"
                      onClick={onOpenTestsTab}
                      className="inline-flex items-center gap-1 text-[11px] text-[#60A5FA] hover:underline whitespace-nowrap cursor-pointer"
                    >
                      <ExternalLink className="w-3 h-3" />
                      <span>Runner</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleGroupGeneratedSuites}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[#242A35] bg-[#181C24] hover:border-[#333C4B] text-[11px] text-[#E2E8F0] transition-colors whitespace-nowrap cursor-pointer"
                    >
                      <Layers className="w-3 h-3 text-[#60A5FA]" />
                      <span>Group &amp; Export</span>
                    </button>
                  </div>
                  <button
                    type="button"
                    disabled={runningTests}
                    onClick={handleSaveAndRunAll}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-[#3B82F6] hover:bg-[#2563EB] disabled:opacity-45 text-[11px] font-medium text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Play className="w-3 h-3" />
                    <span>Save All &amp; Run</span>
                  </button>
                </div>
              )}
            </div>

            {generatedSuites.map((suite, suiteIdx) => {
              const existingFile = allFiles.find((f) => f.path === suite.testPath);
              const isSavedCurrent =
                existingFile?.content === suite.testCode ||
                savedCodeByPath[suite.testPath] === suite.testCode;
              const isExpanded = Boolean(expandedCodePaths[suite.testPath]);
              const isExiting = Boolean(exitingSuitePaths[suite.testPath]);
              const previewMode = previewModeByPath[suite.testPath] || 'code';
              const diffLines =
                existingFile && previewMode === 'diff'
                  ? computeLineDiff(existingFile.content, suite.testCode)
                  : null;
              const liveSuiteResult = testSuites.find((ts) => ts.filePath === suite.testPath);

              return (
                <div
                  key={suite.testPath}
                  style={
                    !isExiting
                      ? ({
                          '--stagger-delay': `${Math.min(suiteIdx * 35, 175)}ms`,
                        } as React.CSSProperties)
                      : undefined
                  }
                  className={`rounded-md border border-[#242A35] bg-[#0B0D11] overflow-hidden ${
                    isExiting ? 'animate-suite-item-out' : 'animate-suite-item-in'
                  }`}
                >
                  <div className="px-3 py-2.5 border-b border-[#181C24] space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedCodePaths((prev) => ({
                            ...prev,
                            [suite.testPath]: !prev[suite.testPath],
                          }))
                        }
                        className="flex items-center gap-1.5 min-w-0 text-left cursor-pointer"
                      >
                        {isExpanded ? (
                          <ChevronDown className="w-3.5 h-3.5 text-[#64748B] shrink-0 transition-transform duration-150" />
                        ) : (
                          <ChevronRight className="w-3.5 h-3.5 text-[#64748B] shrink-0 transition-transform duration-150" />
                        )}
                        <span className="text-xs font-mono font-medium text-[#F1F5F9] truncate">
                          {suite.testPath}
                        </span>
                      </button>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <span
                          className={`text-[11px] font-mono ${
                            suite.syntaxValid ? 'text-emerald-400' : 'text-red-400'
                          }`}
                        >
                          {suite.syntaxValid ? 'Syntax OK' : 'Syntax Warning'}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleDismissGeneratedSuite(suite.testPath)}
                          title={`Dismiss ${suite.testPath} from preview`}
                          className="p-0.5 rounded text-[#64748B] hover:text-[#F1F5F9] hover:bg-[#181C24] transition-colors cursor-pointer"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2 text-[11px] text-[#64748B]">
                      <span className="truncate font-mono">
                        Target: {suite.sourcePath} · {suite.isUpdate ? 'Update' : 'New file'}
                      </span>
                      <span className="tabular-nums shrink-0">
                        {suite.testCasesCovered.length} case
                        {suite.testCasesCovered.length === 1 ? '' : 's'}
                      </span>
                    </div>

                    <p className="text-xs text-[#94A3B8] leading-relaxed">{suite.rationale}</p>

                    {suite.syntaxError && (
                      <p className="text-[11px] font-mono text-red-300 bg-red-950/30 border border-red-900/50 rounded px-2 py-1">
                        {suite.syntaxError}
                      </p>
                    )}

                    {suite.testCasesCovered.length > 0 && (
                      <ul className="space-y-0.5 pt-1 text-[11px] text-[#CBD5E1]">
                        {suite.testCasesCovered.slice(0, 6).map((c, idx) => (
                          <li key={idx} className="truncate">
                            · {c}
                          </li>
                        ))}
                      </ul>
                    )}

                    <div className="flex items-center justify-between gap-2 pt-1.5">
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleSaveSingle(suite, false)}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[#242A35] bg-[#181C24] hover:border-[#333C4B] text-[11px] text-[#E2E8F0] transition-colors whitespace-nowrap cursor-pointer"
                        >
                          {isSavedCurrent ? (
                            <Check className="w-3 h-3 text-emerald-400" />
                          ) : (
                            <Save className="w-3 h-3" />
                          )}
                          <span>{isSavedCurrent ? 'Saved' : 'Save File'}</span>
                        </button>
                        <button
                          type="button"
                          disabled={runningTests}
                          onClick={() => handleSaveSingle(suite, true)}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#3B82F6]/15 hover:bg-[#3B82F6]/25 border border-[#3B82F6]/40 text-[11px] text-[#60A5FA] transition-colors whitespace-nowrap cursor-pointer"
                        >
                          <Play className="w-3 h-3" />
                          <span>Save &amp; Run</span>
                        </button>
                      </div>
                      {existingFile && (
                        <button
                          type="button"
                          onClick={() => onOpenFileInEditor(suite.testPath)}
                          className="inline-flex items-center gap-1 text-[11px] text-[#94A3B8] hover:text-[#F1F5F9] whitespace-nowrap cursor-pointer"
                        >
                          <Code2 className="w-3 h-3" />
                          <span>Open File</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Expandable Code / Diff Preview */}
                  <AnimatedCollapse open={isExpanded}>
                    <div className="border-b border-[#181C24] bg-[#12151B]">
                      {existingFile && existingFile.content !== suite.testCode && (
                        <div className="flex items-center justify-between px-3 py-1.5 border-b border-[#181C24] bg-[#181C24]/50 text-[11px]">
                          <span className="text-[#64748B]">Preview mode</span>
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() =>
                                setPreviewModeByPath((prev) => ({
                                  ...prev,
                                  [suite.testPath]: 'code',
                                }))
                              }
                              className={`px-2 py-0.5 rounded cursor-pointer ${
                                previewMode === 'code'
                                  ? 'bg-[#242A35] text-[#F1F5F9]'
                                  : 'text-[#64748B] hover:text-[#94A3B8]'
                              }`}
                            >
                              Code
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setPreviewModeByPath((prev) => ({
                                  ...prev,
                                  [suite.testPath]: 'diff',
                                }))
                              }
                              className={`px-2 py-0.5 rounded cursor-pointer ${
                                previewMode === 'diff'
                                  ? 'bg-[#242A35] text-[#F1F5F9]'
                                  : 'text-[#64748B] hover:text-[#94A3B8]'
                              }`}
                            >
                              Diff vs Current
                            </button>
                          </div>
                        </div>
                      )}
                      {diffLines ? (
                        <div className="max-h-56 overflow-auto font-mono text-[11px] py-1">
                          {diffLines.map((line, i) => (
                            <div
                              key={i}
                              className={`px-2.5 py-0.5 whitespace-pre ${
                                line.type === 'added'
                                  ? 'bg-emerald-950/40 text-emerald-300'
                                  : line.type === 'removed'
                                  ? 'bg-red-950/40 text-red-300'
                                  : 'text-[#94A3B8]'
                              }`}
                            >
                              {line.type === 'added' ? '+' : line.type === 'removed' ? '-' : ' '}{' '}
                              {line.text}
                            </div>
                          ))}
                        </div>
                      ) : (
                        <pre className="p-2.5 max-h-56 overflow-auto text-[11px] font-mono text-[#E2E8F0] leading-5">
                          <code>{suite.testCode}</code>
                        </pre>
                      )}
                    </div>
                  </AnimatedCollapse>

                  {/* Inline Live Execution Results */}
                  {liveSuiteResult && liveSuiteResult.status !== 'idle' && (
                    <div className="px-3 py-2 bg-[#0F1218] space-y-1.5 animate-modal-content">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="font-medium text-[#E2E8F0] inline-flex items-center gap-1.5">
                          <TestStatusIcon status={liveSuiteResult.status} sizeClass="w-3 h-3" />
                          <span>
                            {liveSuiteResult.status === 'running'
                              ? 'Running suite...'
                              : liveSuiteResult.status === 'passed'
                              ? 'All assertions passed'
                              : 'Suite failed'}
                          </span>
                        </span>
                        <span className="font-mono text-[#94A3B8] tabular-nums">
                          {liveSuiteResult.passedCount} passed · {liveSuiteResult.failedCount} failed
                          {typeof liveSuiteResult.durationMs === 'number' &&
                            ` · ${liveSuiteResult.durationMs}ms`}
                        </span>
                      </div>

                      {liveSuiteResult.tests.length > 0 && (
                        <div className="space-y-1">
                          {liveSuiteResult.tests.map((tc, tcIdx) => (
                            <div
                              key={tc.id}
                              style={
                                {
                                  '--stagger-delay': `${Math.min(tcIdx * 20, 120)}ms`,
                                } as React.CSSProperties
                              }
                              className="flex items-start justify-between gap-2 text-[11px] py-0.5 animate-test-row-in"
                            >
                              <div className="min-w-0 flex items-start gap-1.5">
                                <TestStatusIcon
                                  status={tc.status}
                                  sizeClass="w-3 h-3"
                                  variant="check"
                                  className="mt-0.5"
                                />
                                <div className="min-w-0">
                                  <div className="text-[#CBD5E1] truncate">{tc.title}</div>
                                  {tc.error && (
                                    <div className="text-red-300 font-mono text-[10px] break-words mt-0.5">
                                      {tc.error}
                                    </div>
                                  )}
                                </div>
                              </div>
                              {tc.status === 'failed' && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    onFixTestFailure(liveSuiteResult, tc);
                                    onClose();
                                  }}
                                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-red-950/50 border border-red-900/60 text-[10px] text-red-200 hover:bg-red-900/50 whitespace-nowrap shrink-0 cursor-pointer"
                                >
                                  <Wrench className="w-2.5 h-2.5" />
                                  <span>Fix</span>
                                </button>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
        </div>
        )}
      </div>
    </div>
  );
}
