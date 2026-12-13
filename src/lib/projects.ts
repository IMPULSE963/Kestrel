import {
  DEFAULT_CHECKPOINTS,
  DEFAULT_EVAL_CASES,
  DEFAULT_FILES,
  DEFAULT_MCP_SERVERS,
  DEFAULT_PROMPT_SCHEMA,
  DEFAULT_SKILLS,
  DEFAULT_THREADS,
  DEFAULT_WORKFLOW_NODES,
  ROLE_PRESETS,
} from '../data/defaults';
import { DEFAULT_TOKEN_BUDGET_CONFIG } from './tokens';
import {
  Checkpoint,
  GeminiTextModel,
  ProjectAccentColor,
  ProjectEnvVar,
  ProjectEnvironmentSnapshot,
  ProjectEnvironmentStats,
  ProjectMetadata,
  ProjectTemplateId,
  TaskPlan,
  TEXT_MODELS,
  WorkspaceFile,
} from '../types';

export const LEGACY_STORAGE_KEY = 'kestrel_platform_state_v1';
export const PROJECTS_REGISTRY_KEY = 'kestrel_projects_registry_v1';
export const PROJECT_ENV_PREFIX = 'kestrel_project_env_v1_';

export const DEFAULT_STARTER_PROJECT_ID = 'proj-kestrel-starter';

const VALID_TEXT_MODELS = new Set<GeminiTextModel>(TEXT_MODELS.map((m) => m.id));
const DEFAULT_QUICK_ASK_MODEL: GeminiTextModel = 'gemini-3.1-flash-lite';

export interface ProjectsRegistry {
  activeProjectId: string;
  projects: ProjectMetadata[];
}

export type ProjectTemplateCategory = 'frontend' | 'backend' | 'fullstack' | 'ai' | 'minimal';

export interface ProjectTemplateSpec {
  id: Exclude<ProjectTemplateId, 'clone'>;
  name: string;
  shortTag: string;
  category: ProjectTemplateCategory;
  categoryLabel: string;
  subtitle: string;
  runtimeLabel: string;
  defaultNamePrefix: string;
  starterFiles: string[];
  defaultAccent: ProjectAccentColor;
  defaultEnvVars: Array<{ key: string; value: string; isSecret?: boolean }>;
}

export const PROJECT_TEMPLATES: ProjectTemplateSpec[] = [
  {
    id: 'react-vite',
    name: 'React + Vite',
    shortTag: 'JSX',
    category: 'frontend',
    categoryLabel: 'Frontend',
    subtitle: 'TypeScript React 19 SPA with Vite config, Tailwind v4 CSS, and unit tests.',
    runtimeLabel: 'react-19 · vite · ts',
    defaultNamePrefix: 'React App',
    starterFiles: ['package.json', 'index.html', 'src/App.tsx', 'src/App.test.tsx', 'AGENTS.md'],
    defaultAccent: 'cyan',
    defaultEnvVars: [
      { key: 'NODE_ENV', value: 'development' },
      { key: 'VITE_APP_ENV', value: 'isolated' },
      { key: 'KESTREL_ISOLATION', value: 'strict' },
    ],
  },
  {
    id: 'node-express',
    name: 'Node.js + Express',
    shortTag: 'NODE',
    category: 'backend',
    categoryLabel: 'Backend API',
    subtitle: 'TypeScript Express REST API server with health routes, tests, and Gemini proxy.',
    runtimeLabel: 'node-22 · express · ts',
    defaultNamePrefix: 'Node API',
    starterFiles: ['package.json', 'src/server.ts', 'src/health.test.ts', '.env.example', 'AGENTS.md'],
    defaultAccent: 'amber',
    defaultEnvVars: [
      { key: 'NODE_ENV', value: 'development' },
      { key: 'PORT', value: '3000' },
      { key: 'API_ISOLATION', value: 'strict' },
    ],
  },
  {
    id: 'python-service',
    name: 'Python FastAPI',
    shortTag: 'PY',
    category: 'ai',
    categoryLabel: 'Python / AI',
    subtitle: 'Python 3.12 FastAPI + google-genai microservice with Pydantic models and pytest.',
    runtimeLabel: 'python-3.12 · fastapi · google-genai',
    defaultNamePrefix: 'Python Service',
    starterFiles: ['pyproject.toml', 'src/main.py', 'tests/test_service.py', 'AGENTS.md'],
    defaultAccent: 'emerald',
    defaultEnvVars: [
      { key: 'PYTHON_ENV', value: 'development' },
      { key: 'PYTHONDONTWRITEBYTECODE', value: '1' },
      { key: 'PORT', value: '8000' },
    ],
  },
  {
    id: 'nextjs-app',
    name: 'Next.js App Router',
    shortTag: 'NEXT',
    category: 'fullstack',
    categoryLabel: 'Full-Stack',
    subtitle: 'Next.js 15 TypeScript App Router with API route handlers and page test suite.',
    runtimeLabel: 'nextjs-15 · react · ts',
    defaultNamePrefix: 'Next.js App',
    starterFiles: ['package.json', 'app/page.tsx', 'app/api/health/route.ts', 'app/page.test.tsx', 'AGENTS.md'],
    defaultAccent: 'violet',
    defaultEnvVars: [
      { key: 'NODE_ENV', value: 'development' },
      { key: 'NEXT_TELEMETRY_DISABLED', value: '1' },
      { key: 'KESTREL_ISOLATION', value: 'strict' },
    ],
  },
  {
    id: 'gemini-agent',
    name: 'Gemini Agent SDK',
    shortTag: 'AI',
    category: 'ai',
    categoryLabel: 'AI Agent',
    subtitle: '@google/genai Interactions API starter with structured JSON schema and tests.',
    runtimeLabel: 'node-22 · @google/genai',
    defaultNamePrefix: 'Gemini Agent',
    starterFiles: ['src/agent.ts', 'src/agent.test.ts', 'schemas/review.schema.json', 'workspace.config.json'],
    defaultAccent: 'blue',
    defaultEnvVars: [
      { key: 'NODE_ENV', value: 'development' },
      { key: 'KESTREL_ISOLATION', value: 'strict' },
      { key: 'GEMINI_MODEL', value: 'gemini-4-neon' },
    ],
  },
  {
    id: 'blank',
    name: 'Blank Sandbox',
    shortTag: 'EMPTY',
    category: 'minimal',
    categoryLabel: 'Minimal',
    subtitle: 'Clean empty sandbox with minimal entrypoint and fresh isolated Git history.',
    runtimeLabel: 'sandbox-isolated',
    defaultNamePrefix: 'Sandbox',
    starterFiles: ['README.md', 'src/index.ts', 'AGENTS.md'],
    defaultAccent: 'blue',
    defaultEnvVars: [
      { key: 'SANDBOX_MODE', value: 'isolated' },
    ],
  },
];

