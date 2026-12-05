import React, { useState } from 'react';
import { Loader2, Send, X, Zap } from 'lucide-react';
import { PlatformProvider, usePlatform } from './store/PlatformContext';
import { WorkspaceView } from './components/workspace/WorkspaceView';
import { StudioView } from './components/studio/StudioView';
import { LabView } from './components/lab/LabView';
import { SettingsView } from './components/settings/SettingsView';
import { TokenCounter } from './components/shared/TokenCounter';
import { getModelShortLabel, ModelDropdown } from './components/shared/ModelDropdown';
import { Breadcrumbs } from './components/shared/Breadcrumbs';
import { AgentStatusIndicator } from './components/shared/AgentStatusIndicator';
import { GeminiTextModel, PillarId } from './types';

function QuickAskModal({ onClose }: { onClose: () => void }) {
  const { activeFile, quickAskModel, recordTrace, setManagedAgentActivity } = usePlatform();
  const [prompt, setPrompt] = useState('');
  const [includeFile, setIncludeFile] = useState(true);
  const [loading, setLoading] = useState(false);
  const [answer, setAnswer] = useState<string | null>(null);
  const [meta, setMeta] = useState<{
    model: GeminiTextModel;
    latencyMs: number;
    totalTokens?: number;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!prompt.trim() || loading) return;
    setLoading(true);
    setError(null);
    setManagedAgentActivity('thinking', `Running Quick Ask (${quickAskModel})...`);

    try {
      const selectedModel = quickAskModel;
      const res = await fetch('/api/quick-action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'analyze-content',
          model: selectedModel,
          code: includeFile ? activeFile.content : '',
          filePath: activeFile.path,
          extraContext: prompt.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Quick Ask failed.');

      const resolvedModel: GeminiTextModel = data.model || selectedModel;
      setAnswer(data.text);
      setMeta({
        model: resolvedModel,
        latencyMs: data.latencyMs,
        totalTokens: data.totalTokens,
      });

      recordTrace({
        pillar: 'workspace',
        action: `Quick Ask (${getModelShortLabel(resolvedModel)})`,
        model: resolvedModel,
        interactionId: data.interactionId,
        latencyMs: data.latencyMs,
        totalTokens: data.totalTokens,
        status: 'ok',
        requestSummary: prompt.trim().slice(0, 140),
        responseSummary: String(data.text || '').slice(0, 220),
        steps: data.steps,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Request failed.');
    } finally {
      setLoading(false);
      setManagedAgentActivity('idle');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/70 pt-20 px-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl rounded-md border border-[#242A35] bg-[#12151B] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-[#242A35] bg-[#181C24] rounded-t-md">
          <div className="flex items-center gap-2 min-w-0">
            <Zap className="w-4 h-4 text-[#60A5FA] shrink-0" />
            <h2 className="text-sm font-semibold text-[#F1F5F9] whitespace-nowrap">Quick Ask</h2>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <ModelDropdown variant="modal" align="right" />
            <button
              type="button"
              onClick={onClose}
              className="p-1 text-[#94A3B8] hover:text-[#F1F5F9] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="p-4 space-y-3">
          <textarea
            rows={3}
            autoFocus
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                handleSubmit(e);
              }
            }}
            placeholder="Ask a rapid question, analyze content, or request an instant snippet... (Ctrl+Enter)"
            className="w-full bg-[#0B0D11] border border-[#242A35] rounded-md px-3 py-2 text-xs text-[#F1F5F9] placeholder-[#64748B] focus:outline-none focus:border-[#3B82F6] leading-relaxed"
          />
          <div className="flex items-center justify-between gap-3">
            <label className="inline-flex items-center gap-2 text-xs text-[#94A3B8] cursor-pointer">
              <input
                type="checkbox"
                checked={includeFile}
                onChange={(e) => setIncludeFile(e.target.checked)}
                className="accent-[#3B82F6]"
              />
              <span>Include active file ({activeFile.path})</span>
            </label>
            <button
              type="submit"
              disabled={loading || !prompt.trim()}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md bg-[#3B82F6] hover:bg-[#2563EB] disabled:opacity-45 text-xs font-medium text-white transition-colors cursor-pointer"
            >
              {loading ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Send className="w-3.5 h-3.5" />
              )}
              <span>{loading ? 'Running...' : 'Run'}</span>
            </button>
          </div>
        </form>

        {error && (
          <div className="mx-4 mb-4 rounded border border-red-900/60 bg-red-950/30 p-3 text-xs text-red-300">
            {error}
          </div>
        )}

        {answer && (
          <div className="border-t border-[#242A35] bg-[#0B0D11] p-4 space-y-2 max-h-80 overflow-y-auto rounded-b-md">
            {meta && (
              <div className="text-[11px] font-mono text-[#64748B] tabular-nums">
                {meta.model} · Completed in {meta.latencyMs}ms
                {meta.totalTokens ? ` · ${meta.totalTokens} tokens` : ''}
              </div>
            )}
            <div className="text-xs text-[#E2E8F0] whitespace-pre-wrap leading-relaxed font-mono">
              {answer}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function PlatformShell() {
  const { activePillar, setActivePillar, toasts, dismissToast } = usePlatform();
  const [quickAskOpen, setQuickAskOpen] = useState(false);

  const navItems: Array<{ id: PillarId; label: string }> = [
    { id: 'workspace', label: 'Workspace' },
    { id: 'studio', label: 'Studio' },
    { id: 'lab', label: 'Lab' },
    { id: 'settings', label: 'Settings' },
  ];

  return (
    <div className="h-screen w-screen flex flex-col bg-[#0B0D11] text-[#F1F5F9] overflow-hidden">
      {/* Clean 3-Zone Top Bar */}
      <header className="h-13 shrink-0 flex items-center justify-between gap-8 px-6 border-b border-[#242A35] bg-[#12151B]">
        {/* Zone 1: Single-line Brand Wordmark */}
        <button
          type="button"
          onClick={() => setActivePillar('workspace')}
          className="text-base font-bold tracking-tight text-[#F1F5F9] whitespace-nowrap shrink-0 cursor-pointer"
          style={{ fontFamily: 'var(--font-display)' }}
        >
          Kestrel
        </button>

        {/* Zone 2: Clean Single-Line Pillar Links */}
        <nav className="flex items-center gap-7 h-full">
          {navItems.map((item) => {
            const isActive = activePillar === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActivePillar(item.id)}
                className={`relative h-full inline-flex items-center text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  isActive ? 'text-[#F1F5F9]' : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                }`}
              >
                <span>{item.label}</span>
                {isActive && (
                  <span
                    aria-hidden="true"
                    className="absolute bottom-0 left-0 right-0 h-0.5 bg-[#3B82F6]"
                  />
                )}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: Persistent Header Agent Status, TokenCounter, Model Selector & Primary Action */}
        <div className="flex items-center gap-2 shrink-0">
          <AgentStatusIndicator />
          <TokenCounter />
          <ModelDropdown variant="header" align="right" />
          <button
            type="button"
            onClick={() => setQuickAskOpen(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md bg-[#3B82F6] hover:bg-[#2563EB] text-xs font-medium text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Zap className="w-3.5 h-3.5" />
            <span>Quick Ask</span>
          </button>
        </div>
      </header>

      {/* Main Pillar Viewport */}
      <main className="flex-1 min-h-0 flex flex-col overflow-hidden">
        <Breadcrumbs />
        <div className="flex-1 min-h-0 overflow-hidden">
          {activePillar === 'workspace' && <WorkspaceView />}
          {activePillar === 'studio' && <StudioView />}
          {activePillar === 'lab' && <LabView />}
          {activePillar === 'settings' && <SettingsView />}
        </div>
      </main>

      {/* Quick Ask Overlay */}
      {quickAskOpen && <QuickAskModal onClose={() => setQuickAskOpen(false)} />}

      {/* Toast Stack */}
      {toasts.length > 0 && (
        <div className="fixed bottom-4 right-4 z-50 flex flex-col gap-2 max-w-sm">
          {toasts.map((toast) => (
            <div
              key={toast.id}
              className={`flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-md border text-xs shadow-lg ${
                toast.tone === 'error'
                  ? 'bg-[#1F1215] border-red-900/70 text-red-200'
                  : toast.tone === 'success'
                  ? 'bg-[#101C17] border-emerald-900/70 text-emerald-200'
                  : 'bg-[#181C24] border-[#242A35] text-[#F1F5F9]'
              }`}
            >
              <span>{toast.message}</span>
              <button
                type="button"
                onClick={() => dismissToast(toast.id)}
                className="opacity-70 hover:opacity-100 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export default function App() {
  return (
    <PlatformProvider>
      <PlatformShell />
    </PlatformProvider>
  );
}
