import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Award,
  CheckCircle2,
  ClipboardCheck,
  Columns2,
  Download,
  FileCode2,
  Gauge,
  Loader2,
  Play,
  Plus,
  Search,
  Trash2,
  XCircle,
} from 'lucide-react';
import { usePlatform } from '../../store/PlatformContext';
import { ArenaRun, EvalCase, ExecutionTrace, GeminiTextModel, TEXT_MODELS } from '../../types';
import { LabExecutionRunner } from './LabExecutionRunner';

export function LabView() {
  const {
    activeFile,
    arenaRuns,
    addArenaRun,
    setArenaWinner,
    evalCases,
    setEvalCases,
    traces,
    recordTrace,
    clearTraces,
    pushToast,
    labTab,
    setLabTab,
    setActiveLabExperiment,
  } = usePlatform();

  // Arena State
  const [arenaPrompt, setArenaPrompt] = useState(
    'Design a clean TypeScript helper using @google/genai ai.interactions.create that streams tokens and handles 429 rate-limit retries with exponential backoff.'
  );
  const [arenaSystem, setArenaSystem] = useState(
    'Be concise, production-ready, and strictly use the modern @google/genai SDK.'
  );
  const [selectedModels, setSelectedModels] = useState<GeminiTextModel[]>([
    'gemini-3.1-flash-lite',
    'gemini-4-hydrogen',
    'gemini-4-neon',
  ]);
  const [runningArena, setRunningArena] = useState(false);
  const [activeArenaRunId, setActiveArenaRunId] = useState<string | null>(null);
  const [arenaError, setArenaError] = useState<string | null>(null);

  // Eval State
  const [runningEvalIds, setRunningEvalIds] = useState<Record<string, boolean>>({});
  const [selectedEvalId, setSelectedEvalId] = useState<string | null>(evalCases[0]?.id ?? null);
  const [showNewEvalForm, setShowNewEvalForm] = useState(false);
  const [newEvalName, setNewEvalName] = useState('');
  const [newEvalPrompt, setNewEvalPrompt] = useState('');
  const [newEvalModel, setNewEvalModel] = useState<GeminiTextModel>('gemini-4-hydrogen');
  const [newEvalMustInclude, setNewEvalMustInclude] = useState('');
  const [newEvalRubric, setNewEvalRubric] = useState('');
  const [newEvalRequireJson, setNewEvalRequireJson] = useState(false);

  // Traces State
  const [tracePillarFilter, setTracePillarFilter] = useState<'all' | 'workspace' | 'studio' | 'lab'>(
    'all'
  );
  const [traceSearch, setTraceSearch] = useState('');
  const [selectedTraceId, setSelectedTraceId] = useState<string | null>(null);

  const activeArenaRun =
    arenaRuns.find((r) => r.id === activeArenaRunId) || arenaRuns[0] || null;

  const selectedEvalCase =
    evalCases.find((c) => c.id === selectedEvalId) || evalCases[0] || null;

  const filteredTraces = useMemo(() => {
    const q = traceSearch.trim().toLowerCase();
    return traces.filter((t) => {
      if (tracePillarFilter !== 'all' && t.pillar !== tracePillarFilter) return false;
      if (!q) return true;
      return (
        t.action.toLowerCase().includes(q) ||
        t.model.toLowerCase().includes(q) ||
        t.requestSummary.toLowerCase().includes(q)
      );
    });
  }, [traces, tracePillarFilter, traceSearch]);

  const selectedTrace: ExecutionTrace | null =
    filteredTraces.find((t) => t.id === selectedTraceId) || filteredTraces[0] || null;

  useEffect(() => {
    if (labTab === 'arena') {
      if (activeArenaRun) {
        const snippet = activeArenaRun.prompt.trim().replace(/\s+/g, ' ');
        setActiveLabExperiment(
          snippet.length > 48 ? `${snippet.slice(0, 48)}…` : snippet || 'Arena Comparison'
        );
      } else {
        setActiveLabExperiment(`New Comparison (${selectedModels.length} models)`);
      }
    } else if (labTab === 'runner') {
      setActiveLabExperiment(`Multi-Model Suite (${evalCases.length} cases)`);
    } else if (labTab === 'evals') {
      setActiveLabExperiment(selectedEvalCase?.name || 'Evaluation Cases');
    } else {
      setActiveLabExperiment(selectedTrace?.action || 'Execution Log');
    }
  }, [
    labTab,
    activeArenaRun,
    selectedModels.length,
    evalCases.length,
    selectedEvalCase,
    selectedTrace,
    setActiveLabExperiment,
  ]);

  const toggleArenaModel = (id: GeminiTextModel) => {
    setSelectedModels((prev) =>
      prev.includes(id)
        ? prev.length > 1
          ? prev.filter((m) => m !== id)
          : prev
        : [...prev, id]
    );
  };

  const handleRunArena = async () => {
    if (!arenaPrompt.trim() || selectedModels.length === 0 || runningArena) return;
    setRunningArena(true);
    setArenaError(null);

    try {
      const res = await fetch('/api/lab/arena', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: arenaPrompt.trim(),
          systemInstruction: arenaSystem.trim(),
          models: selectedModels,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Arena run failed.');

      const run: ArenaRun = {
        id: `arena-${Date.now()}`,
        prompt: arenaPrompt.trim(),
        systemInstruction: arenaSystem.trim(),
        results: data.results || [],
        timestamp: new Date().toISOString(),
      };
      addArenaRun(run);
      setActiveArenaRunId(run.id);

      for (const r of run.results) {
        recordTrace({
          pillar: 'lab',
          action: 'Model Arena Run',
          model: r.model,
          interactionId: r.interactionId,
          latencyMs: r.latencyMs,
          totalTokens: r.totalTokens,
          status: r.error ? 'error' : 'ok',
          requestSummary: run.prompt.slice(0, 140),
          responseSummary: r.text.slice(0, 220),
          error: r.error,
        });
      }
      pushToast(`Benchmarked ${run.results.length} models side-by-side`, 'success');
    } catch (err) {
      setArenaError(err instanceof Error ? err.message : 'Arena request failed.');
    } finally {
      setRunningArena(false);
    }
  };

  const runSingleEval = async (evalCase: EvalCase) => {
    setRunningEvalIds((prev) => ({ ...prev, [evalCase.id]: true }));
    try {
      const res = await fetch('/api/lab/eval', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: evalCase.model,
          prompt: evalCase.prompt,
          requireNoLegacySdk: evalCase.requireNoLegacySdk,
          requireValidJson: evalCase.requireValidJson,
          mustInclude: evalCase.mustInclude,
          rubric: evalCase.rubric,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Eval execution failed.');

      setEvalCases((prev) =>
        prev.map((c) =>
          c.id === evalCase.id
            ? {
                ...c,
                lastResult: {
                  output: data.output,
                  latencyMs: data.latencyMs,
                  totalTokens: data.totalTokens,
                  checks: data.checks || [],
                  rubricPassed: data.rubricPassed,
                  rubricScore: data.rubricScore,
                  rubricRationale: data.rubricRationale,
                  passedAll: Boolean(data.passedAll),
                  ranAt: new Date().toISOString(),
                },
              }
            : c
        )
      );

      recordTrace({
        pillar: 'lab',
        action: `Eval: ${evalCase.name}`,
        model: evalCase.model,
        interactionId: data.interactionId,
        latencyMs: data.latencyMs,
        totalTokens: data.totalTokens,
        status: 'ok',
        requestSummary: evalCase.prompt.slice(0, 140),
        responseSummary: data.passedAll ? 'PASSED all assertions' : 'FAILED one or more checks',
        steps: data.steps,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Eval failed.';
      setEvalCases((prev) =>
        prev.map((c) =>
          c.id === evalCase.id
            ? {
                ...c,
                lastResult: {
                  output: '',
                  latencyMs: 0,
                  checks: [],
                  passedAll: false,
                  ranAt: new Date().toISOString(),
                  error: msg,
                },
              }
            : c
        )
      );
    } finally {
      setRunningEvalIds((prev) => ({ ...prev, [evalCase.id]: false }));
    }
  };

  const runAllEvals = async () => {
    for (const c of evalCases) {
      await runSingleEval(c);
    }
    pushToast('Completed evaluation suite run', 'success');
  };

  const handleAddEvalCase = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newEvalName.trim() || !newEvalPrompt.trim()) return;
    const item: EvalCase = {
      id: `eval-${Date.now()}`,
      name: newEvalName.trim(),
      prompt: newEvalPrompt.trim(),
      model: newEvalModel,
      requireNoLegacySdk: true,
      requireValidJson: newEvalRequireJson,
      mustInclude: newEvalMustInclude.trim(),
      rubric: newEvalRubric.trim(),
    };
    setEvalCases((prev) => [...prev, item]);
    setSelectedEvalId(item.id);
    setNewEvalName('');
    setNewEvalPrompt('');
    setNewEvalMustInclude('');
    setNewEvalRubric('');
    setNewEvalRequireJson(false);
    setShowNewEvalForm(false);
    pushToast(`Added eval case "${item.name}"`, 'success');
  };

  const handleExportTraces = () => {
    const blob = new Blob([JSON.stringify(traces, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `kestrel-traces-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    pushToast('Exported execution traces JSON', 'success');
  };

  const evalSummary = useMemo(() => {
    const ran = evalCases.filter((c) => Boolean(c.lastResult));
    const passed = ran.filter((c) => c.lastResult?.passedAll);
    const avgLatency =
      ran.length > 0
        ? Math.round(ran.reduce((acc, c) => acc + (c.lastResult?.latencyMs || 0), 0) / ran.length)
        : null;
    return { total: evalCases.length, ran: ran.length, passed: passed.length, avgLatency };
  }, [evalCases]);

  return (
    <div className="h-full flex flex-col bg-[#0B0D11] overflow-hidden">
      {/* Lab Sub-Navigation Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4 px-5 py-2.5 border-b border-[#242A35] bg-[#12151B]">
        <div className="flex items-center gap-1 p-0.5 rounded-md bg-[#0B0D11] border border-[#242A35]">
          <button
            type="button"
            onClick={() => setLabTab('arena')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
              labTab === 'arena'
                ? 'bg-[#181C24] text-[#F1F5F9]'
                : 'text-[#94A3B8] hover:text-[#F1F5F9]'
            }`}
          >
            <Columns2 className="w-3.5 h-3.5" />
            <span>Model Arena</span>
          </button>
          <button
            type="button"
            onClick={() => setLabTab('runner')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
              labTab === 'runner'
                ? 'bg-[#181C24] text-[#F1F5F9]'
                : 'text-[#94A3B8] hover:text-[#F1F5F9]'
            }`}
          >
            <Gauge className="w-3.5 h-3.5" />
            <span>Benchmark Runner</span>
          </button>
          <button
            type="button"
            onClick={() => setLabTab('evals')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
              labTab === 'evals'
                ? 'bg-[#181C24] text-[#F1F5F9]'
                : 'text-[#94A3B8] hover:text-[#F1F5F9]'
            }`}
          >
            <ClipboardCheck className="w-3.5 h-3.5" />
            <span>Eval Suites ({evalCases.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setLabTab('traces')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
              labTab === 'traces'
                ? 'bg-[#181C24] text-[#F1F5F9]'
                : 'text-[#94A3B8] hover:text-[#F1F5F9]'
            }`}
          >
            <Activity className="w-3.5 h-3.5" />
            <span>Traces ({traces.length})</span>
          </button>
        </div>

        <span className="text-xs font-mono text-[#64748B] tabular-nums">
          {labTab === 'arena' && `${selectedModels.length} models selected for parallel comparison`}
          {labTab === 'runner' && `${evalCases.length} benchmark cases · ${TEXT_MODELS.length} Gemini models`}
          {labTab === 'evals' &&
            `${evalSummary.passed}/${evalSummary.ran} passed${
              evalSummary.avgLatency !== null ? ` · avg ${evalSummary.avgLatency}ms` : ''
            }`}
          {labTab === 'traces' && `${traces.length} recorded interactions`}
        </span>
      </div>

      {/* TAB CONTENT */}
      <div className="flex-1 min-h-0 overflow-hidden">
        {labTab === 'runner' && <LabExecutionRunner />}
        {labTab === 'arena' && (
          <div className="h-full flex flex-col overflow-hidden">
            {/* Arena Prompt Controls */}
            <div className="p-4 border-b border-[#242A35] bg-[#12151B] space-y-3">
              <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_320px] gap-4">
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-[#E2E8F0]">Benchmark Prompt</span>
                    <button
                      type="button"
                      onClick={() =>
                        setArenaPrompt(
                          `Review and optimize ${activeFile.path} for modern Gemini Interactions API usage:\n\n\`\`\`${activeFile.language}\n${activeFile.content}\n\`\`\``
                        )
                      }
                      className="inline-flex items-center gap-1 text-[#60A5FA] hover:underline cursor-pointer"
                    >
                      <FileCode2 className="w-3.5 h-3.5" />
                      <span>Load {activeFile.path}</span>
                    </button>
                  </div>
                  <textarea
                    rows={3}
                    value={arenaPrompt}
                    onChange={(e) => setArenaPrompt(e.target.value)}
                    placeholder="Enter a coding, reasoning, or migration task to benchmark across models..."
                    className="w-full bg-[#0B0D11] border border-[#242A35] rounded-md px-3 py-2 text-xs text-[#F1F5F9] focus:outline-none focus:border-[#3B82F6] leading-relaxed resize-y"
                  />
                </div>

                <div className="space-y-2">
                  <span className="block text-xs font-medium text-[#E2E8F0]">
                    Models to Compare
                  </span>
                  <div className="grid grid-cols-1 gap-1.5">
                    {TEXT_MODELS.map((m) => {
                      const active = selectedModels.includes(m.id);
                      return (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => toggleArenaModel(m.id)}
                          className={`flex items-center justify-between px-2.5 py-1.5 rounded border text-xs transition-colors cursor-pointer ${
                            active
                              ? 'border-[#3B82F6] bg-[#3B82F6]/12 text-[#F1F5F9]'
                              : 'border-[#242A35] bg-[#0B0D11] text-[#94A3B8] hover:border-[#333C4B]'
                          }`}
                        >
                          <span className="font-mono">{m.id}</span>
                          <span className="text-[11px] text-[#94A3B8]">{m.tier}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <input
                  type="text"
                  value={arenaSystem}
                  onChange={(e) => setArenaSystem(e.target.value)}
                  placeholder="Optional shared system instruction..."
                  className="flex-1 min-w-[240px] bg-[#0B0D11] border border-[#242A35] rounded-md px-3 py-1.5 text-xs text-[#CBD5E1] placeholder-[#64748B] focus:outline-none focus:border-[#3B82F6]"
                />
                <div className="flex items-center gap-2">
                  {arenaRuns.length > 1 && (
                    <select
                      value={activeArenaRun?.id || ''}
                      onChange={(e) => setActiveArenaRunId(e.target.value)}
                      className="bg-[#0B0D11] border border-[#242A35] rounded-md px-2.5 py-1.5 text-xs text-[#CBD5E1] focus:outline-none"
                    >
                      {arenaRuns.map((r) => (
                        <option key={r.id} value={r.id}>
                          {new Date(r.timestamp).toLocaleTimeString()} · {r.results.length} models
                        </option>
                      ))}
                    </select>
                  )}
                  <button
                    type="button"
                    disabled={runningArena || !arenaPrompt.trim()}
                    onClick={handleRunArena}
                    className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-md bg-[#3B82F6] hover:bg-[#2563EB] disabled:opacity-45 text-xs font-medium text-white transition-colors whitespace-nowrap cursor-pointer"
                  >
                    {runningArena ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Play className="w-3.5 h-3.5" />
                    )}
                    <span>{runningArena ? 'Running Parallel...' : 'Compare Models'}</span>
                  </button>
                </div>
              </div>

              {arenaError && (
                <div className="rounded border border-red-900/60 bg-red-950/30 px-3 py-2 text-xs text-red-300">
                  {arenaError}
                </div>
              )}
            </div>

            {/* Arena Results Grid */}
            <div className="flex-1 overflow-auto p-5">
              {!activeArenaRun ? (
                <div className="h-full flex items-center justify-center">
                  <div className="text-center max-w-md space-y-2">
                    <Columns2 className="w-8 h-8 mx-auto text-[#475569]" />
                    <p className="text-sm font-medium text-[#F1F5F9]">
                      Side-by-Side Model Arena
                    </p>
                    <p className="text-xs text-[#64748B] leading-relaxed">
                      Compare real latency, token usage, and code quality across Flash Lite,
                      Hydrogen, Neon, and Carbon on the exact same task, then promote the winner
                      directly to your Workspace agent.
                    </p>
                  </div>
                </div>
              ) : (
                <div
                  className="grid gap-4 items-stretch"
                  style={{
                    gridTemplateColumns: `repeat(${Math.min(
                      activeArenaRun.results.length,
                      3
                    )}, minmax(300px, 1fr))`,
                  }}
                >
                  {activeArenaRun.results.map((res) => {
                    const isWinner = activeArenaRun.winnerModel === res.model;
                    return (
                      <div
                        key={res.model}
                        className={`flex flex-col rounded-md border bg-[#12151B] overflow-hidden ${
                          isWinner ? 'border-[#3B82F6]' : 'border-[#242A35]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 border-b border-[#242A35] bg-[#181C24]">
                          <div className="min-w-0">
                            <div className="font-mono text-xs font-semibold text-[#F1F5F9] truncate">
                              {res.model}
                            </div>
                            <div className="text-[11px] font-mono text-[#94A3B8] tabular-nums">
                              {res.latencyMs}ms
                              {typeof res.totalTokens === 'number'
                                ? ` · ${res.totalTokens} tokens`
                                : ''}
                            </div>
                          </div>
                          <button
                            type="button"
                            disabled={Boolean(res.error)}
                            onClick={() => setArenaWinner(activeArenaRun.id, res.model)}
                            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                              isWinner
                                ? 'bg-[#3B82F6] text-white'
                                : 'border border-[#242A35] bg-[#0B0D11] text-[#CBD5E1] hover:border-[#3B82F6]'
                            }`}
                          >
                            <Award className="w-3.5 h-3.5" />
                            <span>{isWinner ? 'Winner' : 'Promote'}</span>
                          </button>
                        </div>

                        <div className="p-3.5 flex-1 overflow-y-auto max-h-[520px]">
                          {res.error ? (
                            <p className="text-xs text-red-300">{res.error}</p>
                          ) : (
                            <pre className="text-xs font-mono text-[#E2E8F0] whitespace-pre-wrap break-words leading-relaxed">
                              {res.text}
                            </pre>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 2: AUTOMATED EVALUATION & REGRESSION SUITES */}
        {labTab === 'evals' && (
          <div className="h-full grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_440px] overflow-hidden">
            {/* Left Eval Table */}
            <div className="flex flex-col min-h-0 overflow-hidden border-r border-[#242A35]">
              <div className="flex items-center justify-between gap-3 px-5 py-3 border-b border-[#242A35] bg-[#12151B]">
                <div>
                  <h2 className="text-sm font-semibold text-[#F1F5F9]">
                    Automated Regression & Rubric Suite
                  </h2>
                  <p className="text-xs text-[#64748B] font-mono tabular-nums">
                    {evalSummary.passed} passed · {evalSummary.ran - evalSummary.passed} failed ·{' '}
                    {evalSummary.total - evalSummary.ran} pending
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowNewEvalForm((v) => !v)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-[#242A35] bg-[#181C24] hover:border-[#333C4B] text-xs text-[#E2E8F0] whitespace-nowrap cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>New Case</span>
                  </button>
                  <button
                    type="button"
                    disabled={Object.values(runningEvalIds).some(Boolean)}
                    onClick={runAllEvals}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md bg-[#3B82F6] hover:bg-[#2563EB] disabled:opacity-45 text-xs font-medium text-white whitespace-nowrap cursor-pointer"
                  >
                    <Play className="w-3.5 h-3.5" />
                    <span>Run All</span>
                  </button>
                </div>
              </div>

              {showNewEvalForm && (
                <form
                  onSubmit={handleAddEvalCase}
                  className="p-4 border-b border-[#242A35] bg-[#0F1218] space-y-2.5"
                >
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <input
                      type="text"
                      required
                      value={newEvalName}
                      onChange={(e) => setNewEvalName(e.target.value)}
                      placeholder="Test case name"
                      className="bg-[#0B0D11] border border-[#242A35] rounded px-2.5 py-1.5 text-xs text-[#F1F5F9] placeholder-[#64748B] focus:outline-none focus:border-[#3B82F6]"
                    />
                    <select
                      value={newEvalModel}
                      onChange={(e) => setNewEvalModel(e.target.value as GeminiTextModel)}
                      className="bg-[#0B0D11] border border-[#242A35] rounded px-2.5 py-1.5 text-xs font-mono text-[#F1F5F9] focus:outline-none focus:border-[#3B82F6]"
                    >
                      {TEXT_MODELS.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.id}
                        </option>
                      ))}
                    </select>
                  </div>
                  <textarea
                    rows={2}
                    required
                    value={newEvalPrompt}
                    onChange={(e) => setNewEvalPrompt(e.target.value)}
                    placeholder="Evaluation prompt..."
                    className="w-full bg-[#0B0D11] border border-[#242A35] rounded px-2.5 py-1.5 text-xs text-[#F1F5F9] placeholder-[#64748B] focus:outline-none focus:border-[#3B82F6]"
                  />
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <input
                      type="text"
                      value={newEvalMustInclude}
                      onChange={(e) => setNewEvalMustInclude(e.target.value)}
                      placeholder="Required strings (comma-separated)"
                      className="bg-[#0B0D11] border border-[#242A35] rounded px-2.5 py-1.5 text-xs text-[#F1F5F9] placeholder-[#64748B] focus:outline-none focus:border-[#3B82F6]"
                    />
                    <input
                      type="text"
                      value={newEvalRubric}
                      onChange={(e) => setNewEvalRubric(e.target.value)}
                      placeholder="Gemini 4 Carbon grading rubric (optional)"
                      className="bg-[#0B0D11] border border-[#242A35] rounded px-2.5 py-1.5 text-xs text-[#F1F5F9] placeholder-[#64748B] focus:outline-none focus:border-[#3B82F6]"
                    />
                  </div>
                  <div className="flex items-center justify-between pt-1">
                    <label className="inline-flex items-center gap-2 text-xs text-[#CBD5E1] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={newEvalRequireJson}
                        onChange={(e) => setNewEvalRequireJson(e.target.checked)}
                        className="accent-[#3B82F6]"
                      />
                      <span>Require valid JSON output</span>
                    </label>
                    <button
                      type="submit"
                      className="px-3 py-1.5 rounded bg-[#3B82F6] text-xs font-medium text-white cursor-pointer"
                    >
                      Save Eval Case
                    </button>
                  </div>
                </form>
              )}

              <div className="flex-1 overflow-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="sticky top-0 bg-[#12151B] border-b border-[#242A35] text-[#94A3B8]">
                    <tr>
                      <th className="py-2.5 px-4 font-medium">Case</th>
                      <th className="py-2.5 px-3 font-medium">Model</th>
                      <th className="py-2.5 px-3 font-medium">Status</th>
                      <th className="py-2.5 px-3 font-medium text-right">Latency</th>
                      <th className="py-2.5 px-3 font-medium text-right">Rubric</th>
                      <th className="py-2.5 px-4 font-medium text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#1C212B]">
                    {evalCases.map((c) => {
                      const isRunning = Boolean(runningEvalIds[c.id]);
                      const isSelected = selectedEvalCase?.id === c.id;
                      return (
                        <tr
                          key={c.id}
                          onClick={() => setSelectedEvalId(c.id)}
                          className={`cursor-pointer transition-colors ${
                            isSelected ? 'bg-[#181C24]' : 'hover:bg-[#12151B]'
                          }`}
                        >
                          <td className="py-2.5 px-4 font-medium text-[#F1F5F9]">{c.name}</td>
                          <td className="py-2.5 px-3 font-mono text-[#94A3B8]">{c.model}</td>
                          <td className="py-2.5 px-3">
                            {isRunning ? (
                              <span className="inline-flex items-center gap-1 text-[#60A5FA]">
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                Running
                              </span>
                            ) : !c.lastResult ? (
                              <span className="text-[#64748B]">Pending</span>
                            ) : c.lastResult.passedAll ? (
                              <span className="inline-flex items-center gap-1 text-emerald-400">
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                Passed
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-red-400">
                                <XCircle className="w-3.5 h-3.5" />
                                Failed
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#94A3B8]">
                            {c.lastResult?.latencyMs ? `${c.lastResult.latencyMs}ms` : '—'}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#94A3B8]">
                            {typeof c.lastResult?.rubricScore === 'number'
                              ? `${c.lastResult.rubricScore}/100`
                              : '—'}
                          </td>
                          <td
                            className="py-2.5 px-4 text-right whitespace-nowrap"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <button
                              type="button"
                              disabled={isRunning}
                              onClick={() => runSingleEval(c)}
                              className="px-2 py-1 rounded border border-[#242A35] bg-[#0B0D11] hover:border-[#3B82F6] text-[11px] text-[#E2E8F0] mr-1.5 cursor-pointer"
                            >
                              Run
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setEvalCases((prev) => prev.filter((item) => item.id !== c.id))
                              }
                              title="Delete case"
                              className="p-1 text-[#64748B] hover:text-red-400 align-middle cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5 inline" />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Right Eval Detail Inspector */}
            <aside className="overflow-y-auto p-5 bg-[#12151B] space-y-4">
              {!selectedEvalCase ? (
                <p className="text-xs text-[#64748B]">Select an eval case to inspect details.</p>
              ) : (
                <>
                  <div className="border-b border-[#242A35] pb-3">
                    <h3 className="text-sm font-semibold text-[#F1F5F9]">
                      {selectedEvalCase.name}
                    </h3>
                    <p className="text-xs font-mono text-[#94A3B8] mt-0.5">
                      {selectedEvalCase.model}
                    </p>
                  </div>

                  <div className="space-y-1">
                    <span className="text-xs font-medium text-[#94A3B8]">Prompt</span>
                    <p className="text-xs text-[#E2E8F0] bg-[#0B0D11] border border-[#242A35] rounded p-3 leading-relaxed">
                      {selectedEvalCase.prompt}
                    </p>
                  </div>

                  {selectedEvalCase.rubric && (
                    <div className="space-y-1">
                      <span className="text-xs font-medium text-[#94A3B8]">
                        Rubric (Graded by gemini-4-carbon)
                      </span>
                      <p className="text-xs text-[#CBD5E1] leading-relaxed">
                        {selectedEvalCase.rubric}
                      </p>
                    </div>
                  )}

                  {selectedEvalCase.lastResult && (
                    <div className="space-y-3 pt-2 border-t border-[#242A35]">
                      {selectedEvalCase.lastResult.error ? (
                        <div className="rounded border border-red-900/60 bg-red-950/30 p-3 text-xs text-red-300">
                          {selectedEvalCase.lastResult.error}
                        </div>
                      ) : (
                        <>
                          <div className="space-y-1.5">
                            <span className="text-xs font-medium text-[#94A3B8]">
                              Deterministic Assertions
                            </span>
                            {selectedEvalCase.lastResult.checks.map((chk, idx) => (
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

                          {selectedEvalCase.lastResult.rubricRationale && (
                            <div className="rounded border border-[#242A35] bg-[#0B0D11] p-3 space-y-1">
                              <div className="flex items-center justify-between text-xs font-mono">
                                <span className="text-[#94A3B8]">Rubric Verdict</span>
                                <span
                                  className={
                                    selectedEvalCase.lastResult.rubricPassed
                                      ? 'text-emerald-400'
                                      : 'text-red-400'
                                  }
                                >
                                  {selectedEvalCase.lastResult.rubricScore}/100 ·{' '}
                                  {selectedEvalCase.lastResult.rubricPassed ? 'PASS' : 'FAIL'}
                                </span>
                              </div>
                              <p className="text-xs text-[#CBD5E1] leading-relaxed">
                                {selectedEvalCase.lastResult.rubricRationale}
                              </p>
                            </div>
                          )}

                          <div className="space-y-1">
                            <span className="text-xs font-medium text-[#94A3B8]">
                              Candidate Output
                            </span>
                            <pre className="rounded border border-[#242A35] bg-[#0B0D11] p-3 text-xs font-mono text-[#E2E8F0] whitespace-pre-wrap overflow-x-auto max-h-64 leading-relaxed">
                              {selectedEvalCase.lastResult.output}
                            </pre>
                          </div>
                        </>
                      )}
                    </div>
                  )}
                </>
              )}
            </aside>
          </div>
        )}

        {/* TAB 3: EXECUTION TRACES & DIAGNOSTICS INSPECTOR */}
        {labTab === 'traces' && (
          <div className="h-full grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_420px] overflow-hidden">
            <div className="flex flex-col min-h-0 border-r border-[#242A35]">
              <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-b border-[#242A35] bg-[#12151B]">
                <div className="flex items-center gap-2 flex-1 min-w-[200px]">
                  <div className="relative flex-1 max-w-xs">
                    <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={traceSearch}
                      onChange={(e) => setTraceSearch(e.target.value)}
                      placeholder="Filter traces by action or model..."
                      className="w-full bg-[#0B0D11] border border-[#242A35] rounded-md pl-8 pr-2.5 py-1.5 text-xs text-[#F1F5F9] placeholder-[#64748B] focus:outline-none focus:border-[#3B82F6]"
                    />
                  </div>
                  <div className="flex items-center gap-1 p-0.5 rounded bg-[#0B0D11] border border-[#242A35]">
                    {(['all', 'workspace', 'studio', 'lab'] as const).map((p) => (
                      <button
                        key={p}
                        type="button"
                        onClick={() => setTracePillarFilter(p)}
                        className={`px-2 py-1 rounded text-xs capitalize cursor-pointer ${
                          tracePillarFilter === p
                            ? 'bg-[#181C24] text-[#F1F5F9]'
                            : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                        }`}
                      >
                        {p}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleExportTraces}
                    disabled={traces.length === 0}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-[#242A35] bg-[#181C24] hover:border-[#333C4B] disabled:opacity-45 text-xs text-[#E2E8F0] cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Export JSON</span>
                  </button>
                  <button
                    type="button"
                    onClick={clearTraces}
                    disabled={traces.length === 0}
                    className="px-2.5 py-1.5 rounded-md text-xs text-[#94A3B8] hover:text-red-400 disabled:opacity-40 cursor-pointer"
                  >
                    Clear
                  </button>
                </div>
              </div>

              <div className="flex-1 overflow-auto">
                {filteredTraces.length === 0 ? (
                  <div className="p-10 text-center space-y-1.5">
                    <p className="text-sm font-medium text-[#E2E8F0]">No traces recorded yet</p>
                    <p className="text-xs text-[#64748B]">
                      Run a Workspace quick action, chat turn, Studio video render, or Lab
                      benchmark to inspect real execution telemetry here.
                    </p>
                  </div>
                ) : (
                  <table className="w-full text-left border-collapse text-xs">
                    <thead className="sticky top-0 bg-[#12151B] border-b border-[#242A35] text-[#94A3B8]">
                      <tr>
                        <th className="py-2.5 px-4 font-medium">Time</th>
                        <th className="py-2.5 px-3 font-medium">Pillar</th>
                        <th className="py-2.5 px-3 font-medium">Action</th>
                        <th className="py-2.5 px-3 font-medium">Model</th>
                        <th className="py-2.5 px-3 font-medium text-right">Latency</th>
                        <th className="py-2.5 px-3 font-medium text-right">Tokens</th>
                        <th className="py-2.5 px-4 font-medium text-right">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#1C212B]">
                      {filteredTraces.map((tr) => {
                        const isSelected = selectedTrace?.id === tr.id;
                        return (
                          <tr
                            key={tr.id}
                            onClick={() => setSelectedTraceId(tr.id)}
                            className={`cursor-pointer transition-colors ${
                              isSelected ? 'bg-[#181C24]' : 'hover:bg-[#12151B]'
                            }`}
                          >
                            <td className="py-2.5 px-4 font-mono tabular-nums text-[#64748B] whitespace-nowrap">
                              {new Date(tr.timestamp).toLocaleTimeString()}
                            </td>
                            <td className="py-2.5 px-3 capitalize text-[#94A3B8]">{tr.pillar}</td>
                            <td className="py-2.5 px-3 text-[#F1F5F9] font-medium truncate max-w-[200px]">
                              {tr.action}
                            </td>
                            <td className="py-2.5 px-3 font-mono text-[#94A3B8]">{tr.model}</td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#CBD5E1]">
                              {tr.latencyMs}ms
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#94A3B8]">
                              {typeof tr.totalTokens === 'number' ? tr.totalTokens : '—'}
                            </td>
                            <td className="py-2.5 px-4 text-right font-mono">
                              <span
                                className={
                                  tr.status === 'ok' ? 'text-emerald-400' : 'text-red-400'
                                }
                              >
                                {tr.status === 'ok' ? 'OK' : 'ERR'}
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )}
              </div>
            </div>

            {/* Right Trace Waterfall Detail */}
            <aside className="overflow-y-auto p-5 bg-[#12151B] space-y-4">
              {!selectedTrace ? (
                <p className="text-xs text-[#64748B]">
                  Select a trace row to inspect interaction metadata and steps.
                </p>
              ) : (
                <>
                  <div className="border-b border-[#242A35] pb-3 space-y-1">
                    <h3 className="text-sm font-semibold text-[#F1F5F9]">
                      {selectedTrace.action}
                    </h3>
                    <p className="text-xs font-mono text-[#94A3B8] tabular-nums">
                      {selectedTrace.model} · {selectedTrace.latencyMs}ms
                      {selectedTrace.totalTokens ? ` · ${selectedTrace.totalTokens} tok` : ''}
                    </p>
                    {selectedTrace.interactionId && (
                      <p className="text-[11px] font-mono text-[#64748B] truncate">
                        Interaction ID: {selectedTrace.interactionId}
                      </p>
                    )}
                  </div>

                  <div className="space-y-1">
                    <span className="text-xs font-medium text-[#94A3B8]">Request Summary</span>
                    <div className="rounded border border-[#242A35] bg-[#0B0D11] p-3 text-xs text-[#E2E8F0] whitespace-pre-wrap leading-relaxed">
                      {selectedTrace.requestSummary}
                    </div>
                  </div>

                  {selectedTrace.error ? (
                    <div className="rounded border border-red-900/60 bg-red-950/30 p-3 text-xs text-red-300">
                      {selectedTrace.error}
                    </div>
                  ) : (
                    <div className="space-y-1">
                      <span className="text-xs font-medium text-[#94A3B8]">Response Summary</span>
                      <div className="rounded border border-[#242A35] bg-[#0B0D11] p-3 text-xs font-mono text-[#CBD5E1] whitespace-pre-wrap leading-relaxed">
                        {selectedTrace.responseSummary || '(empty)'}
                      </div>
                    </div>
                  )}

                  {selectedTrace.steps && selectedTrace.steps.length > 0 && (
                    <div className="space-y-2 pt-2 border-t border-[#242A35]">
                      <span className="text-xs font-medium text-[#94A3B8]">
                        Interaction Steps ({selectedTrace.steps.length})
                      </span>
                      <div className="space-y-2">
                        {selectedTrace.steps.map((step, i) => (
                          <div
                            key={i}
                            className="rounded border border-[#242A35] bg-[#0B0D11] p-2.5 text-xs space-y-1"
                          >
                            <div className="font-mono text-[11px] text-[#60A5FA]">
                              Step {i + 1} · {step.type}
                            </div>
                            {(step.summary || step.preview) && (
                              <p className="text-[#CBD5E1] whitespace-pre-wrap leading-relaxed">
                                {step.summary || step.preview}
                              </p>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </>
              )}
            </aside>
          </div>
        )}
      </div>
    </div>
  );
}
