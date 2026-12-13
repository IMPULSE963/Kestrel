import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Copy,
  Eye,
  EyeOff,
  FileCode2,
  FolderCode,
  FolderGit2,
  HardDrive,
  KeyRound,
  Layers,
  Lock,
  Plus,
  Radio,
  Search,
  ShieldCheck,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import { usePlatform } from '../../store/PlatformContext';
import {
  getProjectEnvStorageKey,
  PROJECT_ACCENT_STYLES,
  PROJECT_TEMPLATES,
  ProjectTemplateCategory,
  ProjectTemplateSpec,
} from '../../lib/projects';
import {
  ProjectAccentColor,
  ProjectEnvVar,
  ProjectTemplateId,
} from '../../types';

interface ProjectsModalProps {
  initialMode?: 'manage' | 'create';
  onClose: () => void;
}

const ACCENT_OPTIONS: Array<{ id: ProjectAccentColor; label: string }> = [
  { id: 'blue', label: 'Cobalt' },
  { id: 'emerald', label: 'Emerald' },
  { id: 'violet', label: 'Violet' },
  { id: 'amber', label: 'Amber' },
  { id: 'cyan', label: 'Cyan' },
];

const TEMPLATE_CATEGORY_FILTERS: Array<{ id: 'all' | ProjectTemplateCategory; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'frontend', label: 'Frontend' },
  { id: 'backend', label: 'Backend' },
  { id: 'fullstack', label: 'Full-Stack' },
  { id: 'ai', label: 'Python / AI' },
  { id: 'minimal', label: 'Blank' },
];

