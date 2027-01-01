// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { useState } from 'react';
import { getMessages } from '@/app/i18n';
import type { CatalogSection } from '@/lib/account/accountPaths';
import { listOrders, me } from '@/lib/api/accountClient';
import {
  createBrand,
  createFacetGroup,
  createFacetValue,
  type AdminProduct,
  type FacetGroup,
  createProduct,
  fetchSupplierMedia,
  getPublishStatus,
  listBrands,
  listFacets,
  listFamilies,
  listProducts,
  listProductTypes,
  listSupplierPhotos,
  publishCatalog,
  type ProductType,
  type PublishStatus,
  replaceGallery,
  updateBrand,
  updateFacetGroup,
  updateFacetValue,
  updateProduct,
  uploadMedia,
} from '@/lib/api/catalogAdminClient';
import { fill } from '@/lib/catalog/format';
import {
  drawSquare,
  openImage,
  renderSquare,
  renderZoom,
} from '@/lib/catalog/imageCrop';
import { AccountApp } from '../AccountApp';
import { BrandsPanel } from './BrandsPanel';
import { CatalogConsole } from './CatalogConsole';
import { ProductForm } from './ProductForm';

vi.mock('@/lib/api/accountClient', () => ({
  me: vi.fn(),
  logout: vi.fn(),
  forgetDevice: vi.fn(),
  listOrders: vi.fn(),
  readOrder: vi.fn(),
}));
vi.mock('@/lib/catalog/imageCrop', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/catalog/imageCrop')>()),
  openImage: vi.fn(),
  drawSquare: vi.fn(),
  renderSquare: vi.fn(),
  renderZoom: vi.fn(),
}));
vi.mock('@/lib/api/catalogAdminClient', () => ({
  listBrands: vi.fn(),
  createBrand: vi.fn(),
  updateBrand: vi.fn(),
  listFacets: vi.fn(),
  createFacetGroup: vi.fn(),
  updateFacetGroup: vi.fn(),
  createFacetValue: vi.fn(),
  updateFacetValue: vi.fn(),
  listProducts: vi.fn(),
  listFamilies: vi.fn(),
  listProductTypes: vi.fn(),
  createProduct: vi.fn(),
  updateProduct: vi.fn(),
  replaceGallery: vi.fn(),
  uploadMedia: vi.fn(),
  listSupplierPhotos: vi.fn(),
  fetchSupplierMedia: vi.fn(),
  publishCatalog: vi.fn(),
  getPublishStatus: vi.fn(),
}));

const api = {
  me: vi.mocked(me),
  listOrders: vi.mocked(listOrders),
  listBrands: vi.mocked(listBrands),
  createBrand: vi.mocked(createBrand),
  updateBrand: vi.mocked(updateBrand),
  listFacets: vi.mocked(listFacets),
  createFacetGroup: vi.mocked(createFacetGroup),
  updateFacetGroup: vi.mocked(updateFacetGroup),
  createFacetValue: vi.mocked(createFacetValue),
  updateFacetValue: vi.mocked(updateFacetValue),
  listProducts: vi.mocked(listProducts),
  listFamilies: vi.mocked(listFamilies),
  listProductTypes: vi.mocked(listProductTypes),
  createProduct: vi.mocked(createProduct),
  updateProduct: vi.mocked(updateProduct),
  replaceGallery: vi.mocked(replaceGallery),
  uploadMedia: vi.mocked(uploadMedia),
  listSupplierPhotos: vi.mocked(listSupplierPhotos),
  fetchSupplierMedia: vi.mocked(fetchSupplierMedia),
  openImage: vi.mocked(openImage),
  drawSquare: vi.mocked(drawSquare),
  renderSquare: vi.mocked(renderSquare),
  renderZoom: vi.mocked(renderZoom),
  publishCatalog: vi.mocked(publishCatalog),
  getPublishStatus: vi.mocked(getPublishStatus),
};

const { account, checkout } = getMessages('es-MX');
const t = account.catalog;
const ok = <T,>(data: T) => ({ ok: true as const, data });
const no = (reason: string) => ({ ok: false as const, reason }) as never;

const CUMBRE = {
  id: 1,
  slug: 'cumbre',
  name: 'Cumbre',
  website: 'https://cumbre.example',
  isActive: true,
};
const EDITOR = {
  id: 'f0000000-0000-4000-8000-000000000001',
  email: 'editor@example.test',
  fullName: 'Eva Catálogo',
  roles: ['staff_catalog'],
  permissions: ['account:self', 'catalog:write'],
};

/** The console as the area drives it: the open tab lives above it, in the address (FC 052). */
function Console({
  inventoryHref = null,
}: Readonly<{ inventoryHref?: string | null }>) {
  const [open, setOpen] = useState<CatalogSection | null>('marcas');
  return (
    <CatalogConsole
      texts={t}
      locale="es-MX"
      open={open}
      pager={getMessages('es-MX').account.cursorPager}
      inventoryHref={inventoryHref}
      hrefOf={(section) => `/cuenta/catalogo/${section}/`}
      onOpen={setOpen}
    />
  );
}
const renderConsole = () => render(<Console />);
const press = (name: string) =>
  fireEvent.click(screen.getByRole('button', { name }));

/**
 * Crops and uploads one photo through the crop panel; the API answers with `sha256`. A photo of
 * 300 px makes one version only (FC 117), so the panel uploads once.
 */
async function addPhoto(sha256: string) {
  api.openImage.mockResolvedValue({ width: 300, height: 300 } as ImageBitmap);
  api.drawSquare.mockReturnValue(true);
  api.renderSquare.mockResolvedValue(new Blob(['w'], { type: 'image/webp' }));
  api.uploadMedia.mockResolvedValue(
    ok({
      code: 'MEDIA_ACCEPTED',
      created: true,
      sha256,
      mimeType: 'image/webp',
      width: 600,
      height: 600,
      sizeBytes: 4,
    } as const)
  );
  fireEvent.click(screen.getByRole('button', { name: t.media.addPhoto }));
  fireEvent.change(screen.getByLabelText(t.media.choose), {
    target: { files: [new File(['x'], 'foto.png', { type: 'image/png' })] },
  });
  await screen.findByRole('application', { name: t.media.frame });
  fireEvent.click(screen.getByRole('button', { name: t.media.upload }));
  await waitFor(() =>
    expect(document.querySelector(`ol img[src$="${sha256}"]`)).not.toBeNull()
  );
}

/** The state the API answers: published and with nothing waiting, unless a case says otherwise. */
const STATUS: PublishStatus = {
  state: 'clean',
  pendingCount: 0,
  oldestPendingAt: null,
  staleReminder: false,
  lastPublishedAt: '2026-01-05T18:00:00.000Z',
  activeStartedAt: null,
  lastFailureAt: null,
  failureReason: null,
  postPublishWarning: false,
};
const status = (change: Partial<PublishStatus>) =>
  ok({ ...STATUS, ...change } as PublishStatus);
const REQUESTED = ok({
  code: 'CAT_PUBLISH_REQUESTED',
  workflow: 'deploy.yml',
  ref: 'main',
  requestedAt: '2026-11-07T19:30:00.000Z',
} as const);

/** jsdom has no <dialog> methods: showModal only has to open it, as the browser does. */
const showModal = vi.fn(function (this: HTMLDialogElement) {
  this.setAttribute('open', '');
});

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = showModal;
});

beforeEach(() => {
  api.listBrands.mockResolvedValue(ok([CUMBRE]));
  api.listProductTypes.mockResolvedValue(ok([]));
  api.listFamilies.mockResolvedValue(
    ok({ items: [], nextCursor: null, hasMore: false, limit: 20 })
  );
  api.getPublishStatus.mockResolvedValue(status({}));
  api.listOrders.mockResolvedValue(
    ok({ items: [], total: 0, page: 1, pageSize: 20 }) as never
  );
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

/** Any sentence of a template, whatever fills its blanks. */
function said(template: string): RegExp {
  const literal = template.replaceAll(/[.*+?^$()|[\]\\]/g, String.raw`\$&`);
  return new RegExp(`^${literal.replaceAll(/\{\w+\}/g, '.+')}$`);
}

describe('catalog tab of /cuenta (FC 029 F3)', () => {
  it('opens the console at /cuenta/catalogo/ for an account with catalog:write', async () => {
    globalThis.history.replaceState(null, '', '/cuenta/catalogo/');
    api.me.mockResolvedValue(ok(EDITOR));
    render(
      <AccountApp
        locale="es-MX"
        messages={account}
        methods={checkout.method.options}
      />
    );
    expect(
      (
        await screen.findByText(account.adminHub.cards.products.name, {
          selector: 'li',
        })
      ).getAttribute('aria-current')
    ).toBe('page');
    // FC 078 T2.4: its own address is the centre; a card opens its section.
    fireEvent.click(
      await screen.findByRole('link', {
        name: new RegExp(t.center.brands.name),
      })
    );
    expect(await screen.findByText('Cumbre')).toBeTruthy();
    expect(screen.queryByText(account.dashboard.panel)).toBeNull();
  });

  it('never offers the console without catalog:write, even at its path', async () => {
    globalThis.history.replaceState(null, '', '/cuenta/catalogo/');
    api.me.mockResolvedValue(ok({ ...EDITOR, permissions: ['account:self'] }));
    render(
      <AccountApp
        locale="es-MX"
        messages={account}
        methods={checkout.method.options}
      />
    );
    expect(
      (
        await screen.findByText(account.dashboard.orders, { selector: 'li' })
      ).getAttribute('aria-current')
    ).toBe('page');
    expect(screen.queryByText(account.dashboard.catalog)).toBeNull();
    expect(api.listBrands).not.toHaveBeenCalled();
  });
});

describe('brands (FC 029 F3a)', () => {
  it('lists every brand with its status', async () => {
    api.listBrands.mockResolvedValue(
      ok([
        CUMBRE,
        { ...CUMBRE, id: 2, name: 'Vieja', isActive: false, website: null },
      ])
    );
    renderConsole();
    const rows = await screen.findAllByRole('row');
    expect(within(rows[1]).getByText(t.brands.active)).toBeTruthy();
    expect(within(rows[2]).getByText(t.brands.retired)).toBeTruthy();
    expect(within(rows[2]).getByText('—')).toBeTruthy();
  });

  it('says so when there are no brands, or when the list fails', async () => {
    api.listBrands.mockResolvedValueOnce(ok([]));
    renderConsole();
    expect(await screen.findByText(t.brands.empty)).toBeTruthy();
    cleanup();
    api.listBrands.mockResolvedValueOnce(no('SESSION_INVALID_OR_EXPIRED'));
    renderConsole();
    expect(
      await screen.findByText(t.errors.SESSION_INVALID_OR_EXPIRED)
    ).toBeTruthy();
  });

  it('guides each field of the brand forms with how to fill it in and its example (FC 050 T2.1)', async () => {
    api.listBrands.mockResolvedValue(ok([CUMBRE]));
    renderConsole();
    await screen.findByText('Cumbre');
    const said = (field: { description: string; example: string }) =>
      `${field.description} ${t.exampleLabel}: ${field.example}`;
    const hint = (label: string) => {
      const control = screen.getByLabelText(label, { exact: false });
      return document.getElementById(`${control.id}-hint`)?.textContent;
    };
    expect(hint(t.brands.name)).toBe(said(t.brands.fields.name));
    expect(hint(t.brands.slug)).toBe(said(t.brands.fields.slug));
    expect(hint(t.brands.website)).toBe(said(t.brands.fields.website));
    // The edit form of a row guides its own fields too, with ids of its own.
    fireEvent.click(screen.getByRole('button', { name: t.brands.edit }));
    expect(
      screen.getAllByText(t.brands.fields.name.description, { exact: false })
    ).toHaveLength(2);
  });

  it('creates a brand, with no website when the field is empty, and reloads the list', async () => {
    api.createBrand.mockResolvedValue(ok(CUMBRE));
    renderConsole();
    await screen.findByText('Cumbre');
    const form = screen
      .getByRole('heading', { name: t.brands.new })
      .closest('form') as HTMLFormElement;
    fireEvent.change(within(form).getByLabelText(t.brands.name), {
      target: { value: ' Cumbre ' },
    });
    fireEvent.change(
      within(form).getByLabelText(t.brands.slug, { exact: false }),
      {
        target: { value: 'cumbre' },
      }
    );
    fireEvent.submit(form);
    expect(await screen.findByText(said(t.brands.created))).toBeTruthy();
    expect(api.createBrand).toHaveBeenCalledWith({
      slug: 'cumbre',
      name: 'Cumbre',
      website: null,
    });
    expect(api.listBrands).toHaveBeenCalledTimes(2);
    expect(
      (within(form).getByLabelText(t.brands.name) as HTMLInputElement).value
    ).toBe('');
  });

  it('names a refused creation and keeps what was typed', async () => {
    api.createBrand.mockResolvedValue(no('CAT_CONFLICT'));
    renderConsole();
    await screen.findByText('Cumbre');
    const form = screen
      .getByRole('heading', { name: t.brands.new })
      .closest('form') as HTMLFormElement;
    fireEvent.change(within(form).getByLabelText(t.brands.name), {
      target: { value: 'Cumbre' },
    });
    fireEvent.submit(form);
    expect(await screen.findByText(t.errors.CAT_CONFLICT)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: t.dismiss }));
    expect(screen.queryByText(t.errors.CAT_CONFLICT)).toBeNull();
    expect(
      (within(form).getByLabelText(t.brands.name) as HTMLInputElement).value
    ).toBe('Cumbre');
  });

  it('edits a brand’s name and website, or cancels', async () => {
    api.updateBrand.mockResolvedValue(ok(CUMBRE));
    renderConsole();
    await screen.findByText('Cumbre');
    press(t.brands.edit);
    press(t.brands.cancel);
    expect(screen.getByText('Cumbre')).toBeTruthy();
    press(t.brands.edit);
    const row = screen
      .getByDisplayValue('Cumbre')
      .closest('form') as HTMLFormElement;
    fireEvent.change(within(row).getByDisplayValue('https://cumbre.example'), {
      target: { value: '' },
    });
    fireEvent.submit(row);
    expect(await screen.findByText(said(t.brands.saved))).toBeTruthy();
    expect(api.updateBrand).toHaveBeenCalledWith(1, {
      name: 'Cumbre',
      website: null,
    });
  });

  it('opens the edit row of a brand without website with an empty field', async () => {
    api.listBrands.mockResolvedValue(ok([{ ...CUMBRE, website: null }]));
    renderConsole();
    await screen.findByText('Cumbre');
    press(t.brands.edit);
    const row = screen
      .getByDisplayValue('Cumbre')
      .closest('form') as HTMLFormElement;
    expect(
      (row.querySelector('input[name="website"]') as HTMLInputElement).value
    ).toBe('');
  });

  it('reads a missing field as empty, never as text of an object', async () => {
    api.updateBrand.mockResolvedValue(ok(CUMBRE));
    renderConsole();
    await screen.findByText('Cumbre');
    press(t.brands.edit);
    const row = screen
      .getByDisplayValue('Cumbre')
      .closest('form') as HTMLFormElement;
    row.querySelector('input[name="website"]')?.remove();
    fireEvent.submit(row);
    await waitFor(() =>
      expect(api.updateBrand).toHaveBeenCalledWith(1, {
        name: 'Cumbre',
        website: null,
      })
    );
  });

  it('retires an active brand and reactivates a retired one', async () => {
    api.updateBrand.mockResolvedValue(ok(CUMBRE));
    api.listBrands.mockResolvedValue(
      ok([CUMBRE, { ...CUMBRE, id: 2, name: 'Vieja', isActive: false }])
    );
    renderConsole();
    await screen.findByText('Vieja');
    press(t.brands.retire);
    await waitFor(() =>
      expect(api.updateBrand).toHaveBeenCalledWith(1, { isActive: false })
    );
    press(t.brands.reactivate);
    await waitFor(() =>
      expect(api.updateBrand).toHaveBeenCalledWith(2, { isActive: true })
    );
  });

  it('shows a generic message for a refusal it has no name for', async () => {
    api.updateBrand.mockResolvedValue(no('server'));
    renderConsole();
    await screen.findByText('Cumbre');
    press(t.brands.retire);
    expect(await screen.findByText(t.errors.unknown)).toBeTruthy();
  });
});

