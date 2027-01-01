/**
 * FC 148 F3 evidence of the draft of a family: the grid and its suggestions, what the API would
 * refuse told before sending it, and what joining loose products proposes (D4, D5, C4).
 */
import { describe, expect, it } from 'vitest';
import type { AdminProduct, FacetGroup } from '@/lib/api/catalogAdminClient';
import {
  axesOfProducts,
  combinationsOf,
  describedApart,
  fieldsOfVariant,
  galleryKeysOf,
  gridProblem,
  isRowInvalid,
  photosOf,
  proposedGalleries,
  redirectsOf,
  type RowFields,
  rowsOf,
  sameCombination,
  skuStartOf,
  variantsOf,
} from './familyDraft';

const value = (id: number, code: string, isActive = true) => ({
  id,
  code,
  valueEs: code,
  valueEn: code,
  sortOrder: id,
  isActive,
});
const group = (
  id: number,
  code: string,
  values: ReturnType<typeof value>[],
  more: Partial<FacetGroup> = {}
): FacetGroup => ({
  id,
  code,
  nameEs: code,
  nameEn: code,
  isRequired: false,
  isOrdered: false,
  isFilterable: true,
  showOnLanding: false,
  isActive: true,
  sortOrder: id,
  role: 'variant_axis',
  values,
  ...more,
});
const BLACK = value(1, 'negro');
const BROWN = value(2, 'cafe');
const S26 = value(11, '26');
const S27 = value(12, '27_5');
const COLOR = group(1, 'color', [BLACK, BROWN, value(3, 'rojo', false)]);
const SIZE = group(2, 'talla', [S26, S27]);
const MATERIAL = group(
  3,
  'material',
  [value(21, 'piel'), value(22, 'nailon')],
  {
    role: 'descriptive',
  }
);
const FIGURES = {
  price: '4850.10',
  weightGrams: '800',
  lengthMm: '300',
  widthMm: '200',
  heightMm: '120',
};
const photo = (letter: string) => ({
  sha256: letter.repeat(64),
  altEs: null,
  altEn: null,
  sortOrder: 0,
  isPrimary: true,
});
const product = (
  id: number,
  facetValueIds: number[],
  more: Partial<AdminProduct> = {}
) =>
  ({
    id,
    slug: `bota-${id}`,
    facetValueIds,
    gallery: [photo(String(id))],
    ...more,
  }) as AdminProduct;
const all = combinationsOf([
  { group: COLOR, values: [BLACK, BROWN] },
  { group: SIZE, values: [S26, S27] },
]);
const rows = (typed: Parameters<typeof rowsOf>[3] = {}) =>
  rowsOf(all, { sku: 'BOTA', slug: 'bota' }, FIGURES, typed);

describe('the grid of a family (FC 148 F3)', () => {
  it('makes one row per combination, the first property varying slowest', () => {
    expect(all.map(({ key }) => key)).toEqual([
      '1:1|2:11',
      '1:1|2:12',
      '1:2|2:11',
      '1:2|2:12',
    ]);
    expect(combinationsOf([])).toEqual([]);
  });

  it('suggests the SKU and the address, and keeps only what was typed in a row', () => {
    const [first, second] = rows({ '1:1|2:12': { price: '5000', sku: 'X-1' } });
    expect(first.fields).toEqual({
      sku: 'BOTA-NEGRO-26',
      slug: 'bota-negro-26',
      stock: '0',
      barcode: '',
      ...FIGURES,
    });
    expect(second.fields).toMatchObject({
      sku: 'X-1',
      slug: 'bota-negro-27-5',
      price: '5000',
      weightGrams: '800',
    });
  });

  it('never cuts the size or the color out of a suggestion', () => {
    const [bare] = rowsOf(all, { sku: '', slug: '' }, FIGURES, {});
    expect(bare.fields.sku).toBe('NEGRO-26');
    const [long] = rowsOf(
      all,
      { sku: 'B'.repeat(80), slug: 'b'.repeat(200) },
      FIGURES,
      {}
    );
    expect(long.fields.sku).toBe(`${'B'.repeat(55)}-NEGRO-26`);
    expect(long.fields.slug).toHaveLength(160);
  });

  it('sends cents, numbers and no empty bar code', () => {
    const [first, second] = variantsOf(
      rows({ '1:1|2:11': { barcode: ' 7501 ', stock: '3', sku: ' A-1 ' } })
    );
    expect(first).toEqual({
      sku: 'A-1',
      slug: 'bota-negro-26',
      axisValueIds: [1, 11],
      priceMxnCents: 485010,
      weightGrams: 800,
      lengthMm: 300,
      widthMm: 200,
      heightMm: 120,
      barcode: '7501',
      stock: 3,
    });
    expect(second.barcode).toBeNull();
  });

  it('says what stops it: nothing, too many, or a text twice', () => {
    expect(gridProblem([])).toBe('empty');
    expect(gridProblem(rows())).toBeNull();
    expect(gridProblem(rows(), 96)).toBeNull();
    expect(gridProblem(rows(), 97)).toBe('tooMany');
    for (const field of ['sku', 'slug', 'barcode'] as const)
      expect(
        gridProblem(
          rows({
            '1:1|2:11': { [field]: 'AB12' },
            '1:2|2:11': { [field]: 'AB12' },
          })
        )
      ).toBe('repeated');
  });

  it.each<[Partial<RowFields>, boolean]>([
    [{}, false],
    [{ barcode: '7501234567890' }, false],
    [{ sku: 'bota' }, true],
    [{ slug: 'Bota' }, true],
    [{ slug: `a${'-a'.repeat(90)}` }, true],
    [{ barcode: '12' }, true],
    [{ stock: '' }, true],
    [{ stock: '1.5' }, true],
    [{ price: '0' }, true],
    [{ weightGrams: 'x' }, true],
    [{ heightMm: '' }, true],
  ])('tells a row the API would refuse: %o', (typed, invalid) => {
    const [first] = rows({ '1:1|2:11': typed });
    expect(isRowInvalid(first.fields, FIGURES)).toBe(invalid);
  });

  it('leaves a figure empty everywhere to its common box', () => {
    const none = { ...FIGURES, price: '' };
    const [first] = rowsOf(all, { sku: 'B', slug: 'b' }, none, {});
    expect(isRowInvalid(first.fields, none)).toBe(false);
  });

  it('fills the boxes of a saved variant, and finds the start its SKUs share', () => {
    const variant = {
      id: 1,
      sku: 'BOTA-NEGRO-26',
      slug: 'bota-negro-26',
      nameEs: '',
      nameEn: '',
      axisValueIds: [1, 11],
      priceMxnCents: 485010,
      weightGrams: 800,
      lengthMm: 300,
      widthMm: 200,
      heightMm: 120,
      barcode: null,
      stock: 4,
      reservedStock: 0,
      isActive: true,
    };
    expect(fieldsOfVariant(variant)).toEqual({
      sku: 'BOTA-NEGRO-26',
      slug: 'bota-negro-26',
      stock: '4',
      barcode: '',
      price: '4850.1',
      weightGrams: '800',
      lengthMm: '300',
      widthMm: '200',
      heightMm: '120',
    });
    expect(fieldsOfVariant({ ...variant, barcode: '7501' }).barcode).toBe(
      '7501'
    );
    expect(skuStartOf(['BOTA-NEGRO-26', 'BOTA-CAFE-26'])).toBe('BOTA');
    expect(skuStartOf(['BOTA-ALPINA-26', 'BOTA-ALPINA-27'])).toBe(
      'BOTA-ALPINA'
    );
    expect(skuStartOf(['A-1', 'B-1'])).toBe('');
  });
});

