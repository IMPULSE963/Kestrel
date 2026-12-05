import { GeminiModelId, TokenBudgetConfig, TokenBudgetNotifications } from '../types';

export interface ModelTokenLimit {
  model: GeminiModelId;
  contextWindow: number;
  label: string;
  tier: string;
}

export const MODEL_CONTEXT_WINDOWS: Record<GeminiModelId, ModelTokenLimit> = {
  'gemini-3.1-flash-lite': {
    model: 'gemini-3.1-flash-lite',
    contextWindow: 1_048_576,
    label: '1M',
    tier: 'Low Latency',
  },
  'gemini-4-hydrogen': {
    model: 'gemini-4-hydrogen',
    contextWindow: 1_048_576,
    label: '1M',
    tier: 'General',
  },
  'gemini-4-neon': {
    model: 'gemini-4-neon',
    contextWindow: 1_048_576,
    label: '1M',
    tier: 'Interactive Complex',
  },
  'gemini-4-carbon': {
    model: 'gemini-4-carbon',
    contextWindow: 1_048_576,
    label: '1M',
    tier: 'Deep Reasoning',
  },
  'gemini-omni-1.2-flash': {
    model: 'gemini-omni-1.2-flash',
    contextWindow: 131_072,
    label: '128K',
    tier: 'Multimodal Video',
  },
};

export const ALL_BUDGET_MODELS: GeminiModelId[] = [
  'gemini-3.1-flash-lite',
  'gemini-4-hydrogen',
  'gemini-4-neon',
  'gemini-4-carbon',
  'gemini-omni-1.2-flash',
];

export const DEFAULT_TOKEN_BUDGET_CONFIG: TokenBudgetConfig = {
  manualBudget: null,
  includedModels: {
    'gemini-3.1-flash-lite': true,
    'gemini-4-hydrogen': true,
    'gemini-4-neon': true,
    'gemini-4-carbon': true,
    'gemini-omni-1.2-flash': true,
  },
  notifications: {
    enableWarning: true,
    warningThresholdPct: 75,
    enableCritical: true,
    criticalThresholdPct: 90,
    toastOnThresholdCross: true,
  },
};

export interface TokenSegment {
  id: string;
  label: string;
  tokens: number;
  colorClass: string;
  dotColorClass: string;
  detail?: string;
}

export type TokenAlertLevel = 'nominal' | 'warning' | 'critical' | 'exceeded';

export const BUDGET_PRESETS: Array<{ label: string; value: number | null }> = [
  { label: 'Model Max', value: null },
  { label: '128K Cap', value: 131_072 },
  { label: '32K Cap', value: 32_768 },
  { label: '8K Cap', value: 8_192 },
  { label: '2K Cap', value: 2_048 },
];

/**
 * Fast, deterministic real-time token estimator tuned for code, JSON, and English prose.
 * Updates smoothly on every keystroke with zero network latency.
 */
export function estimateTokens(text: string | undefined | null): number {
  if (!text) return 0;
  const trimmed = text.trim();
  if (!trimmed) return 0;

  const codePunctuation = (trimmed.match(/[{}[\]().,:;<>/?!=+\-*&|^~`@#$"']/g) || []).length;
  const nonAscii = (trimmed.match(/[^\x00-\x7F]/g) || []).length;
  const asciiChars = trimmed.length - nonAscii;

  const baseEstimate = asciiChars / 3.8 + codePunctuation * 0.18 + nonAscii * 0.9;
  return Math.max(1, Math.ceil(baseEstimate));
}

export function getTokenAlertLevel(
  ratio: number,
  notifications: TokenBudgetNotifications = DEFAULT_TOKEN_BUDGET_CONFIG.notifications
): TokenAlertLevel {
  const pct = ratio * 100;
  if (pct >= 100 && (notifications.enableCritical || notifications.enableWarning)) {
    return 'exceeded';
  }
  if (notifications.enableCritical && pct >= notifications.criticalThresholdPct) {
    return 'critical';
  }
  if (notifications.enableWarning && pct >= notifications.warningThresholdPct) {
    return 'warning';
  }
  return 'nominal';
}

export function formatTokenCount(count: number): string {
  return count.toLocaleString('en-US');
}

export function formatCompactLimit(limit: number): string {
  if (limit >= 1_000_000) return `${(limit / 1_048_576).toFixed(limit % 1_048_576 === 0 ? 0 : 1)}M`;
  if (limit >= 1_000) return `${Math.round(limit / 1_024)}K`;
  return String(limit);
}
