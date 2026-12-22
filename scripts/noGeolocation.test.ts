/**
 * FC 122 T2.1 and T2.2 guard: the browser's location and the reverse-geocoding services of FC 055
 * stay out of the product. Any product source, message catalog or public file (the `.htaccess`
 * with its policy included) that names one of them fails this suite, so the feature cannot come
 * back by accident. Tests are left out: they may name what must stay gone.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { extname, join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** Where product code, its texts and what the site serves live. */
const ROOTS = [
  'app',
  'components',
  'lib',
  'messages',
  'public',
  'apps/api/src',
];

/** Text files worth reading; images, fonts and the like cannot name an API. */
const TEXT = new Set([
  '.ts',
  '.tsx',
  '.js',
  '.mjs',
  '.json',
  '.css',
  '.html',
  '.txt',
  '.webmanifest',
  '',
]);

/** What the retired feature used: the browser API and the two geocoders. */
const FORBIDDEN =
  /navigator\.geolocation|getCurrentPosition|watchPosition|api-bdc\.io|bigdatacloud|nominatim\.openstreetmap\.org/i;

/** A test or a spec, which may name what must stay gone. */
const isTest = (file: string) => /\.(test|spec)\.[cm]?[jt]sx?$/.test(file);

/** Every product text file under the roots, as a path relative to the repository. */
function productFiles(): string[] {
  return ROOTS.flatMap((root) =>
    readdirSync(root, { recursive: true, encoding: 'utf8' })
      .map((entry) => join(root, entry))
      .filter(
        (file) =>
          statSync(file).isFile() && TEXT.has(extname(file)) && !isTest(file)
      )
  );
}

describe('no geolocation in the product (FC 122 T2.1, T2.2)', () => {
  it('reads the product, the texts and the public files, .htaccess among them', () => {
    const files = productFiles();
    expect(files.length).toBeGreaterThan(100);
    expect(files).toContain(join('public', '.htaccess'));
    expect(files).toContain(join('messages', 'es-MX.json'));
  });

  it('finds no browser location API and no reverse-geocoding service in any of them', () => {
    const offenders = productFiles().filter((file) =>
      FORBIDDEN.test(readFileSync(file, 'utf8'))
    );
    expect(offenders).toEqual([]);
  });

  it('would catch each of the forbidden names', () => {
    for (const sample of [
      'navigator.geolocation.getCurrentPosition(done)',
      'navigator.geolocation.watchPosition(done)',
      "connect-src 'self' https://api-bdc.io",
      'https://api.bigdatacloud.net/data/reverse-geocode-client',
      'https://nominatim.openstreetmap.org/reverse',
    ]) {
      expect(FORBIDDEN.test(sample), sample).toBe(true);
    }
    expect(FORBIDDEN.test("connect-src 'self' https://apiv1.yekora.mx")).toBe(
      false
    );
  });
});
