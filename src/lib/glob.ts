import { WorkspaceFile } from '../types';

export interface GlobFilterResult {
  matches: WorkspaceFile[];
  isGlob: boolean;
  includePatterns: string[];
  excludePatterns: string[];
  error: string | null;
}

const GLOB_META_REGEX = /[*?[\]{}!]/;

export function hasGlobSyntax(pattern: string): boolean {
  return GLOB_META_REGEX.test(pattern);
}

// Splits a query string on commas (outside of `{...}` brace groups) into trimmed tokens.
// Examples:
//  - "src/**/*.ts, !**/*.test.ts" -> ["src/**/*.ts", "!**/*.test.ts"]
//  - "*.{ts,json}, !package.json" -> ["*.{ts,json}", "!package.json"]
export function splitGlobPatterns(rawQuery: string): string[] {
  const tokens: string[] = [];
  let current = '';
  let braceDepth = 0;
  let bracketDepth = 0;

  for (let i = 0; i < rawQuery.length; i++) {
    const ch = rawQuery[i];
    if (ch === '{') {
      braceDepth++;
      current += ch;
    } else if (ch === '}') {
      braceDepth = Math.max(0, braceDepth - 1);
      current += ch;
    } else if (ch === '[') {
      bracketDepth++;
      current += ch;
    } else if (ch === ']') {
      bracketDepth = Math.max(0, bracketDepth - 1);
      current += ch;
    } else if (ch === ',' && braceDepth === 0 && bracketDepth === 0) {
      const trimmed = current.trim();
      if (trimmed) tokens.push(trimmed);
      current = '';
    } else {
      current += ch;
    }
  }

  const tail = current.trim();
  if (tail) tokens.push(tail);
  return tokens;
}

function escapeRegexChar(ch: string): string {
  return ch.replace(/[.+^$|()\\]/g, '\\$&');
}

// Converts a single glob pattern into a case-insensitive RegExp.
// Supports:
//  - `**` across directories (including globstar directory segments)
//  - `*` within a single path segment
//  - `?` single non-slash character
//  - `{a,b,c}` brace alternation (supports nested braces)
//  - `[abc]`, `[a-z]`, `[!a-z]` character classes
export function globToRegExp(pattern: string): RegExp {
  const normalized = pattern.replace(/\\/g, '/').replace(/^\/+/, '');

  function convertSegment(src: string): string {
    let regex = '';
    let i = 0;

    while (i < src.length) {
      const ch = src[i];

      if (ch === '*') {
        // Check for globstar `**`
        if (src[i + 1] === '*') {
          // Consume consecutive stars
          while (src[i + 1] === '*') i++;
          const nextChar = src[i + 1];
          if (nextChar === '/') {
            // `**/` matches zero or more path segments
            regex += '(?:.*/)?';
            i += 2;
            continue;
          }
          // Trailing or standalone `**` matches anything including slashes
          regex += '.*';
          i++;
          continue;
        }
        // Single `*` matches anything except `/`
        regex += '[^/]*';
        i++;
        continue;
      }

      if (ch === '?') {
        regex += '[^/]';
        i++;
        continue;
      }

      if (ch === '[') {
        // Character class
        let j = i + 1;
        let cls = '[';
        if (src[j] === '!' || src[j] === '^') {
          cls += '^';
          j++;
        }
        if (src[j] === ']') {
          cls += '\\]';
          j++;
        }
        while (j < src.length && src[j] !== ']') {
          cls += src[j] === '\\' ? '\\\\' : src[j];
          j++;
        }
        if (j < src.length && src[j] === ']') {
          cls += ']';
          regex += cls;
          i = j + 1;
          continue;
        }
        // Unclosed bracket -> treat literally
        regex += '\\[';
        i++;
        continue;
      }

      if (ch === '{') {
        // Find matching closing brace accounting for nesting
        let depth = 1;
        let j = i + 1;
        const parts: string[] = [];
        let part = '';

        while (j < src.length && depth > 0) {
          const c = src[j];
          if (c === '{') {
            depth++;
            part += c;
          } else if (c === '}') {
            depth--;
            if (depth === 0) {
              parts.push(part);
              break;
            }
            part += c;
          } else if (c === ',' && depth === 1) {
            parts.push(part);
            part = '';
          } else {
            part += c;
          }
          j++;
        }

        if (depth === 0 && parts.length > 0) {
          regex += `(?:${parts.map((p) => convertSegment(p)).join('|')})`;
          i = j + 1;
          continue;
        }
        // Unclosed brace -> treat literally
        regex += '\\{';
        i++;
        continue;
      }

      regex += escapeRegexChar(ch);
      i++;
    }

    return regex;
  }

  const body = convertSegment(normalized);
  return new RegExp(`^${body}$`, 'i');
}

