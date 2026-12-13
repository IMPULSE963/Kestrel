import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Copy,
  CornerDownLeft,
  FolderGit2,
  Loader2,
  Play,
  Square,
  Terminal,
  Trash2,
} from 'lucide-react';
import { ProjectMetadata, WorkspaceFile } from '../../types';

export interface TerminalLogEntry {
  id: string;
  kind: 'system' | 'command' | 'stdout' | 'stderr' | 'status';
  text: string;
  timestamp: string;
  cwd?: string;
  exitCode?: number;
  durationMs?: number;
}

interface TerminalRunnerProps {
  project: ProjectMetadata;
  files: WorkspaceFile[];
  entries: TerminalLogEntry[];
  cwd: string;
  commandHistory: string[];
  running: boolean;
  lastExitCode: number | null;
  lastDurationMs: number | null;
  onRunCommand: (command: string) => void;
  onStopCommand: () => void;
  onClear: () => void;
}

const BASE_COMMANDS = [
  'npm run build',
  'npm test',
  'npx tsc --noEmit',
  'npm run lint',
  'vitest',
  'pytest',
  'node',
  'tsx',
  'ls',
  'cat',
  'head',
  'grep',
  'env',
  'cd',
  'pwd',
  'echo',
  'help',
  'clear',
];

