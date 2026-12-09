import assert from 'node:assert';
import path from 'node:path';
import vm from 'node:vm';
import * as esbuild from 'esbuild';

export interface IncomingWorkspaceFile {
  path: string;
  content: string;
  language?: string;
}

export type RunnerStreamEvent =
  | {
      type: 'run-start';
      runId: string;
      suites: Array<{ id: string; name: string; filePath: string; kind: 'unit' | 'integrity' }>;
    }
  | { type: 'suite-start'; suiteId: string; filePath: string; name: string; kind: 'unit' | 'integrity' }
  | { type: 'test-start'; suiteId: string; testId: string; title: string; fullName: string }
  | {
      type: 'test-result';
      suiteId: string;
      testId: string;
      title: string;
      fullName: string;
      status: 'passed' | 'failed' | 'skipped';
      durationMs: number;
      error?: string;
    }
  | { type: 'log'; suiteId: string; level: 'info' | 'warn' | 'error'; text: string }
  | {
      type: 'suite-complete';
      suiteId: string;
      status: 'passed' | 'failed' | 'skipped';
      durationMs: number;
      passedCount: number;
      failedCount: number;
      skippedCount: number;
    }
  | {
      type: 'run-complete';
      runId: string;
      durationMs: number;
      passed: number;
      failed: number;
      skipped: number;
      totalTests: number;
      status: 'passed' | 'failed';
    };

export function isWorkspaceTestFile(filePath: string): boolean {
  const norm = filePath.replace(/\\/g, '/').toLowerCase();
  return (
    /\.(test|spec)\.(ts|tsx|js|mjs|cjs)$/.test(norm) ||
    (/^tests?\/.+\.(ts|tsx|js|mjs|cjs)$/.test(norm) && !norm.endsWith('.d.ts'))
  );
}

function flushEventLoop(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 12));
}

function deepEqual(a: unknown, b: unknown): boolean {
  try {
    assert.deepStrictEqual(a, b);
    return true;
  } catch {
    return false;
  }
}

function formatVal(v: unknown): string {
  try {
    if (typeof v === 'string') return JSON.stringify(v);
    if (typeof v === 'function') return `[Function ${v.name || 'anonymous'}]`;
    if (v === undefined) return 'undefined';
    return JSON.stringify(v);
  } catch {
    return String(v);
  }
}