// Matches a single workspace file path against one non-negated pattern.
// - If the pattern has no glob syntax, performs a fast case-insensitive substring match.
// - If the pattern has glob syntax and no `/` (e.g. `*.ts`, `*.{ts,json}`), matches against
//   either the full path or the basename so users can filter by extension naturally.
// - If the pattern contains `/` (e.g. `src/*.ts` or `src/**/*.ts`), matches against the full path.
export function matchPathPattern(filePath: string, rawPattern: string): boolean {
  const normalizedPath = filePath.replace(/\\/g, '/').replace(/^\/+/, '');
  const pattern = rawPattern.trim().replace(/\\/g, '/').replace(/^\/+/, '');
  if (!pattern) return true;

  if (!hasGlobSyntax(pattern)) {
    return normalizedPath.toLowerCase().includes(pattern.toLowerCase());
  }

  const regex = globToRegExp(pattern);
  if (regex.test(normalizedPath)) {
    return true;
  }

  // If the pattern does not specify a directory separator, also allow basename match
  if (!pattern.includes('/')) {
    const basename = normalizedPath.split('/').pop() || normalizedPath;
    return regex.test(basename);
  }

  return false;
}

/**
 * Filters a list of WorkspaceFiles using one or more comma-separated glob / substring patterns.
 * Supports negation patterns prefixed with `!`.
 */
export function filterFilesByGlob(files: WorkspaceFile[], rawQuery: string): GlobFilterResult {
  const trimmed = rawQuery.trim();
  if (!trimmed) {
    return {
      matches: files,
      isGlob: false,
      includePatterns: [],
      excludePatterns: [],
      error: null,
    };
  }

  const tokens = splitGlobPatterns(trimmed);
  const includePatterns: string[] = [];
  const excludePatterns: string[] = [];

  for (const token of tokens) {
    if (token.startsWith('!')) {
      const stripped = token.slice(1).trim();
      if (stripped) excludePatterns.push(stripped);
    } else {
      includePatterns.push(token);
    }
  }

  const isGlob =
    excludePatterns.length > 0 ||
    tokens.length > 1 ||
    includePatterns.some((p) => hasGlobSyntax(p));

  try {
    // Validate regex compilation up-front for any glob patterns
    for (const pat of [...includePatterns, ...excludePatterns]) {
      if (hasGlobSyntax(pat)) {
        globToRegExp(pat);
      }
    }

    const matches = files.filter((file) => {
      const included =
        includePatterns.length === 0
          ? true
          : includePatterns.some((pat) => matchPathPattern(file.path, pat));

      if (!included) return false;

      const excluded = excludePatterns.some((pat) => matchPathPattern(file.path, pat));
      return !excluded;
    });

    return {
      matches,
      isGlob,
      includePatterns,
      excludePatterns,
      error: null,
    };
  } catch (err) {
    return {
      matches: [],
      isGlob,
      includePatterns,
      excludePatterns,
      error: err instanceof Error ? err.message : 'Invalid glob pattern',
    };
  }
}

export interface FileTreeFolderNode {
  kind: 'folder';
  name: string;
  path: string;
  children: FileTreeNode[];
  fileCount: number;
}

export interface FileTreeFileNode {
  kind: 'file';
  name: string;
  path: string;
  file: WorkspaceFile;
}

export type FileTreeNode = FileTreeFolderNode | FileTreeFileNode;

/**
 * Builds a sorted directory tree (folders first, then files, both alphabetical).
 */
export function buildFileTree(files: WorkspaceFile[]): FileTreeNode[] {
  const root: FileTreeFolderNode = {
    kind: 'folder',
    name: '',
    path: '',
    children: [],
    fileCount: 0,
  };

  for (const file of files) {
    const segments = file.path.replace(/^\/+/, '').split('/').filter(Boolean);
    if (segments.length === 0) continue;

    let current = root;
    for (let i = 0; i < segments.length; i++) {
      const seg = segments[i];
      const isLast = i === segments.length - 1;
      const segPath = segments.slice(0, i + 1).join('/');

      if (isLast) {
        current.children.push({
          kind: 'file',
          name: seg,
          path: segPath,
          file,
        });
      } else {
        let folder = current.children.find(
          (child): child is FileTreeFolderNode =>
            child.kind === 'folder' && child.name === seg
        );
        if (!folder) {
          folder = {
            kind: 'folder',
            name: seg,
            path: segPath,
            children: [],
            fileCount: 0,
          };
          current.children.push(folder);
        }
        current = folder;
      }
    }
  }

  function sortAndCount(node: FileTreeFolderNode): number {
    node.children.sort((a, b) => {
      if (a.kind !== b.kind) return a.kind === 'folder' ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
    let count = 0;
    for (const child of node.children) {
      if (child.kind === 'folder') {
        count += sortAndCount(child);
      } else {
        count += 1;
      }
    }
    node.fileCount = count;
    return count;
  }

  sortAndCount(root);
  return root.children;
}
