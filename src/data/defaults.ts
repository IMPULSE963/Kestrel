import {
  AgentSkill,
  ChatThread,
  Checkpoint,
  EvalCase,
  McpServerConfig,
  PromptSchemaDraft,
  RolePreset,
  WorkflowNode,
  WorkspaceFile,
} from '../types';

const nowIso = () => new Date().toISOString();

export const DEFAULT_FILES: WorkspaceFile[] = [
  {
    id: 'file-agents-md',
    path: 'AGENTS.md',
    language: 'markdown',
    updatedAt: nowIso(),
    content: `# Gemini API Guidelines

- Before writing Gemini API code, consult the geminiDocs MCP server (gemini_search_docs / gemini_get_doc) or https://aistudio.google.com/llms.txt.
- Always use the current Google Gen AI SDK (google-genai for Python, @google/genai for TypeScript/JavaScript). Never use legacy SDKs (google-generativeai or @google/generative-ai).
- Use the Interactions API (ai.interactions.create) for new applications unless a specific feature requires generateContent.
- Select models deliberately by workload:
  - gemini-4-carbon: deep reasoning, architecture, root-cause audits
  - gemini-4-neon: complex interactive coding and multi-step workflows
  - gemini-4-hydrogen: general tasks and structured outputs
  - gemini-3.1-flash-lite: ultra-low-latency actions and fast edits
  - gemini-omni-1.2-flash: video generation, animation, and editing
`,
  },
  {
    id: 'file-agent-ts',
    path: 'src/agent.ts',
    language: 'typescript',
    updatedAt: nowIso(),
    content: `import { GoogleGenAI, Type } from '@google/genai';

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

export interface CodeAuditResult {
  summary: string;
  riskLevel: 'low' | 'medium' | 'high';
  findings: string[];
}

export async function runArchitectureReview(sourceCode: string): Promise<CodeAuditResult> {
  const interaction = await ai.interactions.create({
    model: 'gemini-4-carbon',
    system_instruction:
      'You are a principal software architect reviewing code for correctness, security, and modern Gemini SDK compliance.',
    input: \`Review the following TypeScript module:\\n\\n\${sourceCode}\`,
    response_format: {
      type: Type.OBJECT,
      properties: {
        summary: { type: Type.STRING },
        riskLevel: { type: Type.STRING },
        findings: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
        },
      },
      required: ['summary', 'riskLevel', 'findings'],
    },
  });

  const text = interaction.output_text ?? '{}';
  return JSON.parse(text) as CodeAuditResult;
}
`,
  },
  {
    id: 'file-agent-test-ts',
    path: 'src/agent.test.ts',
    language: 'typescript',
    updatedAt: nowIso(),
    content: `import reviewSchema from '../schemas/review.schema.json';
import workspaceConfig from '../workspace.config.json';

describe('src/agent.ts module & contracts', () => {
  it('exports runArchitectureReview function', async () => {
    const agentModule = await import('./agent');
    expect(typeof agentModule.runArchitectureReview).toBe('function');
  });

  it('defines a valid structured output review schema', () => {
    expect(reviewSchema.type).toBe('object');
    expect(reviewSchema.required).toContain('impactSummary');
    expect(reviewSchema.required).toContain('actionItems');
    expect(Object.keys(reviewSchema.properties).length).toBeGreaterThanOrEqual(4);
  });

  it('configures modern @google/genai Interactions runtime', () => {
    expect(workspaceConfig.agent.sdk).toBe('@google/genai');
    expect(workspaceConfig.agent.interaction_mode).toBe('interactions');
    expect(workspaceConfig.agent.skills).toContain('gemini-api-dev');
  });
});
`,
  },
  {
    id: 'file-legacy-sample',
    path: 'src/legacy-migration.ts',
    language: 'typescript',
    updatedAt: nowIso(),
    content: `// Sample legacy module — try "Check Deprecated" or "Fix Bugs" in the toolbar!
import { GoogleGenerativeAI } from '@google/generative-ai';

export async function summarizePullRequest(diffText: string) {
  const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY || '');
  const model = genAI.getGenerativeModel({ model: 'gemini-1.5-pro' });
  const result = await model.generateContent(\`Summarize this diff:\\n\${diffText}\`);
  return result.response.text();
}
`,
  },
  {
    id: 'file-workspace-config',
    path: 'workspace.config.json',
    language: 'json',
    updatedAt: nowIso(),
    content: JSON.stringify(
      {
        workspace: {
          root: '.',
          mode: 'remote',
          sources: [
            {
              type: 'repository',
              source: 'https://github.com/google-gemini/gemini-skills',
              target: '.agents',
            },
          ],
          rules_files: ['AGENTS.md', '.cursorrules', 'CLAUDE.md'],
          ignore_patterns: ['.git', 'node_modules', '.venv', 'dist'],
        },
        agent: {
          api_version: 'v1beta',
          sdk: '@google/genai',
          interaction_mode: 'interactions',
          default_agent: 'antigravity-preview-09-2026',
          skills: [
            'gemini-api-dev',
            'gemini-api-cli',
            'gemini-live-api-dev',
            'gemini-omni-flash-api',
          ],
          mcp_servers: {
            geminiDocs: {
              type: 'http',
              url: 'https://gemini-api-docs-mcp.dev',
              tools: ['gemini_search_docs', 'gemini_get_doc'],
            },
          },
          docs_fallback: 'https://aistudio.google.com/llms.txt',
        },
        execution: {
          sandboxed: true,
          command_timeout_seconds: 120,
          approval_policy: 'auto_approve_reads',
          verification_pipeline: ['lint', 'typecheck', 'test'],
        },
      },
      null,
      2
    ),
  },
  {
    id: 'file-schema-json',
    path: 'schemas/review.schema.json',
    language: 'json',
    updatedAt: nowIso(),
    content: JSON.stringify(
      {
        type: 'object',
        properties: {
          title: { type: 'string', description: 'Short release or review title' },
          category: { type: 'string', description: 'feature, fix, refactor, or security' },
          impactSummary: { type: 'string', description: 'Concise impact overview' },
          actionItems: {
            type: 'array',
            items: { type: 'string' },
            description: 'Concrete follow-up tasks',
          },
        },
        required: ['title', 'category', 'impactSummary', 'actionItems'],
      },
      null,
      2
    ),
  },
];

