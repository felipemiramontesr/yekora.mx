import { describe, expect, it, vi } from 'vitest';
import {
  addFamilyVariants,
  createBrand,
  createFacetGroup,
  createFacetValue,
  createFamily,
  createProduct,
  createProductType,
  fetchSupplierMedia,
  listBrands,
  listFacets,
  listFamilies,
  listProducts,
  listProductTypes,
  listSupplierPhotos,
  getPublishStatus,
  mergeIntoFamily,
  publishCatalog,
  replaceGallery,
  updateBrand,
  updateFacetGroup,
  updateFacetValue,
  updateFamily,
  updateProduct,
  updateProductType,
  uploadMedia,
} from './catalogAdminClient';
import { onSessionExpired } from './http';

const BRAND = {
  id: 1,
  slug: 'cumbre',
  name: 'Cumbre',
  website: null,
  isActive: true,
};

/** A fetch that answers once with `status` and `body`. */
const answering = (status: number, body: unknown) =>
  vi.fn<typeof fetch>(
    async () =>
      new Response(body === undefined ? null : JSON.stringify(body), {
        status,
        headers: { 'Content-Type': 'application/json' },
      })
  );

describe('catalog console client (FC 029 F3)', () => {
  it('reads with the session cookie and no Idempotency-Key', async () => {
    const fetchImpl = answering(200, [BRAND]);
    await expect(listBrands(fetchImpl)).resolves.toEqual({
      ok: true,
      data: [BRAND],
    });
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe('https://apiv1.yekora.mx/v1/admin/catalog/brands');
    expect(init?.credentials).toBe('include');
    expect(init?.headers).not.toHaveProperty('Idempotency-Key');
  });

  it('asks for the products that hold the words, in the language of the screen (FC 105 F2)', async () => {
    const page = { items: [], nextCursor: null, hasMore: false, limit: 50 };
    const searched = answering(200, page);
    await listProducts({ q: 'mochila azul', lang: 'es-MX' }, searched);
    expect(searched.mock.calls[0][0]).toBe(
      'https://apiv1.yekora.mx/v1/admin/catalog/products?q=mochila+azul&lang=es-MX'
    );
    const bare = answering(200, page);
    await listProducts({ q: 'arnés' }, bare);
    expect(bare.mock.calls[0][0]).toBe(
      'https://apiv1.yekora.mx/v1/admin/catalog/products?q=arn%C3%A9s'
    );
  });

  it('writes with a fresh Idempotency-Key each time (ADR 0014)', async () => {
    const fetchImpl = answering(201, BRAND);
    await createBrand({ slug: 'cumbre', name: 'Cumbre' }, fetchImpl);
    await updateBrand(1, { isActive: false }, answering(200, BRAND));
    await createBrand({ slug: 'cumbre', name: 'Cumbre' }, fetchImpl);
    const keys = fetchImpl.mock.calls.map(
      ([, init]) => (init?.headers as Record<string, string>)['Idempotency-Key']
    );
    expect(keys[0]).toMatch(/^[0-9a-f-]{36}$/);
    expect(keys[0]).not.toBe(keys[1]);
    expect(fetchImpl.mock.calls[0][1]).toMatchObject({
      method: 'POST',
      body: '{"slug":"cumbre","name":"Cumbre"}',
    });
  });

  it('sends a PATCH to the brand and a body-less POST to publish', async () => {
    const patch = answering(200, BRAND);
    await updateBrand(7, { name: 'X' }, patch);
    expect(patch.mock.calls[0][0]).toBe(
      'https://apiv1.yekora.mx/v1/admin/catalog/brands/7'
    );
    expect(patch.mock.calls[0][1]?.method).toBe('PATCH');
    const publish = answering(202, {
      code: 'CAT_PUBLISH_REQUESTED',
      workflow: 'deploy.yml',
      ref: 'main',
      requestedAt: '2026-11-07T19:30:00.000Z',
    });
    await expect(publishCatalog(publish)).resolves.toMatchObject({ ok: true });
    expect(publish.mock.calls[0][1]?.body).toBeUndefined();
    expect(publish.mock.calls[0][1]?.headers).not.toHaveProperty(
      'Content-Type'
    );
  });

  it('reads the state of the publication (FC 116 T2.2)', async () => {
    const read = answering(200, {
      state: 'pending',
      pendingCount: 2,
      oldestPendingAt: '2026-12-20T10:30:00.000Z',
      staleReminder: false,
      lastPublishedAt: '2026-12-20T10:00:00.000Z',
      activeStartedAt: null,
      lastFailureAt: null,
      failureReason: null,
      postPublishWarning: false,
    });
    await expect(getPublishStatus(read)).resolves.toMatchObject({
      ok: true,
      data: { state: 'pending', pendingCount: 2 },
    });
    expect(read.mock.calls[0][0]).toBe(
      'https://apiv1.yekora.mx/v1/admin/catalog/publish/status'
    );
    expect(read.mock.calls[0][1]?.method).toBe('GET');
  });

  it.each([
    [409, { detail: 'CAT_CONFLICT' }, 'CAT_CONFLICT'],
    [403, { detail: 'CAT_FORBIDDEN' }, 'CAT_FORBIDDEN'],
    [429, undefined, 'rate_limited'],
    [500, { detail: 'SOMETHING_ELSE' }, 'unknown'],
    [502, undefined, 'unknown'],
  ])('names a %i refusal by its code', async (status, body, reason) => {
    await expect(listBrands(answering(status, body))).resolves.toEqual({
      ok: false,
      reason,
    });
  });

  it('refuses an answer outside the contract, and reports a transport failure', async () => {
    await expect(listBrands(answering(200, [{ id: 'x' }]))).resolves.toEqual({
      ok: false,
      reason: 'invalid',
    });
    await expect(
      listBrands(async () => {
        throw new TypeError('fetch failed');
      })
    ).resolves.toEqual({ ok: false, reason: 'offline' });
  });

  it('uses the global fetch by default', async () => {
    const spy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response('[]', { status: 200 }));
    await listBrands();
    await createBrand({ slug: 'a', name: 'A' }).catch(() => undefined);
    await updateBrand(1, {}).catch(() => undefined);
    await publishCatalog().catch(() => undefined);
    await getPublishStatus().catch(() => undefined);
    expect(spy).toHaveBeenCalledTimes(5);
    spy.mockRestore();
  });
});

