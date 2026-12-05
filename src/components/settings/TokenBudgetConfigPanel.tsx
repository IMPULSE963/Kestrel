import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  CheckCircle2,
  Gauge,
  RotateCcw,
  ShieldAlert,
  Sliders,
} from 'lucide-react';
import { usePlatform } from '../../store/PlatformContext';
import {
  ALL_BUDGET_MODELS,
  DEFAULT_TOKEN_BUDGET_CONFIG,
  formatCompactLimit,
  formatTokenCount,
  MODEL_CONTEXT_WINDOWS,
} from '../../lib/tokens';
import { GeminiModelId } from '../../types';

const MANUAL_PRESETS: Array<{ label: string; value: number | null }> = [
  { label: 'Model Max', value: null },
  { label: '2K', value: 2_048 },
  { label: '8K', value: 8_192 },
  { label: '32K', value: 32_768 },
  { label: '128K', value: 131_072 },
  { label: '256K', value: 262_144 },
];

const MODEL_SHORT_ALIAS: Record<GeminiModelId, string> = {
  'gemini-3.1-flash-lite': 'Flash-Lite',
  'gemini-4-hydrogen': 'Flash · Hydrogen',
  'gemini-4-neon': 'Pro · Neon',
  'gemini-4-carbon': 'Carbon',
  'gemini-omni-1.2-flash': 'Omni Flash',
};

