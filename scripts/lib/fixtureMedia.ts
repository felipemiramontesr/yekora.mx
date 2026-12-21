/**
 * The photos of the E2E catalog (FC 105 F3b): a build of the fixture serves them itself, at
 * `/v1/media/<sha256>` of the site, so Lighthouse and the browsers measure real photos with the
 * production API blocked. Each one is a WebP kept in `e2e/fixtures/media/<sha256>.webp`, checked
 * against its digest before it is published; the folder carries its own `.htaccess`
 * (`ForceType image/webp`, the files have no extension), never `public/.htaccess`.
 *
 * Every other build removes the folder first, so a production `out/` never carries it; the
 * site-build job checks the same on `out/` before anything is published (A08).
 *
 * @module
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, relative } from 'node:path';
import type { CatalogSnapshot } from '@/lib/catalog/snapshot';

/** Where the photos of the fixture are kept. */
const FIXTURE_MEDIA_DIR = join('e2e', 'fixtures', 'media');

/**
 * Where a build publishes them: `public/` is copied to the site as it is. The folder is build
 * output, ignored by git, so the dead-code gate (DC4) leaves it out of the files it audits.
 */
const SITE_MEDIA_DIR = join('public', 'v1', 'media');

/**
 * Whether a file is one of the fixture photos a build published (FC 105 Enmienda 4, D4): build
 * output under `public/v1/media`, which the dead-code gate (DC4) does not audit. Only a file
 * inside that folder is; the folder itself, a sibling such as `public/v1/media2` or any other
 * file of `public/` is not.
 *
 * @param root - The root of the repository.
 * @param file - The absolute path of a file under `public/`.
 */
export function isGeneratedMedia(root: string, file: string): boolean {
  const inside = relative(join(root, SITE_MEDIA_DIR), file);
  return inside !== '' && !inside.startsWith('..') && !isAbsolute(inside);
}

/** The path of a photo of the catalog, with its digest. */
const MEDIA_PATH = /^\/v1\/media\/([0-9a-f]{64})$/;

/** The type Apache gives the files of the folder, which have no extension. */
const FORCE_TYPE = 'ForceType image/webp\n';

/**
 * Publishes the photos a fixture's products name, with their versions (FC 117), or removes any
 * published before.
 *
 * @param snapshot - The fixture's catalog, or null for a build of the real one.
 * @param dirs - Where the photos are kept and where they go; the real folders by default.
 * @returns How many photos were published.
 */
export function publishFixtureMedia(
  snapshot: CatalogSnapshot | null,
  dirs: { from: string; to: string } = {
    from: FIXTURE_MEDIA_DIR,
    to: SITE_MEDIA_DIR,
  }
): number {
  rmSync(dirs.to, { recursive: true, force: true });
  if (snapshot === null) return 0;
  const digests = new Set(
    [...snapshot.products['es-MX'], ...snapshot.products.en].flatMap(
      (product) =>
        // FC 117: each photo with its thumbnail and its zoom, when it has them.
        product.images.flatMap((image) =>
          [image.path, image.thumbPath, image.zoomPath].flatMap(
            (path) => (path && MEDIA_PATH.exec(path)?.slice(1)) || []
          )
        )
    )
  );
  if (digests.size === 0) return 0;
  mkdirSync(dirs.to, { recursive: true });
  for (const digest of digests) {
    const bytes = readFileSync(join(dirs.from, `${digest}.webp`));
    const actual = createHash('sha256').update(bytes).digest('hex');
    if (actual !== digest) {
      throw new Error(
        `The fixture photo ${digest}.webp does not match its digest.`
      );
    }
    writeFileSync(join(dirs.to, digest), bytes);
  }
  writeFileSync(join(dirs.to, '.htaccess'), FORCE_TYPE);
  return digests.size;
}
