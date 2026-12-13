import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Circle,
  Eye,
  FileCode2,
  FilePlus,
  FlaskConical,
  Loader2,
  Play,
  RotateCcw,
  Search,
  ShieldCheck,
  SkipForward,
  Square,
  Terminal,
  Wand2,
  X,
  XCircle,
} from 'lucide-react';
import {
  TestCaseStatus,
  WorkspaceTestCaseResult,
  WorkspaceTestRunSummary,
  WorkspaceTestSuite,
} from '../../types';

const EASE_OUT_EXPO = [0.16, 1, 0.3, 1] as const;

interface TestRunnerProps {
  suites: WorkspaceTestSuite[];
  summary: WorkspaceTestRunSummary;
  isRunning: boolean;
  watchOnEdit: boolean;
  includeIntegritySuite: boolean;
  onToggleWatchOnEdit: () => void;
  onToggleIntegritySuite: () => void;
  onRunSuites: (targetSuitePaths?: string[], filterPattern?: string) => void;
  onStopRun: () => void;
  onClearResults: () => void;
  onOpenFileByPath: (filePath: string) => void;
  onCreateTestFile: (filePath: string) => void;
  onFixFailureWithAgent: (suite: WorkspaceTestSuite, testCase: WorkspaceTestCaseResult) => void;
}

function StatusPulseIcon({
  status,
  className = 'w-3.5 h-3.5',
}: {
  status: TestCaseStatus;
  className?: string;
}) {
  const prevStatusRef = useRef<TestCaseStatus | null>(null);
  const [pulseId, setPulseId] = useState(0);

  useEffect(() => {
    const prev = prevStatusRef.current;
    if (prev !== status && (status === 'passed' || status === 'failed')) {
      setPulseId((n) => n + 1);
    }
    prevStatusRef.current = status;
  }, [status]);

  return (
    <span className="relative inline-flex items-center justify-center shrink-0">
      {status === 'running' && (
        <motion.span
          aria-hidden="true"
          className="absolute inset-0 rounded-full border border-[#3B82F6]/80 bg-[#3B82F6]/20 pointer-events-none"
          initial={{ scale: 0.9, opacity: 0.7 }}
          animate={{ scale: [0.9, 1.9], opacity: [0.7, 0] }}
          transition={{ duration: 1.25, repeat: Infinity, ease: 'easeOut' }}
        />
      )}

      {status === 'passed' && (
        <span
          aria-hidden="true"
          className="absolute inset-0 rounded-full border border-emerald-400/45 bg-emerald-400/15 pointer-events-none animate-test-passed-halo"
        />
      )}

      {(status === 'passed' || status === 'failed') && pulseId > 0 && (
        <motion.span
          key={`${status}-ring-${pulseId}`}
          aria-hidden="true"
          className={`absolute inset-0 rounded-full pointer-events-none ${
            status === 'passed'
              ? 'border border-emerald-400/85 bg-emerald-400/25'
              : 'border border-red-400/90 bg-red-500/25'
          }`}
          initial={{ scale: 0.85, opacity: 0.9 }}
          animate={{ scale: 2.25, opacity: 0 }}
          transition={{ duration: 0.58, ease: EASE_OUT_EXPO }}
        />
      )}

      {status === 'running' ? (
        <Loader2 className={`${className} animate-test-status-spin text-[#3B82F6] relative z-10`} />
      ) : status === 'passed' ? (
        <motion.span
          key={`passed-icon-${pulseId}`}
          className="inline-flex relative z-10"
          initial={pulseId > 0 ? { scale: 0.65, opacity: 0.7 } : false}
          animate={{ scale: pulseId > 0 ? [0.65, 1.18, 1] : 1, opacity: 1 }}
          transition={{ duration: 0.26, ease: EASE_OUT_EXPO }}
        >
          <CheckCircle2 className={`${className} text-emerald-400 animate-test-passed-breath`} />
        </motion.span>
      ) : status === 'failed' ? (
        <motion.span
          key={`failed-icon-${pulseId}`}
          className="inline-flex relative z-10"
          initial={pulseId > 0 ? { scale: 0.65, opacity: 0.7 } : false}
          animate={{
            scale: [0.65, 1.2, 1],
            x: [0, -2, 2, -1, 0],
            opacity: 1,
          }}
          transition={{ duration: 0.3, ease: EASE_OUT_EXPO }}
        >
          <XCircle className={`${className} text-red-400`} />
        </motion.span>
      ) : status === 'skipped' ? (
        <SkipForward className={`${className} text-amber-400 relative z-10`} />
      ) : (
        <Circle className={`${className} text-[#475569] relative z-10`} />
      )}
    </span>
  );
}