export const DEFAULT_CHECKPOINTS: Checkpoint[] = [
  {
    id: 'cp-initial',
    shortHash: 'a4f9c2e',
    source: 'system',
    message: 'chore(workspace): initialize Gemini Interactions starter repository',
    timestamp: nowIso(),
    files: Object.fromEntries(DEFAULT_FILES.map((f) => [f.path, f.content])),
  },
];

export const DEFAULT_SKILLS: AgentSkill[] = [
  {
    id: 'gemini-api-dev',
    name: 'gemini-api-dev',
    description:
      'Build applications with the Interactions API and modern google-genai / @google/genai SDKs.',
    enabled: true,
    installCmd: 'npx skills add google-gemini/gemini-skills --skill gemini-api-dev --global',
    covers: [
      'Text generation, multi-turn chat, streaming, structured outputs, function calling',
      'Server-side conversation state via previous_interaction_id',
      'Migrating legacy generateContent and google-generativeai code',
    ],
  },
  {
    id: 'gemini-api-cli',
    name: 'gemini-api-cli',
    description:
      'Run the stateless gemini-api CLI from shell scripts and CI pipelines without adding SDK boilerplate.',
    enabled: true,
    installCmd: 'npx skills add google-gemini/gemini-skills --skill gemini-api-cli --global',
    covers: [
      'Generate media and analyze files directly to disk',
      'Offline flag and JSON Schema inspection (--usage, --schema, --dry-run)',
      'Launch and poll managed agents from scripts',
    ],
  },
  {
    id: 'gemini-live-api-dev',
    name: 'gemini-live-api-dev',
    description:
      'Build low-latency real-time audio and video streaming apps with the Gemini Live API.',
    enabled: false,
    installCmd: 'npx skills add google-gemini/gemini-skills --skill gemini-live-api-dev --global',
    covers: [
      'WebSocket sessions, ephemeral client tokens, and session resumption',
      'Voice activity detection (VAD), barge-in, and async tool execution',
    ],
  },
  {
    id: 'gemini-omni-flash-api',
    name: 'gemini-omni-flash-api',
    description:
      'Generate, animate, edit, and extend video with gemini-omni-1.2-flash using the Interactions API.',
    enabled: true,
    installCmd: 'npx skills add google-gemini/gemini-skills --skill gemini-omni-flash-api --global',
    covers: [
      'Image-to-video animation in 16:9 and 9:16 aspect ratios',
      'Multi-turn video edits and seamless clip extensions',
      'Reference-guided storyboard video workflows',
    ],
  },
];

