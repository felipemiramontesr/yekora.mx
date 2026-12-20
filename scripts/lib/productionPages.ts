/**
 * The pages Lighthouse measures on the production build (FC 116): the home page, the catalog and
 * the first discipline and product that build offers to search engines, found on disk instead of
 * named, since the owner's catalog changes with every publication.
 *
 * @module
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/** The page an empty catalog leaves so the static export has one; never measured. */
const EMPTY_PAGE = '__none__';

/** Whether a page exists and invites search engines: a discipline without products does not. */
function isIndexable(file: string): boolean {
  return (
    existsSync(file) &&
    !/<meta name="robots" content="[^"]*noindex/.test(
      readFileSync(file, 'utf8')
    )
  );
}

/** The first page under a folder of the export, in alphabetical order; none when it has none. */
function firstUnder(out: string, folder: string): string[] {
  const root = join(out, folder);
  if (!existsSync(root)) return [];
  return readdirSync(root, { withFileTypes: true })
    .filter(
      (entry) =>
        entry.isDirectory() &&
        entry.name !== EMPTY_PAGE &&
        isIndexable(join(root, entry.name, 'index.html'))
    )
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b))
    .slice(0, 1)
    .map((name) => `/${folder}/${name}/`);
}

/**
 * The pages to measure. Their photos come from the API, which the measurement blocks, so none is
 * expected to load.
 *
 * @param out - Folder of the production build.
 * @returns The paths, in the language of the site's root.
 */
export function productionPages(out: string): { path: string }[] {
  return [
    '/',
    '/catalogo/',
    ...firstUnder(out, 'disciplina'),
    ...firstUnder(out, 'catalogo'),
  ].map((path) => ({ path }));
}
