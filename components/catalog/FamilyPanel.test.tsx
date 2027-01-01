// @vitest-environment jsdom
/**
 * FC 148 T2.3 evidence of the page of a family: the static page shows it with «desde» and no
 * choice; the address, or whoever picks, chooses a variant and everything follows it (price, stock,
 * photos, SKU, heart, button); what is sold out or not made says so; and the live catalog decides
 * what each variant costs now.
 */
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getMessages } from '@/app/i18n';
import fixture from '@/e2e/fixtures/catalog.json';
import { resetEngagement } from '@/lib/account/engagementStore';
import { getCartStore } from '@/lib/cart/cartStore';
import { fill } from '@/lib/catalog/format';
import * as livePrice from '@/lib/catalog/livePrice';
import {
  type FamilyPage,
  findFamily,
  parseSnapshot,
} from '@/lib/catalog/snapshot';
import { FamilyView } from '../views/FamilyView';

let search = '';
vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(search),
}));
vi.mock('@/lib/api/engagementClient');
vi.mock('@/lib/catalog/livePrice', async (original) => ({
  ...(await original<typeof import('@/lib/catalog/livePrice')>()),
  fetchLiveCatalog: vi.fn(),
  fetchLiveCatalogItem: vi.fn(),
}));

const live = vi.mocked(livePrice);
const snapshot = parseSnapshot(fixture);
const page = (locale: 'es-MX' | 'en' = 'es-MX') =>
  findFamily(snapshot, locale, 'e2e-bota-alpina') as FamilyPage;
const t = getMessages('es-MX').catalog;
const CHOOSE = fill(t.product.choose, { options: 'color y talla' });
const TO_SAVE = fill(t.product.chooseToSave, { options: 'color y talla' });

const view = (of = page(), locale: 'es-MX' | 'en' = 'es-MX') => (
  <FamilyView locale={locale} page={of} exchangeRate={snapshot.exchangeRate} />
);
const radio = (name: RegExp) =>
  screen.getByRole<HTMLInputElement>('radio', { name });
const price = () => document.querySelector('[data-price]')?.textContent;
const stock = () =>
  document
    .querySelector('[data-availability]')
    ?.getAttribute('data-availability');
/** Renders it and waits until the choice can be used. */
async function open(of?: FamilyPage) {
  render(view(of));
  await waitFor(() => expect(radio(/^26/u).matches(':disabled')).toBe(false));
}

beforeEach(() => {
  search = '';
  resetEngagement();
  live.fetchLiveCatalog.mockResolvedValue(null);
  globalThis.history.replaceState(null, '', '/catalogo/e2e-bota-alpina/');
});

afterEach(() => {
  cleanup();
  getCartStore().clearCart();
  vi.resetAllMocks();
});

describe('the static page', () => {
  it('shows the family with «desde», what its variants share and no choice', () => {
    const html = renderToStaticMarkup(view());
    expect(html).toContain('<h1');
    expect(html).toContain('Bota alpina (prueba E2E)');
    expect(html).toContain(`${t.price.from}</p>`);
    expect(html).toContain('$2,599.00 MXN');
    expect(html).toContain('data-availability="InStock"');
    expect(html).toContain('Cuero');
    expect(html).toContain('"@type":"ProductGroup"');
    expect(html).toContain(CHOOSE);
    expect(html).toContain('<fieldset disabled=""');
    expect(html).not.toContain('checked=""');
    // What tells the variants apart is in the choice, never among the facts.
    expect(html).not.toContain('<dt class="font-semibold">Talla:</dt>');
    expect(html).not.toContain('SKU:');
  });

  it('says it in English, with the reference in dollars', () => {
    const html = renderToStaticMarkup(view(page('en'), 'en'));
    expect(html).toContain('Alpine boot (E2E test)');
    expect(html).toContain('From</p>');
    expect(html).toContain('≈ $140.49 USD');
  });
});

