import { describe, expect, it } from 'vitest';
import type { Product } from '@/lib/api/catalogClient';
import { matchEntries, searchIndexOf, suggestionsFor } from './search';

const ENTRIES = [
  {
    slug: 'a',
    name: 'Arnés alpino',
    discipline: 'escalada',
    disciplineName: 'Escalada',
    brandName: null,
  },
  {
    slug: 'b',
    name: 'Mochila ligera 28 L',
    discipline: 'senderismo',
    disciplineName: 'Senderismo',
    brandName: null,
  },
  {
    slug: 'c',
    name: 'Casco de montaña',
    discipline: 'montana',
    disciplineName: 'Montaña',
    brandName: 'Petzl',
  },
  {
    slug: 'd',
    name: 'Tenis de trail',
    discipline: 'trail-running',
    disciplineName: 'Trail running',
    brandName: null,
  },
];

describe('product search (FC 047 T0.2, T1.2)', () => {
  it('keeps only what a suggestion shows: no price, no stock', () => {
    const product = {
      slug: 'x',
      name: 'X',
      discipline: 'd',
      disciplineName: 'D',
      brandName: 'B',
      priceMxnCents: 100,
      inStock: true,
    } as unknown as Product;
    expect(searchIndexOf([product])).toEqual([
      {
        slug: 'x',
        name: 'X',
        discipline: 'd',
        disciplineName: 'D',
        brandName: 'B',
        disciplineNames: ['D'],
      },
    ]);
  });

  it('lists every discipline name once, the main one first (FC 120 T1.2)', () => {
    const product = {
      slug: 'x',
      name: 'X',
      discipline: 'd',
      disciplineName: 'D',
      disciplineNames: ['D', 'S', 'S'],
      brandName: null,
    } as unknown as Product;
    expect(searchIndexOf([product])[0].disciplineNames).toEqual(['D', 'S']);
  });

  it('compares without accents or capitals', () => {
    expect(matchEntries(ENTRIES, 'MONTANA').map((e) => e.slug)).toEqual(['c']);
    expect(matchEntries(ENTRIES, 'arnes').map((e) => e.slug)).toEqual(['a']);
  });

  it('finds by a word of the name or by the discipline, every word of the query being needed', () => {
    expect(matchEntries(ENTRIES, 'ligera 28').map((e) => e.slug)).toEqual([
      'b',
    ]);
    expect(matchEntries(ENTRIES, 'trail running').map((e) => e.slug)).toEqual([
      'd',
    ]);
    expect(matchEntries(ENTRIES, 'senderismo').map((e) => e.slug)).toEqual([
      'b',
    ]);
    expect(matchEntries(ENTRIES, 'mochila casco')).toEqual([]);
  });

  it('orders by how well each answers: name start, word start, anywhere; then by name', () => {
    const entries = [
      {
        slug: '1',
        name: 'Bastón de trekking',
        discipline: 'x',
        disciplineName: 'Montaña',
        brandName: null,
      },
      {
        slug: '2',
        name: 'Guantes',
        discipline: 'x',
        disciplineName: 'Trekking',
        brandName: null,
      },
      {
        slug: '3',
        name: 'Trekking pro',
        discipline: 'x',
        disciplineName: 'X',
        brandName: null,
      },
      {
        slug: '4',
        name: 'Mini trekking',
        discipline: 'x',
        disciplineName: 'X',
        brandName: null,
      },
      {
        slug: '5',
        name: 'Camiseta',
        discipline: 'x',
        disciplineName: 'X',
        brandName: null,
      },
    ];
    expect(matchEntries(entries, 'trek').map((e) => e.slug)).toEqual([
      '3',
      '1',
      '4',
      '2',
    ]);
    expect(matchEntries(entries, 'ekk').map((e) => e.slug)).toEqual([
      '1',
      '2',
      '4',
      '3',
    ]);
  });

  it('finds a product by its brand alone, and an absent brand adds no word to the search (FC 047 T1.2)', () => {
    expect(matchEntries(ENTRIES, 'petzl').map((e) => e.slug)).toEqual(['c']);
    expect(matchEntries(ENTRIES, 'PETZL casco').map((e) => e.slug)).toEqual([
      'c',
    ]);
    expect(matchEntries(ENTRIES, 'null')).toEqual([]);
  });

  describe('secondary disciplines (FC 120 T1.2)', () => {
    const WITH_SECONDARY = [
      ...ENTRIES,
      {
        slug: 'e',
        name: 'Cuerda dinámica',
        discipline: 'escalada',
        disciplineName: 'Escalada',
        brandName: 'Beal',
        disciplineNames: ['Escalada', 'Cañonismo'],
      },
      {
        slug: 'f',
        name: 'Cañonismo guía',
        discipline: 'canonismo',
        disciplineName: 'Cañonismo',
        brandName: null,
      },
    ];
    const slugs = (query: string) =>
      matchEntries(WITH_SECONDARY, query).map((e) => e.slug);

    // Q P S: the query has words; they match the main fields; they match with the secondaries.
    it.each([
      ['⊤ ⊤ ⊤', 'escalada', ['a', 'e']],
      ['⊤ ⊤ ⊥', 'arnes', ['a']],
      ['⊤ ⊥ ⊤', 'canonismo beal', ['e']],
      ['⊤ ⊥ ⊥', 'buceo', []],
      ['⊥ · ·', '   ', []],
    ])('row %s: «%s»', (_row, query, expected) => {
      expect(slugs(query)).toEqual(expected);
    });

    it('finds by a secondary discipline without accents or capitals, below a name that starts with the query', () => {
      expect(slugs('CAÑONISMO')).toEqual(['f', 'e']);
    });
  });

  it('gives nothing for an empty query and respects the limit', () => {
    expect(matchEntries(ENTRIES, '   ')).toEqual([]);
    expect(matchEntries(ENTRIES, 'a', 2)).toHaveLength(2);
  });
});

describe('the variants of a family (FC 148 T2.4)', () => {
  const variant = (sku: string, name: string) =>
    ({
      sku,
      slug: sku.toLowerCase(),
      name,
      discipline: 'montana',
      disciplineName: 'Montaña',
      brandName: null,
      familySlug: 'bota',
      familyName: 'Bota alpina',
    }) as unknown as Product;
  const index = searchIndexOf([
    variant('BOTA-N-26', 'Bota alpina — Negro, 26'),
    variant('BOTA-C-27', 'Bota alpina — Café, 27'),
    {
      ...variant('X', 'Bota de agua'),
      slug: 'x',
      familySlug: undefined,
    } as Product,
  ]);

  it('carry their SKU and their family, and a loose product neither', () => {
    expect(index[0]).toMatchObject({
      sku: 'BOTA-N-26',
      familySlug: 'bota',
      familyName: 'Bota alpina',
    });
    expect(Object.keys(index[2])).not.toContain('sku');
  });

  it('are one suggestion, by the variant that answers best', () => {
    const suggested = (query: string, limit = 8) =>
      suggestionsFor(index, query, limit).map(({ slug }) => slug);
    expect(suggested('bota')).toEqual(['bota-c-27', 'x']);
    expect(suggested('bota negro')).toEqual(['bota-n-26']);
    expect(suggested('bota', 1)).toEqual(['bota-c-27']);
    expect(suggested('')).toEqual([]);
  });
});