export const PROJECT_ACCENT_STYLES: Record<
  ProjectAccentColor,
  { dot: string; badge: string; border: string; text: string }
> = {
  blue: {
    dot: 'bg-[#3B82F6]',
    badge: 'bg-[#3B82F6]/15 border-[#3B82F6]/50 text-[#93C5FD]',
    border: 'border-[#3B82F6]/60',
    text: 'text-[#60A5FA]',
  },
  emerald: {
    dot: 'bg-emerald-400',
    badge: 'bg-emerald-950/40 border-emerald-700/50 text-emerald-300',
    border: 'border-emerald-600/60',
    text: 'text-emerald-400',
  },
  amber: {
    dot: 'bg-amber-400',
    badge: 'bg-amber-950/40 border-amber-700/50 text-amber-300',
    border: 'border-amber-600/60',
    text: 'text-amber-400',
  },
  violet: {
    dot: 'bg-violet-400',
    badge: 'bg-violet-950/40 border-violet-700/50 text-violet-300',
    border: 'border-violet-600/60',
    text: 'text-violet-400',
  },
  cyan: {
    dot: 'bg-cyan-400',
    badge: 'bg-cyan-950/40 border-cyan-700/50 text-cyan-300',
    border: 'border-cyan-600/60',
    text: 'text-cyan-400',
  },
};

export function getProjectEnvStorageKey(projectId: string): string {
  return `${PROJECT_ENV_PREFIX}${projectId}`;
}

export function createDefaultStarterTaskPlan(): TaskPlan {
  const now = new Date().toISOString();
  return {
    goal: 'Audit workspace for legacy Gemini SDK patterns and verify structured review schema',
    updatedAt: now,
    steps: [
      {
        id: 'step-starter-1',
        title: 'Audit legacy migration file',
        detail: 'Inspect src/legacy-migration.ts for deprecated SDK imports and gemini-1.5 usage.',
        targetFile: 'src/legacy-migration.ts',
        status: 'pending',
        updatedAt: now,
      },
      {
        id: 'step-starter-2',
        title: 'Refactor to Interactions API',
        detail: 'Migrate legacy calls to @google/genai ai.interactions.create using Gemini 4 models.',
        targetFile: 'src/agent.ts',
        status: 'pending',
        updatedAt: now,
      },
      {
        id: 'step-starter-3',
        title: 'Verify structured output schema',
        detail: 'Confirm schemas/review.schema.json covers all required review fields.',
        targetFile: 'schemas/review.schema.json',
        status: 'pending',
        updatedAt: now,
      },
    ],
  };
}

