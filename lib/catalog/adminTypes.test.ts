import { describe, expect, it } from 'vitest';
import {
  adminProductSchema,
  facetGroupCreate,
  facetGroupSchema,
  galleryPatch,
  judgeGalleryItemVariants,
  productCreate,
  productPatch,
  productTypeCreate,
  productTypePatch,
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

describe('the slug of a new product (FC 128)', () => {
  it('refuses the one that is a route of the API, and only that one', () => {
    const slugs = ['live', 'live-2', 'mochila-30'];
    expect(
      slugs.map((slug) => productCreate.safeParse({ ...BASE, slug }).success)
    ).toEqual([false, true, true]);
  });
});

describe('T1.4 · GalleryVariantsGate(E, V, O), its 8 rows (FC 117)', () => {
  // E: every digest stored; V: a new photo comes with its versions; O: each version in bounds.
  // Only E ∧ V ∧ O accepts; without E the reference is invalid, without V the versions are
  // required, without O the request is malformed.
  const ACCEPT = 'GALLERY_VARIANTS_ACCEPTED';
  const rows = [
    [
      true,
      true,
      true,
      { mainSide: 800, thumbSide: 300, zoomSide: 2000 },
      ACCEPT,
    ],
    [
      true,
      true,
      false,
      { mainSide: 800, thumbSide: 300, zoomSide: 600 },
      'CAT_VALIDATION_ERROR',
    ],
    [
      true,
      false,
      true,
      { mainSide: 1200, thumbSide: 300, zoomSide: 2000 },
      'CAT_MEDIA_VARIANTS_REQUIRED',
    ],
    [
      true,
      false,
      false,
      { mainSide: 800, thumbSide: null, zoomSide: 600 },
      'CAT_MEDIA_VARIANTS_REQUIRED',
    ],
    [
      false,
      true,
      true,
      { mainSide: 800, thumbSide: 300, zoomSide: 2000 },
      'CAT_REFERENCE_INVALID',
    ],
    [
      false,
      true,
      false,
      { mainSide: 800, thumbSide: 400, zoomSide: 2000 },
      'CAT_REFERENCE_INVALID',
    ],
    [
      false,
      false,
      true,
      { mainSide: 1200, thumbSide: null, zoomSide: null },
      'CAT_REFERENCE_INVALID',
    ],
    [
      false,
      false,
      false,
      { mainSide: 1200, thumbSide: 400, zoomSide: null },
      'CAT_REFERENCE_INVALID',
    ],
  ] as const;
  it.each(rows)('E=%s V=%s O=%s → %s', (stored, _v, _o, sides, verdict) => {
    expect(judgeGalleryItemVariants({ stored, isNew: true, ...sides })).toBe(
      verdict
    );
  });

  it('takes a photo of 300 px alone, and one of 600 px with its thumbnail and no zoom', () => {
    const facts = { stored: true, isNew: true, zoomSide: null };
    expect(
      judgeGalleryItemVariants({ ...facts, mainSide: 300, thumbSide: null })
    ).toBe(ACCEPT);
    expect(
      judgeGalleryItemVariants({ ...facts, mainSide: 600, thumbSide: 300 })
    ).toBe(ACCEPT);
    expect(
      judgeGalleryItemVariants({ ...facts, mainSide: 600, thumbSide: null })
    ).toBe('CAT_MEDIA_VARIANTS_REQUIRED');
  });

  it('lets a photo saved before FC 117 stay without versions, but never out of bounds', () => {
    const old = { stored: true, isNew: false, mainSide: 1200 };
    expect(
      judgeGalleryItemVariants({ ...old, thumbSide: null, zoomSide: null })
    ).toBe(ACCEPT);
    expect(
      judgeGalleryItemVariants({ ...old, thumbSide: 600, zoomSide: null })
    ).toBe('CAT_VALIDATION_ERROR');
  });

  it('reads a missing version as none, and refuses a digest that is not one', () => {
    const digest = 'a'.repeat(64);
    expect(
      galleryPatch.parse({ images: [{ sha256: digest }] }).images[0]
    ).toMatchObject({ sha256: digest, thumbSha256: null, zoomSha256: null });
    expect(
      galleryPatch.safeParse({ images: [{ sha256: digest, zoomSha256: 'x' }] })
        .success
    ).toBe(false);
  });
});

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
    // FC 144: nor does an API from before say where it is featured.
    expect(adminProductSchema.parse(PRODUCT)).not.toHaveProperty(
      'featuredDiscipline'
    );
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

describe('product types and what a property is, in the contract (FC 147)', () => {
  const DOC = 'https://maker.example/uiaa.pdf';
  const GROUP = { code: 'talla', nameEs: 'Talla', nameEn: 'Size' };

  it('creates a property as descriptive and without a document unless told', () => {
    expect(facetGroupCreate.parse(GROUP)).toMatchObject({
      role: 'descriptive',
      requiresDocument: false,
    });
    expect(
      facetGroupCreate.safeParse({ ...GROUP, role: 'other' }).success
    ).toBe(false);
  });

  it('reads the answer of an API from before, which tells no role nor type (Q03)', () => {
    const old = {
      ...GROUP,
      id: 1,
      isRequired: false,
      isOrdered: true,
      isFilterable: true,
      showOnLanding: false,
      isActive: true,
      sortOrder: 0,
      values: [{ id: 1, code: 'm', valueEs: 'M', valueEn: 'M', sortOrder: 0 }],
    };
    expect(facetGroupSchema.parse(old)).toEqual(old);
    expect(adminProductSchema.parse(PRODUCT)).not.toHaveProperty(
      'productTypeId'
    );
  });

  it('asks for each property once, optional and first unless told', () => {
    const type = { slug: 'calzado', nameEs: 'Calzado', nameEn: 'Footwear' };
    expect(productTypeCreate.parse(type)).toMatchObject({
      sortOrder: 0,
      facetGroups: [],
    });
    expect(
      productTypePatch.parse({ facetGroups: [{ groupId: 2 }] }).facetGroups
    ).toEqual([{ groupId: 2, isRequired: false, sortOrder: 0 }]);
    const twice = [{ groupId: 2 }, { groupId: 2, isRequired: true }];
    expect(productTypePatch.safeParse({ facetGroups: twice }).success).toBe(
      false
    );
    expect(productTypePatch.safeParse({ slug: 'otro' }).success).toBe(false);
    expect(
      productTypeCreate.safeParse({ ...type, slug: 'No Es Slug' }).success
    ).toBe(false);
  });

  it('gives a new product no type nor documents unless told, and a patch says nothing of them', () => {
    expect(productCreate.parse(BASE)).toMatchObject({
      productTypeId: null,
      facetEvidences: [],
    });
    expect(productPatch.parse({})).toEqual({});
    expect(productPatch.parse({ productTypeId: null })).toEqual({
      productTypeId: null,
    });
  });

  it.each([
    [[{ valueId: 1, evidenceUrl: DOC }], true],
    [[{ valueId: 1, evidenceUrl: null }], true],
    [[{ valueId: 1, evidenceUrl: 'http://maker.example/a.pdf' }], false],
    [[{ valueId: 1, evidenceUrl: 'javascript:alert(1)' }], false],
    [[{ valueId: 1, evidenceUrl: `https://a.mx/${'a'.repeat(500)}` }], false],
    [
      [
        { valueId: 1, evidenceUrl: DOC },
        { valueId: 1, evidenceUrl: null },
      ],
      false,
    ],
  ])('takes the documents %j: %s', (facetEvidences, taken) => {
    expect(productPatch.safeParse({ facetEvidences }).success).toBe(taken);
  });
});