describe('choosing', () => {
  it('picks the variant, and price, stock, photos, SKU, address, button and heart follow it', async () => {
    await open();
    const heart = screen.getByRole('button', { name: TO_SAVE });
    expect(heart.hasAttribute('disabled')).toBe(true);
    expect(
      screen.getByRole('button', { name: CHOOSE }).hasAttribute('disabled')
    ).toBe(true);

    fireEvent.click(radio(/^Café/u));
    expect(globalThis.location.search).toBe('');
    expect(screen.getByAltText('Bota café de frente')).toBeTruthy();
    fireEvent.click(radio(/^26/u));
    expect(globalThis.location.search).toBe('?sku=E2E-0006');
    expect(price()).toContain('$2,899.00 MXN');
    expect(screen.queryByText(t.price.from)).toBeNull();
    expect(screen.getByText('SKU: E2E-0006')).toBeTruthy();
    expect(
      screen.getByText(/^Café, 26: \$2,899\.00/u).getAttribute('aria-live')
    ).toBe('polite');
    await waitFor(() =>
      expect(
        screen
          .getByRole('button', { name: t.product.saveWish })
          .hasAttribute('disabled')
      ).toBe(false)
    );
    fireEvent.click(screen.getByRole('button', { name: t.product.addToCart }));
    expect(getCartStore().getSnapshot()).toEqual([
      { sku: 'E2E-0006', quantity: 1 },
    ]);
  });

  it('opens with the variant of the address, and says what is sold out or not made', async () => {
    search = 'sku=E2E-0005';
    await open();
    await waitFor(() => expect(radio(/^27/u).checked).toBe(true));
    expect(radio(/^Negro/u).checked).toBe(true);
    expect(stock()).toBe('OutOfStock');
    expect(
      screen.getByRole('button', { name: t.product.alertAsk })
    ).toBeTruthy();
    // No brown 27: it says so, and picking it asks for the size again.
    const brown = radio(new RegExp(`Café.*${t.product.notMade}`, 'u'));
    fireEvent.click(brown);
    expect(brown.checked).toBe(true);
    expect(radio(/^27/u).checked).toBe(false);
    expect(globalThis.location.search).toBe('');
    expect(screen.getByRole('button', { name: CHOOSE })).toBeTruthy();
  });

  it('ignores an address that names no variant of it', async () => {
    search = 'sku=NOPE-1';
    await open();
    expect(
      screen
        .getAllByRole('radio')
        .some((one) => (one as HTMLInputElement).checked)
    ).toBe(false);
  });

  it('has the axis of one value chosen, and no photo where there is none', async () => {
    const { family, variants } = page();
    const [color, size] = family.axes;
    await open({
      family: {
        ...family,
        axes: [{ ...color, values: [color.values[0]] }, size],
      },
      variants: variants.slice(0, 2).map((one) => ({
        ...one,
        images: [],
        variantValues: one.variantValues,
      })),
    });
    expect(radio(/^Negro/u).checked).toBe(true);
    expect(document.querySelector('fieldset img')).toBeNull();
  });

  it('shows the photo itself on the value when it has no smaller version', async () => {
    const { family, variants } = page();
    await open({
      family,
      variants: variants.map((one) => ({
        ...one,
        images: one.images.map(({ path, alt }) => ({ path, alt })),
      })),
    });
    expect(
      document.querySelector('fieldset img')?.getAttribute('src')
    ).toContain(variants[0].images[0].path);
  });

  it('shows the photos of the family when no axis decides them', async () => {
    const { family, variants } = page();
    await open({
      family: {
        ...family,
        axes: family.axes.map((axis) => ({ ...axis, isVisual: false })),
      },
      variants,
    });
    fireEvent.click(radio(/^Café/u));
    expect(screen.getAllByAltText('Bota negra de frente')[0]).toBeTruthy();
    expect(document.querySelector('fieldset img')).toBeNull();
  });

  it('lists a variant without values as one that cannot be chosen', () => {
    const { family, variants } = page();
    const [first] = variants;
    const html = renderToStaticMarkup(
      view({ family, variants: [{ ...first, variantValues: undefined }] })
    );
    expect(html).toContain(t.product.notMade);
  });
});

describe('with the live catalog', () => {
  const entry = (priceMxnCents: number, availability: 'ok' | 'none') => ({
    shown: { priceMxnCents, priceUsdCents: null, regularPriceMxnCents: null },
    availability,
  });

  it('shows the lowest price of now, and a retired variant without heart nor alert', async () => {
    live.fetchLiveCatalog.mockResolvedValue({
      complete: true,
      entries: new Map([
        ['e2e-bota-alpina-negro-26', entry(199900, 'ok')],
        ['e2e-bota-alpina-negro-27', entry(299900, 'ok')],
      ]),
    });
    await open();
    await waitFor(() => expect(price()).toContain('$1,999.00 MXN'));
    fireEvent.click(radio(/^Café/u));
    fireEvent.click(radio(/^26/u));
    expect(stock()).toBe('OutOfStock');
    expect(
      screen.getByRole('button', { name: TO_SAVE }).hasAttribute('disabled')
    ).toBe(true);
    expect(
      screen.queryByRole('button', { name: t.product.alertAsk })
    ).toBeNull();
    // One request for the whole page: the reviews ask the same list.
    expect(live.fetchLiveCatalogItem).not.toHaveBeenCalled();
  });
});
