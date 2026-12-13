import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  Layers,
  Lock,
  Plus,
  Settings2,
  Zap,
} from 'lucide-react';
import { usePlatform } from '../../store/PlatformContext';
import { PROJECT_ACCENT_STYLES, PROJECT_TEMPLATES } from '../../lib/projects';
import { ProjectsModal } from './ProjectsModal';

const QUICK_TEMPLATE_IDS = new Set([
  'react-vite',
  'node-express',
  'python-service',
  'nextjs-app',
]);

export function ProjectSwitcher() {
  const { projects, activeProject, projectStatsById, switchProject, createProject } =
    usePlatform();

  const [menuOpen, setMenuOpen] = useState(false);
  const [modalMode, setModalMode] = useState<'manage' | 'create' | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [menuOpen]);

  const activeAccent = PROJECT_ACCENT_STYLES[activeProject.accentColor];
  const quickTemplates = PROJECT_TEMPLATES.filter((t) => QUICK_TEMPLATE_IDS.has(t.id));

  const handleQuickLaunchTemplate = (tplId: string) => {
    const tpl = PROJECT_TEMPLATES.find((t) => t.id === tplId);
    if (!tpl) return;
    const existingNames = new Set(projects.map((p) => p.name.toLowerCase()));
    let resolvedName = tpl.defaultNamePrefix;
    let i = 2;
    while (existingNames.has(resolvedName.toLowerCase())) {
      resolvedName = `${tpl.defaultNamePrefix} ${i}`;
      i += 1;
    }
    createProject({
      name: resolvedName,
      description: tpl.subtitle,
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
    setMenuOpen(false);
  };

  return (
    <>
      <div ref={containerRef} className="relative shrink-0">
        <button
          type="button"
          onClick={() => setMenuOpen((v) => !v)}
          aria-expanded={menuOpen}
          title={`Active isolated project: ${activeProject.name} (${activeProject.runtimeLabel})`}
          className="inline-flex items-center gap-2 px-2.5 py-1.5 rounded-md border border-[#242A35] bg-[#181C24] hover:border-[#333C4B] text-xs font-medium text-[#F1F5F9] transition-colors whitespace-nowrap cursor-pointer"
        >
          <span className={`w-2 h-2 rounded-full shrink-0 ${activeAccent.dot}`} />
          <span className="max-w-[140px] truncate">{activeProject.name}</span>
          <span className="hidden md:inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-[#242A35] bg-[#0B0D11] text-[10px] font-mono text-[#94A3B8]">
            <Lock className="w-2.5 h-2.5 text-emerald-400" />
            <span>isolated</span>
          </span>
          <ChevronDown className="w-3 h-3 text-[#64748B] shrink-0" />
        </button>

        {menuOpen && (
          <div className="absolute left-0 top-full mt-2 z-50 w-84 rounded-md border border-[#242A35] bg-[#12151B] shadow-2xl overflow-hidden">
            <div className="px-3.5 py-2 border-b border-[#242A35] bg-[#181C24] flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <Layers className="w-3.5 h-3.5 text-[#60A5FA]" />
                <span className="text-xs font-semibold text-[#F1F5F9]">
                  Isolated Projects ({projects.length})
                </span>
              </div>
              <span className="text-[10px] font-mono text-[#64748B]">
                Separate State &amp; ENV
              </span>
            </div>

            <div className="max-h-56 overflow-y-auto p-1.5 space-y-1">
              {projects.map((proj) => {
                const isSelected = proj.id === activeProject.id;
                const accent = PROJECT_ACCENT_STYLES[proj.accentColor];
                const stats = projectStatsById[proj.id];

                return (
                  <button
                    key={proj.id}
                    type="button"
                    onClick={() => {
                      switchProject(proj.id);
                      setMenuOpen(false);
                    }}
                    className={`w-full text-left px-2.5 py-2 rounded-md border transition-colors cursor-pointer ${
                      isSelected
                        ? 'border-[#3B82F6]/50 bg-[#181C24]'
                        : 'border-transparent hover:bg-[#181C24]/70'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-2 min-w-0">
                        <span className={`w-2 h-2 rounded-full shrink-0 ${accent.dot}`} />
                        <span className="text-xs font-medium text-[#F1F5F9] truncate">
                          {proj.name}
                        </span>
                      </span>
                      {isSelected && <Check className="w-3.5 h-3.5 text-[#60A5FA] shrink-0" />}
                    </div>
                    <div className="mt-1 pl-4 flex items-center justify-between gap-2 text-[10px] font-mono text-[#64748B]">
                      <span className="truncate">{proj.runtimeLabel}</span>
                      <span className="tabular-nums shrink-0">
                        {stats?.fileCount ?? 0} files · {proj.envVars.length} env
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Quick Launch Popular Templates */}
            <div className="px-2.5 py-2 border-t border-[#242A35] bg-[#0B0D11] space-y-1.5">
              <div className="flex items-center justify-between text-[10px] font-mono text-[#64748B]">
                <span className="inline-flex items-center gap-1">
                  <Zap className="w-2.5 h-2.5 text-[#60A5FA]" />
                  <span>QUICK INIT FROM TEMPLATE</span>
                </span>
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                {quickTemplates.map((tpl) => {
                  const accent = PROJECT_ACCENT_STYLES[tpl.defaultAccent];
                  return (
                    <button
                      key={tpl.id}
                      type="button"
                      onClick={() => handleQuickLaunchTemplate(tpl.id)}
                      title={`Instantly create isolated ${tpl.name} environment`}
                      className="flex items-center gap-1.5 px-2 py-1.5 rounded border border-[#242A35] bg-[#12151B] hover:border-[#3B82F6]/60 hover:bg-[#181C24] text-left transition-colors cursor-pointer"
                    >
                      <span
                        className={`px-1 py-0.5 rounded border text-[9px] font-mono font-semibold shrink-0 ${accent.badge}`}
                      >
                        {tpl.shortTag}
                      </span>
                      <span className="text-[11px] font-medium text-[#E2E8F0] truncate">
                        {tpl.name}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="p-2 border-t border-[#242A35] bg-[#0F1218] flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  setModalMode('create');
                }}
                className="flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded bg-[#3B82F6] hover:bg-[#2563EB] text-[11px] font-medium text-white transition-colors cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>All Templates</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  setModalMode('manage');
                }}
                className="flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded border border-[#242A35] bg-[#181C24] hover:border-[#333C4B] text-[11px] font-medium text-[#E2E8F0] transition-colors cursor-pointer"
              >
                <Settings2 className="w-3.5 h-3.5 text-[#94A3B8]" />
                <span>Manage &amp; Env</span>
              </button>
            </div>
          </div>
        )}
      </div>

      {modalMode && (
        <ProjectsModal initialMode={modalMode} onClose={() => setModalMode(null)} />
      )}
    </>
  );
}
