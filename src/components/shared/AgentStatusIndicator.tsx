import React, { useEffect, useRef, useState } from 'react';
import {
  Activity,
  Brain,
  CheckCircle2,
  Loader2,
  RefreshCw,
  Server,
  WifiOff,
} from 'lucide-react';
import { usePlatform } from '../../store/PlatformContext';
import { ManagedAgentStatus } from '../../types';

const STATUS_DISPLAY: Record<
  ManagedAgentStatus,
  {
    label: string;
    textClass: string;
    borderClass: string;
    bgClass: string;
  }
> = {
  connecting: {
    label: 'Connecting',
    textClass: 'text-amber-300',
    borderClass: 'border-amber-500/40',
    bgClass: 'bg-amber-950/25',
  },
  thinking: {
    label: 'Thinking',
    textClass: 'text-[#93C5FD]',
    borderClass: 'border-[#3B82F6]/60',
    bgClass: 'bg-[#3B82F6]/15',
  },
  active: {
    label: 'Active',
    textClass: 'text-emerald-300',
    borderClass: 'border-emerald-500/50',
    bgClass: 'bg-emerald-950/30',
  },
  idle: {
    label: 'Idle',
    textClass: 'text-[#CBD5E1]',
    borderClass: 'border-[#242A35]',
    bgClass: 'bg-[#181C24]',
  },
  offline: {
    label: 'Offline',
    textClass: 'text-red-300',
    borderClass: 'border-red-800/60',
    bgClass: 'bg-red-950/30',
  },
};

export function AgentStatusIndicator() {
  const { managedAgent, activeThread, checkManagedAgentHealth } = usePlatform();
  const [open, setOpen] = useState(false);
  const [pinging, setPinging] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const style = STATUS_DISPLAY[managedAgent.status];

  const renderStatusIcon = (status: ManagedAgentStatus) => {
    switch (status) {
      case 'connecting':
        return <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-400 shrink-0" />;
      case 'thinking':
        return <Brain className="w-3.5 h-3.5 text-[#60A5FA] shrink-0" />;
      case 'active':
        return <Activity className="w-3.5 h-3.5 text-emerald-400 shrink-0" />;
      case 'offline':
        return <WifiOff className="w-3.5 h-3.5 text-red-400 shrink-0" />;
      default:
        return <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />;
    }
  };

  const handlePing = async () => {
    if (pinging) return;
    setPinging(true);
    try {
      await checkManagedAgentHealth();
    } finally {
      setPinging(false);
    }
  };

  return (
    <div ref={containerRef} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        title={`Remote Managed Agent: ${style.label} — ${managedAgent.detail}`}
        className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer hover:border-[#333C4B] ${style.borderClass} ${style.bgClass} ${style.textClass}`}
      >
        {renderStatusIcon(managedAgent.status)}
        <span className="hidden xl:inline text-[11px] text-[#94A3B8] font-normal">Agent</span>
        <span>{style.label}</span>
      </button>

      {open && (
        <div className="absolute right-0 top-full mt-2 z-50 w-72 rounded-md border border-[#242A35] bg-[#12151B] shadow-2xl overflow-hidden">
          <div className="px-3.5 py-2.5 border-b border-[#242A35] bg-[#181C24] flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Server className="w-3.5 h-3.5 text-[#60A5FA] shrink-0" />
              <span className="text-xs font-semibold text-[#F1F5F9] truncate">
                Remote Managed Agent
              </span>
            </div>
            <span className={`text-[11px] font-mono font-medium ${style.textClass}`}>
              {style.label}
            </span>
          </div>

          <div className="p-3.5 space-y-2.5 text-xs">
            <p className="text-[#CBD5E1] leading-relaxed">{managedAgent.detail}</p>

            <div className="rounded border border-[#242A35] bg-[#0B0D11] divide-y divide-[#242A35]/70 text-[11px]">
              <div className="px-2.5 py-1.5 flex items-center justify-between gap-2">
                <span className="text-[#64748B]">Runtime</span>
                <span className="font-mono text-[#E2E8F0]">{managedAgent.runtime}</span>
              </div>
              <div className="px-2.5 py-1.5 flex items-center justify-between gap-2">
                <span className="text-[#64748B]">Active Model</span>
                <span className="font-mono text-[#E2E8F0] truncate">{activeThread.model}</span>
              </div>
              <div className="px-2.5 py-1.5 flex items-center justify-between gap-2">
                <span className="text-[#64748B]">Heartbeat</span>
                <span className="font-mono text-[#E2E8F0] tabular-nums">
                  {typeof managedAgent.latencyMs === 'number'
                    ? `${managedAgent.latencyMs}ms`
                    : 'Pending'}
                </span>
              </div>
              <div className="px-2.5 py-1.5 flex items-center justify-between gap-2">
                <span className="text-[#64748B]">Last Checked</span>
                <span className="font-mono text-[#94A3B8] tabular-nums">
                  {managedAgent.lastCheckedAt
                    ? new Date(managedAgent.lastCheckedAt).toLocaleTimeString()
                    : '—'}
                </span>
              </div>
            </div>

            <button
              type="button"
              disabled={pinging}
              onClick={handlePing}
              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-md border border-[#242A35] bg-[#181C24] hover:border-[#3B82F6]/60 disabled:opacity-50 text-xs text-[#F1F5F9] transition-colors cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${pinging ? 'animate-spin text-[#60A5FA]' : ''}`} />
              <span>{pinging ? 'Checking Agent...' : 'Ping Remote Agent'}</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