describe('publish (FC 029 T2.5, FC 116)', () => {
  const p = t.publish;
  const bar = () => screen.queryByRole('region', { name: p.barLabel });
  const inBar = () => within(bar() as HTMLElement);
  const openPublish = () =>
    fireEvent.click(screen.getByRole('tab', { name: t.sections.publish }));

  it('shows no bar while the store is up to date, on the centre or a tab', async () => {
    render(
      <CatalogConsole
        texts={t}
        locale="es-MX"
        open={null}
        pager={getMessages('es-MX').account.cursorPager}
        inventoryHref={null}
        hrefOf={(section) => `/cuenta/catalogo/${section}/`}
        onOpen={vi.fn()}
      />
    );
    await waitFor(() => expect(api.getPublishStatus).toHaveBeenCalled());
    expect(bar()).toBeNull();
    cleanup();
    api.getPublishStatus.mockResolvedValue(
      status({ state: 'pending', pendingCount: 1 })
    );
    render(
      <CatalogConsole
        texts={t}
        locale="es-MX"
        open={null}
        pager={getMessages('es-MX').account.cursorPager}
        inventoryHref={null}
        hrefOf={(section) => `/cuenta/catalogo/${section}/`}
        onOpen={vi.fn()}
      />
    );
    expect(await screen.findByText(p.pendingOne)).toBeTruthy();
    // FC 130 T2.10: it goes out by itself, and the button is still there for who will not wait.
    expect(inBar().getByText(p.pendingAuto)).toBeTruthy();
    expect(inBar().getByRole('button', { name: p.now })).toBeTruthy();
  });

  it('counts what waits over every tab and publishes it from the bar', async () => {
    api.getPublishStatus.mockResolvedValue(
      status({ state: 'pending', pendingCount: 3, staleReminder: true })
    );
    api.publishCatalog.mockResolvedValue(REQUESTED);
    renderConsole();
    expect(
      await screen.findByText(fill(p.pendingMany, { n: '3' }))
    ).toBeTruthy();
    expect(inBar().getByText(p.stale)).toBeTruthy();
    expect(inBar().queryByText(p.pendingAuto)).toBeNull();
    expect(inBar().getByText(p.livePrices)).toBeTruthy();
    api.getPublishStatus.mockResolvedValue(
      status({
        state: 'publishing',
        pendingCount: 0,
        activeStartedAt: '2026-11-07T19:30:00.000Z',
      })
    );
    fireEvent.click(inBar().getByRole('button', { name: p.now }));
    expect(await screen.findByText(p.underWay)).toBeTruthy();
    expect(api.publishCatalog).toHaveBeenCalledOnce();
    expect(inBar().getByText(p.underWayDetail)).toBeTruthy();
    expect(inBar().queryByText(p.savedMeanwhile)).toBeNull();
    // While it runs there is nothing to press, so nobody starts a second one over it.
    expect(inBar().queryByRole('button')).toBeNull();
    // On «Publicar cambios» the bar is the page itself.
    openPublish();
    expect(bar()).toBeNull();
    expect(screen.getByText(p.underWay)).toBeTruthy();
  });

  it('says «Enviando…» while the request travels', async () => {
    api.getPublishStatus.mockResolvedValue(
      status({ state: 'pending', pendingCount: 1 })
    );
    const answers: ((value: typeof REQUESTED) => void)[] = [];
    api.publishCatalog.mockReturnValue(
      new Promise((resolve) => {
        answers.push(resolve);
      })
    );
    renderConsole();
    await screen.findByText(p.pendingOne);
    fireEvent.click(inBar().getByRole('button', { name: p.now }));
    const sending = await screen.findByRole('button', { name: p.publishing });
    expect((sending as HTMLButtonElement).disabled).toBe(true);
    await act(async () => answers[0](REQUESTED));
    expect(await inBar().findByRole('button', { name: p.now })).toBeTruthy();
  });

  it('asks again every 15 s only while it publishes and the tab is in view, and says when it went online', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const hidden = vi.spyOn(document, 'visibilityState', 'get');
    try {
      api.getPublishStatus.mockResolvedValue(
        status({ state: 'publishing', pendingCount: 1 })
      );
      renderConsole();
      expect(await screen.findByText(p.savedMeanwhile)).toBeTruthy();
      expect(api.getPublishStatus).toHaveBeenCalledTimes(1);
      hidden.mockReturnValue('hidden');
      await act(async () => vi.advanceTimersByTime(15_000));
      expect(api.getPublishStatus).toHaveBeenCalledTimes(1);
      await act(async () => vi.advanceTimersByTime(15_000));
      expect(api.getPublishStatus).toHaveBeenCalledTimes(1);
      // Back in view it asks at once, then on each turn of the clock.
      hidden.mockReturnValue('visible');
      api.getPublishStatus.mockResolvedValue(
        status({ state: 'publishing', pendingCount: 1 })
      );
      await act(async () => {
        document.dispatchEvent(new Event('visibilitychange'));
      });
      expect(api.getPublishStatus).toHaveBeenCalledTimes(2);
      const now = new Date().toISOString();
      api.getPublishStatus.mockResolvedValue(
        status({ state: 'pending', pendingCount: 1, lastPublishedAt: now })
      );
      await act(async () => vi.advanceTimersByTime(15_000));
      expect(api.getPublishStatus).toHaveBeenCalledTimes(3);
      // Online, with the change saved meanwhile still waiting: both are said.
      const time = new Date(now).toLocaleString('es-MX', {
        hour: '2-digit',
        minute: '2-digit',
      });
      expect(
        await screen.findByText(fill(p.publishedAt, { time }))
      ).toBeTruthy();
      expect(inBar().getByText(p.pendingOne)).toBeTruthy();
      // Not publishing any more: the clock stops.
      await act(async () => vi.advanceTimersByTime(60_000));
      expect(api.getPublishStatus).toHaveBeenCalledTimes(3);
    } finally {
      hidden.mockRestore();
      vi.useRealTimers();
    }
  });

  /**
   * The console while it publishes, once it listens for the tab coming back. The listener comes with
   * the effect that follows «publishing»: on a busy machine the event could otherwise be sent before
   * it and be lost until the next 15 s poll.
   */
  async function renderPublishing() {
    const listen = vi.spyOn(document, 'addEventListener');
    renderConsole();
    await screen.findByText(p.underWay);
    await waitFor(() =>
      expect(listen).toHaveBeenCalledWith(
        'visibilitychange',
        expect.any(Function)
      )
    );
    listen.mockRestore();
  }

  it('keeps the bar once a publication ended well, with its day when it was not today', async () => {
    api.getPublishStatus.mockResolvedValue(status({ state: 'publishing' }));
    await renderPublishing();
    api.getPublishStatus.mockResolvedValue(status({}));
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    const time = new Date(STATUS.lastPublishedAt as string).toLocaleString(
      'es-MX',
      { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }
    );
    expect(await screen.findByText(fill(p.publishedAt, { time }))).toBeTruthy();
  });

  it('says the store is up to date without a known hour, and warns when the check after it failed', async () => {
    api.getPublishStatus.mockResolvedValue(
      status({ lastPublishedAt: null, postPublishWarning: true })
    );
    renderConsole();
    expect(await screen.findByText(p.upToDate)).toBeTruthy();
    expect(inBar().getByText(p.checkFailed)).toBeTruthy();
  });

  it('offers «Publicar de nuevo» only once the failure is final, and keeps what waits', async () => {
    api.getPublishStatus.mockResolvedValue(
      status({
        state: 'publishing',
        failureReason: null,
        lastFailureAt: '2026-11-07T19:40:00.000Z',
      })
    );
    await renderPublishing();
    api.getPublishStatus.mockResolvedValue(
      status({
        state: 'failed',
        pendingCount: 2,
        failureReason: 'PUBLISH_FAILURE_RETRIES_EXHAUSTED',
      })
    );
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(await screen.findByText(p.failed)).toBeTruthy();
    expect(inBar().getByText(fill(p.pendingMany, { n: '2' }))).toBeTruthy();
    expect(inBar().queryByText(said(p.publishedAt))).toBeNull();
    api.publishCatalog.mockResolvedValue(no('CAT_PUBLISH_FAILED'));
    fireEvent.click(inBar().getByRole('button', { name: p.again }));
    expect(await inBar().findByText(t.errors.CAT_PUBLISH_FAILED)).toBeTruthy();
    fireEvent.click(inBar().getByRole('button', { name: t.dismiss }));
    expect(screen.queryByText(t.errors.CAT_PUBLISH_FAILED)).toBeNull();
  });

  it('explains what publishing does, and publishes while the state cannot be read', async () => {
    api.getPublishStatus.mockResolvedValue(no('NETWORK_ERROR'));
    api.publishCatalog.mockResolvedValue(no('CAT_PUBLISH_UNAVAILABLE'));
    renderConsole();
    await waitFor(() => expect(api.getPublishStatus).toHaveBeenCalled());
    expect(bar()).toBeNull();
    openPublish();
    expect(screen.getByText(p.explain)).toBeTruthy();
    expect(screen.getByText(p.livePrices)).toBeTruthy();
    expect(screen.getByText(p.prepare)).toBeTruthy();
    press(p.button);
    expect(
      await screen.findByText(t.errors.CAT_PUBLISH_UNAVAILABLE)
    ).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: t.dismiss }));
    expect(screen.queryByText(t.errors.CAT_PUBLISH_UNAVAILABLE)).toBeNull();
  });

  it('says when GitHub could not be asked, and still lets the API decide', async () => {
    api.getPublishStatus.mockResolvedValue(
      status({
        state: 'unavailable',
        pendingCount: 1,
        failureReason: 'github_unreachable',
      })
    );
    api.publishCatalog.mockResolvedValue(REQUESTED);
    renderConsole();
    await waitFor(() => expect(api.getPublishStatus).toHaveBeenCalled());
    expect(bar()).toBeNull();
    openPublish();
    expect(await screen.findByText(p.unavailable)).toBeTruthy();
    expect(screen.getByText(p.pendingOne)).toBeTruthy();
    press(p.button);
    await waitFor(() => expect(api.getPublishStatus).toHaveBeenCalledTimes(2));
    expect(api.publishCatalog).toHaveBeenCalledOnce();
  });

  it('says so, with nothing to press, when the server has no way to publish', async () => {
    api.getPublishStatus.mockResolvedValue(status({ state: 'unavailable' }));
    renderConsole();
    openPublish();
    expect(
      await screen.findByText(t.errors.CAT_PUBLISH_UNAVAILABLE)
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: p.button })).toBeNull();
  });

  it('offers «Publicar ahora» beside a saved change, and counts it in the bar', async () => {
    api.createBrand.mockResolvedValue(ok(CUMBRE));
    api.publishCatalog.mockResolvedValue(REQUESTED);
    renderConsole();
    await screen.findByText('Cumbre');
    const form = screen
      .getByRole('heading', { name: t.brands.new })
      .closest('form') as HTMLFormElement;
    fireEvent.change(within(form).getByLabelText(t.brands.name), {
      target: { value: 'Cumbre' },
    });
    api.getPublishStatus.mockResolvedValue(
      status({ state: 'pending', pendingCount: 1 })
    );
    fireEvent.submit(form);
    await screen.findByText(said(t.brands.created));
    expect(await screen.findByText(p.pendingOne)).toBeTruthy();
    const [beside] = screen
      .getAllByRole('button', { name: p.now })
      .filter((button) => !bar()?.contains(button));
    api.getPublishStatus.mockResolvedValue(status({ state: 'publishing' }));
    fireEvent.click(beside);
    expect(await screen.findByText(p.underWay)).toBeTruthy();
    expect(api.publishCatalog).toHaveBeenCalledOnce();
    // While it publishes, a new save offers nothing to press.
    fireEvent.submit(form);
    await waitFor(() => expect(api.createBrand).toHaveBeenCalledTimes(2));
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: p.now })).toBeNull()
    );
  });
});

