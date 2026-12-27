import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { initPortfolio } from '../../../scripts/init-portfolio';
import { getAiAssistAvailability } from '../../app/api/companies/[ticker]/thesis/ai-assist/route';
import {
  addCompany,
  mirrorThesisToBackupDir,
  readCompanyAsset,
  readQuarterDocumentFile,
  readQuartersMetrics,
  readThesis,
  readThesisMeta,
  saveCompanyAsset,
  saveQuarterDocumentFile,
} from '../storage';
import {
  assembleThesisMarkdown,
  buildRequiredThesisQuestionsTemplate,
  computeSimpleLineDiff,
  evaluateRequiredThesisQuestions,
  REQUIRED_THESIS_QUESTIONS,
  resolveThesisAssetUrls,
  restoreRelativeThesisAssetUrls,
  splitThesisMarkdown,
} from '../thesis-markdown';
import type { ThesisDocument } from '../types';

const createdDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'aksjeoversikt-files-'));
  createdDirs.push(dir);
  await fs.mkdir(path.join(dir, 'companies'), { recursive: true });
  return dir;
}

afterEach(async () => {
  while (createdDirs.length > 0) {
    const dir = createdDirs.pop();
    if (dir) await fs.rm(dir, { recursive: true, force: true });
  }
});

describe('thesis-markdown lossless round-trip', () => {
  it('preserves tables, ./assets/... images, callouts, custom sections, kill criteria, and decision log losslessly', () => {
    const originalBody = `# Equinor ASA (EQNR.OL)

**Kjernetese:** Lavest kostnader på norsk sokkel og høy kapitalavkastning.

## Vollgrav / konkurransefortrinn
- Rørledninger rett til Europa.

> Viktig callout: Margin of safety avhenger av normalisert TTF-gasspris.

## Nøkkeltallstabell

| År | Produksjon | FCF (mrd.) |
| --- | --- | --- |
| 2025 | 2 085 | 110 |
| 2026 | 2 132 | 118 |

![Kontantstrøm-oversikt](./assets/fcf-chart-2026.png)

## Nyhetsnotater
- **2026-12-20 – Nyhet:** Nytt tilbakekjøpsprogram annonsert.

## Salgsregler (Kill criteria)
- Store verdiødeleggende oppkjøp.
- Vektet CAGR under 7 %.

## Beslutningslogg
- **2026-09-12 – Kjøp (30 aksjer @ 259,40 NOK):** Attraktiv sikkerhetsmargin.`;

    const doc: ThesisDocument = {
      frontmatter: {
        ticker: 'EQNR.OL',
        status: 'portfolio',
        conviction: 'Høy',
        target_weight_pct: 25,
        last_updated: '2026-12-26',
      },
      content: originalBody,
      sections: {
        coreThesis: '',
        moat: [],
        catalysts: [],
        risks: [],
        killCriteria: [],
        decisionLog: [],
        newsNotes: [],
      },
    };

    const parts = splitThesisMarkdown(doc);
    expect(parts.titleHeading).toBe('# Equinor ASA (EQNR.OL)');
    expect(parts.coreThesis).toBe('Lavest kostnader på norsk sokkel og høy kapitalavkastning.');
    expect(parts.killCriteria).toEqual([
      'Store verdiødeleggende oppkjøp.',
      'Vektet CAGR under 7 %.',
    ]);
    expect(parts.decisionLog).toHaveLength(1);
    expect(parts.organicBodyMarkdown).toContain('| 2026 | 2 132 | 118 |');
    expect(parts.organicBodyMarkdown).toContain('![Kontantstrøm-oversikt](./assets/fcf-chart-2026.png)');
    expect(parts.organicBodyMarkdown).toContain('## Nyhetsnotater');
    expect(parts.organicBodyMarkdown).toContain('> Viktig callout:');

    // Resolve API URL for browser, then restore back on save
    const browserMd = resolveThesisAssetUrls(parts.organicBodyMarkdown, 'EQNR.OL');
    expect(browserMd).toContain('/api/companies/EQNR.OL/assets/fcf-chart-2026.png');

    const restoredMd = restoreRelativeThesisAssetUrls(browserMd, 'EQNR.OL');
    expect(restoredMd).toContain('./assets/fcf-chart-2026.png');

    // Reassemble and split a second time -> identical structured output
    const reassembled = assembleThesisMarkdown({
      ...parts,
      organicBodyMarkdown: browserMd,
    });
    const secondPass = splitThesisMarkdown({ ...doc, content: reassembled });
    expect(secondPass).toEqual(parts);

    // Line diff sanity check
    const diff = computeSimpleLineDiff('line1\nline2', 'line1\nline2-edited\nline3');
    expect(diff.some((d) => d.type === 'added' && d.text === 'line3')).toBe(true);
    expect(diff.some((d) => d.type === 'removed' && d.text === 'line2')).toBe(true);
  });
});

