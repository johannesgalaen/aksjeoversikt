import fs from 'node:fs';
import path from 'node:path';
import type { DataDirInfo, DataSourceBadge } from './types';

export interface ResolveDataDirOptions {
  cwd?: string;
  envDataDir?: string | undefined;
}

function isExistingDirectory(dirPath: string): boolean {
  try {
    return fs.statSync(dirPath).isDirectory();
  } catch {
    return false;
  }
}

function hasPortfolioData(dirPath: string): boolean {
  if (!isExistingDirectory(dirPath)) {
    return false;
  }
  const hasAccounts = fs.existsSync(path.join(dirPath, 'accounts.yaml'));
  const hasCompanies = isExistingDirectory(path.join(dirPath, 'companies'));
  return hasAccounts || hasCompanies;
}

/**
 * Resolves the active portfolio data directory in strict priority order:
 * 1. `DATA_DIR` environment variable (if set and directory exists)
 * 2. `./data` (if directory exists and contains `accounts.yaml` or `companies/`)
 * 3. `./demo-data` (fallback — works out of the box with zero API keys)
 */
export function resolveDataDir(options: ResolveDataDirOptions = {}): DataDirInfo {
  const cwd = options.cwd ?? process.cwd();
  const envDirRaw =
    options.envDataDir !== undefined ? options.envDataDir : process.env.DATA_DIR;

  if (envDirRaw && envDirRaw.trim().length > 0) {
    const resolvedEnv = path.resolve(cwd, envDirRaw.trim());
    if (isExistingDirectory(resolvedEnv)) {
      return {
        dir: resolvedEnv,
        isDemo: false,
        source: 'env',
      };
    }
  }

  const localDataDir = path.resolve(cwd, 'data');
  if (hasPortfolioData(localDataDir)) {
    return {
      dir: localDataDir,
      isDemo: false,
      source: 'data',
    };
  }

  const demoDir = path.resolve(cwd, 'demo-data');
  return {
    dir: demoDir,
    isDemo: true,
    source: 'demo',
  };
}

export function getDataSourceBadge(info: DataDirInfo): DataSourceBadge {
  if (info.source === 'demo') {
    return {
      isDemo: true,
      source: 'demo',
      label: 'Demo-data',
    };
  }
  if (info.source === 'env') {
    return {
      isDemo: false,
      source: 'env',
      label: 'DATA_DIR',
    };
  }
  return {
    isDemo: false,
    source: 'data',
    label: 'Lokal portefølje',
  };
}

/**
 * Validates and normalizes a company ticker for safe use as a filesystem directory name.
 * Rejects path traversal, path separators, null bytes, and invalid characters.
 */
export function sanitizeTicker(ticker: string): string {
  const trimmed = ticker.trim().toUpperCase();
  if (
    !trimmed ||
    trimmed.length > 24 ||
    trimmed.includes('..') ||
    trimmed.includes('/') ||
    trimmed.includes('\\') ||
    trimmed.includes('\0') ||
    !/^[A-Z0-9][A-Z0-9._-]{0,23}$/.test(trimmed)
  ) {
    throw new Error(`Ugyldig ticker for filsti: "${ticker}"`);
  }
  return trimmed;
}

/**
 * Validates a quarterly period identifier (e.g. "2026-Q3") for safe use in filenames.
 */
export function sanitizePeriod(period: string): string {
  const trimmed = period.trim();
  if (
    !trimmed ||
    trimmed.length > 20 ||
    trimmed.includes('..') ||
    trimmed.includes('/') ||
    trimmed.includes('\\') ||
    trimmed.includes('\0') ||
    !/^[A-Za-z0-9][A-Za-z0-9_-]{1,19}$/.test(trimmed)
  ) {
    throw new Error(`Ugyldig kvartalsperiode for filsti: "${period}"`);
  }
  return trimmed;
}

/**
 * Validates a plain filename (basename only, no directories or traversal).
 */
export function sanitizeFilename(filename: string): string {
  const trimmed = filename.trim();
  if (
    !trimmed ||
    trimmed.length > 128 ||
    trimmed.includes('..') ||
    trimmed.includes('/') ||
    trimmed.includes('\\') ||
    trimmed.includes('\0') ||
    trimmed.startsWith('.') ||
    path.basename(trimmed) !== trimmed ||
    !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(trimmed)
  ) {
    throw new Error(`Ugyldig filnavn: "${filename}"`);
  }
  return trimmed;
}

/**
 * Resolves a subpath inside `baseDir` and guarantees it cannot escape `baseDir`.
 */
export function assertSafeSubpath(baseDir: string, ...segments: string[]): string {
  for (const segment of segments) {
    if (segment.includes('\0')) {
      throw new Error('Null-byte ikke tillatt i filsti');
    }
  }
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(resolvedBase, ...segments);
  const relative = path.relative(resolvedBase, resolvedTarget);
  if (
    relative.startsWith('..') ||
    path.isAbsolute(relative)
  ) {
    throw new Error(`Ulovlig filsti utenfor datamappe: "${segments.join('/')}"`);
  }
  return resolvedTarget;
}
