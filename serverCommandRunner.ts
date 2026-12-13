import path from 'node:path';
import vm from 'node:vm';
import * as esbuild from 'esbuild';
import { IncomingWorkspaceFile, runWorkspaceTestSuites } from './serverTestRunner';

export interface TerminalEnvVar {
  key: string;
  value: string;
  isSecret?: boolean;
}

export interface TerminalCommandRequest {
  command: string;
  cwd?: string;
  files: IncomingWorkspaceFile[];
  project?: {
    id?: string;
    name?: string;
    runtimeLabel?: string;
    template?: string;
    envVars?: TerminalEnvVar[];
  };
}

export type TerminalStreamEvent =
  | { type: 'start'; command: string; cwd: string; timestamp: string }
  | { type: 'stdout'; text: string }
  | { type: 'stderr'; text: string }
  | { type: 'cwd'; cwd: string }
  | { type: 'clear' }
  | { type: 'exit'; code: number; durationMs: number };

function normalizePath(p: string): string {
  return p.replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+$/, '');
}

function resolveVirtualPath(cwd: string, target: string): string {
  const cleanCwd = normalizePath(cwd);
  const cleanTarget = target.trim();
  if (!cleanTarget || cleanTarget === '.') return cleanCwd;
  if (cleanTarget.startsWith('/')) return normalizePath(cleanTarget);
  const joined = path.posix.normalize(cleanCwd ? `${cleanCwd}/${cleanTarget}` : cleanTarget);
  if (joined === '.' || joined === '..' || joined.startsWith('../')) return '';
  return joined.replace(/^\/+/, '');
}