function makeEnvVars(
  items: Array<{ key: string; value: string; isSecret?: boolean }>
): ProjectEnvVar[] {
  return items.map((item, idx) => ({
    id: `env-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
    key: item.key,
    value: item.value,
    isSecret: item.isSecret,
  }));
}

export function createStarterProjectMetadata(): ProjectMetadata {
  const now = new Date().toISOString();
  const tpl = PROJECT_TEMPLATES.find((t) => t.id === 'gemini-agent') || PROJECT_TEMPLATES[0];
  return {
    id: DEFAULT_STARTER_PROJECT_ID,
    name: 'Kestrel Starter',
    description: 'Default isolated TypeScript @google/genai agent workspace.',
    template: 'gemini-agent',
    runtimeLabel: tpl.runtimeLabel,
    accentColor: 'blue',
    envVars: makeEnvVars(tpl.defaultEnvVars),
    collabRoomId: 'main',
    createdAt: now,
    updatedAt: now,
  };
}

export function buildProjectEnvironmentFromTemplate(
  template: Exclude<ProjectTemplateId, 'clone'>,
  projectName: string,
  projectId: string
): ProjectEnvironmentSnapshot {
  const now = new Date().toISOString();
  const slug =
    projectName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'sandbox';

  if (template === 'react-vite') {
    const files: WorkspaceFile[] = [
      {
        id: `${projectId}-agents-md`,
        path: 'AGENTS.md',
        language: 'markdown',
        updatedAt: now,
        content: `# ${projectName} — React + Vite Guidelines\n\n- Keep components modular, functional, and strongly typed with TypeScript.\n- Style exclusively with Tailwind CSS utility classes.\n- Route AI or secret calls through backend /api/* endpoints.\n`,
      },
      {
        id: `${projectId}-app-tsx`,
        path: 'src/App.tsx',
        language: 'typescript',
        updatedAt: now,
        content: `import React, { useState } from 'react';\n\nexport function App() {\n  const [count, setCount] = useState(0);\n\n  return (\n    <main className="min-h-screen bg-[#0B0D11] text-[#F1F5F9] flex items-center justify-center p-6">\n      <div className="rounded-lg border border-[#242A35] bg-[#12151B] p-6 max-w-md w-full space-y-4">\n        <h1 className="text-lg font-semibold">${projectName}</h1>\n        <p className="text-xs text-[#94A3B8]">\n          Isolated React 19 + Vite workspace environment.\n        </p>\n        <button\n          type="button"\n          onClick={() => setCount((c) => c + 1)}\n          className="px-3 py-1.5 rounded-md bg-[#3B82F6] hover:bg-[#2563EB] text-xs font-medium text-white"\n        >\n          Counter: {count}\n        </button>\n      </div>\n    </main>\n  );\n}\n\nexport default App;\n`,
      },
      {
        id: `${projectId}-app-test-tsx`,
        path: 'src/App.test.tsx',
        language: 'typescript',
        updatedAt: now,
        content: `import pkg from '../package.json';\n\ndescribe('${projectName} React environment', () => {\n  it('configures React 19 + Vite scripts', () => {\n    expect(pkg.name).toBe('${slug}');\n    expect(pkg.scripts.dev).toBe('vite');\n    expect(pkg.dependencies.react).toBeDefined();\n  });\n});\n`,
      },
      {
        id: `${projectId}-index-html`,
        path: 'index.html',
        language: 'text',
        updatedAt: now,
        content: `<!doctype html>\n<html lang="en">\n  <head>\n    <meta charset="UTF-8" />\n    <meta name="viewport" content="width=device-width, initial-scale=1.0" />\n    <title>${projectName}</title>\n  </head>\n  <body>\n    <div id="root"></div>\n    <script type="module" src="/src/main.tsx"></script>\n  </body>\n</html>\n`,
      },
      {
        id: `${projectId}-pkg-json`,
        path: 'package.json',
        language: 'json',
        updatedAt: now,
        content: JSON.stringify(
          {
            name: slug,
            private: true,
            version: '0.1.0',
            type: 'module',
            scripts: {
              dev: 'vite',
              build: 'vite build',
              test: 'vitest run',
            },
            dependencies: {
              react: '^19.0.0',
              'react-dom': '^19.0.0',
            },
            devDependencies: {
              typescript: '^5.7.0',
              vite: '^6.0.0',
            },
          },
          null,
          2
        ),
      },
    ];

    const threadId = `thread-${projectId}-1`;
    return {
      files,
      activeFileId: files[1].id,
      checkpoints: [
        {
          id: `cp-${projectId}-init`,
          shortHash: 'rct1901',
          source: 'system',
          message: `chore(${slug}): initialize isolated React + Vite starter`,
          timestamp: now,
          files: Object.fromEntries(files.map((f) => [f.path, f.content])),
        },
      ],
      skills: DEFAULT_SKILLS.map((s) => ({ ...s })),
      mcpServers: DEFAULT_MCP_SERVERS.map((m) => ({ ...m })),
      threads: [
        {
          id: threadId,
          title: `${projectName} · Frontend Agent`,
          rolePresetId: ROLE_PRESETS[0].id,
          customSystemInstruction: `${ROLE_PRESETS[0].systemInstruction} Focus on React 19, Vite, and Tailwind CSS.`,
          model: 'gemini-4-neon',
          messages: [],
          updatedAt: now,
        },
      ],
      activeThreadId: threadId,
      promptSchema: { ...DEFAULT_PROMPT_SCHEMA },
      workflowNodes: DEFAULT_WORKFLOW_NODES.map((n) => ({ ...n })),
      arenaRuns: [],
      evalCases: [],
      traces: [],
      agentExecutionTurns: [],
      quickAskModel: DEFAULT_QUICK_ASK_MODEL,
      taskPlan: {
        goal: `Build UI components and unit tests for ${projectName}`,
        updatedAt: now,
        steps: [
          {
            id: `${projectId}-step-1`,
            title: 'Design primary UI view',
            detail: 'Build interactive view components inside src/App.tsx.',
            targetFile: 'src/App.tsx',
            status: 'pending',
            updatedAt: now,
          },
          {
            id: `${projectId}-step-2`,
            title: 'Verify component tests',
            detail: 'Expand assertions in src/App.test.tsx.',
            targetFile: 'src/App.test.tsx',
            status: 'pending',
            updatedAt: now,
          },
        ],
      },
      tokenBudgetConfig: structuredClone(DEFAULT_TOKEN_BUDGET_CONFIG),
      linkedDriveFiles: {},
      mountedDriveDirectories: [],
      lastDriveAutoSync: null,
    };
  }

  if (template === 'node-express') {
    const files: WorkspaceFile[] = [
      {
        id: `${projectId}-agents-md`,
        path: 'AGENTS.md',
        language: 'markdown',
        updatedAt: now,
        content: `# ${projectName} — Node.js + Express Guidelines\n\n- Keep GEMINI_API_KEY strictly server-side in process.env.\n- Use @google/genai Interactions API for backend AI endpoints.\n- Validate all incoming payloads before processing.\n`,
      },
      {
        id: `${projectId}-server-ts`,
        path: 'src/server.ts',
        language: 'typescript',
        updatedAt: now,
        content: `import express from 'express';\nimport { GoogleGenAI } from '@google/genai';\n\nconst app = express();\napp.use(express.json());\n\nconst ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });\n\napp.get('/api/health', (_req, res) => {\n  res.json({ status: 'ok', service: '${slug}', runtime: 'node-22' });\n});\n\napp.post('/api/analyze', async (req, res) => {\n  const { input } = req.body as { input?: string };\n  if (!input?.trim()) {\n    return res.status(400).json({ error: 'Missing input payload' });\n  }\n  const interaction = await ai.interactions.create({\n    model: 'gemini-3.1-flash-lite',\n    input,\n  });\n  res.json({ output: interaction.output_text ?? '' });\n});\n\nconst port = Number(process.env.PORT || 3000);\napp.listen(port, () => console.log(\`${slug} listening on :\${port}\`));\n`,
      },
      {
        id: `${projectId}-health-test-ts`,
        path: 'src/health.test.ts',
        language: 'typescript',
        updatedAt: now,
        content: `import pkg from '../package.json';\n\ndescribe('${projectName} API service', () => {\n  it('declares @google/genai and express runtime dependencies', () => {\n    expect(pkg.dependencies.express).toBeDefined();\n    expect(pkg.dependencies['@google/genai']).toBeDefined();\n    expect(pkg.scripts.start).toBe('node dist/server.js');\n  });\n});\n`,
      },
      {
        id: `${projectId}-env-example`,
        path: '.env.example',
        language: 'text',
        updatedAt: now,
        content: `PORT=3000\nNODE_ENV=development\nGEMINI_API_KEY=\n`,
      },
      {
        id: `${projectId}-pkg-json`,
        path: 'package.json',
        language: 'json',
        updatedAt: now,
        content: JSON.stringify(
          {
            name: slug,
            version: '0.1.0',
            type: 'module',
            scripts: {
              dev: 'tsx watch src/server.ts',
              build: 'tsc',
              start: 'node dist/server.js',
              test: 'vitest run',
            },
            dependencies: {
              '@google/genai': '^1.0.0',
              express: '^5.0.0',
            },
            devDependencies: {
              '@types/express': '^5.0.0',
              tsx: '^4.19.0',
              typescript: '^5.7.0',
            },
          },
          null,
          2
        ),
      },
    ];

    const threadId = `thread-${projectId}-1`;
    return {
      files,
      activeFileId: files[1].id,
      checkpoints: [
        {
          id: `cp-${projectId}-init`,
          shortHash: 'nod2201',
          source: 'system',
          message: `chore(${slug}): initialize isolated Node.js + Express API`,
          timestamp: now,
          files: Object.fromEntries(files.map((f) => [f.path, f.content])),
        },
      ],
      skills: DEFAULT_SKILLS.map((s) => ({ ...s })),
      mcpServers: DEFAULT_MCP_SERVERS.map((m) => ({ ...m })),
      threads: [
        {
          id: threadId,
          title: `${projectName} · Backend Agent`,
          rolePresetId: ROLE_PRESETS[0].id,
          customSystemInstruction: `${ROLE_PRESETS[0].systemInstruction} Focus on Node.js 22, Express routes, and server security.`,
          model: 'gemini-4-neon',
          messages: [],
          updatedAt: now,
        },
      ],
      activeThreadId: threadId,
      promptSchema: { ...DEFAULT_PROMPT_SCHEMA },
      workflowNodes: DEFAULT_WORKFLOW_NODES.map((n) => ({ ...n })),
      arenaRuns: [],
      evalCases: [],
      traces: [],
      agentExecutionTurns: [],
      quickAskModel: DEFAULT_QUICK_ASK_MODEL,
      taskPlan: {
        goal: `Build and harden ${projectName} Express API routes`,
        updatedAt: now,
        steps: [
          {
            id: `${projectId}-step-1`,
            title: 'Implement REST endpoints',
            detail: 'Review route validation and error handling in src/server.ts.',
            targetFile: 'src/server.ts',
            status: 'pending',
            updatedAt: now,
          },
          {
            id: `${projectId}-step-2`,
            title: 'Verify service contract tests',
            detail: 'Add endpoint test coverage in src/health.test.ts.',
            targetFile: 'src/health.test.ts',
            status: 'pending',
            updatedAt: now,
          },
        ],
      },
      tokenBudgetConfig: structuredClone(DEFAULT_TOKEN_BUDGET_CONFIG),
      linkedDriveFiles: {},
      mountedDriveDirectories: [],
      lastDriveAutoSync: null,
    };
  }

  if (template === 'nextjs-app') {
    const files: WorkspaceFile[] = [
      {
        id: `${projectId}-agents-md`,
        path: 'AGENTS.md',
        language: 'markdown',
        updatedAt: now,
        content: `# ${projectName} — Next.js App Router Guidelines\n\n- Use Server Components by default; add 'use client' only for interactive components.\n- Keep Gemini SDK calls inside Route Handlers (app/api/*) or Server Actions.\n`,
      },
      {
        id: `${projectId}-page-tsx`,
        path: 'app/page.tsx',
        language: 'typescript',
        updatedAt: now,
        content: `import React from 'react';\n\nexport default function HomePage() {\n  return (\n    <main className="min-h-screen bg-[#0B0D11] text-[#F1F5F9] p-8">\n      <section className="max-w-3xl mx-auto rounded-lg border border-[#242A35] bg-[#12151B] p-6 space-y-3">\n        <span className="text-xs font-mono text-[#60A5FA]">NEXT.JS 15 · ISOLATED SANDBOX</span>\n        <h1 className="text-xl font-semibold">${projectName}</h1>\n        <p className="text-sm text-[#94A3B8]">\n          App Router workspace with isolated ENV variables, API routes, and agent memory.\n        </p>\n      </section>\n    </main>\n  );\n}\n`,
      },
      {
        id: `${projectId}-route-ts`,
        path: 'app/api/health/route.ts',
        language: 'typescript',
        updatedAt: now,
        content: `import { NextResponse } from 'next/server';\n\nexport async function GET() {\n  return NextResponse.json({\n    ok: true,\n    project: '${slug}',\n    runtime: 'nextjs-15',\n  });\n}\n`,
      },
      {
        id: `${projectId}-page-test-tsx`,
        path: 'app/page.test.tsx',
        language: 'typescript',
        updatedAt: now,
        content: `import pkg from '../package.json';\n\ndescribe('${projectName} Next.js App Router', () => {\n  it('configures Next.js 15 runtime scripts', () => {\n    expect(pkg.dependencies.next).toBeDefined();\n    expect(pkg.scripts.build).toBe('next build');\n  });\n});\n`,
      },
      {
        id: `${projectId}-pkg-json`,
        path: 'package.json',
        language: 'json',
        updatedAt: now,
        content: JSON.stringify(
          {
            name: slug,
            version: '0.1.0',
            private: true,
            scripts: {
              dev: 'next dev --port 3000',
              build: 'next build',
              start: 'next start',
            },
            dependencies: {
              '@google/genai': '^1.0.0',
              next: '^15.1.0',
              react: '^19.0.0',
              'react-dom': '^19.0.0',
            },
            devDependencies: {
              typescript: '^5.7.0',
            },
          },
          null,
          2
        ),
      },
    ];

    const threadId = `thread-${projectId}-1`;
    return {
      files,
      activeFileId: files[1].id,
      checkpoints: [
        {
          id: `cp-${projectId}-init`,
          shortHash: 'nxt1501',
          source: 'system',
          message: `chore(${slug}): initialize isolated Next.js App Router workspace`,
          timestamp: now,
          files: Object.fromEntries(files.map((f) => [f.path, f.content])),
        },
      ],
      skills: DEFAULT_SKILLS.map((s) => ({ ...s })),
      mcpServers: DEFAULT_MCP_SERVERS.map((m) => ({ ...m })),
      threads: [
        {
          id: threadId,
          title: `${projectName} · Next.js Agent`,
          rolePresetId: ROLE_PRESETS[0].id,
          customSystemInstruction: `${ROLE_PRESETS[0].systemInstruction} Focus on Next.js 15 App Router, Server Actions, and Route Handlers.`,
          model: 'gemini-4-neon',
          messages: [],
          updatedAt: now,
        },
      ],
      activeThreadId: threadId,
      promptSchema: { ...DEFAULT_PROMPT_SCHEMA },
      workflowNodes: DEFAULT_WORKFLOW_NODES.map((n) => ({ ...n })),
      arenaRuns: [],
      evalCases: [],
      traces: [],
      agentExecutionTurns: [],
      quickAskModel: DEFAULT_QUICK_ASK_MODEL,
      taskPlan: {
        goal: `Build Next.js App Router pages & API endpoints for ${projectName}`,
        updatedAt: now,
        steps: [
          {
            id: `${projectId}-step-1`,
            title: 'Build App Router landing page',
            detail: 'Customize UI and layout inside app/page.tsx.',
            targetFile: 'app/page.tsx',
            status: 'pending',
            updatedAt: now,
          },
          {
            id: `${projectId}-step-2`,
            title: 'Configure health & AI route handlers',
            detail: 'Extend app/api/health/route.ts with endpoint checks.',
            targetFile: 'app/api/health/route.ts',
            status: 'pending',
            updatedAt: now,
          },
        ],
      },
      tokenBudgetConfig: structuredClone(DEFAULT_TOKEN_BUDGET_CONFIG),
      linkedDriveFiles: {},
      mountedDriveDirectories: [],
      lastDriveAutoSync: null,
    };
  }

  if (template === 'gemini-agent') {
    const files: WorkspaceFile[] = DEFAULT_FILES.map((f) => ({
      ...f,
      id: `${projectId}-${f.id}`,
      updatedAt: now,
    }));
    return {
      files,
      activeFileId: files[1]?.id || files[0].id,
      checkpoints: [
        {
          id: `cp-${projectId}-init`,
          shortHash: 'a4f9c2e',
          source: 'system',
          message: `chore(${slug}): initialize isolated TypeScript agent workspace`,
          timestamp: now,
          files: Object.fromEntries(files.map((f) => [f.path, f.content])),
        },
      ],
      skills: DEFAULT_SKILLS.map((s) => ({ ...s })),
      mcpServers: DEFAULT_MCP_SERVERS.map((m) => ({ ...m })),
      threads: [
        {
          ...DEFAULT_THREADS[0],
          id: `thread-${projectId}-1`,
          title: `${projectName} · Agent`,
          messages: [],
          updatedAt: now,
        },
      ],
      activeThreadId: `thread-${projectId}-1`,
      promptSchema: { ...DEFAULT_PROMPT_SCHEMA },
      workflowNodes: DEFAULT_WORKFLOW_NODES.map((n) => ({ ...n })),
      arenaRuns: [],
      evalCases: DEFAULT_EVAL_CASES.map((e) => ({ ...e })),
      traces: [],
      agentExecutionTurns: [],
      quickAskModel: DEFAULT_QUICK_ASK_MODEL,
      taskPlan: createDefaultStarterTaskPlan(),
      tokenBudgetConfig: structuredClone(DEFAULT_TOKEN_BUDGET_CONFIG),
      linkedDriveFiles: {},
      mountedDriveDirectories: [],
      lastDriveAutoSync: null,
    };
  }

  if (template === 'python-service') {
    const files: WorkspaceFile[] = [
      {
        id: `${projectId}-agents-md`,
        path: 'AGENTS.md',
        language: 'markdown',
        updatedAt: now,
        content: `# ${projectName} — Python FastAPI Guidelines\n\n- Always use the official google-genai Python SDK (from google import genai).\n- Never use legacy google-generativeai.\n- Keep API keys strictly in server environment variables.\n`,
      },
      {
        id: `${projectId}-main-py`,
        path: 'src/main.py',
        language: 'python',
        updatedAt: now,
        content: `import os\nfrom fastapi import FastAPI\nfrom google import genai\nfrom pydantic import BaseModel\n\napp = FastAPI(title="${projectName}")\n\n\nclass ServiceAnalysis(BaseModel):\n    summary: str\n    confidence: float\n    recommendations: list[str]\n\n\n@app.get("/health")\ndef health():\n    return {"status": "ok", "service": "${slug}"}\n\n\ndef analyze_payload(payload: str) -> ServiceAnalysis:\n    client = genai.Client(api_key=os.environ.get("GEMINI_API_KEY", ""))\n    interaction = client.interactions.create(\n        model="gemini-4-hydrogen",\n        input=f"Analyze this service payload:\\n\\n{payload}",\n    )\n    return ServiceAnalysis(\n        summary=interaction.output_text or "",\n        confidence=0.95,\n        recommendations=[],\n    )\n`,
      },
      {
        id: `${projectId}-test-py`,
        path: 'tests/test_service.py',
        language: 'python',
        updatedAt: now,
        content: `def test_service_environment_isolation():\n    service_name = "${slug}"\n    assert len(service_name) > 0\n`,
      },
      {
        id: `${projectId}-pyproject`,
        path: 'pyproject.toml',
        language: 'text',
        updatedAt: now,
        content: `[project]\nname = "${slug}"\nversion = "0.1.0"\ndependencies = [\n  "fastapi>=0.115.0",\n  "google-genai>=1.0.0",\n  "pydantic>=2.0.0",\n]\n`,
      },
    ];

    const cp: Checkpoint = {
      id: `cp-${projectId}-init`,
      shortHash: 'py01a7b',
      source: 'system',
      message: `chore(${slug}): initialize isolated Python FastAPI + google-genai environment`,
      timestamp: now,
      files: Object.fromEntries(files.map((f) => [f.path, f.content])),
    };

    const threadId = `thread-${projectId}-1`;
    return {
      files,
      activeFileId: files[1].id,
      checkpoints: [cp],
      skills: DEFAULT_SKILLS.map((s) => ({ ...s })),
      mcpServers: DEFAULT_MCP_SERVERS.map((m) => ({ ...m })),
      threads: [
        {
          id: threadId,
          title: `${projectName} · Python Agent`,
          rolePresetId: ROLE_PRESETS[0].id,
          customSystemInstruction: `${ROLE_PRESETS[0].systemInstruction} Focus on Python 3.12, FastAPI, and google-genai SDK.`,
          model: 'gemini-4-neon',
          messages: [],
          updatedAt: now,
        },
      ],
      activeThreadId: threadId,
      promptSchema: { ...DEFAULT_PROMPT_SCHEMA },
      workflowNodes: DEFAULT_WORKFLOW_NODES.map((n) => ({ ...n })),
      arenaRuns: [],
      evalCases: [],
      traces: [],
      agentExecutionTurns: [],
      quickAskModel: DEFAULT_QUICK_ASK_MODEL,
      taskPlan: {
        goal: `Build and verify ${projectName} isolated Python microservice`,
        updatedAt: now,
        steps: [
          {
            id: `${projectId}-step-1`,
            title: 'Implement core FastAPI handler',
            detail: 'Review src/main.py and refine ServiceAnalysis schema.',
            targetFile: 'src/main.py',
            status: 'pending',
            updatedAt: now,
          },
          {
            id: `${projectId}-step-2`,
            title: 'Expand pytest coverage',
            detail: 'Add unit assertions in tests/test_service.py.',
            targetFile: 'tests/test_service.py',
            status: 'pending',
            updatedAt: now,
          },
        ],
      },
      tokenBudgetConfig: structuredClone(DEFAULT_TOKEN_BUDGET_CONFIG),
      linkedDriveFiles: {},
      mountedDriveDirectories: [],
      lastDriveAutoSync: null,
    };
  }

  // Blank Isolated Sandbox
  const blankFiles: WorkspaceFile[] = [
    {
      id: `${projectId}-readme`,
      path: 'README.md',
      language: 'markdown',
      updatedAt: now,
      content: `# ${projectName}\n\nIsolated Kestrel sandbox environment.\n\n- Files, Git checkpoints, task plans, agent threads, environment variables, and Google Drive mounts in this project are completely isolated from other projects.\n`,
    },
    {
      id: `${projectId}-index-ts`,
      path: 'src/index.ts',
      language: 'typescript',
      updatedAt: now,
      content: `export function runSandbox(): string {\n  return '${projectName} ready';\n}\n`,
    },
    {
      id: `${projectId}-agents-md`,
      path: 'AGENTS.md',
      language: 'markdown',
      updatedAt: now,
      content: `# ${projectName} Agent Rules\n\n- Use modern @google/genai / google-genai SDKs.\n- Keep this environment isolated.\n`,
    },
  ];

  const threadId = `thread-${projectId}-1`;
  return {
    files: blankFiles,
    activeFileId: blankFiles[1].id,
    checkpoints: [
      {
        id: `cp-${projectId}-init`,
        shortHash: 'sbx0001',
        source: 'system',
        message: `chore(${slug}): initialize isolated blank sandbox`,
        timestamp: now,
        files: Object.fromEntries(blankFiles.map((f) => [f.path, f.content])),
      },
    ],
    skills: DEFAULT_SKILLS.map((s) => ({ ...s })),
    mcpServers: DEFAULT_MCP_SERVERS.map((m) => ({ ...m })),
    threads: [
      {
        id: threadId,
        title: `${projectName} · Session`,
        rolePresetId: ROLE_PRESETS[0].id,
        customSystemInstruction: ROLE_PRESETS[0].systemInstruction,
        model: ROLE_PRESETS[0].defaultModel,
        messages: [],
        updatedAt: now,
      },
    ],
    activeThreadId: threadId,
    promptSchema: { ...DEFAULT_PROMPT_SCHEMA },
    workflowNodes: DEFAULT_WORKFLOW_NODES.map((n) => ({ ...n })),
    arenaRuns: [],
    evalCases: [],
    traces: [],
    agentExecutionTurns: [],
    quickAskModel: DEFAULT_QUICK_ASK_MODEL,
    taskPlan: {
      goal: `Define tasks for ${projectName}`,
      updatedAt: now,
      steps: [],
    },
    tokenBudgetConfig: structuredClone(DEFAULT_TOKEN_BUDGET_CONFIG),
    linkedDriveFiles: {},
    mountedDriveDirectories: [],
    lastDriveAutoSync: null,
  };
}