describe('joining loose products (FC 148 F3)', () => {
  const groups = [COLOR, SIZE, MATERIAL];

  it('offers only the properties of which each one has one active value', () => {
    const [color] = axesOfProducts([product(1, [1]), product(2, [2])], groups);
    expect(color).toEqual({ group: COLOR, values: [BLACK, BROWN] });
    expect(axesOfProducts([product(1, [1]), product(2, [])], groups)).toEqual(
      []
    );
    expect(axesOfProducts([product(1, [3])], groups)).toEqual([]);
    expect(axesOfProducts([product(1, [1, 2])], groups)).toEqual([]);
    expect(
      axesOfProducts([product(1, [1])], [{ ...COLOR, isActive: false }])
    ).toEqual([]);
  });

  it('tells when two would be the same variant', () => {
    const same = [product(1, [1, 11]), product(2, [1, 12])];
    const both = axesOfProducts(same, groups);
    expect(sameCombination(same, both)).toBe(false);
    expect(sameCombination(same, both.slice(0, 1))).toBe(true);
  });

  it('tells when they describe themselves apart, in a value or in its document', () => {
    const paper = (url: string) => ({
      facetEvidences: [{ valueId: 21, evidenceUrl: url }],
    });
    const one = product(1, [1, 21, 22]);
    expect(describedApart([one, product(2, [22, 2, 21])], groups)).toBe(false);
    expect(describedApart([one, product(2, [2, 21])], groups)).toBe(true);
    expect(
      describedApart(
        [
          product(1, [21], paper('https://a.example')),
          product(2, [21], paper('https://b.example')),
        ],
        groups
      )
    ).toBe(true);
  });

  it('proposes the photos of the first product of each color, or of the first one (D5)', () => {
    const products = [
      product(1, [1, 11]),
      product(2, [1, 12]),
      product(3, [2]),
    ];
    const [color] = axesOfProducts(products, [COLOR]);
    const keys = galleryKeysOf(color);
    expect(keys).toEqual([1, 2]);
    const found = proposedGalleries(products, keys);
    expect(found[1]?.[0].sha256).toBe('1'.repeat(64));
    expect(found[2]?.[0].sha256).toBe('3'.repeat(64));
    expect(galleryKeysOf(null)).toEqual(['base']);
    expect(proposedGalleries(products, ['base']).base).toHaveLength(1);
    expect(proposedGalleries([], ['base']).base).toEqual([]);
  });

  it('keeps every version and every text of a photo', () => {
    expect(
      photosOf([
        {
          ...photo('a'),
          thumbSha256: 'b'.repeat(64),
          zoomSha256: 'c'.repeat(64),
          width: 900,
          altEs: 'Frente',
          altEn: 'Front',
        },
        photo('d'),
      ])
    ).toEqual([
      {
        sha256: 'a'.repeat(64),
        thumbSha256: 'b'.repeat(64),
        zoomSha256: 'c'.repeat(64),
        width: 900,
        altEs: 'Frente',
        altEn: 'Front',
      },
      {
        sha256: 'd'.repeat(64),
        thumbSha256: null,
        zoomSha256: null,
        width: undefined,
        altEs: '',
        altEn: '',
      },
    ]);
  });

  it('says where each page of today will lead (C4)', () => {
    expect(redirectsOf([product(1, [])], 'bota', 'en')).toEqual([
      { from: '/en/catalog/bota-1/', to: '/en/catalog/bota/' },
    ]);
  });
});
