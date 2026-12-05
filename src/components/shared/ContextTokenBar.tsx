import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Gauge,
  Loader2,
  MinusCircle,
  RefreshCw,
  Settings2,
  ShieldAlert,
} from 'lucide-react';
import { GeminiModelId } from '../../types';
import {
  BUDGET_PRESETS,
  formatCompactLimit,
  formatTokenCount,
  getTokenAlertLevel,
  MODEL_CONTEXT_WINDOWS,
  TokenAlertLevel,
  TokenSegment,
} from '../../lib/tokens';
import { usePlatform } from '../../store/PlatformContext';

interface ContextTokenBarProps {
  scopeLabel: string;
  model: GeminiModelId;
  segments: TokenSegment[];
  rawContextForVerify: string;
  customBudgetCap: number | null;
  onChangeBudgetCap: (cap: number | null) => void;
  lastReportedApiTokens?: number;
  warningActionLabel?: string;
  onWarningAction?: () => void;
}

export function ContextTokenBar({
  scopeLabel,
  model,
  segments,
  rawContextForVerify,
  customBudgetCap,
  onChangeBudgetCap,
  lastReportedApiTokens,
  warningActionLabel,
  onWarningAction,
}: ContextTokenBarProps) {
  const { tokenBudgetConfig, setActivePillar } = usePlatform();

  const [expanded, setExpanded] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [verifiedResult, setVerifiedResult] = useState<{
    tokens: number;
    model: string;
    at: string;
  } | null>(null);
  const [verifyError, setVerifyError] = useState<string | null>(null);

  const isModelIncluded = Boolean(tokenBudgetConfig.includedModels[model]);
  const notifications = tokenBudgetConfig.notifications;

  const modelLimit = MODEL_CONTEXT_WINDOWS[model]?.contextWindow ?? 1_048_576;
  const effectiveLimit =
    isModelIncluded && customBudgetCap ? Math.min(customBudgetCap, modelLimit) : modelLimit;

  const totalEstimated = useMemo(
    () => segments.reduce((sum, seg) => sum + seg.tokens, 0),
    [segments]
  );

  const ratio = effectiveLimit > 0 ? totalEstimated / effectiveLimit : 0;
  const pct = Math.min(100, ratio * 100);
  const displayPct =
    ratio * 100 < 0.1 && totalEstimated > 0 ? '<0.1%' : `${(ratio * 100).toFixed(1)}%`;

  const alertLevel: TokenAlertLevel = isModelIncluded
    ? getTokenAlertLevel(ratio, notifications)
    : 'nominal';

  const remainingTokens = Math.max(0, effectiveLimit - totalEstimated);

  const handleVerifyExact = async () => {
    if (verifying) return;
    setVerifying(true);
    setVerifyError(null);
    try {
      const res = await fetch('/api/tokens/count', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model,
          text: rawContextForVerify,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Token verification failed.');
      setVerifiedResult({
        tokens: Number(data.totalTokens) || 0,
        model: data.model || model,
        at: new Date().toLocaleTimeString(),
      });
    } catch (err) {
      setVerifyError(err instanceof Error ? err.message : 'Unable to verify exact token count.');
    } finally {
      setVerifying(false);
    }
  };

  const statusText = !isModelIncluded
    ? 'Excluded from budget'
    : alertLevel === 'exceeded'
    ? 'Over token limit'
    : alertLevel === 'critical'
    ? 'Critical: Near token limit'
    : alertLevel === 'warning'
    ? 'Warning: Approaching limit'
    : 'Nominal';

  const statusColorClass = !isModelIncluded
    ? 'text-[#64748B]'
    : alertLevel === 'exceeded' || alertLevel === 'critical'
    ? 'text-red-400'
    : alertLevel === 'warning'
    ? 'text-amber-400'
    : 'text-emerald-400';

  const barBgHighlight = !isModelIncluded
    ? 'bg-[#0F1218] border-[#242A35]'
    : alertLevel === 'exceeded' || alertLevel === 'critical'
    ? 'bg-red-950/25 border-red-900/60'
    : alertLevel === 'warning'
    ? 'bg-amber-950/20 border-amber-900/50'
    : 'bg-[#0F1218] border-[#242A35]';

  return (
    <div className={`shrink-0 border-b transition-colors ${barBgHighlight}`}>
      {/* Primary Persistent Row */}
      <div className="px-4 py-1.5 flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5">
        {/* Left: Scope + Model + Status */}
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="inline-flex items-center gap-1.5 text-xs text-[#CBD5E1] hover:text-[#F1F5F9] transition-colors whitespace-nowrap cursor-pointer"
            aria-expanded={expanded}
          >
            <Gauge className="w-3.5 h-3.5 text-[#60A5FA] shrink-0" />
            <span className="font-medium">{scopeLabel}</span>
            {expanded ? (
              <ChevronUp className="w-3.5 h-3.5 text-[#64748B]" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5 text-[#64748B]" />
            )}
          </button>

          <span className="text-[#333C4B]" aria-hidden="true">
            ·
          </span>
          <span className="text-xs font-mono text-[#94A3B8] truncate">{model}</span>

          <span className="text-[#333C4B]" aria-hidden="true">
            ·
          </span>
          <span
            className={`inline-flex items-center gap-1 text-xs font-medium whitespace-nowrap ${statusColorClass}`}
          >
            {!isModelIncluded ? (
              <MinusCircle className="w-3.5 h-3.5 shrink-0" />
            ) : alertLevel === 'exceeded' || alertLevel === 'critical' ? (
              <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
            ) : alertLevel === 'warning' ? (
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
            ) : (
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
            )}
            <span>{statusText}</span>
          </span>
        </div>

        {/* Center/Right: Segmented Usage Bar + Tabular Readout */}
        <div className="flex items-center gap-3 ml-auto">
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            title="Click to inspect live context breakdown and token budget settings"
            className={`w-36 sm:w-48 h-2 rounded-full bg-[#181C24] border border-[#242A35] overflow-hidden flex cursor-pointer ${
              !isModelIncluded ? 'opacity-45' : ''
            }`}
          >
            {segments.map((seg) => {
              const segPct = effectiveLimit > 0 ? (seg.tokens / effectiveLimit) * 100 : 0;
              if (segPct <= 0) return null;
              const overrideColor = !isModelIncluded
                ? 'bg-[#475569]'
                : alertLevel === 'exceeded' || alertLevel === 'critical'
                ? 'bg-red-500'
                : alertLevel === 'warning'
                ? 'bg-amber-500'
                : seg.colorClass;
              return (
                <div
                  key={seg.id}
                  style={{ width: `${Math.min(100, Math.max(segPct, 0.8))}%` }}
                  className={`h-full transition-all duration-150 ${overrideColor}`}
                />
              );
            })}
          </button>

          <div className="text-xs font-mono tabular-nums whitespace-nowrap flex items-center gap-1.5">
            <span className="text-[#F1F5F9] font-medium">{formatTokenCount(totalEstimated)}</span>
            <span className="text-[#64748B]">/</span>
            <span className="text-[#94A3B8]">
              {isModelIncluded && customBudgetCap
                ? `${formatTokenCount(effectiveLimit)} (${formatCompactLimit(effectiveLimit)} cap)`
                : `${formatTokenCount(modelLimit)} (${formatCompactLimit(modelLimit)})`}
            </span>
            <span
              className={`ml-0.5 ${
                alertLevel === 'exceeded' || alertLevel === 'critical'
                  ? 'text-red-400 font-semibold'
                  : alertLevel === 'warning'
                  ? 'text-amber-400 font-semibold'
                  : 'text-[#64748B]'
              }`}
            >
              ({displayPct})
            </span>
          </div>

          {isModelIncluded &&
            (alertLevel === 'warning' || alertLevel === 'critical' || alertLevel === 'exceeded') &&
            warningActionLabel &&
            onWarningAction && (
              <button
                type="button"
                onClick={onWarningAction}
                className="px-2 py-0.5 rounded border border-amber-700/60 bg-amber-950/40 hover:bg-amber-900/40 text-[11px] font-medium text-amber-200 transition-colors whitespace-nowrap cursor-pointer"
              >
                {warningActionLabel}
              </button>
            )}
        </div>
      </div>

      {/* Warning Callout Strip (auto-appears when active model crosses configured thresholds) */}
      {isModelIncluded && alertLevel !== 'nominal' && (
        <div
          className={`px-4 py-1.5 border-t flex flex-wrap items-center justify-between gap-2 text-xs ${
            alertLevel === 'exceeded' || alertLevel === 'critical'
              ? 'border-red-900/50 bg-red-950/35 text-red-200'
              : 'border-amber-900/40 bg-amber-950/25 text-amber-200'
          }`}
        >
          <span>
            {alertLevel === 'exceeded'
              ? `Context exceeds your active ${formatTokenCount(
                  effectiveLimit
                )} token ceiling by ${formatTokenCount(
                  totalEstimated - effectiveLimit
                )} tokens. Trim history, detach large files, or raise the budget in Settings.`
              : alertLevel === 'critical'
              ? `Only ${formatTokenCount(remainingTokens)} tokens remaining (${pct.toFixed(
                  1
                )}% used · critical threshold ${notifications.criticalThresholdPct}%).`
              : `Context has reached ${pct.toFixed(1)}% of the ${formatTokenCount(
                  effectiveLimit
                )} token ceiling (${formatTokenCount(remainingTokens)} remaining · warning at ${
                  notifications.warningThresholdPct
                }%).`}
          </span>
          <div className="flex items-center gap-3 shrink-0">
            {customBudgetCap && customBudgetCap < modelLimit && (
              <button
                type="button"
                onClick={() => onChangeBudgetCap(null)}
                className="underline underline-offset-2 font-medium hover:text-white whitespace-nowrap cursor-pointer"
              >
                Use Model Max ({formatCompactLimit(modelLimit)})
              </button>
            )}
            <button
              type="button"
              onClick={() => setActivePillar('settings')}
              className="underline underline-offset-2 font-medium hover:text-white whitespace-nowrap cursor-pointer"
            >
              Adjust Budget
            </button>
          </div>
        </div>
      )}

      {/* Expandable Context Breakdown & Budget Controls */}
      {expanded && (
        <div className="px-4 py-3 border-t border-[#242A35] bg-[#12151B] grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_360px] gap-4">
          {/* Breakdown Table */}
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-[#E2E8F0]">Live Context Breakdown</span>
              <span className="font-mono text-[11px] text-[#64748B] tabular-nums">
                Model window: {formatTokenCount(modelLimit)} tokens
                {typeof lastReportedApiTokens === 'number'
                  ? ` · Last API turn: ${formatTokenCount(lastReportedApiTokens)} tok`
                  : ''}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {segments.map((seg) => {
                const share =
                  totalEstimated > 0 ? ((seg.tokens / totalEstimated) * 100).toFixed(0) : '0';
                return (
                  <div
                    key={seg.id}
                    className="rounded border border-[#242A35] bg-[#0B0D11] px-3 py-2 space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="inline-flex items-center gap-1.5 text-[#CBD5E1] font-medium truncate">
                        <span className={`w-2 h-2 rounded-xs shrink-0 ${seg.dotColorClass}`} />
                        <span className="truncate">{seg.label}</span>
                      </span>
                      <span className="font-mono text-[11px] text-[#64748B] tabular-nums">
                        {share}%
                      </span>
                    </div>
                    <div className="font-mono text-sm font-semibold text-[#F1F5F9] tabular-nums">
                      {formatTokenCount(seg.tokens)}{' '}
                      <span className="text-[11px] font-normal text-[#64748B]">tok</span>
                    </div>
                    {seg.detail && (
                      <div className="text-[11px] text-[#64748B] truncate">{seg.detail}</div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Budget Cap, Settings Shortcut & Exact Tokenizer Verification */}
          <div className="space-y-2.5 lg:border-l lg:border-[#242A35] lg:pl-4">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs gap-2">
                <span className="font-medium text-[#E2E8F0]">Budget Ceiling</span>
                <button
                  type="button"
                  onClick={() => setActivePillar('settings')}
                  className="inline-flex items-center gap-1 text-[11px] text-[#60A5FA] hover:underline whitespace-nowrap cursor-pointer"
                >
                  <Settings2 className="w-3 h-3" />
                  <span>Budget Settings</span>
                </button>
              </div>
              <div className="flex flex-wrap gap-1">
                {BUDGET_PRESETS.map((preset) => {
                  const isSelected = customBudgetCap === preset.value;
                  return (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => onChangeBudgetCap(preset.value)}
                      className={`px-2 py-1 rounded text-[11px] font-mono transition-colors cursor-pointer ${
                        isSelected
                          ? 'bg-[#3B82F6] text-white'
                          : 'bg-[#0B0D11] border border-[#242A35] text-[#94A3B8] hover:text-[#F1F5F9]'
                      }`}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>
              <div className="text-[11px] text-[#64748B] font-mono tabular-nums">
                {notifications.enableWarning ? `Warn ${notifications.warningThresholdPct}%` : 'Warn off'}
                {' · '}
                {notifications.enableCritical ? `Crit ${notifications.criticalThresholdPct}%` : 'Crit off'}
                {' · '}
                {notifications.toastOnThresholdCross ? 'Auto-toast on' : 'Auto-toast off'}
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-[#242A35]">
              <div className="min-w-0 text-[11px] font-mono tabular-nums">
                {verifyError ? (
                  <span className="text-red-400">{verifyError}</span>
                ) : verifiedResult ? (
                  <span className="text-emerald-400">
                    Exact: {formatTokenCount(verifiedResult.tokens)} tok ({verifiedResult.at})
                  </span>
                ) : (
                  <span className="text-[#64748B]">Live estimate updates on keystroke</span>
                )}
              </div>
              <button
                type="button"
                disabled={verifying || !rawContextForVerify.trim()}
                onClick={handleVerifyExact}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#242A35] bg-[#181C24] hover:border-[#3B82F6] disabled:opacity-45 text-[11px] text-[#E2E8F0] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {verifying ? (
                  <Loader2 className="w-3 h-3 animate-spin text-[#3B82F6]" />
                ) : (
                  <RefreshCw className="w-3 h-3 text-[#94A3B8]" />
                )}
                <span>Verify Exact</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
