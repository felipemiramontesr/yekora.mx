import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { productionPages } from './productionPages';

const folders: string[] = [];

/** A build that holds these pages. */
function build(...pages: string[]): string {
  const out = mkdtempSync(join(tmpdir(), 'yekora-pages-'));
  folders.push(out);
  for (const page of pages) {
    mkdirSync(join(out, page), { recursive: true });
    writeFileSync(join(out, page, 'index.html'), '');
  }
  return out;
}

afterEach(() => {
  for (const folder of folders.splice(0)) {
    rmSync(folder, { recursive: true, force: true });
  }
});

describe('productionPages (FC 116)', () => {
  it('finds the first discipline and product the build holds', () => {
    const out = build(
      'disciplina/surf',
      'disciplina/escalada',
      'catalogo/zapato',
      'catalogo/arnes',
      'catalogo/__none__'
    );
    mkdirSync(join(out, 'catalogo', 'aaa-empty'));
    // A discipline without products asks search engines to stay away.
    mkdirSync(join(out, 'disciplina', 'campismo'));
    writeFileSync(
      join(out, 'disciplina', 'campismo', 'index.html'),
      '<meta name="robots" content="noindex, follow"/>'
    );
    expect(productionPages(out).map(({ path }) => path)).toEqual([
      '/',
      '/catalogo/',
      '/disciplina/escalada/',
      '/catalogo/arnes/',
    ]);
  });

  it('measures the home page and the catalog when there is no product', () => {
    const out = build('catalogo/__none__');
    expect(productionPages(out).map(({ path }) => path)).toEqual([
      '/',
      '/catalogo/',
    ]);
  });
});