function createExpect() {
  function buildMatchers(actual: unknown, negated: boolean) {
    const check = (cond: boolean, msg: string) => {
      const pass = negated ? !cond : cond;
      if (!pass) {
        throw new Error(negated ? `Expected NOT: ${msg}` : msg);
      }
    };

    return {
      toBe(expected: unknown) {
        check(Object.is(actual, expected), `Expected ${formatVal(actual)} to be ${formatVal(expected)}`);
      },
      toEqual(expected: unknown) {
        check(deepEqual(actual, expected), `Expected ${formatVal(actual)} to equal ${formatVal(expected)}`);
      },
      toStrictEqual(expected: unknown) {
        check(
          deepEqual(actual, expected),
          `Expected ${formatVal(actual)} to strictly equal ${formatVal(expected)}`
        );
      },
      toContain(item: unknown) {
        if (typeof actual === 'string') {
          check(actual.includes(String(item)), `Expected ${formatVal(actual)} to contain ${formatVal(item)}`);
        } else if (Array.isArray(actual)) {
          check(
            actual.some((el) => Object.is(el, item) || deepEqual(el, item)),
            `Expected array ${formatVal(actual)} to contain ${formatVal(item)}`
          );
        } else {
          check(false, `Expected string or array for toContain, got ${typeof actual}`);
        }
      },
      toMatch(pattern: RegExp | string) {
        const regex = typeof pattern === 'string' ? new RegExp(pattern) : pattern;
        check(
          typeof actual === 'string' && regex.test(actual),
          `Expected ${formatVal(actual)} to match ${String(pattern)}`
        );
      },
      toHaveLength(expectedLen: number) {
        const len =
          actual && typeof (actual as { length?: unknown }).length === 'number'
            ? (actual as { length: number }).length
            : -1;
        check(len === expectedLen, `Expected length ${expectedLen}, received ${len}`);
      },
      toBeTruthy() {
        check(Boolean(actual), `Expected ${formatVal(actual)} to be truthy`);
      },
      toBeFalsy() {
        check(!actual, `Expected ${formatVal(actual)} to be falsy`);
      },
      toBeDefined() {
        check(actual !== undefined, `Expected value to be defined`);
      },
      toBeUndefined() {
        check(actual === undefined, `Expected ${formatVal(actual)} to be undefined`);
      },
      toBeNull() {
        check(actual === null, `Expected ${formatVal(actual)} to be null`);
      },
      toBeGreaterThan(n: number) {
        check(typeof actual === 'number' && actual > n, `Expected ${formatVal(actual)} > ${n}`);
      },
      toBeGreaterThanOrEqual(n: number) {
        check(typeof actual === 'number' && actual >= n, `Expected ${formatVal(actual)} >= ${n}`);
      },
      toBeLessThan(n: number) {
        check(typeof actual === 'number' && actual < n, `Expected ${formatVal(actual)} < ${n}`);
      },
      toBeLessThanOrEqual(n: number) {
        check(typeof actual === 'number' && actual <= n, `Expected ${formatVal(actual)} <= ${n}`);
      },
      toHaveProperty(prop: string, value?: unknown) {
        const has =
          actual !== null &&
          typeof actual === 'object' &&
          Object.prototype.hasOwnProperty.call(actual, prop);
        if (arguments.length >= 2) {
          const valMatch = has && deepEqual((actual as Record<string, unknown>)[prop], value);
          check(
            Boolean(valMatch),
            `Expected object to have property "${prop}" equal to ${formatVal(value)}`
          );
        } else {
          check(Boolean(has), `Expected object to have property "${prop}"`);
        }
      },
      toThrow(expectedSub?: string | RegExp) {
        if (typeof actual !== 'function') {
          check(false, `Expected a function for toThrow`);
          return;
        }
        let threw = false;
        let errMsg = '';
        try {
          (actual as () => unknown)();
        } catch (err) {
          threw = true;
          errMsg = err instanceof Error ? err.message : String(err);
        }
        if (expectedSub && threw) {
          const matched =
            typeof expectedSub === 'string'
              ? errMsg.includes(expectedSub)
              : expectedSub.test(errMsg);
          check(matched, `Expected thrown error "${errMsg}" to match ${String(expectedSub)}`);
        } else {
          check(threw, `Expected function to throw an error`);
        }
      },
    };
  }

  return function expect(actual: unknown) {
    const base = buildMatchers(actual, false);
    return {
      ...base,
      not: buildMatchers(actual, true),
      resolves: new Proxy(
        {},
        {
          get(_t, prop: string) {
            return async (...args: unknown[]) => {
              const resolved = await Promise.resolve(actual);
              const matchers = buildMatchers(resolved, false) as Record<string, (...a: unknown[]) => void>;
              if (typeof matchers[prop] !== 'function') {
                throw new Error(`Unknown matcher resolves.${prop}`);
              }
              return matchers[prop](...args);
            };
          },
        }
      ),
      rejects: new Proxy(
        {},
        {
          get(_t, prop: string) {
            return async (...args: unknown[]) => {
              let rejectedErr: unknown;
              let didReject = false;
              try {
                await Promise.resolve(actual);
              } catch (err) {
                didReject = true;
                rejectedErr = err;
              }
              if (!didReject) {
                throw new Error(`Expected promise to reject, but it resolved.`);
              }
              if (prop === 'toThrow') {
                const errMsg = rejectedErr instanceof Error ? rejectedErr.message : String(rejectedErr);
                const expectedSub = args[0] as string | RegExp | undefined;
                if (expectedSub) {
                  const ok =
                    typeof expectedSub === 'string'
                      ? errMsg.includes(expectedSub)
                      : expectedSub.test(errMsg);
                  if (!ok) {
                    throw new Error(`Expected rejection "${errMsg}" to match ${String(expectedSub)}`);
                  }
                }
                return;
              }
              const matchers = buildMatchers(rejectedErr, false) as Record<
                string,
                (...a: unknown[]) => void
              >;
              if (typeof matchers[prop] !== 'function') {
                throw new Error(`Unknown matcher rejects.${prop}`);
              }
              return matchers[prop](...args);
            };
          },
        }
      ),
    };
  };
}

