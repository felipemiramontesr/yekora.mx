/**
 * Writes the 301 of the product families into `out/.htaccess` after `next build` (FC 148 T1.2): the
 * address each size or color had, or would have, leads to the page of its family, in both languages.
 *
 * They come from the snapshot the site was built with, so they always match its pages, and every one
 * is judged again here: an address out of shape, a family without a page, an address some page lives
 * at or a chain stops the build, and the deployed site stays as it was. `public/.htaccess` is never
 * touched. CLI: run by `bun run build`.
 *
 * @module
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isFamilySlugRedirectValid } from '@/lib/catalog/familyRules';
import {
  type CatalogSnapshot,
  loadSnapshot,
  productParams,
} from '@/lib/catalog/snapshot';
import { defaultLocale, locales } from '@/lib/i18n/localeSet';
import { productPath } from '@/lib/routes';

/** The address a product may have; nothing in it means anything to a regular expression. */
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;

/** The line of `public/.htaccess` the rules go right after, before any other rule. */
const ENGINE_ON = /^RewriteEngine On\r?\n/mu;

/**
 * The rules of the redirects of a snapshot.
 *
 * @param snapshot - The catalog the site was built with.
 * @returns One rule per redirect and language; none without families.
 * @throws When a redirect is not valid (T1.2), naming it.
 */
export function redirectRules(snapshot: CatalogSnapshot): string[] {
  const redirects = snapshot.redirects ?? [];
  const families = new Set(
    (snapshot.families?.[defaultLocale] ?? []).map(({ slug }) => slug)
  );
  const pages = new Set(
    productParams(snapshot, defaultLocale).map(({ slug }) => slug)
  );
  const sources = new Set(redirects.map(({ from }) => from));
  const targets = new Set(redirects.map(({ to }) => to));
  return redirects.flatMap(({ from, to }) => {
    const isValid = isFamilySlugRedirectValid(
      SLUG.test(from),
      families.has(to) && from !== to,
      !pages.has(from),
      !sources.has(to) && !targets.has(from)
    );
    if (!isValid) throw new Error(`invalid redirect ${from} -> ${to}`);
    return locales.map(
      (locale) =>
        `RewriteRule ^${productPath(from, locale).slice(1)}?$ ${productPath(to, locale)} [R=301,L]`
    );
  });
}

/**
 * The server rules with the redirects in them.
 *
 * @param htaccess - The text of `.htaccess`.
 * @param rules - The rules of {@link redirectRules}.
 * @returns The text with the rules right after `RewriteEngine On`; the same one without rules.
 * @throws When the text does not turn the rewriting on.
 */
export function withRedirects(
  htaccess: string,
  rules: readonly string[]
): string {
  if (rules.length === 0) return htaccess;
  if (!ENGINE_ON.test(htaccess))
    throw new Error('.htaccess has no RewriteEngine On');
  const block = [
    '',
    '# Product families (FC 148): the address of each variant leads to its family.',
    ...rules,
    '',
  ].join('\n');
  return htaccess.replace(ENGINE_ON, (line) => `${line}${block}`);
}

if (import.meta.main) {
  try {
    const file = join('out', '.htaccess');
    const rules = redirectRules(loadSnapshot());
    writeFileSync(file, withRedirects(readFileSync(file, 'utf8'), rules));
    console.log(`[OK] catalog redirects: ${rules.length} rule(s) in ${file}.`);
  } catch (error) {
    console.error(`[FAIL] catalog redirects: ${(error as Error).message}`);
    process.exit(1);
  }
}