/** A group of properties: Color (FC 048: every group is the store's, none is a system one). */
const COLOR = {
  id: 1,
  code: 'color',
  nameEs: 'Color',
  nameEn: 'Colour',
  isRequired: true,
  isOrdered: true,
  isFilterable: true,
  showOnLanding: true,
  isActive: true,
  sortOrder: 0,
  values: [
    {
      id: 1,
      code: 'rojo',
      valueEs: 'Rojo',
      valueEn: 'Red',
      sortOrder: 1,
    },
  ],
};
const MATERIAL = {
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
  values: [
    {
      id: 10,
      code: 'nailon',
      valueEs: 'Nailon',
      valueEn: 'Nylon',
      sortOrder: 0,
    },
  ],
};
const VACIA = {
  ...MATERIAL,
  id: 3,
  code: 'vacia',
  nameEs: 'Vacía',
  nameEn: 'Empty',
  isFilterable: false,
  isActive: false,
  values: [],
};

it('opens the product types from their tab (FC 147 T2.5)', async () => {
  api.listFacets.mockResolvedValue(ok([]));
  renderConsole();
  fireEvent.click(screen.getByRole('tab', { name: t.sections.types }));
  expect(await screen.findByText(t.types.empty)).toBeTruthy();
});

describe('facets (FC 029 F3b)', () => {
  const f = t.facets;
  const group = (name: string) => screen.getByRole('article', { name });
  const form = (name: string) => screen.getByRole('form', { name });
  const type = (scope: HTMLElement, label: string, value: string) =>
    fireEvent.change(within(scope).getByLabelText(label, { exact: false }), {
      target: { value },
    });

  async function openFacets(...groups: FacetGroup[]) {
    api.listFacets.mockResolvedValue(ok(groups));
    renderConsole();
    fireEvent.click(screen.getByRole('tab', { name: t.sections.facets }));
    await screen.findByRole('form', { name: f.newGroup });
  }

  it('lists each group with its flags, status and values; no group is locked', async () => {
    await openFacets(COLOR, MATERIAL, VACIA);
    const color = group('Color');
    expect(
      within(color).getByText(
        `${f.flags.ordered} · ${f.flags.filterable} · ${f.flags.landing} · ${f.roleShort.descriptive}`
      )
    ).toBeTruthy();
    expect(within(color).getByText('Rojo')).toBeTruthy();
    // FC 048: every group can be renamed and retired, and its values edited and added.
    expect(
      within(color).getByRole('button', { name: `${f.edit}: Color` })
    ).toBeTruthy();
    expect(
      within(color).getByRole('button', { name: `${f.retire}: Color` })
    ).toBeTruthy();
    expect(
      within(color).getByRole('button', { name: `${f.edit}: Rojo` })
    ).toBeTruthy();
    expect(
      screen.getByRole('form', { name: `${f.newValue}: Color` })
    ).toBeTruthy();
    const vacia = group('Vacía');
    expect(within(vacia).getByText(f.retired)).toBeTruthy();
    expect(within(vacia).getByText(f.noValues)).toBeTruthy();
    expect(
      within(vacia).getByRole('button', { name: `${f.reactivate}: Vacía` })
    ).toBeTruthy();
  });

  it('says so when there are no groups, or when the list fails', async () => {
    await openFacets();
    expect(screen.getByText(f.empty)).toBeTruthy();
    cleanup();
    api.listFacets.mockResolvedValueOnce(no('SESSION_INVALID_OR_EXPIRED'));
    renderConsole();
    fireEvent.click(screen.getByRole('tab', { name: t.sections.facets }));
    expect(
      await screen.findByText(t.errors.SESSION_INVALID_OR_EXPIRED)
    ).toBeTruthy();
    expect(screen.getByText(t.loading)).toBeTruthy();
  });

  it('creates a group with its flags, reloads the list and clears the form', async () => {
    api.createFacetGroup.mockResolvedValue(ok(MATERIAL));
    await openFacets(COLOR);
    const create = form(f.newGroup);
    type(create, f.code, 'peso');
    type(create, f.nameEs, ' Peso ');
    type(create, f.nameEn, 'Weight');
    fireEvent.click(within(create).getByLabelText(f.flags.landing));
    fireEvent.submit(create);
    expect(await screen.findByText(said(f.groupCreated))).toBeTruthy();
    expect(api.createFacetGroup).toHaveBeenCalledWith({
      code: 'peso',
      nameEs: 'Peso',
      nameEn: 'Weight',
      sortOrder: 0,
      isOrdered: false,
      isFilterable: true,
      showOnLanding: true,
      role: 'descriptive',
      requiresDocument: false,
    });
    expect(api.listFacets).toHaveBeenCalledTimes(2);
    expect(
      (within(create).getByLabelText(f.nameEs) as HTMLInputElement).value
    ).toBe('');
    expect(
      (within(create).getByLabelText(f.flags.landing) as HTMLInputElement)
        .checked
    ).toBe(false);
  });

  it('names a refused creation and keeps what was typed', async () => {
    api.createFacetGroup.mockResolvedValue(no('CAT_CONFLICT'));
    await openFacets(COLOR);
    const create = form(f.newGroup);
    type(create, f.code, 'nivel');
    type(create, f.nameEs, 'Otro');
    type(create, f.nameEn, 'Other');
    fireEvent.submit(create);
    expect(await screen.findByText(t.errors.CAT_CONFLICT)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: t.dismiss }));
    expect(screen.queryByText(t.errors.CAT_CONFLICT)).toBeNull();
    expect(
      (within(create).getByLabelText(f.nameEs) as HTMLInputElement).value
    ).toBe('Otro');
  });

  it('edits a group’s names, order and flags, or cancels', async () => {
    api.updateFacetGroup.mockResolvedValue(ok(MATERIAL));
    await openFacets(COLOR, MATERIAL);
    fireEvent.click(
      screen.getByRole('button', { name: `${f.edit}: Material` })
    );
    fireEvent.click(screen.getByRole('button', { name: f.cancel }));
    expect(
      screen.getByRole('button', { name: `${f.edit}: Material` })
    ).toBeTruthy();
    fireEvent.click(
      screen.getByRole('button', { name: `${f.edit}: Material` })
    );
    const edit = form(`${f.edit}: Material`);
    type(edit, f.nameEs, 'Materiales');
    fireEvent.click(within(edit).getByLabelText(f.flags.filterable));
    // FC 147 O3: what is required is said by each product type, no longer here.
    expect(within(edit).queryByLabelText('Obligatorio')).toBeNull();
    fireEvent.submit(edit);
    expect(await screen.findByText(said(f.groupSaved))).toBeTruthy();
    expect(api.updateFacetGroup).toHaveBeenCalledWith(2, {
      nameEs: 'Materiales',
      nameEn: 'Material',
      sortOrder: 5,
      isOrdered: false,
      isFilterable: false,
      showOnLanding: false,
      role: 'descriptive',
      requiresDocument: false,
    });
  });

  it('retires an active group and reactivates a retired one', async () => {
    api.updateFacetGroup.mockResolvedValue(ok(MATERIAL));
    await openFacets(MATERIAL, VACIA);
    fireEvent.click(
      screen.getByRole('button', { name: `${f.retire}: Material` })
    );
    await waitFor(() =>
      expect(api.updateFacetGroup).toHaveBeenCalledWith(2, { isActive: false })
    );
    fireEvent.click(
      screen.getByRole('button', { name: `${f.reactivate}: Vacía` })
    );
    await waitFor(() =>
      expect(api.updateFacetGroup).toHaveBeenCalledWith(3, { isActive: true })
    );
  });

  it('adds a value to a group and clears the form, and keeps it when refused', async () => {
    api.createFacetValue.mockResolvedValue(ok(MATERIAL.values[0]));
    await openFacets(MATERIAL);
    const add = form(`${f.newValue}: Material`);
    type(add, f.code, 'poliester');
    type(add, f.valueEs, 'Poliéster');
    type(add, f.valueEn, 'Polyester');
    fireEvent.submit(add);
    expect(await screen.findByText(said(f.valueAdded))).toBeTruthy();
    expect(api.createFacetValue).toHaveBeenCalledWith(2, {
      code: 'poliester',
      valueEs: 'Poliéster',
      valueEn: 'Polyester',
      sortOrder: 0,
    });
    await waitFor(() =>
      expect(
        (within(add).getByLabelText(f.valueEs) as HTMLInputElement).value
      ).toBe('')
    );
    api.createFacetValue.mockResolvedValue(no('CAT_CONFLICT'));
    type(add, f.code, 'nailon');
    type(add, f.valueEs, 'Repetido');
    fireEvent.submit(add);
    expect(await screen.findByText(t.errors.CAT_CONFLICT)).toBeTruthy();
    expect(
      (within(add).getByLabelText(f.valueEs) as HTMLInputElement).value
    ).toBe('Repetido');
  });

  it('relabels a value, or cancels', async () => {
    api.updateFacetValue.mockResolvedValue(ok(MATERIAL.values[0]));
    await openFacets(MATERIAL);
    fireEvent.click(screen.getByRole('button', { name: `${f.edit}: Nailon` }));
    fireEvent.click(screen.getByRole('button', { name: f.cancel }));
    fireEvent.click(screen.getByRole('button', { name: `${f.edit}: Nailon` }));
    const edit = form(`${f.edit}: Nailon`);
    type(edit, f.valueEn, 'Nylon 6');
    fireEvent.submit(edit);
    expect(await screen.findByText(said(f.valueSaved))).toBeTruthy();
    expect(api.updateFacetValue).toHaveBeenCalledWith(10, {
      valueEs: 'Nailon',
      valueEn: 'Nylon 6',
      sortOrder: 0,
    });
  });

  it('warns that the new words of a size or a color reach the names of its products (FC 148 D2)', async () => {
    const axis = { ...MATERIAL, role: 'variant_axis' as const };
    await openFacets(axis);
    expect(screen.queryByText(f.valueRenameNote)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: `${f.edit}: Nailon` }));
    expect(screen.getByText(f.valueRenameNote)).toBeTruthy();
  });

  it('says what a property is for, and that a variant axis never needs a document (FC 147)', async () => {
    api.createFacetGroup.mockResolvedValue(ok(MATERIAL));
    await openFacets(COLOR);
    const create = form(f.newGroup);
    // P4: one group for each sizing system.
    expect(within(create).getByText(f.sizeHelp)).toBeTruthy();
    const document = () =>
      within(create).getByLabelText(f.requiresDocument) as HTMLInputElement;
    fireEvent.click(document());
    expect(document().checked).toBe(true);
    type(create, f.role, 'variant_axis');
    expect([document().checked, document().disabled]).toEqual([false, true]);
    expect(within(create).getByText(f.documentNotForAxis)).toBeTruthy();
    type(create, f.code, 'talla-ropa');
    type(create, f.nameEs, 'Talla de ropa');
    type(create, f.nameEn, 'Clothing size');
    fireEvent.submit(create);
    await screen.findByText(said(f.groupCreated));
    expect(api.createFacetGroup).toHaveBeenCalledWith(
      expect.objectContaining({ role: 'variant_axis', requiresDocument: false })
    );
    // The form starts over as descriptive.
    expect(
      (
        within(create).getByLabelText(f.role, {
          exact: false,
        }) as HTMLSelectElement
      ).value
    ).toBe('descriptive');
    expect([document().checked, document().disabled]).toEqual([false, false]);
  });

  it.each([
    [1, f.undocumentedOne],
    [4, fill(f.undocumentedNotice, { n: '4' })],
  ])(
    'tells before saving that %i products would stop showing it (FC 147 P6)',
    async (undocumentedProductCount, notice) => {
      await openFacets({ ...MATERIAL, undocumentedProductCount });
      press(`${f.edit}: Material`);
      const edit = form(`${f.edit}: Material`);
      expect(screen.queryByText(notice)).toBeNull();
      fireEvent.click(within(edit).getByLabelText(f.requiresDocument));
      expect(within(edit).getByText(notice)).toBeTruthy();
      type(edit, f.role, 'variant_axis');
      expect(screen.queryByText(notice)).toBeNull();
    }
  );

  it('says nothing of the documents a property already asked for, and names it in its summary', async () => {
    await openFacets({
      ...MATERIAL,
      requiresDocument: true,
      undocumentedProductCount: 4,
    });
    expect(
      screen.getByText(
        `${f.flags.filterable} · ${f.roleShort.descriptive} · ${f.requiresDocument}`
      )
    ).toBeTruthy();
    press(`${f.edit}: Material`);
    expect(
      screen.queryByText(fill(f.undocumentedNotice, { n: '4' }))
    ).toBeNull();
  });

  it.each([
    [3, fill(f.multiValueCount, { n: '3' })],
    [1, f.multiValueOne],
    [undefined, t.errors.CAT_FACET_GROUP_MULTI_VALUE],
  ])(
    'says how many products to correct first, or no number at all: %s',
    async (productCount, message) => {
      api.updateFacetGroup.mockResolvedValue({
        ok: false,
        reason: 'CAT_FACET_GROUP_MULTI_VALUE',
        productCount,
      });
      await openFacets(MATERIAL);
      press(`${f.edit}: Material`);
      fireEvent.submit(form(`${f.edit}: Material`));
      expect(await screen.findByText(message)).toBeTruthy();
      expect(message).not.toMatch(/[{}]/);
    }
  );

  it('retires a value and brings it back, never erasing it (FC 147)', async () => {
    api.updateFacetValue.mockResolvedValue(ok(MATERIAL.values[0]));
    const lona = {
      ...MATERIAL.values[0],
      id: 11,
      code: 'lona',
      valueEs: 'Lona',
      isActive: false,
    };
    await openFacets({ ...MATERIAL, values: [...MATERIAL.values, lona] });
    expect(screen.getByText(`Lona · ${f.retired}`)).toBeTruthy();
    press(`${f.retire}: Nailon`);
    expect(
      await screen.findByText(fill(f.valueRetired, { name: 'Nailon' }))
    ).toBeTruthy();
    expect(api.updateFacetValue).toHaveBeenLastCalledWith(10, {
      isActive: false,
    });
    press(`${f.reactivate}: Lona`);
    expect(
      await screen.findByText(fill(f.valueReactivated, { name: 'Lona' }))
    ).toBeTruthy();
    expect(api.updateFacetValue).toHaveBeenLastCalledWith(11, {
      isActive: true,
    });
  });
});