describe('facet console client (FC 029 F3b)', () => {
  const VALUE = {
    id: 10,
    code: 'nailon',
    valueEs: 'Nailon',
    valueEn: 'Nylon',
    sortOrder: 0,
  };
  const GROUP = {
    id: 2,
    code: 'material',
    nameEs: 'Material',
    nameEn: 'Material',
    isRequired: false,
    isOrdered: false,
    isFilterable: true,
    showOnLanding: false,
    isActive: true,
    sortOrder: 5,
    values: [VALUE],
  };

  it('reads every group with the session cookie and no Idempotency-Key', async () => {
    const fetchImpl = answering(200, [GROUP]);
    await expect(listFacets(fetchImpl)).resolves.toEqual({
      ok: true,
      data: [GROUP],
    });
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe('https://apiv1.yekora.mx/v1/admin/catalog/facets');
    expect(init?.credentials).toBe('include');
    expect(init?.headers).not.toHaveProperty('Idempotency-Key');
  });

  it('sends each write to its route, under a fresh Idempotency-Key', async () => {
    const group = answering(201, GROUP);
    await createFacetGroup(
      { code: 'material', nameEs: 'Material', nameEn: 'Material' },
      group
    );
    await updateFacetGroup(2, { isActive: false }, answering(200, GROUP));
    const value = answering(201, VALUE);
    await createFacetValue(
      2,
      { code: 'nailon', valueEs: 'Nailon', valueEn: 'Nylon' },
      value
    );
    const relabel = answering(200, VALUE);
    await updateFacetValue(10, { valueEn: 'Nylon 6' }, relabel);
    expect(group.mock.calls[0][0]).toBe(
      'https://apiv1.yekora.mx/v1/admin/catalog/facet-groups'
    );
    expect(group.mock.calls[0][1]).toMatchObject({ method: 'POST' });
    expect(value.mock.calls[0][0]).toBe(
      'https://apiv1.yekora.mx/v1/admin/catalog/facet-groups/2/values'
    );
    expect(relabel.mock.calls[0][0]).toBe(
      'https://apiv1.yekora.mx/v1/admin/catalog/facet-values/10'
    );
    expect(relabel.mock.calls[0][1]).toMatchObject({
      method: 'PATCH',
      body: '{"valueEn":"Nylon 6"}',
    });
    for (const call of [group, value, relabel]) {
      const key = (call.mock.calls[0][1]?.headers as Record<string, string>)[
        'Idempotency-Key'
      ];
      expect(key).toMatch(/^[0-9a-f-]{36}$/);
    }
  });

  it('no longer names a lock on any group (FC 048 T2.1): a refusal it does not know reads as unknown', async () => {
    await expect(
      updateFacetGroup(
        1,
        { isActive: false },
        answering(409, { detail: 'CAT_SYSTEM_GROUP_LOCKED' })
      )
    ).resolves.toEqual({ ok: false, reason: 'unknown' });
  });

  it('uses the global fetch by default', async () => {
    const spy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response('[]', { status: 200 }));
    await listFacets();
    await createFacetGroup({ code: 'a', nameEs: 'A', nameEn: 'A' }).catch(
      () => undefined
    );
    await updateFacetGroup(1, {}).catch(() => undefined);
    await createFacetValue(1, { code: 'a', valueEs: 'A', valueEn: 'A' }).catch(
      () => undefined
    );
    await updateFacetValue(1, {}).catch(() => undefined);
    expect(spy).toHaveBeenCalledTimes(5);
    spy.mockRestore();
  });
});

