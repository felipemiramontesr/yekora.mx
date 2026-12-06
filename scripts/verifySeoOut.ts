/**
 * FC 091 T1.1 · SEO gate of the static export: reads every page of `out/`, its sitemap.xml and
 * robots.txt, and certifies metadata, sitemap, robots, JSON-LD and the absence of ratings.
 *
 * Usage: bun scripts/verifySeoOut.ts [outDir]   (default: out)
 * Prints `[SEO_STATIC_CERTIFIED]` and exits 0, or prints the failing code with every problem
 * found and exits 1.
 *
 * @module
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { auditSeoOut, type OutPage } from '../lib/seo/seoOut';
import { privatePathPrefixes, SITEMAP_URL } from '../lib/seo/crawl';
import { evaluateSeoStaticIntegrity } from '../lib/seo/seoGate';
import { routeFor, SITE_ORIGIN } from '../lib/routes';

function htmlPages(root: string, dir = root): OutPage[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    if (entry.isDirectory())
      return entry.name === '_next' ? [] : htmlPages(root, full);
    if (entry.name !== 'index.html') return [];
    const folder = relative(root, dir).split(sep).join('/');
    return [
      {
        path: folder === '' ? '/' : `/${folder}/`,
        html: readFileSync(full, 'utf8'),
      },
    ];
  });
}

function optional(file: string): string | null {
  return existsSync(file) ? readFileSync(file, 'utf8') : null;
}

const outDir = process.argv[2] ?? 'out';
const audit = auditSeoOut(
  {
    pages: htmlPages(outDir),
    sitemapXml: optional(join(outDir, 'sitemap.xml')),
    robotsTxt: optional(join(outDir, 'robots.txt')),
  },
  {
    origin: SITE_ORIGIN,
    privatePrefixes: privatePathPrefixes(),
    sitemapUrl: SITEMAP_URL,
    productPrefixes: [routeFor('catalog', 'es-MX'), routeFor('catalog', 'en')],
  }
);
const verdict = evaluateSeoStaticIntegrity(audit.inputs);
console.log(`[T1.1] ${audit.indexable.length} indexable pages`);
for (const problem of audit.problems) console.log(`  - ${problem}`);
console.log(`[${verdict.code}]`);
if (!verdict.certified) process.exit(1);