export function TokenBudgetConfigPanel() {
  const {
    tokenBudgetConfig,
    setTokenBudgetConfig,
    liveContextUsage,
    traces,
    pushToast,
  } = usePlatform();

  const [manualInput, setManualInput] = useState<string>(
    tokenBudgetConfig.manualBudget !== null
      ? String(tokenBudgetConfig.manualBudget)
      : '32768'
  );
  const [budgetInputError, setBudgetInputError] = useState<string | null>(null);

  // Keep numeric input synchronized when manualBudget is updated from Workspace/Studio or Reset
  useEffect(() => {
    if (tokenBudgetConfig.manualBudget !== null) {
      setManualInput(String(tokenBudgetConfig.manualBudget));
    }
  }, [tokenBudgetConfig.manualBudget]);

  const isCustomBudget = tokenBudgetConfig.manualBudget !== null;
  const previewCeiling = tokenBudgetConfig.manualBudget ?? liveContextUsage.modelLimit;

  // Aggregate real session tokens per model from recorded traces
  const sessionUsageByModel = useMemo(() => {
    const map: Record<GeminiModelId, { tokens: number; calls: number }> = {
      'gemini-3.1-flash-lite': { tokens: 0, calls: 0 },
      'gemini-4-hydrogen': { tokens: 0, calls: 0 },
      'gemini-4-neon': { tokens: 0, calls: 0 },
      'gemini-4-carbon': { tokens: 0, calls: 0 },
      'gemini-omni-1.2-flash': { tokens: 0, calls: 0 },
    };
    for (const tr of traces) {
      if (map[tr.model]) {
        map[tr.model].calls += 1;
        if (typeof tr.totalTokens === 'number') {
          map[tr.model].tokens += tr.totalTokens;
        }
      }
    }
    return map;
  }, [traces]);

  const includedSessionTokens = useMemo(() => {
    return ALL_BUDGET_MODELS.reduce((sum, id) => {
      if (!tokenBudgetConfig.includedModels[id]) return sum;
      return sum + (sessionUsageByModel[id]?.tokens || 0);
    }, 0);
  }, [tokenBudgetConfig.includedModels, sessionUsageByModel]);

  const includedCount = useMemo(
    () => ALL_BUDGET_MODELS.filter((m) => tokenBudgetConfig.includedModels[m]).length,
    [tokenBudgetConfig.includedModels]
  );

  const handleSelectBudgetMode = (custom: boolean) => {
    setBudgetInputError(null);
    if (!custom) {
      setTokenBudgetConfig((prev) => ({ ...prev, manualBudget: null }));
      return;
    }
    const parsed = Number(manualInput.replace(/,/g, '').trim());
    const validNum =
      Number.isFinite(parsed) && parsed >= 512 && parsed <= 2_000_000
        ? Math.round(parsed)
        : 32_768;
    setManualInput(String(validNum));
    setTokenBudgetConfig((prev) => ({ ...prev, manualBudget: validNum }));
  };

  const handleApplyManualBudget = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = manualInput.replace(/,/g, '').trim();
    const parsed = Number(cleaned);
    if (!Number.isFinite(parsed) || parsed < 512 || parsed > 2_000_000) {
      setBudgetInputError('Enter a whole number between 512 and 2,000,000 tokens.');
      return;
    }
    const rounded = Math.round(parsed);
    setBudgetInputError(null);
    setManualInput(String(rounded));
    setTokenBudgetConfig((prev) => ({ ...prev, manualBudget: rounded }));
    pushToast(`Token budget set to ${formatTokenCount(rounded)} tokens`, 'success');
  };

  const handlePresetClick = (value: number | null) => {
    setBudgetInputError(null);
    if (value !== null) {
      setManualInput(String(value));
    }
    setTokenBudgetConfig((prev) => ({ ...prev, manualBudget: value }));
  };

  const toggleModelContribution = (modelId: GeminiModelId) => {
    setTokenBudgetConfig((prev) => ({
      ...prev,
      includedModels: {
        ...prev.includedModels,
        [modelId]: !prev.includedModels[modelId],
      },
    }));
  };

  const setAllModels = (mode: 'all' | 'text-only' | 'none') => {
    setTokenBudgetConfig((prev) => ({
      ...prev,
      includedModels: {
        'gemini-3.1-flash-lite': mode !== 'none',
        'gemini-4-hydrogen': mode !== 'none',
        'gemini-4-neon': mode !== 'none',
        'gemini-4-carbon': mode !== 'none',
        'gemini-omni-1.2-flash': mode === 'all',
      },
    }));
  };

  const updateNotifications = (
    patch: Partial<typeof tokenBudgetConfig.notifications>
  ) => {
    setTokenBudgetConfig((prev) => {
      const next = { ...prev.notifications, ...patch };
      // Keep warning threshold strictly below critical threshold
      if (next.warningThresholdPct >= next.criticalThresholdPct) {
        if ('warningThresholdPct' in patch) {
          next.criticalThresholdPct = Math.min(99, next.warningThresholdPct + 5);
        } else {
          next.warningThresholdPct = Math.max(10, next.criticalThresholdPct - 5);
        }
      }
      return { ...prev, notifications: next };
    });
  };

  const handleResetDefaults = () => {
    setTokenBudgetConfig(DEFAULT_TOKEN_BUDGET_CONFIG);
    setManualInput('32768');
    setBudgetInputError(null);
    pushToast('Restored default token budget settings', 'info');
  };

  const warningTokenMark = Math.round(
    (previewCeiling * tokenBudgetConfig.notifications.warningThresholdPct) / 100
  );
  const criticalTokenMark = Math.round(
    (previewCeiling * tokenBudgetConfig.notifications.criticalThresholdPct) / 100
  );

  const liveUsageMarkerPct = Math.min(
    100,
    previewCeiling > 0 ? (liveContextUsage.totalTokens / previewCeiling) * 100 : 0
  );

  return (
    <div className="space-y-6">
      {/* Summary KPI Bar */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="rounded-md border border-[#242A35] bg-[#12151B] px-4 py-3">
          <div className="text-[11px] text-[#94A3B8]">Effective Token Ceiling</div>
          <div className="mt-1 text-base font-semibold font-mono tabular-nums text-[#F1F5F9]">
            {tokenBudgetConfig.manualBudget !== null
              ? `${formatTokenCount(tokenBudgetConfig.manualBudget)} tok`
              : `${formatCompactLimit(liveContextUsage.modelLimit)} (Native)`}
          </div>
          <div className="mt-0.5 text-[11px] text-[#64748B]">
            {isCustomBudget ? 'Custom manual cap active' : 'Adapts to active model window'}
          </div>
        </div>

        <div className="rounded-md border border-[#242A35] bg-[#12151B] px-4 py-3">
          <div className="text-[11px] text-[#94A3B8]">Contributing Models</div>
          <div className="mt-1 text-base font-semibold font-mono tabular-nums text-[#F1F5F9]">
            {includedCount} / {ALL_BUDGET_MODELS.length} models
          </div>
          <div className="mt-0.5 text-[11px] font-mono text-[#64748B] tabular-nums">
            {formatTokenCount(includedSessionTokens)} tracked session tokens
          </div>
        </div>

        <div className="rounded-md border border-[#242A35] bg-[#12151B] px-4 py-3">
          <div className="text-[11px] text-[#94A3B8]">Live Context Usage</div>
          <div className="mt-1 text-base font-semibold font-mono tabular-nums text-[#F1F5F9]">
            {formatTokenCount(liveContextUsage.totalTokens)} tok{' '}
            <span className="text-xs font-normal text-[#94A3B8]">
              ({liveUsageMarkerPct.toFixed(1)}%)
            </span>
          </div>
          <div className="mt-0.5 text-[11px] text-[#64748B] truncate">
            {liveContextUsage.scopeLabel} · {liveContextUsage.model}
          </div>
        </div>
      </div>

      {/* SECTION 1: MANUAL TOKEN BUDGET */}
      <section className="rounded-md border border-[#242A35] bg-[#12151B] overflow-hidden">
        <div className="px-5 py-4 border-b border-[#242A35] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Gauge className="w-4 h-4 text-[#60A5FA]" />
            <div>
              <h2 className="text-sm font-semibold text-[#F1F5F9]">Manual Token Budget</h2>
              <p className="text-xs text-[#94A3B8]">
                Define a custom token ceiling or defer to each active model&apos;s native context
                window.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleResetDefaults}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-[#242A35] bg-[#0B0D11] hover:border-[#333C4B] text-[11px] text-[#CBD5E1] transition-colors whitespace-nowrap cursor-pointer"
          >
            <RotateCcw className="w-3 h-3" />
            <span>Reset Budget Defaults</span>
          </button>
        </div>

        <div className="p-5 space-y-5">
          {/* Mode Segmented Toggle */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => handleSelectBudgetMode(false)}
              className={`p-3.5 rounded-md border text-left transition-colors cursor-pointer ${
                !isCustomBudget
                  ? 'border-[#3B82F6] bg-[#3B82F6]/10'
                  : 'border-[#242A35] bg-[#0B0D11] hover:border-[#333C4B]'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-[#F1F5F9]">Model Native Limit</span>
                {!isCustomBudget && <CheckCircle2 className="w-4 h-4 text-[#60A5FA]" />}
              </div>
              <p className="text-[11px] text-[#94A3B8] mt-1">
                Automatically adapts to the active model (1,048,576 tok for Gemini 4 / 3.1;
                131,072 tok for Omni Flash).
              </p>
            </button>

            <button
              type="button"
              onClick={() => handleSelectBudgetMode(true)}
              className={`p-3.5 rounded-md border text-left transition-colors cursor-pointer ${
                isCustomBudget
                  ? 'border-[#3B82F6] bg-[#3B82F6]/10'
                  : 'border-[#242A35] bg-[#0B0D11] hover:border-[#333C4B]'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-[#F1F5F9]">Custom Manual Budget</span>
                {isCustomBudget && <CheckCircle2 className="w-4 h-4 text-[#60A5FA]" />}
              </div>
              <p className="text-[11px] text-[#94A3B8] mt-1">
                Enforce a tighter token ceiling to keep latency predictable and control prompt
                growth across turns.
              </p>
            </button>
          </div>

          {/* Manual Numeric Input & Presets */}
          <div className="space-y-3">
            <form
              onSubmit={handleApplyManualBudget}
              className="flex flex-wrap items-end gap-3"
            >
              <div className="flex-1 min-w-[220px] space-y-1.5">
                <label
                  htmlFor="manual-token-budget-input"
                  className="block text-xs font-medium text-[#E2E8F0]"
                >
                  Custom Ceiling (tokens)
                </label>
                <input
                  id="manual-token-budget-input"
                  type="number"
                  min={512}
                  max={2000000}
                  step={256}
                  value={manualInput}
                  onChange={(e) => {
                    setManualInput(e.target.value);
                    setBudgetInputError(null);
                  }}
                  className="w-full bg-[#0B0D11] border border-[#242A35] rounded-md px-3 py-2 text-xs font-mono tabular-nums text-[#F1F5F9] focus:outline-none focus:border-[#3B82F6]"
                />
              </div>
              <button
                type="submit"
                className="px-4 py-2 rounded-md bg-[#3B82F6] hover:bg-[#2563EB] text-xs font-medium text-white transition-colors whitespace-nowrap cursor-pointer"
              >
                Apply Budget
              </button>
            </form>

            {budgetInputError && <p className="text-xs text-red-400">{budgetInputError}</p>}

            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] text-[#64748B] mr-1">Quick presets:</span>
              {MANUAL_PRESETS.map((preset) => {
                const active = tokenBudgetConfig.manualBudget === preset.value;
                return (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => handlePresetClick(preset.value)}
                    className={`px-2.5 py-1 rounded text-xs font-mono transition-colors cursor-pointer ${
                      active
                        ? 'bg-[#3B82F6] text-white'
                        : 'bg-[#0B0D11] border border-[#242A35] text-[#94A3B8] hover:text-[#F1F5F9]'
                    }`}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </section>

      {/* SECTION 2: CONTRIBUTING MODELS */}
      <section className="rounded-md border border-[#242A35] bg-[#12151B] overflow-hidden">
        <div className="px-5 py-4 border-b border-[#242A35] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Sliders className="w-4 h-4 text-[#60A5FA]" />
            <div>
              <h2 className="text-sm font-semibold text-[#F1F5F9]">
                Models Contributing to Budget
              </h2>
              <p className="text-xs text-[#94A3B8]">
                Select which Gemini models count toward your budget ceiling and trigger threshold
                alerts.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 text-xs">
            <button
              type="button"
              onClick={() => setAllModels('all')}
              className="px-2 py-1 rounded border border-[#242A35] bg-[#0B0D11] text-[11px] text-[#CBD5E1] hover:border-[#333C4B] cursor-pointer"
            >
              All
            </button>
            <button
              type="button"
              onClick={() => setAllModels('text-only')}
              className="px-2 py-1 rounded border border-[#242A35] bg-[#0B0D11] text-[11px] text-[#CBD5E1] hover:border-[#333C4B] cursor-pointer"
            >
              Text Only
            </button>
            <button
              type="button"
              onClick={() => setAllModels('none')}
              className="px-2 py-1 rounded border border-[#242A35] bg-[#0B0D11] text-[11px] text-[#94A3B8] hover:text-[#F1F5F9] hover:border-[#333C4B] cursor-pointer"
            >
              None
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead className="bg-[#0F1218] border-b border-[#242A35] text-[#94A3B8]">
              <tr>
                <th className="py-2.5 px-5 font-medium">Model</th>
                <th className="py-2.5 px-3 font-medium">Tier</th>
                <th className="py-2.5 px-3 font-medium text-right">Native Window</th>
                <th className="py-2.5 px-3 font-medium text-right">Session Calls</th>
                <th className="py-2.5 px-3 font-medium text-right">Session Tokens</th>
                <th className="py-2.5 px-5 font-medium text-right">Include in Budget</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1C212B]">
              {ALL_BUDGET_MODELS.map((modelId) => {
                const spec = MODEL_CONTEXT_WINDOWS[modelId];
                const stats = sessionUsageByModel[modelId];
                const included = Boolean(tokenBudgetConfig.includedModels[modelId]);
                return (
                  <tr
                    key={modelId}
                    className={`transition-colors ${
                      included ? 'hover:bg-[#181C24]/50' : 'opacity-60 hover:opacity-90'
                    }`}
                  >
                    <td className="py-3 px-5">
                      <div className="font-medium text-[#F1F5F9]">
                        {MODEL_SHORT_ALIAS[modelId]}
                      </div>
                      <div className="font-mono text-[11px] text-[#64748B]">{modelId}</div>
                    </td>
                    <td className="py-3 px-3 text-[#94A3B8]">{spec.tier}</td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums text-[#CBD5E1]">
                      {formatTokenCount(spec.contextWindow)} ({spec.label})
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums text-[#94A3B8]">
                      {stats.calls}
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums text-[#F1F5F9]">
                      {formatTokenCount(stats.tokens)}
                    </td>
                    <td className="py-3 px-5 text-right">
                      <button
                        type="button"
                        role="switch"
                        aria-checked={included}
                        onClick={() => toggleModelContribution(modelId)}
                        className={`inline-flex items-center gap-2 px-2.5 py-1 rounded border text-[11px] font-medium transition-colors cursor-pointer ${
                          included
                            ? 'border-emerald-800/60 bg-emerald-950/40 text-emerald-300'
                            : 'border-[#242A35] bg-[#0B0D11] text-[#64748B]'
                        }`}
                      >
                        <span>{included ? 'Included' : 'Excluded'}</span>
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* SECTION 3: AUTO-NOTIFICATION THRESHOLDS */}
      <section className="rounded-md border border-[#242A35] bg-[#12151B] overflow-hidden">
        <div className="px-5 py-4 border-b border-[#242A35] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Bell className="w-4 h-4 text-[#60A5FA]" />
            <div>
              <h2 className="text-sm font-semibold text-[#F1F5F9]">
                Auto-Notification Thresholds
              </h2>
              <p className="text-xs text-[#94A3B8]">
                Control when the header counter, Workspace, and Studio highlight warning banners
                or emit automatic toast alerts.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() =>
              pushToast(
                `Preview: warning at ${tokenBudgetConfig.notifications.warningThresholdPct}% (${formatTokenCount(
                  warningTokenMark
                )} tok), critical at ${tokenBudgetConfig.notifications.criticalThresholdPct}% (${formatTokenCount(
                  criticalTokenMark
                )} tok).`,
                'info'
              )
            }
            className="px-2.5 py-1 rounded-md border border-[#242A35] bg-[#0B0D11] hover:border-[#333C4B] text-[11px] text-[#CBD5E1] transition-colors whitespace-nowrap cursor-pointer"
          >
            Preview Alert
          </button>
        </div>

        <div className="p-5 space-y-5">
          {/* Warning Threshold Row */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-[#1E2430]">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-400" />
                <span className="text-xs font-semibold text-[#F1F5F9]">
                  Warning Threshold Alert
                </span>
              </div>
              <p className="text-xs text-[#94A3B8]">
                Displays an amber warning state when context reaches{' '}
                <span className="font-mono text-[#E2E8F0] tabular-nums">
                  {tokenBudgetConfig.notifications.warningThresholdPct}% (
                  {formatTokenCount(warningTokenMark)} tok)
                </span>
                .
              </p>
            </div>

            <div className="flex items-center gap-3 shrink-0">
              <input
                type="range"
                min={25}
                max={90}
                step={5}
                disabled={!tokenBudgetConfig.notifications.enableWarning}
                value={tokenBudgetConfig.notifications.warningThresholdPct}
                onChange={(e) =>
                  updateNotifications({ warningThresholdPct: Number(e.target.value) })
                }
                aria-label="Warning threshold percentage"
                className="w-28 accent-amber-500 disabled:opacity-40 cursor-pointer"
              />
              <span className="w-11 text-right font-mono text-xs tabular-nums text-[#F1F5F9]">
                {tokenBudgetConfig.notifications.warningThresholdPct}%
              </span>
              <button
                type="button"
                role="switch"
                aria-checked={tokenBudgetConfig.notifications.enableWarning}
                onClick={() =>
                  updateNotifications({
                    enableWarning: !tokenBudgetConfig.notifications.enableWarning,
                  })
                }
                className={`px-2.5 py-1 rounded border text-[11px] font-medium transition-colors cursor-pointer ${
                  tokenBudgetConfig.notifications.enableWarning
                    ? 'border-amber-800/60 bg-amber-950/40 text-amber-300'
                    : 'border-[#242A35] bg-[#0B0D11] text-[#64748B]'
                }`}
              >
                {tokenBudgetConfig.notifications.enableWarning ? 'Enabled' : 'Off'}
              </button>
            </div>
          </div>

          {/* Critical Threshold Row */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-[#1E2430]">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 text-red-400" />
                <span className="text-xs font-semibold text-[#F1F5F9]">
                  Critical Threshold Alert
                </span>
              </div>
              <p className="text-xs text-[#94A3B8]">
                Escalates to a crimson critical alert when context reaches{' '}
                <span className="font-mono text-[#E2E8F0] tabular-nums">
                  {tokenBudgetConfig.notifications.criticalThresholdPct}% (
                  {formatTokenCount(criticalTokenMark)} tok)
                </span>
                .
              </p>
            </div>

            <div className="flex items-center gap-3 shrink-0">
              <input
                type="range"
                min={50}
                max={99}
                step={1}
                disabled={!tokenBudgetConfig.notifications.enableCritical}
                value={tokenBudgetConfig.notifications.criticalThresholdPct}
                onChange={(e) =>
                  updateNotifications({ criticalThresholdPct: Number(e.target.value) })
                }
                aria-label="Critical threshold percentage"
                className="w-28 accent-red-500 disabled:opacity-40 cursor-pointer"
              />
              <span className="w-11 text-right font-mono text-xs tabular-nums text-[#F1F5F9]">
                {tokenBudgetConfig.notifications.criticalThresholdPct}%
              </span>
              <button
                type="button"
                role="switch"
                aria-checked={tokenBudgetConfig.notifications.enableCritical}
                onClick={() =>
                  updateNotifications({
                    enableCritical: !tokenBudgetConfig.notifications.enableCritical,
                  })
                }
                className={`px-2.5 py-1 rounded border text-[11px] font-medium transition-colors cursor-pointer ${
                  tokenBudgetConfig.notifications.enableCritical
                    ? 'border-red-800/60 bg-red-950/40 text-red-300'
                    : 'border-[#242A35] bg-[#0B0D11] text-[#64748B]'
                }`}
              >
                {tokenBudgetConfig.notifications.enableCritical ? 'Enabled' : 'Off'}
              </button>
            </div>
          </div>

          {/* Auto-Toast Notification Toggle */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-[#1E2430]">
            <div className="space-y-1">
              <span className="text-xs font-semibold text-[#F1F5F9]">
                Automatic Toast Notifications
              </span>
              <p className="text-xs text-[#94A3B8]">
                Automatically fire a toast notification whenever live context crosses a Warning or
                Critical threshold.
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={tokenBudgetConfig.notifications.toastOnThresholdCross}
              onClick={() =>
                updateNotifications({
                  toastOnThresholdCross: !tokenBudgetConfig.notifications.toastOnThresholdCross,
                })
              }
              className={`px-3 py-1 rounded border text-[11px] font-medium transition-colors shrink-0 cursor-pointer ${
                tokenBudgetConfig.notifications.toastOnThresholdCross
                  ? 'border-[#3B82F6] bg-[#3B82F6]/15 text-[#60A5FA]'
                  : 'border-[#242A35] bg-[#0B0D11] text-[#64748B]'
              }`}
            >
              {tokenBudgetConfig.notifications.toastOnThresholdCross ? 'Auto-Notify On' : 'Off'}
            </button>
          </div>

          {/* Visual Threshold Scale Preview with Live Usage Marker */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-[#94A3B8] tabular-nums">
              <span>0 tok</span>
              <span>
                Now: {formatTokenCount(liveContextUsage.totalTokens)} tok ·{' '}
                {tokenBudgetConfig.notifications.enableWarning
                  ? `Warn @ ${tokenBudgetConfig.notifications.warningThresholdPct}% (${formatTokenCount(
                      warningTokenMark
                    )})`
                  : 'Warn off'}
                {' · '}
                {tokenBudgetConfig.notifications.enableCritical
                  ? `Crit @ ${tokenBudgetConfig.notifications.criticalThresholdPct}% (${formatTokenCount(
                      criticalTokenMark
                    )})`
                  : 'Crit off'}
              </span>
              <span>
                {formatTokenCount(previewCeiling)} ({formatCompactLimit(previewCeiling)})
              </span>
            </div>
            <div className="relative h-3 rounded-full bg-[#0B0D11] border border-[#242A35] overflow-hidden">
              {/* Nominal zone */}
              <div
                style={{
                  width: `${
                    tokenBudgetConfig.notifications.enableWarning
                      ? tokenBudgetConfig.notifications.warningThresholdPct
                      : tokenBudgetConfig.notifications.enableCritical
                      ? tokenBudgetConfig.notifications.criticalThresholdPct
                      : 100
                  }%`,
                }}
                className="absolute inset-y-0 left-0 bg-emerald-600/35"
              />
              {/* Warning zone */}
              {tokenBudgetConfig.notifications.enableWarning && (
                <div
                  style={{
                    left: `${tokenBudgetConfig.notifications.warningThresholdPct}%`,
                    width: `${
                      (tokenBudgetConfig.notifications.enableCritical
                        ? tokenBudgetConfig.notifications.criticalThresholdPct
                        : 100) - tokenBudgetConfig.notifications.warningThresholdPct
                    }%`,
                  }}
                  className="absolute inset-y-0 bg-amber-500/45"
                />
              )}
              {/* Critical zone */}
              {tokenBudgetConfig.notifications.enableCritical && (
                <div
                  style={{
                    left: `${tokenBudgetConfig.notifications.criticalThresholdPct}%`,
                    width: `${100 - tokenBudgetConfig.notifications.criticalThresholdPct}%`,
                  }}
                  className="absolute inset-y-0 bg-red-500/55"
                />
              )}
              {/* Live Usage Marker */}
              <div
                title={`Current live context: ${formatTokenCount(
                  liveContextUsage.totalTokens
                )} tokens (${liveUsageMarkerPct.toFixed(1)}%)`}
                style={{ left: `calc(${liveUsageMarkerPct}% - 1px)` }}
                className="absolute inset-y-0 w-0.5 bg-[#F1F5F9]"
              />
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