describe('product type console client (FC 147)', () => {
  const TYPE = {
    id: 1,
    slug: 'calzado',
    nameEs: 'Calzado',
    nameEn: 'Footwear',
    sortOrder: 0,
    isActive: true,
    facetGroups: [{ groupId: 2, isRequired: true, sortOrder: 0 }],
  };
  const API = 'https://apiv1.yekora.mx/v1/admin/catalog/product-types';

  it('reads every type, and sends each write to its route', async () => {
    const list = answering(200, [TYPE]);
    await expect(listProductTypes(list)).resolves.toEqual({
      ok: true,
      data: [TYPE],
    });
    const { id, isActive, ...input } = TYPE;
    const created = answering(201, TYPE);
    await createProductType(input, created);
    const edited = answering(200, TYPE);
    await updateProductType(id, { isActive }, edited);
    expect(
      [list, created, edited].map(({ mock }) => [
        mock.calls[0][1]?.method,
        mock.calls[0][0],
        mock.calls[0][1]?.body,
      ])
    ).toEqual([
      ['GET', API, undefined],
      ['POST', API, JSON.stringify(input)],
      ['PATCH', `${API}/1`, '{"isActive":true}'],
    ]);
  });

  it('uses the global fetch by default', async () => {
    vi.stubGlobal('fetch', answering(500, {}));
    const answers = await Promise.all([
      listProductTypes(),
      createProductType({ slug: 'x', nameEs: 'X', nameEn: 'X' }),
      updateProductType(1, {}),
    ]);
    vi.unstubAllGlobals();
    expect(answers.map((answer) => answer.ok)).toEqual([false, false, false]);
  });

  it.each([
    ['a count', { productCount: 3 }, { productCount: 3 }],
    ['none', {}, {}],
    ['zero', { productCount: 0 }, {}],
    ['half a product', { productCount: 1.5 }, {}],
    ['words', { productCount: '3' }, {}],
  ])(
    'keeps how many products to correct only when the refusal says %s right',
    async (_case, body, kept) => {
      const refused = answering(409, {
        type: 'about:blank',
        title: 'Conflict',
        status: 409,
        detail: 'CAT_FACET_GROUP_MULTI_VALUE',
        ...body,
      });
      await expect(
        updateFacetGroup(2, { role: 'variant_axis' }, refused)
      ).resolves.toEqual({
        ok: false,
        reason: 'CAT_FACET_GROUP_MULTI_VALUE',
        ...kept,
      });
    }
  );
});