export const DEFAULT_MCP_SERVERS: McpServerConfig[] = [
  {
    id: 'mcp-gemini-docs',
    name: 'geminiDocs',
    url: 'https://gemini-api-docs-mcp.dev',
    transport: 'http',
    tools: ['gemini_search_docs', 'gemini_get_doc'],
    enabled: true,
  },
];

export const ROLE_PRESETS: RolePreset[] = [
  {
    id: 'interactive-engineer',
    name: 'Interactive Coding Agent',
    defaultModel: 'gemini-4-neon',
    systemInstruction:
      'You are Kestrel, a senior full-stack AI coding agent. Write clean, modular TypeScript and Python using the modern @google/genai Interactions API. Provide complete, runnable code blocks when proposing edits.',
  },
  {
    id: 'principal-architect',
    name: 'Principal Architect (Deep Reasoning)',
    defaultModel: 'gemini-4-carbon',
    systemInstruction:
      'You are a Principal Systems Architect. Perform deep root-cause analysis, evaluate security boundaries, identify race conditions and scaling bottlenecks, and justify architectural trade-offs rigorously.',
  },
  {
    id: 'rapid-pair',
    name: 'Low-Latency Pair Programmer',
    defaultModel: 'gemini-3.1-flash-lite',
    systemInstruction:
      'You are an ultra-fast coding pair programmer. Give concise, high-signal answers, minimal diffs, and immediate syntax or CLI fixes without unnecessary preamble.',
  },
  {
    id: 'sdk-migration',
    name: 'SDK Migration Engineer',
    defaultModel: 'gemini-4-hydrogen',
    systemInstruction:
      'You specialize in migrating legacy google-generativeai / @google/generative-ai and gemini-1.5 codebases to @google/genai with ai.interactions.create and current Gemini 4 / 3.1 / Omni Flash models.',
  },
  {
    id: 'custom',
    name: 'Custom Role Instruction',
    defaultModel: 'gemini-4-hydrogen',
    systemInstruction:
      'You are a helpful engineering specialist tailored to this workspace.',
  },
];

export const DEFAULT_THREADS: ChatThread[] = [
  {
    id: 'thread-default',
    title: 'Workspace Agent Session',
    rolePresetId: 'interactive-engineer',
    customSystemInstruction: ROLE_PRESETS[0].systemInstruction,
    model: 'gemini-4-neon',
    messages: [],
    updatedAt: nowIso(),
  },
];

