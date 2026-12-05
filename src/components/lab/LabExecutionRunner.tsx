import React, { useMemo, useRef, useState } from 'react';
import {
  ArrowUpDown,
  Award,
  CheckCircle2,
  Download,
  Gauge,
  Loader2,
  Play,
  Square,
  X,
  XCircle,
} from 'lucide-react';
import { usePlatform } from '../../store/PlatformContext';
import { EvalCase, EvalCheckResult, GeminiTextModel, TEXT_MODELS } from '../../types';
import { getModelShortLabel } from '../shared/ModelDropdown';

interface BenchmarkCellResult {
  caseId: string;
  caseName: string;
  model: GeminiTextModel;
  status: 'pending' | 'running' | 'passed' | 'failed' | 'error';
  latencyMs?: number;
  totalTokens?: number;
  rubricScore?: number;
  rubricPassed?: boolean;
  rubricRationale?: string;
  checks?: EvalCheckResult[];
  output?: string;
  error?: string;
}

interface BenchmarkRunSnapshot {
  id: string;
  startedAt: string;
  completedAt?: string;
  models: GeminiTextModel[];
  caseIds: string[];
  includeRubric: boolean;
  cells: Record<string, BenchmarkCellResult>; // key: `${caseId}::${model}`
}

interface ModelAggregateMetrics {
  model: GeminiTextModel;
  total: number;
  completed: number;
  passed: number;
  failed: number;
  errors: number;
  passRate: number;
  avgLatencyMs: number | null;
  p95LatencyMs: number | null;
  avgTokens: number | null;
  totalTokens: number;
  avgRubric: number | null;
  tokensPerSec: number | null;
}

type SortKey = 'passRate' | 'avgLatencyMs' | 'p95LatencyMs' | 'avgRubric' | 'avgTokens' | 'tokensPerSec';

function cellKey(caseId: string, model: GeminiTextModel): string {
  return `${caseId}::${model}`;
}

function computePercentile(sortedValues: number[], percentile: number): number {
  if (sortedValues.length === 0) return 0;
  const idx = Math.min(
    sortedValues.length - 1,
    Math.max(0, Math.ceil((percentile / 100) * sortedValues.length) - 1)
  );
  return sortedValues[idx];
}

