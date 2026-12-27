import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  assertSafeSubpath,
  getDataSourceBadge,
  resolveDataDir,
  sanitizeFilename,
  sanitizePeriod,
  sanitizeTicker,
} from '../data-dir';
import { initPortfolio } from '../../../scripts/init-portfolio';

const createdDirs: string[] = [];

async function makeTempDir(prefix = 'aksjeoversikt-test-'): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  createdDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (createdDirs.length > 0) {
    const dir = createdDirs.pop();
    if (dir) {
      await fs.rm(dir, { recursive: true, force: true });
    }
  }
});

describe('resolveDataDir', () => {
  it('prioritizes DATA_DIR env var when set and existing', async () => {
    const root = await makeTempDir();
    const customDir = path.join(root, 'custom-portfolio');
    const localDataDir = path.join(root, 'data');
    const demoDir = path.join(root, 'demo-data');

    await fs.mkdir(customDir, { recursive: true });
    await fs.mkdir(localDataDir, { recursive: true });
    await fs.mkdir(demoDir, { recursive: true });
    await fs.writeFile(path.join(localDataDir, 'accounts.yaml'), 'accounts: []\n');

    const res = resolveDataDir({ cwd: root, envDataDir: './custom-portfolio' });
    expect(res).toEqual({
      dir: customDir,
      isDemo: false,
      source: 'env',
    });
    expect(getDataSourceBadge(res).isDemo).toBe(false);
  });

  it('falls back to ./data when DATA_DIR is unset or missing and ./data contains accounts.yaml or companies/', async () => {
    const root = await makeTempDir();
    const localDataDir = path.join(root, 'data');
    await fs.mkdir(path.join(localDataDir, 'companies'), { recursive: true });

    const resMissingEnv = resolveDataDir({ cwd: root, envDataDir: './does-not-exist' });
    expect(resMissingEnv).toEqual({
      dir: localDataDir,
      isDemo: false,
      source: 'data',
    });

    const resNoEnv = resolveDataDir({ cwd: root, envDataDir: '' });
    expect(resNoEnv.source).toBe('data');
    expect(resNoEnv.isDemo).toBe(false);
  });

  it('falls back to ./demo-data when ./data does not exist or has no portfolio files', async () => {
    const root = await makeTempDir();
    const emptyDataDir = path.join(root, 'data');
    await fs.mkdir(emptyDataDir, { recursive: true });

    const res = resolveDataDir({ cwd: root, envDataDir: '' });
    expect(res).toEqual({
      dir: path.join(root, 'demo-data'),
      isDemo: true,
      source: 'demo',
    });
    expect(getDataSourceBadge(res)).toEqual({
      isDemo: true,
      source: 'demo',
      label: 'Demo-data',
    });
  });

  it('recognizes DATA_DIR=./demo-data as isDemo: true, source: demo so demo-data is NEVER mutated', async () => {
    const root = await makeTempDir();
    const demoDir = path.join(root, 'demo-data');
    await fs.mkdir(demoDir, { recursive: true });

    const res = resolveDataDir({ cwd: root, envDataDir: './demo-data' });
    expect(res).toEqual({
      dir: demoDir,
      isDemo: true,
      source: 'demo',
    });
    expect(getDataSourceBadge(res).isDemo).toBe(true);
  });
});

describe('path safety helpers', () => {
  it('accepts valid tickers and normalizes uppercase', () => {
    expect(sanitizeTicker('eqnr.ol')).toBe('EQNR.OL');
    expect(sanitizeTicker(' MSFT ')).toBe('MSFT');
    expect(sanitizeTicker('BRK-B')).toBe('BRK-B');
  });

  it('rejects path traversal and unsafe characters in tickers', () => {
    expect(() => sanitizeTicker('../etc/passwd')).toThrow();
    expect(() => sanitizeTicker('EQNR/..')).toThrow();
    expect(() => sanitizeTicker('EQNR\\OL')).toThrow();
    expect(() => sanitizeTicker('.hidden')).toThrow();
    expect(() => sanitizeTicker('EQ..NR')).toThrow();
    expect(() => sanitizeTicker('')).toThrow();
  });

  it('validates quarter periods and filenames safely', () => {
    expect(sanitizePeriod('2026-Q3')).toBe('2026-Q3');
    expect(() => sanitizePeriod('../2026-Q3')).toThrow();
    expect(() => sanitizePeriod('2026/Q3')).toThrow();

    expect(sanitizeFilename('2026-12-20-brief.md')).toBe('2026-12-20-brief.md');
    expect(() => sanitizeFilename('../secret.md')).toThrow();
    expect(() => sanitizeFilename('.env')).toThrow();
  });

  it('prevents directory escape in assertSafeSubpath', () => {
    const base = '/tmp/aksjeoversikt-base';
    expect(assertSafeSubpath(base, 'companies', 'EQNR.OL', 'company.yaml')).toBe(
      path.resolve(base, 'companies', 'EQNR.OL', 'company.yaml')
    );
    expect(() => assertSafeSubpath(base, '..', 'outside.yaml')).toThrow();
    expect(() => assertSafeSubpath(base, 'companies', '..', '..', 'etc')).toThrow();
    expect(() => assertSafeSubpath(base, 'bad\0file')).toThrow();
  });
});

describe('init-portfolio script', () => {
  it('copies templates to target dir, refuses overwrite without --force, and allows overwrite with --force', async () => {
    const targetDir = path.join(await makeTempDir(), 'my-portfolio');
    const templatesDir = path.resolve(process.cwd(), 'templates');

    const first = await initPortfolio({ targetDir, templatesDir, force: false });
    expect(first.created).toContain('accounts.yaml');
    expect(first.created).toContain('transactions.csv');
    expect(first.created).toContain('companies/');
    expect(first.created).toContain('briefs/');

    // Second run without --force must throw
    await expect(
      initPortfolio({ targetDir, templatesDir, force: false })
    ).rejects.toThrow(/--force/);

    // Second run with --force succeeds
    const forced = await initPortfolio({ targetDir, templatesDir, force: true });
    expect(forced.created).toContain('accounts.yaml');
  });
});