/** A group with a few values, as the product form offers them. */
const COLORS = {
  ...COLOR,
  values: [
    {
      id: 1,
      code: 'azul',
      valueEs: 'Azul',
      valueEn: 'Blue',
      sortOrder: 1,
    },
    {
      id: 2,
      code: 'verde',
      valueEs: 'Verde',
      valueEn: 'Green',
      sortOrder: 2,
    },
  ],
};
const OLD_BRAND = {
  ...CUMBRE,
  id: 2,
  slug: 'vieja',
  name: 'Vieja',
  isActive: false,
};
const TRAIL: AdminProduct = {
  id: 7,
  sku: 'TRAIL-1',
  slug: 'tenis-trail',
  nameEs: 'Tenis trail',
  nameEn: 'Trail shoes',
  descriptionEs: 'Para correr en montaña.',
  descriptionEn: 'For mountain running.',
  priceMxnCents: 485000,
  stock: 10,
  reservedStock: 2,
  discipline: 'trail-running',
  brandId: 1,
  shippingClass: 'estandar',
  weightGrams: 800,
  lengthMm: 300,
  widthMm: 200,
  heightMm: 120,
  allowsReturn: true,
  isActive: true,
  isTest: false,
  facetValueIds: [10],
  gallery: [],
};
const OLD_TEST = {
  ...TRAIL,
  id: 8,
  sku: 'OLD-1',
  slug: 'viejo',
  nameEs: 'Viejo de prueba',
  reservedStock: 0,
  brandId: null,
  isActive: false,
  isTest: true,
  facetValueIds: [],
};
const pageOf = (items: AdminProduct[], nextCursor: string | null = null) =>
  ok({ items, nextCursor, hasMore: nextCursor !== null, limit: 50 });

