// @vitest-environment jsdom
/**
 * FC 148 F3 evidence of the products that come in sizes or colors, in the console: the list, the
 * capture in a grid, the edit, the growth, the join of loose products and the retirement that asks
 * first (T1.4). The client is replaced; the components are the real ones.
 */
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getMessages } from '@/app/i18n';
import {
  addFamilyVariants,
  type AdminFamily,
  type AdminProduct,
  createFacetValue,
  createFamily,
  type FacetGroup,
  listBrands,
  listFacets,
  listFamilies,
  listProducts,
  listProductTypes,
  mergeIntoFamily,
  updateFamily,
  updateProduct,
} from '@/lib/api/catalogAdminClient';
import { fill } from '@/lib/catalog/format';
import { familyFailureText } from './catalogTexts';
import { galleriesOf } from './FamilyForm';
import { ProductsPanel } from './ProductsPanel';

vi.mock('@/lib/api/catalogAdminClient', () => ({
  addFamilyVariants: vi.fn(),
  createFacetValue: vi.fn(),
  createFamily: vi.fn(),
  listBrands: vi.fn(),
  listFacets: vi.fn(),
  listFamilies: vi.fn(),
  listProducts: vi.fn(),
  listProductTypes: vi.fn(),
  mergeIntoFamily: vi.fn(),
  updateFamily: vi.fn(),
  updateProduct: vi.fn(),
}));
/** The crop panel is proved in catalog.test.tsx: here a press adds a photo of its own. */
let photos = 0;
vi.mock('./PhotoCropper', () => ({
  PhotoCropper: ({ onUploaded }: { onUploaded: (photo: object) => void }) => (
    <button
      type="button"
      onClick={() => {
        photos += 1;
        onUploaded({
          sha256: photos.toString(16).padStart(64, '0'),
          thumbSha256: null,
          zoomSha256: null,
          width: 1200,
        });
      }}
    >
      recortar
    </button>
  ),
}));

const api = {
  add: vi.mocked(addFamilyVariants),
  value: vi.mocked(createFacetValue),
  create: vi.mocked(createFamily),
  brands: vi.mocked(listBrands),
  facets: vi.mocked(listFacets),
  families: vi.mocked(listFamilies),
  products: vi.mocked(listProducts),
  types: vi.mocked(listProductTypes),
  merge: vi.mocked(mergeIntoFamily),
  family: vi.mocked(updateFamily),
  product: vi.mocked(updateProduct),
};

const { account } = getMessages('es-MX');
const texts = account.catalog;
const t = texts.families;
const p = texts.products;
const ok = <T,>(data: T) => ({ ok: true as const, data });
const page = <T,>(items: T[], nextCursor: string | null = null) =>
  ok({ items, nextCursor, hasMore: nextCursor !== null, limit: 20 });