describe('the families of the console client (FC 148 F3)', () => {
  const API = 'https://apiv1.yekora.mx/v1/admin/catalog/families';
  const FAMILY = {
    id: 9,
    slug: 'bota',
    productTypeId: 1,
    axes: [{ groupId: 2, isVisual: false }],
    nameEs: 'Bota',
    nameEn: 'Boot',
    descriptionEs: '',
    descriptionEn: '',
    discipline: 'senderismo',
    disciplines: ['senderismo'],
    featuredDiscipline: null,
    featuredUntil: null,
    brandId: null,
    shippingClass: 'estandar',
    allowsReturn: true,
    isActive: true,
    facetValueIds: [],
    facetEvidences: [],
    galleries: [],
    variants: [],
  };
  const PAGE = { items: [FAMILY], nextCursor: null, hasMore: false, limit: 50 };
  const shared = {
    slug: 'bota',
    productTypeId: 1,
    axes: FAMILY.axes,
    nameEs: 'Bota',
    nameEn: 'Boot',
    descriptionEs: '',
    descriptionEn: '',
    discipline: 'senderismo' as const,
    shippingClass: 'estandar' as const,
    allowsReturn: true,
  };
  const added = { variants: [], galleries: [] };

  it('asks for a page of them, for the words of a search, and for the products in none', async () => {
    const plain = answering(200, PAGE);
    const searched = answering(200, PAGE);
    const loose = answering(200, { ...PAGE, items: [] });
    await expect(listFamilies({}, plain)).resolves.toEqual({
      ok: true,
      data: PAGE,
    });
    await listFamilies({ cursor: 'abc', q: 'bota roja' }, searched);
    await listProducts({ loose: true }, loose);
    expect(
      [plain, searched, loose].map(({ mock }) => mock.calls[0][0])
    ).toEqual([
      API,
      `${API}?cursor=abc&q=bota+roja`,
      'https://apiv1.yekora.mx/v1/admin/catalog/products?loose=true',
    ]);
  });

  it('creates, edits, grows and joins them', async () => {
    const calls = [
      answering(201, FAMILY),
      answering(200, FAMILY),
      answering(201, FAMILY),
      answering(200, { ...FAMILY, redirects: [] }),
    ];
    const create = { ...shared, ...added, facetValueIds: [] };
    const merge = { familyId: 9, productIds: [1], galleries: [] };
    const answers = [
      await createFamily(create, calls[0]),
      await updateFamily(9, { isActive: false }, calls[1]),
      await addFamilyVariants(9, added, calls[2]),
      await mergeIntoFamily(merge, calls[3]),
    ];
    expect(answers.map((answer) => answer.ok)).toEqual([
      true,
      true,
      true,
      true,
    ]);
    expect(
      calls.map(({ mock }) => [
        mock.calls[0][1]?.method,
        mock.calls[0][0],
        mock.calls[0][1]?.body,
      ])
    ).toEqual([
      ['POST', API, JSON.stringify(create)],
      ['PATCH', `${API}/9`, '{"isActive":false}'],
      ['POST', `${API}/9/variants`, JSON.stringify(added)],
      ['POST', `${API}/merge`, JSON.stringify(merge)],
    ]);
  });

  it.each([
    [
      'the units to accept',
      'CAT_VARIANT_RETIRE_CONFIRM_REQUIRED',
      { reservedUnits: 1, stockUnits: 2, inTransitUnits: 0 },
      { counts: { reservedUnits: 1, stockUnits: 2, inTransitUnits: 0 } },
    ],
    [
      'half of them, which is none',
      'CAT_VARIANT_RETIRE_CONFIRM_REQUIRED',
      { reservedUnits: 1 },
      {},
    ],
    [
      'the variant that cannot be one',
      'CAT_FAMILY_MEMBER_REJECTED',
      { sku: 'A', reason: 'key' },
      { variant: { sku: 'A', reason: 'key' } },
    ],
    [
      'the name that is too long',
      'CAT_COMPOSITE_NAME_TOO_LONG',
      { sku: 'A', locale: 'en' },
      { variant: { sku: 'A', locale: 'en' } },
    ],
  ])('keeps what a refusal says: %s', async (_case, detail, body, kept) => {
    const refused = answering(409, {
      type: 'about:blank',
      title: 'Conflict',
      status: 409,
      detail,
      ...body,
    });
    await expect(updateFamily(9, {}, refused)).resolves.toEqual({
      ok: false,
      reason: detail,
      ...kept,
    });
  });

  it('uses the global fetch by default', async () => {
    vi.stubGlobal('fetch', answering(500, {}));
    const answers = await Promise.all([
      listFamilies(),
      createFamily({ ...shared, ...added }),
      updateFamily(9, {}),
      addFamilyVariants(9, added),
      mergeIntoFamily({ familyId: 9, productIds: [1] }),
    ]);
    vi.unstubAllGlobals();
    expect(answers.some((answer) => answer.ok)).toBe(false);
  });
});