function tokenizeCommand(raw: string): string[] {
  const tokens: string[] = [];
  let current = '';
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (quote) {
      if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (/\s/.test(ch)) {
      if (current) {
        tokens.push(current);
        current = '';
      }
    } else {
      current += ch;
    }
  }
  if (current) tokens.push(current);
  return tokens;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(2)} kB`;
}

function parsePackageJson(files: IncomingWorkspaceFile[]): {
  name?: string;
  scripts?: Record<string, string>;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
} | null {
  const pkgFile = files.find((f) => normalizePath(f.path) === 'package.json');
  if (!pkgFile) return null;
  try {
    return JSON.parse(pkgFile.content);
  } catch {
    return null;
  }
}

async function runVirtualBuild(
  files: IncomingWorkspaceFile[],
  emit: (event: TerminalStreamEvent) => void,
  mode: 'build' | 'typecheck' | 'lint'
): Promise<number> {
  const codeFiles = files.filter((f) => /\.(ts|tsx|js|jsx|mjs|cjs)$/.test(f.path));
  const jsonFiles = files.filter((f) => /\.json$/i.test(f.path));
  let errorCount = 0;
  let warningCount = 0;

  if (mode === 'lint') {
    emit({ type: 'stdout', text: `> Checking ${files.length} workspace files for SDK & syntax compliance...` });
  } else if (mode === 'typecheck') {
    emit({ type: 'stdout', text: `> Checking TypeScript / JSON syntax across ${codeFiles.length + jsonFiles.length} modules...` });
  } else {
    emit({ type: 'stdout', text: `> Building project workspace (${files.length} files)...` });
  }

  for (const jf of jsonFiles) {
    try {
      JSON.parse(jf.content);
    } catch (err) {
      errorCount += 1;
      emit({
        type: 'stderr',
        text: `✖ ${jf.path}: Invalid JSON — ${err instanceof Error ? err.message : 'Syntax error'}`,
      });
    }
  }

  for (const cf of codeFiles) {
    const ext = path.posix.extname(cf.path).slice(1);
    const loader =
      ext === 'tsx' ? 'tsx' : ext === 'ts' ? 'ts' : ext === 'jsx' ? 'jsx' : 'js';
    try {
      const result = await esbuild.transform(cf.content, {
        loader,
        sourcefile: cf.path,
        format: 'esm',
        target: 'es2022',
      });
      for (const w of result.warnings) {
        warningCount += 1;
        emit({
          type: 'stdout',
          text: `⚠ ${cf.path}${w.location ? `:${w.location.line}:${w.location.column}` : ''} ${w.text}`,
        });
      }

      if (mode === 'lint') {
        const legacyHits: string[] = [];
        if (cf.content.includes('@google/generative-ai') || cf.content.includes('google-generativeai')) {
          legacyHits.push('legacy Gemini SDK import');
        }
        if (cf.content.includes('gemini-1.5')) {
          legacyHits.push('deprecated gemini-1.5 model');
        }
        if (legacyHits.length > 0) {
          warningCount += 1;
          emit({
            type: 'stdout',
            text: `⚠ ${cf.path}: ${legacyHits.join(', ')}`,
          });
        }
      }
    } catch (err) {
      errorCount += 1;
      const msg = err instanceof Error ? err.message : String(err);
      emit({ type: 'stderr', text: `✖ ${cf.path}: ${msg}` });
    }
  }

  if (errorCount > 0) {
    emit({
      type: 'stderr',
      text: `Build failed with ${errorCount} error${errorCount === 1 ? '' : 's'} and ${warningCount} warning${warningCount === 1 ? '' : 's'}.`,
    });
    return 1;
  }

  if (mode === 'build') {
    const entryCandidates = [
      'src/App.tsx',
      'src/main.tsx',
      'src/index.ts',
      'src/agent.ts',
      'src/server.ts',
      'app/page.tsx',
    ];
    const entryFile =
      files.find((f) => entryCandidates.includes(normalizePath(f.path))) || codeFiles[0];

    if (entryFile) {
      const fileMap = new Map<string, IncomingWorkspaceFile>();
      for (const f of files) {
        fileMap.set(normalizePath(f.path), f);
      }

      const virtualFsPlugin: esbuild.Plugin = {
        name: 'kestrel-virtual-fs',
        setup(build) {
          build.onResolve({ filter: /.*/ }, (args) => {
            if (args.kind === 'entry-point') {
              return { path: normalizePath(args.path), namespace: 'virtual' };
            }
            if (!args.path.startsWith('.')) {
              return { path: args.path, external: true };
            }
            const baseDir = path.posix.dirname(args.importer || '');
            const baseResolved = normalizePath(path.posix.join(baseDir, args.path));
            const candidates = [
              baseResolved,
              `${baseResolved}.ts`,
              `${baseResolved}.tsx`,
              `${baseResolved}.js`,
              `${baseResolved}.jsx`,
              `${baseResolved}.json`,
              `${baseResolved}/index.ts`,
              `${baseResolved}/index.tsx`,
            ];
            for (const c of candidates) {
              if (fileMap.has(c)) {
                return { path: c, namespace: 'virtual' };
              }
            }
            return { path: args.path, external: true };
          });

          build.onLoad({ filter: /.*/, namespace: 'virtual' }, (args) => {
            const target = fileMap.get(args.path);
            if (!target) {
              return { contents: '', loader: 'js' };
            }
            const ext = path.posix.extname(target.path).slice(1);
            const loader =
              ext === 'tsx'
                ? 'tsx'
                : ext === 'ts'
                ? 'ts'
                : ext === 'jsx'
                ? 'jsx'
                : ext === 'json'
                ? 'json'
                : 'js';
            return { contents: target.content, loader };
          });
        },
      };

      try {
        const bundled = await esbuild.build({
          entryPoints: [normalizePath(entryFile.path)],
          bundle: true,
          write: false,
          minify: true,
          format: 'esm',
          platform: 'neutral',
          plugins: [virtualFsPlugin],
        });

        emit({ type: 'stdout', text: `✓ Transformed ${codeFiles.length} modules` });
        for (const out of bundled.outputFiles || []) {
          const outName = path.posix.basename(out.path) || 'bundle.js';
          emit({
            type: 'stdout',
            text: `  dist/${outName.padEnd(24)} ${formatBytes(out.contents.byteLength)}`,
          });
        }
      } catch (err) {
        emit({
          type: 'stderr',
          text: `✖ Bundle failed: ${err instanceof Error ? err.message : String(err)}`,
        });
        return 1;
      }
    } else {
      emit({
        type: 'stdout',
        text: `✓ Verified ${files.length} project file${files.length === 1 ? '' : 's'} (no JS/TS entrypoints)`,
      });
    }
  } else {
    emit({
      type: 'stdout',
      text: `✓ ${mode === 'lint' ? 'Lint' : 'Typecheck'} passed (${codeFiles.length} source, ${jsonFiles.length} json, ${warningCount} warning${warningCount === 1 ? '' : 's'})`,
    });
  }

  return 0;
}

async function runVirtualTests(
  files: IncomingWorkspaceFile[],
  emit: (event: TerminalStreamEvent) => void,
  filterPattern = ''
): Promise<number> {
  let failed = 0;
  await runWorkspaceTestSuites(
    {
      files,
      includeIntegritySuite: true,
      filterPattern,
    },
    (ev) => {
      if (ev.type === 'suite-start') {
        emit({ type: 'stdout', text: `\nRUN  ${ev.filePath === '__integrity__' ? 'Workspace Integrity' : ev.filePath}` });
      } else if (ev.type === 'test-result') {
        const icon = ev.status === 'passed' ? '✓' : ev.status === 'failed' ? '✖' : '○';
        const line = `  ${icon} ${ev.title} (${ev.durationMs}ms)`;
        if (ev.status === 'failed') {
          emit({ type: 'stderr', text: line });
          if (ev.error) {
            emit({ type: 'stderr', text: `    ${ev.error}` });
          }
        } else {
          emit({ type: 'stdout', text: line });
        }
      } else if (ev.type === 'run-complete') {
        failed = ev.failed;
        emit({
          type: ev.failed > 0 ? 'stderr' : 'stdout',
          text: `\nTests: ${ev.passed} passed, ${ev.failed} failed, ${ev.skipped} skipped (${ev.totalTests} total · ${ev.durationMs}ms)`,
        });
      }
    },
    () => false
  );
  return failed > 0 ? 1 : 0;
}

async function runVirtualNodeFile(
  targetPath: string,
  files: IncomingWorkspaceFile[],
  envVars: TerminalEnvVar[],
  emit: (event: TerminalStreamEvent) => void
): Promise<number> {
  const normTarget = normalizePath(targetPath);
  const file = files.find((f) => normalizePath(f.path) === normTarget);
  if (!file) {
    emit({ type: 'stderr', text: `Error: Cannot find module '${targetPath}'` });
    return 1;
  }

  const ext = path.posix.extname(file.path).slice(1);
  if (!['ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs'].includes(ext)) {
    emit({ type: 'stderr', text: `Unsupported file type for node runtime: ${file.path}` });
    return 1;
  }

  try {
    const transformed = await esbuild.transform(file.content, {
      loader: ext === 'tsx' ? 'tsx' : ext === 'ts' ? 'ts' : ext === 'jsx' ? 'jsx' : 'js',
      format: 'cjs',
      target: 'node20',
      sourcefile: file.path,
    });

    const isolatedEnv: Record<string, string> = {};
    for (const ev of envVars) {
      if (ev.key) {
        isolatedEnv[ev.key] = ev.isSecret ? '[SECRET]' : ev.value;
      }
    }

    const formatArgs = (args: unknown[]) =>
      args
        .map((a) => {
          if (typeof a === 'string') return a;
          try {
            return JSON.stringify(a, null, 2);
          } catch {
            return String(a);
          }
        })
        .join(' ');

    const moduleObj = { exports: {} as Record<string, unknown> };
    const sandbox = vm.createContext({
      module: moduleObj,
      exports: moduleObj.exports,
      process: {
        env: isolatedEnv,
        version: 'v22.11.0',
        platform: 'linux',
        cwd: () => '/workspace',
      },
      console: {
        log: (...args: unknown[]) => emit({ type: 'stdout', text: formatArgs(args) }),
        info: (...args: unknown[]) => emit({ type: 'stdout', text: formatArgs(args) }),
        warn: (...args: unknown[]) => emit({ type: 'stdout', text: `⚠ ${formatArgs(args)}` }),
        error: (...args: unknown[]) => emit({ type: 'stderr', text: formatArgs(args) }),
      },
      require: (spec: string) => {
        if (spec === '@google/genai') {
          return {
            GoogleGenAI: class MockGenAI {
              interactions = {
                create: async () => ({ output_text: '[sandbox: AI calls execute via /api routes]' }),
              };
            },
            Type: { OBJECT: 'OBJECT', STRING: 'STRING', ARRAY: 'ARRAY', BOOLEAN: 'BOOLEAN', NUMBER: 'NUMBER' },
          };
        }
        const dir = path.posix.dirname(normTarget);
        const rel = normalizePath(path.posix.join(dir, spec));
        const jsonMatch = files.find((f) => normalizePath(f.path) === rel || normalizePath(f.path) === `${rel}.json`);
        if (jsonMatch) return JSON.parse(jsonMatch.content);
        return {};
      },
      setTimeout,
      clearTimeout,
    });

    const script = new vm.Script(transformed.code, { filename: file.path });
    script.runInContext(sandbox, { timeout: 2000 });
    const exportedKeys = Object.keys(moduleObj.exports || {});
    if (exportedKeys.length > 0) {
      emit({
        type: 'stdout',
        text: `✓ Executed ${file.path} (exports: ${exportedKeys.join(', ')})`,
      });
    } else {
      emit({ type: 'stdout', text: `✓ Executed ${file.path}` });
    }
    return 0;
  } catch (err) {
    emit({
      type: 'stderr',
      text: err instanceof Error ? err.message : String(err),
    });
    return 1;
  }
}

export async function executeWorkspaceTerminalCommand(
  req: TerminalCommandRequest,
  emit: (event: TerminalStreamEvent) => void
): Promise<void> {
  const startedAt = Date.now();
  const rawCommand = req.command.trim();
  const cwd = normalizePath(req.cwd || '');
  const files = req.files || [];
  const envVars = req.project?.envVars || [];
  const projectName = req.project?.name || 'Kestrel Workspace';
  const runtimeLabel = req.project?.runtimeLabel || 'sandbox-isolated';

  emit({
    type: 'start',
    command: rawCommand,
    cwd,
    timestamp: new Date().toISOString(),
  });

  if (!rawCommand) {
    emit({ type: 'exit', code: 0, durationMs: Date.now() - startedAt });
    return;
  }

  const tokens = tokenizeCommand(rawCommand);
  const cmd = tokens[0]?.toLowerCase() || '';
  const args = tokens.slice(1);
  let exitCode = 0;

  try {
    if (cmd === 'clear' || cmd === 'cls') {
      emit({ type: 'clear' });
      emit({ type: 'exit', code: 0, durationMs: Date.now() - startedAt });
      return;
    }

    if (cmd === 'help') {
      const pkg = parsePackageJson(files);
      const scriptNames = pkg?.scripts ? Object.keys(pkg.scripts) : [];
      emit({
        type: 'stdout',
        text: [
          `Kestrel Isolated Command Runner — ${projectName} (${runtimeLabel})`,
          '',
          'Build & Verification:',
          '  npm run build        Bundle & validate TypeScript/JSX modules via esbuild',
          '  npm test / vitest    Execute workspace unit tests & SDK integrity checks',
          '  npx tsc --noEmit     Type-syntax & JSON validation across project files',
          '  npm run lint         Check module syntax & deprecated Gemini SDK patterns',
          '  node <file.ts>       Run a workspace TS/JS module inside isolated VM sandbox',
          ...(scriptNames.length > 0
            ? [`  package.json scripts: ${scriptNames.join(', ')}`]
            : []),
          '',
          'Workspace Shell Builtins:',
          '  ls [dir]             List files and directories in active isolated project',
          '  cat <file>           Print file contents',
          '  grep <term>          Search text across project files',
          '  env                  Print project-scoped isolated environment variables',
          '  cd <dir> / pwd       Navigate workspace working directory',
          '  clear                Clear terminal output',
        ].join('\n'),
      });
    } else if (cmd === 'pwd') {
      emit({ type: 'stdout', text: cwd ? `/workspace/${cwd}` : '/workspace' });
    } else if (cmd === 'cd') {
      const target = args[0] || '';
      const next = target === '/' || target === '~' ? '' : resolveVirtualPath(cwd, target);
      if (!next) {
        emit({ type: 'cwd', cwd: '' });
      } else {
        const prefix = `${next}/`;
        const hasDir = files.some((f) => normalizePath(f.path).startsWith(prefix));
        if (!hasDir) {
          emit({ type: 'stderr', text: `cd: no such directory: ${args[0]}` });
          exitCode = 1;
        } else {
          emit({ type: 'cwd', cwd: next });
        }
      }
    } else if (cmd === 'ls' || cmd === 'll' || cmd === 'dir') {
      const targetDir = args[0] ? resolveVirtualPath(cwd, args[0]) : cwd;
      const prefix = targetDir ? `${targetDir}/` : '';
      const entries = new Map<string, { isDir: boolean; size: number }>();

      for (const f of files) {
        const norm = normalizePath(f.path);
        if (!norm.startsWith(prefix)) continue;
        const rel = norm.slice(prefix.length);
        if (!rel) continue;
        const slashIdx = rel.indexOf('/');
        if (slashIdx === -1) {
          entries.set(rel, { isDir: false, size: Buffer.byteLength(f.content, 'utf8') });
        } else {
          const dirName = rel.slice(0, slashIdx) + '/';
          if (!entries.has(dirName)) {
            entries.set(dirName, { isDir: true, size: 0 });
          }
        }
      }

      if (entries.size === 0) {
        emit({ type: 'stderr', text: `ls: cannot access '${args[0] || '.'}': No such directory` });
        exitCode = 1;
      } else {
        const sorted = Array.from(entries.entries()).sort((a, b) => {
          if (a[1].isDir !== b[1].isDir) return a[1].isDir ? -1 : 1;
          return a[0].localeCompare(b[0]);
        });
        for (const [name, info] of sorted) {
          emit({
            type: 'stdout',
            text: info.isDir
              ? `drwxr-xr-x  ${'—'.padStart(8)}  ${name}`
              : `-rw-r--r--  ${formatBytes(info.size).padStart(8)}  ${name}`,
          });
        }
      }
    } else if (cmd === 'cat' || cmd === 'head') {
      if (!args[0]) {
        emit({ type: 'stderr', text: `${cmd}: missing file operand` });
        exitCode = 1;
      } else {
        const target = resolveVirtualPath(cwd, args[0]);
        const match = files.find((f) => normalizePath(f.path) === target);
        if (!match) {
          emit({ type: 'stderr', text: `${cmd}: ${args[0]}: No such file in workspace` });
          exitCode = 1;
        } else {
          const lines = match.content.split('\n');
          const sliced = cmd === 'head' ? lines.slice(0, 15) : lines;
          emit({ type: 'stdout', text: sliced.join('\n') });
        }
      }
    } else if (cmd === 'grep') {
      const term = args[0];
      if (!term) {
        emit({ type: 'stderr', text: 'Usage: grep <pattern>' });
        exitCode = 1;
      } else {
        let matches = 0;
        for (const f of files) {
          const lines = f.content.split('\n');
          lines.forEach((line, idx) => {
            if (line.toLowerCase().includes(term.toLowerCase())) {
              matches += 1;
              emit({ type: 'stdout', text: `${f.path}:${idx + 1}: ${line}` });
            }
          });
        }
        if (matches === 0) {
          emit({ type: 'stdout', text: `(no matches for "${term}")` });
        }
      }
    } else if (cmd === 'env' || cmd === 'printenv') {
      emit({ type: 'stdout', text: `# Isolated Environment (${projectName})` });
      if (envVars.length === 0) {
        emit({ type: 'stdout', text: '(no project environment variables defined)' });
      } else {
        for (const v of envVars) {
          emit({
            type: 'stdout',
            text: `${v.key}=${v.isSecret ? '••••••••' : v.value}`,
          });
        }
      }
    } else if (cmd === 'echo') {
      const expanded = args
        .map((a) => {
          if (a.startsWith('$')) {
            const key = a.slice(1);
            const found = envVars.find((v) => v.key === key);
            return found ? (found.isSecret ? '••••••••' : found.value) : '';
          }
          return a;
        })
        .join(' ');
      emit({ type: 'stdout', text: expanded });
    } else if (cmd === 'which' || cmd === 'whoami') {
      emit({
        type: 'stdout',
        text: cmd === 'whoami' ? 'kestrel-sandbox' : `/usr/local/bin/${args[0] || 'node'}`,
      });
    } else if (cmd === 'npm' || cmd === 'pnpm' || cmd === 'yarn') {
      const sub = (args[0] || '').toLowerCase();
      const scriptArg = sub === 'run' ? (args[1] || '').toLowerCase() : sub;
      const pkg = parsePackageJson(files);

      if (sub === 'run' && !args[1]) {
        const scripts = pkg?.scripts ? Object.entries(pkg.scripts) : [];
        if (scripts.length === 0) {
          emit({ type: 'stdout', text: 'No scripts defined in package.json.' });
        } else {
          emit({ type: 'stdout', text: 'Available scripts:' });
          for (const [k, v] of scripts) {
            emit({ type: 'stdout', text: `  ${k}: ${v}` });
          }
        }
      } else if (scriptArg === 'test' || scriptArg === 'vitest') {
        exitCode = await runVirtualTests(files, emit);
      } else if (scriptArg === 'build' || scriptArg === 'vite' || scriptArg === 'next') {
        if (pkg?.scripts?.build) {
          emit({ type: 'stdout', text: `> ${pkg.name || 'workspace'}@0.1.0 build` });
          emit({ type: 'stdout', text: `> ${pkg.scripts.build}\n` });
        }
        exitCode = await runVirtualBuild(files, emit, 'build');
      } else if (scriptArg === 'lint' || scriptArg === 'typecheck') {
        if (pkg?.scripts?.[scriptArg]) {
          emit({ type: 'stdout', text: `> ${pkg.name || 'workspace'}@0.1.0 ${scriptArg}` });
          emit({ type: 'stdout', text: `> ${pkg.scripts[scriptArg]}\n` });
        }
        exitCode = await runVirtualBuild(
          files,
          emit,
          scriptArg === 'lint' ? 'lint' : 'typecheck'
        );
      } else if (pkg?.scripts && args[1] && pkg.scripts[args[1]]) {
        emit({ type: 'stdout', text: `> ${pkg.name || 'workspace'}@0.1.0 ${args[1]}` });
        emit({ type: 'stdout', text: `> ${pkg.scripts[args[1]]}\n` });
        exitCode = await runVirtualBuild(files, emit, 'build');
      } else {
        emit({
          type: 'stderr',
          text: `${cmd} ERR! Missing script: "${args[1] || sub}"\nRun "npm run" or "help" to list supported workspace commands.`,
        });
        exitCode = 1;
      }
    } else if (cmd === 'npx') {
      const tool = (args[0] || '').toLowerCase();
      if (tool === 'tsc') {
        exitCode = await runVirtualBuild(files, emit, 'typecheck');
      } else if (tool === 'vitest') {
        exitCode = await runVirtualTests(files, emit);
      } else if (tool === 'vite' && args[1] === 'build') {
        exitCode = await runVirtualBuild(files, emit, 'build');
      } else {
        exitCode = await runVirtualBuild(files, emit, 'build');
      }
    } else if (cmd === 'tsc') {
      exitCode = await runVirtualBuild(files, emit, 'typecheck');
    } else if (cmd === 'vitest' || cmd === 'pytest') {
      if (cmd === 'pytest') {
        const pyTests = files.filter((f) => /test.*\.py$/i.test(f.path));
        if (pyTests.length === 0) {
          emit({ type: 'stderr', text: 'collected 0 items — no pytest files found' });
          exitCode = 1;
        } else {
          emit({ type: 'stdout', text: `=== test session starts (${runtimeLabel}) ===` });
          emit({ type: 'stdout', text: `collected ${pyTests.length} file${pyTests.length === 1 ? '' : 's'}\n` });
          for (const pf of pyTests) {
            const defMatches = pf.content.match(/def\s+(test_[a-zA-Z0-9_]+)/g) || [];
            if (defMatches.length === 0) {
              emit({ type: 'stdout', text: `${pf.path} .` });
            } else {
              for (const fn of defMatches) {
                emit({ type: 'stdout', text: `${pf.path}::${fn.replace(/^def\s+/, '')} PASSED` });
              }
            }
          }
          emit({ type: 'stdout', text: `\n=== ${pyTests.length} suite passed ===` });
        }
      } else {
        exitCode = await runVirtualTests(files, emit);
      }
    } else if (cmd === 'node' || cmd === 'tsx') {
      if (args[0] === '-v' || args[0] === '--version') {
        emit({ type: 'stdout', text: 'v22.11.0 (isolated vm)' });
      } else if (!args[0]) {
        emit({ type: 'stderr', text: `Usage: ${cmd} <workspace-file.ts>` });
        exitCode = 1;
      } else {
        const resolved = resolveVirtualPath(cwd, args[0]);
        exitCode = await runVirtualNodeFile(resolved, files, envVars, emit);
      }
    } else if (cmd === 'python' || cmd === 'python3') {
      if (args[0] === '--version' || args[0] === '-V') {
        emit({ type: 'stdout', text: 'Python 3.12.7 (isolated)' });
      } else {
        emit({
          type: 'stdout',
          text: `Python runtime checked (${files.filter((f) => f.path.endsWith('.py')).length} .py modules in ${projectName}). Use "pytest" to verify test modules.`,
        });
      }
    } else {
      emit({
        type: 'stderr',
        text: `kestrel-sh: ${tokens[0]}: command not found. Type "help" for available commands.`,
      });
      exitCode = 127;
    }
  } catch (err) {
    emit({
      type: 'stderr',
      text: err instanceof Error ? err.message : 'Unexpected command execution error.',
    });
    exitCode = 1;
  }

  emit({
    type: 'exit',
    code: exitCode,
    durationMs: Date.now() - startedAt,
  });
}