function normalizeSnapshot(
  raw: Partial<ProjectEnvironmentSnapshot & { tokenBudgetCap?: number | null }> | null,
  fallbackTemplate: Exclude<ProjectTemplateId, 'clone'>,
  projectName: string,
  projectId: string
): ProjectEnvironmentSnapshot {
  if (!raw || !Array.isArray(raw.files) || raw.files.length === 0) {
    return buildProjectEnvironmentFromTemplate(fallbackTemplate, projectName, projectId);
  }

  const files = raw.files;
  const activeFileId =
    raw.activeFileId && files.some((f) => f.id === raw.activeFileId)
      ? raw.activeFileId
      : files[0].id;

  const threads =
    Array.isArray(raw.threads) && raw.threads.length > 0 ? raw.threads : DEFAULT_THREADS;
  const activeThreadId =
    raw.activeThreadId && threads.some((t) => t.id === raw.activeThreadId)
      ? raw.activeThreadId
      : threads[0].id;

  return {
    files,
    activeFileId,
    checkpoints:
      Array.isArray(raw.checkpoints) && raw.checkpoints.length > 0
        ? raw.checkpoints
        : DEFAULT_CHECKPOINTS,
    skills:
      Array.isArray(raw.skills) && raw.skills.length > 0 ? raw.skills : DEFAULT_SKILLS,
    mcpServers:
      Array.isArray(raw.mcpServers) && raw.mcpServers.length > 0
        ? raw.mcpServers
        : DEFAULT_MCP_SERVERS,
    threads,
    activeThreadId,
    promptSchema: raw.promptSchema || DEFAULT_PROMPT_SCHEMA,
    workflowNodes:
      Array.isArray(raw.workflowNodes) && raw.workflowNodes.length > 0
        ? raw.workflowNodes
        : DEFAULT_WORKFLOW_NODES,
    arenaRuns: Array.isArray(raw.arenaRuns) ? raw.arenaRuns : [],
    evalCases: Array.isArray(raw.evalCases) ? raw.evalCases : DEFAULT_EVAL_CASES,
    traces: Array.isArray(raw.traces) ? raw.traces : [],
    agentExecutionTurns: Array.isArray(raw.agentExecutionTurns)
      ? raw.agentExecutionTurns.map((t) => ({
          ...t,
          status: t.status === 'running' ? 'completed' : t.status,
          nodes: Array.isArray(t.nodes)
            ? t.nodes.map((n) => ({
                ...n,
                status: n.status === 'running' ? 'completed' : n.status,
              }))
            : [],
        }))
      : [],
    quickAskModel:
      raw.quickAskModel && VALID_TEXT_MODELS.has(raw.quickAskModel)
        ? raw.quickAskModel
        : DEFAULT_QUICK_ASK_MODEL,
    taskPlan:
      raw.taskPlan && Array.isArray(raw.taskPlan.steps)
        ? raw.taskPlan
        : createDefaultStarterTaskPlan(),
    tokenBudgetConfig: raw.tokenBudgetConfig
      ? {
          manualBudget:
            typeof raw.tokenBudgetConfig.manualBudget === 'number'
              ? raw.tokenBudgetConfig.manualBudget
              : null,
          includedModels: {
            ...DEFAULT_TOKEN_BUDGET_CONFIG.includedModels,
            ...(raw.tokenBudgetConfig.includedModels || {}),
          },
          notifications: {
            ...DEFAULT_TOKEN_BUDGET_CONFIG.notifications,
            ...(raw.tokenBudgetConfig.notifications || {}),
          },
        }
      : {
          ...DEFAULT_TOKEN_BUDGET_CONFIG,
          manualBudget: typeof raw.tokenBudgetCap === 'number' ? raw.tokenBudgetCap : null,
        },
    linkedDriveFiles:
      raw.linkedDriveFiles && typeof raw.linkedDriveFiles === 'object'
        ? raw.linkedDriveFiles
        : {},
    mountedDriveDirectories: Array.isArray(raw.mountedDriveDirectories)
      ? raw.mountedDriveDirectories.map((m) => ({
          ...m,
          syncStatus: m.syncStatus === 'syncing' ? 'idle' : m.syncStatus,
        }))
      : [],
    lastDriveAutoSync: raw.lastDriveAutoSync || null,
  };
}

