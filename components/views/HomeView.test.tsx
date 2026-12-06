import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import fixture from '@/e2e/fixtures/catalog.json';
import {
  EMPTY_SNAPSHOT,
  parseSnapshot,
  type CatalogSnapshot,
} from '@/lib/catalog/snapshot';
import { HomeView } from './HomeView';

const snapshot = parseSnapshot(fixture);

function featured(html: string, slug: string): string {
  return (
    new RegExp(
      `<section data-featured="${slug}"[\\s\\S]*?</section>`,
      'u'
    ).exec(html)?.[0] ?? ''
  );
}

describe('HomeView', () => {
  it('leads with the brand promise and links inside the current language', () => {
    const html = renderToStaticMarkup(
      <HomeView locale="es-MX" snapshot={EMPTY_SNAPSHOT} />
    );
    expect(html).toContain('<h1');
    expect(html).toContain('Equipo adecuado. Información clara.');
    expect(html).toContain('href="/#disciplinas"');
    expect(html).toContain('href="/nosotros/"');
  });

  it('draws the hero backdrop and button icons as hidden decoration', () => {
    const html = renderToStaticMarkup(
      <HomeView locale="es-MX" snapshot={EMPTY_SNAPSHOT} />
    );
    const hero =
      /<section data-hero="true"[\s\S]*?<\/section>/.exec(html)?.[0] ?? '';
    // Backdrop drawing, overlay and both button icons are all decorative.
    expect(hero.match(/aria-hidden="true"/g)).toHaveLength(4);
    expect(hero).toContain('from-petroleo/95');
    expect(hero).toContain('to-petroleo/80');
    expect(hero).toContain('lucide-compass');
    expect(hero).toContain('lucide-arrow-right');
  });

  it('lists the disciplines as anchor targets, each a link to its page (FC 091 T2.5)', () => {
    const html = renderToStaticMarkup(
      <HomeView locale="es-MX" snapshot={EMPTY_SNAPSHOT} />
    );
    for (const id of [
      'disciplinas',
      'senderismo',
      'montana',
      'escalada',
      'canonismo',
      'trail-running',
    ]) {
      expect(html).toContain(`id="${id}"`);
    }
    expect(html).toContain('href="/disciplina/montana/"');
    expect(html).not.toContain('?disciplina=');
  });

  it('links the English pages and keeps the Mexican section free of brand names', () => {
    const html = renderToStaticMarkup(
      <HomeView locale="en" snapshot={EMPTY_SNAPSHOT} />
    );
    expect(html).toContain('href="/en/#disciplinas"');
    expect(html).toContain('href="/en/about/"');
    expect(html).toContain('href="/en/discipline/escalada/"');
    expect(html).toContain('id="filosofia"');
    expect(html).toContain('Soon you will meet the brands we work with here.');
  });

  it('leaves out the featured section while the catalog is empty', () => {
    const html = renderToStaticMarkup(
      <HomeView locale="es-MX" snapshot={EMPTY_SNAPSHOT} />
    );
    expect(html).not.toContain('id="destacados"');
  });

  it('features the disciplines with products in the static HTML, without the empty ones', () => {
    const html = renderToStaticMarkup(
      <HomeView locale="en" snapshot={snapshot} />
    );
    expect(html).toContain('id="destacados"');
    expect(html).toContain('Featured by discipline');
    expect(
      [...html.matchAll(/data-featured="([\w-]+)"/gu)].map(([, slug]) => slug)
    ).toEqual(['senderismo', 'escalada', 'trail-running']);
    const climbing = featured(html, 'escalada');
    expect(climbing).toMatch(/<h3[^>]*>Climbing<\/h3>/u);
    expect(climbing).toContain('href="/en/discipline/escalada/"');
    expect(climbing).toContain('View all in Climbing');
    expect(climbing).toMatch(/<h3[^>]*>Alpine harness \(E2E test\)<\/h3>/u);
    expect(climbing).toContain('$4,850.00 MXN');
  });

  it('shows at most three products of a discipline, the ones in stock first', () => {
    const [harness] = snapshot.products['es-MX'];
    const many = (['agotado', 'uno', 'dos', 'tres'] as const).map((slug) => ({
      ...harness,
      slug,
      name: `Producto ${slug}`,
      inStock: slug !== 'agotado',
    }));
    const crowded: CatalogSnapshot = {
      ...EMPTY_SNAPSHOT,
      products: { 'es-MX': many, en: many },
    };
    const section = featured(
      renderToStaticMarkup(<HomeView locale="es-MX" snapshot={crowded} />),
      'escalada'
    );
    const shown = [...section.matchAll(/href="\/catalogo\/([\w-]+)\/"/gu)].map(
      ([, slug]) => slug
    );
    expect(shown).toEqual(['uno', 'dos', 'tres']);
  });
});