function createSpy(impl?: (...args: any[]) => any) {
  const calls: any[][] = [];
  let customImpl = impl;
  const fn: any = (...args: any[]) => {
    calls.push(args);
    return customImpl ? customImpl(...args) : undefined;
  };
  fn.mock = { calls };
  fn.mockImplementation = (nextImpl: (...args: any[]) => any) => {
    customImpl = nextImpl;
    return fn;
  };
  fn.mockResolvedValue = (val: any) => {
    customImpl = () => Promise.resolve(val);
    return fn;
  };
  fn.mockReturnValue = (val: any) => {
    customImpl = () => val;
    return fn;
  };
  return fn;
}

function resolveWorkspaceImport(
  fromPath: string,
  specifier: string,
  fileMap: Map<string, IncomingWorkspaceFile>
): IncomingWorkspaceFile | null {
  const cleanSpec = specifier.replace(/\\/g, '/');
  if (!cleanSpec.startsWith('.')) {
    return null;
  }
  const fromDir = path.posix.dirname(fromPath);
  const baseTarget = path.posix.normalize(path.posix.join(fromDir, cleanSpec));
  const candidates = [
    baseTarget,
    `${baseTarget}.ts`,
    `${baseTarget}.tsx`,
    `${baseTarget}.js`,
    `${baseTarget}.json`,
    `${baseTarget}/index.ts`,
    `${baseTarget}/index.js`,
  ];
  for (const candidate of candidates) {
    const found = fileMap.get(candidate);
    if (found) return found;
  }
  return null;
}

interface DiscoveredTest {
  id: string;
  title: string;
  fullName: string;
  skip: boolean;
  fn: () => unknown | Promise<unknown>;
  beforeEachFns: Array<() => unknown | Promise<unknown>>;
  afterEachFns: Array<() => unknown | Promise<unknown>>;
}