export function saveProjectsRegistry(registry: ProjectsRegistry): void {
  try {
    localStorage.setItem(PROJECTS_REGISTRY_KEY, JSON.stringify(registry));
  } catch {
    // Ignore storage quota errors
  }
}

export function saveProjectEnvironment(
  projectId: string,
  snapshot: ProjectEnvironmentSnapshot
): void {
  try {
    const trimmed: ProjectEnvironmentSnapshot = {
      ...snapshot,
      checkpoints: snapshot.checkpoints.slice(0, 25),
      threads: snapshot.threads.slice(0, 20),
      arenaRuns: snapshot.arenaRuns.slice(0, 15),
      traces: snapshot.traces.slice(0, 80),
      agentExecutionTurns: (snapshot.agentExecutionTurns || []).slice(-30),
    };
    localStorage.setItem(getProjectEnvStorageKey(projectId), JSON.stringify(trimmed));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadProjectEnvironment(project: ProjectMetadata): ProjectEnvironmentSnapshot {
  try {
    const raw = localStorage.getItem(getProjectEnvStorageKey(project.id));
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<ProjectEnvironmentSnapshot>;
      return normalizeSnapshot(parsed, project.template, project.name, project.id);
    }
  } catch {
    // Fall back cleanly
  }
  const fresh = buildProjectEnvironmentFromTemplate(project.template, project.name, project.id);
  saveProjectEnvironment(project.id, fresh);
  return fresh;
}

export function deleteProjectEnvironment(projectId: string): void {
  try {
    localStorage.removeItem(getProjectEnvStorageKey(projectId));
  } catch {
    // Ignore
  }
}

export function readProjectStats(projectId: string): ProjectEnvironmentStats {
  try {
    const raw = localStorage.getItem(getProjectEnvStorageKey(projectId));
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<ProjectEnvironmentSnapshot>;
      return {
        fileCount: Array.isArray(parsed.files) ? parsed.files.length : 0,
        checkpointCount: Array.isArray(parsed.checkpoints) ? parsed.checkpoints.length : 0,
        mountedDriveCount: Array.isArray(parsed.mountedDriveDirectories)
          ? parsed.mountedDriveDirectories.length
          : 0,
        threadCount: Array.isArray(parsed.threads) ? parsed.threads.length : 0,
      };
    }
  } catch {
    // Ignore
  }
  return {
    fileCount: 0,
    checkpointCount: 0,
    mountedDriveCount: 0,
    threadCount: 0,
  };
}

