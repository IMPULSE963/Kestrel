import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Check,
  ChevronDown,
  ChevronRight,
  Clapperboard,
  ClipboardCheck,
  Code2,
  Columns2,
  Copy,
  FileCode2,
  Film,
  FlaskConical,
  Folder,
  FolderCode,
  Gauge,
  Layers,
  Settings2,
  Workflow,
} from 'lucide-react';
import { LabTabId, StudioTabId, usePlatform } from '../../store/PlatformContext';
import { PillarId } from '../../types';

const PILLAR_ITEMS: Array<{ id: PillarId; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'workspace', label: 'Workspace', icon: FolderCode },
  { id: 'studio', label: 'Studio', icon: Layers },
  { id: 'lab', label: 'Lab', icon: FlaskConical },
  { id: 'settings', label: 'Settings', icon: Settings2 },
];

const STUDIO_PROJECTS: Array<{
  id: StudioTabId;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'timeline', label: 'Video Timeline', icon: Clapperboard },
  { id: 'video', label: 'Image-to-Video', icon: Film },
  { id: 'schema', label: 'Prompt & Schema', icon: Code2 },
  { id: 'workflow', label: 'Workflow Pipeline', icon: Workflow },
];

const LAB_EXPERIMENTS: Array<{
  id: LabTabId;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'arena', label: 'Model Arena', icon: Columns2 },
  { id: 'runner', label: 'Benchmark Runner', icon: Gauge },
  { id: 'evals', label: 'Eval Suites', icon: ClipboardCheck },
  { id: 'traces', label: 'Execution Traces', icon: Activity },
];

