/**
 * FC 148 T1.2 evidence over the rows of a catalog: which old addresses lead to the page of a family.
 * The gate itself, row by row, is in lib/catalog/familyRules.test.ts.
 */
import { describe, expect, it } from 'vitest';
import { validFamilyRedirects } from './familyReads';

describe('the addresses that lead to a family (T1.2)', () => {
  const bota = { from: 'bota-negra', to: 'bota' };

  it('keeps every SKU of a family', () => {
    const rows = [bota, { from: 'bota-roja', to: 'bota' }];
    expect(validFamilyRedirects(rows, new Set(['bota', 'casco']))).toEqual(
      rows
    );
  });

  it.each([
    ['an address the web server cannot take', { from: 'bota.x', to: 'bota' }],
    ['the route of the live catalog', { from: 'live', to: 'bota' }],
    ['one too long', { from: 'a'.repeat(161), to: 'bota' }],
    ['one that leads to itself', { from: 'bota', to: 'bota' }],
    ['one where something else lives', { from: 'casco', to: 'bota' }],
    ['one that ends where another starts', { from: 'x', to: 'bota-negra' }],
  ])('leaves out %s', (_case, row) => {
    expect(
      validFamilyRedirects([row, bota], new Set(['casco']))
    ).not.toContainEqual(row);
  });
});