function formatTime(iso: string): string {
  try {
    const d = new Date(iso);
    return d.toLocaleTimeString([], {
      hour12: false,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return '--:--:--';
  }
}

export function TerminalRunner({
  project,
  files,
  entries,
  cwd,
  commandHistory,
  running,
  lastExitCode,
  lastDurationMs,
  onRunCommand,
  onStopCommand,
  onClear,
}: TerminalRunnerProps) {
  const [inputValue, setInputValue] = useState('');
  const [historyIndex, setHistoryIndex] = useState<number>(-1);
  const [draftBeforeHistory, setDraftBeforeHistory] = useState('');
  const [completionHint, setCompletionHint] = useState<string | null>(null);
  const [copiedOutput, setCopiedOutput] = useState(false);

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [entries, running]);

  useEffect(() => {
    inputRef.current?.focus();
  }, [project.id]);

  const quickCommands = useMemo(() => {
    const presets: Array<{ label: string; command: string; accent?: boolean }> = [
      { label: 'npm run build', command: 'npm run build', accent: true },
      { label: 'npx tsc --noEmit', command: 'npx tsc --noEmit' },
      { label: 'npm test', command: 'npm test' },
      { label: 'npm run lint', command: 'npm run lint' },
    ];

    const hasPython = files.some((f) => f.path.toLowerCase().endsWith('.py'));
    if (hasPython) {
      presets.push({ label: 'pytest', command: 'pytest' });
    }

    const pkgFile = files.find((f) => f.path.replace(/^\/+/, '') === 'package.json');
    if (pkgFile) {
      try {
        const parsed = JSON.parse(pkgFile.content) as { scripts?: Record<string, string> };
        if (parsed.scripts) {
          for (const scriptKey of Object.keys(parsed.scripts)) {
            const cmd = `npm run ${scriptKey}`;
            if (!presets.some((p) => p.command === cmd) && presets.length < 7) {
              presets.push({ label: cmd, command: cmd });
            }
          }
        }
      } catch {
        // Ignore malformed package.json
      }
    }

    const runnableEntry = files.find((f) =>
      /^(src\/)?(index|agent|main|server|app)\.(ts|js|mjs)$/.test(f.path.replace(/^\/+/, ''))
    );
    if (runnableEntry) {
      presets.push({
        label: `node ${runnableEntry.path}`,
        command: `node ${runnableEntry.path}`,
      });
    }

    presets.push({ label: 'ls', command: 'ls' });
    presets.push({ label: 'env', command: 'env' });
    presets.push({ label: 'help', command: 'help' });

    return presets;
  }, [files]);

  const workspacePathSuggestions = useMemo(() => {
    const set = new Set<string>();
    const prefix = cwd ? `${cwd}/` : '';
    for (const f of files) {
      const clean = f.path.replace(/\\/g, '/').replace(/^\/+/, '');
      set.add(clean);
      if (prefix && clean.startsWith(prefix)) {
        set.add(clean.slice(prefix.length));
      }
      const parts = clean.split('/');
      if (parts.length > 1) {
        set.add(parts[0] + '/');
      }
    }
    return Array.from(set).sort();
  }, [files, cwd]);

  const handleSubmit = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const trimmed = inputValue.trim();
    if (!trimmed || running) return;
    setCompletionHint(null);
    setHistoryIndex(-1);
    setDraftBeforeHistory('');
    setInputValue('');
    onRunCommand(trimmed);
  };

  const handleCopyStdout = async () => {
    const plain = entries
      .map((entry) => {
        if (entry.kind === 'command') {
          return `$ ${entry.text}`;
        }
        return entry.text;
      })
      .join('\n');
    try {
      await navigator.clipboard.writeText(plain);
      setCopiedOutput(true);
      window.setTimeout(() => setCopiedOutput(false), 1800);
    } catch {
      // Ignore clipboard failure
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.ctrlKey && e.key.toLowerCase() === 'l') {
      e.preventDefault();
      setCompletionHint(null);
      onClear();
      return;
    }

    if (e.ctrlKey && e.key.toLowerCase() === 'c') {
      e.preventDefault();
      if (running) {
        onStopCommand();
      } else {
        setInputValue('');
        setCompletionHint(null);
      }
      return;
    }

    if (e.key === 'ArrowUp') {
      if (commandHistory.length === 0) return;
      e.preventDefault();
      setCompletionHint(null);
      if (historyIndex === -1) {
        setDraftBeforeHistory(inputValue);
        const nextIdx = commandHistory.length - 1;
        setHistoryIndex(nextIdx);
        setInputValue(commandHistory[nextIdx]);
      } else if (historyIndex > 0) {
        const nextIdx = historyIndex - 1;
        setHistoryIndex(nextIdx);
        setInputValue(commandHistory[nextIdx]);
      }
      return;
    }

    if (e.key === 'ArrowDown') {
      if (historyIndex === -1) return;
      e.preventDefault();
      setCompletionHint(null);
      if (historyIndex < commandHistory.length - 1) {
        const nextIdx = historyIndex + 1;
        setHistoryIndex(nextIdx);
        setInputValue(commandHistory[nextIdx]);
      } else {
        setHistoryIndex(-1);
        setInputValue(draftBeforeHistory);
      }
      return;
    }

    if (e.key === 'Tab') {
      e.preventDefault();
      const raw = inputValue;
      const endsWithSpace = /\s$/.test(raw);
      const parts = raw.trim().split(/\s+/).filter(Boolean);

      if (parts.length <= 1 && !endsWithSpace) {
        const query = (parts[0] || '').toLowerCase();
        const matches = BASE_COMMANDS.filter((c) => c.toLowerCase().startsWith(query));
        if (matches.length === 1) {
          setInputValue(matches[0]);
          setCompletionHint(null);
        } else if (matches.length > 1) {
          setCompletionHint(matches.slice(0, 6).join('   '));
        }
        return;
      }

      const lastArg = endsWithSpace ? '' : parts[parts.length - 1] || '';
      const prefixTokens = endsWithSpace ? parts : parts.slice(0, -1);
      const matches = workspacePathSuggestions.filter((p) =>
        p.toLowerCase().startsWith(lastArg.toLowerCase())
      );

      if (matches.length === 1) {
        setInputValue([...prefixTokens, matches[0]].join(' '));
        setCompletionHint(null);
      } else if (matches.length > 1) {
        // Complete common prefix if longer than current query
        let common = matches[0];
        for (const m of matches.slice(1)) {
          let i = 0;
          while (i < common.length && i < m.length && common[i] === m[i]) i++;
          common = common.slice(0, i);
        }
        if (common.length > lastArg.length) {
          setInputValue([...prefixTokens, common].join(' '));
        }
        setCompletionHint(matches.slice(0, 6).join('   '));
      }
    } else if (completionHint) {
      setCompletionHint(null);
    }
  };

  const displayCwd = cwd ? `/workspace/${cwd}` : '/workspace';

  return (
    <div className="flex-1 min-h-0 flex flex-col bg-[#07090D]">
      {/* Terminal Status & Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 border-b border-[#242A35] bg-[#12151B]">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="inline-flex items-center gap-1.5 text-xs font-medium text-[#F1F5F9]">
            <Terminal className="w-3.5 h-3.5 text-[#3B82F6]" />
            <span>Interactive Terminal</span>
          </div>
          <span className="text-[#334155]">•</span>
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#181C24] border border-[#242A35] text-[11px] font-mono text-[#94A3B8] truncate max-w-[240px]">
            <FolderGit2 className="w-3 h-3 text-[#60A5FA] shrink-0" />
            <span className="truncate">{displayCwd}</span>
          </span>
          <span className="hidden sm:inline-flex items-center px-2 py-0.5 rounded bg-[#0B0D11] border border-[#242A35] text-[11px] font-mono text-[#64748B]">
            {project.runtimeLabel}
          </span>

          {running ? (
            <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-[#3B82F6]/15 border border-[#3B82F6]/40 text-[11px] font-mono text-[#93C5FD]">
              <Loader2 className="w-3 h-3 animate-spin" />
              <span>Running</span>
            </span>
          ) : lastExitCode !== null ? (
            <span
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[11px] font-mono tabular-nums ${
                lastExitCode === 0
                  ? 'bg-emerald-950/35 border-emerald-800/50 text-emerald-300'
                  : 'bg-red-950/35 border-red-800/50 text-red-300'
              }`}
            >
              <span>exit {lastExitCode}</span>
              {lastDurationMs !== null && (
                <span className="opacity-75">· {lastDurationMs}ms</span>
              )}
            </span>
          ) : null}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {running && (
            <button
              type="button"
              onClick={onStopCommand}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-red-800/60 bg-red-950/40 hover:bg-red-900/50 text-xs font-medium text-red-300 transition-colors cursor-pointer"
            >
              <Square className="w-3 h-3 fill-current" />
              <span>Stop</span>
            </button>
          )}
          <button
            type="button"
            onClick={handleCopyStdout}
            disabled={entries.length === 0}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#242A35] bg-[#181C24] hover:border-[#333C4B] disabled:opacity-40 text-xs text-[#CBD5E1] transition-colors cursor-pointer"
          >
            {copiedOutput ? (
              <>
                <Check className="w-3 h-3 text-emerald-400" />
                <span className="text-emerald-300">Copied</span>
              </>
            ) : (
              <>
                <Copy className="w-3 h-3 text-[#94A3B8]" />
                <span>Copy</span>
              </>
            )}
          </button>
          <button
            type="button"
            onClick={onClear}
            title="Clear terminal (Ctrl+L)"
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#242A35] bg-[#181C24] hover:border-[#333C4B] text-xs text-[#CBD5E1] transition-colors cursor-pointer"
          >
            <Trash2 className="w-3 h-3 text-[#94A3B8]" />
            <span>Clear</span>
          </button>
        </div>
      </div>

      {/* Quick Build & Script Runner Strip */}
      <div className="flex items-center gap-1.5 px-4 py-2 border-b border-[#181C24] bg-[#0B0D11] overflow-x-auto">
        <span className="text-[11px] font-medium text-[#64748B] mr-1 shrink-0">
          Runners:
        </span>
        {quickCommands.map((preset) => (
          <button
            key={preset.command}
            type="button"
            disabled={running}
            onClick={() => onRunCommand(preset.command)}
            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded border font-mono text-[11px] whitespace-nowrap transition-colors cursor-pointer disabled:opacity-50 ${
              preset.accent
                ? 'border-[#3B82F6]/45 bg-[#3B82F6]/12 text-[#93C5FD] hover:bg-[#3B82F6]/22'
                : 'border-[#242A35] bg-[#12151B] text-[#CBD5E1] hover:border-[#3B82F6]/40 hover:text-[#F1F5F9]'
            }`}
          >
            <Play className="w-2.5 h-2.5 fill-current opacity-80" />
            <span>{preset.label}</span>
          </button>
        ))}
      </div>

      {/* Scrollable Output Stream */}
      <div
        ref={viewportRef}
        onClick={() => {
          const selection = window.getSelection()?.toString();
          if (!selection) {
            inputRef.current?.focus();
          }
        }}
        className="flex-1 min-h-0 overflow-y-auto px-4 py-3 font-mono text-[12px] leading-5 space-y-1 cursor-text"
      >
        {entries.map((entry) => {
          if (entry.kind === 'system') {
            return (
              <div
                key={entry.id}
                className="text-[#64748B] border-b border-[#181C24] pb-2 mb-2 whitespace-pre-wrap"
              >
                {entry.text}
              </div>
            );
          }

          if (entry.kind === 'command') {
            const cmdCwd = entry.cwd ? `/workspace/${entry.cwd}` : '/workspace';
            return (
              <div
                key={entry.id}
                className="flex items-baseline justify-between gap-3 pt-2 first:pt-0 text-[#F1F5F9]"
              >
                <div className="min-w-0 break-all">
                  <span className="text-emerald-400 font-semibold">kestrel</span>
                  <span className="text-[#475569]">:</span>
                  <span className="text-[#60A5FA]">{cmdCwd}</span>
                  <span className="text-[#64748B]"> $ </span>
                  <span className="text-[#F8FAFC] font-medium">{entry.text}</span>
                </div>
                <span className="text-[10px] text-[#475569] shrink-0 tabular-nums">
                  {formatTime(entry.timestamp)}
                </span>
              </div>
            );
          }

          if (entry.kind === 'stderr') {
            return (
              <div
                key={entry.id}
                className="border-l-2 border-red-500/70 bg-red-950/20 pl-2.5 py-0.5 text-red-300 whitespace-pre-wrap break-words"
              >
                {entry.text}
              </div>
            );
          }

          if (entry.kind === 'status') {
            const ok = entry.exitCode === 0;
            return (
              <div
                key={entry.id}
                className={`text-[11px] pt-0.5 pb-1.5 tabular-nums ${
                  ok ? 'text-emerald-400/85' : 'text-red-400/90'
                }`}
              >
                {ok ? '✓' : '✖'} exited with code {entry.exitCode ?? 0}
                {typeof entry.durationMs === 'number' ? ` in ${entry.durationMs}ms` : ''}
              </div>
            );
          }

          return (
            <div
              key={entry.id}
              className="text-[#CBD5E1] whitespace-pre-wrap break-words"
            >
              {entry.text}
            </div>
          );
        })}

        {running && (
          <div className="flex items-center gap-2 pt-1 text-[#94A3B8]">
            <Loader2 className="w-3 h-3 animate-spin text-[#3B82F6]" />
            <span>Executing in isolated sandbox...</span>
          </div>
        )}
      </div>

      {/* Autocomplete Hint Row */}
      {completionHint && (
        <div className="px-4 py-1 border-t border-[#181C24] bg-[#0B0D11] font-mono text-[11px] text-[#60A5FA] truncate">
          {completionHint}
        </div>
      )}

      {/* Interactive Command Prompt */}
      <form
        onSubmit={handleSubmit}
        className="flex items-center gap-2 px-4 py-2.5 border-t border-[#242A35] bg-[#0B0D11]"
      >
        <span className="font-mono text-xs text-emerald-400 shrink-0 select-none">
          {displayCwd} $
        </span>
        <input
          ref={inputRef}
          type="text"
          value={inputValue}
          onChange={(e) => setInputValue(e.target.value)}
          onKeyDown={handleKeyDown}
          disabled={running}
          spellCheck={false}
          autoComplete="off"
          aria-label="Terminal command input"
          placeholder={
            running
              ? 'Command running... press Ctrl+C or Stop to abort'
              : 'Enter command (e.g. npm run build, npm test, node src/index.ts, help)...'
          }
          className="flex-1 min-w-0 bg-transparent font-mono text-xs text-[#F1F5F9] placeholder:text-[#475569] focus:outline-none disabled:opacity-60"
        />
        <button
          type="submit"
          disabled={running || !inputValue.trim()}
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#181C24] hover:bg-[#242A35] border border-[#242A35] disabled:opacity-40 text-[11px] font-mono text-[#CBD5E1] transition-colors cursor-pointer shrink-0"
        >
          <CornerDownLeft className="w-3 h-3 text-[#60A5FA]" />
          <span>Run</span>
        </button>
      </form>
    </div>
  );
}