export function loadOrInitializeProjectsRegistry(): ProjectsRegistry {
  try {
    const rawReg = localStorage.getItem(PROJECTS_REGISTRY_KEY);
    if (rawReg) {
      const parsed = JSON.parse(rawReg) as Partial<ProjectsRegistry>;
      if (Array.isArray(parsed.projects) && parsed.projects.length > 0) {
        const activeId =
          parsed.activeProjectId &&
          parsed.projects.some((p) => p.id === parsed.activeProjectId)
            ? parsed.activeProjectId
            : parsed.projects[0].id;
        return {
          activeProjectId: activeId,
          projects: parsed.projects,
        };
      }
    }
  } catch {
    // Fall back to starter initialization & migration
  }

  const starter = createStarterProjectMetadata();

  // Migrate legacy single-workspace data if present so no user work is lost
  try {
    const legacyRaw = localStorage.getItem(LEGACY_STORAGE_KEY);
    if (legacyRaw) {
      const legacyParsed = JSON.parse(legacyRaw) as Partial<
        ProjectEnvironmentSnapshot & { tokenBudgetCap?: number | null }
      >;
      const migrated = normalizeSnapshot(
        legacyParsed,
        starter.template,
        starter.name,
        starter.id
      );
      saveProjectEnvironment(starter.id, migrated);
    } else {
      const fresh = buildProjectEnvironmentFromTemplate(
        starter.template,
        starter.name,
        starter.id
      );
      saveProjectEnvironment(starter.id, fresh);
    }
  } catch {
    const fresh = buildProjectEnvironmentFromTemplate(
      starter.template,
      starter.name,
      starter.id
    );
    saveProjectEnvironment(starter.id, fresh);
  }

  const initialRegistry: ProjectsRegistry = {
    activeProjectId: starter.id,
    projects: [starter],
  };
  saveProjectsRegistry(initialRegistry);
  return initialRegistry;
}