const value = (id: number, words: string) => ({
  id,
  code: words.toLowerCase(),
  valueEs: words,
  valueEn: words,
  sortOrder: id,
  isActive: true,
});
const group = (
  id: number,
  code: string,
  nameEs: string,
  values: ReturnType<typeof value>[],
  more: Partial<FacetGroup> = {}
): FacetGroup => ({
  id,
  code,
  nameEs,
  nameEn: nameEs,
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
const COLOR = group(1, 'color', 'Color', [value(1, 'Negro'), value(2, 'Rojo')]);
const SIZE = group(2, 'talla', 'Talla', [value(11, '26'), value(12, '27')]);
const LONG = group(4, 'largo', 'Largo', [value(41, 'Corto')]);
const MATERIAL = group(
  3,
  'material',
  'Material',
  [value(21, 'Piel'), value(22, 'Nailon')],
  {
    role: 'descriptive',
  }
);
const link = (groupId: number, isRequired = false) => ({
  groupId,
  isRequired,
  sortOrder: groupId,
});
const SHOES = {
  id: 1,
  slug: 'calzado',
  nameEs: 'Calzado',
  nameEn: 'Footwear',
  sortOrder: 0,
  isActive: true,
  facetGroups: [link(1), link(2, true), link(4), link(3, true)],
};
const PLAIN = {
  ...SHOES,
  id: 2,
  slug: 'otro',
  nameEs: 'Otro',
  facetGroups: [],
};

const shot = (letter: string) => ({
  sha256: letter.repeat(64),
  altEs: null,
  altEn: null,
  sortOrder: 0,
  isPrimary: true,
});
const variant = (
  id: number,
  sku: string,
  axisValueIds: number[],
  more: Partial<AdminFamily['variants'][number]> = {}
) => ({
  id,
  sku,
  slug: sku.toLowerCase(),
  nameEs: `Bota — ${sku}`,
  nameEn: `Boot — ${sku}`,
  axisValueIds,
  priceMxnCents: 200000,
  weightGrams: 800,
  lengthMm: 300,
  widthMm: 200,
  heightMm: 120,
  barcode: null,
  stock: 5,
  reservedStock: 0,
  isActive: true,
  ...more,
});
const BOOT: AdminFamily = {
  id: 9,
  slug: 'bota',
  productTypeId: 1,
  axes: [
    { groupId: 1, isVisual: true },
    { groupId: 2, isVisual: false },
  ],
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
  facetValueIds: [21],
  facetEvidences: [],
  galleries: [{ valueId: 1, images: [shot('a')] }],
  variants: [
    variant(91, 'BOTA-NEGRO-26', [1, 11]),
    variant(92, 'BOTA-NEGRO-27', [1, 12], {
      priceMxnCents: 250000,
      reservedStock: 2,
    }),
  ],
};
const loose = (
  id: number,
  sku: string,
  facetValueIds: number[],
  more: Partial<AdminProduct> = {}
): AdminProduct => ({
  ...variant(id, sku, []),
  nameEs: `Suelta ${sku}`,
  descriptionEs: '',
  descriptionEn: '',
  discipline: 'senderismo',
  brandId: null,
  shippingClass: 'estandar',
  allowsReturn: true,
  isTest: false,
  productTypeId: 1,
  facetValueIds,
  gallery: [shot(String(id))],
  ...more,
});

const saved = vi.fn();
async function open(
  families: AdminFamily[] = [],
  products: AdminProduct[] = []
) {
  api.families.mockResolvedValue(page(families));
  api.products.mockResolvedValue(page(products));
  render(
    <ProductsPanel
      texts={texts}
      locale="es-MX"
      pager={account.cursorPager}
      onCatalogSaved={saved}
    />
  );
  const button = await screen.findByRole('button', { name: t.new });
  await waitFor(() =>
    expect((button as HTMLButtonElement).disabled).toBe(false)
  );
}
const press = (name: string) =>
  fireEvent.click(screen.getByRole('button', { name }));
const type = (label: string, typed: string, among = screen.getByRole('form')) =>
  fireEvent.change(
    within(among).getByLabelText(label, { selector: 'input,select,textarea' }),
    { target: { value: typed } }
  );
const tick = (name: string) =>
  fireEvent.click(screen.getByRole('checkbox', { name }));
const disabled = (name: string) =>
  (screen.getByRole('button', { name }) as HTMLButtonElement).disabled;
const addPhoto = () => {
  press(texts.media.addPhoto);
  press('recortar');
};

beforeEach(() => {
  photos = 0;
  api.brands.mockResolvedValue(ok([]));
  api.facets.mockResolvedValue(ok([COLOR, SIZE, MATERIAL, LONG]));
  api.types.mockResolvedValue(ok([SHOES, PLAIN]));
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

describe('the list of products with sizes or colors (FC 148 F3)', () => {
  it('shows one row for each, with its lowest price and all its units, and opens its variants', async () => {
    await open([BOOT], [loose(1, 'A', [])]);
    const table = screen.getByRole('table', { name: t.caption });
    expect(within(table).getByText('Desde $2,000.00 MXN')).toBeTruthy();
    expect(within(table).getByText('10 · 2 apartadas')).toBeTruthy();
    expect(within(table).getByText('2 combinaciones')).toBeTruthy();
    expect(within(table).queryByText('BOTA-NEGRO-26')).toBeNull();
    press(`${t.show}: Bota`);
    expect(within(table).getByText('BOTA-NEGRO-26')).toBeTruthy();
    press(`${t.hide}: Bota`);
    expect(within(table).queryByText('BOTA-NEGRO-26')).toBeNull();
    expect(screen.getByRole('heading', { name: t.looseHeading })).toBeTruthy();
    expect(api.products).toHaveBeenCalledWith(
      expect.objectContaining({ loose: true })
    );
  });

  it('counts a single variant in words and, all retired, prices them anyway', async () => {
    const [first] = BOOT.variants;
    await open([
      { ...BOOT, isActive: false, variants: [{ ...first, isActive: false }] },
    ]);
    expect(screen.getByText(t.combinationOne)).toBeTruthy();
    expect(screen.getByText('$2,000.00 MXN')).toBeTruthy();
    expect(screen.getByText(p.retired)).toBeTruthy();
    // Nothing joins a retired one, and an empty list of single products is not shown.
    expect(
      screen.queryByRole('button', { name: `${t.merge.into}: Bota` })
    ).toBeNull();
    expect(screen.queryByText(p.empty)).toBeNull();
  });

  it('searches both lists with one box, from their first page', async () => {
    await open([BOOT]);
    api.families.mockResolvedValue(page<AdminFamily>([]));
    fireEvent.change(screen.getByRole('searchbox'), {
      target: { value: 'nada' },
    });
    expect(await screen.findByText(p.search.noMatches)).toBeTruthy();
    expect(api.families).toHaveBeenLastCalledWith({
      cursor: undefined,
      q: 'nada',
    });
    expect(api.products).toHaveBeenLastCalledWith(
      expect.objectContaining({ q: 'nada' })
    );
  });

  it('says why the families could not be read', async () => {
    api.families.mockResolvedValue({ ok: false, reason: 'offline' });
    api.products.mockResolvedValue(page<AdminProduct>([]));
    render(
      <ProductsPanel
        texts={texts}
        locale="es-MX"
        pager={account.cursorPager}
        onCatalogSaved={saved}
      />
    );
    expect(await screen.findByText(texts.errors.offline)).toBeTruthy();
  });

  it('asks about the units someone counts on before retiring, and accepts only those (T1.4)', async () => {
    const counts = { reservedUnits: 2, stockUnits: 10, inTransitUnits: 1 };
    const reason = 'CAT_VARIANT_RETIRE_CONFIRM_REQUIRED' as const;
    api.family.mockResolvedValueOnce({ ok: false, reason, counts });
    await open([BOOT]);
    press(`${p.retire}: Bota`);
    const panel = await screen.findByRole('region', {
      name: fill(t.retire.title, { name: 'Bota' }),
    });
    expect(
      within(panel)
        .getAllByRole('listitem')
        .map((item) => item.textContent)
    ).toEqual([
      'Apartadas en pedidos: 2',
      'En tiendas y bodega: 10',
      'En camino entre tiendas: 1',
    ]);
    expect(disabled(t.retire.confirm)).toBe(true);
    tick(t.retire.accept);
    // A sale changed them meanwhile: the new ones are asked about, and the box starts again.
    api.family.mockResolvedValueOnce({
      ok: false,
      reason,
      counts: { ...counts, stockUnits: 9 },
    });
    press(t.retire.confirm);
    expect(await screen.findByText('En tiendas y bodega: 9')).toBeTruthy();
    expect(disabled(t.retire.confirm)).toBe(true);
    tick(t.retire.accept);
    api.family.mockResolvedValueOnce(ok(BOOT));
    press(t.retire.confirm);
    expect(
      await screen.findByText(fill(t.retiredDone, { name: 'Bota' }))
    ).toBeTruthy();
    expect(api.family).toHaveBeenLastCalledWith(9, {
      isActive: false,
      confirmRetire: { ...counts, stockUnits: 9 },
    });
    expect(screen.queryByText(t.retire.intro)).toBeNull();
    expect(saved).toHaveBeenCalledTimes(1);
  });

  it('leaves it as it is when the question is not accepted', async () => {
    api.product.mockResolvedValue({
      ok: false,
      reason: 'CAT_VARIANT_RETIRE_CONFIRM_REQUIRED',
      counts: { reservedUnits: 0, stockUnits: 5, inTransitUnits: 0 },
    });
    await open([BOOT]);
    press(`${t.show}: Bota`);
    press(`${p.retire}: Bota — BOTA-NEGRO-26`);
    await screen.findByText(t.retire.intro);
    expect(disabled(`${p.edit}: Bota`)).toBe(true);
    press(t.retire.cancel);
    expect(screen.queryByText(t.retire.intro)).toBeNull();
    expect(api.product).toHaveBeenCalledWith(91, { isActive: false });
  });

  it('retires a variant nobody counts on at once, and brings both back', async () => {
    const [first, second] = BOOT.variants;
    api.product.mockResolvedValue(ok({} as AdminProduct));
    api.family.mockResolvedValue(ok(BOOT));
    await open([
      {
        ...BOOT,
        isActive: false,
        variants: [{ ...first, isActive: false }, second],
      },
    ]);
    press(`${t.show}: Bota`);
    press(`${p.retire}: Bota — BOTA-NEGRO-27`);
    await screen.findByText(fill(p.retiredDone, { sku: 'BOTA-NEGRO-27' }));
    await waitFor(() => expect(disabled(`${p.edit}: Bota`)).toBe(false));
    press(`${p.reactivate}: Bota — BOTA-NEGRO-26`);
    await screen.findByText(fill(p.reactivatedDone, { sku: 'BOTA-NEGRO-26' }));
    await waitFor(() => expect(disabled(`${p.edit}: Bota`)).toBe(false));
    press(`${p.reactivate}: Bota`);
    await screen.findByText(fill(t.reactivatedDone, { name: 'Bota' }));
    await waitFor(() => expect(disabled(`${p.edit}: Bota`)).toBe(false));
    api.family.mockResolvedValue({ ok: false, reason: 'CAT_NOT_FOUND' });
    press(`${p.reactivate}: Bota`);
    expect(await screen.findByText(texts.errors.CAT_NOT_FOUND)).toBeTruthy();
  });
});

describe('the capture in a grid (FC 148 F3)', () => {
  /** Opens the form with its type chosen. */
  async function start(typeName = 'Calzado') {
    await open();
    press(t.new);
    const form = await screen.findByRole('form', { name: t.titleNew });
    expect(within(form).getByText(t.chooseType)).toBeTruthy();
    const select = within(form).getByLabelText(p.productType);
    fireEvent.change(select, {
      target: { value: typeName === 'Calzado' ? '1' : '2' },
    });
    return form;
  }
  /** Fills in everything the boxes ask for, but the photos. */
  function fillIn() {
    type(t.skuBase, 'BOTA');
    type(p.priceMxn, '2000');
    type(p.weight, '800');
    type(p.length, '300');
    type(p.width, '200');
    type(p.height, '120');
    type(p.slug, 'bota');
    type(p.nameEs, 'Bota');
    type(p.nameEn, 'Boot');
    type(p.shippingClass, 'estandar');
    tick(p.disciplineNames.senderismo);
    tick('Piel');
  }

  it('says everything that is missing, and a type without sizes says so', async () => {
    await start('Otro');
    expect(screen.getByText(t.noAxes)).toBeTruthy();
    expect(screen.getByText(t.need.empty)).toBeTruthy();
    expect(screen.getByText(t.need.discipline)).toBeTruthy();
    expect(disabled(t.create)).toBe(true);
    fireEvent.change(screen.getByLabelText(p.productType), {
      target: { value: '1' },
    });
    expect(screen.getByText('Elegir: Talla · Material.')).toBeTruthy();
    for (const name of ['Negro', '26', 'Corto']) tick(name);
    expect(screen.getByText(t.need.axes)).toBeTruthy();
  });

  it('builds one row per combination and creates them all at once, with photos by color', async () => {
    await start();
    fillIn();
    for (const name of ['Negro', 'Rojo', '26', '27']) tick(name);
    const grid = screen.getByRole('table', { name: t.grid });
    expect(within(grid).getAllByRole('row')).toHaveLength(5);
    expect(
      (screen.getByLabelText(`${p.sku}: Negro, 26`) as HTMLInputElement).value
    ).toBe('BOTA-NEGRO-26');
    // One does not exist; another is taken out by mistake and put back.
    press(`${t.remove}: Rojo, 27`);
    press(`${t.remove}: Negro, 27`);
    press(`${t.restore}: Negro, 27`);
    expect(within(grid).getAllByRole('row')).toHaveLength(4);
    type(`${p.priceMxn}: Negro, 27`, '2500');
    press(t.samePrice);
    expect(
      (screen.getByLabelText(`${p.priceMxn}: Negro, 27`) as HTMLInputElement)
        .value
    ).toBe('2000');
    expect(screen.queryByRole('button', { name: t.samePrice })).toBeNull();
    type(`${p.stock}: Negro, 26`, '4');
    press(`${t.more}: Negro, 26`);
    type(`${p.barcode}: Negro, 26`, '12');
    expect(screen.getByText('Corregir los datos de: Negro, 26.')).toBeTruthy();
    type(`${p.barcode}: Negro, 26`, '750100');
    type(`${p.weight}: Negro, 26`, '900');
    press(`${t.less}: Negro, 26`);
    // The color decides the photos until someone says otherwise.
    expect(screen.getByText('Poner fotos en: Negro · Rojo.')).toBeTruthy();
    addPhoto();
    fireEvent.click(screen.getByRole('radio', { name: 'Rojo: 0 de 5' }));
    addPhoto();
    expect(screen.queryByText(t.missing)).toBeNull();
    api.create.mockResolvedValue(ok(BOOT));
    fireEvent.submit(screen.getByRole('form'));
    expect(
      await screen.findByText(fill(t.created, { name: 'Bota', n: '3' }))
    ).toBeTruthy();
    const figures = {
      priceMxnCents: 200000,
      weightGrams: 800,
      lengthMm: 300,
      widthMm: 200,
      heightMm: 120,
    };
    expect(api.create).toHaveBeenCalledWith(
      expect.objectContaining({
        slug: 'bota',
        productTypeId: 1,
        axes: [
          { groupId: 1, isVisual: true },
          { groupId: 2, isVisual: false },
        ],
        nameEs: 'Bota',
        nameEn: 'Boot',
        discipline: 'senderismo',
        allowsReturn: true,
        facetValueIds: [21],
        variants: [
          {
            sku: 'BOTA-NEGRO-26',
            slug: 'bota-negro-26',
            axisValueIds: [1, 11],
            ...figures,
            weightGrams: 900,
            barcode: '750100',
            stock: 4,
          },
          {
            sku: 'BOTA-NEGRO-27',
            slug: 'bota-negro-27',
            axisValueIds: [1, 12],
            ...figures,
            barcode: null,
            stock: 0,
          },
          {
            sku: 'BOTA-ROJO-26',
            slug: 'bota-rojo-26',
            axisValueIds: [2, 11],
            ...figures,
            barcode: null,
            stock: 0,
          },
        ],
      })
    );
    expect(
      api.create.mock.calls[0][0].galleries.map((one) => one.valueId)
    ).toEqual([1, 2]);
    expect(saved).toHaveBeenCalledTimes(1);
  });

  it('takes one gallery for all when nothing decides the photos, and keeps it all when refused', async () => {
    await start();
    fillIn();
    tick('Negro');
    tick('26');
    type(t.visual, '');
    expect(screen.getByText('Poner fotos en: Todas.')).toBeTruthy();
    addPhoto();
    api.create.mockResolvedValue({
      ok: false,
      reason: 'CAT_COMPOSITE_NAME_TOO_LONG',
      variant: { sku: 'BOTA-NEGRO-26', locale: 'es-MX' },
    });
    fireEvent.submit(screen.getByRole('form'));
    expect(
      await screen.findByText(fill(t.nameTooLong, { sku: 'BOTA-NEGRO-26' }))
    ).toBeTruthy();
    expect(api.create.mock.calls[0][0].galleries[0].valueId).toBeNull();
    expect((screen.getByLabelText(p.nameEs) as HTMLInputElement).value).toBe(
      'Bota'
    );
    press(texts.dismiss);
    type(t.visual, '2');
    expect(screen.getByText('Poner fotos en: 26.')).toBeTruthy();
    press(p.back);
    await screen.findByRole('button', { name: t.new });
  });

  it('adds a missing size on the spot, checked, and keeps what was typed when it is refused', async () => {
    await start();
    tick('Negro');
    const add = fill(p.quickAdd, { name: 'Talla' });
    press(add);
    type(p.quickValueEs, '28');
    api.value.mockResolvedValueOnce({ ok: false, reason: 'CAT_CONFLICT' });
    press(p.quickAddSave);
    expect(await screen.findByText(texts.errors.CAT_CONFLICT)).toBeTruthy();
    api.value.mockResolvedValueOnce(ok(value(13, '28')));
    press(p.quickAddSave);
    expect(await screen.findByLabelText(`${p.sku}: Negro, 28`)).toBeTruthy();
  });
});

describe('the edit of one there is (FC 148 F3)', () => {
  async function edit(family = BOOT) {
    await open([family]);
    press(`${p.edit}: Bota`);
    return screen.findByRole('form', { name: t.sharedHeading });
  }

  it('saves what the variants share, sends only the photos touched, and stays open', async () => {
    const form = await edit();
    expect(
      within(form).getByText(fill(t.fixed, { type: 'Calzado', slug: 'bota' }))
    ).toBeTruthy();
    type(p.nameEs, 'Bota alta', form);
    api.family.mockResolvedValue(ok({ ...BOOT, nameEs: 'Bota alta' }));
    fireEvent.submit(form);
    expect(
      await screen.findByText(fill(t.saved, { name: 'Bota alta' }))
    ).toBeTruthy();
    expect(api.family.mock.calls[0]).toEqual([
      9,
      expect.objectContaining({
        nameEs: 'Bota alta',
        facetValueIds: [21],
        galleries: [],
      }),
    ]);
    expect(api.family.mock.calls[0][1]).not.toHaveProperty('productTypeId');
    addPhoto();
    fireEvent.submit(form);
    await waitFor(() => expect(api.family).toHaveBeenCalledTimes(2));
    expect(api.family.mock.calls[1][1].galleries).toMatchObject([
      { valueId: 1, images: [{}, {}] },
    ]);
    expect(saved).toHaveBeenCalled();
  });

  it('demands the properties of its type only once they change, and says a refusal', async () => {
    const form = await edit({
      ...BOOT,
      productTypeId: 7,
      axes: [{ groupId: 2, isVisual: false }],
      facetValueIds: [],
      galleries: [{ valueId: null, images: [shot('a')] }],
      variants: [variant(91, 'BOTA-26', [11])],
    });
    expect(
      within(form).getByText(
        fill(t.fixed, { type: p.noProductType, slug: 'bota' })
      )
    ).toBeTruthy();
    expect(disabled(t.save)).toBe(false);
    api.family.mockResolvedValue({
      ok: false,
      reason: 'CAT_FAMILY_MEMBER_REJECTED',
      variant: { sku: 'BOTA-26', reason: 'axis' },
    });
    fireEvent.submit(form);
    expect(
      await screen.findByText(fill(t.rejected.axis, { sku: 'BOTA-26' }))
    ).toBeTruthy();
  });

  it('sends the document of a certificate again only when its properties change', async () => {
    const rule = group(5, 'norma', 'Norma', [value(51, 'UIAA 105')], {
      role: 'descriptive',
      requiresDocument: true,
    });
    const evidence = {
      valueId: 51,
      evidenceUrl: 'https://maker.example/a.pdf',
    };
    api.facets.mockResolvedValue(ok([COLOR, SIZE, MATERIAL, rule]));
    const form = await edit({
      ...BOOT,
      facetValueIds: [21, 51],
      facetEvidences: [evidence],
    });
    api.family.mockResolvedValue({ ok: false, reason: 'offline' });
    tick('Nailon');
    fireEvent.submit(form);
    await waitFor(() => expect(api.family).toHaveBeenCalled());
    expect(api.family.mock.calls[0][1].facetEvidences).toEqual([evidence]);
  });

  it('asks again for what its type requires when a property is taken away', async () => {
    await edit();
    tick('Piel');
    expect(screen.getByText('Elegir: Material.')).toBeTruthy();
    expect(disabled(t.save)).toBe(true);
  });

  it('saves the figures of one variant by its own button, its SKU and its units only to read', async () => {
    const [first, second] = BOOT.variants;
    await edit({ ...BOOT, variants: [first, { ...second, isActive: false }] });
    expect(screen.queryByLabelText(`${p.sku}: Negro, 26`)).toBeNull();
    expect(screen.getByText(`Negro, 27 · ${p.retired}`)).toBeTruthy();
    const grid = screen.getByRole('table', { name: t.variantsHeading });
    const field = `${p.priceMxn}: Negro, 26`;
    const input = within(grid).getByLabelText(field);
    const save = `${t.saveRow}: Negro, 26`;
    expect(screen.queryByRole('button', { name: save })).toBeNull();
    fireEvent.change(input, { target: { value: '0' } });
    expect(disabled(save)).toBe(true);
    fireEvent.change(input, { target: { value: '2100.50' } });
    api.product.mockResolvedValueOnce({
      ok: false,
      reason: 'CAT_BARCODE_CONFLICT',
    });
    press(save);
    expect(
      await screen.findByText(texts.errors.CAT_BARCODE_CONFLICT)
    ).toBeTruthy();
    api.product.mockResolvedValueOnce(ok({} as AdminProduct));
    press(save);
    await screen.findByText(fill(p.saved, { sku: 'BOTA-NEGRO-26' }));
    expect(api.product).toHaveBeenLastCalledWith(91, {
      priceMxnCents: 210050,
      weightGrams: 800,
      lengthMm: 300,
      widthMm: 200,
      heightMm: 120,
      barcode: null,
    });
    expect(screen.queryByRole('button', { name: save })).toBeNull();
    expect((input as HTMLInputElement).value).toBe('2100.5');
  });

  it('grows: a new color brings its combinations and asks for its photos', async () => {
    await edit();
    press(t.addHeading);
    const form = screen.getByRole('form', { name: t.addHeading });
    // The family has every combination of what it has: nothing to create yet.
    expect(within(form).getByText(t.need.empty)).toBeTruthy();
    fireEvent.click(within(form).getByRole('checkbox', { name: 'Rojo' }));
    expect(
      (within(form).getByLabelText(`${p.sku}: Rojo, 26`) as HTMLInputElement)
        .value
    ).toBe('BOTA-NEGRO-ROJO-26');
    type(t.skuBase, 'BOTA', form);
    type(`${p.priceMxn}`, '2100', form);
    expect(within(form).getByText('Poner fotos en: Rojo.')).toBeTruthy();
    fireEvent.click(
      within(form).getByRole('button', { name: texts.media.addPhoto })
    );
    press('recortar');
    api.add.mockResolvedValueOnce({ ok: false, reason: 'CAT_CONFLICT' });
    fireEvent.submit(form);
    expect(await screen.findByText(texts.errors.CAT_CONFLICT)).toBeTruthy();
    const grown: AdminFamily = {
      ...BOOT,
      galleries: [...BOOT.galleries, { valueId: 2, images: [shot('b')] }],
      variants: [...BOOT.variants, variant(93, 'BOTA-ROJO-26', [2, 11])],
    };
    api.add.mockResolvedValueOnce(ok(grown));
    fireEvent.submit(form);
    expect(
      await screen.findByText(fill(t.added, { name: 'Bota', n: '2' }))
    ).toBeTruthy();
    const [id, body] = api.add.mock.calls[1];
    expect(id).toBe(9);
    expect(body.variants.map((one) => [one.sku, one.priceMxnCents])).toEqual([
      ['BOTA-ROJO-26', 210000],
      ['BOTA-ROJO-27', 210000],
    ]);
    expect(body.galleries?.map((one) => one.valueId)).toEqual([2]);
    // The rest of the form knows the new color and its photos.
    expect(screen.queryByRole('form', { name: t.addHeading })).toBeNull();
    expect(screen.getByRole('radio', { name: 'Rojo: 1 de 5' })).toBeTruthy();
    expect(disabled(t.save)).toBe(false);
  });

  it('offers the one it lacks to be put back, and adds a size on the spot', async () => {
    const lacking: AdminFamily = {
      ...BOOT,
      axes: [
        { groupId: 1, isVisual: false },
        { groupId: 2, isVisual: false },
      ],
      galleries: [{ valueId: null, images: [shot('a')] }],
      variants: [
        variant(91, 'BOTA-NEGRO-26', [1, 11]),
        variant(92, 'BOTA-ROJO-27', [2, 12]),
      ],
    };
    await edit(lacking);
    press(t.addHeading);
    press(`${t.restore}: Rojo, 26`);
    const form = screen.getByRole('form', { name: t.addHeading });
    expect(
      (within(form).getByLabelText(`${p.sku}: Rojo, 26`) as HTMLInputElement)
        .value
    ).toBe('BOTA-ROJO-26');
    const add = fill(p.quickAdd, { name: 'Talla' });
    api.value.mockResolvedValueOnce({ ok: false, reason: 'offline' });
    fireEvent.click(within(form).getByRole('button', { name: add }));
    type(p.quickValueEs, '28', form);
    press(p.quickAddSave);
    await screen.findByText(texts.errors.offline);
    api.value.mockResolvedValueOnce(ok(value(13, '28')));
    press(p.quickAddSave);
    await within(form).findByLabelText(`${p.sku}: Negro, 28`);
    press(`${t.remove}: Negro, 28`);
    press(`${t.remove}: Rojo, 28`);
    // With a property empty there is no combination at all.
    for (const name of ['Negro', 'Rojo'])
      fireEvent.click(within(form).getByRole('checkbox', { name }));
    expect(within(form).getByText(t.need.empty)).toBeTruthy();
    for (const name of ['Negro', 'Rojo'])
      fireEvent.click(within(form).getByRole('checkbox', { name }));
    api.add.mockResolvedValue(ok(lacking));
    fireEvent.submit(form);
    expect(
      await screen.findByText(fill(t.addedOne, { name: 'Bota' }))
    ).toBeTruthy();
    expect(api.add.mock.calls[0][1].galleries).toEqual([]);
  });
});

describe('joining loose products (FC 148 F3)', () => {
  const BLACK = loose(1, 'A', [1, 11, 21]);
  const RED = loose(2, 'B', [2, 11, 21]);
  const m = t.merge;
  const pick = (one: AdminProduct) => tick(`${m.pick}: ${one.nameEs}`);

  async function startJoin(...products: AdminProduct[]) {
    await open([BOOT], products);
    press(m.open);
    await screen.findByRole('table', { name: m.caption });
    await waitFor(() => expect(api.types).toHaveBeenCalled());
  }

  it('asks for the products first, and says why some cannot be joined', async () => {
    const other = loose(3, 'C', [1, 12], { productTypeId: 2 });
    const final = loose(4, 'D', [1, 12], { allowsReturn: false });
    const untyped = loose(5, 'E', [1], { productTypeId: undefined });
    await startJoin(BLACK, other, final, untyped);
    expect(screen.getByText(m.need.products)).toBeTruthy();
    pick(BLACK);
    expect(screen.getByText(m.need.two)).toBeTruthy();
    pick(other);
    expect(screen.getByText(m.need.type)).toBeTruthy();
    pick(other);
    pick(final);
    expect(screen.getByText(m.need.return)).toBeTruthy();
    pick(BLACK);
    pick(final);
    pick(untyped);
    pick(BLACK);
    expect(screen.getByText(m.need.type)).toBeTruthy();
  });

  it('makes one out of them: what sets them apart, photos of each color and where their pages lead', async () => {
    await startJoin(BLACK, RED);
    pick(BLACK);
    pick(RED);
    const form = await screen.findByRole('form', { name: m.titleNew });
    expect(
      (within(form).getByLabelText('Color') as HTMLInputElement).checked
    ).toBe(true);
    expect(
      (within(form).getByLabelText('Talla') as HTMLInputElement).checked
    ).toBe(true);
    fireEvent.click(within(form).getByLabelText('Color'));
    expect(within(form).getByText(m.need.same)).toBeTruthy();
    fireEvent.click(within(form).getByLabelText('Talla'));
    expect(within(form).getByText(m.need.axis)).toBeTruthy();
    fireEvent.click(within(form).getByLabelText('Talla'));
    fireEvent.click(within(form).getByLabelText('Color'));
    expect(within(form).queryByText(m.need.same)).toBeNull();
    type(p.slug, 'bota-nueva', form);
    type(p.nameEs, 'Bota nueva', form);
    expect(
      within(form).getByText('/catalogo/a/ → /catalogo/bota-nueva/')
    ).toBeTruthy();
    expect(
      within(form).getByRole('radio', { name: 'Negro: 1 de 5' })
    ).toBeTruthy();
    addPhoto();
    const request = {
      productIds: [1, 2],
      facetValueIds: [21],
      family: expect.objectContaining({
        nameEs: 'Bota nueva',
        slug: 'bota-nueva',
        productTypeId: 1,
        allowsReturn: true,
        axes: [
          { groupId: 1, isVisual: true },
          { groupId: 2, isVisual: false },
        ],
      }),
      galleries: [
        { valueId: 1, images: [expect.anything(), expect.anything()] },
        { valueId: 2, images: [expect.anything()] },
      ],
    };
    api.merge.mockResolvedValueOnce({
      ok: false,
      reason: 'CAT_FAMILY_DESCRIPTION_DIFFERS',
    });
    fireEvent.submit(form);
    expect(
      await screen.findByText(texts.errors.CAT_FAMILY_DESCRIPTION_DIFFERS)
    ).toBeTruthy();
    expect(api.merge).toHaveBeenCalledWith(expect.objectContaining(request));
    api.merge.mockResolvedValueOnce(ok({ ...BOOT, redirects: [] }));
    fireEvent.submit(form);
    expect(
      await screen.findByText(fill(m.done, { name: 'Bota nueva', n: '2' }))
    ).toBeTruthy();
  });

  it('says when nothing sets them apart, when too much does, and when they describe themselves apart', async () => {
    const bare = loose(3, 'C', []);
    await startJoin(
      bare,
      loose(4, 'D', []),
      loose(5, 'E', [1, 11, 41, 21]),
      loose(6, 'F', [2, 12, 41, 22])
    );
    pick(bare);
    tick(`${m.pick}: Suelta D`);
    expect(await screen.findByText(m.noAxis)).toBeTruthy();
    pick(bare);
    tick(`${m.pick}: Suelta D`);
    tick(`${m.pick}: Suelta E`);
    tick(`${m.pick}: Suelta F`);
    const form = await screen.findByRole('form', { name: m.titleNew });
    expect(within(form).getByText(m.describe)).toBeTruthy();
    fireEvent.click(within(form).getByLabelText('Largo'));
    expect(within(form).getByText(t.need.axes)).toBeTruthy();
    type(t.visual, '2', form);
    expect(
      within(form).getByRole('radio', { name: '26: 1 de 5' })
    ).toBeTruthy();
  });

  it('sends back to edit the ones without the size their type demands', async () => {
    const one = loose(1, 'A', [1, 21]);
    await startJoin(one, loose(2, 'B', [2, 21]));
    pick(one);
    tick(`${m.pick}: Suelta B`);
    const form = await screen.findByRole('form', { name: m.titleNew });
    expect(within(form).getByLabelText('Color')).toBeTruthy();
    expect(within(form).getByText(m.noAxis)).toBeTruthy();
    expect(within(form).getByText('Elegir: Talla.')).toBeTruthy();
  });

  async function joinInto(family: AdminFamily, product: AdminProduct) {
    await open([family], [product]);
    press(`${m.into}: Bota`);
    await screen.findByRole('table', { name: m.caption });
    expect(screen.getByText(m.need.products)).toBeTruthy();
    pick(product);
    return screen.findByRole('form', {
      name: fill(m.titleInto, { name: 'Bota' }),
    });
  }

  it('joins one to a family there is, with the photos of its new color', async () => {
    const form = await joinInto(BOOT, RED);
    expect(within(form).queryByText(m.describe)).toBeNull();
    addPhoto();
    api.merge.mockResolvedValue(ok({ ...BOOT, redirects: [] }));
    fireEvent.submit(form);
    await screen.findByText(fill(m.done, { name: 'Bota', n: '2' }));
    expect(api.merge).toHaveBeenCalledWith({
      familyId: 9,
      productIds: [2],
      galleries: [
        { valueId: 2, images: [expect.anything(), expect.anything()] },
      ],
    });
  });

  it('asks what stays when it describes itself apart, and needs no photos for a color it has', async () => {
    const third = loose(3, 'C', [1, 13, 22]);
    api.facets.mockResolvedValue(
      ok([
        COLOR,
        { ...SIZE, values: [...SIZE.values, value(13, '28')] },
        MATERIAL,
      ])
    );
    const form = await joinInto(BOOT, third);
    expect(within(form).getByText(m.describe)).toBeTruthy();
    expect(within(form).queryByText(t.photos)).toBeNull();
    fireEvent.click(within(form).getByLabelText('Nailon'));
    api.merge.mockResolvedValue(ok({ ...BOOT, redirects: [] }));
    fireEvent.submit(form);
    await waitFor(() => expect(api.merge).toHaveBeenCalled());
    expect(api.merge.mock.calls[0][0]).toMatchObject({
      facetValueIds: [21, 22],
      galleries: [],
    });
  });

  it('refuses one the family already has, or one without its sizes', async () => {
    const form = await joinInto(BOOT, BLACK);
    expect(within(form).getByText(m.need.same)).toBeTruthy();
    cleanup();
    const bare = await joinInto(BOOT, loose(4, 'D', [21]));
    expect(within(bare).getByText(m.noAxis)).toBeTruthy();
  });

  it('says when the single products could not be read, and drops an answer that comes late', async () => {
    await open([], []);
    api.products.mockResolvedValueOnce({ ok: false, reason: 'offline' });
    press(m.open);
    expect(await screen.findByText(texts.errors.offline)).toBeTruthy();
    press(texts.dismiss);
    press(p.back);
    await screen.findByRole('button', { name: m.open });
    const late = Promise.withResolvers<ReturnType<typeof page<AdminProduct>>>();
    api.products.mockReturnValueOnce(late.promise);
    press(m.open);
    press(p.back);
    late.resolve(page([BLACK]));
    await screen.findByRole('button', { name: m.open });
    expect(screen.queryByText(BLACK.nameEs)).toBeNull();
  });
});

describe('the galleries of a request (FC 148)', () => {
  it('sends a gallery nobody filled in as empty, for the API to refuse it', () => {
    expect(galleriesOf({}, ['base'])).toEqual([{ valueId: null, images: [] }]);
  });
});

describe('the words of a refusal about a family (FC 148)', () => {
  it('names the variant when the API does, and falls back to the code', () => {
    const say = (refusal: Partial<Parameters<typeof familyFailureText>[1]>) =>
      familyFailureText(texts, {
        ok: false,
        reason: 'CAT_FAMILY_MEMBER_REJECTED',
        ...refusal,
      });
    expect(say({ variant: { sku: 'A', reason: 'key' } })).toBe(
      fill(t.rejected.key, { sku: 'A' })
    );
    expect(say({ variant: { sku: 'A' } })).toBe(
      texts.errors.CAT_FAMILY_MEMBER_REJECTED
    );
    expect(say({ reason: 'CAT_COMPOSITE_NAME_TOO_LONG' })).toBe(
      texts.errors.CAT_COMPOSITE_NAME_TOO_LONG
    );
  });
});