describe('assets & quarters/files path-safety + AI assist availability + init-portfolio .gitignore', () => {
  it('saves and serves company assets safely while rejecting traversal and disallowed extensions', async () => {
    const dir = await makeTempDir();
    await addCompany(
      {
        ticker: 'EQNR.OL',
        name: 'Equinor ASA',
        exchange: 'OSE',
        currency: 'NOK',
        sector: 'Energi',
        country: 'Norge',
        status: 'portfolio',
      },
      dir
    );

    const pngHeader = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const saved = await saveCompanyAsset({
      ticker: 'EQNR.OL',
      originalName: 'Margin Chart 2026.png',
      bytes: pngHeader,
      dir,
    });

    expect(saved.markdownPath).toMatch(/^\.\/assets\/margin-chart-2026-[a-z0-9]+\.png$/);
    expect(saved.url).toContain('/api/companies/EQNR.OL/assets/');

    const loaded = await readCompanyAsset('EQNR.OL', saved.filename, dir);
    expect(loaded).not.toBeNull();
    expect(loaded!.contentType).toBe('image/png');
    expect(loaded!.bytes.equals(pngHeader)).toBe(true);

    // Reject path traversal & forbidden extensions
    await expect(readCompanyAsset('EQNR.OL', '../thesis.md', dir)).rejects.toThrow();
    await expect(readCompanyAsset('EQNR.OL', 'evil.svg', dir)).rejects.toThrow();
    await expect(
      saveCompanyAsset({
        ticker: 'EQNR.OL',
        originalName: 'script.html',
        bytes: Buffer.from('<script>alert(1)</script>'),
        dir,
      })
    ).rejects.toThrow(/Ugyldig filtype/);

    // Thesis live-reload meta returns mtimeMs & hash
    const meta = await readThesisMeta('EQNR.OL', dir);
    expect(meta).not.toBeNull();
    expect(meta!.mtimeMs).toBeGreaterThan(0);
    expect(meta!.hash.length).toBe(16);
    const thesisDoc = await readThesis('EQNR.OL', dir);
    expect(thesisDoc?.structured).toBeDefined();
  });

  it('saves quarterly PDF files, catalogs documents[] in metrics.yaml, and enforces path-safety', async () => {
    const dir = await makeTempDir();
    await addCompany(
      {
        ticker: 'EQNR.OL',
        name: 'Equinor ASA',
        exchange: 'OSE',
        currency: 'NOK',
        sector: 'Energi',
        country: 'Norge',
        status: 'portfolio',
      },
      dir
    );

    const pdfBytes = Buffer.from('%PDF-1.4\n%%EOF\n', 'latin1');
    const uploaded = await saveQuarterDocumentFile({
      ticker: 'EQNR.OL',
      period: '2026-Q3',
      type: 'report',
      label: 'Q3 2026 Rapport',
      sourceUrl: 'https://www.equinor.com/investors',
      originalName: 'q3-report.pdf',
      bytes: pdfBytes,
      dir,
    });

    expect(uploaded.document.local_file).toBe(uploaded.filename);
    expect(uploaded.document.type).toBe('report');

    const metrics = await readQuartersMetrics('EQNR.OL', dir);
    expect(metrics?.quarters[0].documents).toHaveLength(1);
    expect(metrics?.quarters[0].documents?.[0].local_file).toBe(uploaded.filename);

    const served = await readQuarterDocumentFile('EQNR.OL', uploaded.filename, dir);
    expect(served?.contentType).toBe('application/pdf');
    expect(served?.bytes.equals(pdfBytes)).toBe(true);

    // Reject path traversal & invalid file extensions
    await expect(readQuarterDocumentFile('EQNR.OL', '../../company.yaml', dir)).rejects.toThrow();
    await expect(
      saveQuarterDocumentFile({
        ticker: 'EQNR.OL',
        period: '2026-Q3',
        type: 'report',
        originalName: 'malware.exe',
        bytes: Buffer.from('MZ'),
        dir,
      })
    ).rejects.toThrow(/Ugyldig filtype/);
  });

  it('keeps AI assist strictly disabled when GEMINI_API_KEY is unset and writes *.pdf to data/.gitignore in initPortfolio', async () => {
    const prevKey = process.env.GEMINI_API_KEY;
    try {
      delete process.env.GEMINI_API_KEY;
      expect(getAiAssistAvailability()).toEqual({ enabled: false, provider: null });
    } finally {
      if (prevKey !== undefined) {
        process.env.GEMINI_API_KEY = prevKey;
      }
    }

    const targetDir = path.join(await makeTempDir(), 'init-target');
    const templatesDir = path.resolve(process.cwd(), 'templates');
    await initPortfolio({ targetDir, templatesDir, force: false });

    const gitignore = await fs.readFile(path.join(targetDir, '.gitignore'), 'utf8');
    expect(gitignore).toContain('*.pdf');
  });
});

