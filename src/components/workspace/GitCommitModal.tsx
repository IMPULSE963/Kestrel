import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Check,
  FileCode2,
  GitCommit,
  Loader2,
  Minus,
  Plus,
  X,
  Zap,
} from 'lucide-react';
import { usePlatform } from '../../store/PlatformContext';
import { computeLineDiff } from '../../lib/diff';

export interface GitCommitModalProps {
  onClose: () => void;
  onCommitted?: (checkpointId: string) => void;
}

type ConventionalType =
  | 'feat'
  | 'fix'
  | 'refactor'
  | 'docs'
  | 'chore'
  | 'test'
  | 'perf'
  | 'ci';

const CONVENTIONAL_TYPES: Array<{ id: ConventionalType; label: string; hint: string }> = [
  { id: 'feat', label: 'feat', hint: 'New feature' },
  { id: 'fix', label: 'fix', hint: 'Bug fix' },
  { id: 'refactor', label: 'refactor', hint: 'Code restructure' },
  { id: 'docs', label: 'docs', hint: 'Documentation' },
  { id: 'chore', label: 'chore', hint: 'Tooling or config' },
  { id: 'test', label: 'test', hint: 'Tests & evals' },
  { id: 'perf', label: 'perf', hint: 'Performance' },
  { id: 'ci', label: 'ci', hint: 'CI / workflow' },
];

interface ChangedFileItem {
  path: string;
  status: 'added' | 'modified' | 'deleted';
  before: string;
  after: string;
  additions: number;
  deletions: number;
}

