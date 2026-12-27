#!/usr/bin/env tsx
/**
 * Initializes a private portfolio data directory from `templates/`.
 * - Defaults to `./data`
 * - Creates `companies/` and `briefs/`
 * - Copies `templates/accounts.yaml` and `templates/transactions.csv`
 * - Refuses to overwrite existing files unless `--force` is passed
 * - Never reads or modifies `demo-data/`
 */

import fs from 'node:fs/promises';
import path from 'node:path';

interface InitOptions {
  targetDir: string;
  templatesDir: string;
  force: boolean;
}

async function exists(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

export async function initPortfolio(options: InitOptions): Promise<{
  created: string[];
  skipped: string[];
}> {
  const targetDir = path.resolve(options.targetDir);
  const templatesDir = path.resolve(options.templatesDir);

  if (!(await exists(templatesDir))) {
    throw new Error(`Finner ikke mal-mappen: ${templatesDir}`);
  }

  const filesToCopy = ['accounts.yaml', 'transactions.csv'];
  const existingTargets: string[] = [];

  for (const filename of filesToCopy) {
    const dest = path.join(targetDir, filename);
    if (await exists(dest)) {
      existingTargets.push(filename);
    }
  }

  if (existingTargets.length > 0 && !options.force) {
    throw new Error(
      `Målmappen ${targetDir} inneholder allerede: ${existingTargets.join(
        ', '
      )}. Kjør med --force for å overskrive eksisterende filer.`
    );
  }

  await fs.mkdir(path.join(targetDir, 'companies'), { recursive: true });
  await fs.mkdir(path.join(targetDir, 'briefs'), { recursive: true });

  const created: string[] = ['companies/', 'briefs/'];
  const skipped: string[] = [];

  for (const filename of filesToCopy) {
    const src = path.join(templatesDir, filename);
    const dest = path.join(targetDir, filename);

    if (!(await exists(src))) {
      skipped.push(filename);
      continue;
    }

    const content = await fs.readFile(src, 'utf8');
    await fs.writeFile(dest, content, 'utf8');
    created.push(filename);
  }

  // Ensure data/.gitignore ignores *.pdf so the private data repo stays lean
  const gitignorePath = path.join(targetDir, '.gitignore');
  const defaultGitignore = [
    '# Hold privat data-repo lett: PDF-rapporter lagres lokalt med source_url i metrics.yaml',
    '*.pdf',
    '.DS_Store',
    '',
  ].join('\n');

  if (!(await exists(gitignorePath))) {
    await fs.writeFile(gitignorePath, defaultGitignore, 'utf8');
    created.push('.gitignore');
  } else {
    const existingIgnore = await fs.readFile(gitignorePath, 'utf8');
    const lines = existingIgnore.split(/\r?\n/).map((l) => l.trim());
    if (!lines.includes('*.pdf')) {
      const updated = `${existingIgnore.trimEnd()}\n*.pdf\n`;
      await fs.writeFile(gitignorePath, updated, 'utf8');
      created.push('.gitignore (*.pdf)');
    }
  }

  return { created, skipped };
}

function parseCliArgs(argv: string[]): { force: boolean; dir?: string } {
  let force = false;
  let dir: string | undefined;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--force' || arg === '-f') {
      force = true;
    } else if (arg === '--dir' && i + 1 < argv.length) {
      dir = argv[i + 1];
      i += 1;
    } else if (arg.startsWith('--dir=')) {
      dir = arg.slice('--dir='.length);
    }
  }

  return { force, dir };
}

async function main(): Promise<void> {
  const { force, dir } = parseCliArgs(process.argv.slice(2));
  const root = process.cwd();
  const targetDir = dir ? path.resolve(root, dir) : path.resolve(root, 'data');
  const templatesDir = path.resolve(root, 'templates');

  try {
    const result = await initPortfolio({ targetDir, templatesDir, force });
    console.log(`Initialiserte porteføljemappe i ${targetDir}:`);
    for (const item of result.created) {
      console.log(`  + ${item}`);
    }
    console.log('\nTips: Start appen med `npm run dev` — den plukker automatisk opp ./data/.');
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`Feil: ${message}`);
    process.exit(1);
  }
}

// Run only when executed directly as a script
const isDirectExecution =
  typeof process !== 'undefined' &&
  process.argv[1] &&
  path.basename(process.argv[1]).startsWith('init-portfolio');

if (isDirectExecution) {
  void main();
}