describe('product console client (FC 029 F3c)', () => {
  const PRODUCT = {
    id: 7,
    sku: 'TRAIL-1',
    slug: 'tenis-trail',
    nameEs: 'Tenis trail',
    nameEn: 'Trail shoes',
    descriptionEs: '',
    descriptionEn: '',
    priceMxnCents: 485000,
    stock: 10,
    reservedStock: 0,
    discipline: 'trail-running',
    brandId: null,
    shippingClass: 'estandar',
    weightGrams: 800,
    lengthMm: 300,
    widthMm: 200,
    heightMm: 120,
    allowsReturn: true,
    isActive: true,
    isTest: false,
    facetValueIds: [],
    gallery: [],
  };

  it('reads a page of products, from its cursor, with the session cookie', async () => {
    const page = {
      items: [PRODUCT],
      nextCursor: null,
      hasMore: false,
      limit: 50,
    };
    const fetchImpl = answering(200, page);
    await expect(listProducts({ cursor: 'a b' }, fetchImpl)).resolves.toEqual({
      ok: true,
      data: page,
    });
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe(
      'https://apiv1.yekora.mx/v1/admin/catalog/products?cursor=a+b'
    );
    expect(init?.credentials).toBe('include');
    expect(init?.headers).not.toHaveProperty('Idempotency-Key');
  });

  it('creates and edits under a fresh Idempotency-Key, and names the new refusals', async () => {
    const create = answering(201, PRODUCT);
    await createProduct(
      {
        sku: 'TRAIL-1',
        slug: 'tenis-trail',
        nameEs: 'Tenis trail',
        nameEn: 'Trail shoes',
        descriptionEs: '',
        descriptionEn: '',
        priceMxnCents: 485000,
        stock: 10,
        discipline: 'trail-running',
        shippingClass: 'estandar',
        weightGrams: 800,
        lengthMm: 300,
        widthMm: 200,
        heightMm: 120,
        images: [{ sha256: 'a'.repeat(64), altEs: 'Frente' }],
      },
      create
    );
    const edit = answering(200, PRODUCT);
    await updateProduct(7, { isActive: false }, edit);
    expect(create.mock.calls[0][0]).toBe(
      'https://apiv1.yekora.mx/v1/admin/catalog/products'
    );
    expect(create.mock.calls[0][1]).toMatchObject({ method: 'POST' });
    expect(edit.mock.calls[0][0]).toBe(
      'https://apiv1.yekora.mx/v1/admin/catalog/products/7'
    );
    expect(edit.mock.calls[0][1]).toMatchObject({
      method: 'PATCH',
      body: '{"isActive":false}',
    });
    for (const call of [create, edit]) {
      const key = (call.mock.calls[0][1]?.headers as Record<string, string>)[
        'Idempotency-Key'
      ];
      expect(key).toMatch(/^[0-9a-f-]{36}$/);
    }
    await expect(
      updateProduct(7, {}, answering(422, { detail: 'CAT_REFERENCE_INVALID' }))
    ).resolves.toEqual({ ok: false, reason: 'CAT_REFERENCE_INVALID' });
    await expect(
      updateProduct(7, {}, answering(409, { detail: 'CAT_CONFLICT' }))
    ).resolves.toEqual({ ok: false, reason: 'CAT_CONFLICT' });
  });

  it('uses the global fetch by default', async () => {
    const spy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response('{}', { status: 200 }));
    await listProducts();
    await createProduct({} as never).catch(() => undefined);
    await updateProduct(1, {}).catch(() => undefined);
    expect(spy).toHaveBeenCalledTimes(3);
    expect(spy.mock.calls[0][0]).toMatch(/\/products$/);
    spy.mockRestore();
  });
});