export function ProjectsModal({
  initialMode = 'manage',
  onClose,
}: ProjectsModalProps) {
  const {
    projects,
    activeProject,
    projectStatsById,
    switchProject,
    createProject,
    updateProjectMeta,
    duplicateProject,
    deleteProject,
    pushToast,
  } = usePlatform();

  const [mode, setMode] = useState<'manage' | 'create'>(initialMode);
  const [selectedProjectId, setSelectedProjectId] = useState<string>(activeProject.id);

  // Template Selector & Create form state
  const [templateFilter, setTemplateFilter] = useState<'all' | ProjectTemplateCategory>('all');
  const [templateQuery, setTemplateQuery] = useState('');
  const [newName, setNewName] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [newTemplate, setNewTemplate] = useState<ProjectTemplateId>('react-vite');
  const [newRuntime, setNewRuntime] = useState(PROJECT_TEMPLATES[0].runtimeLabel);
  const [newAccent, setNewAccent] = useState<ProjectAccentColor>(PROJECT_TEMPLATES[0].defaultAccent);
  const [newEnvVars, setNewEnvVars] = useState<ProjectEnvVar[]>(() =>
    PROJECT_TEMPLATES[0].defaultEnvVars.map((v, idx) => ({
      id: `draft-env-${idx}`,
      key: v.key,
      value: v.value,
      isSecret: v.isSecret,
    }))
  );

  // Selected project edit / env var add state
  const [envKeyInput, setEnvKeyInput] = useState('');
  const [envValueInput, setEnvValueInput] = useState('');
  const [envSecretInput, setEnvSecretInput] = useState(false);
  const [revealedEnvIds, setRevealedEnvIds] = useState<Record<string, boolean>>({});
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const selectedProject = useMemo(
    () => projects.find((p) => p.id === selectedProjectId) || activeProject,
    [projects, selectedProjectId, activeProject]
  );

  const selectedStats = projectStatsById[selectedProject.id] || {
    fileCount: 0,
    checkpointCount: 0,
    mountedDriveCount: 0,
    threadCount: 0,
  };

  const filteredTemplates = useMemo(() => {
    const q = templateQuery.trim().toLowerCase();
    return PROJECT_TEMPLATES.filter((tpl) => {
      if (templateFilter !== 'all' && tpl.category !== templateFilter) return false;
      if (!q) return true;
      return (
        tpl.name.toLowerCase().includes(q) ||
        tpl.subtitle.toLowerCase().includes(q) ||
        tpl.runtimeLabel.toLowerCase().includes(q) ||
        tpl.categoryLabel.toLowerCase().includes(q)
      );
    });
  }, [templateFilter, templateQuery]);

  const generateUniqueProjectName = (prefix: string) => {
    const existingNames = new Set(projects.map((p) => p.name.toLowerCase()));
    if (!existingNames.has(prefix.toLowerCase())) return prefix;
    let i = 2;
    while (existingNames.has(`${prefix} ${i}`.toLowerCase())) {
      i += 1;
    }
    return `${prefix} ${i}`;
  };

  const handleSelectTemplate = (tplId: ProjectTemplateId) => {
    setNewTemplate(tplId);
    if (tplId === 'clone') {
      setNewRuntime(activeProject.runtimeLabel);
      setNewAccent(activeProject.accentColor);
      setNewEnvVars(
        activeProject.envVars.map((v, idx) => ({
          ...v,
          id: `draft-clone-${Date.now()}-${idx}`,
        }))
      );
      return;
    }
    const spec = PROJECT_TEMPLATES.find((t) => t.id === tplId);
    if (spec) {
      setNewRuntime(spec.runtimeLabel);
      setNewAccent(spec.defaultAccent);
      setNewEnvVars(
        spec.defaultEnvVars.map((v, idx) => ({
          id: `draft-env-${Date.now()}-${idx}`,
          key: v.key,
          value: v.value,
          isSecret: v.isSecret,
        }))
      );
    }
  };

  const handleInstantInitTemplate = (tpl: ProjectTemplateSpec) => {
    const resolvedName =
      newName.trim() || generateUniqueProjectName(tpl.defaultNamePrefix);
    createProject({
      name: resolvedName,
      description: newDesc.trim() || tpl.subtitle,
      template: tpl.id,
      runtimeLabel: tpl.runtimeLabel,
      accentColor: tpl.defaultAccent,
      envVars: tpl.defaultEnvVars.map((v, idx) => ({
        id: `env-${Date.now()}-${idx}`,
        key: v.key,
        value: v.value,
        isSecret: v.isSecret,
      })),
    });
    onClose();
  };

  const handleCreateSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanedVars = newEnvVars
      .map((v) => ({ ...v, key: v.key.trim(), value: v.value }))
      .filter((v) => v.key.length > 0);
    const tplSpec = PROJECT_TEMPLATES.find((t) => t.id === newTemplate);
    const defaultPrefix =
      newTemplate === 'clone'
        ? `${activeProject.name} Clone`
        : tplSpec?.defaultNamePrefix || `Isolated Project ${projects.length + 1}`;
    const created = createProject({
      name: newName.trim() || generateUniqueProjectName(defaultPrefix),
      description: newDesc.trim(),
      template: newTemplate,
      runtimeLabel: newRuntime.trim(),
      accentColor: newAccent,
      envVars: cleanedVars,
    });
    setSelectedProjectId(created.id);
    setMode('manage');
    onClose();
  };

  const handleAddEnvVarToSelected = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanKey = envKeyInput.trim().toUpperCase().replace(/[^A-Z0-9_]/g, '_');
    if (!cleanKey) return;
    const nextVar: ProjectEnvVar = {
      id: `env-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      key: cleanKey,
      value: envValueInput,
      isSecret: envSecretInput,
    };
    const existingIdx = selectedProject.envVars.findIndex((v) => v.key === cleanKey);
    const nextList =
      existingIdx >= 0
        ? selectedProject.envVars.map((v, idx) => (idx === existingIdx ? nextVar : v))
        : [...selectedProject.envVars, nextVar];

    updateProjectMeta(selectedProject.id, { envVars: nextList });
    setEnvKeyInput('');
    setEnvValueInput('');
    setEnvSecretInput(false);
    pushToast(`Saved ${cleanKey} in "${selectedProject.name}" isolated env`, 'success');
  };

  const handleRemoveEnvVar = (envId: string) => {
    updateProjectMeta(selectedProject.id, {
      envVars: selectedProject.envVars.filter((v) => v.id !== envId),
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="projects-modal-title"
        className="w-full max-w-4xl max-h-[88vh] flex flex-col rounded-lg border border-[#242A35] bg-[#12151B] shadow-2xl overflow-hidden"
      >
        {/* Modal Header */}
        <div className="flex items-center justify-between gap-3 px-5 py-3.5 border-b border-[#242A35] bg-[#181C24]">
          <div className="flex items-center gap-2.5 min-w-0">
            <Layers className="w-4 h-4 text-[#60A5FA] shrink-0" />
            <div className="min-w-0">
              <h2
                id="projects-modal-title"
                className="text-sm font-semibold text-[#F1F5F9] truncate"
              >
                Projects &amp; Isolated Environments
              </h2>
              <p className="text-xs text-[#94A3B8] truncate">
                Each project maintains separate files, Git checkpoints, ENV variables, agent threads, and Google Drive mounts.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close projects manager"
            className="p-1.5 rounded-md text-[#94A3B8] hover:text-[#F1F5F9] hover:bg-[#242A35] transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Split Body */}
        <div className="flex-1 min-h-0 flex flex-col md:flex-row overflow-hidden">
          {/* Left Rail: Project List */}
          <aside className="w-full md:w-64 shrink-0 border-b md:border-b-0 md:border-r border-[#242A35] bg-[#0F1218] flex flex-col min-h-0">
            <div className="p-3 border-b border-[#242A35] flex items-center justify-between gap-2">
              <span className="text-[11px] font-mono uppercase tracking-wider text-[#64748B]">
                Environments ({projects.length})
              </span>
              <button
                type="button"
                onClick={() => {
                  setMode('create');
                  setConfirmDeleteId(null);
                }}
                className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#3B82F6] hover:bg-[#2563EB] text-[11px] font-medium text-white transition-colors cursor-pointer"
              >
                <Plus className="w-3 h-3" />
                <span>From Template</span>
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-2 space-y-1 max-h-48 md:max-h-none">
              {projects.map((proj) => {
                const isSelected = mode === 'manage' && proj.id === selectedProject.id;
                const isActive = proj.id === activeProject.id;
                const accent = PROJECT_ACCENT_STYLES[proj.accentColor];
                const stats = projectStatsById[proj.id];

                return (
                  <button
                    key={proj.id}
                    type="button"
                    onClick={() => {
                      setSelectedProjectId(proj.id);
                      setMode('manage');
                      setConfirmDeleteId(null);
                    }}
                    className={`w-full text-left px-2.5 py-2 rounded-md border transition-colors cursor-pointer ${
                      isSelected
                        ? 'border-[#3B82F6]/60 bg-[#181C24]'
                        : 'border-transparent hover:border-[#242A35] hover:bg-[#12151B]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-2 min-w-0">
                        <span className={`w-2 h-2 rounded-full shrink-0 ${accent.dot}`} />
                        <span className="text-xs font-medium text-[#F1F5F9] truncate">
                          {proj.name}
                        </span>
                      </span>
                      {isActive && (
                        <span className="text-[10px] font-mono px-1.5 py-0.5 rounded border border-emerald-700/50 bg-emerald-950/40 text-emerald-300 shrink-0">
                          Active
                        </span>
                      )}
                    </div>
                    <div className="mt-1 pl-4 flex items-center justify-between gap-2 text-[10px] font-mono text-[#64748B]">
                      <span className="truncate">{proj.runtimeLabel}</span>
                      <span className="tabular-nums shrink-0">
                        {stats?.fileCount ?? 0}f · {proj.envVars.length}env
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </aside>

          {/* Right Pane: Template Selector & Create OR Manage Existing */}
          <div className="flex-1 min-w-0 overflow-y-auto p-5 bg-[#0B0D11]">
            {mode === 'create' ? (
              <form onSubmit={handleCreateSubmit} className="space-y-4">
                <div className="flex items-center justify-between gap-2 border-b border-[#242A35] pb-3">
                  <div>
                    <h3 className="text-sm font-semibold text-[#F1F5F9]">
                      Starter Project Template Selector
                    </h3>
                    <p className="text-xs text-[#94A3B8]">
                      Choose a popular template to customize below, or click Instant Init to launch an isolated environment immediately.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setMode('manage')}
                    className="text-xs text-[#94A3B8] hover:text-[#F1F5F9] cursor-pointer"
                  >
                    Back
                  </button>
                </div>

                {/* Category Filters & Search */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1">
                    {TEMPLATE_CATEGORY_FILTERS.map((cat) => {
                      const active = templateFilter === cat.id;
                      return (
                        <button
                          key={cat.id}
                          type="button"
                          onClick={() => setTemplateFilter(cat.id)}
                          className={`px-2 py-1 rounded border text-[11px] font-medium transition-colors cursor-pointer ${
                            active
                              ? 'border-[#3B82F6]/60 bg-[#3B82F6]/15 text-[#93C5FD]'
                              : 'border-[#242A35] bg-[#12151B] text-[#94A3B8] hover:text-[#F1F5F9]'
                          }`}
                        >
                          {cat.label}
                        </button>
                      );
                    })}
                  </div>
                  <div className="relative w-full sm:w-52">
                    <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={templateQuery}
                      onChange={(e) => setTemplateQuery(e.target.value)}
                      placeholder="Filter templates..."
                      className="w-full rounded border border-[#242A35] bg-[#12151B] pl-8 pr-2.5 py-1 text-xs text-[#F1F5F9] placeholder-[#64748B] focus:outline-none focus:border-[#3B82F6]"
                    />
                  </div>
                </div>

                {/* Template Cards Grid */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {filteredTemplates.map((tpl) => {
                    const active = newTemplate === tpl.id;
                    const accent = PROJECT_ACCENT_STYLES[tpl.defaultAccent];
                    return (
                      <div
                        key={tpl.id}
                        role="button"
                        tabIndex={0}
                        onClick={() => handleSelectTemplate(tpl.id)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            handleSelectTemplate(tpl.id);
                          }
                        }}
                        className={`p-3 rounded-md border transition-colors cursor-pointer flex flex-col justify-between gap-2.5 ${
                          active
                            ? 'border-[#3B82F6] bg-[#181C24]'
                            : 'border-[#242A35] bg-[#12151B] hover:border-[#333C4B]'
                        }`}
                      >
                        <div className="space-y-1.5">
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex items-center gap-2 min-w-0">
                              <span
                                className={`px-1.5 py-0.5 rounded border text-[10px] font-mono font-semibold shrink-0 ${accent.badge}`}
                              >
                                {tpl.shortTag}
                              </span>
                              <div className="min-w-0">
                                <div className="text-xs font-semibold text-[#F1F5F9] truncate">
                                  {tpl.name}
                                </div>
                                <div className="text-[10px] font-mono text-[#64748B] truncate">
                                  {tpl.runtimeLabel}
                                </div>
                              </div>
                            </div>
                            <span className="text-[10px] font-mono text-[#94A3B8] shrink-0">
                              {tpl.categoryLabel}
                            </span>
                          </div>
                          <p className="text-[11px] text-[#94A3B8] leading-snug">
                            {tpl.subtitle}
                          </p>
                        </div>

                        <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-[#242A35]/70">
                          <span className="inline-flex items-center gap-1 text-[10px] font-mono text-[#64748B] truncate">
                            <FileCode2 className="w-3 h-3 shrink-0" />
                            <span className="truncate">{tpl.starterFiles.slice(0, 2).join(', ')}</span>
                          </span>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleInstantInitTemplate(tpl);
                            }}
                            title={`Instantly initialize isolated ${tpl.name} project`}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#3B82F6]/20 hover:bg-[#3B82F6] border border-[#3B82F6]/50 text-[10px] font-medium text-[#93C5FD] hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                          >
                            <Zap className="w-2.5 h-2.5" />
                            <span>Instant Init</span>
                          </button>
                        </div>
                      </div>
                    );
                  })}

                  {/* Clone Active Environment Card */}
                  {templateFilter === 'all' && !templateQuery.trim() && (
                    <div
                      role="button"
                      tabIndex={0}
                      onClick={() => handleSelectTemplate('clone')}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          handleSelectTemplate('clone');
                        }
                      }}
                      className={`sm:col-span-2 p-2.5 rounded-md border transition-colors cursor-pointer flex items-center justify-between gap-3 ${
                        newTemplate === 'clone'
                          ? 'border-[#3B82F6] bg-[#181C24]'
                          : 'border-[#242A35] bg-[#12151B] hover:border-[#333C4B]'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <Copy className="w-4 h-4 text-[#60A5FA] shrink-0" />
                        <div className="min-w-0">
                          <div className="text-xs font-medium text-[#F1F5F9] truncate">
                            Clone Active Environment (&ldquo;{activeProject.name}&rdquo;)
                          </div>
                          <div className="text-[11px] text-[#94A3B8] truncate">
                            Deep copy current files, skills, checkpoints, and ENV into a fresh isolated sandbox.
                          </div>
                        </div>
                      </div>
                      <span className="text-[10px] font-mono text-[#64748B] shrink-0">
                        {newTemplate === 'clone' ? 'Selected' : 'Select'}
                      </span>
                    </div>
                  )}
                </div>

                {/* Custom Configuration for Selected Template */}
                <div className="rounded-md border border-[#242A35] bg-[#12151B] p-3.5 space-y-3">
                  <div className="text-xs font-medium text-[#E2E8F0]">
                    Customize Selected Environment
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <label className="block text-[11px] font-medium text-[#CBD5E1]">
                        Project Name (optional for defaults)
                      </label>
                      <input
                        type="text"
                        value={newName}
                        onChange={(e) => setNewName(e.target.value)}
                        placeholder={
                          newTemplate === 'clone'
                            ? `${activeProject.name} Clone`
                            : PROJECT_TEMPLATES.find((t) => t.id === newTemplate)
                                ?.defaultNamePrefix || 'Isolated Project'
                        }
                        className="w-full rounded-md border border-[#242A35] bg-[#0B0D11] px-2.5 py-1.5 text-xs text-[#F1F5F9] placeholder-[#64748B] focus:outline-none focus:border-[#3B82F6]"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="block text-[11px] font-medium text-[#CBD5E1]">
                        Isolated Runtime Label
                      </label>
                      <input
                        type="text"
                        value={newRuntime}
                        onChange={(e) => setNewRuntime(e.target.value)}
                        placeholder="node-22 · @google/genai"
                        className="w-full rounded-md border border-[#242A35] bg-[#0B0D11] px-2.5 py-1.5 text-xs font-mono text-[#F1F5F9] placeholder-[#64748B] focus:outline-none focus:border-[#3B82F6]"
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <input
                      type="text"
                      value={newDesc}
                      onChange={(e) => setNewDesc(e.target.value)}
                      placeholder="Optional description..."
                      className="flex-1 min-w-[200px] rounded-md border border-[#242A35] bg-[#0B0D11] px-2.5 py-1.5 text-xs text-[#F1F5F9] placeholder-[#64748B] focus:outline-none focus:border-[#3B82F6]"
                    />
                    <div className="flex items-center gap-1.5 shrink-0">
                      <span className="text-[11px] text-[#94A3B8]">Badge:</span>
                      {ACCENT_OPTIONS.map((opt) => {
                        const style = PROJECT_ACCENT_STYLES[opt.id];
                        const selected = newAccent === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            title={opt.label}
                            onClick={() => setNewAccent(opt.id)}
                            className={`w-5 h-5 rounded border flex items-center justify-center cursor-pointer ${
                              selected
                                ? 'border-white bg-[#181C24]'
                                : 'border-[#242A35] bg-[#0B0D11]'
                            }`}
                          >
                            <span className={`w-2.5 h-2.5 rounded-full ${style.dot}`} />
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Initial ENV Vars */}
                  <div className="space-y-1.5 pt-1 border-t border-[#242A35]">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-medium text-[#CBD5E1]">
                        Initial Environment Variables ({newEnvVars.length})
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setNewEnvVars((prev) => [
                            ...prev,
                            { id: `draft-env-${Date.now()}`, key: '', value: '' },
                          ])
                        }
                        className="text-[11px] text-[#60A5FA] hover:underline cursor-pointer"
                      >
                        + Add Variable
                      </button>
                    </div>
                    <div className="space-y-1.5">
                      {newEnvVars.map((item) => (
                        <div key={item.id} className="flex items-center gap-1.5">
                          <input
                            type="text"
                            value={item.key}
                            onChange={(e) =>
                              setNewEnvVars((prev) =>
                                prev.map((v) =>
                                  v.id === item.id
                                    ? { ...v, key: e.target.value.toUpperCase() }
                                    : v
                                )
                              )
                            }
                            placeholder="KEY"
                            className="w-40 rounded border border-[#242A35] bg-[#0B0D11] px-2 py-1 text-[11px] font-mono text-[#F1F5F9] focus:outline-none focus:border-[#3B82F6]"
                          />
                          <input
                            type="text"
                            value={item.value}
                            onChange={(e) =>
                              setNewEnvVars((prev) =>
                                prev.map((v) =>
                                  v.id === item.id ? { ...v, value: e.target.value } : v
                                )
                              )
                            }
                            placeholder="value"
                            className="flex-1 rounded border border-[#242A35] bg-[#0B0D11] px-2 py-1 text-[11px] font-mono text-[#F1F5F9] focus:outline-none focus:border-[#3B82F6]"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              setNewEnvVars((prev) => prev.filter((v) => v.id !== item.id))
                            }
                            className="p-1 text-[#64748B] hover:text-red-400 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setMode('manage')}
                    className="px-3 py-1.5 rounded-md border border-[#242A35] bg-[#12151B] text-xs text-[#CBD5E1] cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-md bg-[#3B82F6] hover:bg-[#2563EB] text-xs font-medium text-white cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Initialize Isolated Project</span>
                  </button>
                </div>
              </form>
            ) : (
              <div className="space-y-4">
                {/* Selected Project Header */}
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#242A35] pb-3.5">
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span
                        className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                          PROJECT_ACCENT_STYLES[selectedProject.accentColor].dot
                        }`}
                      />
                      <input
                        type="text"
                        value={selectedProject.name}
                        onChange={(e) =>
                          updateProjectMeta(selectedProject.id, { name: e.target.value })
                        }
                        aria-label="Project name"
                        className="bg-transparent border border-transparent hover:border-[#242A35] focus:border-[#3B82F6] focus:bg-[#12151B] rounded px-1.5 py-0.5 text-sm font-semibold text-[#F1F5F9] focus:outline-none min-w-0"
                      />
                      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-[#242A35] bg-[#12151B] text-[10px] font-mono text-[#94A3B8]">
                        <Lock className="w-2.5 h-2.5 text-emerald-400" />
                        <span>isolated</span>
                      </span>
                    </div>
                    <input
                      type="text"
                      value={selectedProject.description}
                      onChange={(e) =>
                        updateProjectMeta(selectedProject.id, { description: e.target.value })
                      }
                      placeholder="Add project description..."
                      className="w-full bg-transparent border border-transparent hover:border-[#242A35] focus:border-[#3B82F6] focus:bg-[#12151B] rounded px-1.5 py-0.5 text-xs text-[#94A3B8] focus:text-[#F1F5F9] focus:outline-none"
                    />
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {selectedProject.id !== activeProject.id ? (
                      <button
                        type="button"
                        onClick={() => {
                          switchProject(selectedProject.id);
                          onClose();
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#3B82F6] hover:bg-[#2563EB] text-xs font-medium text-white transition-colors cursor-pointer"
                      >
                        <Check className="w-3.5 h-3.5" />
                        <span>Switch Here</span>
                      </button>
                    ) : (
                      <span className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-emerald-700/50 bg-emerald-950/30 text-xs font-medium text-emerald-300">
                        <ShieldCheck className="w-3.5 h-3.5" />
                        <span>Active Workspace</span>
                      </span>
                    )}

                    <button
                      type="button"
                      onClick={() => {
                        const copy = duplicateProject(selectedProject.id);
                        setSelectedProjectId(copy.id);
                      }}
                      title="Duplicate into a new isolated environment"
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-[#242A35] bg-[#181C24] hover:border-[#333C4B] text-xs text-[#CBD5E1] cursor-pointer"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      <span>Clone</span>
                    </button>

                    {projects.length > 1 &&
                      (confirmDeleteId === selectedProject.id ? (
                        <button
                          type="button"
                          onClick={() => {
                            deleteProject(selectedProject.id);
                            setConfirmDeleteId(null);
                          }}
                          className="px-2.5 py-1.5 rounded-md bg-red-600 hover:bg-red-500 text-xs font-medium text-white cursor-pointer"
                        >
                          Confirm Delete
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(selectedProject.id)}
                          title="Delete project and wipe isolated storage"
                          className="p-1.5 rounded-md border border-red-900/50 bg-red-950/20 hover:bg-red-950/40 text-red-300 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      ))}
                  </div>
                </div>

                {/* Isolation Boundary Metrics */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  <div className="rounded border border-[#242A35] bg-[#12151B] px-3 py-2">
                    <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-[#64748B]">
                      <FolderCode className="w-3 h-3 text-[#60A5FA]" />
                      <span>Files</span>
                    </div>
                    <div className="font-mono text-sm font-semibold text-[#F1F5F9] tabular-nums mt-0.5">
                      {selectedStats.fileCount}
                    </div>
                  </div>
                  <div className="rounded border border-[#242A35] bg-[#12151B] px-3 py-2">
                    <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-[#64748B]">
                      <FolderGit2 className="w-3 h-3 text-amber-400" />
                      <span>Checkpoints</span>
                    </div>
                    <div className="font-mono text-sm font-semibold text-[#F1F5F9] tabular-nums mt-0.5">
                      {selectedStats.checkpointCount}
                    </div>
                  </div>
                  <div className="rounded border border-[#242A35] bg-[#12151B] px-3 py-2">
                    <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-[#64748B]">
                      <HardDrive className="w-3 h-3 text-emerald-400" />
                      <span>Drive Mounts</span>
                    </div>
                    <div className="font-mono text-sm font-semibold text-[#F1F5F9] tabular-nums mt-0.5">
                      {selectedStats.mountedDriveCount}
                    </div>
                  </div>
                  <div className="rounded border border-[#242A35] bg-[#12151B] px-3 py-2">
                    <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-[#64748B]">
                      <Radio className="w-3 h-3 text-violet-400" />
                      <span>CRDT Room</span>
                    </div>
                    <div className="font-mono text-xs font-medium text-[#F1F5F9] truncate mt-1">
                      {selectedProject.collabRoomId}
                    </div>
                  </div>
                </div>

                {/* Runtime & Storage Namespace */}
                <div className="rounded-md border border-[#242A35] bg-[#12151B] p-3.5 grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="block text-[11px] font-medium text-[#CBD5E1]">
                      Runtime Environment Label
                    </label>
                    <input
                      type="text"
                      value={selectedProject.runtimeLabel}
                      onChange={(e) =>
                        updateProjectMeta(selectedProject.id, { runtimeLabel: e.target.value })
                      }
                      className="w-full rounded border border-[#242A35] bg-[#0B0D11] px-2.5 py-1.5 text-xs font-mono text-[#F1F5F9] focus:outline-none focus:border-[#3B82F6]"
                    />
                  </div>
                  <div className="space-y-1">
                    <span className="block text-[11px] font-medium text-[#CBD5E1]">
                      Isolated Storage Partition
                    </span>
                    <div className="rounded border border-[#242A35] bg-[#0B0D11] px-2.5 py-1.5 text-[11px] font-mono text-[#94A3B8] truncate">
                      {getProjectEnvStorageKey(selectedProject.id)}
                    </div>
                  </div>
                </div>

                {/* Isolated Environment Variables */}
                <div className="rounded-md border border-[#242A35] bg-[#12151B] overflow-hidden">
                  <div className="px-3.5 py-2.5 border-b border-[#242A35] bg-[#181C24] flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <KeyRound className="w-3.5 h-3.5 text-[#60A5FA]" />
                      <span className="text-xs font-semibold text-[#F1F5F9]">
                        Isolated Environment Variables (ENV)
                      </span>
                    </div>
                    <span className="text-[11px] font-mono text-[#64748B]">
                      Scoped strictly to {selectedProject.name}
                    </span>
                  </div>

                  <div className="p-3.5 space-y-3">
                    {selectedProject.envVars.length === 0 ? (
                      <p className="text-xs text-[#64748B]">
                        No environment variables configured for this project yet.
                      </p>
                    ) : (
                      <div className="space-y-1.5">
                        {selectedProject.envVars.map((envVar) => {
                          const revealed = Boolean(revealedEnvIds[envVar.id]);
                          const masked = Boolean(envVar.isSecret) && !revealed;
                          return (
                            <div
                              key={envVar.id}
                              className="flex items-center gap-2 rounded border border-[#242A35] bg-[#0B0D11] px-2.5 py-1.5"
                            >
                              <span className="w-44 shrink-0 font-mono text-[11px] font-medium text-[#93C5FD] truncate">
                                {envVar.key}
                              </span>
                              <input
                                type={masked ? 'password' : 'text'}
                                value={envVar.value}
                                onChange={(e) =>
                                  updateProjectMeta(selectedProject.id, {
                                    envVars: selectedProject.envVars.map((v) =>
                                      v.id === envVar.id ? { ...v, value: e.target.value } : v
                                    ),
                                  })
                                }
                                aria-label={`Value for ${envVar.key}`}
                                className="flex-1 min-w-0 bg-transparent text-[11px] font-mono text-[#F1F5F9] focus:outline-none"
                              />
                              {envVar.isSecret && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setRevealedEnvIds((prev) => ({
                                      ...prev,
                                      [envVar.id]: !prev[envVar.id],
                                    }))
                                  }
                                  title={revealed ? 'Hide value' : 'Reveal value'}
                                  className="p-1 text-[#64748B] hover:text-[#F1F5F9] cursor-pointer"
                                >
                                  {revealed ? (
                                    <EyeOff className="w-3.5 h-3.5" />
                                  ) : (
                                    <Eye className="w-3.5 h-3.5" />
                                  )}
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => handleRemoveEnvVar(envVar.id)}
                                title={`Remove ${envVar.key}`}
                                className="p-1 text-[#64748B] hover:text-red-400 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {/* Add ENV Var Form */}
                    <form
                      onSubmit={handleAddEnvVarToSelected}
                      className="flex flex-wrap items-center gap-2 pt-2 border-t border-[#242A35]"
                    >
                      <input
                        type="text"
                        value={envKeyInput}
                        onChange={(e) => setEnvKeyInput(e.target.value.toUpperCase())}
                        placeholder="VARIABLE_KEY"
                        className="w-40 rounded border border-[#242A35] bg-[#0B0D11] px-2.5 py-1.5 text-[11px] font-mono text-[#F1F5F9] placeholder-[#64748B] focus:outline-none focus:border-[#3B82F6]"
                      />
                      <input
                        type={envSecretInput ? 'password' : 'text'}
                        value={envValueInput}
                        onChange={(e) => setEnvValueInput(e.target.value)}
                        placeholder="value"
                        className="flex-1 min-w-[140px] rounded border border-[#242A35] bg-[#0B0D11] px-2.5 py-1.5 text-[11px] font-mono text-[#F1F5F9] placeholder-[#64748B] focus:outline-none focus:border-[#3B82F6]"
                      />
                      <label className="inline-flex items-center gap-1.5 text-[11px] text-[#94A3B8] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={envSecretInput}
                          onChange={(e) => setEnvSecretInput(e.target.checked)}
                          className="accent-[#3B82F6]"
                        />
                        <span>Secret</span>
                      </label>
                      <button
                        type="submit"
                        disabled={!envKeyInput.trim()}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded bg-[#181C24] border border-[#242A35] hover:border-[#3B82F6] disabled:opacity-45 text-[11px] font-medium text-[#F1F5F9] cursor-pointer"
                      >
                        <Plus className="w-3 h-3" />
                        <span>Add ENV</span>
                      </button>
                    </form>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
