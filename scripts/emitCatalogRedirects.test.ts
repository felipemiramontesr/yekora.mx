/**
 * FC 148 T1.2 evidence of the 301 of the families: one rule per old address and language, right
 * after the rewriting is turned on; nothing changes without families; and an address out of shape,
 * a family without a page, an address some page lives at or a chain stops the build.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import fixture from '@/e2e/fixtures/catalog.json';
import { EMPTY_SNAPSHOT, parseSnapshot } from '@/lib/catalog/snapshot';
import { redirectRules, withRedirects } from './emitCatalogRedirects';

const snapshot = parseSnapshot(fixture);
const rulesFor = (...redirects: { from: string; to: string }[]) =>
  redirectRules({ ...snapshot, redirects });
const FAMILY = 'e2e-bota-alpina';

describe('redirectRules', () => {
  it('leads the address of each variant to its family, in both languages', () => {
    const rules = redirectRules(snapshot);
    expect(rules).toHaveLength(6);
    expect(rules.slice(0, 2)).toEqual([
      'RewriteRule ^catalogo/e2e-bota-alpina-negro-26/?$ /catalogo/e2e-bota-alpina/ [R=301,L]',
      'RewriteRule ^en/catalog/e2e-bota-alpina-negro-26/?$ /en/catalog/e2e-bota-alpina/ [R=301,L]',
    ]);
  });

  it('has none for a catalog without families', () => {
    expect(redirectRules(EMPTY_SNAPSHOT)).toEqual([]);
  });

  it.each([
    ['an address out of shape', { from: 'x.*', to: FAMILY }],
    ['a line break', { from: 'x\nRewriteRule', to: FAMILY }],
    ['a target that is no family', { from: 'x', to: 'e2e-tenis-trail' }],
    ['itself', { from: FAMILY, to: FAMILY }],
    ['the address of a loose product', { from: 'e2e-tenis-trail', to: FAMILY }],
  ])('refuses %s', (_case, redirect) => {
    expect(() => rulesFor(redirect)).toThrow(
      `invalid redirect ${redirect.from} -> ${redirect.to}`
    );
  });

  it('refuses a chain in either direction', () => {
    const [boot] = snapshot.families!['es-MX'];
    const twoFamilies = {
      ...snapshot,
      families: { 'es-MX': [boot, { ...boot, slug: 'otra' }], en: [] },
    };
    expect(() =>
      redirectRules({
        ...twoFamilies,
        redirects: [
          { from: 'x', to: 'otra' },
          { from: 'otra', to: FAMILY },
        ],
      })
    ).toThrow('invalid redirect x -> otra');
    expect(() =>
      redirectRules({
        ...twoFamilies,
        redirects: [
          { from: 'otra', to: FAMILY },
          { from: 'x', to: 'otra' },
        ],
      })
    ).toThrow('invalid redirect otra -> ');
  });
});

describe('withRedirects', () => {
  const htaccess = readFileSync('public/.htaccess', 'utf8');

  it('puts the rules before any other, and keeps the rest as it was', () => {
    const text = withRedirects(htaccess, ['RULE']);
    const lines = text.split(/\r?\n/u);
    expect(lines.indexOf('RULE')).toBe(lines.indexOf('RewriteEngine On') + 3);
    expect(
      lines.findIndex((line) => line.startsWith('RewriteRule'))
    ).toBeGreaterThan(lines.indexOf('RULE'));
    expect(text).toContain(htaccess.slice(htaccess.indexOf('# Preventive')));
  });

  it('changes nothing without rules', () => {
    expect(withRedirects(htaccess, [])).toBe(htaccess);
  });

  it('refuses a file that does not turn the rewriting on', () => {
    expect(() => withRedirects('Options -Indexes\n', ['RULE'])).toThrow(
      '.htaccess has no RewriteEngine On'
    );
  });
});