interface TestCaseRowProps {
  suite: WorkspaceTestSuite;
  testCase: WorkspaceTestCaseResult;
  index: number;
  isErrorExpanded: boolean;
  onToggleErrorExpand: (testId: string) => void;
  onFixFailureWithAgent: (suite: WorkspaceTestSuite, testCase: WorkspaceTestCaseResult) => void;
}

function TestCaseRow({
  suite,
  testCase,
  index,
  isErrorExpanded,
  onToggleErrorExpand,
  onFixFailureWithAgent,
}: TestCaseRowProps) {
  const prevStatusRef = useRef<TestCaseStatus | null>(null);
  const [flashNonce, setFlashNonce] = useState(0);

  useEffect(() => {
    const prev = prevStatusRef.current;
    if (prev !== testCase.status && (testCase.status === 'passed' || testCase.status === 'failed')) {
      setFlashNonce((n) => n + 1);
    }
    prevStatusRef.current = testCase.status;
  }, [testCase.status]);

  const isFailed = testCase.status === 'failed';

  return (
    <motion.div
      initial={{ opacity: 0, x: -12 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: 8 }}
      transition={{
        duration: 0.2,
        delay: Math.min(index * 0.024, 0.14),
        ease: EASE_OUT_EXPO,
      }}
      className="relative px-2.5 py-1.5 space-y-1.5 overflow-hidden"
    >
      {(testCase.status === 'passed' || testCase.status === 'failed') && flashNonce > 0 && (
        <motion.div
          key={`${testCase.status}-flash-${flashNonce}`}
          aria-hidden="true"
          className={`absolute inset-0 pointer-events-none ${
            testCase.status === 'passed' ? 'bg-emerald-500/15' : 'bg-red-500/15'
          }`}
          initial={{ opacity: 1 }}
          animate={{ opacity: 0 }}
          transition={{ duration: 0.65, ease: 'easeOut' }}
        />
      )}

      <div className="relative z-10 flex items-start justify-between gap-2">
        <button
          type="button"
          onClick={() => {
            if (isFailed) onToggleErrorExpand(testCase.id);
          }}
          className={`flex items-start gap-1.5 min-w-0 flex-1 text-left ${
            isFailed ? 'cursor-pointer' : 'cursor-default'
          }`}
        >
          <span className="mt-0.5 inline-flex shrink-0">
            <StatusPulseIcon status={testCase.status} className="w-3.5 h-3.5" />
          </span>
          <span
            className={`text-[11px] leading-snug break-words transition-colors duration-150 ${
              isFailed
                ? 'text-red-300'
                : testCase.status === 'passed'
                ? 'text-[#E2E8F0]'
                : testCase.status === 'running'
                ? 'text-[#93C5FD]'
                : 'text-[#94A3B8]'
            }`}
          >
            {testCase.title}
          </span>
        </button>

        {typeof testCase.durationMs === 'number' && (
          <motion.span
            initial={{ opacity: 0, x: 4 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ duration: 0.16, ease: EASE_OUT_EXPO }}
            className="text-[10px] font-mono text-[#64748B] tabular-nums shrink-0 mt-0.5"
          >
            {testCase.durationMs}ms
          </motion.span>
        )}
      </div>

      <AnimatePresence initial={false}>
        {isErrorExpanded && testCase.error && (
          <motion.div
            key="error-panel"
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.18, ease: EASE_OUT_EXPO }}
            className="relative z-10 ml-5 rounded border border-red-900/50 bg-red-950/30 p-2 space-y-1.5"
          >
            <pre className="text-[10px] font-mono text-red-200 whitespace-pre-wrap break-words leading-relaxed">
              {testCase.error}
            </pre>
            <button
              type="button"
              onClick={() => onFixFailureWithAgent(suite, testCase)}
              className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#181C24] border border-[#242A35] hover:border-[#3B82F6] text-[11px] text-[#93C5FD] transition-colors cursor-pointer"
            >
              <Wand2 className="w-3 h-3" />
              <span>Ask Agent to Fix</span>
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}

export function TestRunner({
  suites,
  summary,
  isRunning,
  watchOnEdit,
  includeIntegritySuite,
  onToggleWatchOnEdit,
  onToggleIntegritySuite,
  onRunSuites,
  onStopRun,
  onClearResults,
  onOpenFileByPath,
  onCreateTestFile,
  onFixFailureWithAgent,
}: TestRunnerProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'failed' | 'passed'>('all');
  const [collapsedSuites, setCollapsedSuites] = useState<Set<string>>(() => new Set());
  const [expandedErrors, setExpandedErrors] = useState<Set<string>>(() => new Set());
  const [showConsole, setShowConsole] = useState(false);
  const [showNewTestForm, setShowNewTestForm] = useState(false);
  const [newTestPath, setNewTestPath] = useState('src/utils.test.ts');

  const unitSuiteCount = useMemo(
    () => suites.filter((s) => s.kind === 'unit').length,
    [suites]
  );

  const filteredSuites = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return suites
      .map((suite) => {
        const suiteMatchesQuery =
          !q ||
          suite.name.toLowerCase().includes(q) ||
          suite.filePath.toLowerCase().includes(q);

        const matchingTests = suite.tests.filter((t) => {
          const matchesQuery =
            !q ||
            suiteMatchesQuery ||
            t.title.toLowerCase().includes(q) ||
            t.fullName.toLowerCase().includes(q);
          const matchesStatus =
            statusFilter === 'all' ||
            (statusFilter === 'failed' && t.status === 'failed') ||
            (statusFilter === 'passed' && t.status === 'passed');
          return matchesQuery && matchesStatus;
        });

        const suiteMatchesStatus =
          statusFilter === 'all' ||
          (statusFilter === 'failed' && (suite.failedCount > 0 || suite.status === 'failed')) ||
          (statusFilter === 'passed' && (suite.passedCount > 0 || suite.status === 'passed'));

        if (suite.tests.length === 0) {
          if (suiteMatchesQuery && statusFilter === 'all') {
            return suite;
          }
          return null;
        }

        if (matchingTests.length === 0 && !(suiteMatchesQuery && suiteMatchesStatus && statusFilter === 'all')) {
          return null;
        }

        return {
          ...suite,
          tests: matchingTests,
        };
      })
      .filter((s): s is WorkspaceTestSuite => s !== null);
  }, [suites, searchQuery, statusFilter]);

  const allLogs = useMemo(() => {
    const entries: Array<{ suiteName: string; level: 'info' | 'warn' | 'error'; text: string }> = [];
    for (const s of suites) {
      for (const l of s.logs) {
        entries.push({ suiteName: s.name, level: l.level, text: l.text });
      }
    }
    return entries;
  }, [suites]);

  const toggleSuiteCollapse = (suiteId: string) => {
    setCollapsedSuites((prev) => {
      const next = new Set(prev);
      if (next.has(suiteId)) next.delete(suiteId);
      else next.add(suiteId);
      return next;
    });
  };

  const toggleErrorExpand = (testId: string) => {
    setExpandedErrors((prev) => {
      const next = new Set(prev);
      if (next.has(testId)) next.delete(testId);
      else next.add(testId);
      return next;
    });
  };

  const handleCreateSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = newTestPath.trim().replace(/^\/+/, '');
    if (!cleaned) return;
    const normalized =
      /\.(test|spec)\.(ts|tsx|js|jsx)$/i.test(cleaned) || cleaned.startsWith('tests/')
        ? cleaned
        : cleaned.replace(/\.(ts|tsx|js|jsx)$/i, '') + '.test.ts';
    onCreateTestFile(normalized);
    setShowNewTestForm(false);
    setNewTestPath('src/module.test.ts');
  };

  const totalBarDenom = Math.max(1, summary.totalTests);
  const passedPct = (summary.passed / totalBarDenom) * 100;
  const failedPct = (summary.failed / totalBarDenom) * 100;
  const skippedPct = (summary.skipped / totalBarDenom) * 100;

  return (
    <MotionConfig reducedMotion="user">
      <div className="flex-1 flex flex-col min-h-0 overflow-hidden bg-[#12151B]">
        {/* TOP CONTROL BAR */}
        <div className="p-2.5 border-b border-[#242A35] space-y-2.5 shrink-0">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 min-w-0">
              <FlaskConical className="w-3.5 h-3.5 text-[#60A5FA] shrink-0" />
              <span className="text-xs font-medium text-[#F1F5F9] truncate">Test Runner</span>
              <span className="text-[11px] font-mono text-[#64748B] tabular-nums">
                ({suites.length})
              </span>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={onToggleWatchOnEdit}
                title={
                  watchOnEdit
                    ? 'Auto-run on file edits enabled'
                    : 'Enable real-time watch mode on file edits'
                }
                className={`inline-flex items-center gap-1 px-2 py-1 rounded border text-[11px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  watchOnEdit
                    ? 'border-[#3B82F6]/60 bg-[#3B82F6]/15 text-[#93C5FD]'
                    : 'border-[#242A35] bg-[#0B0D11] text-[#94A3B8] hover:text-[#F1F5F9]'
                }`}
              >
                <Eye className="w-3 h-3" />
                <span>Watch</span>
              </button>

              {isRunning ? (
                <button
                  type="button"
                  onClick={onStopRun}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-red-600 hover:bg-red-500 text-[11px] font-medium text-white transition-colors whitespace-nowrap cursor-pointer"
                >
                  <Square className="w-3 h-3 fill-current" />
                  <span>Stop</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => onRunSuites(undefined, searchQuery.trim() || undefined)}
                  disabled={suites.length === 0}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#3B82F6] hover:bg-[#2563EB] disabled:opacity-45 text-[11px] font-medium text-white transition-colors whitespace-nowrap cursor-pointer"
                >
                  <Play className="w-3 h-3 fill-current" />
                  <span>Run All</span>
                </button>
              )}
            </div>
          </div>

          {/* Live Progress & Metrics Strip */}
          <div className="space-y-1.5">
            <div className="h-1.5 w-full rounded-full bg-[#0B0D11] overflow-hidden flex border border-[#242A35]/80">
              {summary.totalTests > 0 ? (
                <>
                  {passedPct > 0 && (
                    <div
                      className="h-full bg-emerald-500 transition-all duration-150"
                      style={{ width: `${passedPct}%` }}
                    />
                  )}
                  {failedPct > 0 && (
                    <div
                      className="h-full bg-red-500 transition-all duration-150"
                      style={{ width: `${failedPct}%` }}
                    />
                  )}
                  {skippedPct > 0 && (
                    <div
                      className="h-full bg-amber-400 transition-all duration-150"
                      style={{ width: `${skippedPct}%` }}
                    />
                  )}
                </>
              ) : (
                isRunning && <div className="h-full w-1/3 bg-[#3B82F6] animate-pulse" />
              )}
            </div>

            <div className="flex items-center justify-between gap-2 text-[11px] font-mono tabular-nums">
              <div className="flex items-center gap-2 min-w-0">
                <span className="text-emerald-400">{summary.passed} pass</span>
                <span className="text-[#475569]">·</span>
                <span className={summary.failed > 0 ? 'text-red-400 font-medium' : 'text-[#94A3B8]'}>
                  {summary.failed} fail
                </span>
                {summary.skipped > 0 && (
                  <>
                    <span className="text-[#475569]">·</span>
                    <span className="text-amber-400">{summary.skipped} skip</span>
                  </>
                )}
              </div>
              <div className="flex items-center gap-1.5 shrink-0 text-[#64748B]">
                {summary.durationMs > 0 && <span>{summary.durationMs}ms</span>}
                {summary.status !== 'idle' && !isRunning && (
                  <button
                    type="button"
                    onClick={onClearResults}
                    title="Reset test results"
                    className="text-[#64748B] hover:text-[#CBD5E1] cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3" />
                  </button>
                )}
              </div>
            </div>

            <AnimatePresence initial={false}>
              {isRunning && summary.activeTestName && (
                <motion.div
                  key="active-test-indicator"
                  initial={{ opacity: 0, x: -8 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: 6 }}
                  transition={{ duration: 0.16, ease: EASE_OUT_EXPO }}
                  className="flex items-center gap-1.5 text-[11px] text-[#93C5FD] font-mono truncate"
                >
                  <StatusPulseIcon status="running" className="w-3 h-3" />
                  <span className="truncate">{summary.activeTestName}</span>
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          {/* Search & Filter Row */}
          <div className="space-y-1.5">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter suites or test names..."
                aria-label="Filter test suites"
                className="w-full bg-[#0B0D11] border border-[#242A35] rounded pl-8 pr-7 py-1.5 text-xs text-[#F1F5F9] placeholder-[#64748B] focus:outline-none focus:border-[#3B82F6]"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Clear test filter"
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-[#64748B] hover:text-[#F1F5F9] cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>

            <div className="flex items-center justify-between gap-1.5">
              <div className="flex items-center gap-0.5 p-0.5 rounded bg-[#0B0D11] border border-[#242A35]">
                {(
                  [
                    { id: 'all', label: 'All' },
                    { id: 'passed', label: 'Passed' },
                    { id: 'failed', label: 'Failed' },
                  ] as const
                ).map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setStatusFilter(f.id)}
                    className={`px-2 py-0.5 rounded text-[11px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
                      statusFilter === f.id
                        ? 'bg-[#181C24] text-[#F1F5F9]'
                        : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={onToggleIntegritySuite}
                  title="Toggle built-in Workspace Integrity & SDK Compliance suite"
                  className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[11px] transition-colors whitespace-nowrap cursor-pointer ${
                    includeIntegritySuite
                      ? 'border-[#3B82F6]/50 bg-[#181C24] text-[#CBD5E1]'
                      : 'border-[#242A35] bg-[#0B0D11] text-[#64748B]'
                  }`}
                >
                  <ShieldCheck className="w-3 h-3" />
                  <span>Checks</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowNewTestForm((v) => !v)}
                  title="Create new *.test.ts suite"
                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-[#242A35] bg-[#0B0D11] hover:border-[#333C4B] text-[11px] text-[#CBD5E1] whitespace-nowrap cursor-pointer"
                >
                  <FilePlus className="w-3 h-3" />
                  <span>New</span>
                </button>
              </div>
            </div>
          </div>

          {/* Inline New Test Suite Form */}
          <AnimatePresence initial={false}>
            {showNewTestForm && (
              <motion.form
                key="new-test-form"
                initial={{ opacity: 0, y: -6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: 0.16, ease: EASE_OUT_EXPO }}
                onSubmit={handleCreateSubmit}
                className="pt-1 space-y-1.5 border-t border-[#242A35]"
              >
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={newTestPath}
                    onChange={(e) => setNewTestPath(e.target.value)}
                    placeholder="src/module.test.ts"
                    className="flex-1 min-w-0 bg-[#0B0D11] border border-[#242A35] rounded px-2 py-1 text-xs font-mono text-[#F1F5F9] focus:outline-none focus:border-[#3B82F6]"
                  />
                  <button
                    type="submit"
                    className="px-2.5 py-1 rounded bg-[#3B82F6] hover:bg-[#2563EB] text-[11px] font-medium text-white cursor-pointer"
                  >
                    Add
                  </button>
                </div>
              </motion.form>
            )}
          </AnimatePresence>
        </div>

        {/* SUITES & LIVE TEST RESULTS LIST */}
        <div className="flex-1 overflow-y-auto p-2 space-y-2">
          {unitSuiteCount === 0 && (
            <div className="rounded-md border border-[#242A35] bg-[#0B0D11] p-2.5 flex items-center justify-between gap-2 text-xs">
              <span className="text-[#94A3B8]">No <span className="font-mono">*.test.ts</span> files yet.</span>
              <button
                type="button"
                onClick={() => onCreateTestFile('src/agent.test.ts')}
                className="text-[#60A5FA] hover:underline whitespace-nowrap cursor-pointer"
              >
                + Create starter suite
              </button>
            </div>
          )}

          {filteredSuites.length === 0 ? (
            <div className="py-8 text-center px-3 space-y-1.5">
              <p className="text-xs text-[#94A3B8]">No test suites match the current filter.</p>
              {(searchQuery || statusFilter !== 'all') && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setStatusFilter('all');
                  }}
                  className="text-xs text-[#60A5FA] hover:underline cursor-pointer"
                >
                  Clear filters
                </button>
              )}
            </div>
          ) : (
            <AnimatePresence initial={false}>
              {filteredSuites.map((suite, suiteIndex) => {
                const isCollapsed = collapsedSuites.has(suite.id);
                const totalSuiteTests = suite.tests.length;
                return (
                  <motion.div
                    key={suite.id}
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -4 }}
                    transition={{
                      duration: 0.2,
                      delay: Math.min(suiteIndex * 0.03, 0.12),
                      ease: EASE_OUT_EXPO,
                    }}
                    className={`rounded-md border overflow-hidden transition-colors duration-200 ${
                      suite.status === 'running'
                        ? 'border-[#3B82F6]/60 bg-[#0B0D11]'
                        : suite.status === 'failed'
                        ? 'border-red-900/60 bg-[#0B0D11]'
                        : suite.status === 'passed'
                        ? 'border-emerald-900/50 bg-[#0B0D11]'
                        : 'border-[#242A35] bg-[#0B0D11]'
                    }`}
                  >
                    {/* Suite Header */}
                    <div className="flex items-center justify-between gap-1.5 px-2.5 py-2 bg-[#141821]/70">
                      <button
                        type="button"
                        onClick={() => toggleSuiteCollapse(suite.id)}
                        className="flex items-center gap-1.5 min-w-0 flex-1 text-left cursor-pointer"
                      >
                        {isCollapsed ? (
                          <ChevronRight className="w-3.5 h-3.5 text-[#64748B] shrink-0" />
                        ) : (
                          <ChevronDown className="w-3.5 h-3.5 text-[#64748B] shrink-0" />
                        )}
                        <StatusPulseIcon status={suite.status} />
                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-medium text-[#F1F5F9] truncate">
                            {suite.name}
                          </div>
                          <div className="text-[10px] font-mono text-[#64748B] truncate tabular-nums">
                            {suite.kind === 'integrity' ? 'Built-in compliance' : suite.filePath}
                            {typeof suite.durationMs === 'number' ? ` · ${suite.durationMs}ms` : ''}
                          </div>
                        </div>
                      </button>

                      <div className="flex items-center gap-1 shrink-0">
                        {totalSuiteTests > 0 && (
                          <span className="text-[10px] font-mono text-[#94A3B8] tabular-nums mr-0.5">
                            {suite.passedCount}/{totalSuiteTests}
                          </span>
                        )}
                        {suite.kind === 'unit' && (
                          <button
                            type="button"
                            onClick={() => onOpenFileByPath(suite.filePath)}
                            title={`Open ${suite.filePath} in editor`}
                            className="p-1 rounded text-[#64748B] hover:text-[#F1F5F9] hover:bg-[#181C24] cursor-pointer"
                          >
                            <FileCode2 className="w-3 h-3" />
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={isRunning}
                          onClick={() => onRunSuites([suite.filePath])}
                          title={`Run ${suite.name}`}
                          className="p-1 rounded text-[#94A3B8] hover:text-[#60A5FA] hover:bg-[#181C24] disabled:opacity-35 cursor-pointer"
                        >
                          <Play className="w-3 h-3" />
                        </button>
                      </div>
                    </div>

                    {/* Test Cases List */}
                    <AnimatePresence initial={false}>
                      {!isCollapsed && (
                        <motion.div
                          key="suite-tests"
                          initial={{ opacity: 0, y: -4 }}
                          animate={{ opacity: 1, y: 0 }}
                          exit={{ opacity: 0, y: -4 }}
                          transition={{ duration: 0.16, ease: EASE_OUT_EXPO }}
                          className="divide-y divide-[#181C24]"
                        >
                          {suite.tests.length === 0 ? (
                            <div className="px-3 py-2 text-[11px] text-[#64748B]">
                              Click Play to execute this suite in real-time.
                            </div>
                          ) : (
                            <AnimatePresence initial={false}>
                              {suite.tests.map((testCase, idx) => {
                                const isFailed = testCase.status === 'failed';
                                const isErrorExpanded =
                                  isFailed &&
                                  (expandedErrors.has(testCase.id) || suite.failedCount <= 2);

                                return (
                                  <TestCaseRow
                                    key={testCase.id}
                                    suite={suite}
                                    testCase={testCase}
                                    index={idx}
                                    isErrorExpanded={isErrorExpanded}
                                    onToggleErrorExpand={toggleErrorExpand}
                                    onFixFailureWithAgent={onFixFailureWithAgent}
                                  />
                                );
                              })}
                            </AnimatePresence>
                          )}
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </motion.div>
                );
              })}
            </AnimatePresence>
          )}
        </div>

        {/* LIVE CONSOLE STREAM FOOTER */}
        <div className="shrink-0 border-t border-[#242A35] bg-[#0F1218]">
          <button
            type="button"
            onClick={() => setShowConsole((v) => !v)}
            className="w-full flex items-center justify-between px-3 py-1.5 text-[11px] text-[#94A3B8] hover:text-[#F1F5F9] cursor-pointer"
          >
            <span className="inline-flex items-center gap-1.5 font-mono">
              <Terminal className="w-3 h-3 text-[#64748B]" />
              <span>Console Output</span>
              {allLogs.length > 0 && (
                <span className="text-[#60A5FA] tabular-nums">({allLogs.length})</span>
              )}
            </span>
            {showConsole ? (
              <ChevronDown className="w-3.5 h-3.5 text-[#64748B]" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5 text-[#64748B]" />
            )}
          </button>

          <AnimatePresence initial={false}>
            {showConsole && (
              <motion.div
                key="console-drawer"
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 4 }}
                transition={{ duration: 0.16, ease: EASE_OUT_EXPO }}
                className="max-h-32 overflow-y-auto border-t border-[#242A35] bg-[#0B0D11] px-2.5 py-2 space-y-1 font-mono text-[10px]"
              >
                {allLogs.length === 0 ? (
                  <p className="text-[#64748B]">No console output captured from test run.</p>
                ) : (
                  allLogs.map((entry, idx) => (
                    <motion.div
                      key={idx}
                      initial={{ opacity: 0, x: -8 }}
                      animate={{ opacity: 1, x: 0 }}
                      transition={{ duration: 0.14, ease: EASE_OUT_EXPO }}
                      className={
                        entry.level === 'error'
                          ? 'text-red-300'
                          : entry.level === 'warn'
                          ? 'text-amber-300'
                          : 'text-[#CBD5E1]'
                      }
                    >
                      <span className="text-[#64748B] mr-1.5">[{entry.suiteName}]</span>
                      <span>{entry.text}</span>
                    </motion.div>
                  ))
                )}
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>
    </MotionConfig>
  );
}

