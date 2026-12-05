import React, { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Cpu } from 'lucide-react';
import { usePlatform } from '../../store/PlatformContext';
import { GeminiTextModel, TEXT_MODELS } from '../../types';

export interface ModelDisplayMeta {
  id: GeminiTextModel;
  shortName: string;
  aliasLabel: string;
  tier: string;
  latencyProfile: string;
  bestFor: string;
}

const MODEL_ALIASES: Record<GeminiTextModel, { shortName: string; aliasLabel: string }> = {
  'gemini-3.1-flash-lite': {
    shortName: 'Flash-Lite',
    aliasLabel: 'Flash-Lite (3.1)',
  },
  'gemini-4-hydrogen': {
    shortName: 'Flash',
    aliasLabel: 'Flash · Hydrogen',
  },
  'gemini-4-neon': {
    shortName: 'Pro',
    aliasLabel: 'Pro · Neon',
  },
  'gemini-4-carbon': {
    shortName: 'Carbon',
    aliasLabel: 'Carbon · Deep',
  },
};

export const MODEL_OPTIONS: ModelDisplayMeta[] = TEXT_MODELS.map((spec) => ({
  id: spec.id,
  shortName: MODEL_ALIASES[spec.id].shortName,
  aliasLabel: MODEL_ALIASES[spec.id].aliasLabel,
  tier: spec.tier,
  latencyProfile: spec.latencyProfile,
  bestFor: spec.bestFor,
}));

export function getModelShortLabel(modelId: GeminiTextModel): string {
  return MODEL_ALIASES[modelId]?.shortName ?? modelId;
}

interface ModelDropdownProps {
  variant?: 'header' | 'modal';
  value?: GeminiTextModel;
  onChange?: (model: GeminiTextModel) => void;
  align?: 'left' | 'right';
}

export function ModelDropdown({
  variant = 'header',
  value,
  onChange,
  align = 'right',
}: ModelDropdownProps) {
  const { quickAskModel, setQuickAskModel } = usePlatform();
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const selectedModel = value ?? quickAskModel;
  const handleSelect = (model: GeminiTextModel) => {
    if (onChange) {
      onChange(model);
    } else {
      setQuickAskModel(model);
    }
    setOpen(false);
  };

  const activeOption =
    MODEL_OPTIONS.find((m) => m.id === selectedModel) || MODEL_OPTIONS[0];

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  const isHeader = variant === 'header';

  return (
    <div ref={containerRef} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-haspopup="listbox"
        aria-expanded={open}
        title={`Active Gemini model: ${activeOption.aliasLabel} (${activeOption.id})`}
        className={`inline-flex items-center gap-1.5 rounded-md border transition-colors whitespace-nowrap shrink-0 cursor-pointer focus:outline-none focus:border-[#3B82F6] ${
          isHeader
            ? 'h-8 px-2.5 bg-[#181C24] border-[#242A35] hover:border-[#3B82F6]/60 text-xs text-[#E2E8F0]'
            : 'h-7 px-2.5 bg-[#0B0D11] border-[#242A35] hover:border-[#3B82F6]/60 text-xs text-[#E2E8F0]'
        }`}
      >
        <Cpu className="w-3.5 h-3.5 text-[#60A5FA] shrink-0" />
        <span className="font-medium text-[#F1F5F9]">{activeOption.shortName}</span>
        {!isHeader && (
          <span className="hidden sm:inline font-mono text-[11px] text-[#64748B]">
            {activeOption.id}
          </span>
        )}
        <ChevronDown
          className={`w-3.5 h-3.5 text-[#64748B] shrink-0 transition-transform ${
            open ? 'rotate-180 text-[#94A3B8]' : ''
          }`}
        />
      </button>

      {open && (
        <div
          role="listbox"
          aria-label="Select Gemini model"
          className={`absolute top-full mt-1.5 z-50 w-72 rounded-md border border-[#242A35] bg-[#12151B] shadow-2xl overflow-hidden ${
            align === 'right' ? 'right-0' : 'left-0'
          }`}
        >
          <div className="px-3 py-2 border-b border-[#242A35] bg-[#181C24] flex items-center justify-between">
            <span className="text-[11px] font-medium uppercase tracking-wider text-[#94A3B8]">
              Gemini Model
            </span>
            <span className="text-[10px] font-mono text-[#64748B]">
              Quick Actions & Ask
            </span>
          </div>

          <div className="py-1">
            {MODEL_OPTIONS.map((option) => {
              const isSelected = option.id === selectedModel;
              return (
                <button
                  key={option.id}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  onClick={() => handleSelect(option.id)}
                  className={`w-full text-left px-3 py-2 flex items-start justify-between gap-2.5 transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-[#1D283A]/70 text-[#F1F5F9]'
                      : 'hover:bg-[#181C24] text-[#CBD5E1]'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-semibold text-[#F1F5F9] whitespace-nowrap">
                        {option.aliasLabel}
                      </span>
                      <span className="text-[10px] font-mono text-[#64748B] whitespace-nowrap">
                        {option.latencyProfile}
                      </span>
                    </div>
                    <div className="text-[11px] font-mono text-[#94A3B8] truncate mt-0.5">
                      {option.id}
                    </div>
                    <div className="text-[11px] text-[#64748B] leading-snug mt-0.5 line-clamp-1">
                      {option.bestFor}
                    </div>
                  </div>
                  <div className="pt-0.5 w-4 shrink-0 flex justify-end">
                    {isSelected && <Check className="w-3.5 h-3.5 text-[#3B82F6]" />}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