export async function runWorkspaceTestSuites(
  params: {
    files: IncomingWorkspaceFile[];
    targetSuitePaths?: string[];
    includeIntegritySuite?: boolean;
    filterPattern?: string;
  },
  emit: (event: RunnerStreamEvent) => void,
  isAborted: () => boolean
) {
  const runId = `run-${Date.now()}`;
  const runStartMs = Date.now();

  const normalizedFiles = params.files.map((f) => ({
    ...f,
    path: f.path.replace(/^\/+/, '').replace(/\\/g, '/'),
  }));
  const fileMap = new Map(normalizedFiles.map((f) => [f.path, f]));

  const discoveredUnitFiles = normalizedFiles
    .filter((f) => isWorkspaceTestFile(f.path))
    .sort((a, b) => a.path.localeCompare(b.path));

  const targetSet =
    Array.isArray(params.targetSuitePaths) && params.targetSuitePaths.length > 0
      ? new Set(params.targetSuitePaths)
      : null;

  const suitesToRun: Array<{
    id: string;
    name: string;
    filePath: string;
    kind: 'unit' | 'integrity';
    file?: IncomingWorkspaceFile;
  }> = [];

  for (const tf of discoveredUnitFiles) {
    if (!targetSet || targetSet.has(tf.path)) {
      suitesToRun.push({
        id: `suite:${tf.path}`,
        name: path.posix.basename(tf.path),
        filePath: tf.path,
        kind: 'unit',
        file: tf,
      });
    }
  }

  const includeIntegrity =
    params.includeIntegritySuite !== false &&
    (!targetSet || targetSet.has('__integrity__'));

  if (includeIntegrity) {
    suitesToRun.push({
      id: 'suite:__integrity__',
      name: 'Workspace Integrity & SDK Compliance',
      filePath: '__integrity__',
      kind: 'integrity',
    });
  }

  emit({
    type: 'run-start',
    runId,
    suites: suitesToRun.map(({ id, name, filePath, kind }) => ({ id, name, filePath, kind })),
  });

  let totalPassed = 0;
  let totalFailed = 0;
  let totalSkipped = 0;
  let totalTests = 0;
  const filterLower = (params.filterPattern || '').trim().toLowerCase();

  for (const suite of suitesToRun) {
    if (isAborted()) break;
    const suiteStartMs = Date.now();
    emit({
      type: 'suite-start',
      suiteId: suite.id,
      filePath: suite.filePath,
      name: suite.name,
      kind: suite.kind,
    });
    await flushEventLoop();

    let suitePassed = 0;
    let suiteFailed = 0;
    let suiteSkipped = 0;

    if (suite.kind === 'integrity') {
      const integrityChecks: Array<{
        id: string;
        title: string;
        fn: () => void | Promise<void>;
      }> = [
        {
          id: 'int-syntax',
          title: 'Transpiles all TypeScript modules and parses JSON configs without syntax errors',
          fn: () => {
            for (const f of normalizedFiles) {
              if (f.path.endsWith('.json')) {
                try {
                  JSON.parse(f.content);
                } catch (err) {
                  throw new Error(
                    `Invalid JSON in ${f.path}: ${err instanceof Error ? err.message : String(err)}`
                  );
                }
              } else if (f.path.endsWith('.ts') || f.path.endsWith('.tsx')) {
                try {
                  esbuild.transformSync(f.content, {
                    loader: f.path.endsWith('.tsx') ? 'tsx' : 'ts',
                    sourcefile: f.path,
                  });
                } catch (err) {
                  throw new Error(
                    `Syntax error in ${f.path}: ${err instanceof Error ? err.message : String(err)}`
                  );
                }
              }
            }
            emit({
              type: 'log',
              suiteId: suite.id,
              level: 'info',
              text: `Verified syntax across ${normalizedFiles.length} workspace files.`,
            });
          },
        },
        {
          id: 'int-schema',
          title: 'Validates schemas/review.schema.json response_format contract',
          fn: () => {
            const schemaFile = fileMap.get('schemas/review.schema.json');
            if (!schemaFile) {
              throw new Error('Missing schemas/review.schema.json in workspace.');
            }
            const parsed = JSON.parse(schemaFile.content);
            assert.strictEqual(parsed.type, 'object', 'Schema root type must be "object".');
            assert.ok(
              parsed.properties && Object.keys(parsed.properties).length >= 2,
              'Schema must define at least 2 properties.'
            );
            assert.ok(
              Array.isArray(parsed.required) && parsed.required.length >= 1,
              'Schema must define a non-empty required array.'
            );
          },
        },
        {
          id: 'int-config',
          title: 'Confirms workspace.config.json uses @google/genai & Interactions API',
          fn: () => {
            const cfgFile = fileMap.get('workspace.config.json');
            if (!cfgFile) {
              throw new Error('Missing workspace.config.json in workspace.');
            }
            const cfg = JSON.parse(cfgFile.content);
            assert.strictEqual(cfg?.agent?.sdk, '@google/genai');
            assert.strictEqual(cfg?.agent?.interaction_mode, 'interactions');
          },
        },
        {
          id: 'int-sdk-audit',
          title: 'Audits production modules for deprecated google-generativeai or gemini-1.5 patterns',
          fn: () => {
            const violations: string[] = [];
            for (const f of normalizedFiles) {
              if (!f.path.endsWith('.ts') && !f.path.endsWith('.tsx')) continue;
              if (f.path.includes('legacy-migration') || isWorkspaceTestFile(f.path)) continue;
              if (
                f.content.includes('@google/generative-ai') ||
                f.content.includes('google-generativeai') ||
                f.content.includes('gemini-1.5')
              ) {
                violations.push(f.path);
              }
            }
            if (violations.length > 0) {
              throw new Error(
                `Deprecated Gemini SDK or gemini-1.5 reference found in: ${violations.join(', ')}`
              );
            }
          },
        },
      ];

      for (const check of integrityChecks) {
        if (isAborted()) break;
        if (filterLower && !check.title.toLowerCase().includes(filterLower)) {
          continue;
        }
        totalTests += 1;
        emit({
          type: 'test-start',
          suiteId: suite.id,
          testId: check.id,
          title: check.title,
          fullName: `${suite.name} > ${check.title}`,
        });
        await flushEventLoop();

        const t0 = Date.now();
        try {
          await check.fn();
          const dur = Date.now() - t0;
          suitePassed += 1;
          totalPassed += 1;
          emit({
            type: 'test-result',
            suiteId: suite.id,
            testId: check.id,
            title: check.title,
            fullName: `${suite.name} > ${check.title}`,
            status: 'passed',
            durationMs: dur,
          });
        } catch (err) {
          const dur = Date.now() - t0;
          suiteFailed += 1;
          totalFailed += 1;
          emit({
            type: 'test-result',
            suiteId: suite.id,
            testId: check.id,
            title: check.title,
            fullName: `${suite.name} > ${check.title}`,
            status: 'failed',
            durationMs: dur,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }
    } else if (suite.file) {
      // Compile & run workspace unit test file in isolated VM sandbox
      const moduleCache = new Map<string, any>();
      const suiteStack: Array<{
        name: string;
        skip: boolean;
        beforeEach: Array<() => unknown | Promise<unknown>>;
        afterEach: Array<() => unknown | Promise<unknown>>;
      }> = [];
      const collectedTests: DiscoveredTest[] = [];
      const beforeAllFns: Array<() => unknown | Promise<unknown>> = [];
      const afterAllFns: Array<() => unknown | Promise<unknown>> = [];

      const expectFn = createExpect();
      const mockRegistry = new Map<string, any>();

      const registerTest = (title: string, fn: () => unknown | Promise<unknown>, skip = false) => {
        const prefix = suiteStack.map((s) => s.name).join(' > ');
        const fullName = prefix ? `${prefix} > ${title}` : title;
        const inheritedSkip = skip || suiteStack.some((s) => s.skip);
        collectedTests.push({
          id: `${suite.id}::${collectedTests.length}`,
          title,
          fullName,
          skip: inheritedSkip,
          fn,
          beforeEachFns: suiteStack.flatMap((s) => s.beforeEach),
          afterEachFns: [...suiteStack].reverse().flatMap((s) => s.afterEach),
        });
      };

      const describeFn: any = (name: string, body: () => void) => {
        const frame = {
          name,
          skip: false,
          beforeEach: [] as Array<() => unknown | Promise<unknown>>,
          afterEach: [] as Array<() => unknown | Promise<unknown>>,
        };
        suiteStack.push(frame);
        try {
          body();
        } finally {
          suiteStack.pop();
        }
      };
      describeFn.skip = (name: string, body: () => void) => {
        const frame = {
          name,
          skip: true,
          beforeEach: [] as Array<() => unknown | Promise<unknown>>,
          afterEach: [] as Array<() => unknown | Promise<unknown>>,
        };
        suiteStack.push(frame);
        try {
          body();
        } finally {
          suiteStack.pop();
        }
      };

      const itFn: any = (title: string, fn: () => unknown | Promise<unknown>) =>
        registerTest(title, fn, false);
      itFn.skip = (title: string, fn: () => unknown | Promise<unknown>) =>
        registerTest(title, fn, true);

      const sandboxConsole = {
        log: (...args: unknown[]) =>
          emit({
            type: 'log',
            suiteId: suite.id,
            level: 'info',
            text: args.map((a) => (typeof a === 'string' ? a : formatVal(a))).join(' '),
          }),
        info: (...args: unknown[]) =>
          emit({
            type: 'log',
            suiteId: suite.id,
            level: 'info',
            text: args.map((a) => (typeof a === 'string' ? a : formatVal(a))).join(' '),
          }),
        warn: (...args: unknown[]) =>
          emit({
            type: 'log',
            suiteId: suite.id,
            level: 'warn',
            text: args.map((a) => (typeof a === 'string' ? a : formatVal(a))).join(' '),
          }),
        error: (...args: unknown[]) =>
          emit({
            type: 'log',
            suiteId: suite.id,
            level: 'error',
            text: args.map((a) => (typeof a === 'string' ? a : formatVal(a))).join(' '),
          }),
      };

      const viHelper = {
        fn: createSpy,
        mock: (modName: string, factory?: () => any) => {
          if (factory) mockRegistry.set(modName, factory());
        },
      };

      const executeModule = (modFile: IncomingWorkspaceFile): any => {
        if (moduleCache.has(modFile.path)) {
          return moduleCache.get(modFile.path).exports;
        }
        const modObj = { exports: {} as any };
        moduleCache.set(modFile.path, modObj);

        if (modFile.path.endsWith('.json')) {
          modObj.exports = JSON.parse(modFile.content);
          return modObj.exports;
        }

        const compiled = esbuild.transformSync(modFile.content, {
          loader: modFile.path.endsWith('.tsx')
            ? 'tsx'
            : modFile.path.endsWith('.ts')
            ? 'ts'
            : 'js',
          format: 'cjs',
          target: 'node20',
          sourcefile: modFile.path,
        });

        const localRequire = (specifier: string) => {
          if (mockRegistry.has(specifier)) {
            return mockRegistry.get(specifier);
          }
          if (specifier === 'node:assert' || specifier === 'assert') {
            return assert;
          }
          if (specifier === 'vitest') {
            return {
              describe: describeFn,
              it: itFn,
              test: itFn,
              expect: expectFn,
              beforeEach: (fn: () => unknown) => suiteStack.at(-1)?.beforeEach.push(fn),
              afterEach: (fn: () => unknown) => suiteStack.at(-1)?.afterEach.push(fn),
              beforeAll: (fn: () => unknown) => beforeAllFns.push(fn),
              afterAll: (fn: () => unknown) => afterAllFns.push(fn),
              vi: viHelper,
            };
          }
          if (specifier === '@google/genai') {
            return {
              Type: {
                OBJECT: 'OBJECT',
                STRING: 'STRING',
                NUMBER: 'NUMBER',
                BOOLEAN: 'BOOLEAN',
                ARRAY: 'ARRAY',
              },
              GoogleGenAI: class MockGoogleGenAI {
                interactions = {
                  create: async () => ({
                    id: 'int-mock-1',
                    output_text: JSON.stringify({
                      summary: 'Mock interaction output',
                      riskLevel: 'low',
                      findings: [],
                    }),
                  }),
                };
              },
            };
          }

          const resolved = resolveWorkspaceImport(modFile.path, specifier, fileMap);
          if (resolved) {
            return executeModule(resolved);
          }
          throw new Error(`Cannot find module '${specifier}' imported from '${modFile.path}'`);
        };

        const sandboxGlobals: Record<string, any> = {
          module: modObj,
          exports: modObj.exports,
          require: localRequire,
          process: {
            env: { ...process.env, GEMINI_API_KEY: process.env.GEMINI_API_KEY || 'test-env-key' },
          },
          console: sandboxConsole,
          describe: describeFn,
          it: itFn,
          test: itFn,
          expect: expectFn,
          vi: viHelper,
          jest: viHelper,
          beforeEach: (fn: () => unknown) => suiteStack.at(-1)?.beforeEach.push(fn),
          afterEach: (fn: () => unknown) => suiteStack.at(-1)?.afterEach.push(fn),
          beforeAll: (fn: () => unknown) => beforeAllFns.push(fn),
          afterAll: (fn: () => unknown) => afterAllFns.push(fn),
          setTimeout,
          clearTimeout,
          Promise,
          URL,
          Buffer,
        };

        const context = vm.createContext(sandboxGlobals);
        const wrapper = `(function(exports, require, module) {\n${compiled.code}\n})`;
        const compiledFn = vm.runInContext(wrapper, context, { filename: modFile.path });
        compiledFn(modObj.exports, localRequire, modObj);
        return modObj.exports;
      };

      try {
        executeModule(suite.file);

        for (const hook of beforeAllFns) {
          await hook();
        }

        for (const testCase of collectedTests) {
          if (isAborted()) break;
          if (filterLower && !testCase.fullName.toLowerCase().includes(filterLower)) {
            continue;
          }

          totalTests += 1;
          emit({
            type: 'test-start',
            suiteId: suite.id,
            testId: testCase.id,
            title: testCase.title,
            fullName: testCase.fullName,
          });
          await flushEventLoop();

          if (testCase.skip) {
            suiteSkipped += 1;
            totalSkipped += 1;
            emit({
              type: 'test-result',
              suiteId: suite.id,
              testId: testCase.id,
              title: testCase.title,
              fullName: testCase.fullName,
              status: 'skipped',
              durationMs: 0,
            });
            continue;
          }

          const t0 = Date.now();
          try {
            for (const bh of testCase.beforeEachFns) {
              await bh();
            }
            await testCase.fn();
            for (const ah of testCase.afterEachFns) {
              await ah();
            }
            const dur = Date.now() - t0;
            suitePassed += 1;
            totalPassed += 1;
            emit({
              type: 'test-result',
              suiteId: suite.id,
              testId: testCase.id,
              title: testCase.title,
              fullName: testCase.fullName,
              status: 'passed',
              durationMs: dur,
            });
          } catch (err) {
            const dur = Date.now() - t0;
            suiteFailed += 1;
            totalFailed += 1;
            emit({
              type: 'test-result',
              suiteId: suite.id,
              testId: testCase.id,
              title: testCase.title,
              fullName: testCase.fullName,
              status: 'failed',
              durationMs: dur,
              error: err instanceof Error ? err.message : String(err),
            });
          }
        }

        for (const hook of afterAllFns) {
          await hook();
        }
      } catch (suiteErr) {
        totalTests += 1;
        suiteFailed += 1;
        totalFailed += 1;
        const errId = `${suite.id}::compile-err`;
        const errTitle = `Load & compile ${suite.filePath}`;
        emit({
          type: 'test-start',
          suiteId: suite.id,
          testId: errId,
          title: errTitle,
          fullName: errTitle,
        });
        emit({
          type: 'test-result',
          suiteId: suite.id,
          testId: errId,
          title: errTitle,
          fullName: errTitle,
          status: 'failed',
          durationMs: Date.now() - suiteStartMs,
          error: suiteErr instanceof Error ? suiteErr.message : String(suiteErr),
        });
      }
    }

    emit({
      type: 'suite-complete',
      suiteId: suite.id,
      status: suiteFailed > 0 ? 'failed' : suitePassed > 0 ? 'passed' : 'skipped',
      durationMs: Date.now() - suiteStartMs,
      passedCount: suitePassed,
      failedCount: suiteFailed,
      skippedCount: suiteSkipped,
    });
  }

  emit({
    type: 'run-complete',
    runId,
    durationMs: Date.now() - runStartMs,
    passed: totalPassed,
    failed: totalFailed,
    skipped: totalSkipped,
    totalTests,
    status: totalFailed > 0 ? 'failed' : 'passed',
  });
}
