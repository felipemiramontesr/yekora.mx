/**
 * Local static server for the E2E suite (FC 003 F2). Serves the static export in out/ the way
 * Hostinger's Apache serves plain files: a folder answers with its index.html and an unknown
 * path answers with 404.html and status 404.
 * The .htaccess rules are not reimplemented here: CI runs the same suite against httpd:2.4.
 * One exception: the Content-Security-Policy (FC 008) is read from public/.htaccess and sent on
 * every answer, so a CSP violation fails the local suite too, not only CI. And one more (FC 105
 * F3b): a folder whose .htaccess says `ForceType` serves its files with that type, as the photos
 * of the E2E fixture (`out/v1/media/`, files without extension) are served by Apache.
 * CLI: `bun scripts/serveStatic.ts [port]` (default 3100, bound to localhost only).
 */
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, extname, join, normalize, sep } from 'node:path';

const root = join(process.cwd(), 'out');
const port = Number(process.argv[2] ?? 3100);
const csp = /Header always set Content-Security-Policy "([^"]+)"/.exec(
  readFileSync(join(process.cwd(), 'public', '.htaccess'), 'utf8')
)?.[1];
if (!csp)
  throw new Error('public/.htaccess has no Content-Security-Policy line');
const CONTENT_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.webmanifest': 'application/manifest+json',
  // FC 122: the SEPOMEX fragments and the search index, with the type Apache gives them.
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon',
};

// The type a folder's .htaccess forces on its files (`ForceType`), or undefined.
function forcedType(file: string): string | undefined {
  const rules = join(dirname(file), '.htaccess');
  if (!existsSync(rules)) return undefined;
  return /^ForceType\s+(\S+)$/m.exec(readFileSync(rules, 'utf8'))?.[1];
}

// Absolute path of the file a URL path asks for, or undefined when it is missing or leaves out/.
function resolveFile(pathname: string): string | undefined {
  const path = normalize(decodeURIComponent(pathname));
  const file = join(root, path, path.endsWith(sep) ? 'index.html' : '');
  if (!file.startsWith(root + sep) || !existsSync(file)) return undefined;
  return statSync(file).isFile() ? file : undefined;
}

createServer((request, response) => {
  const url = new URL(request.url ?? '/', 'http://localhost');
  const file = resolveFile(url.pathname);
  const served = file ?? join(root, '404.html');
  response.writeHead(file === undefined ? 404 : 200, {
    'Content-Type':
      forcedType(served) ??
      CONTENT_TYPES[extname(served)] ??
      'application/octet-stream',
    'Content-Security-Policy': csp,
  });
  createReadStream(served).pipe(response);
}).listen(port, 'localhost', () => {
  console.log(`[OK] serving out/ on http://localhost:${port}`);
});