export function LabExecutionRunner() {
  const { evalCases, recordTrace, pushToast } = usePlatform();

  const [selectedCaseIds, setSelectedCaseIds] = useState<string[]>(() =>
    evalCases.map((c) => c.id)
  );
  const [selectedModels, setSelectedModels] = useState<GeminiTextModel[]>([
    'gemini-3.1-flash-lite',
    'gemini-4-hydrogen',
    'gemini-4-neon',
  ]);
  const [includeRubric, setIncludeRubric] = useState<boolean>(true);
  const [isRunning, setIsRunning] = useState<boolean>(false);
  const [runs, setRuns] = useState<BenchmarkRunSnapshot[]>([]);
  const [activeRunId, setActiveRunId] = useState<string | null>(null);
  const [inspectedKey, setInspectedKey] = useState<string | null>(null);
  const [sortKey, setSortKey] = useState<SortKey>('passRate');
  const [sortAsc, setSortAsc] = useState<boolean>(false);

  const abortRef = useRef<AbortController | null>(null);

  const validSelectedCases = useMemo<EvalCase[]>(() => {
    const set = new Set(selectedCaseIds);
    return evalCases.filter((c) => set.has(c.id));
  }, [evalCases, selectedCaseIds]);

  const activeRun = useMemo(() => {
    return runs.find((r) => r.id === activeRunId) || runs[0] || null;
  }, [runs, activeRunId]);

  const toggleCase = (id: string) => {
    setSelectedCaseIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const toggleModel = (model: GeminiTextModel) => {
    setSelectedModels((prev) =>
      prev.includes(model)
        ? prev.length > 1
          ? prev.filter((m) => m !== model)
          : prev
        : [...prev, model]
    );
  };

  const handleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortAsc((v) => !v);
    } else {
      setSortKey(key);
      // Lower is better for latency & tokens; higher is better for passRate, rubric, throughput
      setSortAsc(key === 'avgLatencyMs' || key === 'p95LatencyMs' || key === 'avgTokens');
    }
  };

  const handleStopRun = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setIsRunning(false);
    pushToast('Stopped benchmark suite execution', 'info');
  };

  const handleRunSuite = async () => {
    if (isRunning || validSelectedCases.length === 0 || selectedModels.length === 0) return;

    const runId = `bench-${Date.now()}`;
    const initialCells: Record<string, BenchmarkCellResult> = {};
    for (const c of validSelectedCases) {
      for (const m of selectedModels) {
        initialCells[cellKey(c.id, m)] = {
          caseId: c.id,
          caseName: c.name,
          model: m,
          status: 'pending',
        };
      }
    }

    const newRun: BenchmarkRunSnapshot = {
      id: runId,
      startedAt: new Date().toISOString(),
      models: [...selectedModels],
      caseIds: validSelectedCases.map((c) => c.id),
      includeRubric,
      cells: initialCells,
    };

    setRuns((prev) => [newRun, ...prev.slice(0, 9)]);
    setActiveRunId(runId);
    setInspectedKey(null);
    setIsRunning(true);

    const controller = new AbortController();
    abortRef.current = controller;

    const patchCell = (key: string, patch: Partial<BenchmarkCellResult>) => {
      setRuns((prev) =>
        prev.map((run) =>
          run.id === runId
            ? {
                ...run,
                cells: {
                  ...run.cells,
                  [key]: { ...run.cells[key], ...patch },
                },
              }
            : run
        )
      );
    };

    try {
      for (const evalCase of validSelectedCases) {
        if (controller.signal.aborted) break;

        // Run all selected models for this benchmark case in parallel
        await Promise.all(
          selectedModels.map(async (model) => {
            if (controller.signal.aborted) return;
            const key = cellKey(evalCase.id, model);
            patchCell(key, { status: 'running' });

            try {
              const res = await fetch('/api/lab/eval', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                signal: controller.signal,
                body: JSON.stringify({
                  model,
                  prompt: evalCase.prompt,
                  requireNoLegacySdk: evalCase.requireNoLegacySdk,
                  requireValidJson: evalCase.requireValidJson,
                  mustInclude: evalCase.mustInclude,
                  rubric: includeRubric ? evalCase.rubric : '',
                }),
              });
              const data = await res.json();
              if (!res.ok) {
                throw new Error(data.error || `Request failed (${res.status})`);
              }

              const passedAll = Boolean(data.passedAll);
              patchCell(key, {
                status: passedAll ? 'passed' : 'failed',
                latencyMs: data.latencyMs,
                totalTokens: data.totalTokens,
                rubricScore: data.rubricScore,
                rubricPassed: data.rubricPassed,
                rubricRationale: data.rubricRationale,
                checks: data.checks || [],
                output: data.output || '',
              });

              recordTrace({
                pillar: 'lab',
                action: `Benchmark: ${evalCase.name}`,
                model,
                interactionId: data.interactionId,
                latencyMs: data.latencyMs,
                totalTokens: data.totalTokens,
                status: 'ok',
                requestSummary: evalCase.prompt.slice(0, 140),
                responseSummary: passedAll
                  ? `PASS (${data.latencyMs}ms)`
                  : `FAIL (${data.latencyMs}ms)`,
                steps: data.steps,
              });
            } catch (err) {
              if (controller.signal.aborted) return;
              const msg = err instanceof Error ? err.message : 'Benchmark execution failed.';
              patchCell(key, {
                status: 'error',
                error: msg,
              });
              recordTrace({
                pillar: 'lab',
                action: `Benchmark: ${evalCase.name}`,
                model,
                latencyMs: 0,
                status: 'error',
                requestSummary: evalCase.prompt.slice(0, 140),
                responseSummary: '',
                error: msg,
              });
            }
          })
        );
      }

      setRuns((prev) =>
        prev.map((run) =>
          run.id === runId ? { ...run, completedAt: new Date().toISOString() } : run
        )
      );

      if (!controller.signal.aborted) {
        pushToast(
          `Completed benchmark suite (${validSelectedCases.length} cases × ${selectedModels.length} models)`,
          'success'
        );
      }
    } finally {
      abortRef.current = null;
      setIsRunning(false);
    }
  };

  // Aggregate per-model metrics for the active run
  const modelMetrics = useMemo<ModelAggregateMetrics[]>(() => {
    if (!activeRun) return [];
    const list: ModelAggregateMetrics[] = activeRun.models.map((model) => {
      const cells = activeRun.caseIds
        .map((cid) => activeRun.cells[cellKey(cid, model)])
        .filter(Boolean);

      const completed = cells.filter(
        (c) => c.status === 'passed' || c.status === 'failed' || c.status === 'error'
      );
      const passed = cells.filter((c) => c.status === 'passed').length;
      const failed = cells.filter((c) => c.status === 'failed').length;
      const errors = cells.filter((c) => c.status === 'error').length;

      const latencies = completed
        .map((c) => c.latencyMs)
        .filter((v): v is number => typeof v === 'number' && v > 0)
        .sort((a, b) => a - b);

      const tokenValues = completed
        .map((c) => c.totalTokens)
        .filter((v): v is number => typeof v === 'number' && v >= 0);

      const rubricValues = completed
        .map((c) => c.rubricScore)
        .filter((v): v is number => typeof v === 'number');

      const totalTokens = tokenValues.reduce((sum, n) => sum + n, 0);
      const totalLatencyMs = latencies.reduce((sum, n) => sum + n, 0);
      const avgLatencyMs =
        latencies.length > 0 ? Math.round(totalLatencyMs / latencies.length) : null;
      const p95LatencyMs =
        latencies.length > 0 ? computePercentile(latencies, 95) : null;
      const avgTokens =
        tokenValues.length > 0 ? Math.round(totalTokens / tokenValues.length) : null;
      const avgRubric =
        rubricValues.length > 0
          ? Math.round(rubricValues.reduce((s, n) => s + n, 0) / rubricValues.length)
          : null;
      const tokensPerSec =
        totalTokens > 0 && totalLatencyMs > 0
          ? Number(((totalTokens / totalLatencyMs) * 1000).toFixed(1))
          : null;

      return {
        model,
        total: cells.length,
        completed: completed.length,
        passed,
        failed,
        errors,
        passRate: completed.length > 0 ? Math.round((passed / completed.length) * 100) : 0,
        avgLatencyMs,
        p95LatencyMs,
        avgTokens,
        totalTokens,
        avgRubric,
        tokensPerSec,
      };
    });

    list.sort((a, b) => {
      const av = a[sortKey];
      const bv = b[sortKey];
      if (av === null && bv === null) return 0;
      if (av === null) return 1;
      if (bv === null) return -1;
      return sortAsc ? av - bv : bv - av;
    });

    return list;
  }, [activeRun, sortKey, sortAsc]);

  const fastestModel = useMemo(() => {
    const withLatency = modelMetrics.filter((m) => m.avgLatencyMs !== null);
    if (withLatency.length === 0) return null;
    return withLatency.reduce((best, cur) =>
      (cur.avgLatencyMs ?? Infinity) < (best.avgLatencyMs ?? Infinity) ? cur : best
    ).model;
  }, [modelMetrics]);

  const topPassModel = useMemo(() => {
    const withCompleted = modelMetrics.filter((m) => m.completed > 0);
    if (withCompleted.length === 0) return null;
    return withCompleted.reduce((best, cur) =>
      cur.passRate > best.passRate ? cur : best
    ).model;
  }, [modelMetrics]);

  const progress = useMemo(() => {
    if (!activeRun) return { done: 0, total: 0, pct: 0 };
    const allCells = Object.values(activeRun.cells);
    const done = allCells.filter(
      (c) => c.status === 'passed' || c.status === 'failed' || c.status === 'error'
    ).length;
    const total = allCells.length;
    return { done, total, pct: total > 0 ? Math.round((done / total) * 100) : 0 };
  }, [activeRun]);

  const inspectedCell = activeRun && inspectedKey ? activeRun.cells[inspectedKey] ?? null : null;

  const handleExportCsv = () => {
    if (!activeRun || modelMetrics.length === 0) return;
    const headers = [
      'model',
      'passed',
      'completed',
      'pass_rate_pct',
      'avg_latency_ms',
      'p95_latency_ms',
      'avg_rubric_score',
      'avg_tokens',
      'total_tokens',
      'tokens_per_sec',
      'errors',
    ];
    const rows = modelMetrics.map((m) => [
      m.model,
      m.passed,
      m.completed,
      m.passRate,
      m.avgLatencyMs ?? '',
      m.p95LatencyMs ?? '',
      m.avgRubric ?? '',
      m.avgTokens ?? '',
      m.totalTokens,
      m.tokensPerSec ?? '',
      m.errors,
    ]);
    const csv = [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `kestrel-benchmark-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    pushToast('Exported benchmark comparison CSV', 'success');
  };

  const plannedTotalRuns = validSelectedCases.length * selectedModels.length;

  return (
    <div className="h-full flex flex-col bg-[#0B0D11] overflow-hidden">
      {/* Top Configuration Strip */}
      <div className="p-4 border-b border-[#242A35] bg-[#12151B] space-y-3 shrink-0">
        <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] gap-4">
          {/* Benchmark Cases Selector */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-[#E2E8F0]">
                Benchmark Suite Cases ({validSelectedCases.length}/{evalCases.length})
              </span>
              <div className="flex items-center gap-2 text-[11px]">
                <button
                  type="button"
                  disabled={isRunning}
                  onClick={() => setSelectedCaseIds(evalCases.map((c) => c.id))}
                  className="text-[#60A5FA] hover:underline disabled:opacity-40 cursor-pointer"
                >
                  Select all
                </button>
                <span className="text-[#333C4B]">·</span>
                <button
                  type="button"
                  disabled={isRunning}
                  onClick={() => setSelectedCaseIds([])}
                  className="text-[#94A3B8] hover:text-[#F1F5F9] disabled:opacity-40 cursor-pointer"
                >
                  Clear
                </button>
              </div>
            </div>
            <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto">
              {evalCases.map((c) => {
                const checked = selectedCaseIds.includes(c.id);
                return (
                  <button
                    key={c.id}
                    type="button"
                    disabled={isRunning}
                    onClick={() => toggleCase(c.id)}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded border text-xs transition-colors disabled:opacity-60 cursor-pointer ${
                      checked
                        ? 'border-[#3B82F6] bg-[#3B82F6]/12 text-[#F1F5F9]'
                        : 'border-[#242A35] bg-[#0B0D11] text-[#94A3B8] hover:border-[#333C4B]'
                    }`}
                  >
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${
                        checked ? 'bg-[#3B82F6]' : 'bg-[#475569]'
                      }`}
                    />
                    <span className="truncate max-w-[220px]">{c.name}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Target Models Selector */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-[#E2E8F0]">
                Target Models ({selectedModels.length}/{TEXT_MODELS.length})
              </span>
              <label className="inline-flex items-center gap-1.5 text-[11px] text-[#94A3B8] cursor-pointer">
                <input
                  type="checkbox"
                  disabled={isRunning}
                  checked={includeRubric}
                  onChange={(e) => setIncludeRubric(e.target.checked)}
                  className="accent-[#3B82F6]"
                />
                <span>Carbon rubric grading</span>
              </label>
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              {TEXT_MODELS.map((m) => {
                const active = selectedModels.includes(m.id);
                return (
                  <button
                    key={m.id}
                    type="button"
                    disabled={isRunning}
                    onClick={() => toggleModel(m.id)}
                    className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded border text-xs transition-colors disabled:opacity-60 cursor-pointer ${
                      active
                        ? 'border-[#3B82F6] bg-[#3B82F6]/12 text-[#F1F5F9]'
                        : 'border-[#242A35] bg-[#0B0D11] text-[#94A3B8] hover:border-[#333C4B]'
                    }`}
                  >
                    <span className="font-medium truncate">{getModelShortLabel(m.id)}</span>
                    <span className="font-mono text-[10px] text-[#64748B] truncate">{m.id}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Action & Progress Row */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <div className="flex items-center gap-3 min-w-0">
            <span className="text-xs font-mono text-[#94A3B8] tabular-nums whitespace-nowrap">
              Matrix: {validSelectedCases.length} cases × {selectedModels.length} models ={' '}
              <strong className="text-[#F1F5F9]">{plannedTotalRuns} runs</strong>
            </span>
            {activeRun && (
              <div className="hidden sm:flex items-center gap-2">
                <div className="w-28 h-1.5 rounded-full bg-[#0B0D11] border border-[#242A35] overflow-hidden">
                  <div
                    style={{ width: `${progress.pct}%` }}
                    className="h-full bg-[#3B82F6] transition-all"
                  />
                </div>
                <span className="text-[11px] font-mono text-[#64748B] tabular-nums">
                  {progress.done}/{progress.total} ({progress.pct}%)
                </span>
              </div>
            )}
          </div>

          <div className="flex items-center gap-2">
            {runs.length > 1 && (
              <select
                value={activeRun?.id || ''}
                onChange={(e) => {
                  setActiveRunId(e.target.value);
                  setInspectedKey(null);
                }}
                className="bg-[#0B0D11] border border-[#242A35] rounded-md px-2.5 py-1.5 text-xs font-mono text-[#CBD5E1] focus:outline-none focus:border-[#3B82F6]"
              >
                {runs.map((r) => (
                  <option key={r.id} value={r.id}>
                    {new Date(r.startedAt).toLocaleTimeString()} · {r.caseIds.length}×
                    {r.models.length}
                  </option>
                ))}
              </select>
            )}

            {activeRun && progress.done > 0 && (
              <button
                type="button"
                onClick={handleExportCsv}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-[#242A35] bg-[#181C24] hover:border-[#333C4B] text-xs text-[#E2E8F0] transition-colors whitespace-nowrap cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Export CSV</span>
              </button>
            )}

            {isRunning ? (
              <button
                type="button"
                onClick={handleStopRun}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md border border-red-800/60 bg-red-950/40 hover:bg-red-950/70 text-xs font-medium text-red-200 transition-colors whitespace-nowrap cursor-pointer"
              >
                <Square className="w-3 h-3 fill-current" />
                <span>Stop Suite</span>
              </button>
            ) : (
              <button
                type="button"
                disabled={plannedTotalRuns === 0}
                onClick={handleRunSuite}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-md bg-[#3B82F6] hover:bg-[#2563EB] disabled:opacity-45 disabled:cursor-not-allowed text-xs font-medium text-white transition-colors whitespace-nowrap cursor-pointer"
              >
                <Play className="w-3.5 h-3.5" />
                <span>Run Benchmark Suite</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Main Results Body */}
      <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-5">
        {!activeRun ? (
          <div className="h-full flex items-center justify-center">
            <div className="text-center max-w-md space-y-2">
              <Gauge className="w-8 h-8 mx-auto text-[#475569]" />
              <p className="text-sm font-medium text-[#F1F5F9]">
                Multi-Model Benchmark Execution Runner
              </p>
              <p className="text-xs text-[#64748B] leading-relaxed">
                Execute your evaluation suites across Flash-Lite, Flash (Hydrogen), Pro (Neon),
                and Carbon simultaneously to compare pass rates, average &amp; P95 latency,
                rubric scores, token usage, and throughput in one table.
              </p>
            </div>
          </div>
        ) : (
          <>
            {/* TABLE 1: AGGREGATED PERFORMANCE COMPARISON */}
            <section className="rounded-md border border-[#242A35] bg-[#12151B] overflow-hidden">
              <div className="px-4 py-3 border-b border-[#242A35] flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-[#F1F5F9]">
                    Model Performance Comparison
                  </h2>
                  <p className="text-[11px] font-mono text-[#64748B] tabular-nums">
                    Started {new Date(activeRun.startedAt).toLocaleTimeString()}
                    {activeRun.completedAt
                      ? ` · Completed ${new Date(activeRun.completedAt).toLocaleTimeString()}`
                      : ' · Executing...'}
                  </p>
                </div>
                <span className="text-[11px] text-[#64748B]">
                  Click column headers to sort
                </span>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="bg-[#0F1218] border-b border-[#242A35] text-[#94A3B8]">
                    <tr>
                      <th className="py-2.5 px-4 font-medium">Model</th>
                      {(
                        [
                          { key: 'passRate', label: 'Pass Rate' },
                          { key: 'avgLatencyMs', label: 'Avg Latency' },
                          { key: 'p95LatencyMs', label: 'P95 Latency' },
                          { key: 'avgRubric', label: 'Avg Rubric' },
                          { key: 'avgTokens', label: 'Avg Tokens' },
                          { key: 'tokensPerSec', label: 'Throughput' },
                        ] as Array<{ key: SortKey; label: string }>
                      ).map((col) => (
                        <th key={col.key} className="py-2.5 px-3 font-medium text-right">
                          <button
                            type="button"
                            onClick={() => handleSort(col.key)}
                            className={`inline-flex items-center gap-1 hover:text-[#F1F5F9] cursor-pointer ${
                              sortKey === col.key ? 'text-[#60A5FA]' : ''
                            }`}
                          >
                            <span>{col.label}</span>
                            <ArrowUpDown className="w-3 h-3 opacity-60" />
                          </button>
                        </th>
                      ))}
                      <th className="py-2.5 px-4 font-medium text-right">Total Tokens</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#1C212B]">
                    {modelMetrics.map((m) => {
                      const isFastest = fastestModel === m.model && modelMetrics.length > 1;
                      const isTopPass =
                        topPassModel === m.model && m.passed > 0 && modelMetrics.length > 1;

                      return (
                        <tr key={m.model} className="hover:bg-[#181C24]/50 transition-colors">
                          <td className="py-3 px-4">
                            <div className="flex items-center gap-2">
                              <div>
                                <div className="font-medium text-[#F1F5F9] flex items-center gap-1.5">
                                  <span>{getModelShortLabel(m.model)}</span>
                                  {isTopPass && (
                                    <span
                                      title="Highest pass rate in this run"
                                      className="inline-flex items-center gap-0.5 text-[10px] font-mono text-emerald-400"
                                    >
                                      <Award className="w-3 h-3" />
                                    </span>
                                  )}
                                </div>
                                <div className="font-mono text-[11px] text-[#64748B]">
                                  {m.model}
                                </div>
                              </div>
                            </div>
                          </td>

                          <td className="py-3 px-3 text-right font-mono tabular-nums">
                            <div className="flex items-center justify-end gap-2">
                              <div className="w-16 h-1.5 rounded-full bg-[#0B0D11] overflow-hidden">
                                <div
                                  style={{ width: `${m.passRate}%` }}
                                  className={`h-full ${
                                    m.passRate >= 80
                                      ? 'bg-emerald-500'
                                      : m.passRate >= 50
                                      ? 'bg-amber-500'
                                      : 'bg-red-500'
                                  }`}
                                />
                              </div>
                              <span className="text-[#F1F5F9] w-9">{m.passRate}%</span>
                              <span className="text-[#64748B] text-[11px]">
                                ({m.passed}/{m.completed})
                              </span>
                            </div>
                          </td>

                          <td className="py-3 px-3 text-right font-mono tabular-nums">
                            <span
                              className={
                                isFastest ? 'text-emerald-400 font-semibold' : 'text-[#E2E8F0]'
                              }
                            >
                              {m.avgLatencyMs !== null ? `${m.avgLatencyMs}ms` : '—'}
                            </span>
                          </td>

                          <td className="py-3 px-3 text-right font-mono tabular-nums text-[#94A3B8]">
                            {m.p95LatencyMs !== null ? `${m.p95LatencyMs}ms` : '—'}
                          </td>

                          <td className="py-3 px-3 text-right font-mono tabular-nums text-[#E2E8F0]">
                            {m.avgRubric !== null ? `${m.avgRubric}/100` : '—'}
                          </td>

                          <td className="py-3 px-3 text-right font-mono tabular-nums text-[#CBD5E1]">
                            {m.avgTokens !== null ? m.avgTokens.toLocaleString() : '—'}
                          </td>

                          <td className="py-3 px-3 text-right font-mono tabular-nums text-[#94A3B8]">
                            {m.tokensPerSec !== null ? `${m.tokensPerSec} tok/s` : '—'}
                          </td>

                          <td className="py-3 px-4 text-right font-mono tabular-nums text-[#94A3B8]">
                            {m.totalTokens > 0 ? m.totalTokens.toLocaleString() : '—'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>

            {/* TABLE 2: PER-CASE × MODEL MATRIX */}
            <section className="rounded-md border border-[#242A35] bg-[#12151B] overflow-hidden">
              <div className="px-4 py-3 border-b border-[#242A35] flex items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-[#F1F5F9]">
                    Case-by-Case Execution Matrix
                  </h2>
                  <p className="text-[11px] text-[#64748B]">
                    Click any completed cell to inspect output, assertions, and rubric rationale.
                  </p>
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="bg-[#0F1218] border-b border-[#242A35] text-[#94A3B8]">
                    <tr>
                      <th className="py-2.5 px-4 font-medium min-w-[200px]">Benchmark Case</th>
                      {activeRun.models.map((m) => (
                        <th key={m} className="py-2.5 px-3 font-medium font-mono min-w-[160px]">
                          {getModelShortLabel(m)}
                          <span className="block text-[10px] font-normal text-[#64748B]">
                            {m}
                          </span>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#1C212B]">
                    {activeRun.caseIds.map((cid) => {
                      const caseMeta = evalCases.find((c) => c.id === cid);
                      const fallbackName =
                        activeRun.cells[cellKey(cid, activeRun.models[0])]?.caseName || cid;

                      return (
                        <tr key={cid} className="hover:bg-[#141820]">
                          <td className="py-2.5 px-4 font-medium text-[#F1F5F9]">
                            {caseMeta?.name || fallbackName}
                          </td>
                          {activeRun.models.map((m) => {
                            const key = cellKey(cid, m);
                            const cell = activeRun.cells[key];
                            const isInspected = inspectedKey === key;
                            if (!cell) return <td key={m} className="py-2.5 px-3">—</td>;

                            return (
                              <td key={m} className="py-2 px-3">
                                <button
                                  type="button"
                                  disabled={cell.status === 'pending' || cell.status === 'running'}
                                  onClick={() => setInspectedKey(isInspected ? null : key)}
                                  className={`w-full text-left px-2.5 py-1.5 rounded border transition-colors cursor-pointer disabled:cursor-default ${
                                    isInspected
                                      ? 'border-[#3B82F6] bg-[#1D283A]/70'
                                      : 'border-[#242A35] bg-[#0B0D11] hover:border-[#333C4B]'
                                  }`}
                                >
                                  <div className="flex items-center justify-between gap-2">
                                    {cell.status === 'pending' && (
                                      <span className="text-[11px] text-[#64748B]">Queued</span>
                                    )}
                                    {cell.status === 'running' && (
                                      <span className="inline-flex items-center gap-1 text-[11px] text-[#60A5FA]">
                                        <Loader2 className="w-3 h-3 animate-spin" />
                                        Running
                                      </span>
                                    )}
                                    {cell.status === 'passed' && (
                                      <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-400">
                                        <CheckCircle2 className="w-3 h-3" />
                                        PASS
                                      </span>
                                    )}
                                    {cell.status === 'failed' && (
                                      <span className="inline-flex items-center gap-1 text-[11px] font-medium text-red-400">
                                        <XCircle className="w-3 h-3" />
                                        FAIL
                                      </span>
                                    )}
                                    {cell.status === 'error' && (
                                      <span className="text-[11px] font-medium text-red-400">
                                        ERR
                                      </span>
                                    )}
                                    {typeof cell.latencyMs === 'number' && (
                                      <span className="font-mono text-[11px] text-[#94A3B8] tabular-nums">
                                        {cell.latencyMs}ms
                                      </span>
                                    )}
                                  </div>
                                  {(typeof cell.totalTokens === 'number' ||
                                    typeof cell.rubricScore === 'number') && (
                                    <div className="mt-0.5 flex items-center justify-between text-[10px] font-mono text-[#64748B] tabular-nums">
                                      <span>
                                        {typeof cell.totalTokens === 'number'
                                          ? `${cell.totalTokens} tok`
                                          : ''}
                                      </span>
                                      <span>
                                        {typeof cell.rubricScore === 'number'
                                          ? `rubric ${cell.rubricScore}/100`
                                          : ''}
                                      </span>
                                    </div>
                                  )}
                                </button>
                              </td>
                            );
                          })}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>

            {/* CELL INSPECTOR PANEL */}
            {inspectedCell && (
              <section className="rounded-md border border-[#242A35] bg-[#12151B] overflow-hidden">
                <div className="px-4 py-2.5 border-b border-[#242A35] bg-[#181C24] flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0 text-xs">
                    <span className="font-semibold text-[#F1F5F9] truncate">
                      {inspectedCell.caseName}
                    </span>
                    <span className="font-mono text-[#60A5FA]">{inspectedCell.model}</span>
                    {typeof inspectedCell.latencyMs === 'number' && (
                      <span className="font-mono text-[#94A3B8] tabular-nums">
                        · {inspectedCell.latencyMs}ms
                      </span>
                    )}
                    {typeof inspectedCell.totalTokens === 'number' && (
                      <span className="font-mono text-[#94A3B8] tabular-nums">
                        · {inspectedCell.totalTokens} tok
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => setInspectedKey(null)}
                    className="p-1 text-[#94A3B8] hover:text-[#F1F5F9] cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="p-4 grid grid-cols-1 lg:grid-cols-[320px_minmax(0,1fr)] gap-4">
                  <div className="space-y-3">
                    {inspectedCell.error ? (
                      <div className="rounded border border-red-900/60 bg-red-950/30 p-3 text-xs text-red-300">
                        {inspectedCell.error}
                      </div>
                    ) : (
                      <>
                        {inspectedCell.checks && inspectedCell.checks.length > 0 && (
                          <div className="space-y-1.5">
                            <span className="text-xs font-medium text-[#94A3B8]">
                              Deterministic Checks
                            </span>
                            {inspectedCell.checks.map((chk, idx) => (
                              <div
                                key={idx}
                                className="flex items-start justify-between gap-2 text-xs py-1.5 border-b border-[#1E2430]"
                              >
                                <div>
                                  <div className="text-[#E2E8F0] font-medium">{chk.label}</div>
                                  <div className="text-[11px] text-[#94A3B8]">{chk.detail}</div>
                                </div>
                                <span
                                  className={`font-mono shrink-0 ${
                                    chk.passed ? 'text-emerald-400' : 'text-red-400'
                                  }`}
                                >
                                  {chk.passed ? 'PASS' : 'FAIL'}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}

                        {inspectedCell.rubricRationale && (
                          <div className="rounded border border-[#242A35] bg-[#0B0D11] p-3 space-y-1">
                            <div className="flex items-center justify-between text-xs font-mono">
                              <span className="text-[#94A3B8]">Rubric Score</span>
                              <span
                                className={
                                  inspectedCell.rubricPassed
                                    ? 'text-emerald-400'
                                    : 'text-red-400'
                                }
                              >
                                {inspectedCell.rubricScore}/100 ·{' '}
                                {inspectedCell.rubricPassed ? 'PASS' : 'FAIL'}
                              </span>
                            </div>
                            <p className="text-xs text-[#CBD5E1] leading-relaxed">
                              {inspectedCell.rubricRationale}
                            </p>
                          </div>
                        )}
                      </>
                    )}
                  </div>

                  <div className="space-y-1 min-w-0">
                    <span className="text-xs font-medium text-[#94A3B8]">Model Output</span>
                    <pre className="rounded border border-[#242A35] bg-[#0B0D11] p-3 text-xs font-mono text-[#E2E8F0] whitespace-pre-wrap overflow-x-auto max-h-72 leading-relaxed">
                      {inspectedCell.output || '(no output)'}
                    </pre>
                  </div>
                </div>
              </section>
            )}
          </>
        )}
      </div>
    </div>
  );
}
