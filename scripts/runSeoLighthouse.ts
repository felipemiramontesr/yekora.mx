/**
 * FC 091 T1.2, FC 103 T1.3 and FC 105 T1.6 · Lighthouse budget of a phone: measures the home page,
 * the catalog, a discipline with products and a product page of a served build, five runs each,
 * and judges the median of every figure with `evaluateCoreWebVitalsSeo`,
 * `evaluatePerformanceBudget` and `evaluateMediaBudget`, printing the spread of TBT. It also
 * names the heaviest JavaScript chunk of `out/` (FC 103 T2.4), so a growing bundle shows in the log.
 *
 * Usage: bun scripts/runSeoLighthouse.ts [baseUrl] [--production-out <dir>]
 * (default: http://localhost:3100). With `--production-out` (FC 116) it measures the pages of that
 * production build, found on disk, without expecting their photos: they live in the API, which is
 * blocked here. Without it the build must be the E2E one
 * (`CATALOG_FIXTURE=e2e/fixtures/catalog.json NEXT_PUBLIC_MEDIA_ORIGIN= bun run build`),
 * served by Apache as in CI. Chrome is the one Playwright installed. The production API is
 * blocked, so the page is measured as built, with no request leaving the runner (the live price
 * refresh simply keeps the price of the build). The photos are not: the E2E build serves the
 * fixture's own (`NEXT_PUBLIC_MEDIA_ORIGIN` empty, FC 105 F3b), so their weight is measured.
 * Prints one line per page and exits 0 when every page is within budget, 1 otherwise.
 *
 * @module
 */
import { spawnSync } from 'node:child_process';
import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { chromium } from '@playwright/test';
import {
  budgetOf,
  imageAuditNotes,
  LIGHTHOUSE_RUNS,
  type PageRuns,
} from '../lib/seo/lighthouseBudget';
import {
  CWV_MAX_CLS,
  CWV_MAX_LCP_MS,
  CWV_MIN_A11Y,
  CWV_MIN_PERF,
  CWV_MIN_SEO,
  MEDIA_IMAGE_AUDITS,
  MEDIA_MAX_IMAGE_BYTES,
  PERF_MAX_CLS,
  PERF_MAX_INP_MS,
  PERF_MAX_TBT_MS,
  PERF_TBT_TARGET_MS,
} from '../lib/seo/seoGate';
import { parseSnapshot } from '../lib/catalog/snapshot';
import { leadPhotoPaths } from './lib/e2ePhotoPaths';
import { productionPages } from './lib/productionPages';

/** A page to measure, before it is. */
type PageToMeasure = Omit<PageRuns, 'reports'>;

/** The catalog of the E2E build. */
const FIXTURE = join('e2e', 'fixtures', 'catalog.json');

/**
 * The pages the budget covers, in the language of the site's root (E2E fixture). The product page
 * shows the fixture's photo, served by the site (FC 105 F3b): that photo must load (T1.6 P), not
 * just any image of the page (FC 118 T1.1).
 */
const E2E_PAGES: readonly PageToMeasure[] = [
  { path: '/' },
  { path: '/catalogo/' },
  { path: '/disciplina/escalada/' },
  {
    path: '/catalogo/e2e-arnes-alpino/',
    expectsPhoto: true,
    expectedPhotoPaths: leadPhotoPaths(
      parseSnapshot(JSON.parse(readFileSync(FIXTURE, 'utf8'))),
      'e2e-arnes-alpino'
    ),
  },
];

const { values, positionals } = parseArgs({
  options: { 'production-out': { type: 'string' } },
  allowPositionals: true,
});
const productionOut = values['production-out'];
const PAGES: readonly PageToMeasure[] =
  productionOut === undefined ? E2E_PAGES : productionPages(productionOut);
const baseUrl = (positionals[0] ?? 'http://localhost:3100').replace(/\/$/, '');
const lighthouseCli = join(
  process.cwd(),
  'node_modules',
  'lighthouse',
  'cli',
  'index.js'
);
const work = mkdtempSync(join(tmpdir(), 'yekora-lighthouse-'));