function parseConventionalMessage(raw: string): {
  type?: ConventionalType;
  scope?: string;
  breaking?: boolean;
  subject: string;
} {
  const firstLine = raw
    .replace(/^["'`]+|["'`]+$/g, '')
    .split('\n')[0]
    .trim();

  const match = firstLine.match(
    /^(feat|fix|refactor|docs|chore|test|perf|ci)(?:\(([^)]+)\))?(!)?:\s*(.+)$/i
  );
  if (match) {
    return {
      type: match[1].toLowerCase() as ConventionalType,
      scope: match[2]?.trim() || '',
      breaking: Boolean(match[3]),
      subject: match[4].trim(),
    };
  }
  return { subject: firstLine };
}

export function GitCommitModal({ onClose, onCommitted }: GitCommitModalProps) {
  const {
    files,
    checkpoints,
    createCheckpoint,
    quickAskModel,
    recordTrace,
    pushToast,
  } = usePlatform();

  const latestCheckpoint = checkpoints[0];

  const changedFiles = useMemo<ChangedFileItem[]>(() => {
    const baseFiles = latestCheckpoint?.files || {};
    const workingMap = Object.fromEntries(files.map((f) => [f.path, f.content]));
    const allPaths = new Set<string>([
      ...Object.keys(baseFiles),
      ...Object.keys(workingMap),
    ]);

    const items: ChangedFileItem[] = [];
    for (const path of Array.from(allPaths).sort((a, b) => a.localeCompare(b))) {
      const inBase = path in baseFiles;
      const inWorking = path in workingMap;
      if (inBase && inWorking && baseFiles[path] === workingMap[path]) {
        continue;
      }
      const before = inBase ? baseFiles[path] : '';
      const after = inWorking ? workingMap[path] : '';
      const diff = computeLineDiff(before, after);
      const additions = diff.filter((l) => l.type === 'added').length;
      const deletions = diff.filter((l) => l.type === 'removed').length;

      items.push({
        path,
        status: !inBase ? 'added' : !inWorking ? 'deleted' : 'modified',
        before,
        after,
        additions,
        deletions,
      });
    }
    return items;
  }, [files, latestCheckpoint]);

  const [stagedSet, setStagedSet] = useState<Set<string>>(
    () => new Set(changedFiles.map((f) => f.path))
  );
  const [previewPath, setPreviewPath] = useState<string | null>(
    changedFiles[0]?.path ?? null
  );

  const [commitType, setCommitType] = useState<ConventionalType>('feat');
  const [scope, setScope] = useState('');
  const [breaking, setBreaking] = useState(false);
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [drafting, setDrafting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const stagedFiles = useMemo(
    () => changedFiles.filter((f) => stagedSet.has(f.path)),
    [changedFiles, stagedSet]
  );

  const unstagedFiles = useMemo(
    () => changedFiles.filter((f) => !stagedSet.has(f.path)),
    [changedFiles, stagedSet]
  );

  const previewFile = useMemo(
    () => changedFiles.find((f) => f.path === previewPath) || changedFiles[0] || null,
    [changedFiles, previewPath]
  );

  const previewDiff = useMemo(() => {
    if (!previewFile) return [];
    return computeLineDiff(previewFile.before, previewFile.after);
  }, [previewFile]);

  const cleanScope = scope.trim().replace(/[()\s]+/g, '-');
  const headerLine = `${commitType}${cleanScope ? `(${cleanScope})` : ''}${
    breaking ? '!' : ''
  }: ${subject.trim()}`;
  const fullCommitMessage = body.trim()
    ? `${headerLine}\n\n${body.trim()}`
    : headerLine;

  const stageFile = (path: string) => {
    setStagedSet((prev) => {
      const next = new Set(prev);
      next.add(path);
      return next;
    });
    setError(null);
  };

  const unstageFile = (path: string) => {
    setStagedSet((prev) => {
      const next = new Set(prev);
      next.delete(path);
      return next;
    });
    setError(null);
  };

  const handleDraftWithAI = async () => {
    if (drafting) return;
    setDrafting(true);
    setError(null);

    try {
      const targets = stagedFiles.length > 0 ? stagedFiles : changedFiles;
      const summaryContext =
        targets.length > 0
          ? targets
              .map(
                (f) =>
                  `[${f.status.toUpperCase()}] ${f.path} (+${f.additions}/-${f.deletions}):\n${(
                    f.after || f.before
                  ).slice(0, 600)}`
              )
              .join('\n\n')
          : `Workspace files (${files.length}): ${files.map((f) => f.path).join(', ')}`;

      const selectedModel = quickAskModel;
      const res = await fetch('/api/quick-action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'commit-message',
          filePath: targets[0]?.path || files[0]?.path || 'workspace',
          extraContext: summaryContext,
          model: selectedModel,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to draft commit message.');

      const parsed = parseConventionalMessage(String(data.text || ''));
      if (parsed.type) setCommitType(parsed.type);
      if (parsed.scope !== undefined) setScope(parsed.scope);
      if (parsed.breaking !== undefined) setBreaking(parsed.breaking);
      setSubject(parsed.subject || 'update workspace files');

      recordTrace({
        pillar: 'workspace',
        action: 'Draft Conventional Commit',
        model: data.model || selectedModel,
        interactionId: data.interactionId,
        latencyMs: data.latencyMs,
        totalTokens: data.totalTokens,
        status: 'ok',
        requestSummary: `Staged ${targets.length} file(s) for commit message`,
        responseSummary: String(data.text || '').slice(0, 180),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Draft failed.';
      setError(msg);
      pushToast(msg, 'error');
    } finally {
      setDrafting(false);
    }
  };

  const triggerCommit = () => {
    if (!subject.trim()) {
      setError('Enter a concise commit subject before committing.');
      return;
    }
    if (changedFiles.length > 0 && stagedFiles.length === 0) {
      setError('Stage at least one changed file to commit.');
      return;
    }

    const stagedPaths =
      stagedFiles.length > 0 ? stagedFiles.map((f) => f.path) : undefined;
    const cp = createCheckpoint(fullCommitMessage, 'manual', stagedPaths);
    onCommitted?.(cp.id);
    onClose();
  };

  const handleCommitSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    triggerCommit();
  };

  const totalAdditions = stagedFiles.reduce((acc, f) => acc + f.additions, 0);
  const totalDeletions = stagedFiles.reduce((acc, f) => acc + f.deletions, 0);

  const renderFileItem = (item: ChangedFileItem, isStaged: boolean) => {
    const isPreview = previewFile?.path === item.path;
    const badge =
      item.status === 'added'
        ? { label: 'A', cls: 'text-emerald-400' }
        : item.status === 'deleted'
        ? { label: 'D', cls: 'text-red-400' }
        : { label: 'M', cls: 'text-amber-400' };

    return (
      <div
        key={item.path}
        className={`flex items-center justify-between gap-2 px-3 py-1.5 text-xs transition-colors ${
          isPreview ? 'bg-[#181C24]' : 'hover:bg-[#141820]'
        }`}
      >
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <input
            type="checkbox"
            checked={isStaged}
            onChange={() => (isStaged ? unstageFile(item.path) : stageFile(item.path))}
            aria-label={`${isStaged ? 'Unstage' : 'Stage'} ${item.path}`}
            className="accent-[#3B82F6] cursor-pointer shrink-0"
          />
          <button
            type="button"
            onClick={() => setPreviewPath(item.path)}
            className="flex items-center gap-1.5 min-w-0 flex-1 text-left cursor-pointer"
          >
            <FileCode2 className="w-3.5 h-3.5 text-[#64748B] shrink-0" />
            <span className="font-mono text-[#F1F5F9] truncate">{item.path}</span>
          </button>
        </div>

        <div className="flex items-center gap-2 shrink-0 font-mono text-[11px] tabular-nums">
          <span className="text-emerald-400">+{item.additions}</span>
          <span className="text-red-400">-{item.deletions}</span>
          <span className={`font-semibold w-3 text-center ${badge.cls}`}>
            {badge.label}
          </span>
          <button
            type="button"
            onClick={() => (isStaged ? unstageFile(item.path) : stageFile(item.path))}
            title={isStaged ? 'Unstage file' : 'Stage file'}
            className="p-0.5 rounded text-[#94A3B8] hover:text-[#F1F5F9] hover:bg-[#242A35] transition-colors cursor-pointer"
          >
            {isStaged ? <Minus className="w-3 h-3" /> : <Plus className="w-3 h-3" />}
          </button>
        </div>
      </div>
    );
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="git-commit-modal-title"
        className="w-full max-w-4xl max-h-[88vh] flex flex-col rounded-md border border-[#242A35] bg-[#12151B] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 py-3 border-b border-[#242A35] bg-[#181C24] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <GitCommit className="w-4 h-4 text-[#60A5FA] shrink-0" />
            <h2 id="git-commit-modal-title" className="text-sm font-semibold text-[#F1F5F9]">
              Git Commit
            </h2>
            <span className="text-[11px] font-mono text-[#64748B] tabular-nums whitespace-nowrap">
              HEAD: {latestCheckpoint?.shortHash || 'initial'}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close commit modal"
            className="p-1 text-[#94A3B8] hover:text-[#F1F5F9] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body Grid: File Staging & Diff Preview (left) + Conventional Commit Composer (right) */}
        <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-[1.15fr_1fr] overflow-hidden">
          {/* LEFT: Staged / Unstaged Changes + Inline Diff */}
          <div className="flex flex-col min-h-0 border-b lg:border-b-0 lg:border-r border-[#242A35] bg-[#0F1218]">
            <div className="px-4 py-2.5 border-b border-[#242A35] flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs">
                <span className="font-medium text-[#F1F5F9]">Workspace Changes</span>
                <span className="font-mono text-[11px] text-[#64748B] tabular-nums">
                  {stagedFiles.length}/{changedFiles.length} staged
                </span>
              </div>
              {changedFiles.length > 0 && (
                <div className="flex items-center gap-2 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setStagedSet(new Set(changedFiles.map((f) => f.path)))}
                    className="text-[#60A5FA] hover:underline cursor-pointer"
                  >
                    Stage all
                  </button>
                  <span className="text-[#333C4B]">·</span>
                  <button
                    type="button"
                    onClick={() => setStagedSet(new Set())}
                    className="text-[#94A3B8] hover:text-[#F1F5F9] cursor-pointer"
                  >
                    Unstage all
                  </button>
                </div>
              )}
            </div>

            {changedFiles.length === 0 ? (
              <div className="flex-1 flex flex-col items-center justify-center p-6 text-center space-y-1.5">
                <p className="text-xs font-medium text-[#E2E8F0]">Working tree clean</p>
                <p className="text-[11px] text-[#64748B] max-w-xs">
                  No modified files since commit{' '}
                  <span className="font-mono text-[#94A3B8]">
                    {latestCheckpoint?.shortHash || 'HEAD'}
                  </span>
                  . You can still record a snapshot commit with a conventional message.
                </p>
              </div>
            ) : (
              <>
                <div className="max-h-52 overflow-y-auto border-b border-[#242A35]">
                  {/* Staged Changes Section */}
                  <div className="px-3 py-1 bg-[#12151B] border-b border-[#1E2430] flex items-center justify-between text-[10px] font-mono uppercase tracking-wider text-emerald-400">
                    <span>Staged Changes ({stagedFiles.length})</span>
                  </div>
                  {stagedFiles.length === 0 ? (
                    <div className="px-3 py-2 text-[11px] text-[#64748B]">
                      No files staged yet. Click + to stage specific files.
                    </div>
                  ) : (
                    <div className="divide-y divide-[#1A1F29]">
                      {stagedFiles.map((item) => renderFileItem(item, true))}
                    </div>
                  )}

                  {/* Unstaged Changes Section */}
                  {unstagedFiles.length > 0 && (
                    <>
                      <div className="px-3 py-1 bg-[#12151B] border-y border-[#1E2430] flex items-center justify-between text-[10px] font-mono uppercase tracking-wider text-amber-400">
                        <span>Unstaged Changes ({unstagedFiles.length})</span>
                      </div>
                      <div className="divide-y divide-[#1A1F29]">
                        {unstagedFiles.map((item) => renderFileItem(item, false))}
                      </div>
                    </>
                  )}
                </div>

                {/* Inline Diff Preview for Selected File */}
                <div className="flex-1 min-h-[160px] flex flex-col bg-[#0B0D11] overflow-hidden">
                  <div className="px-3 py-1.5 border-b border-[#242A35] bg-[#12151B] flex items-center justify-between text-[11px] font-mono">
                    <span className="text-[#94A3B8] truncate">
                      Diff: <span className="text-[#F1F5F9]">{previewFile?.path}</span>
                    </span>
                    {previewFile && (
                      <span className="tabular-nums shrink-0">
                        <span className="text-emerald-400">+{previewFile.additions}</span>{' '}
                        <span className="text-red-400">-{previewFile.deletions}</span>
                      </span>
                    )}
                  </div>
                  <div className="flex-1 overflow-auto font-mono text-[11px] leading-5 py-1.5">
                    {previewDiff.map((line, idx) => (
                      <div
                        key={idx}
                        className={`flex px-2.5 whitespace-pre ${
                          line.type === 'added'
                            ? 'bg-emerald-950/35 text-emerald-200'
                            : line.type === 'removed'
                            ? 'bg-red-950/35 text-red-200'
                            : 'text-[#64748B]'
                        }`}
                      >
                        <span className="w-8 pr-2 text-right select-none opacity-50 tabular-nums shrink-0">
                          {line.oldLine ?? ''}
                        </span>
                        <span className="w-8 pr-2 text-right select-none opacity-50 tabular-nums shrink-0">
                          {line.newLine ?? ''}
                        </span>
                        <span className="w-3.5 select-none shrink-0">
                          {line.type === 'added' ? '+' : line.type === 'removed' ? '-' : ' '}
                        </span>
                        <span>{line.text || ' '}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </>
            )}
          </div>

          {/* RIGHT: Conventional Commit Composer */}
          <form
            onSubmit={handleCommitSubmit}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                triggerCommit();
              }
            }}
            className="flex flex-col min-h-0 overflow-y-auto p-4 space-y-4 bg-[#12151B]"
          >
            {/* Commit Type Picker */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-[#E2E8F0]">Commit Type</span>
                <button
                  type="button"
                  onClick={handleDraftWithAI}
                  disabled={drafting}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[#242A35] bg-[#181C24] hover:border-[#3B82F6]/60 disabled:opacity-50 text-[11px] text-[#E2E8F0] transition-colors cursor-pointer"
                >
                  {drafting ? (
                    <Loader2 className="w-3 h-3 animate-spin text-[#3B82F6]" />
                  ) : (
                    <Zap className="w-3 h-3 text-[#60A5FA]" />
                  )}
                  <span>{drafting ? 'Drafting...' : 'AI Draft'}</span>
                </button>
              </div>
              <div className="grid grid-cols-4 gap-1.5">
                {CONVENTIONAL_TYPES.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    title={t.hint}
                    onClick={() => setCommitType(t.id)}
                    className={`px-2 py-1.5 rounded border text-xs font-mono transition-colors cursor-pointer ${
                      commitType === t.id
                        ? 'bg-[#3B82F6]/15 border-[#3B82F6] text-[#F1F5F9]'
                        : 'bg-[#0B0D11] border-[#242A35] text-[#94A3B8] hover:text-[#F1F5F9]'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Scope + Breaking Change */}
            <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2.5 items-end">
              <div className="space-y-1">
                <label htmlFor="git-commit-scope" className="block text-xs text-[#94A3B8]">
                  Scope <span className="text-[#64748B]">(optional)</span>
                </label>
                <input
                  id="git-commit-scope"
                  type="text"
                  value={scope}
                  onChange={(e) => setScope(e.target.value)}
                  placeholder="workspace, agent, studio..."
                  className="w-full bg-[#0B0D11] border border-[#242A35] rounded-md px-2.5 py-1.5 text-xs font-mono text-[#F1F5F9] placeholder-[#64748B] focus:outline-none focus:border-[#3B82F6]"
                />
              </div>
              <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-[#242A35] bg-[#0B0D11] text-xs text-[#CBD5E1] cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={breaking}
                  onChange={(e) => setBreaking(e.target.checked)}
                  className="accent-amber-500"
                />
                <span className="font-mono text-[11px]">Breaking (!)</span>
              </label>
            </div>

            {/* Subject */}
            <div className="space-y-1">
              <div className="flex items-center justify-between text-xs">
                <label htmlFor="git-commit-subject" className="text-[#E2E8F0] font-medium">
                  Subject
                </label>
                <span
                  className={`font-mono text-[11px] tabular-nums ${
                    headerLine.length > 72 ? 'text-amber-400' : 'text-[#64748B]'
                  }`}
                >
                  {headerLine.length}/72
                </span>
              </div>
              <input
                id="git-commit-subject"
                type="text"
                autoFocus
                value={subject}
                onChange={(e) => {
                  setSubject(e.target.value);
                  setError(null);
                }}
                placeholder="add selective file staging and commit modal"
                className="w-full bg-[#0B0D11] border border-[#242A35] rounded-md px-2.5 py-1.5 text-xs text-[#F1F5F9] placeholder-[#64748B] focus:outline-none focus:border-[#3B82F6]"
              />
            </div>

            {/* Optional Extended Body */}
            <div className="space-y-1">
              <label htmlFor="git-commit-body" className="block text-xs text-[#94A3B8]">
                Body <span className="text-[#64748B]">(optional)</span>
              </label>
              <textarea
                id="git-commit-body"
                rows={3}
                value={body}
                onChange={(e) => setBody(e.target.value)}
                placeholder="Explain motivation, edge cases, or breaking changes... (Ctrl+Enter to commit)"
                className="w-full bg-[#0B0D11] border border-[#242A35] rounded-md px-2.5 py-1.5 text-xs text-[#F1F5F9] placeholder-[#64748B] focus:outline-none focus:border-[#3B82F6] resize-none leading-relaxed"
              />
            </div>

            {/* Live Conventional Commit Preview */}
            <div className="rounded-md border border-[#242A35] bg-[#0B0D11] px-3 py-2 space-y-1">
              <div className="flex items-center justify-between text-[10px] uppercase tracking-wider text-[#64748B]">
                <span>Conventional Commit Preview</span>
                <span className="font-mono tabular-nums normal-case">
                  <span className="text-emerald-400">+{totalAdditions}</span>{' '}
                  <span className="text-red-400">-{totalDeletions}</span>
                </span>
              </div>
              <div className="font-mono text-xs text-[#F1F5F9] break-words">
                <span className="text-[#60A5FA]">{commitType}</span>
                {cleanScope && <span className="text-[#94A3B8]">({cleanScope})</span>}
                {breaking && <span className="text-amber-400">!</span>}
                <span className="text-[#64748B]">: </span>
                <span>{subject.trim() || 'your concise commit summary'}</span>
              </div>
            </div>

            {error && (
              <div className="flex items-center gap-2 rounded border border-red-900/60 bg-red-950/30 px-3 py-2 text-xs text-red-300">
                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            {/* Footer Submit Bar */}
            <div className="pt-1 mt-auto flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-3 py-1.5 rounded-md border border-[#242A35] bg-[#181C24] hover:border-[#333C4B] text-xs text-[#CBD5E1] transition-colors cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={
                  !subject.trim() || (changedFiles.length > 0 && stagedFiles.length === 0)
                }
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md bg-[#3B82F6] hover:bg-[#2563EB] disabled:opacity-45 disabled:cursor-not-allowed text-xs font-medium text-white transition-colors whitespace-nowrap cursor-pointer"
              >
                <Check className="w-3.5 h-3.5" />
                <span>
                  {stagedFiles.length > 0
                    ? `Commit (${stagedFiles.length} staged)`
                    : 'Create Commit'}
                </span>
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}
