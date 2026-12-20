import { describe, expect, it } from 'vitest';
import {
  adminProductSchema,
  productCreate,
  productPatch,
  reconcilePrimaryDiscipline,
  validateProductDisciplines,
} from './adminTypes';

const BASE = {
  sku: 'PACK-30',
  slug: 'mochila-30',
  nameEs: 'Mochila',
  nameEn: 'Backpack',
  descriptionEs: 'Ligera.',
  descriptionEn: 'Light.',
  priceMxnCents: 185000,
  stock: 4,
  discipline: 'montana',
  shippingClass: 'estandar',
  weightGrams: 900,
  lengthMm: 500,
  widthMm: 300,
  heightMm: 200,
  images: [{ sha256: 'a'.repeat(64), altEs: 'Frente' }],
};

const PRODUCT = {
  id: 1,
  sku: 'PACK-30',
  slug: 'mochila-30',
  nameEs: 'Mochila',
  nameEn: 'Backpack',
  descriptionEs: '',
  descriptionEn: '',
  priceMxnCents: 185000,
  stock: 4,
  reservedStock: 0,
  discipline: 'montana',
  brandId: null,
  shippingClass: 'estandar',
  weightGrams: 900,
  lengthMm: 500,
  widthMm: 300,
  heightMm: 200,
  allowsReturn: false,
  isActive: true,
  isTest: false,
  facetValueIds: [],
  gallery: [],
};

describe('T1.1 · ProductDisciplinesValidGate(N, U, P, A), its 16 rows (FC 114)', () => {
  const VALID = 'PRODUCT_DISCIPLINES_ACCEPTED';
  const REFERENCE = 'CAT_REFERENCE_INVALID';
  const BODY = 'CAT_VALIDATION_ERROR';
  it.each([
    [true, true, true, true, VALID],
    [true, true, true, false, REFERENCE],
    [true, true, false, true, BODY],
    [true, true, false, false, BODY],
    [true, false, true, true, BODY],
    [true, false, true, false, BODY],
    [true, false, false, true, BODY],
    [true, false, false, false, BODY],
    [false, true, true, true, BODY],
    [false, true, true, false, BODY],
    [false, true, false, true, BODY],
    [false, true, false, false, BODY],
    [false, false, true, true, BODY],
    [false, false, true, false, BODY],
    [false, false, false, true, BODY],
    [false, false, false, false, BODY],
  ])('N=%s U=%s P=%s A=%s → %s', (n, u, p, a, effect) => {
    expect(validateProductDisciplines(n, u, p, a)).toBe(effect);
  });
});

describe('the main discipline of a product (FC 114 T0.1)', () => {
  it('stays while it is chosen, whatever the order of the list', () => {
    expect(
      reconcilePrimaryDiscipline(
        ['escalada', 'campismo', 'montana'],
        ['montana']
      )
    ).toBe('montana');
  });

  it('passes to the next one the product had when it is unchecked', () => {
    expect(
      reconcilePrimaryDiscipline(
        ['senderismo', 'campismo', 'escalada'],
        ['montana', 'escalada', 'campismo']
      )
    ).toBe('escalada');
  });

  it('is the first of the list when none was there before', () => {
    expect(reconcilePrimaryDiscipline(['escalada', 'campismo'], [])).toBe(
      'escalada'
    );
    expect(reconcilePrimaryDiscipline(['campismo'], ['montana'])).toBe(
      'campismo'
    );
  });

  it('may be told with the list, alone as before, or left out, in every body', () => {
    const { discipline, ...rest } = BASE;
    expect(productCreate.parse(BASE).discipline).toBe(discipline);
    expect(
      productCreate.parse({ ...rest, disciplines: ['escalada'] })
    ).toMatchObject({ disciplines: ['escalada'] });
    expect(productPatch.parse({ disciplines: ['a', 'b'] })).toEqual({
      disciplines: ['a', 'b'],
    });
    const tooMany = Array.from({ length: 21 }, (_, index) => `d-${index}`);
    for (const disciplines of [[], tooMany, ['No Es Slug']]) {
      expect(productCreate.safeParse({ ...BASE, disciplines }).success).toBe(
        false
      );
      expect(productPatch.safeParse({ disciplines }).success).toBe(false);
    }
  });

  it('answers the list in the product, optional so an older answer still reads (Q03)', () => {
    expect(adminProductSchema.parse(PRODUCT)).not.toHaveProperty('disciplines');
    expect(
      adminProductSchema.parse({ ...PRODUCT, disciplines: ['montana'] })
        .disciplines
    ).toEqual(['montana']);
  });
});

describe('product contract of the backoffice, the return flag (FC 073 T0.1)', () => {
  it('accepts returns by default on create, and keeps the flag when given', () => {
    expect(productCreate.parse(BASE).allowsReturn).toBe(true);
    expect(
      productCreate.parse({ ...BASE, allowsReturn: false }).allowsReturn
    ).toBe(false);
  });

  it('refuses a flag that is not a boolean', () => {
    expect(
      productCreate.safeParse({ ...BASE, allowsReturn: 'no' }).success
    ).toBe(false);
  });

  it('lets a patch leave the flag out, or change it', () => {
    expect(productPatch.parse({})).toEqual({});
    expect(productPatch.parse({ allowsReturn: false })).toEqual({
      allowsReturn: false,
    });
  });

  it('answers the flag in the product as the backoffice reads it', () => {
    expect(adminProductSchema.parse(PRODUCT).allowsReturn).toBe(false);
    const without: Partial<typeof PRODUCT> = { ...PRODUCT };
    delete without.allowsReturn;
    expect(adminProductSchema.safeParse(without).success).toBe(false);
  });
});