export function Breadcrumbs() {
  const {
    activePillar,
    setActivePillar,
    files,
    activeFile,
    setActiveFileId,
    checkpoints,
    studioTab,
    setStudioTab,
    videoJobs,
    timelineClips,
    promptSchema,
    workflowNodes,
    labTab,
    setLabTab,
    activeLabExperiment,
    arenaRuns,
    evalCases,
    traces,
    pushToast,
  } = usePlatform();

  const [openMenu, setOpenMenu] = useState<string | null>(null);
  const [copiedPath, setCopiedPath] = useState(false);
  const containerRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    setOpenMenu(null);
  }, [activePillar, activeFile.id, studioTab, labTab]);

  useEffect(() => {
    if (!openMenu) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpenMenu(null);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenMenu(null);
    };
    document.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [openMenu]);

  const latestCheckpoint = checkpoints[0];
  const modifiedPaths = useMemo(() => {
    const set = new Set<string>();
    const baseFiles = latestCheckpoint?.files || {};
    for (const file of files) {
      if (baseFiles[file.path] !== file.content) {
        set.add(file.path);
      }
    }
    return set;
  }, [files, latestCheckpoint]);

  const pathSegments = useMemo(
    () => activeFile.path.split('/').filter(Boolean),
    [activeFile.path]
  );

  const sortedFiles = useMemo(
    () => [...files].sort((a, b) => a.path.localeCompare(b.path)),
    [files]
  );

  const currentPillarMeta =
    PILLAR_ITEMS.find((p) => p.id === activePillar) || PILLAR_ITEMS[0];
  const PillarIcon = currentPillarMeta.icon;

  const currentStudioProject =
    STUDIO_PROJECTS.find((p) => p.id === studioTab) || STUDIO_PROJECTS[0];
  const StudioProjectIcon = currentStudioProject.icon;

  const currentLabSection =
    LAB_EXPERIMENTS.find((e) => e.id === labTab) || LAB_EXPERIMENTS[0];
  const LabSectionIcon = currentLabSection.icon;

  const studioLeafLabel = useMemo(() => {
    if (studioTab === 'timeline') {
      const totalSec = timelineClips.reduce((sum, c) => sum + c.durationSec, 0);
      const ready = timelineClips.filter((c) => c.status === 'ready').length;
      return `Omni Sequence (${timelineClips.length} clips · ${totalSec}s · ${ready} ready)`;
    }
    if (studioTab === 'video') {
      const latestPrompt = videoJobs[0]?.prompt?.trim().replace(/\s+/g, ' ');
      if (latestPrompt) {
        return latestPrompt.length > 44 ? `${latestPrompt.slice(0, 44)}…` : latestPrompt;
      }
      return 'Omni 1.2 Flash Session';
    }
    if (studioTab === 'schema') {
      try {
        const parsed = JSON.parse(promptSchema.jsonSchemaText) as {
          title?: unknown;
          properties?: Record<string, unknown>;
        };
        if (typeof parsed?.title === 'string' && parsed.title.trim()) {
          return parsed.title.trim();
        }
        const propCount = parsed?.properties ? Object.keys(parsed.properties).length : 0;
        if (propCount > 0) {
          return `Structured Schema (${propCount} fields)`;
        }
      } catch {
        // Fallback label when schema JSON is currently being edited
      }
      return 'Structured Output Schema';
    }
    const enabledCount = workflowNodes.filter((n) => n.enabled).length;
    return `Agent Pipeline (${enabledCount} stages)`;
  }, [studioTab, timelineClips, videoJobs, promptSchema.jsonSchemaText, workflowNodes]);

  const studioActiveModel = useMemo(() => {
    if (studioTab === 'timeline' || studioTab === 'video') return 'gemini-omni-1.2-flash';
    if (studioTab === 'schema') return promptSchema.model;
    return workflowNodes.find((n) => n.enabled && n.model)?.model || 'gemini-4-neon';
  }, [studioTab, promptSchema.model, workflowNodes]);

  const handleCopyPath = async () => {
    try {
      await navigator.clipboard.writeText(activeFile.path);
      setCopiedPath(true);
      window.setTimeout(() => setCopiedPath(false), 1500);
    } catch {
      pushToast('Failed to copy path to clipboard', 'error');
    }
  };

  const toggleMenu = (menuId: string) => {
    setOpenMenu((prev) => (prev === menuId ? null : menuId));
  };

  return (
    <nav
      ref={containerRef}
      aria-label="Breadcrumb"
      className="h-9 shrink-0 flex items-center justify-between gap-4 px-5 border-b border-[#242A35] bg-[#0F1218] text-xs select-none"
    >
      {/* Left: Interactive Breadcrumb Trail */}
      <ol className="flex items-center gap-1 min-w-0">
        {/* Root Pillar Segment */}
        <li className="relative shrink-0">
          <button
            type="button"
            onClick={() => toggleMenu('pillar')}
            aria-expanded={openMenu === 'pillar'}
            className="inline-flex items-center gap-1.5 px-1.5 py-1 rounded text-[#94A3B8] hover:text-[#F1F5F9] hover:bg-[#181C24] transition-colors whitespace-nowrap cursor-pointer"
          >
            <PillarIcon className="w-3.5 h-3.5 text-[#60A5FA]" />
            <span className="font-medium">{currentPillarMeta.label}</span>
            <ChevronDown className="w-3 h-3 text-[#64748B]" />
          </button>

          {openMenu === 'pillar' && (
            <div className="absolute left-0 top-full mt-1 z-40 w-44 rounded-md border border-[#242A35] bg-[#12151B] shadow-xl py-1">
              {PILLAR_ITEMS.map((item) => {
                const Icon = item.icon;
                const selected = item.id === activePillar;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setActivePillar(item.id);
                      setOpenMenu(null);
                    }}
                    className={`w-full flex items-center justify-between gap-2 px-3 py-1.5 text-left text-xs transition-colors cursor-pointer ${
                      selected
                        ? 'bg-[#181C24] text-[#F1F5F9]'
                        : 'text-[#CBD5E1] hover:bg-[#181C24]/70 hover:text-[#F1F5F9]'
                    }`}
                  >
                    <span className="inline-flex items-center gap-2">
                      <Icon className="w-3.5 h-3.5 text-[#94A3B8]" />
                      <span>{item.label}</span>
                    </span>
                    {selected && <Check className="w-3 h-3 text-[#60A5FA]" />}
                  </button>
                );
              })}
            </div>
          )}
        </li>

        {/* WORKSPACE BREADCRUMB: folder segments -> active file */}
        {activePillar === 'workspace' &&
          pathSegments.map((segment, index) => {
            const isLeaf = index === pathSegments.length - 1;
            const prefix = pathSegments.slice(0, index + 1).join('/');
            const menuKey = isLeaf ? 'ws-file' : `ws-dir-${prefix}`;
            const siblingFiles = isLeaf
              ? sortedFiles
              : sortedFiles.filter((f) => f.path.startsWith(`${prefix}/`));

            return (
              <React.Fragment key={prefix}>
                <li aria-hidden="true" className="text-[#475569] shrink-0">
                  <ChevronRight className="w-3.5 h-3.5" />
                </li>
                <li className={`relative ${isLeaf ? 'min-w-0' : 'shrink-0'}`}>
                  <button
                    type="button"
                    onClick={() => toggleMenu(menuKey)}
                    aria-expanded={openMenu === menuKey}
                    aria-current={isLeaf ? 'page' : undefined}
                    className={`inline-flex items-center gap-1.5 px-1.5 py-1 rounded font-mono transition-colors whitespace-nowrap max-w-full cursor-pointer ${
                      isLeaf
                        ? 'text-[#F1F5F9] font-medium hover:bg-[#181C24]'
                        : 'text-[#94A3B8] hover:text-[#F1F5F9] hover:bg-[#181C24]'
                    }`}
                  >
                    {isLeaf ? (
                      <FileCode2 className="w-3.5 h-3.5 text-[#60A5FA] shrink-0" />
                    ) : (
                      <Folder className="w-3.5 h-3.5 text-[#64748B] shrink-0" />
                    )}
                    <span className="truncate">{segment}</span>
                    {isLeaf && modifiedPaths.has(activeFile.path) && (
                      <span
                        title="Modified since last checkpoint"
                        className="text-[10px] font-semibold text-amber-400 shrink-0"
                      >
                        M
                      </span>
                    )}
                    <ChevronDown className="w-3 h-3 text-[#64748B] shrink-0" />
                  </button>

                  {openMenu === menuKey && (
                    <div className="absolute left-0 top-full mt-1 z-40 w-64 max-h-64 overflow-y-auto rounded-md border border-[#242A35] bg-[#12151B] shadow-xl py-1">
                      <div className="px-3 py-1 text-[10px] font-mono uppercase tracking-wider text-[#64748B] border-b border-[#242A35]/70">
                        {isLeaf ? 'Switch Workspace File' : `Files in ${prefix}/`}
                      </div>
                      {siblingFiles.map((file) => {
                        const isSelected = file.id === activeFile.id;
                        const isMod = modifiedPaths.has(file.path);
                        return (
                          <button
                            key={file.id}
                            type="button"
                            onClick={() => {
                              setActiveFileId(file.id);
                              setOpenMenu(null);
                            }}
                            className={`w-full flex items-center justify-between gap-2 px-3 py-1.5 text-left text-xs font-mono transition-colors cursor-pointer ${
                              isSelected
                                ? 'bg-[#181C24] text-[#F1F5F9]'
                                : 'text-[#CBD5E1] hover:bg-[#181C24]/70 hover:text-[#F1F5F9]'
                            }`}
                          >
                            <span className="truncate">{file.path}</span>
                            <span className="flex items-center gap-1.5 shrink-0">
                              {isMod && (
                                <span className="text-[10px] font-semibold text-amber-400">M</span>
                              )}
                              {isSelected && <Check className="w-3 h-3 text-[#60A5FA]" />}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </li>
              </React.Fragment>
            );
          })}

        {/* STUDIO BREADCRUMB: Studio -> Project Type -> Active Project */}
        {activePillar === 'studio' && (
          <>
            <li aria-hidden="true" className="text-[#475569] shrink-0">
              <ChevronRight className="w-3.5 h-3.5" />
            </li>
            <li className="relative shrink-0">
              <button
                type="button"
                onClick={() => toggleMenu('studio-tab')}
                aria-expanded={openMenu === 'studio-tab'}
                className="inline-flex items-center gap-1.5 px-1.5 py-1 rounded text-[#CBD5E1] hover:text-[#F1F5F9] hover:bg-[#181C24] transition-colors whitespace-nowrap cursor-pointer"
              >
                <StudioProjectIcon className="w-3.5 h-3.5 text-[#94A3B8]" />
                <span>{currentStudioProject.label}</span>
                <ChevronDown className="w-3 h-3 text-[#64748B]" />
              </button>

              {openMenu === 'studio-tab' && (
                <div className="absolute left-0 top-full mt-1 z-40 w-52 rounded-md border border-[#242A35] bg-[#12151B] shadow-xl py-1">
                  {STUDIO_PROJECTS.map((proj) => {
                    const Icon = proj.icon;
                    const selected = proj.id === studioTab;
                    return (
                      <button
                        key={proj.id}
                        type="button"
                        onClick={() => {
                          setStudioTab(proj.id);
                          setOpenMenu(null);
                        }}
                        className={`w-full flex items-center justify-between gap-2 px-3 py-1.5 text-left text-xs transition-colors cursor-pointer ${
                          selected
                            ? 'bg-[#181C24] text-[#F1F5F9]'
                            : 'text-[#CBD5E1] hover:bg-[#181C24]/70 hover:text-[#F1F5F9]'
                        }`}
                      >
                        <span className="inline-flex items-center gap-2">
                          <Icon className="w-3.5 h-3.5 text-[#94A3B8]" />
                          <span>{proj.label}</span>
                        </span>
                        {selected && <Check className="w-3 h-3 text-[#60A5FA]" />}
                      </button>
                    );
                  })}
                </div>
              )}
            </li>
            <li aria-hidden="true" className="text-[#475569] shrink-0">
              <ChevronRight className="w-3.5 h-3.5" />
            </li>
            <li
              aria-current="page"
              className="px-1.5 py-1 text-[#F1F5F9] font-medium truncate min-w-0"
              title={studioLeafLabel}
            >
              {studioLeafLabel}
            </li>
          </>
        )}

        {/* LAB BREADCRUMB: Lab -> Experiment Suite -> Active Experiment */}
        {activePillar === 'lab' && (
          <>
            <li aria-hidden="true" className="text-[#475569] shrink-0">
              <ChevronRight className="w-3.5 h-3.5" />
            </li>
            <li className="relative shrink-0">
              <button
                type="button"
                onClick={() => toggleMenu('lab-tab')}
                aria-expanded={openMenu === 'lab-tab'}
                className="inline-flex items-center gap-1.5 px-1.5 py-1 rounded text-[#CBD5E1] hover:text-[#F1F5F9] hover:bg-[#181C24] transition-colors whitespace-nowrap cursor-pointer"
              >
                <LabSectionIcon className="w-3.5 h-3.5 text-[#94A3B8]" />
                <span>{currentLabSection.label}</span>
                <ChevronDown className="w-3 h-3 text-[#64748B]" />
              </button>

              {openMenu === 'lab-tab' && (
                <div className="absolute left-0 top-full mt-1 z-40 w-52 rounded-md border border-[#242A35] bg-[#12151B] shadow-xl py-1">
                  {LAB_EXPERIMENTS.map((exp) => {
                    const Icon = exp.icon;
                    const selected = exp.id === labTab;
                    return (
                      <button
                        key={exp.id}
                        type="button"
                        onClick={() => {
                          setLabTab(exp.id);
                          setOpenMenu(null);
                        }}
                        className={`w-full flex items-center justify-between gap-2 px-3 py-1.5 text-left text-xs transition-colors cursor-pointer ${
                          selected
                            ? 'bg-[#181C24] text-[#F1F5F9]'
                            : 'text-[#CBD5E1] hover:bg-[#181C24]/70 hover:text-[#F1F5F9]'
                        }`}
                      >
                        <span className="inline-flex items-center gap-2">
                          <Icon className="w-3.5 h-3.5 text-[#94A3B8]" />
                          <span>{exp.label}</span>
                        </span>
                        {selected && <Check className="w-3 h-3 text-[#60A5FA]" />}
                      </button>
                    );
                  })}
                </div>
              )}
            </li>
            <li aria-hidden="true" className="text-[#475569] shrink-0">
              <ChevronRight className="w-3.5 h-3.5" />
            </li>
            <li
              aria-current="page"
              className="px-1.5 py-1 text-[#F1F5F9] font-medium truncate min-w-0"
              title={activeLabExperiment}
            >
              {activeLabExperiment}
            </li>
          </>
        )}

        {/* SETTINGS BREADCRUMB */}
        {activePillar === 'settings' && (
          <>
            <li aria-hidden="true" className="text-[#475569] shrink-0">
              <ChevronRight className="w-3.5 h-3.5" />
            </li>
            <li
              aria-current="page"
              className="px-1.5 py-1 text-[#F1F5F9] font-medium truncate min-w-0"
            >
              Token Budget &amp; Portability
            </li>
          </>
        )}
      </ol>

      {/* Right: Contextual Quick Info / Action */}
      <div className="hidden sm:flex items-center gap-2.5 shrink-0 text-[11px] font-mono text-[#64748B] tabular-nums">
        {activePillar === 'workspace' && (
          <>
            <span>
              {activeFile.language} · {activeFile.content.split('\n').length} lines
            </span>
            <button
              type="button"
              onClick={handleCopyPath}
              title={`Copy ${activeFile.path}`}
              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[#94A3B8] hover:text-[#F1F5F9] hover:bg-[#181C24] transition-colors whitespace-nowrap cursor-pointer"
            >
              {copiedPath ? (
                <Check className="w-3 h-3 text-emerald-400" />
              ) : (
                <Copy className="w-3 h-3" />
              )}
              <span>{copiedPath ? 'Copied' : 'Copy Path'}</span>
            </button>
          </>
        )}

        {activePillar === 'studio' && (
          <span>
            {studioActiveModel}
            {studioTab === 'timeline'
              ? ` · ${timelineClips.length} clip${timelineClips.length === 1 ? '' : 's'}`
              : studioTab === 'video' && videoJobs.length > 0
              ? ` · ${videoJobs.length} render${videoJobs.length === 1 ? '' : 's'}`
              : ''}
          </span>
        )}

        {activePillar === 'lab' && (
          <span>
            {labTab === 'arena' && `${arenaRuns.length} saved run${arenaRuns.length === 1 ? '' : 's'}`}
            {labTab === 'runner' && `${evalCases.length} benchmark cases`}
            {labTab === 'evals' && `${evalCases.length} eval cases`}
            {labTab === 'traces' && `${traces.length} traces`}
          </span>
        )}

        {activePillar === 'settings' && (
          <button
            type="button"
            onClick={() => setActivePillar('workspace')}
            className="inline-flex items-center gap-1 text-[#60A5FA] hover:underline whitespace-nowrap cursor-pointer"
          >
            <FileCode2 className="w-3 h-3" />
            <span>{activeFile.path}</span>
          </button>
        )}
      </div>
    </nav>
  );
}