export const DEFAULT_PROMPT_SCHEMA: PromptSchemaDraft = {
  systemInstruction:
    'Analyze the developer change note and output a strict structured release engineering record matching the JSON Schema.',
  testInput:
    'Migrated the pull request summarizer from @google/generative-ai with gemini-1.5-pro to @google/genai Interactions API using gemini-3.1-flash-lite for sub-second diff explanations and added unit test coverage.',
  model: 'gemini-4-hydrogen',
  jsonSchemaText: JSON.stringify(
    {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Short release note title' },
        category: { type: 'string', description: 'feature, fix, migration, or security' },
        modernSdkCompliant: { type: 'boolean' },
        impactSummary: { type: 'string' },
        recommendedChecks: {
          type: 'array',
          items: { type: 'string' },
        },
      },
      required: [
        'title',
        'category',
        'modernSdkCompliant',
        'impactSummary',
        'recommendedChecks',
      ],
    },
    null,
    2
  ),
};

export const DEFAULT_WORKFLOW_NODES: WorkflowNode[] = [
  {
    id: 'wf-1',
    kind: 'trigger',
    label: 'Workspace File Trigger',
    detail: 'Reads the currently open Workspace file and active git diff context.',
    enabled: true,
    status: 'idle',
  },
  {
    id: 'wf-2',
    kind: 'rules',
    label: 'Inject Project Rules & Skills',
    detail: 'Attaches AGENTS.md guidelines and all enabled Gemini Agent Skills.',
    enabled: true,
    status: 'idle',
  },
  {
    id: 'wf-3',
    kind: 'mcp',
    label: 'Gemini Docs Grounding Check',
    detail: 'Applies geminiDocs MCP SDK constraints (Interactions API, zero legacy imports).',
    enabled: true,
    status: 'idle',
  },
  {
    id: 'wf-4',
    kind: 'model',
    label: 'Reasoning & Code Synthesis',
    detail: 'Analyzes input and synthesizes modern TypeScript implementation.',
    enabled: true,
    model: 'gemini-4-neon',
    status: 'idle',
  },
  {
    id: 'wf-5',
    kind: 'verify',
    label: 'Low-Latency Verification Gate',
    detail: 'Runs fast gemini-3.1-flash-lite audit for deprecated SDKs and edge cases.',
    enabled: true,
    model: 'gemini-3.1-flash-lite',
    status: 'idle',
  },
];

export const DEFAULT_EVAL_CASES: EvalCase[] = [
  {
    id: 'eval-1',
    name: 'Modern Interactions API Migration',
    prompt:
      'Write a concise TypeScript function using @google/genai and ai.interactions.create with gemini-4-hydrogen to classify a support ticket into billing, bug, or feature.',
    model: 'gemini-4-hydrogen',
    requireNoLegacySdk: true,
    requireValidJson: false,
    mustInclude: 'ai.interactions.create, @google/genai',
    rubric:
      'Must import GoogleGenAI from @google/genai, invoke ai.interactions.create with gemini-4-hydrogen, and avoid legacy generateContent or deprecated models.',
  },
  {
    id: 'eval-2',
    name: 'Structured JSON Compliance (Low Latency)',
    prompt:
      'Return ONLY a raw JSON object with keys "status" ("ok"), "sdk" ("@google/genai"), and "models" (array containing "gemini-3.1-flash-lite" and "gemini-4-neon"). Do not wrap in markdown fences.',
    model: 'gemini-3.1-flash-lite',
    requireNoLegacySdk: true,
    requireValidJson: true,
    mustInclude: 'gemini-3.1-flash-lite, gemini-4-neon',
    rubric: 'Response must be strictly valid JSON containing the requested keys and exact model names.',
  },
  {
    id: 'eval-3',
    name: 'Deep Security & Architecture Audit',
    prompt:
      'Explain why GEMINI_API_KEY must stay server-side behind an Express proxy route rather than being imported into a React browser bundle, in 3 concrete bullet points.',
    model: 'gemini-4-carbon',
    requireNoLegacySdk: true,
    requireValidJson: false,
    mustInclude: 'server, proxy',
    rubric:
      'Clearly identifies client bundle exposure risks, quota abuse risks, and server-side proxy mitigation in three clear bullet points.',
  },
];
