import JSZip from 'jszip';

export type SuiteBundleLayout = 'merged' | 'multi-file';
export type SuiteExportFormat = 'zip' | 'merged-ts' | 'json-manifest' | 'markdown';

export interface SuiteExportConfig {
  layout: SuiteBundleLayout;
  includeVitestConfig: boolean;
  includeReadme: boolean;
  includeManifest: boolean;
}

export interface CustomTestSuiteGroup {
  id: string;
  name: string;
  description: string;
  outputPath: string;
  memberTestPaths: string[];
  exportConfig: SuiteExportConfig;
  createdAt: string;
  updatedAt: string;
}

export interface TestSuiteMemberSource {
  testPath: string;
  sourcePath: string;
  testCode: string;
  rationale?: string;
  testCasesCovered?: string[];
  syntaxValid?: boolean;
  isGenerated?: boolean;
}

export interface SuiteExportResult {
  filename: string;
  entryCount: number;
  sizeBytes: number;
}

const STORAGE_PREFIX = 'kestrel.customTestSuites.v1.';

export const DEFAULT_SUITE_EXPORT_CONFIG: SuiteExportConfig = {
  layout: 'multi-file',
  includeVitestConfig: true,
  includeReadme: true,
  includeManifest: true,
};

export function slugifySuiteName(name: string): string {
  const clean = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return clean || 'custom-test-suite';
}

export function normalizeSuiteOutputPath(rawPath: string, fallbackName: string): string {
  const clean = rawPath
    .replace(/\\/g, '/')
    .trim()
    .replace(/^\/+/, '');
  if (!clean) {
    return `tests/suites/${slugifySuiteName(fallbackName)}.test.ts`;
  }
  if (/\.(test|spec)\.(ts|tsx|js|jsx|mjs|cjs)$/i.test(clean)) {
    return clean;
  }
  if (/\.(ts|tsx|js|jsx|mjs|cjs)$/i.test(clean)) {
    return clean.replace(/\.(ts|tsx|js|jsx|mjs|cjs)$/i, '.test.$1');
  }
  return `${clean.replace(/\/+$/, '')}.test.ts`;
}

function normalizePosixSegments(rawPath: string): string[] {
  const parts = rawPath.replace(/\\/g, '/').split('/');
  const out: string[] = [];
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (out.length > 0 && out[out.length - 1] !== '..') {
        out.pop();
      } else {
        out.push('..');
      }
    } else {
      out.push(part);
    }
  }
  return out;
}

function dirnamePosix(filePath: string): string {
  const segs = normalizePosixSegments(filePath);
  segs.pop();
  return segs.join('/');
}

function resolvePosixPath(baseDir: string, relativeSpecifier: string): string {
  const baseSegs = baseDir ? normalizePosixSegments(baseDir) : [];
  const relSegs = relativeSpecifier.replace(/\\/g, '/').split('/');
  const combined = [...baseSegs];
  for (const part of relSegs) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (combined.length > 0) combined.pop();
    } else {
      combined.push(part);
    }
  }
  return combined.join('/');
}

function computeRelativePosix(fromDir: string, targetPath: string): string {
  const fromSegs = fromDir ? normalizePosixSegments(fromDir) : [];
  const toSegs = normalizePosixSegments(targetPath);

  let common = 0;
  while (
    common < fromSegs.length &&
    common < toSegs.length &&
    fromSegs[common] === toSegs[common]
  ) {
    common++;
  }

  const upCount = fromSegs.length - common;
  const relParts = [
    ...Array.from({ length: upCount }, () => '..'),
    ...toSegs.slice(common),
  ];
  const joined = relParts.join('/');
  if (!joined.startsWith('.')) {
    return `./${joined}`;
  }
  return joined;
}

export function rewriteRelativeImportSpecifier(
  originalFilePath: string,
  targetMergedFilePath: string,
  specifier: string
): string {
  if (!specifier.startsWith('.')) return specifier;
  const origDir = dirnamePosix(originalFilePath);
  const resolvedTarget = resolvePosixPath(origDir, specifier);
  const mergedDir = dirnamePosix(targetMergedFilePath);
  return computeRelativePosix(mergedDir, resolvedTarget);
}

interface ParsedMemberCode {
  vitestNamedImports: Set<string>;
  otherImports: string[];
  viMocks: string[];
  body: string;
}

