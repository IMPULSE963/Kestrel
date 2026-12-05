import React, { useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  Clapperboard,
  Code2,
  Copy,
  Film,
  GitBranch,
  Loader2,
  Play,
  Plus,
  Trash2,
  Workflow,
} from 'lucide-react';
import { usePlatform } from '../../store/PlatformContext';
import { GeminiModelId, GeminiTextModel, TEXT_MODELS, WorkflowNode } from '../../types';
import { estimateTokens, TokenSegment } from '../../lib/tokens';
import { ContextTokenBar } from '../shared/ContextTokenBar';
import { VideoAnimatorPanel } from './VideoAnimatorPanel';
import { VideoTimelineEditor } from './VideoTimelineEditor';

export function StudioView() {
  const {
    activeFile,
    files,
    skills,
    mcpServers,
    promptSchema,
    setPromptSchema,
    workflowNodes,
    setWorkflowNodes,
    videoJobs,
    timelineClips,
    tokenBudgetCap,
    setTokenBudgetCap,
    studioTab,
    setStudioTab,
    studioVideoDraft,
    studioHasImage,
    recordTrace,
    pushToast,
  } = usePlatform();

  // Schema Designer state
  const [testingSchema, setTestingSchema] = useState(false);
  const [exportLang, setExportLang] = useState<'typescript' | 'python'>('typescript');
  const [showExportCode, setShowExportCode] = useState(false);
  const [copiedExport, setCopiedExport] = useState(false);

  // Workflow Canvas state
  const [runningWorkflow, setRunningWorkflow] = useState(false);
  const [newNodeLabel, setNewNodeLabel] = useState('');
  const [newNodeDetail, setNewNodeDetail] = useState('');
  const [newNodeKind, setNewNodeKind] = useState<WorkflowNode['kind']>('model');

  const parsedSchemaStatus = useMemo(() => {
    try {
      const obj = JSON.parse(promptSchema.jsonSchemaText);
      if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
        return { valid: false, error: 'Schema must be a JSON object.' };
      }
      return { valid: true, parsed: obj };
    } catch (err) {
      return {
        valid: false,
        error: err instanceof Error ? err.message : 'Invalid JSON syntax.',
      };
    }
  }, [promptSchema.jsonSchemaText]);

  const generatedSdkSnippet = useMemo(() => {
    const schemaCompact = promptSchema.jsonSchemaText.trim();
    if (exportLang === 'python') {
      return `from google import genai

client = genai.Client()

interaction = client.interactions.create(
    model="${promptSchema.model}",
    system_instruction=${JSON.stringify(promptSchema.systemInstruction)},
    input=${JSON.stringify(promptSchema.testInput)},
    response_format=${schemaCompact},
)

print(interaction.output_text)`;
    }
    return `import { GoogleGenAI } from "@google/genai";

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

const interaction = await ai.interactions.create({
  model: "${promptSchema.model}",
  system_instruction: ${JSON.stringify(promptSchema.systemInstruction)},
  input: ${JSON.stringify(promptSchema.testInput)},
  response_format: ${schemaCompact},
});

console.log(interaction.output_text);`;
  }, [exportLang, promptSchema]);

  const handleTestSchema = async () => {
    if (!parsedSchemaStatus.valid || testingSchema) return;
    setTestingSchema(true);
    setPromptSchema((prev) => ({ ...prev, lastError: undefined }));

    try {
      const res = await fetch('/api/schema/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: promptSchema.model,
          systemInstruction: promptSchema.systemInstruction,
          input: promptSchema.testInput,
          jsonSchema: parsedSchemaStatus.parsed,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Schema test failed.');

      setPromptSchema((prev) => ({
        ...prev,
        lastOutputText: data.output,
        lastValidJson: data.validJson,
        lastLatencyMs: data.latencyMs,
        lastTokens: data.totalTokens,
        lastError: undefined,
      }));

      recordTrace({
        pillar: 'studio',
        action: 'Structured JSON Schema Test',
        model: promptSchema.model,
        interactionId: data.interactionId,
        latencyMs: data.latencyMs,
        totalTokens: data.totalTokens,
        status: 'ok',
        requestSummary: promptSchema.testInput.slice(0, 140),
        responseSummary: String(data.output || '').slice(0, 220),
        steps: data.steps,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Schema execution failed.';
      setPromptSchema((prev) => ({ ...prev, lastError: msg }));
      recordTrace({
        pillar: 'studio',
        action: 'Structured JSON Schema Test',
        model: promptSchema.model,
        latencyMs: 0,
        status: 'error',
        requestSummary: promptSchema.testInput.slice(0, 140),
        responseSummary: '',
        error: msg,
      });
    } finally {
      setTestingSchema(false);
    }
  };

  const handleLoadWorkspaceSchema = () => {
    const schemaFile = files.find((f) => f.path.endsWith('.schema.json'));
    if (!schemaFile) {
      pushToast('No *.schema.json file found in Workspace', 'info');
      return;
    }
    setPromptSchema((prev) => ({ ...prev, jsonSchemaText: schemaFile.content }));
    pushToast(`Loaded schema from ${schemaFile.path}`, 'success');
  };

  const moveWorkflowNode = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= workflowNodes.length) return;
    setWorkflowNodes((prev) => {
      const copy = [...prev];
      const [item] = copy.splice(index, 1);
      copy.splice(target, 0, item);
      return copy;
    });
  };

  const handleAddWorkflowNode = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newNodeLabel.trim()) return;
    const node: WorkflowNode = {
      id: `wf-${Date.now()}`,
      kind: newNodeKind,
      label: newNodeLabel.trim(),
      detail: newNodeDetail.trim() || 'Custom orchestration stage.',
      enabled: true,
      model: newNodeKind === 'model' || newNodeKind === 'verify' ? 'gemini-4-hydrogen' : undefined,
      status: 'idle',
    };
    setWorkflowNodes((prev) => [...prev, node]);
    setNewNodeLabel('');
    setNewNodeDetail('');
  };

  const handleRunWorkflow = async () => {
    if (runningWorkflow) return;
    setRunningWorkflow(true);

    // Reset node statuses
    setWorkflowNodes((prev) =>
      prev.map((n) => ({ ...n, status: 'idle', lastOutput: undefined, lastLatencyMs: undefined }))
    );

    let rollingContext = `Source File: ${activeFile.path}\n\`\`\`${activeFile.language}\n${activeFile.content}\n\`\`\``;
    const agentsMd = files.find((f) => f.path === 'AGENTS.md')?.content || '';

    for (const node of workflowNodes) {
      if (!node.enabled) continue;

      setWorkflowNodes((prev) =>
        prev.map((n) => (n.id === node.id ? { ...n, status: 'running' } : n))
      );

      if (node.kind === 'trigger') {
        const summary = `Captured ${activeFile.path} (${activeFile.content.split('\n').length} lines).`;
        setWorkflowNodes((prev) =>
          prev.map((n) =>
            n.id === node.id ? { ...n, status: 'passed', lastOutput: summary, lastLatencyMs: 2 } : n
          )
        );
        continue;
      }

      if (node.kind === 'rules') {
        const enabledNames = skills.filter((s) => s.enabled).map((s) => s.name);
        rollingContext += `\n\nProject Rules (AGENTS.md):\n${agentsMd}\nEnabled Skills: ${enabledNames.join(', ')}`;
        setWorkflowNodes((prev) =>
          prev.map((n) =>
            n.id === node.id
              ? {
                  ...n,
                  status: 'passed',
                  lastOutput: `Injected AGENTS.md + ${enabledNames.length} enabled skills (${enabledNames.join(', ')})`,
                  lastLatencyMs: 3,
                }
              : n
          )
        );
        continue;
      }

      if (node.kind === 'mcp') {
        const activeMcp = mcpServers.filter((m) => m.enabled);
        const desc = activeMcp.map((m) => `${m.name} (${m.tools.join(', ')})`).join('; ');
        rollingContext += `\n\nActive MCP Servers: ${desc || 'None'}`;
        setWorkflowNodes((prev) =>
          prev.map((n) =>
            n.id === node.id
              ? {
                  ...n,
                  status: 'passed',
                  lastOutput: activeMcp.length > 0 ? `Bound ${desc}` : 'No active MCP servers',
                  lastLatencyMs: 4,
                }
              : n
          )
        );
        continue;
      }

      // Live Gemini execution for 'model' and 'verify' stages
      const stepModel = node.model || (node.kind === 'verify' ? 'gemini-3.1-flash-lite' : 'gemini-4-neon');
      try {
        const res = await fetch('/api/quick-action', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'workflow-step',
            model: stepModel,
            code: rollingContext,
            filePath: activeFile.path,
            extraContext: `Workflow Stage "${node.label}": ${node.detail}. Keep output concise, structured, and technical.`,
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Workflow stage failed.');

        rollingContext += `\n\nOutput from "${node.label}":\n${data.text}`;
        setWorkflowNodes((prev) =>
          prev.map((n) =>
            n.id === node.id
              ? {
                  ...n,
                  status: 'passed',
                  lastOutput: data.text,
                  lastLatencyMs: data.latencyMs,
                }
              : n
          )
        );

        recordTrace({
          pillar: 'studio',
          action: `Workflow: ${node.label}`,
          model: stepModel,
          interactionId: data.interactionId,
          latencyMs: data.latencyMs,
          totalTokens: data.totalTokens,
          status: 'ok',
          requestSummary: `${node.label} on ${activeFile.path}`,
          responseSummary: String(data.text || '').slice(0, 220),
          steps: data.steps,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Workflow step failed.';
        setWorkflowNodes((prev) =>
          prev.map((n) =>
            n.id === node.id ? { ...n, status: 'error', lastOutput: msg } : n
          )
        );
        setRunningWorkflow(false);
        return;
      }
    }

    setRunningWorkflow(false);
    pushToast('Workflow pipeline execution completed', 'success');
  };

  const studioTokenTelemetry = useMemo(() => {
    if (studioTab === 'timeline') {
      const keyframeCount = timelineClips.reduce(
        (sum, c) => sum + (c.startFrame ? 1 : 0) + (c.endFrame ? 1 : 0),
        0
      );
      const clipPromptsText = timelineClips
        .map((c) => `${c.title}: ${c.prompt} (${c.cameraMotion}, ${c.durationSec}s)`)
        .join('\n');
      const renderedCount = timelineClips.filter((c) => c.status === 'ready').length;
      const segments: TokenSegment[] = [
        {
          id: 'timeline-keyframes',
          label: 'Keyframe Images',
          tokens: keyframeCount * 258,
          colorClass: 'bg-sky-500',
          dotColorClass: 'bg-sky-400',
          detail: `${keyframeCount} keyframe${keyframeCount === 1 ? '' : 's'} attached`,
        },
        {
          id: 'timeline-prompts',
          label: 'Clip Prompts & Motion',
          tokens: estimateTokens(clipPromptsText),
          colorClass: 'bg-[#3B82F6]',
          dotColorClass: 'bg-[#60A5FA]',
          detail: `${timelineClips.length} timeline clip${timelineClips.length === 1 ? '' : 's'}`,
        },
        {
          id: 'timeline-renders',
          label: 'Rendered Omni Clips',
          tokens: renderedCount * 128,
          colorClass: 'bg-indigo-400',
          dotColorClass: 'bg-indigo-400',
          detail: `${renderedCount} / ${timelineClips.length} clips rendered`,
        },
      ];
      return {
        scopeLabel: 'Studio Timeline Context',
        model: 'gemini-omni-1.2-flash' as GeminiModelId,
        segments,
        rawContext: clipPromptsText,
        lastReportedApiTokens: [...timelineClips]
          .reverse()
          .find((c) => typeof c.totalTokens === 'number')?.totalTokens,
      };
    }

    if (studioTab === 'video') {
      const priorChainText = videoJobs.map((j) => j.prompt).join('\n');
      const imageTokens = studioHasImage ? 258 : 0;
      const segments: TokenSegment[] = [
        {
          id: 'image-frame',
          label: 'Source Image Frame',
          tokens: imageTokens,
          colorClass: 'bg-sky-500',
          dotColorClass: 'bg-sky-400',
          detail: studioHasImage ? 'Uploaded image frame (258 visual tok)' : 'No image uploaded',
        },
        {
          id: 'motion-prompt',
          label: 'Motion & Edit Prompt',
          tokens: estimateTokens(studioVideoDraft),
          colorClass: 'bg-[#3B82F6]',
          dotColorClass: 'bg-[#60A5FA]',
          detail: 'Live animation & follow-up prompt',
        },
        {
          id: 'render-chain',
          label: 'Session Render Chain',
          tokens: estimateTokens(priorChainText),
          colorClass: 'bg-indigo-400',
          dotColorClass: 'bg-indigo-400',
          detail: `${videoJobs.length} video turn${videoJobs.length === 1 ? '' : 's'}`,
        },
      ];
      return {
        scopeLabel: 'Studio Video Context',
        model: 'gemini-omni-1.2-flash' as GeminiModelId,
        segments,
        rawContext: `${studioVideoDraft}\n${priorChainText}`.trim(),
        lastReportedApiTokens: undefined as number | undefined,
      };
    }

    if (studioTab === 'schema') {
      const segments: TokenSegment[] = [
        {
          id: 'sys-inst',
          label: 'System Instruction',
          tokens: estimateTokens(promptSchema.systemInstruction),
          colorClass: 'bg-sky-500',
          dotColorClass: 'bg-sky-400',
          detail: 'Persona & constraints',
        },
        {
          id: 'json-schema',
          label: 'JSON Schema',
          tokens: estimateTokens(promptSchema.jsonSchemaText),
          colorClass: 'bg-[#3B82F6]',
          dotColorClass: 'bg-[#60A5FA]',
          detail: 'response_format grammar',
        },
        {
          id: 'test-input',
          label: 'Test Input',
          tokens: estimateTokens(promptSchema.testInput),
          colorClass: 'bg-indigo-400',
          dotColorClass: 'bg-indigo-400',
          detail: 'Live prompt payload',
        },
      ];
      return {
        scopeLabel: 'Studio Schema Context',
        model: promptSchema.model as GeminiModelId,
        segments,
        rawContext: `${promptSchema.systemInstruction}\n\n${promptSchema.jsonSchemaText}\n\n${promptSchema.testInput}`.trim(),
        lastReportedApiTokens: promptSchema.lastTokens,
      };
    }

    // Workflow pipeline tab
    const agentsMd = files.find((f) => f.path === 'AGENTS.md')?.content || '';
    const enabledNodes = workflowNodes.filter((n) => n.enabled);
    const activeModelStage = enabledNodes.find((n) => n.model)?.model || 'gemini-4-neon';
    const stagesText = enabledNodes.map((n) => `${n.label}: ${n.detail}`).join('\n');
    const rulesEnabled = enabledNodes.some((n) => n.kind === 'rules');
    const triggerEnabled = enabledNodes.some((n) => n.kind === 'trigger');

    const segments: TokenSegment[] = [
      {
        id: 'wf-file',
        label: 'Trigger File',
        tokens: triggerEnabled ? estimateTokens(activeFile.content) : 0,
        colorClass: 'bg-sky-500',
        dotColorClass: 'bg-sky-400',
        detail: triggerEnabled ? activeFile.path : 'Trigger stage disabled',
      },
      {
        id: 'wf-rules',
        label: 'AGENTS.md & Skills',
        tokens: rulesEnabled
          ? estimateTokens(`${agentsMd}\n${skills.filter((s) => s.enabled).map((s) => s.name).join(', ')}`)
          : 0,
        colorClass: 'bg-[#3B82F6]',
        dotColorClass: 'bg-[#60A5FA]',
        detail: rulesEnabled ? `${skills.filter((s) => s.enabled).length} skills injected` : 'Rules stage disabled',
      },
      {
        id: 'wf-stages',
        label: 'Pipeline Instructions',
        tokens: estimateTokens(stagesText),
        colorClass: 'bg-indigo-400',
        dotColorClass: 'bg-indigo-400',
        detail: `${enabledNodes.length} enabled stages`,
      },
    ];

    return {
      scopeLabel: 'Studio Pipeline Context',
      model: activeModelStage as GeminiModelId,
      segments,
      rawContext: `${triggerEnabled ? activeFile.content : ''}\n\n${rulesEnabled ? agentsMd : ''}\n\n${stagesText}`.trim(),
      lastReportedApiTokens: undefined as number | undefined,
    };
  }, [
    studioTab,
    studioVideoDraft,
    studioHasImage,
    videoJobs,
    timelineClips,
    promptSchema,
    files,
    skills,
    activeFile,
    workflowNodes,
  ]);

  return (
    <div className="h-full flex flex-col bg-[#0B0D11] overflow-hidden">
      {/* Persistent Studio Token Counter */}
      <ContextTokenBar
        scopeLabel={studioTokenTelemetry.scopeLabel}
        model={studioTokenTelemetry.model}
        segments={studioTokenTelemetry.segments}
        rawContextForVerify={studioTokenTelemetry.rawContext}
        customBudgetCap={tokenBudgetCap}
        onChangeBudgetCap={setTokenBudgetCap}
        lastReportedApiTokens={studioTokenTelemetry.lastReportedApiTokens}
      />

      {/* Studio Sub-Navigation Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4 px-5 py-2.5 border-b border-[#242A35] bg-[#12151B]">
        <div className="flex items-center gap-1 p-0.5 rounded-md bg-[#0B0D11] border border-[#242A35]">
          <button
            type="button"
            onClick={() => setStudioTab('timeline')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
              studioTab === 'timeline'
                ? 'bg-[#181C24] text-[#F1F5F9]'
                : 'text-[#94A3B8] hover:text-[#F1F5F9]'
            }`}
          >
            <Clapperboard className="w-3.5 h-3.5" />
            <span>Video Timeline</span>
          </button>
          <button
            type="button"
            onClick={() => setStudioTab('video')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
              studioTab === 'video'
                ? 'bg-[#181C24] text-[#F1F5F9]'
                : 'text-[#94A3B8] hover:text-[#F1F5F9]'
            }`}
          >
            <Film className="w-3.5 h-3.5" />
            <span>Image-to-Video</span>
          </button>
          <button
            type="button"
            onClick={() => setStudioTab('schema')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
              studioTab === 'schema'
                ? 'bg-[#181C24] text-[#F1F5F9]'
                : 'text-[#94A3B8] hover:text-[#F1F5F9]'
            }`}
          >
            <Code2 className="w-3.5 h-3.5" />
            <span>Prompt & Schema</span>
          </button>
          <button
            type="button"
            onClick={() => setStudioTab('workflow')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
              studioTab === 'workflow'
                ? 'bg-[#181C24] text-[#F1F5F9]'
                : 'text-[#94A3B8] hover:text-[#F1F5F9]'
            }`}
          >
            <Workflow className="w-3.5 h-3.5" />
            <span>Agent Pipeline</span>
          </button>
        </div>

        <span className="text-xs text-[#64748B] font-mono tabular-nums">
          {studioTab === 'timeline' &&
            `gemini-omni-1.2-flash · ${timelineClips.length} clips · ${timelineClips.reduce(
              (acc, c) => acc + c.durationSec,
              0
            )}s sequence`}
          {studioTab === 'video' && 'gemini-omni-1.2-flash · 16:9 & 9:16'}
          {studioTab === 'schema' && 'Structured response_format · TypeScript & Python export'}
          {studioTab === 'workflow' && `Active input: ${activeFile.path}`}
        </span>
      </div>

      {/* TAB CONTENT */}
      <div className="flex-1 min-h-0 overflow-hidden">
        {studioTab === 'timeline' && <VideoTimelineEditor />}
        {studioTab === 'video' && <VideoAnimatorPanel />}

        {/* TAB 2: PROMPT & JSON SCHEMA DESIGNER */}
        {studioTab === 'schema' && (
          <div className="h-full grid grid-cols-1 lg:grid-cols-2 overflow-hidden">
            {/* Left Authoring Column */}
            <div className="border-r border-[#242A35] overflow-y-auto p-5 space-y-4 bg-[#12151B]">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-[#F1F5F9]">
                    Prompt & JSON Schema Designer
                  </h2>
                  <p className="text-xs text-[#94A3B8] mt-0.5">
                    Validate structured outputs live against Gemini Interactions API.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleLoadWorkspaceSchema}
                  className="px-2.5 py-1.5 rounded-md border border-[#242A35] bg-[#181C24] hover:border-[#333C4B] text-xs text-[#E2E8F0] whitespace-nowrap cursor-pointer"
                >
                  Load Workspace Schema
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label htmlFor="schema-model" className="text-xs font-medium text-[#E2E8F0]">
                    Target Model
                  </label>
                  <select
                    id="schema-model"
                    value={promptSchema.model}
                    onChange={(e) =>
                      setPromptSchema((prev) => ({
                        ...prev,
                        model: e.target.value as GeminiTextModel,
                      }))
                    }
                    className="w-full bg-[#0B0D11] border border-[#242A35] rounded-md px-2.5 py-2 text-xs font-mono text-[#F1F5F9] focus:outline-none focus:border-[#3B82F6]"
                  >
                    {TEXT_MODELS.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.id} ({m.tier})
                      </option>
                    ))}
                  </select>
                </div>
                <div className="flex items-end justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowExportCode((v) => !v)}
                    className="px-3 py-2 rounded-md border border-[#242A35] bg-[#181C24] hover:border-[#333C4B] text-xs text-[#E2E8F0] whitespace-nowrap cursor-pointer"
                  >
                    {showExportCode ? 'Hide SDK Code' : 'Export SDK Code'}
                  </button>
                  <button
                    type="button"
                    disabled={!parsedSchemaStatus.valid || testingSchema}
                    onClick={handleTestSchema}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md bg-[#3B82F6] hover:bg-[#2563EB] disabled:opacity-45 text-xs font-medium text-white whitespace-nowrap cursor-pointer"
                  >
                    {testingSchema ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Play className="w-3.5 h-3.5" />
                    )}
                    <span>{testingSchema ? 'Running...' : 'Run Test'}</span>
                  </button>
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-[#E2E8F0]">System Instruction</label>
                <textarea
                  rows={3}
                  value={promptSchema.systemInstruction}
                  onChange={(e) =>
                    setPromptSchema((prev) => ({ ...prev, systemInstruction: e.target.value }))
                  }
                  className="w-full bg-[#0B0D11] border border-[#242A35] rounded-md px-3 py-2 text-xs text-[#F1F5F9] focus:outline-none focus:border-[#3B82F6] leading-relaxed"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-[#E2E8F0]">Test Input</label>
                <textarea
                  rows={3}
                  value={promptSchema.testInput}
                  onChange={(e) =>
                    setPromptSchema((prev) => ({ ...prev, testInput: e.target.value }))
                  }
                  className="w-full bg-[#0B0D11] border border-[#242A35] rounded-md px-3 py-2 text-xs text-[#F1F5F9] focus:outline-none focus:border-[#3B82F6] leading-relaxed"
                />
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <label className="font-medium text-[#E2E8F0]">JSON Schema (response_format)</label>
                  <span
                    className={`font-mono ${
                      parsedSchemaStatus.valid ? 'text-emerald-400' : 'text-red-400'
                    }`}
                  >
                    {parsedSchemaStatus.valid ? 'Valid JSON Schema' : parsedSchemaStatus.error}
                  </span>
                </div>
                <textarea
                  rows={12}
                  spellCheck={false}
                  value={promptSchema.jsonSchemaText}
                  onChange={(e) =>
                    setPromptSchema((prev) => ({ ...prev, jsonSchemaText: e.target.value }))
                  }
                  className="w-full bg-[#0B0D11] border border-[#242A35] rounded-md px-3 py-2.5 text-xs font-mono text-[#E2E8F0] focus:outline-none focus:border-[#3B82F6] leading-5"
                />
              </div>
            </div>

            {/* Right Output & Code Export Column */}
            <div className="overflow-y-auto p-5 space-y-5 bg-[#0B0D11]">
              {showExportCode && (
                <div className="rounded-md border border-[#242A35] bg-[#12151B] overflow-hidden">
                  <div className="flex items-center justify-between px-3.5 py-2 border-b border-[#242A35] bg-[#181C24]">
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => setExportLang('typescript')}
                        className={`px-2 py-1 rounded text-xs font-mono cursor-pointer ${
                          exportLang === 'typescript'
                            ? 'bg-[#0B0D11] text-[#F1F5F9]'
                            : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                        }`}
                      >
                        @google/genai (TS)
                      </button>
                      <button
                        type="button"
                        onClick={() => setExportLang('python')}
                        className={`px-2 py-1 rounded text-xs font-mono cursor-pointer ${
                          exportLang === 'python'
                            ? 'bg-[#0B0D11] text-[#F1F5F9]'
                            : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                        }`}
                      >
                        google-genai (Py)
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={async () => {
                        await navigator.clipboard.writeText(generatedSdkSnippet);
                        setCopiedExport(true);
                        window.setTimeout(() => setCopiedExport(false), 1500);
                      }}
                      className="inline-flex items-center gap-1 text-xs text-[#94A3B8] hover:text-[#F1F5F9] cursor-pointer"
                    >
                      {copiedExport ? (
                        <Check className="w-3.5 h-3.5 text-emerald-400" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      <span>{copiedExport ? 'Copied' : 'Copy'}</span>
                    </button>
                  </div>
                  <pre className="p-3.5 text-xs font-mono text-[#E2E8F0] overflow-x-auto leading-5">
                    <code>{generatedSdkSnippet}</code>
                  </pre>
                </div>
              )}

              <div className="space-y-2.5">
                <div className="flex items-center justify-between border-b border-[#242A35] pb-2.5">
                  <h3 className="text-sm font-semibold text-[#F1F5F9]">Structured Output</h3>
                  {typeof promptSchema.lastLatencyMs === 'number' && (
                    <span className="text-xs font-mono text-[#94A3B8] tabular-nums">
                      {promptSchema.lastValidJson ? 'Schema valid' : 'Parse error'} ·{' '}
                      {promptSchema.lastLatencyMs}ms
                      {promptSchema.lastTokens ? ` · ${promptSchema.lastTokens} tok` : ''}
                    </span>
                  )}
                </div>

                {promptSchema.lastError && (
                  <div className="rounded-md border border-red-900/60 bg-red-950/30 p-3 text-xs text-red-300">
                    {promptSchema.lastError}
                  </div>
                )}

                {promptSchema.lastOutputText ? (
                  <pre className="rounded-md border border-[#242A35] bg-[#12151B] p-4 text-xs font-mono text-emerald-300 overflow-x-auto leading-6">
                    <code>{promptSchema.lastOutputText}</code>
                  </pre>
                ) : (
                  <div className="rounded-md border border-[#242A35] bg-[#12151B] p-8 text-center">
                    <p className="text-xs text-[#94A3B8]">
                      Click <strong className="text-[#F1F5F9]">Run Test</strong> to validate live
                      structured output from <span className="font-mono">{promptSchema.model}</span>
                      .
                    </p>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* TAB 3: AGENT & TOOL ORCHESTRATION CANVAS */}
        {studioTab === 'workflow' && (
          <div className="h-full grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_360px] overflow-hidden">
            {/* Pipeline Graph Column */}
            <div className="overflow-y-auto p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#242A35] pb-4">
                <div>
                  <h2 className="text-base font-semibold text-[#F1F5F9]">
                    Agent & Tool Orchestration Pipeline
                  </h2>
                  <p className="text-xs text-[#94A3B8] mt-0.5">
                    Compose rules, MCP servers, Gemini reasoning, and low-latency verification
                    stages against <span className="font-mono text-[#E2E8F0]">{activeFile.path}</span>.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={runningWorkflow}
                  onClick={handleRunWorkflow}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-md bg-[#3B82F6] hover:bg-[#2563EB] disabled:opacity-45 text-xs font-medium text-white transition-colors whitespace-nowrap cursor-pointer"
                >
                  {runningWorkflow ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Play className="w-3.5 h-3.5" />
                  )}
                  <span>{runningWorkflow ? 'Executing Pipeline...' : 'Run Pipeline'}</span>
                </button>
              </div>

              <div className="space-y-3 max-w-3xl">
                {workflowNodes.map((node, index) => (
                  <div key={node.id} className="space-y-2">
                    <div
                      className={`rounded-md border p-4 transition-colors ${
                        !node.enabled
                          ? 'border-[#1E2430] bg-[#0F1218] opacity-55'
                          : node.status === 'running'
                          ? 'border-[#3B82F6] bg-[#12151B]'
                          : node.status === 'error'
                          ? 'border-red-800/70 bg-[#12151B]'
                          : 'border-[#242A35] bg-[#12151B]'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="space-y-1 min-w-0">
                          <div className="flex items-center gap-2 text-xs text-[#64748B] font-mono">
                            <span>0{index + 1}</span>
                            <span>·</span>
                            <span>{node.kind}</span>
                            {node.status && node.status !== 'idle' && (
                              <>
                                <span>·</span>
                                <span
                                  className={
                                    node.status === 'passed'
                                      ? 'text-emerald-400'
                                      : node.status === 'error'
                                      ? 'text-red-400'
                                      : 'text-[#60A5FA]'
                                  }
                                >
                                  {node.status}
                                  {typeof node.lastLatencyMs === 'number'
                                    ? ` (${node.lastLatencyMs}ms)`
                                    : ''}
                                </span>
                              </>
                            )}
                          </div>
                          <h3 className="text-sm font-medium text-[#F1F5F9]">{node.label}</h3>
                          <p className="text-xs text-[#94A3B8]">{node.detail}</p>
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          {(node.kind === 'model' || node.kind === 'verify') && (
                            <select
                              value={node.model || 'gemini-4-hydrogen'}
                              onChange={(e) =>
                                setWorkflowNodes((prev) =>
                                  prev.map((n) =>
                                    n.id === node.id
                                      ? { ...n, model: e.target.value as GeminiTextModel }
                                      : n
                                  )
                                )
                              }
                              className="bg-[#0B0D11] border border-[#242A35] rounded px-2 py-1 text-[11px] font-mono text-[#E2E8F0] focus:outline-none focus:border-[#3B82F6]"
                            >
                              {TEXT_MODELS.map((m) => (
                                <option key={m.id} value={m.id}>
                                  {m.id}
                                </option>
                              ))}
                            </select>
                          )}
                          <button
                            type="button"
                            onClick={() => moveWorkflowNode(index, -1)}
                            disabled={index === 0}
                            title="Move up"
                            className="p-1 text-[#64748B] hover:text-[#F1F5F9] disabled:opacity-30 cursor-pointer"
                          >
                            <ArrowUp className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => moveWorkflowNode(index, 1)}
                            disabled={index === workflowNodes.length - 1}
                            title="Move down"
                            className="p-1 text-[#64748B] hover:text-[#F1F5F9] disabled:opacity-30 cursor-pointer"
                          >
                            <ArrowDown className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setWorkflowNodes((prev) =>
                                prev.map((n) =>
                                  n.id === node.id ? { ...n, enabled: !n.enabled } : n
                                )
                              )
                            }
                            className="px-2 py-1 rounded border border-[#242A35] text-[11px] text-[#94A3B8] hover:text-[#F1F5F9] cursor-pointer"
                          >
                            {node.enabled ? 'On' : 'Off'}
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setWorkflowNodes((prev) => prev.filter((n) => n.id !== node.id))
                            }
                            title="Remove stage"
                            className="p-1 text-[#64748B] hover:text-red-400 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      {node.lastOutput && (
                        <div className="mt-3 pt-3 border-t border-[#242A35] text-xs font-mono text-[#CBD5E1] whitespace-pre-wrap max-h-48 overflow-y-auto leading-relaxed">
                          {node.lastOutput}
                        </div>
                      )}
                    </div>

                    {index < workflowNodes.length - 1 && (
                      <div className="flex justify-center">
                        <div className="h-4 w-px bg-[#242A35]" />
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>

            {/* Right Add Stage Rail */}
            <aside className="border-l border-[#242A35] bg-[#12151B] p-5 space-y-5 overflow-y-auto">
              <div>
                <h3 className="text-sm font-semibold text-[#F1F5F9]">Add Pipeline Stage</h3>
                <p className="text-xs text-[#94A3B8] mt-1">
                  Extend the workflow with custom Gemini reasoning or low-latency verification
                  checks.
                </p>
              </div>

              <form onSubmit={handleAddWorkflowNode} className="space-y-3">
                <div className="space-y-1">
                  <label className="text-xs font-medium text-[#E2E8F0]">Stage Type</label>
                  <select
                    value={newNodeKind}
                    onChange={(e) => setNewNodeKind(e.target.value as WorkflowNode['kind'])}
                    className="w-full bg-[#0B0D11] border border-[#242A35] rounded-md px-2.5 py-2 text-xs text-[#F1F5F9] focus:outline-none focus:border-[#3B82F6]"
                  >
                    <option value="model">Model Reasoning Step</option>
                    <option value="verify">Verification Gate</option>
                    <option value="rules">Rules / Context Step</option>
                    <option value="mcp">MCP Tool Binding</option>
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-medium text-[#E2E8F0]">Stage Name</label>
                  <input
                    type="text"
                    value={newNodeLabel}
                    onChange={(e) => setNewNodeLabel(e.target.value)}
                    placeholder="e.g., Security Threat Review"
                    className="w-full bg-[#0B0D11] border border-[#242A35] rounded-md px-2.5 py-2 text-xs text-[#F1F5F9] placeholder-[#64748B] focus:outline-none focus:border-[#3B82F6]"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-medium text-[#E2E8F0]">Instruction</label>
                  <textarea
                    rows={3}
                    value={newNodeDetail}
                    onChange={(e) => setNewNodeDetail(e.target.value)}
                    placeholder="Describe what this stage checks or synthesizes..."
                    className="w-full bg-[#0B0D11] border border-[#242A35] rounded-md px-2.5 py-2 text-xs text-[#F1F5F9] placeholder-[#64748B] focus:outline-none focus:border-[#3B82F6]"
                  />
                </div>

                <button
                  type="submit"
                  className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-md border border-[#242A35] bg-[#181C24] hover:border-[#333C4B] text-xs font-medium text-[#F1F5F9] transition-colors cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add Stage</span>
                </button>
              </form>

              <div className="border-t border-[#242A35] pt-4 space-y-2 text-xs text-[#94A3B8]">
                <div className="flex items-center gap-1.5 font-medium text-[#E2E8F0]">
                  <GitBranch className="w-3.5 h-3.5" />
                  <span>Active Context Summary</span>
                </div>
                <p>Workspace file: {activeFile.path}</p>
                <p>
                  Enabled skills: {skills.filter((s) => s.enabled).length} / {skills.length}
                </p>
                <p>
                  Active MCP servers: {mcpServers.filter((m) => m.enabled).length} /{' '}
                  {mcpServers.length}
                </p>
              </div>
            </aside>
          </div>
        )}
      </div>
    </div>
  );
}