describe('products (FC 029 F3c)', () => {
  const p = t.products;
  const type = (label: string, value: string) =>
    fireEvent.change(screen.getByLabelText(label, { exact: false }), {
      target: { value },
    });
  /** The box of one discipline, and the choice that makes it the main one (FC 114). */
  const box = (name: string) =>
    screen.getByRole('checkbox', { name }) as HTMLInputElement;
  const mainChoice = (name: string) =>
    screen.queryByRole('radio', {
      name: fill(p.mainDisciplineOf, { name }),
    }) as HTMLInputElement | null;
  const pick = (name: string) => fireEvent.click(box(name));
  async function editProduct(product: AdminProduct) {
    api.updateProduct.mockResolvedValue(ok(product));
    await openProducts(product);
    fireEvent.click(
      screen.getByRole('button', { name: `${p.edit}: Tenis trail` })
    );
    return screen.findByRole('form', { name: p.titleEdit });
  }

  async function openProducts(...items: AdminProduct[]) {
    api.listProducts.mockResolvedValue(pageOf(items));
    api.listBrands.mockResolvedValue(ok([CUMBRE, OLD_BRAND]));
    api.listFacets.mockResolvedValue(ok([COLORS, MATERIAL, VACIA]));
    renderConsole();
    fireEvent.click(screen.getByRole('tab', { name: t.sections.products }));
    await screen.findByRole('button', { name: p.new });
  }

  it('lists every product with its price, stock, reserved units and status', async () => {
    await openProducts(TRAIL, OLD_TEST);
    const rows = await screen.findAllByRole('row');
    expect(within(rows[1]).getByText('$4,850.00 MXN')).toBeTruthy();
    expect(within(rows[1]).getByText('10 · 2 apartadas')).toBeTruthy();
    expect(within(rows[1]).getByText(p.active)).toBeTruthy();
    expect(within(rows[2]).getByText('10')).toBeTruthy();
    expect(within(rows[2]).getByText(`${p.retired} · ${p.test}`)).toBeTruthy();
  });

  it('shows the weight in g or kg and the size in cm, exactly as saved (FC 110 T2.3)', async () => {
    const heavy = {
      ...OLD_TEST,
      weightGrams: 1250,
      lengthMm: 505,
      widthMm: 300,
      heightMm: 205,
    };
    await openProducts(TRAIL, heavy);
    const rows = await screen.findAllByRole('row');
    expect(within(rows[0]).getByText(p.physical)).toBeTruthy();
    expect(within(rows[1]).getByText('800 g · 30 × 20 × 12 cm')).toBeTruthy();
    expect(
      within(rows[2]).getByText('1.25 kg · 50.5 × 30 × 20.5 cm')
    ).toBeTruthy();
  });

  it('says so when there are no products, or when the list fails', async () => {
    await openProducts();
    expect(screen.getByText(p.empty)).toBeTruthy();
    cleanup();
    api.listProducts.mockResolvedValueOnce(no('SESSION_INVALID_OR_EXPIRED'));
    renderConsole();
    fireEvent.click(screen.getByRole('tab', { name: t.sections.products }));
    expect(
      await screen.findByText(t.errors.SESSION_INVALID_OR_EXPIRED)
    ).toBeTruthy();
    expect(screen.getByText(t.loading)).toBeTruthy();
  });

  it('pages through the list by cursor (FC 084 T2.6)', async () => {
    const pager = getMessages('es-MX').account.cursorPager;
    api.listProducts.mockImplementation(async (query) =>
      pageOf([TRAIL], query?.cursor === undefined ? 'second' : null)
    );
    api.listBrands.mockResolvedValue(ok([]));
    renderConsole();
    fireEvent.click(screen.getByRole('tab', { name: t.sections.products }));
    expect(await screen.findByText('Página 1')).toBeTruthy();
    expect(
      (
        screen.getByRole('button', {
          name: pager.previous,
        }) as HTMLButtonElement
      ).disabled
    ).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: pager.next }));
    expect(await screen.findByText('Página 2')).toBeTruthy();
    expect(api.listProducts).toHaveBeenLastCalledWith({
      cursor: 'second',
      q: '',
      lang: 'es-MX',
      loose: true,
    });
    expect(
      (screen.getByRole('button', { name: pager.next }) as HTMLButtonElement)
        .disabled
    ).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: pager.previous }));
    expect(await screen.findByText('Página 1')).toBeTruthy();
    expect(api.listProducts).toHaveBeenLastCalledWith({
      cursor: undefined,
      q: '',
      lang: 'es-MX',
      loose: true,
    });
  });

  it('shows the stock of an existing product read-only, with the way to the inventory, and never sends it (FC 084 T2.8)', async () => {
    api.updateProduct.mockResolvedValue(ok(TRAIL));
    api.listProducts.mockResolvedValue(pageOf([TRAIL]));
    api.listBrands.mockResolvedValue(ok([CUMBRE]));
    api.listFacets.mockResolvedValue(ok([COLORS]));
    render(<Console inventoryHref="/cuenta/inventario/" />);
    fireEvent.click(screen.getByRole('tab', { name: t.sections.products }));
    fireEvent.click(
      await screen.findByRole('button', { name: `${p.edit}: Tenis trail` })
    );
    const form = await screen.findByRole('form', { name: p.titleEdit });
    expect(form.querySelector('[name="stock"]')).toBeNull();
    expect(screen.getByText(p.stockReadOnlyNote)).toBeTruthy();
    expect(
      screen.getByRole('link', { name: p.openInventory }).getAttribute('href')
    ).toBe('/cuenta/inventario/');
    fireEvent.submit(form);
    await screen.findByText(said(p.saved));
    expect(api.updateProduct.mock.calls[0][1]).not.toHaveProperty('stock');
  });

  it('retires and reactivates a product, and names a refusal', async () => {
    api.updateProduct.mockResolvedValue(ok(TRAIL));
    await openProducts(TRAIL, OLD_TEST);
    // The list is read again after each change: wait for its row before the next one.
    fireEvent.click(
      await screen.findByRole('button', { name: `${p.retire}: Tenis trail` })
    );
    expect(
      await screen.findByText(fill(p.retiredDone, { sku: 'TRAIL-1' }))
    ).toBeTruthy();
    expect(api.updateProduct).toHaveBeenCalledWith(7, { isActive: false });
    expect(api.listProducts).toHaveBeenCalledTimes(2);
    // The list is read again after each change: wait for its row before the next one.
    fireEvent.click(
      await screen.findByRole('button', {
        name: `${p.reactivate}: Viejo de prueba`,
      })
    );
    expect(
      await screen.findByText(fill(p.reactivatedDone, { sku: 'OLD-1' }))
    ).toBeTruthy();
    expect(api.updateProduct).toHaveBeenCalledWith(8, { isActive: true });
    api.updateProduct.mockResolvedValue(no('CAT_REFERENCE_INVALID'));
    // The list is read again after each change: wait for its row before the next one.
    fireEvent.click(
      await screen.findByRole('button', { name: `${p.retire}: Tenis trail` })
    );
    expect(
      await screen.findByText(t.errors.CAT_REFERENCE_INVALID)
    ).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: t.dismiss }));
    expect(screen.queryByText(t.errors.CAT_REFERENCE_INVALID)).toBeNull();
  });

  it('creates a product: pesos become cents, the brand and the properties come from the lists, and there is no level', async () => {
    api.createProduct.mockResolvedValue(ok(TRAIL));
    await openProducts();
    fireEvent.click(screen.getByRole('button', { name: p.new }));
    await screen.findByRole('form', { name: p.titleNew });
    // The retired brand is not offered to a new product; the retired group has no facets.
    expect(screen.queryByRole('option', { name: 'Vieja' })).toBeNull();
    expect(screen.queryByText(`${p.facets}: Vacía`)).toBeNull();
    type(p.sku, 'TRAIL-1');
    type(p.slug, 'tenis-trail');
    type(p.nameEs, 'Tenis trail');
    type(p.nameEn, 'Trail shoes');
    type(p.descriptionEs, 'Para correr.');
    type(p.priceMxn, '4850.10');
    type(p.stockField, '10');
    pick('Trail running');
    type(p.brand, '1');
    type(p.shippingClass, 'estandar');
    type(p.weight, '800');
    type(p.length, '300');
    type(p.width, '200');
    type(p.height, '120');
    fireEvent.click(screen.getByLabelText('Nailon'));
    await addPhoto('a'.repeat(64));
    fireEvent.submit(screen.getByRole('form', { name: p.titleNew }));
    expect(
      await screen.findByText(fill(p.created, { sku: 'TRAIL-1' }))
    ).toBeTruthy();
    expect(api.createProduct).toHaveBeenCalledWith({
      sku: 'TRAIL-1',
      slug: 'tenis-trail',
      nameEs: 'Tenis trail',
      nameEn: 'Trail shoes',
      descriptionEs: 'Para correr.',
      descriptionEn: '',
      priceMxnCents: 485010,
      stock: 10,
      discipline: 'trail-running',
      disciplines: ['trail-running'],
      featuredDiscipline: null,
      featuredUntil: null,
      brandId: 1,
      shippingClass: 'estandar',
      weightGrams: 800,
      lengthMm: 300,
      widthMm: 200,
      heightMm: 120,
      allowsReturn: true,
      facetValueIds: [10],
      images: [
        {
          sha256: 'a'.repeat(64),
          thumbSha256: null,
          zoomSha256: null,
          altEs: null,
          altEn: null,
        },
      ],
    });
    expect(api.listProducts).toHaveBeenCalledTimes(2);
  });

  it('asks for the photos of a new product, 1 to 5, and keeps Create off outside that (FC 049 T2.3)', async () => {
    api.createProduct.mockResolvedValue(ok(TRAIL));
    await openProducts();
    fireEvent.click(screen.getByRole('button', { name: p.new }));
    await screen.findByRole('form', { name: p.titleNew });
    expect(screen.getByText(p.photos.title)).toBeTruthy();
    expect(screen.getByText(p.photos.help)).toBeTruthy();
    const create = screen.getByRole('button', {
      name: p.create,
    }) as HTMLButtonElement;
    pick('Escalada');
    expect(create.disabled).toBe(true);
    await addPhoto('a'.repeat(64));
    expect(create.disabled).toBe(false);
    // FC 114 T2.4: a product belongs to at least one discipline.
    pick('Escalada');
    expect(create.disabled).toBe(true);
    expect(screen.getByText(p.chooseDiscipline)).toBeTruthy();
    pick('Escalada');
    expect(create.disabled).toBe(false);
    // Up to five, and then no more.
    for (const letter of ['b', 'c', 'd', 'e'])
      await addPhoto(letter.repeat(64));
    expect(
      (screen.getByRole('button', { name: t.media.full }) as HTMLButtonElement)
        .disabled
    ).toBe(true);
    // The last photo cannot be removed: take four away and the fifth stays.
    for (let left = 4; left > 0; left -= 1)
      fireEvent.click(
        screen.getAllByRole('button', { name: t.media.remove })[0]
      );
    expect(
      (
        screen.getByRole('button', {
          name: t.media.remove,
        }) as HTMLButtonElement
      ).disabled
    ).toBe(true);
  }, 20_000);

  it('shows no photo section when a product is edited: its gallery has its own editor', async () => {
    await openProducts(TRAIL);
    fireEvent.click(
      screen.getByRole('button', { name: `${p.edit}: Tenis trail` })
    );
    await screen.findByRole('form', { name: p.titleEdit });
    expect(screen.queryByText(p.photos.title)).toBeNull();
  });

  it('offers the disciplines as boxes and the shipping class as a guided list, with names and what each means (FC 048 T2.3, FC 114 T2.4)', async () => {
    await openProducts();
    fireEvent.click(screen.getByRole('button', { name: p.new }));
    await screen.findByRole('form', { name: p.titleNew });
    const options = (label: string) =>
      [
        ...(screen.getByLabelText(label, { exact: false }) as HTMLSelectElement)
          .options,
      ].map((option) => [option.value, option.textContent]);
    const group = screen.getByRole('group', { name: p.discipline });
    const boxes = within(group).getAllByRole('checkbox') as HTMLInputElement[];
    expect(
      boxes.map((one) => [one.value, one.closest('label')?.textContent])
    ).toEqual([
      ['senderismo', 'Senderismo'],
      ['montana', 'Montaña'],
      ['escalada', 'Escalada'],
      ['canonismo', 'Cañonismo'],
      ['trail-running', 'Trail running'],
      ['campismo', 'Campismo'],
      ['preparacionismo', 'Preparacionismo'],
    ]);
    expect(options(p.shippingClass)).toEqual([
      ['', p.chooseShippingClass],
      ['estandar', p.shippingClassNames.estandar],
      ['voluminoso', p.shippingClassNames.voluminoso],
    ]);
    expect(boxes.some((one) => one.checked)).toBe(false);
    expect(within(group).queryAllByRole('radio')).toEqual([]);
  });

  it('marks one of the chosen disciplines as the main one and sends both (FC 114 T2.4)', async () => {
    const form = await editProduct({
      ...TRAIL,
      disciplines: ['trail-running', 'montana'],
    });
    expect(box('Trail running').checked).toBe(true);
    expect(box('Montaña').checked).toBe(true);
    expect(mainChoice('Trail running')?.checked).toBe(true);
    expect(mainChoice('Escalada')).toBeNull();
    // Checking another one never moves the main one: only choosing it does.
    pick('Escalada');
    expect(mainChoice('Trail running')?.checked).toBe(true);
    fireEvent.click(mainChoice('Escalada') as HTMLInputElement);
    expect(mainChoice('Trail running')?.checked).toBe(false);
    fireEvent.submit(form);
    await screen.findByText(said(p.saved));
    expect(api.updateProduct).toHaveBeenCalledWith(
      7,
      expect.objectContaining({
        discipline: 'escalada',
        disciplines: ['trail-running', 'montana', 'escalada'],
      })
    );
  });

  it('passes the main one to the next when its box is unchecked, and keeps Save off with none (FC 114 T0.1)', async () => {
    const form = await editProduct({
      ...TRAIL,
      disciplines: ['trail-running', 'montana'],
    });
    pick('Trail running');
    expect(mainChoice('Montaña')?.checked).toBe(true);
    pick('Montaña');
    const save = within(form).getByRole('button', {
      name: p.save,
    }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    pick('Campismo');
    expect(save.disabled).toBe(false);
    expect(mainChoice('Campismo')?.checked).toBe(true);
  });

  describe('its type, its size and its certificates (FC 147 T2.5)', () => {
    const value = (id: number, valueEs: string, isActive = true) => ({
      id,
      code: `v-${id}`,
      valueEs,
      valueEn: valueEs,
      sortOrder: id,
      isActive,
    });
    const TALLA: FacetGroup = {
      ...MATERIAL,
      id: 4,
      code: 'talla-calzado',
      nameEs: 'Talla de calzado',
      role: 'variant_axis',
      values: [value(41, '26'), value(42, '27'), value(43, '24', false)],
    };
    const NORMA: FacetGroup = {
      ...MATERIAL,
      id: 5,
      code: 'norma',
      nameEs: 'Norma',
      role: 'descriptive',
      requiresDocument: true,
      values: [value(51, 'UIAA 105')],
    };
    const ask = (groupId: number, isRequired = false) => ({
      groupId,
      isRequired,
      sortOrder: 0,
    });
    const CALZADO: ProductType = {
      id: 1,
      slug: 'calzado',
      nameEs: 'Calzado',
      nameEn: 'Footwear',
      sortOrder: 0,
      isActive: true,
      // The retired property the type still names is not asked for.
      facetGroups: [ask(4, true), ask(5), ask(3, true)],
    };
    const VIEJO: ProductType = {
      ...CALZADO,
      id: 2,
      slug: 'viejo',
      nameEs: 'Viejo',
      isActive: false,
    };
    const DOC = 'https://maker.example/uiaa.pdf';

    async function editOne(product: Partial<AdminProduct> = {}) {
      const one = { ...TRAIL, facetValueIds: [], ...product };
      api.updateProduct.mockResolvedValue(ok(one));
      api.listBrands.mockResolvedValue(ok([]));
      api.listFacets.mockResolvedValue(ok([TALLA, NORMA, MATERIAL, VACIA]));
      api.listProductTypes.mockResolvedValue(ok([CALZADO, VIEJO]));
      render(
        <ProductForm
          texts={t}
          product={one}
          onSaved={vi.fn()}
          onCancel={vi.fn()}
        />
      );
      return screen.findByRole('form', { name: p.titleEdit });
    }
    const select = (label: string) =>
      screen.getByLabelText(label, { exact: false, selector: 'select' });
    const choose = (label: string, picked: string) =>
      fireEvent.change(select(label), { target: { value: picked } });
    const optionsOf = (label: string) =>
      [...(select(label) as HTMLSelectElement).options].map(
        (option) => option.textContent
      );
    const legends = (form: HTMLElement) =>
      [...form.querySelectorAll('legend')]
        .map((legend) => legend.textContent ?? '')
        .filter((text) => text.startsWith(p.facets))
        .map((text) => text.slice(p.facets.length + 2));
    const save = () =>
      screen.getByRole('button', { name: p.save }) as HTMLButtonElement;
    const sent = async (form: HTMLElement) => {
      const before = api.updateProduct.mock.calls.length;
      fireEvent.submit(form);
      await waitFor(() =>
        expect(api.updateProduct.mock.calls).toHaveLength(before + 1)
      );
      const [[, body]] = api.updateProduct.mock.calls.slice(-1);
      const { facetValueIds, productTypeId, facetEvidences } = body;
      return { facetValueIds, productTypeId, facetEvidences };
    };
    const missing = (...names: string[]) =>
      screen.queryByText(fill(p.missingRequired, { names: names.join(', ') }));

    it('offers the active types, and shows first what the chosen one asks for', async () => {
      const form = await editOne({ facetValueIds: [10] });
      expect(optionsOf(p.productType)).toEqual([p.noProductType, 'Calzado']);
      // Without a type, every active property, as before.
      expect(legends(form)).toEqual(['Talla de calzado', 'Norma', 'Material']);
      expect(screen.queryByText(p.otherProperties)).toBeNull();
      choose(p.productType, '1');
      expect(legends(form)).toEqual([
        `Talla de calzado (${p.requiredMark})`,
        'Norma',
        'Material',
      ]);
      // What it has outside the type stays in sight, apart.
      expect(screen.getByText(p.otherProperties)).toBeTruthy();
      expect(missing('Talla de calzado')).toBeTruthy();
      expect(save().disabled).toBe(true);
      choose('Talla de calzado', '42');
      expect(missing('Talla de calzado')).toBeNull();
      expect(await sent(form)).toEqual({
        facetValueIds: [42, 10],
        productTypeId: 1,
        facetEvidences: undefined,
      });
    });

    it('takes one size only, and none when it is taken away', async () => {
      const form = await editOne({ facetValueIds: [41] });
      expect((select('Talla de calzado') as HTMLSelectElement).value).toBe(
        '41'
      );
      expect(optionsOf('Talla de calzado')).toEqual([p.noValue, '26', '27']);
      choose('Talla de calzado', '42');
      expect((await sent(form)).facetValueIds).toEqual([42]);
      choose('Talla de calzado', '');
      expect((await sent(form)).facetValueIds).toEqual([]);
    });

    it('never stops the edit of a product whose properties stay as they are, whatever its type asks', async () => {
      const form = await editOne({ productTypeId: 1, facetValueIds: [51] });
      expect(missing('Talla de calzado')).toBeTruthy();
      expect(save().disabled).toBe(false);
      const link = screen.getByLabelText(
        fill(p.document, { name: 'UIAA 105' })
      ) as HTMLInputElement;
      expect(link.required).toBe(false);
      expect(await sent(form)).toEqual({
        facetValueIds: [51],
        productTypeId: undefined,
        facetEvidences: [{ valueId: 51, evidenceUrl: null }],
      });
    });

    it('asks for the https link of a certificate, shows the one it has, and says when buyers do not see it', async () => {
      const form = await editOne({
        facetValueIds: [51],
        facetEvidences: [{ valueId: 51, evidenceUrl: DOC }],
      });
      const label = fill(p.document, { name: 'UIAA 105' });
      const link = () => screen.getByLabelText(label) as HTMLInputElement;
      expect(link().value).toBe(DOC);
      expect(screen.queryByText(p.notShown)).toBeNull();
      fireEvent.change(link(), { target: { value: '' } });
      expect(screen.getByText(p.notShown)).toBeTruthy();
      expect([link().required, link().checkValidity()]).toEqual([true, false]);
      fireEvent.change(link(), { target: { value: 'http://maker.example/' } });
      expect(link().checkValidity()).toBe(false);
      const other = 'https://maker.example/en.pdf';
      fireEvent.change(link(), { target: { value: ` ${other} ` } });
      expect(await sent(form)).toMatchObject({
        facetEvidences: [{ valueId: 51, evidenceUrl: other }],
      });
      // Without the certificate there is no link to ask for.
      fireEvent.click(screen.getByLabelText('UIAA 105'));
      expect(screen.queryByLabelText(label)).toBeNull();
      expect(await sent(form)).toMatchObject({
        facetValueIds: [],
        facetEvidences: undefined,
      });
    });

    it('marks a retired value and a retired type it still has, and lets both go', async () => {
      const form = await editOne({ productTypeId: 2, facetValueIds: [43] });
      expect(optionsOf(p.productType)).toEqual([
        p.noProductType,
        'Calzado',
        `Viejo · ${p.retired}`,
      ]);
      // A retired type requires nothing.
      expect(legends(form)).toEqual(['Talla de calzado', 'Norma']);
      const old = () =>
        screen.getByLabelText(`24 · ${p.retired}`) as HTMLInputElement;
      expect(old().checked).toBe(true);
      expect(screen.getByText(p.notShown)).toBeTruthy();
      choose('Talla de calzado', '41');
      expect((await sent(form)).facetValueIds).toEqual([41, 43]);
      fireEvent.click(old());
      choose(p.productType, '');
      expect(await sent(form)).toMatchObject({
        facetValueIds: [41],
        productTypeId: null,
      });
    });

    it('shows a retired property only while the product has a value of it, with no way to add more', async () => {
      const one = { ...TRAIL, facetValueIds: [41] };
      api.listFacets.mockResolvedValue(ok([{ ...TALLA, isActive: false }]));
      api.listBrands.mockResolvedValue(ok([]));
      render(
        <ProductForm
          texts={t}
          product={one}
          onSaved={vi.fn()}
          onCancel={vi.fn()}
        />
      );
      await screen.findByRole('form', { name: p.titleEdit });
      expect((select('Talla de calzado') as HTMLSelectElement).value).toBe(
        '41'
      );
      expect(
        screen.queryByRole('button', {
          name: fill(p.quickAdd, { name: 'Talla de calzado' }),
        })
      ).toBeNull();
    });

    describe('a size added without leaving the product', () => {
      const open = () => press(fill(p.quickAdd, { name: 'Talla de calzado' }));
      const field = (label: string) =>
        screen.getByLabelText(label) as HTMLInputElement;
      const write = (label: string, text: string) =>
        fireEvent.change(field(label), { target: { value: text } });

      it('adds it, chooses it and keeps everything typed', async () => {
        const form = await editOne({ facetValueIds: [41, 43] });
        type(p.nameEs, 'Sin guardar');
        open();
        expect(
          (
            screen.getByRole('button', {
              name: p.quickAddSave,
            }) as HTMLButtonElement
          ).disabled
        ).toBe(true);
        api.createFacetValue.mockResolvedValue(ok(value(44, '27.5')));
        write(p.quickValueEs, ' 27.5 ');
        press(p.quickAddSave);
        expect(
          await screen.findByText(fill(p.quickAdded, { name: '27.5' }))
        ).toBeTruthy();
        expect(api.createFacetValue).toHaveBeenCalledWith(4, {
          code: '27-5',
          valueEs: '27.5',
          valueEn: '27.5',
          sortOrder: 44,
        });
        expect((select('Talla de calzado') as HTMLSelectElement).value).toBe(
          '44'
        );
        expect(field(p.nameEs).value).toBe('Sin guardar');
        expect(screen.queryByLabelText(p.quickValueEs)).toBeNull();
        expect((await sent(form)).facetValueIds).toEqual([43, 44]);
      });

      it('adds with Enter instead of saving the product, with its English when it differs', async () => {
        await editOne();
        open();
        const enter = (label: string, key = 'Enter') =>
          fireEvent.keyDown(field(label), { key });
        // Nothing typed yet: Enter does nothing, not even save.
        expect(enter(p.quickValueEs)).toBe(false);
        expect(enter(p.quickValueEs, 'a')).toBe(true);
        expect(api.createFacetValue).not.toHaveBeenCalled();
        api.createFacetValue.mockResolvedValue(ok(value(44, 'Única')));
        write(p.quickValueEs, 'Única');
        write(p.quickValueEn, 'One size');
        enter(p.quickValueEn);
        await screen.findByText(fill(p.quickAdded, { name: 'Única' }));
        expect(api.createFacetValue).toHaveBeenCalledWith(4, {
          code: 'unica',
          valueEs: 'Única',
          valueEn: 'One size',
          sortOrder: 44,
        });
        expect(api.updateProduct).not.toHaveBeenCalled();
      });

      it('keeps what was typed when it is refused, and closes without adding', async () => {
        await editOne();
        open();
        api.createFacetValue.mockResolvedValue(no('CAT_CONFLICT'));
        // Neither letters nor digits: its code is its place in the list.
        write(p.quickValueEs, '½');
        press(p.quickAddSave);
        expect(await screen.findByText(t.errors.CAT_CONFLICT)).toBeTruthy();
        expect(api.createFacetValue.mock.calls[0][1].code).toBe('valor-4');
        expect(field(p.quickValueEs).value).toBe('½');
        press(p.quickAddCancel);
        expect(screen.queryByLabelText(p.quickValueEs)).toBeNull();
      });
    });

    it('says why the form could not load when the types do not come', async () => {
      api.listFacets.mockResolvedValue(ok([]));
      api.listProductTypes.mockResolvedValue(no('CAT_FORBIDDEN'));
      render(
        <ProductForm
          texts={t}
          product={null}
          onSaved={vi.fn()}
          onCancel={vi.fn()}
        />
      );
      expect(await screen.findByText(t.errors.CAT_FORBIDDEN)).toBeTruthy();
    });
  });

  describe('«Destacar aquí» (FC 144 T2.5)', () => {
    const TWO = { ...TRAIL, disciplines: ['trail-running', 'montana'] };
    const feature = (name: string) =>
      screen.queryByRole('checkbox', {
        name: fill(p.featureHereOf, { name }),
      }) as HTMLInputElement | null;
    const until = () =>
      screen.queryByLabelText(p.featuredUntil) as HTMLInputElement | null;
    const sent = async (form: HTMLElement) => {
      fireEvent.submit(form);
      await screen.findByText(said(p.saved));
      const [[, body]] = api.updateProduct.mock.calls.slice(-1);
      return [body.featuredDiscipline, body.featuredUntil];
    };
    const othersNote = (name: string, others: string) =>
      screen.queryByText(fill(p.featuredOthers, { name, others }));

    it('offers it only beside a chosen discipline, in one at a time, with a last day', async () => {
      const form = await editProduct(TWO);
      expect(feature('Escalada')).toBeNull();
      expect(feature('Montaña')?.checked).toBe(false);
      expect(until()).toBeNull();
      fireEvent.click(feature('Montaña') as HTMLInputElement);
      fireEvent.click(feature('Trail running') as HTMLInputElement);
      expect(feature('Montaña')?.checked).toBe(false);
      expect(feature('Trail running')?.checked).toBe(true);
      expect(
        screen.getByText(p.fields.featuredUntil.description, { exact: false })
      ).toBeTruthy();
      type(p.featuredUntil, '2027-01-31');
      expect(await sent(form)).toEqual(['trail-running', '2027-01-31']);
    });

    it('starts from what the product has, and clears its day with it', async () => {
      const form = await editProduct({
        ...TWO,
        featuredDiscipline: 'montana',
        featuredUntil: '2027-01-31',
      });
      expect(feature('Montaña')?.checked).toBe(true);
      expect(until()?.value).toBe('2027-01-31');
      fireEvent.click(feature('Montaña') as HTMLInputElement);
      expect(until()).toBeNull();
      expect(await sent(form)).toEqual([null, null]);
    });

    it('stops featuring it when its discipline is unchecked, not when another is', async () => {
      const form = await editProduct({ ...TWO, featuredDiscipline: 'montana' });
      pick('Trail running');
      expect(feature('Montaña')?.checked).toBe(true);
      expect(othersNote('Montaña', 'Trail running')).toBeNull();
      pick('Trail running');
      pick('Montaña');
      expect(until()).toBeNull();
      expect(await sent(form)).toEqual([null, null]);
    });

    it('warns of the other disciplines and of a product without stock, and lets it be saved', async () => {
      const form = await editProduct({ ...TWO, stock: 2, reservedStock: 2 });
      expect(screen.queryByText(p.featuredNoStock)).toBeNull();
      fireEvent.click(feature('Montaña') as HTMLInputElement);
      expect(othersNote('Montaña', 'Trail running')).toBeTruthy();
      expect(screen.getByText(p.featuredNoStock)).toBeTruthy();
      expect(await sent(form)).toEqual(['montana', null]);
    });

    it('reads the stock of a new product as it is typed', async () => {
      await openProducts();
      fireEvent.click(screen.getByRole('button', { name: p.new }));
      await screen.findByRole('form', { name: p.titleNew });
      pick('Escalada');
      fireEvent.click(feature('Escalada') as HTMLInputElement);
      expect(screen.getByText(p.featuredNoStock)).toBeTruthy();
      type(p.stockField, '3');
      expect(screen.queryByText(p.featuredNoStock)).toBeNull();
    });
  });

  it('keeps offering the reference a product already has when the store added it, so saving never changes it', async () => {
    await openProducts({
      ...TRAIL,
      discipline: 'buceo',
      shippingClass: 'flete',
    });
    fireEvent.click(
      screen.getByRole('button', { name: `${p.edit}: Tenis trail` })
    );
    await screen.findByRole('form', { name: p.titleEdit });
    expect(box('buceo').checked).toBe(true);
    expect(mainChoice('buceo')?.checked).toBe(true);
    for (const [label, slug] of [[p.shippingClass, 'flete']]) {
      const select = screen.getByLabelText(label, {
        exact: false,
      }) as HTMLSelectElement;
      expect(select.value).toBe(slug);
      expect([...select.options].map((option) => option.value)).toContain(slug);
    }
  });

  it('creates a product without a brand', async () => {
    api.createProduct.mockResolvedValue(ok(TRAIL));
    await openProducts();
    fireEvent.click(screen.getByRole('button', { name: p.new }));
    await screen.findByRole('form', { name: p.titleNew });
    for (const [label, value] of [
      [p.sku, 'X-1'],
      [p.slug, 'x-1'],
      [p.nameEs, 'X'],
      [p.nameEn, 'X'],
      [p.priceMxn, '10'],
      [p.shippingClass, 'estandar'],
      [p.weight, '1'],
      [p.length, '1'],
      [p.width, '1'],
      [p.height, '1'],
    ]) {
      type(label, value);
    }
    pick('Escalada');
    await addPhoto('b'.repeat(64));
    fireEvent.submit(screen.getByRole('form', { name: p.titleNew }));
    await screen.findByText(said(p.created));
    expect(api.createProduct).toHaveBeenCalledWith(
      expect.objectContaining({ brandId: null, facetValueIds: [], stock: 0 })
    );
  });

  it('sends the barcode only when it changes, and takes it away when emptied (FC 148)', async () => {
    api.updateProduct.mockResolvedValue(ok(TRAIL));
    for (const [had, typed, sent] of [
      [null, '7501000000017', '7501000000017'],
      ['7501000000017', '', null],
      ['7501000000017', '7501000000017', undefined],
    ] as const) {
      await openProducts({ ...TRAIL, barcode: had });
      fireEvent.click(
        screen.getByRole('button', { name: `${p.edit}: Tenis trail` })
      );
      await screen.findByRole('form', { name: p.titleEdit });
      type(p.barcode, typed);
      fireEvent.submit(screen.getByRole('form', { name: p.titleEdit }));
      await screen.findByText(said(p.saved));
      expect(api.updateProduct.mock.lastCall?.[1].barcode).toBe(sent);
      cleanup();
    }
  });

  it('opens a product for editing with its data, its reserved units and its retired brand', async () => {
    api.updateProduct.mockResolvedValue(ok(TRAIL));
    const retiredBrand = { ...TRAIL, brandId: 2 };
    await openProducts(retiredBrand);
    fireEvent.click(
      screen.getByRole('button', { name: `${p.edit}: Tenis trail` })
    );
    await screen.findByRole('form', { name: p.titleEdit });
    expect(
      screen.getByText(`${p.sku}: TRAIL-1 · ${p.slug}: tenis-trail`)
    ).toBeTruthy();
    expect(
      screen.getByText(/Apartadas por pedidos pendientes: 2/)
    ).toBeTruthy();
    expect(
      (screen.getByLabelText(p.priceMxn, { exact: false }) as HTMLInputElement)
        .value
    ).toBe('4850');
    expect(screen.queryByLabelText('Nivel')).toBeNull();
    // A retired brand stays offered to the product that has it, so saving does not drop it.
    expect(
      (screen.getByLabelText(p.brand, { exact: false }) as HTMLSelectElement)
        .value
    ).toBe('2');
    expect((screen.getByLabelText('Nailon') as HTMLInputElement).checked).toBe(
      true
    );
    type(p.nameEs, 'Tenis trail 2');
    fireEvent.click(screen.getByLabelText('Nailon'));
    fireEvent.submit(screen.getByRole('form', { name: p.titleEdit }));
    expect(await screen.findByText(said(p.saved))).toBeTruthy();
    expect(api.updateProduct).toHaveBeenCalledWith(
      7,
      expect.objectContaining({
        nameEs: 'Tenis trail 2',
        priceMxnCents: 485000,
        brandId: 2,
        facetValueIds: [],
      })
    );
  });

  it('marks a new product as accepting returns, lets it be a final sale, and shows the current choice when editing (FC 073)', async () => {
    api.createProduct.mockResolvedValue(ok(TRAIL));
    await openProducts(TRAIL);
    fireEvent.click(screen.getByRole('button', { name: p.new }));
    await screen.findByRole('form', { name: p.titleNew });
    const box = screen.getByLabelText(p.allowsReturn) as HTMLInputElement;
    expect(box.checked).toBe(true);
    fireEvent.click(box);
    type(p.sku, 'TRAIL-1');
    type(p.slug, 'tenis-trail');
    type(p.nameEs, 'Tenis trail');
    type(p.nameEn, 'Trail shoes');
    type(p.priceMxn, '4850.10');
    type(p.stockField, '10');
    pick('Trail running');
    type(p.shippingClass, 'estandar');
    type(p.weight, '800');
    type(p.length, '300');
    type(p.width, '200');
    type(p.height, '120');
    await addPhoto('a'.repeat(64));
    fireEvent.submit(screen.getByRole('form', { name: p.titleNew }));
    await screen.findByText(said(p.created));
    expect(api.createProduct).toHaveBeenCalledWith(
      expect.objectContaining({ allowsReturn: false })
    );
    cleanup();
    api.updateProduct.mockResolvedValue(ok(TRAIL));
    await openProducts({ ...TRAIL, allowsReturn: false });
    fireEvent.click(
      screen.getByRole('button', { name: `${p.edit}: Tenis trail` })
    );
    await screen.findByRole('form', { name: p.titleEdit });
    const current = screen.getByLabelText(p.allowsReturn) as HTMLInputElement;
    expect(current.checked).toBe(false);
    fireEvent.click(current);
    fireEvent.submit(screen.getByRole('form', { name: p.titleEdit }));
    await screen.findByText(said(p.saved));
    expect(api.updateProduct).toHaveBeenCalledWith(
      7,
      expect.objectContaining({ allowsReturn: true })
    );
  });

  it('names a refused write and keeps the form', async () => {
    api.updateProduct.mockResolvedValue(no('CAT_CONFLICT'));
    await openProducts(TRAIL);
    fireEvent.click(
      screen.getByRole('button', { name: `${p.edit}: Tenis trail` })
    );
    await screen.findByRole('form', { name: p.titleEdit });
    fireEvent.submit(screen.getByRole('form', { name: p.titleEdit }));
    expect(await screen.findByText(t.errors.CAT_CONFLICT)).toBeTruthy();
    expect(screen.getByRole('form', { name: p.titleEdit })).toBeTruthy();
  });

  it('goes back to the list from the form, and says why the form could not load', async () => {
    await openProducts(TRAIL);
    fireEvent.click(screen.getByRole('button', { name: p.new }));
    await screen.findByRole('form', { name: p.titleNew });
    fireEvent.click(screen.getByRole('button', { name: p.back }));
    expect(await screen.findByRole('button', { name: p.new })).toBeTruthy();
    api.listBrands.mockResolvedValue(no('CAT_FORBIDDEN'));
    fireEvent.click(screen.getByRole('button', { name: p.new }));
    expect(await screen.findByText(t.errors.CAT_FORBIDDEN)).toBeTruthy();
    expect(screen.queryByRole('form', { name: p.titleNew })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: t.dismiss }));
    expect(screen.queryByText(t.errors.CAT_FORBIDDEN)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: p.back }));
    api.listBrands.mockResolvedValue(ok([CUMBRE]));
    api.listFacets.mockResolvedValue(no('SESSION_INVALID_OR_EXPIRED'));
    fireEvent.click(await screen.findByRole('button', { name: p.new }));
    expect(
      await screen.findByText(t.errors.SESSION_INVALID_OR_EXPIRED)
    ).toBeTruthy();
  });
});