function parseMemberModule(
  member: TestSuiteMemberSource,
  targetOutputPath: string
): ParsedMemberCode {
  const lines = member.testCode.replace(/\r\n/g, '\n').split('\n');
  const vitestNamedImports = new Set<string>();
  const otherImports: string[] = [];
  const viMocks: string[] = [];
  const bodyLines: string[] = [];

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    // Multi-line or single-line ES import statement
    if (/^import\s+/.test(trimmed)) {
      const importLines = [line];
      while (
        !/;\s*$/.test(importLines[importLines.length - 1].trim()) &&
        !/from\s+['"][^'"]+['"]\s*$/.test(importLines[importLines.length - 1].trim()) &&
        i + 1 < lines.length
      ) {
        i++;
        importLines.push(lines[i]);
      }
      const fullStmt = importLines.join('\n').trim();
      const vitestNamedMatch = fullStmt.match(
        /^import\s+\{([^}]+)\}\s+from\s+['"]vitest['"]\s*;?$/
      );
      if (vitestNamedMatch) {
        vitestNamedMatch[1]
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
          .forEach((sym) => vitestNamedImports.add(sym));
      } else {
        const rewritten = fullStmt.replace(
          /(from\s+['"])(\.[^'"]+)(['"])/,
          (_m, prefix: string, spec: string, suffix: string) =>
            `${prefix}${rewriteRelativeImportSpecifier(member.testPath, targetOutputPath, spec)}${suffix}`
        );
        otherImports.push(rewritten.endsWith(';') ? rewritten : `${rewritten};`);
      }
      i++;
      continue;
    }

    // Hoisted vi.mock(...) top-level blocks
    if (/^vi\.mock\s*\(/.test(trimmed)) {
      const mockLines = [line];
      let parenDepth =
        (line.match(/\(/g)?.length ?? 0) - (line.match(/\)/g)?.length ?? 0);
      while (parenDepth > 0 && i + 1 < lines.length) {
        i++;
        const nextLine = lines[i];
        mockLines.push(nextLine);
        parenDepth +=
          (nextLine.match(/\(/g)?.length ?? 0) - (nextLine.match(/\)/g)?.length ?? 0);
      }
      const fullMock = mockLines
        .join('\n')
        .replace(
          /(vi\.mock\s*\(\s*['"])(\.[^'"]+)(['"])/,
          (_m, prefix: string, spec: string, suffix: string) =>
            `${prefix}${rewriteRelativeImportSpecifier(member.testPath, targetOutputPath, spec)}${suffix}`
        );
      viMocks.push(fullMock);
      i++;
      continue;
    }

    bodyLines.push(line);
    i++;
  }

  return {
    vitestNamedImports,
    otherImports,
    viMocks,
    body: bodyLines.join('\n').trim(),
  };
}

export function compileMergedTestSuiteCode(
  groupName: string,
  targetOutputPath: string,
  members: TestSuiteMemberSource[]
): string {
  const vitestPrimitives = new Set<string>(['describe']);
  const uniqueOtherImports: string[] = [];
  const seenImports = new Set<string>();
  const uniqueMocks: string[] = [];
  const seenMocks = new Set<string>();
  const scopedBlocks: string[] = [];

  for (const member of members) {
    const parsed = parseMemberModule(member, targetOutputPath);
    parsed.vitestNamedImports.forEach((sym) => vitestPrimitives.add(sym));

    for (const imp of parsed.otherImports) {
      if (!seenImports.has(imp)) {
        seenImports.add(imp);
        uniqueOtherImports.push(imp);
      }
    }

    for (const m of parsed.viMocks) {
      if (!seenMocks.has(m)) {
        seenMocks.add(m);
        uniqueMocks.push(m);
      }
    }

    if (parsed.body) {
      const indentedBody = parsed.body
        .split('\n')
        .map((l) => (l.trim() ? `  ${l}` : ''))
        .join('\n');
      const safeLabel = member.testPath.replace(/'/g, "\\'");
      scopedBlocks.push(
        `// Source: ${member.sourcePath} (${member.testPath})\n` +
          `describe('${safeLabel}', () => {\n${indentedBody}\n});`
      );
    }
  }

  const orderedVitest = Array.from(vitestPrimitives).sort();
  const sections: string[] = [
    `/* Consolidated Test Suite: ${groupName} */`,
    `import { ${orderedVitest.join(', ')} } from 'vitest';`,
  ];

  if (uniqueOtherImports.length > 0) {
    sections.push(uniqueOtherImports.join('\n'));
  }

  if (uniqueMocks.length > 0) {
    sections.push(uniqueMocks.join('\n\n'));
  }

  const safeGroupName = groupName.replace(/'/g, "\\'");
  if (scopedBlocks.length > 0) {
    const nested = scopedBlocks
      .join('\n\n')
      .split('\n')
      .map((l) => (l.trim() ? `  ${l}` : ''))
      .join('\n');
    sections.push(`describe('Suite: ${safeGroupName}', () => {\n${nested}\n});`);
  } else {
    sections.push(`describe('Suite: ${safeGroupName}', () => {});`);
  }

  return sections.join('\n\n') + '\n';
}

export function buildSuiteManifestPayload(
  group: CustomTestSuiteGroup,
  members: TestSuiteMemberSource[],
  projectName?: string
) {
  return {
    format: 'kestrel-test-suite',
    version: '1.0',
    exportedAt: new Date().toISOString(),
    projectName: projectName || 'Kestrel Workspace',
    suite: {
      id: group.id,
      name: group.name,
      description: group.description,
      outputPath: group.outputPath,
      layout: group.exportConfig.layout,
      memberCount: members.length,
      totalCases: members.reduce((acc, m) => acc + (m.testCasesCovered?.length || 0), 0),
    },
    members: members.map((m, idx) => ({
      order: idx + 1,
      testPath: m.testPath,
      sourcePath: m.sourcePath,
      syntaxValid: m.syntaxValid ?? true,
      rationale: m.rationale || '',
      testCasesCovered: m.testCasesCovered || [],
    })),
  };
}

export function buildSuiteMarkdownReport(
  group: CustomTestSuiteGroup,
  members: TestSuiteMemberSource[],
  projectName?: string
): string {
  const lines: string[] = [
    `# Test Suite: ${group.name}`,
    '',
    group.description ? `${group.description}\n` : '',
    `- **Project:** ${projectName || 'Kestrel Workspace'}`,
    `- **Bundle Layout:** ${group.exportConfig.layout === 'merged' ? `Merged (${group.outputPath})` : 'Multi-file directory layout'}`,
    `- **Member Suites:** ${members.length}`,
    `- **Exported:** ${new Date().toISOString()}`,
    '',
    '## Included Unit Test Files',
    '',
  ];

  for (const m of members) {
    lines.push(`### \`${m.testPath}\` (target: \`${m.sourcePath}\`)`);
    if (m.rationale) {
      lines.push('');
      lines.push(m.rationale);
    }
    if (m.testCasesCovered && m.testCasesCovered.length > 0) {
      lines.push('');
      for (const tc of m.testCasesCovered) {
        lines.push(`- ${tc}`);
      }
    }
    lines.push('');
  }

  return lines.filter((line, idx, arr) => !(line === '' && arr[idx - 1] === '')).join('\n');
}

function buildVitestConfigSource(includePattern: string): string {
  return [
    "import { defineConfig } from 'vitest/config';",
    '',
    'export default defineConfig({',
    '  test: {',
    `    include: ['${includePattern}'],`,
    "    environment: 'node',",
    '  },',
    '});',
    '',
  ].join('\n');
}

function buildSuitePackageJson(suiteSlug: string): string {
  return (
    JSON.stringify(
      {
        name: suiteSlug,
        version: '1.0.0',
        private: true,
        type: 'module',
        scripts: {
          test: 'vitest run',
          'test:watch': 'vitest',
        },
        devDependencies: {
          vitest: '^3.0.0',
          typescript: '^5.7.0',
        },
      },
      null,
      2
    ) + '\n'
  );
}

export function downloadTextFile(
  filename: string,
  content: string,
  mimeType = 'text/plain;charset=utf-8'
): number {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  return blob.size;
}

export async function exportCustomSuiteAsZip(
  group: CustomTestSuiteGroup,
  members: TestSuiteMemberSource[],
  projectName?: string
): Promise<SuiteExportResult> {
  const zip = new JSZip();
  const slug = slugifySuiteName(group.name);
  let entryCount = 0;

  if (group.exportConfig.layout === 'merged') {
    const normalizedOut = normalizeSuiteOutputPath(group.outputPath, group.name);
    const mergedCode = compileMergedTestSuiteCode(group.name, normalizedOut, members);
    zip.file(normalizedOut, mergedCode);
    entryCount++;
  } else {
    for (const m of members) {
      const cleanPath = m.testPath.replace(/^\/+/, '');
      zip.file(cleanPath, m.testCode);
      entryCount++;
    }
  }

  if (group.exportConfig.includeVitestConfig) {
    const includeGlob =
      group.exportConfig.layout === 'merged'
        ? normalizeSuiteOutputPath(group.outputPath, group.name)
        : '**/*.{test,spec}.{ts,tsx,js,jsx,mjs,cjs}';
    zip.file('vitest.config.ts', buildVitestConfigSource(includeGlob));
    zip.file('package.json', buildSuitePackageJson(slug));
    entryCount += 2;
  }

  if (group.exportConfig.includeManifest) {
    const manifest = buildSuiteManifestPayload(group, members, projectName);
    zip.file('suite-manifest.json', JSON.stringify(manifest, null, 2) + '\n');
    entryCount++;
  }

  if (group.exportConfig.includeReadme) {
    const report = buildSuiteMarkdownReport(group, members, projectName);
    zip.file(
      'README.md',
      `${report}\n## Running Locally\n\n\`\`\`bash\nnpm install\nnpx vitest run\n\`\`\`\n`
    );
    entryCount++;
  }

  const blob = await zip.generateAsync({
    type: 'blob',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });

  const filename = `${slug}-suite.zip`;
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);

  return {
    filename,
    entryCount,
    sizeBytes: blob.size,
  };
}

export function loadCustomTestSuiteGroups(projectId: string): CustomTestSuiteGroup[] {
  if (typeof window === 'undefined' || !projectId) return [];
  try {
    const raw = window.localStorage.getItem(`${STORAGE_PREFIX}${projectId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is CustomTestSuiteGroup =>
        Boolean(item && typeof item.id === 'string' && typeof item.name === 'string')
    );
  } catch {
    return [];
  }
}

export function saveCustomTestSuiteGroups(
  projectId: string,
  groups: CustomTestSuiteGroup[]
): void {
  if (typeof window === 'undefined' || !projectId) return;
  try {
    window.localStorage.setItem(`${STORAGE_PREFIX}${projectId}`, JSON.stringify(groups));
  } catch {
    // Ignore storage quota errors
  }
}
