import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  MinusCircle,
  Plus,
  RefreshCw,
  Settings2,
  ShieldAlert,
} from 'lucide-react';
import { usePlatform } from '../../store/PlatformContext';
import { BUDGET_PRESETS, formatCompactLimit, formatTokenCount } from '../../lib/tokens';

export function TokenCounter() {
  const {
    liveContextUsage,
    tokenBudgetConfig,
    setTokenBudgetCap,
    setActivePillar,
    createThread,
    pushToast,
  } = usePlatform();

  const [open, setOpen] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [verifiedExact, setVerifiedExact] = useState<{ tokens: number; at: string } | null>(null);
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  const {
    scopeLabel,
    model,
    segments,
    totalTokens,
    modelLimit,
    effectiveLimit,
    pct,
    remainingTokens,
    isModelIncluded,
    alertLevel,
    rawContext,
    lastReportedApiTokens,
  } = liveContextUsage;

  const { notifications } = tokenBudgetConfig;
  const displayPct = pct < 0.1 && totalTokens > 0 ? '<0.1%' : `${pct.toFixed(1)}%`;

  const triggerStyles = !isModelIncluded
    ? 'border-[#242A35] bg-[#0B0D11] text-[#94A3B8] hover:border-[#333C4B]'
    : alertLevel === 'exceeded' || alertLevel === 'critical'
    ? 'border-red-700/80 bg-red-950/40 text-red-200 hover:border-red-500'
    : alertLevel === 'warning'
    ? 'border-amber-700/75 bg-amber-950/35 text-amber-200 hover:border-amber-500'
    : 'border-[#242A35] bg-[#0B0D11] text-[#E2E8F0] hover:border-[#333C4B]';

  const barFillClass = !isModelIncluded
    ? 'bg-[#475569]'
    : alertLevel === 'exceeded' || alertLevel === 'critical'
    ? 'bg-red-500'
    : alertLevel === 'warning'
    ? 'bg-amber-500'
    : 'bg-[#3B82F6]';

  const shortStatusLabel = !isModelIncluded
    ? 'Excl'
    : alertLevel === 'exceeded'
    ? 'Over'
    : alertLevel === 'critical'
    ? 'Crit'
    : alertLevel === 'warning'
    ? 'Warn'
    : null;

  const handleVerifyExact = async () => {
    if (verifying || !rawContext.trim()) return;
    setVerifying(true);
    setVerifyError(null);
    try {
      const res = await fetch('/api/tokens/count', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model, text: rawContext }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Token count verification failed.');
      setVerifiedExact({
        tokens: Number(data.totalTokens) || 0,
        at: new Date().toLocaleTimeString(),
      });
    } catch (err) {
      setVerifyError(err instanceof Error ? err.message : 'Verification failed.');
    } finally {
      setVerifying(false);
    }
  };

  return (
    <div ref={containerRef} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-label={`Context token usage: ${formatTokenCount(totalTokens)} of ${formatTokenCount(effectiveLimit)} tokens`}
        className={`h-8 inline-flex items-center gap-2 px-2.5 rounded-md border text-xs transition-colors whitespace-nowrap shrink-0 cursor-pointer ${triggerStyles}`}
      >
        {!isModelIncluded ? (
          <MinusCircle className="w-3.5 h-3.5 text-[#64748B] shrink-0" />
        ) : alertLevel === 'exceeded' || alertLevel === 'critical' ? (
          <ShieldAlert className="w-3.5 h-3.5 text-red-400 shrink-0" />
        ) : alertLevel === 'warning' ? (
          <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
        ) : (
          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
        )}

        <span
          aria-hidden="true"
          className="hidden sm:inline-flex w-12 h-1.5 rounded-full bg-[#181C24] overflow-hidden shrink-0"
        >
          <span
            style={{ width: `${totalTokens > 0 ? Math.max(pct, 4) : 0}%` }}
            className={`h-full transition-all duration-150 ${barFillClass}`}
          />
        </span>

        <span className="font-mono tabular-nums text-[11px]">
          <span className="font-medium">{formatTokenCount(totalTokens)}</span>
          <span className="text-[#64748B] mx-0.5">/</span>
          <span className="text-[#94A3B8]">{formatCompactLimit(effectiveLimit)}</span>
        </span>

        {shortStatusLabel && (
          <span
            className={`font-mono text-[11px] font-semibold ${
              !isModelIncluded
                ? 'text-[#64748B]'
                : alertLevel === 'exceeded' || alertLevel === 'critical'
                ? 'text-red-400'
                : 'text-amber-400'
            }`}
          >
            {shortStatusLabel}
          </span>
        )}
      </button>

      {/* Dropdown Popover */}
      {open && (
        <div className="absolute right-0 mt-2 w-96 max-w-[calc(100vw-2rem)] z-50 rounded-md border border-[#242A35] bg-[#12151B] shadow-2xl overflow-hidden">
          {/* Header */}
          <div className="px-4 py-3 border-b border-[#242A35] bg-[#181C24] flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-xs font-semibold text-[#F1F5F9] truncate">{scopeLabel}</div>
              <div className="text-[11px] font-mono text-[#94A3B8] truncate">{model}</div>
            </div>
            <div className="text-right font-mono tabular-nums shrink-0">
              <div className="text-xs font-semibold text-[#F1F5F9]">
                {formatTokenCount(totalTokens)} tok
              </div>
              <div className="text-[11px] text-[#64748B]">
                {displayPct} of {formatTokenCount(effectiveLimit)}
              </div>
            </div>
          </div>

          {/* Threshold Alert Banner */}
          {!isModelIncluded ? (
            <div className="px-4 py-2 border-b border-[#242A35] bg-[#0F1218] text-xs text-[#94A3B8]">
              This model is excluded from budget alerts in Settings. Native limit:{' '}
              <span className="font-mono text-[#E2E8F0]">{formatTokenCount(modelLimit)}</span>.
            </div>
          ) : alertLevel !== 'nominal' ? (
            <div
              className={`px-4 py-2.5 border-b text-xs space-y-2 ${
                alertLevel === 'exceeded' || alertLevel === 'critical'
                  ? 'border-red-900/60 bg-red-950/35 text-red-200'
                  : 'border-amber-900/50 bg-amber-950/30 text-amber-200'
              }`}
            >
              <div className="flex items-start gap-2">
                {alertLevel === 'warning' ? (
                  <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                ) : (
                  <ShieldAlert className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                )}
                <span>
                  {alertLevel === 'exceeded'
                    ? `Exceeded budget by ${formatTokenCount(totalTokens - effectiveLimit)} tokens.`
                    : alertLevel === 'critical'
                    ? `Critical threshold (${notifications.criticalThresholdPct}%) reached. ${formatTokenCount(
                        remainingTokens
                      )} tokens remaining.`
                    : `Warning threshold (${notifications.warningThresholdPct}%) reached. ${formatTokenCount(
                        remainingTokens
                      )} tokens remaining.`}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    createThread();
                    pushToast('Started a fresh thread to free context tokens', 'info');
                    setOpen(false);
                  }}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded border border-current/30 text-[11px] font-medium hover:bg-white/10 cursor-pointer"
                >
                  <Plus className="w-3 h-3" />
                  <span>New Thread</span>
                </button>
                {tokenBudgetConfig.manualBudget !== null && (
                  <button
                    type="button"
                    onClick={() => setTokenBudgetCap(null)}
                    className="px-2 py-1 rounded border border-current/30 text-[11px] font-medium hover:bg-white/10 cursor-pointer"
                  >
                    Use Model Max
                  </button>
                )}
              </div>
            </div>
          ) : null}

          {/* Segmented Progress Bar + Breakdown */}
          <div className="p-4 space-y-3">
            <div className="h-2 rounded-full bg-[#0B0D11] border border-[#242A35] overflow-hidden flex">
              {segments.map((seg) => {
                const segPct = effectiveLimit > 0 ? (seg.tokens / effectiveLimit) * 100 : 0;
                if (segPct <= 0) return null;
                return (
                  <div
                    key={seg.id}
                    style={{ width: `${Math.min(100, Math.max(segPct, 1.2))}%` }}
                    className={`h-full ${
                      alertLevel === 'exceeded' || alertLevel === 'critical'
                        ? 'bg-red-500'
                        : alertLevel === 'warning'
                        ? 'bg-amber-500'
                        : seg.colorClass
                    }`}
                  />
                );
              })}
            </div>

            <div className="space-y-1.5">
              {segments.map((seg) => (
                <div
                  key={seg.id}
                  className="flex items-center justify-between gap-2 text-xs py-1 border-b border-[#1C212B] last:border-b-0"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 text-[#E2E8F0]">
                      <span className={`w-2 h-2 rounded-xs shrink-0 ${seg.dotColorClass}`} />
                      <span className="truncate">{seg.label}</span>
                    </div>
                    {seg.detail && (
                      <div className="text-[11px] text-[#64748B] truncate pl-3.5">{seg.detail}</div>
                    )}
                  </div>
                  <span className="font-mono tabular-nums text-[#CBD5E1] shrink-0">
                    {formatTokenCount(seg.tokens)}
                  </span>
                </div>
              ))}
            </div>

            {/* Quick Budget Cap */}
            <div className="pt-2 border-t border-[#242A35] space-y-1.5">
              <div className="flex items-center justify-between text-[11px] text-[#94A3B8]">
                <span>Quick Budget Cap</span>
                <span className="font-mono tabular-nums">
                  {notifications.enableWarning ? `W ${notifications.warningThresholdPct}%` : 'W off'} ·{' '}
                  {notifications.enableCritical ? `C ${notifications.criticalThresholdPct}%` : 'C off'}
                </span>
              </div>
              <div className="flex flex-wrap gap-1">
                {BUDGET_PRESETS.map((preset) => {
                  const active = tokenBudgetConfig.manualBudget === preset.value;
                  return (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => setTokenBudgetCap(preset.value)}
                      className={`px-2 py-1 rounded text-[11px] font-mono transition-colors cursor-pointer ${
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

            {/* Footer: Exact Verify + Settings Link */}
            <div className="pt-2.5 border-t border-[#242A35] flex items-center justify-between gap-2">
              <div className="min-w-0 text-[11px] font-mono tabular-nums">
                {verifyError ? (
                  <span className="text-red-400">{verifyError}</span>
                ) : verifiedExact ? (
                  <span className="text-emerald-400">
                    Exact: {formatTokenCount(verifiedExact.tokens)} ({verifiedExact.at})
                  </span>
                ) : typeof lastReportedApiTokens === 'number' ? (
                  <span className="text-[#64748B]">
                    Last API turn: {formatTokenCount(lastReportedApiTokens)} tok
                  </span>
                ) : (
                  <span className="text-[#64748B]">Live estimate</span>
                )}
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  disabled={verifying || !rawContext.trim()}
                  onClick={handleVerifyExact}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[#242A35] bg-[#181C24] hover:border-[#3B82F6] disabled:opacity-45 text-[11px] text-[#E2E8F0] cursor-pointer"
                >
                  {verifying ? (
                    <Loader2 className="w-3 h-3 animate-spin text-[#3B82F6]" />
                  ) : (
                    <RefreshCw className="w-3 h-3 text-[#94A3B8]" />
                  )}
                  <span>Verify</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setActivePillar('settings');
                    setOpen(false);
                  }}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#181C24] border border-[#242A35] hover:border-[#3B82F6] text-[11px] text-[#60A5FA] cursor-pointer"
                >
                  <Settings2 className="w-3 h-3" />
                  <span>Settings</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