/** One Lighthouse run on a phone (its default form factor); the parsed report, or an error. */
function runOnce(path: string, run: number): unknown {
  const output = join(work, `report-${run}.json`);
  const result = spawnSync(
    process.execPath,
    [
      lighthouseCli,
      `${baseUrl}${path}`,
      '--output=json',
      `--output-path=${output}`,
      '--only-categories=performance,accessibility,seo',
      '--blocked-url-patterns=*apiv1.yekora.mx*',
      '--chrome-flags=--headless=new --no-sandbox --disable-gpu',
      '--quiet',
    ],
    {
      encoding: 'utf8',
      env: { ...process.env, CHROME_PATH: chromium.executablePath() },
    }
  );
  if (result.status !== 0) {
    console.error(`lighthouse failed on ${path}: ${result.stderr.trim()}`);
    return null;
  }
  const report = JSON.parse(readFileSync(output, 'utf8')) as unknown;
  // FC 105 T1.6: a failed image audit says which image and how many bytes, in the log of the run.
  for (const note of imageAuditNotes(report)) {
    console.log(`  ${path} run ${run} · ${note}`);
  }
  return report;
}

console.log(
  `[FC 103 T1.3] performance budget: LCP ≤ ${CWV_MAX_LCP_MS} ms · CLS ≤ ${PERF_MAX_CLS} · TBT ≤ ${PERF_MAX_TBT_MS} ms (target ${PERF_TBT_TARGET_MS} ms, K-105) · INP ≤ ${PERF_MAX_INP_MS} ms in the E2E of the account area`
);
console.log(
  `[T1.2] budget on a phone: SEO ≥ ${CWV_MIN_SEO} · performance ≥ ${CWV_MIN_PERF} · accessibility ≥ ${CWV_MIN_A11Y} · LCP ≤ ${CWV_MAX_LCP_MS} ms · CLS ≤ ${CWV_MAX_CLS}`
);
console.log(
  `[FC 105 T1.6] images: the product photo loads · ≤ ${MEDIA_MAX_IMAGE_BYTES} bytes per page · ${MEDIA_IMAGE_AUDITS.join(', ')} pass · median of ${LIGHTHOUSE_RUNS} runs`
);
const measured: PageRuns[] = [];
// One page after another and one run after another: parallel runs would time each other.
for (const page of PAGES) {
  const reports: unknown[] = [];
  for (let run = 1; run <= LIGHTHOUSE_RUNS; run += 1) {
    reports.push(runOnce(page.path, run));
  }
  measured.push({ ...page, reports });
}
rmSync(work, { recursive: true, force: true });

const verdicts = budgetOf(measured);
for (const { path, median, code, performance, media, tbtRange } of verdicts) {
  // FC 118: said only of a page that must show one; the others have no lead photo to load.
  const expected = PAGES.some(
    (page) => page.path === path && page.expectsPhoto
  );
  const loaded = median.leadPhoto === 1 ? 'loaded' : 'NOT loaded';
  const photo = expected ? ` · lead photo ${loaded}` : '';
  console.log(
    `  ${path} · SEO ${median.seoScore} · perf ${median.performanceScore} · a11y ${median.accessibilityScore} · LCP ${Math.round(median.lcpMs)} ms · CLS ${median.cls.toFixed(3)} · TBT ${Math.round(median.tbtMs)} ms (${Math.round(tbtRange.min)}–${Math.round(tbtRange.max)}) · images ${(median.imageBytes / 1024).toFixed(1)} KiB${photo} → ${code} · ${performance} · ${media}`
  );
}

// FC 103 T2.4: the heaviest chunk of the export, by name and size, for the record of each build.
const chunks = join(process.cwd(), 'out', '_next', 'static', 'chunks');
const heaviest = readdirSync(chunks, { recursive: true, encoding: 'utf8' })
  .filter((name) => name.endsWith('.js'))
  .map((name) => ({ name, bytes: statSync(join(chunks, name)).size }))
  .sort((a, b) => b.bytes - a.bytes)
  .slice(0, 3);
for (const { name, bytes } of heaviest) {
  console.log(`  chunk ${name} · ${(bytes / 1024).toFixed(1)} KiB`);
}
const certified = verdicts.every((page) => page.certified);
console.log(certified ? '[CWV_SEO_CERTIFIED]' : '[CWV_SEO_NOT_CERTIFIED]');
if (!certified) process.exit(1);
