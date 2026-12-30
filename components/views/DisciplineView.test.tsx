import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import fixture from '@/e2e/fixtures/catalog.json';
import { disciplinePages } from '@/lib/catalog/disciplinePages';
import { parseSnapshot } from '@/lib/catalog/snapshot';
import { DisciplineView } from './DisciplineView';

const snapshot = parseSnapshot(fixture);

function pageOf(locale: 'es-MX' | 'en', slug: string) {
  const page = disciplinePages(snapshot, locale).find(
    (candidate) => candidate.slug === slug
  );
  if (!page) throw new Error(`no page ${slug}`);
  return page;
}

function jsonLdTypes(html: string): string[] {
  return [
    ...html.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/gu),
  ].flatMap(([, body]) =>
    (JSON.parse(body) as { '@type': string }[]).map((node) => node['@type'])
  );
}

describe('DisciplineView (FC 091 T2.5)', () => {
  it('renders the trail, the heading, the approved introduction and the products', () => {
    const html = renderToStaticMarkup(
      <DisciplineView
        locale="es-MX"
        page={pageOf('es-MX', 'escalada')}
        exchangeRate={snapshot.exchangeRate}
      />
    );
    expect(html).toContain('href="/catalogo/"');
    expect(html).toMatch(/<h1[^>]*>Escalada<\/h1>/u);
    expect(html).toContain(
      'La escalada exige confianza absoluta en cada pieza de protección.'
    );
    expect(html).toContain('href="/catalogo/e2e-arnes-alpino/"');
    // Only the featured sections of the home page go four to a row (FC 144 T2.4).
    expect(html).toContain('lg:grid-cols-3');
    expect(html).not.toContain('lg:grid-cols-4');
    expect(html).toContain('$4,850.00 MXN');
    expect(html).not.toContain('data-discipline-empty');
    expect(jsonLdTypes(html)).toEqual(['CollectionPage', 'BreadcrumbList']);
    expect(html).toContain('"url":"https://yekora.mx/disciplina/escalada/"');
  });

  it('loads the first card photo eagerly and first, as it is the largest paint (FC 105 F3b)', () => {
    const html = renderToStaticMarkup(
      <DisciplineView
        locale="es-MX"
        page={pageOf('es-MX', 'escalada')}
        exchangeRate={snapshot.exchangeRate}
      />
    );
    const photos = [...html.matchAll(/<img [^>]*>/gu)].map(([tag]) => tag);
    expect(photos[0]).toContain('loading="eager"');
    expect(photos[0]).toContain('fetchPriority="high"');
    for (const later of photos.slice(1))
      expect(later).toContain('loading="lazy"');
  });

  it('says products are coming and points to the whole catalog when it has none', () => {
    const html = renderToStaticMarkup(
      <DisciplineView
        locale="en"
        page={pageOf('en', 'campismo')}
        exchangeRate={null}
      />
    );
    expect(html).toMatch(/<h1[^>]*>Camping<\/h1>/u);
    expect(html).toContain('data-discipline-empty');
    expect(html).toContain(
      'Products for Camping are coming soon. In the meantime, explore the full catalog.'
    );
    expect(html).toContain('href="/en/catalog/"');
    expect(html).toContain('"numberOfItems":0');
  });
});