describe('product gallery (FC 029 F3d)', () => {
  const g = t.media;
  const SHA_A = 'a'.repeat(64);
  const SHA_B = 'b'.repeat(64);
  const SHA_NEW = 'c'.repeat(64);
  const WITH_PHOTOS: AdminProduct = {
    ...TRAIL,
    gallery: [
      {
        sha256: SHA_A,
        altEs: 'Frente',
        altEn: null,
        sortOrder: 0,
        isPrimary: true,
      },
      {
        sha256: SHA_B,
        altEs: null,
        altEn: 'Side',
        sortOrder: 1,
        isPrimary: false,
      },
    ],
  };
  const BITMAP = { width: 2000, height: 1000 } as ImageBitmap;
  const PHOTO = new File(['x'], 'foto.png', { type: 'image/png' });
  const srcs = () =>
    [...document.querySelectorAll('ol img')].map((image) =>
      image.getAttribute('src')
    );

  async function openGallery(product: AdminProduct) {
    api.listProducts.mockResolvedValue(pageOf([product]));
    renderConsole();
    fireEvent.click(screen.getByRole('tab', { name: t.sections.products }));
    fireEvent.click(
      await screen.findByRole('button', {
        name: `${t.products.gallery}: ${product.nameEs}`,
      })
    );
    await screen.findByRole('heading', {
      name: `Galería de ${product.nameEs}`,
    });
  }

  /** Opens the crop panel and chooses a photo the browser decodes. */
  async function choosePhoto() {
    api.openImage.mockResolvedValue(BITMAP);
    fireEvent.click(screen.getByRole('button', { name: g.addPhoto }));
    const input = screen.getByLabelText(g.choose) as HTMLInputElement;
    fireEvent.change(input, { target: { files: [PHOTO] } });
    await screen.findByRole('application', { name: g.frame });
  }

  it('shows the photos in order, the first one primary, with their alt texts', async () => {
    await openGallery(WITH_PHOTOS);
    expect(srcs()).toEqual([
      `https://apiv1.yekora.mx/v1/media/${SHA_A}`,
      `https://apiv1.yekora.mx/v1/media/${SHA_B}`,
    ]);
    expect(screen.getAllByText(g.primary)).toHaveLength(1);
    const alts = screen.getAllByLabelText(g.altEs) as HTMLInputElement[];
    expect(alts.map((field) => field.value)).toEqual(['Frente', '']);
    const english = screen.getAllByLabelText(g.altEn) as HTMLInputElement[];
    expect(english.map((field) => field.value)).toEqual(['', 'Side']);
  });

  it('says so when the product has no photos, and goes back to the list', async () => {
    await openGallery(TRAIL);
    expect(screen.getByText(g.empty)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: g.back }));
    expect(
      await screen.findByRole('button', { name: t.products.new })
    ).toBeTruthy();
  });

  it('moves and removes photos; the first cannot go up nor the last down', async () => {
    await openGallery(WITH_PHOTOS);
    const up = screen.getAllByRole('button', {
      name: g.moveUp,
    }) as HTMLButtonElement[];
    const down = screen.getAllByRole('button', {
      name: g.moveDown,
    }) as HTMLButtonElement[];
    expect(up[0].disabled).toBe(true);
    expect(down[1].disabled).toBe(true);
    fireEvent.click(down[0]);
    expect(srcs()[0]).toContain(SHA_B);
    fireEvent.click(screen.getAllByRole('button', { name: g.moveUp })[1]);
    expect(srcs()[0]).toContain(SHA_A);
    fireEvent.click(screen.getAllByRole('button', { name: g.remove })[0]);
    expect(srcs()).toEqual([`https://apiv1.yekora.mx/v1/media/${SHA_B}`]);
  });

  it('makes a photo primary at once, and reorders by dragging its handle (FC 117 T2.4)', async () => {
    await openGallery({
      ...WITH_PHOTOS,
      gallery: [
        ...WITH_PHOTOS.gallery,
        {
          sha256: SHA_NEW,
          thumbSha256: 'd'.repeat(64),
          zoomSha256: null,
          width: 800,
          altEs: null,
          altEn: null,
          sortOrder: 2,
          isPrimary: false,
        },
      ],
    });
    // A photo with a thumbnail shows it; one of 800 px says it is small.
    expect(srcs()[2]).toContain('d'.repeat(64));
    expect(
      screen.getByText(fill(g.photoLowResolution, { side: '800' }))
    ).toBeTruthy();
    // The primary one has no «Hacer principal»; the others do.
    const primary = screen.getAllByRole('button', { name: g.makePrimary });
    expect(primary).toHaveLength(2);
    fireEvent.click(primary[1]);
    expect(srcs()[0]).toContain('d'.repeat(64));
    // Drag the last photo onto the first place.
    const handle = (number: number) =>
      screen.getByRole('img', {
        name: fill(g.drag, { number: String(number) }),
      });
    const place = (number: number) =>
      handle(number).closest('li') as HTMLElement;
    const dataTransfer = { effectAllowed: '', setData: vi.fn() };
    fireEvent.dragStart(handle(3), { dataTransfer });
    expect(dataTransfer.setData).toHaveBeenCalledWith('text/plain', '2');
    fireEvent.dragOver(place(1));
    expect(place(1).className).toContain('border-dashed');
    fireEvent.dragLeave(place(1));
    expect(place(1).className).not.toContain('border-dashed');
    fireEvent.drop(place(1));
    expect(srcs()[0]).toContain(SHA_B);
    // A drop on its own place, or with nothing dragged, changes nothing.
    fireEvent.dragStart(handle(1), { dataTransfer });
    fireEvent.drop(place(1));
    fireEvent.drop(place(2));
    fireEvent.dragStart(handle(2), { dataTransfer });
    fireEvent.dragEnd(handle(2));
    expect(srcs()[0]).toContain(SHA_B);
  });

  it('keeps every action of the list off until it reloads after a save (FC 117 T1.3)', async () => {
    api.replaceGallery.mockResolvedValue(ok(WITH_PHOTOS));
    await openGallery(WITH_PHOTOS);
    let reload: (value: unknown) => void = (value) => value;
    api.listProducts.mockReturnValueOnce(
      new Promise((resolve) => {
        reload = resolve;
      }) as never
    );
    fireEvent.click(screen.getByRole('button', { name: g.save }));
    const again = (await screen.findByRole('button', {
      name: `${t.products.gallery}: ${WITH_PHOTOS.nameEs}`,
    })) as HTMLButtonElement;
    const create = screen.getByRole('button', {
      name: t.products.new,
    }) as HTMLButtonElement;
    expect([again.disabled, create.disabled]).toEqual([true, true]);
    reload(pageOf([WITH_PHOTOS]));
    await waitFor(() => expect(again.disabled).toBe(false));
    expect(create.disabled).toBe(false);
  });

  it('saves the gallery in order with the alt texts, empty ones as null, and returns to the list', async () => {
    api.replaceGallery.mockResolvedValue(ok(WITH_PHOTOS));
    await openGallery(WITH_PHOTOS);
    fireEvent.change(screen.getAllByLabelText(g.altEs)[1], {
      target: { value: ' Lateral ' },
    });
    fireEvent.change(screen.getAllByLabelText(g.altEn)[0], {
      target: { value: 'Front' },
    });
    fireEvent.click(screen.getByRole('button', { name: g.save }));
    expect(await screen.findByText(said(g.saved))).toBeTruthy();
    expect(api.replaceGallery).toHaveBeenCalledWith(7, {
      images: [
        {
          sha256: SHA_A,
          thumbSha256: null,
          zoomSha256: null,
          altEs: 'Frente',
          altEn: 'Front',
        },
        {
          sha256: SHA_B,
          thumbSha256: null,
          zoomSha256: null,
          altEs: 'Lateral',
          altEn: 'Side',
        },
      ],
    });
    expect(
      await screen.findByRole('button', { name: t.products.new })
    ).toBeTruthy();
    expect(api.listProducts).toHaveBeenCalledTimes(2);
  });

  it('names a refused save and stays on the gallery', async () => {
    api.replaceGallery.mockResolvedValue(no('CAT_REFERENCE_INVALID'));
    await openGallery(WITH_PHOTOS);
    fireEvent.click(screen.getByRole('button', { name: g.save }));
    expect(
      await screen.findByText(t.errors.CAT_REFERENCE_INVALID)
    ).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: t.dismiss }));
    expect(screen.queryByText(t.errors.CAT_REFERENCE_INVALID)).toBeNull();
    expect(
      screen.getByRole('heading', { name: 'Galería de Tenis trail' })
    ).toBeTruthy();
  });

  it('draws the three versions from one frame, uploads them, and keeps their digests (FC 117)', async () => {
    api.drawSquare.mockReturnValue(true);
    const sides = new Map<Blob, number>();
    api.renderSquare.mockImplementation(async (_image, _crop, side) => {
      const blob = new Blob([String(side)], { type: 'image/webp' });
      sides.set(blob, side);
      return blob;
    });
    const zoomBlob = new Blob(['zoom'], { type: 'image/webp' });
    sides.set(zoomBlob, 1000);
    api.renderZoom.mockResolvedValue({ blob: zoomBlob, side: 1000 });
    const digestOf = (side: number) =>
      ({ 300: 'd', 800: 'c', 1000: 'e' })[side as 300 | 800 | 1000].repeat(64);
    api.uploadMedia.mockImplementation(async (blob) =>
      ok({
        code: 'MEDIA_ACCEPTED',
        created: true,
        sha256: digestOf(sides.get(blob) as number),
        mimeType: 'image/webp',
        width: 300,
        height: 300,
        sizeBytes: 4,
      } as const)
    );
    await openGallery(WITH_PHOTOS);
    await choosePhoto();
    // The frame of a 2000 × 1000 photo holds 1000 px: a page photo of 800, a thumbnail and a zoom
    // of 1000, never larger; under 1200 px it says so, and lets it be used.
    expect(
      screen.getByText(fill(g.lowResolution, { side: '1000' }))
    ).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: g.upload }));
    await waitFor(() =>
      expect(srcs()).toContain(
        `https://apiv1.yekora.mx/v1/media/${'d'.repeat(64)}`
      )
    );
    expect(api.renderSquare.mock.calls.map((call) => call[2])).toEqual([
      800, 300,
    ]);
    expect(api.renderZoom).toHaveBeenCalledWith(
      BITMAP,
      expect.anything(),
      [1000]
    );
    expect(api.uploadMedia).toHaveBeenCalledTimes(3);
    expect(screen.queryByRole('dialog', { name: g.cropTitle })).toBeNull();
    // The new photo is last, with empty alt texts and its versions, and says it is small.
    expect(
      screen.getByText(fill(g.photoLowResolution, { side: '1000' }))
    ).toBeTruthy();
    api.replaceGallery.mockResolvedValue(ok(WITH_PHOTOS));
    fireEvent.click(screen.getByRole('button', { name: g.save }));
    await waitFor(() =>
      expect(api.replaceGallery).toHaveBeenCalledWith(7, {
        images: expect.arrayContaining([
          {
            sha256: SHA_NEW,
            thumbSha256: 'd'.repeat(64),
            zoomSha256: 'e'.repeat(64),
            altEs: null,
            altEn: null,
          },
        ]),
      })
    );
  });

  it('frames with the keys and the buttons, and refuses a frame under 300 px (FC 117 T2.3)', async () => {
    api.drawSquare.mockReturnValue(true);
    await openGallery(WITH_PHOTOS);
    await choosePhoto();
    const frame = screen.getByRole('application', { name: g.frame });
    const last = () => api.drawSquare.mock.lastCall?.[2];
    fireEvent.keyDown(frame, { key: '+' });
    await waitFor(() => expect(last()).toMatchObject({ zoom: 1.25 }));
    fireEvent.keyDown(frame, { key: 'ArrowLeft' });
    await waitFor(() =>
      expect(last()).toMatchObject({ x: 0.5 - 0.1 * (800 / 1200) })
    );
    fireEvent.keyDown(frame, { key: 'a' });
    // A tap centres the frame on that point (WCAG 2.5.7).
    HTMLElement.prototype.setPointerCapture = vi.fn();
    vi.spyOn(frame, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      width: 320,
      height: 320,
    } as DOMRect);
    fireEvent.pointerDown(frame, { pointerId: 1, clientX: 0, clientY: 160 });
    fireEvent.pointerUp(frame, { pointerId: 1, clientX: 0, clientY: 160 });
    await waitFor(() => expect(last()?.x).toBeCloseTo(0.1));
    fireEvent.click(screen.getByRole('button', { name: g.center }));
    await waitFor(() => expect(last()).toEqual({ zoom: 1.25, x: 0.5, y: 0.5 }));
    fireEvent.click(screen.getByRole('button', { name: g.zoomOut }));
    await waitFor(() => expect(last()).toMatchObject({ zoom: 1 }));
    for (let step = 0; step < 7; step += 1)
      fireEvent.click(screen.getByRole('button', { name: g.zoomIn }));
    // 1000 px at zoom 4 is a frame of 250 px: it cannot be used.
    expect(
      await screen.findByText(fill(g.tooSmall, { side: '250' }))
    ).toBeTruthy();
    expect(
      (screen.getByRole('button', { name: g.upload }) as HTMLButtonElement)
        .disabled
    ).toBe(true);
    fireEvent.keyDown(frame, { key: '0' });
    await waitFor(() => expect(last()).toEqual({ zoom: 1, x: 0.5, y: 0.5 }));
  }, 30_000);

  it('opens the crop as a native modal and closes it with Escape or Cancel', async () => {
    await openGallery(TRAIL);
    showModal.mockClear();
    fireEvent.click(screen.getByRole('button', { name: g.addPhoto }));
    const modal = screen.getByRole('dialog', { name: g.cropTitle });
    expect(showModal).toHaveBeenCalledTimes(1);
    expect(modal.tagName).toBe('DIALOG');
    // Escape is the browser's `cancel` event on the dialog.
    fireEvent(modal, new Event('cancel'));
    expect(screen.queryByRole('dialog', { name: g.cropTitle })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: g.addPhoto }));
    expect(showModal).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByRole('button', { name: g.cancel }));
    expect(screen.queryByRole('dialog', { name: g.cropTitle })).toBeNull();
  });

  it('does not add a photo twice, and tells it', async () => {
    api.drawSquare.mockReturnValue(true);
    api.renderSquare.mockResolvedValue(new Blob(['w'], { type: 'image/webp' }));
    api.renderZoom.mockResolvedValue(null);
    api.uploadMedia.mockResolvedValue(
      ok({
        code: 'MEDIA_ACCEPTED',
        created: false,
        sha256: SHA_A,
        mimeType: 'image/webp',
        width: 1200,
        height: 1200,
        sizeBytes: 4,
      } as const)
    );
    await openGallery(WITH_PHOTOS);
    await choosePhoto();
    fireEvent.click(screen.getByRole('button', { name: g.upload }));
    expect(await screen.findByText(g.duplicate)).toBeTruthy();
    expect(srcs()).toHaveLength(2);
  });

  it('says why a photo could not be used: unreadable, not prepared, or refused by the API', async () => {
    await openGallery(TRAIL);
    fireEvent.click(screen.getByRole('button', { name: g.addPhoto }));
    const input = screen.getByLabelText(g.choose) as HTMLInputElement;
    api.openImage.mockResolvedValueOnce(null);
    fireEvent.change(input, { target: { files: [PHOTO] } });
    expect(await screen.findByText(g.invalid)).toBeTruthy();
    // No file chosen (the dialog was cancelled): nothing changes.
    fireEvent.change(input, { target: { files: [] } });
    expect(screen.getByText(g.invalid)).toBeTruthy();
    api.openImage.mockResolvedValue(BITMAP);
    fireEvent.change(input, { target: { files: [PHOTO] } });
    await screen.findByRole('application', { name: g.frame });
    expect(screen.queryByText(g.invalid)).toBeNull();
    // The browser cannot draw the page photo, then the thumbnail, then the API refuses the size.
    api.renderZoom.mockResolvedValue(null);
    api.renderSquare.mockResolvedValueOnce(null);
    api.renderSquare.mockResolvedValueOnce(
      new Blob(['t'], { type: 'image/webp' })
    );
    fireEvent.click(screen.getByRole('button', { name: g.upload }));
    expect(await screen.findByText(g.prepare)).toBeTruthy();
    api.renderSquare.mockResolvedValueOnce(
      new Blob(['d'], { type: 'image/webp' })
    );
    api.renderSquare.mockResolvedValueOnce(null);
    fireEvent.click(screen.getByRole('button', { name: g.upload }));
    await waitFor(() => expect(api.renderSquare).toHaveBeenCalledTimes(4));
    expect(await screen.findByText(g.prepare)).toBeTruthy();
    api.renderSquare.mockResolvedValue(new Blob(['w'], { type: 'image/webp' }));
    api.uploadMedia.mockResolvedValueOnce(
      ok({
        code: 'MEDIA_ACCEPTED',
        created: true,
        sha256: SHA_NEW,
        mimeType: 'image/webp',
        width: 800,
        height: 800,
        sizeBytes: 4,
      } as const)
    );
    api.uploadMedia.mockResolvedValueOnce(no('MEDIA_SIZE_EXCEEDED'));
    fireEvent.click(screen.getByRole('button', { name: g.upload }));
    expect(await screen.findByText(t.errors.MEDIA_SIZE_EXCEEDED)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: g.cancel }));
    expect(screen.queryByRole('dialog', { name: g.cropTitle })).toBeNull();
  });

  describe('«Traer desde un enlace» (FC 115)', () => {
    const link = g.link;
    const numbered = (number: number) => fill(link.photo, { number });
    const linkOf = (number: number) => `https://cdn.example.com/${number}.jpg`;
    const PAGE = 'https://shop.example.com/products/mosqueton';
    const blob = new Blob(['photo'], { type: 'image/jpeg' });
    const objectUrls = {
      create: vi.fn<(photo: Blob) => string>(() => 'blob:thumbnail'),
      revoke: vi.fn(),
    };

    /** A product with that many photos; the first one has a text of the supplier. */
    const product = (count: number) =>
      ok({
        photos: Array.from({ length: count }, (_, index) => ({
          url: linkOf(index + 1),
          alt: index === 0 ? 'Frente' : null,
        })),
      });

    /** Opens the panel and pastes a link. */
    async function paste(value: string) {
      await openGallery(TRAIL);
      fireEvent.click(screen.getByRole('button', { name: g.addPhoto }));
      const input = screen.getByLabelText(link.label) as HTMLInputElement;
      fireEvent.change(input, { target: { value } });
      return input;
    }
    const bring = () =>
      fireEvent.click(screen.getByRole('button', { name: link.bring }));
    const thumbnails = () =>
      document.querySelectorAll('img[src="blob:thumbnail"]').length;
    /** The requests for a photo so far, as [link, thumbnail]. */
    const asked = () =>
      api.fetchSupplierMedia.mock.calls.map(([url, small]) => [
        url,
        small ?? false,
      ]);

    beforeEach(() => {
      objectUrls.create.mockClear();
      objectUrls.revoke.mockClear();
      vi.stubGlobal(
        'URL',
        Object.assign(class extends URL {}, {
          createObjectURL: objectUrls.create,
          revokeObjectURL: objectUrls.revoke,
        })
      );
      api.openImage.mockResolvedValue(BITMAP);
      api.drawSquare.mockReturnValue(true);
    });
    afterEach(() => {
      cleanup();
      vi.useRealTimers();
      vi.unstubAllGlobals();
    });

    it('opens the only photo of a link at once, ready to crop', async () => {
      api.listSupplierPhotos.mockResolvedValue(product(1));
      api.fetchSupplierMedia.mockResolvedValue(ok(blob));
      const input = await paste('  ');
      const button = screen.getByRole('button', {
        name: link.bring,
      }) as HTMLButtonElement;
      expect(button.disabled).toBe(true);
      // Enter with nothing pasted does nothing, and no other key brings anything.
      fireEvent.keyDown(input, { key: 'Enter' });
      fireEvent.change(input, { target: { value: ` ${linkOf(1)} ` } });
      fireEvent.keyDown(input, { key: 'a' });
      expect(api.listSupplierPhotos).not.toHaveBeenCalled();
      // Enter brings the photo, and never submits the form of the product under the panel.
      expect(fireEvent.keyDown(input, { key: 'Enter' })).toBe(false);
      expect(
        await screen.findByRole('application', { name: g.frame })
      ).toBeTruthy();
      expect(api.listSupplierPhotos).toHaveBeenCalledWith(linkOf(1));
      expect(asked()).toEqual([[linkOf(1), false]]);
      expect(api.openImage).toHaveBeenCalledWith(blob);
      expect(screen.queryByText(link.choose)).toBeNull();
    });

    it('shows the photos of a product, two thumbnails at a time, and opens the chosen one', async () => {
      const waiting: (() => void)[] = [];
      api.listSupplierPhotos.mockResolvedValue(product(5));
      api.fetchSupplierMedia.mockImplementation(
        () =>
          new Promise((resolve) => {
            waiting.push(() => resolve(ok(blob)));
          })
      );
      await paste(PAGE);
      bring();
      expect(await screen.findByText(link.choose)).toBeTruthy();
      for (const sent of [2, 3, 4, 5]) {
        await waitFor(() => expect(waiting).toHaveLength(sent));
        waiting[sent - 2]();
      }
      waiting[4]();
      await waitFor(() => expect(thumbnails()).toBe(5));
      expect(asked()).toEqual([1, 2, 3, 4, 5].map((n) => [linkOf(n), true]));
      const first = screen.getByRole('button', {
        name: `${numbered(1)}: Frente`,
      });
      fireEvent.click(first);
      expect((first as HTMLButtonElement).disabled).toBe(true);
      await waitFor(() => expect(waiting).toHaveLength(6));
      waiting[5]();
      expect(
        await screen.findByRole('application', { name: g.frame })
      ).toBeTruthy();
      expect(asked().at(-1)).toEqual([linkOf(1), false]);
      // The others stay, to choose again; closing the panel frees them.
      expect(thumbnails()).toBe(5);
      fireEvent.click(screen.getByRole('button', { name: g.cancel }));
      expect(objectUrls.revoke).toHaveBeenCalledTimes(5);
    });

    it('asks once more for a thumbnail when the API is busy, and then leaves its number', async () => {
      api.listSupplierPhotos.mockResolvedValue(product(2));
      let busyOnce = true;
      api.fetchSupplierMedia.mockImplementation(async (url) => {
        if (url === linkOf(1) && !busyOnce) return ok(blob);
        if (url === linkOf(1)) busyOnce = false;
        return no('rate_limited');
      });
      await paste(PAGE);
      bring();
      await waitFor(() => expect(thumbnails()).toBe(1), { timeout: 3000 });
      await waitFor(() => expect(asked()).toHaveLength(4));
      const second = screen.getByRole('button', { name: numbered(2) });
      expect(second.textContent).toBe(numbered(2));
      // It can still be chosen, and a refusal of the whole photo is told.
      fireEvent.click(second);
      expect(await screen.findByText(t.errors.rate_limited)).toBeTruthy();
      expect((second as HTMLButtonElement).disabled).toBe(false);
    });

    it('drops the search when the link changes: nothing late is shown', async () => {
      const late: (() => void)[] = [];
      const later = <T,>(value: T) =>
        new Promise<T>((resolve) => {
          late.push(() => resolve(value));
        });
      /** Lets the late answers arrive. */
      const arrive = async () => {
        for (const one of late.splice(0)) one();
        await new Promise((resolve) => setTimeout(resolve, 0));
      };
      const input = await paste(PAGE);
      const retype = (value: string) =>
        fireEvent.change(input, { target: { value } });
      // While the list is on its way.
      api.listSupplierPhotos.mockImplementationOnce(() => later(product(3)));
      bring();
      expect(screen.getByRole('button', { name: link.bringing })).toBeTruthy();
      retype(`${PAGE}-2`);
      await arrive();
      expect(screen.queryByText(link.choose)).toBeNull();
      // While the thumbnails are.
      api.listSupplierPhotos.mockResolvedValue(product(4));
      api.fetchSupplierMedia.mockImplementation(() => later(ok(blob)));
      bring();
      await waitFor(() => expect(late).toHaveLength(2));
      retype(`${PAGE}-3`);
      await arrive();
      expect(screen.queryByText(link.choose)).toBeNull();
      expect(objectUrls.create).not.toHaveBeenCalled();
      expect(asked()).toHaveLength(2);
      // While the whole photo is.
      api.listSupplierPhotos.mockResolvedValue(product(1));
      bring();
      await waitFor(() => expect(late).toHaveLength(1));
      retype(linkOf(9));
      await arrive();
      expect(api.openImage).not.toHaveBeenCalled();
    });

    it('says what to do with a link that gives no photo', async () => {
      await paste('https://example.com/mosqueton');
      api.listSupplierPhotos.mockResolvedValue(
        no('MEDIA_SUPPLIER_HOST_FORBIDDEN')
      );
      bring();
      expect(
        await screen.findByText(t.errors.MEDIA_SUPPLIER_HOST_FORBIDDEN)
      ).toBeTruthy();
      // A page that is not a photo: how to copy the address of one.
      api.listSupplierPhotos.mockResolvedValue(product(1));
      api.fetchSupplierMedia.mockResolvedValue(no('MEDIA_UNSAFE_TYPE'));
      bring();
      expect(await screen.findByText(link.notPhoto)).toBeTruthy();
      // A photo the browser cannot read.
      api.fetchSupplierMedia.mockResolvedValue(ok(blob));
      api.openImage.mockResolvedValue(null);
      bring();
      expect(await screen.findByText(g.invalid)).toBeTruthy();
    });
  });

  it('keeps the last photo, and Save off while the gallery has none (FC 049 T2.4)', async () => {
    await openGallery(WITH_PHOTOS);
    fireEvent.click(screen.getAllByRole('button', { name: g.remove })[0]);
    expect(
      (screen.getByRole('button', { name: g.remove }) as HTMLButtonElement)
        .disabled
    ).toBe(true);
    expect(
      (screen.getByRole('button', { name: g.save }) as HTMLButtonElement)
        .disabled
    ).toBe(false);
  });

  it('keeps Save off for a gallery with no photo or with more than five from before FC 049', async () => {
    await openGallery(TRAIL);
    expect(
      (screen.getByRole('button', { name: g.save }) as HTMLButtonElement)
        .disabled
    ).toBe(true);
    cleanup();
    const crowded = {
      ...TRAIL,
      gallery: Array.from({ length: 6 }, (_, index) => ({
        sha256: index.toString(16).padStart(64, '0'),
        altEs: null,
        altEn: null,
        sortOrder: index,
        isPrimary: index === 0,
      })),
    };
    await openGallery(crowded);
    expect(
      (screen.getByRole('button', { name: g.save }) as HTMLButtonElement)
        .disabled
    ).toBe(true);
  });

  it('stops offering photos at five', async () => {
    const full = {
      ...TRAIL,
      gallery: Array.from({ length: 5 }, (_, index) => ({
        sha256: index.toString(16).padStart(64, '0'),
        altEs: null,
        altEn: null,
        sortOrder: index,
        isPrimary: index === 0,
      })),
    };
    await openGallery(full);
    const button = screen.getByRole('button', {
      name: g.full,
    }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
  });
});

