import { describe, expect, it } from 'vitest';
import { getMessages } from '@/app/i18n';
import { disciplines } from '@/lib/i18n/localeSet';
import fixture from '@/e2e/fixtures/catalog.json';
import type { Product } from '@/lib/api/catalogClient';
import { isDescriptionInRange } from '@/lib/seo/metaDescription';
import {
  disciplineCopy,
  disciplinePages,
  isIndexableDiscipline,
} from './disciplinePages';
import {
  EMPTY_SNAPSHOT,
  parseSnapshot,
  type CatalogSnapshot,
} from './snapshot';

const snapshot = parseSnapshot(fixture);

function withProducts(products: Product[]): CatalogSnapshot {
  return { ...EMPTY_SNAPSHOT, products: { 'es-MX': products, en: products } };
}

describe('discipline pages (FC 091 T2.4)', () => {
  it('gives the seven disciplines a page in menu order, even with no products', () => {
    const pages = disciplinePages(EMPTY_SNAPSHOT, 'en');
    expect(pages.map(({ slug }) => slug)).toEqual([...disciplines]);
    expect(pages[1]).toEqual({
      slug: 'montana',
      name: 'Mountaineering',
      products: [],
    });
    expect(pages.some(isIndexableDiscipline)).toBe(false);
  });

  it('lists the products of each discipline and indexes only the ones that have some', () => {
    const pages = disciplinePages(snapshot, 'es-MX');
    const escalada = pages.find(({ slug }) => slug === 'escalada');
    expect(escalada?.products.map(({ slug }) => slug)).toEqual([
      'e2e-arnes-alpino',
    ]);
    expect(pages.filter(isIndexableDiscipline).map(({ slug }) => slug)).toEqual(
      ['senderismo', 'escalada', 'trail-running']
    );
  });

  it('shows a product in the page of each of its disciplines, also one only of the database (FC 114 T2.2)', () => {
    const [harness] = snapshot.products['es-MX'];
    const pages = disciplinePages(
      withProducts([
        {
          ...harness,
          disciplines: ['escalada', 'montana', 'buceo'],
          disciplineNames: ['Escalada', 'Montaña', 'Buceo'],
        },
      ]),
      'es-MX'
    );
    expect(
      pages
        .filter(isIndexableDiscipline)
        .map(({ slug, name, products }) => [slug, name, products.length])
    ).toEqual([
      ['montana', 'Montaña', 1],
      ['escalada', 'Escalada', 1],
      ['buceo', 'Buceo', 1],
    ]);
  });

  it('adds a discipline of the database after the seven, sorted by name (ADR 0007)', () => {
    const [harness] = snapshot.products['es-MX'];
    const pages = disciplinePages(
      withProducts([
        { ...harness, slug: 'a', discipline: 'surf', disciplineName: 'Surf' },
        {
          ...harness,
          slug: 'b',
          discipline: 'buceo',
          disciplineName: 'Buceo',
        },
        { ...harness, slug: 'c', discipline: 'surf', disciplineName: 'Surf' },
      ]),
      'es-MX'
    );
    expect(
      pages.slice(7).map(({ slug, products }) => [slug, products.length])
    ).toEqual([
      ['buceo', 1],
      ['surf', 2],
    ]);
  });
});

describe('discipline copy (839_AN §2.2)', () => {
  it('uses the approved texts of the seven, every description in range', () => {
    for (const locale of ['es-MX', 'en'] as const) {
      for (const slug of disciplines) {
        const copy = disciplineCopy({ slug, name: '' }, locale);
        expect(copy).toBe(getMessages(locale).disciplinePage.items[slug]);
        expect(isDescriptionInRange(copy.metaDescription)).toBe(true);
      }
    }
  });

  it('names a discipline added later in the general texts', () => {
    const es = disciplineCopy({ slug: 'surf', name: 'Surf' }, 'es-MX');
    expect(es.metaTitle).toBe('Surf | YĒKORA');
    expect(es.metaDescription).toBe(
      'Equipo y accesorios de Surf en YĒKORA, seleccionados para salir al aire libre con confianza y con envío a todo México.'
    );
    expect(es.intro).toContain('el equipo de Surf disponible');
    const en = disciplineCopy({ slug: 'surf', name: 'Surfing' }, 'en');
    expect(isDescriptionInRange(en.metaDescription)).toBe(true);
    expect(en.intro).toContain('the Surfing gear');
  });

  it('cuts the description of a discipline with a very long name to 160 characters', () => {
    const name = 'Expediciones de varios días '.repeat(4).trim();
    const copy = disciplineCopy({ slug: 'larga', name }, 'es-MX');
    expect([...copy.metaDescription].length).toBeLessThanOrEqual(160);
    expect(copy.metaDescription.endsWith('…')).toBe(true);
  });
});