describe('media console client (FC 029 F3d)', () => {
  const SHA = 'a'.repeat(64);
  const STORED = {
    code: 'MEDIA_ACCEPTED',
    created: true,
    sha256: SHA,
    mimeType: 'image/webp',
    width: 1200,
    height: 1200,
    sizeBytes: 3,
  };

  it('uploads the raw bytes with their own type and a fresh Idempotency-Key, not as JSON', async () => {
    const image = new Blob(['abc'], { type: 'image/webp' });
    const fetchImpl = answering(201, STORED);
    await expect(uploadMedia(image, fetchImpl)).resolves.toEqual({
      ok: true,
      data: STORED,
    });
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe('https://apiv1.yekora.mx/v1/admin/catalog/media');
    expect(init?.method).toBe('POST');
    expect(init?.credentials).toBe('include');
    expect(init?.body).toBe(image);
    const headers = init?.headers as Record<string, string>;
    expect(headers['Content-Type']).toBe('image/webp');
    expect(headers['Idempotency-Key']).toMatch(/^[0-9a-f-]{36}$/);
  });

  it.each([
    [415, 'MEDIA_UNSAFE_TYPE'],
    [413, 'MEDIA_SIZE_EXCEEDED'],
    [422, 'MEDIA_DIMENSIONS_INVALID'],
  ])('names a %i refusal of an upload by its code', async (status, code) => {
    await expect(
      uploadMedia(
        new Blob(['x'], { type: 'image/png' }),
        answering(status, { detail: code })
      )
    ).resolves.toEqual({ ok: false, reason: code });
  });

  it("asks the API for the photos of a supplier's link (FC 115)", async () => {
    const photos = [{ url: 'https://example.com/a.jpg', alt: null }];
    const fetchImpl = answering(200, { photos });
    await expect(
      listSupplierPhotos('https://example.com/a.jpg', fetchImpl)
    ).resolves.toEqual({ ok: true, data: { photos } });
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe(
      'https://apiv1.yekora.mx/v1/admin/catalog/media/supplier-photos'
    );
    expect(init).toMatchObject({
      method: 'POST',
      credentials: 'include',
      body: '{"url":"https://example.com/a.jpg"}',
    });
  });

  it('brings a photo of a supplier as a Blob, small when it is a thumbnail (FC 115)', async () => {
    const fetchImpl = vi.fn<typeof fetch>(
      async () =>
        new Response('bytes', { headers: { 'Content-Type': 'image/webp' } })
    );
    const link = 'https://example.com/a.webp';
    const whole = await fetchSupplierMedia(link, false, fetchImpl);
    expect(whole.ok && whole.data.type).toBe('image/webp');
    expect(whole.ok && (await whole.data.text())).toBe('bytes');
    await fetchSupplierMedia(link, true, fetchImpl);
    expect(fetchImpl.mock.calls.map(([, init]) => init?.body)).toEqual([
      JSON.stringify({ url: link }),
      JSON.stringify({ url: link, width: 300 }),
    ]);
    expect(fetchImpl.mock.calls[0][0]).toBe(
      'https://apiv1.yekora.mx/v1/admin/catalog/media/fetch-supplier'
    );
  });

  it('takes nothing but a photo for a photo (FC 115)', async () => {
    await expect(
      fetchSupplierMedia('https://example.com/', false, answering(200, {}))
    ).resolves.toEqual({ ok: false, reason: 'invalid' });
  });

  it.each([
    [400, 'MEDIA_SUPPLIER_URL_INVALID', 'MEDIA_SUPPLIER_URL_INVALID'],
    [403, 'MEDIA_SUPPLIER_HOST_FORBIDDEN', 'MEDIA_SUPPLIER_HOST_FORBIDDEN'],
    [413, 'MEDIA_SUPPLIER_TOO_LARGE', 'MEDIA_SUPPLIER_TOO_LARGE'],
    [415, 'MEDIA_UNSAFE_TYPE', 'MEDIA_UNSAFE_TYPE'],
    [429, 'MEDIA_SUPPLIER_BUSY', 'rate_limited'],
    [502, 'MEDIA_SUPPLIER_FETCH_FAILED', 'MEDIA_SUPPLIER_FETCH_FAILED'],
  ])(
    'names a %i %s of a link as %s (FC 115)',
    async (status, detail, reason) => {
      const refused = answering(status, { detail });
      await expect(
        fetchSupplierMedia('https://example.com/', false, refused)
      ).resolves.toEqual({ ok: false, reason });
    }
  );

  it('says that the session is gone while a photo was being brought (FC 101, FC 115)', async () => {
    const gone = vi.fn();
    const stop = onSessionExpired(gone);
    const detail = 'SESSION_INVALID_OR_EXPIRED';
    await fetchSupplierMedia(
      'https://a.mx/',
      false,
      answering(401, { detail })
    );
    stop();
    expect(gone).toHaveBeenCalledTimes(1);
  });

  it('replaces the gallery of a product with the digests in order', async () => {
    const fetchImpl = answering(200, {
      id: 7,
      sku: 'TRAIL-1',
      slug: 'tenis-trail',
      nameEs: 'Tenis',
      nameEn: 'Shoes',
      descriptionEs: '',
      descriptionEn: '',
      priceMxnCents: 100,
      stock: 1,
      reservedStock: 0,
      discipline: 'escalada',
      brandId: null,
      shippingClass: 'estandar',
      weightGrams: 1,
      lengthMm: 1,
      widthMm: 1,
      heightMm: 1,
      allowsReturn: true,
      isActive: true,
      isTest: false,
      facetValueIds: [],
      gallery: [],
    });
    const gallery = { images: [{ sha256: SHA, altEs: 'Frente', altEn: null }] };
    await expect(replaceGallery(7, gallery, fetchImpl)).resolves.toMatchObject({
      ok: true,
    });
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe(
      'https://apiv1.yekora.mx/v1/admin/catalog/products/7/media'
    );
    expect(init).toMatchObject({
      method: 'PATCH',
      body: JSON.stringify(gallery),
    });
    expect(init?.headers).toHaveProperty('Idempotency-Key');
  });

  it('uses the global fetch by default', async () => {
    const spy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response('{}', { status: 200 }));
    await uploadMedia(new Blob(['x'], { type: 'image/png' }));
    await replaceGallery(1, { images: [] });
    await listSupplierPhotos('https://example.com/');
    await fetchSupplierMedia('https://example.com/');
    expect(spy).toHaveBeenCalledTimes(4);
    spy.mockRestore();
  });
});