describe('5 required thesis questions & THESIS_BACKUP_DIR mirroring', () => {
  it('evaluates 0/5 on empty template, 3/5 on partial answers, and 5/5 when all questions are answered', async () => {
    expect(REQUIRED_THESIS_QUESTIONS).toHaveLength(5);

    // 1. Empty template (with - 1./2./3., TODO, and > Risk/reward må være god.) -> 0/5
    const emptyTemplate = `${buildRequiredThesisQuestionsTemplate()}\n\nTODO`;
    const evalEmpty = evaluateRequiredThesisQuestions(emptyTemplate);
    expect(evalEmpty.answeredCount).toBe(0);
    expect(evalEmpty.totalCount).toBe(5);
    expect(evalEmpty.items.every((i) => !i.answered)).toBe(true);

    // Newly added company starts with the 5 required headings and 0/5 answered
    const dir = await makeTempDir();
    const bundle = await addCompany(
      {
        ticker: 'BOUV.OL',
        name: 'Bouvet ASA',
        exchange: 'OSE',
        currency: 'NOK',
        sector: 'Teknologi',
        country: 'Norge',
        status: 'watchlist',
      },
      dir
    );
    expect(evaluateRequiredThesisQuestions(bundle.thesis.content).answeredCount).toBe(0);

    // 2. Partially answered (3/5)
    const partialMd = [
      `## ${REQUIRED_THESIS_QUESTIONS[0].heading}`,
      'IT-konsulenttjenester med langvarige rammeavtaler i offentlig sektor og energi.',
      '',
      `## ${REQUIRED_THESIS_QUESTIONS[1].heading}`,
      '- Sterk lokal kultur, lav turnover og dyp domenekunnskap i Norge.',
      '',
      `## ${REQUIRED_THESIS_QUESTIONS[2].heading}`,
      '- 1. ',
      '- 2. ',
      '- 3. ',
      '',
      `## ${REQUIRED_THESIS_QUESTIONS[3].heading}`,
      '- Utbetaler ~85 % av overskuddet i ordinært utbytte og vokser organisk uten dyr M&A.',
      '',
      `## ${REQUIRED_THESIS_QUESTIONS[4].heading}`,
      '> Risk/reward må være god.',
      '- TODO',
    ].join('\n');

    const evalPartial = evaluateRequiredThesisQuestions(partialMd);
    expect(evalPartial.answeredCount).toBe(3);
    expect(evalPartial.items.map((i) => i.answered)).toEqual([true, true, false, true, false]);

    // 3. Fully answered (5/5)
    const fullMd = [
      `## ${REQUIRED_THESIS_QUESTIONS[0].heading}`,
      'Timebaserte IT- og rådgivningstjenester.',
      `## ${REQUIRED_THESIS_QUESTIONS[1].heading}`,
      'Kultur og kundelojalitet.',
      `## ${REQUIRED_THESIS_QUESTIONS[2].heading}`,
      '- 1. Faktureringsgrad (%)',
      '- 2. Netto ansattvekst',
      '- 3. Driftsmargin (EBIT %)',
      `## ${REQUIRED_THESIS_QUESTIONS[3].heading}`,
      'Høy ROIC og disiplinert utbyttepolitikk.',
      `## ${REQUIRED_THESIS_QUESTIONS[4].heading}`,
      '> Risk/reward må være god.',
      'Lavere etterspørsel fra energisektoren (moderat sannsynlighet, priset inn ved P/E 17).',
    ].join('\n');

    const evalFull = evaluateRequiredThesisQuestions(fullMd);
    expect(evalFull.answeredCount).toBe(5);
    expect(evalFull.totalCount).toBe(5);
    expect(evalFull.items.every((i) => i.answered)).toBe(true);
  });

  it('mirrors thesis atomically to THESIS_BACKUP_DIR with safe filename, preserves .gdoc files, and no-ops when unset', async () => {
    const prevEnv = process.env.THESIS_BACKUP_DIR;
    delete process.env.THESIS_BACKUP_DIR;

    try {
      // 1. No-op when THESIS_BACKUP_DIR is unset
      const noop = await mirrorThesisToBackupDir('MSFT', 'Microsoft Corp.', '# Test');
      expect(noop).toEqual({ mirrored: false });

      // 2. Mirrors atomically to temp backup directory with sanitized filename & never touches .gdoc files
      const backupDir = await makeTempDir();
      const gdocPath = path.join(backupDir, 'Existing_Notes.gdoc');
      await fs.writeFile(gdocPath, '{"doc_id":"keep-untouched"}', 'utf8');

      const mdContent = '---\nticker: MSFT\n---\n\n# Microsoft Corp. (MSFT)\n';
      const mirrored = await mirrorThesisToBackupDir(
        'MSFT',
        '../Microsoft / Corp.?',
        mdContent,
        backupDir
      );

      expect(mirrored.mirrored).toBe(true);
      expect(mirrored.path).toBe(path.join(backupDir, 'MSFT_Microsoft_Corp.md'));
      expect(await fs.readFile(mirrored.path!, 'utf8')).toBe(mdContent);
      // .gdoc sibling untouched
      expect(await fs.readFile(gdocPath, 'utf8')).toBe('{"doc_id":"keep-untouched"}');
    } finally {
      if (prevEnv !== undefined) {
        process.env.THESIS_BACKUP_DIR = prevEnv;
      }
    }
  });
});
