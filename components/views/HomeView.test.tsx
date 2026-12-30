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
    expect(html).toContain('href="/catalogo/"');
    expect(html).not.toContain('href="/#disciplinas"');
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
    expect(html).toContain('href="/en/catalog/"');
    expect(html).not.toContain('href="/en/#disciplinas"');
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

  it('features the disciplines with products in stock in the static HTML, without the others', () => {
    const html = renderToStaticMarkup(
      <HomeView locale="en" snapshot={snapshot} />
    );
    expect(html).toContain('id="destacados"');
    expect(html).toContain('Featured by discipline');
    expect(
      [...html.matchAll(/data-featured="([\w-]+)"/gu)].map(([, slug]) => slug)
      // The only product of trail running is sold out in the fixture (FC 144 T1.2).
    ).toEqual(['senderismo', 'escalada']);
    const climbing = featured(html, 'escalada');
    expect(climbing).toMatch(/<h3[^>]*>Climbing<\/h3>/u);
    expect(climbing).toContain('href="/en/discipline/escalada/"');
    expect(climbing).toContain('View all in Climbing');
    expect(climbing).toMatch(/<h3[^>]*>Alpine harness \(E2E test\)<\/h3>/u);
    expect(climbing).toContain('$4,850.00 MXN');
  });

  it.each(['es-MX', 'en'] as const)(
    'puts the featured products before the disciplines, then the banner and the Mexican brands (FC 123 T1.1, %s)',
    (locale) => {
      const html = renderToStaticMarkup(
        <HomeView locale={locale} snapshot={snapshot} />
      );
      const order = [
        'data-hero="true"',
        'id="destacados"',
        'id="disciplinas"',
        'id="filosofia"',
        'id="marcas-mexicanas"',
      ].map((mark) => html.indexOf(mark));
      expect(order.every((at) => at >= 0)).toBe(true);
      expect(order).toEqual([...order].sort((left, right) => left - right));
    }
  );

  it('follows the hero with the disciplines when there is nothing to feature (FC 123 T1.1)', () => {
    const html = renderToStaticMarkup(
      <HomeView locale="es-MX" snapshot={EMPTY_SNAPSHOT} />
    );
    const afterHero = html.slice(html.indexOf('data-hero="true"'));
    const nextSection = /<\/section>\s*<section[^>]*>/u.exec(afterHero)?.[0];
    expect(nextSection).toContain('id="disciplinas"');
  });

  it('loads every featured photo lazily, so the hero stays the largest paint (FC 123 T1.1)', () => {
    const html = renderToStaticMarkup(
      <HomeView locale="es-MX" snapshot={snapshot} />
    );
    const section =
      /<section id="destacados"[\s\S]*?<section id="disciplinas"/u.exec(
        html
      )?.[0] ?? '';
    const images = section.match(/<img [^>]*>/gu) ?? [];
    expect(images.length).toBeGreaterThan(0);
    for (const image of images) expect(image).toContain('loading="lazy"');
  });

  it.each([
    ['es-MX', 'Explora por disciplina', '¿Buscas algo más?'],
    ['en', 'Explore by discipline', 'Looking for something else?'],
  ] as const)(
    'closes the tour with the disciplines and points the hero button to the catalog (FC 124 T1.1, %s)',
    (locale, title, lede) => {
      const html = renderToStaticMarkup(
        <HomeView locale={locale} snapshot={snapshot} />
      );
      const disciplines =
        /<section id="disciplinas"[\s\S]*?<\/section>/u.exec(html)?.[0] ?? '';
      expect(disciplines).toContain(title);
      expect(disciplines).toContain(lede);
      const catalog = locale === 'en' ? '/en/catalog/' : '/catalogo/';
      const hero =
        /<section[^>]*data-hero[\s\S]*?<\/section>/u.exec(html)?.[0] ?? '';
      expect(hero).toContain(`href="${catalog}"`);
      expect(hero).not.toContain('#disciplinas');
      expect(disciplines).toContain('id="disciplinas"');
    }
  );

  it('shows at most four products of a discipline, four to a row, none sold out nor repeated (FC 144)', () => {
    const [harness] = snapshot.products['es-MX'];
    const many = ['agotado', 'uno', 'dos', 'tres', 'cuatro', 'cinco'].map(
      (slug, index) => ({
        ...harness,
        slug,
        name: `Producto ${slug}`,
        discipline: 'escalada',
        disciplines: ['escalada', 'canonismo'],
        disciplineNames: ['Escalada', 'Cañonismo'],
        inStock: slug !== 'agotado',
        // The older ones last: the order the section keeps.
        createdAt: `2026-12-0${9 - index}T00:00:00.000Z`,
        featuredDiscipline: index < 5 ? 'escalada' : null,
        reviewSummary: undefined,
      })
    );
    const crowded: CatalogSnapshot = {
      ...EMPTY_SNAPSHOT,
      products: { 'es-MX': many, en: many },
    };
    const html = renderToStaticMarkup(
      <HomeView locale="es-MX" snapshot={crowded} />
    );
    const shownIn = (discipline: string) =>
      [
        ...featured(html, discipline).matchAll(
          /href="\/catalogo\/([\w-]+)\/"/gu
        ),
      ].map(([, slug]) => slug);
    expect(shownIn('escalada')).toEqual(['uno', 'dos', 'tres', 'cuatro']);
    expect(shownIn('canonismo')).toEqual(['cinco']);
    expect(featured(html, 'escalada')).toContain('lg:grid-cols-4');
  });

  it('keeps the card of a discipline that has no product of its own to feature (FC 144)', () => {
    const [harness] = snapshot.products['es-MX'];
    const only = [
      { ...harness, disciplines: ['escalada', 'montana'], inStock: true },
    ];
    const html = renderToStaticMarkup(
      <HomeView
        locale="es-MX"
        snapshot={{ ...EMPTY_SNAPSHOT, products: { 'es-MX': only, en: only } }}
      />
    );
    expect(
      [...html.matchAll(/data-featured="([\w-]+)"/gu)].map(([, slug]) => slug)
    ).toEqual(['montana']);
    expect(html).toContain('href="/disciplina/escalada/"');
  });
});