describe('the English halves of the bilingual fields (FC 078 F3, T1.3, T2.7)', () => {
  const disclosureOf = (label: string) =>
    screen.getByLabelText(label).closest('details') as HTMLDetailsElement;

  it('starts folded when empty, and opens itself when its required field is refused', async () => {
    api.listBrands.mockResolvedValue(ok([]));
    api.listFacets.mockResolvedValue(ok([]));
    render(
      <ProductForm
        texts={t}
        product={null}
        onSaved={vi.fn()}
        onCancel={vi.fn()}
      />
    );
    await screen.findByRole('form', { name: t.products.titleNew });
    const name = disclosureOf(t.products.nameEn);
    const description = disclosureOf(t.products.descriptionEn);
    expect(name.open).toBe(false);
    expect(description.open).toBe(false);
    expect(name.querySelector('summary')?.textContent).toBe(
      t.bilingual.englishRequired
    );
    expect(description.querySelector('summary')?.textContent).toBe(
      t.bilingual.englishOptional
    );
    // Both languages stay in the form, folded or not.
    expect(
      screen.getByLabelText(t.products.nameEn).hasAttribute('required')
    ).toBe(true);
    expect(
      screen.getByLabelText(t.products.descriptionEn).hasAttribute('required')
    ).toBe(false);
    fireEvent.invalid(screen.getByLabelText(t.products.nameEn));
    expect(name.open).toBe(true);
  });

  it('starts open when editing text that is already there, and never in the brands', async () => {
    api.listBrands.mockResolvedValue(ok([]));
    api.listFacets.mockResolvedValue(ok([]));
    render(
      <ProductForm
        texts={t}
        product={
          {
            id: 1,
            sku: 'A',
            slug: 'a',
            nameEs: 'Zapato',
            nameEn: 'Shoe',
            descriptionEs: '',
            descriptionEn: '',
            discipline: 'montana',
            facetValueIds: [],
          } as never
        }
        onSaved={vi.fn()}
        onCancel={vi.fn()}
      />
    );
    await screen.findByRole('form', { name: t.products.titleEdit });
    expect(disclosureOf(t.products.nameEn).open).toBe(true);
    expect(disclosureOf(t.products.descriptionEn).open).toBe(false);
    cleanup();
    const { container } = render(
      <BrandsPanel texts={t} onCatalogSaved={vi.fn()} />
    );
    await waitFor(() => expect(api.listBrands).toHaveBeenCalled());
    expect(container.querySelector('details')).toBeNull();
  });
});

describe('the help of «¿Acepta devolución?» (FC 082 T2.5)', () => {
  it.each([
    [
      'es-MX',
      [
        'higiene',
        'uso íntimo',
        'primera capa térmica',
        'limpieza',
        'personalización',
        // FC 142 T2.3: the gear that holds a life.
        'seguridad',
        'arneses',
        'cascos',
        'cuerdas',
      ],
    ],
    [
      'en',
      [
        'hygiene',
        'intimate wear',
        'thermal base layers',
        'cleaning',
        'customization',
        'safety',
        'harnesses',
        'helmets',
        'ropes',
      ],
    ],
  ] as const)(
    'names the only reasons a product may be final sale (%s)',
    (locale, reasons) => {
      const { description } =
        getMessages(locale).account.catalog.products.fields.allowsReturn;
      for (const reason of reasons) expect(description).toContain(reason);
    }
  );
});

describe('what the panel says once a change is saved (FC 132 T2.5)', () => {
  it.each(['es-MX', 'en'] as const)(
    'asks nobody to publish by hand in %s: products and stars go out by themselves',
    (locale) => {
      const { catalog, reviews } = getMessages(locale).account;
      const { saved, created, retiredDone, reactivatedDone } = catalog.products;
      const notices = [saved, created, retiredDone, reactivatedDone];
      const { publishReminder } = reviews.moderation;
      for (const text of [...notices, publishReminder]) {
        expect(text).not.toMatch(/al publicar|Publicar cambios|publish/i);
        expect(text).toMatch(/\bsol[oa]s?\b|by (?:itself|themselves)/);
      }
      for (const text of notices) {
        expect(text).toContain('{sku}');
        expect(text).toMatch(/minut/);
      }
      expect(publishReminder).toMatch(/segundos|seconds/);
    }
  );
});
