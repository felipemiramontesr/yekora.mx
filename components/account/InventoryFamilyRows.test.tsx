// @vitest-environment jsdom
/**
 * FC 148 F4 evidence of the families in the list of stock (T2.6, C3): one row per family with the
 * whole of it, the grid of each store with what runs low in sight, and the ledger and a movement of
 * one combination. And of the merchandise of a family (T1.5): one store, one reason, all or nothing.
 */
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getMessages, type Locale } from '@/app/i18n';
import type { StockRow } from '@/lib/account/inventoryTypes';
import * as client from '@/lib/api/inventoryClient';
import { listLocations } from '@/lib/api/locationsClient';
import { fill } from '@/lib/catalog/format';
import { AccountInventoryConsole } from './AccountInventoryConsole';

vi.mock('@/lib/api/inventoryClient');
vi.mock('@/lib/api/locationsClient');
vi.mock('@/lib/api/transfersClient');

const api = vi.mocked(client);
const t = getMessages('es-MX').account.inventory;
const f = t.families;
const r = f.receive;

const WEB = 4;
const NORTH = 7;
const COLORS = { Negro: 41, Rojo: 42 } as const;
const SIZES = { S: 11, M: 12, L: 13 } as const;
const TOTAL = { variants: 4, stock: 30, reservedStock: 2, low: 2 };

const boot = (
  productId: number,
  color: keyof typeof COLORS | null,
  size: keyof typeof SIZES,
  patch: Partial<StockRow> = {}
): StockRow => ({
  productId,
  sku: `BOTA-${productId}`,
  nameEs: `Bota — ${[color, size].filter(Boolean).join(', ')}`,
  nameEn: `Boot — ${[color, size].filter(Boolean).join(', ')}`,
  stock: 10,
  reservedStock: 0,
  isActive: true,
  locationId: WEB,
  barcode: null,
  family: { id: 9, nameEs: 'Bota', nameEn: 'Boot' },
  values: [
    ...(color === null
      ? []
      : [
          {
            axisId: 4,
            axisEs: 'Color',
            axisEn: 'Color',
            valueId: COLORS[color],
            valueEs: color,
            valueEn: color,
            position: 0,
          },
        ]),
    {
      axisId: 1,
      axisEs: 'Talla',
      axisEn: 'Size',
      valueId: SIZES[size],
      valueEs: size,
      valueEn: size,
      position: SIZES[size],
    },
  ],
  familyStock: TOTAL,
  ...patch,
});
const ROPE: StockRow = {
  productId: 1,
  sku: 'ROPE',
  nameEs: 'Cuerda',
  nameEn: 'Rope',
  stock: 9,
  reservedStock: 0,
  isActive: true,
  locationId: WEB,
};
const BOOTS = [
  boot(2, 'Negro', 'S'),
  boot(3, 'Negro', 'M', { stock: 4, reservedStock: 1, barcode: '750' }),
  boot(4, 'Negro', 'L', { stock: 2, reservedStock: 2 }),
  boot(5, 'Rojo', 'S'),
  boot(6, 'Rojo', 'M', { isActive: false }),
];

const page = (items: StockRow[], nextCursor: string | null = null) => ({
  ok: true as const,
  data: { items, nextCursor, hasMore: nextCursor !== null, limit: 100 },
});
const no = (reason: client.InventoryFailure) => ({
  ok: false as const,
  reason,
});
const store = (id: number, name: string) => ({
  id,
  code: name.toUpperCase(),
  name,
  isWebFulfillment: id === WEB,
  isActive: true,
});

function show({
  stores = [store(WEB, 'Bodega')],
  canWrite = true,
  locale = 'es-MX' as Locale,
} = {}) {
  vi.mocked(listLocations).mockResolvedValue({
    ok: true,
    data: { items: stores },
  });
  const words = getMessages(locale).account;
  return render(
    <AccountInventoryConsole
      texts={words.inventory}
      storeTexts={words.locations.picker}
      pager={words.cursorPager}
      exampleLabel={words.catalog.exampleLabel}
      loading={words.catalog.loading}
      locale={locale}
      canWrite={canWrite}
    />
  );
}
const press = async (name: string) =>
  fireEvent.click(await screen.findByRole('button', { name }));
const cellName = (row: StockRow, state: string) =>
  fill(f.cell, { name: row.nameEs, n: row.stock - row.reservedStock, state });
/** What each cell of a table says, row by row. */
const grid = (name: string) =>
  within(screen.getByRole('table', { name }))
    .getAllByRole('row')
    .map((line) =>
      Array.from(line.querySelectorAll('th, td')).map(
        ({ textContent }) => textContent
      )
    );
const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const box = (row: StockRow) => fill(r.units, { name: row.nameEs });
const submit = () =>
  fireEvent.submit(
    screen.getByRole('form', { name: fill(r.title, { name: 'Bota' }) })
  );
const sendButton = () =>
  screen.getByRole<HTMLButtonElement>('button', { name: r.submit });

beforeEach(() => {
  api.listStock.mockResolvedValue(page([ROPE, ...BOOTS]));
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

describe('a family in the list of stock', () => {
  it('is one row with the units of the whole family, beside the loose products', async () => {
    show();
    await screen.findByText('Bota');
    const rows = grid(t.summary.caption).slice(1);
    expect(rows).toHaveLength(2);
    expect(rows[1].slice(0, 6)).toEqual([
      fill(f.combinations, { n: 4 }),
      'Bota',
      '30',
      '2',
      '28',
      fill(f.lowIn, { n: 2 }),
    ]);
  });

  it.each([
    [{ ...TOTAL, variants: 0 }, t.summary.retired],
    [{ ...TOTAL, stock: 2 }, t.summary.outOfStockBadge],
    [{ ...TOTAL, low: 0, variants: 1 }, t.summary.okBadge],
  ])('says the state of %j', async (familyStock, word) => {
    api.listStock.mockResolvedValue(
      page([
        { ...BOOTS[0], familyStock },
        { ...BOOTS[1], familyStock },
      ])
    );
    show();
    await screen.findByText('Bota');
    const [, row] = grid(t.summary.caption);
    expect(row[5]).toBe(word);
    if (familyStock.variants === 1) expect(row[0]).toBe(f.combinationOne);
    // Nothing is received of a retired family.
    expect(
      screen.queryByRole('button', { name: `${r.open}: Bota` }) === null
    ).toBe(familyStock.variants === 0);
  });

  it('opens to the grid of its sizes and colors, whole though the page held a part, and closes', async () => {
    api.listStock.mockResolvedValueOnce(page([BOOTS[0]]));
    show({ canWrite: false });
    await screen.findByText('Bota');
    api.listStock
      .mockResolvedValueOnce(page([ROPE, ...BOOTS.slice(0, 2)], 'more'))
      .mockResolvedValueOnce(page(BOOTS.slice(2)));
    await press(`${f.show}: Bota`);
    const caption = fill(f.grid, { name: 'Bota' });
    await screen.findByRole('table', { name: caption });
    expect(api.listStock).toHaveBeenLastCalledWith({
      q: 'Bota',
      locationId: undefined,
      cursor: 'more',
    });
    expect(grid(caption)).toEqual([
      ['Talla', 'Negro', 'Rojo'],
      ['S', '10', '10'],
      ['M', `3 ${t.summary.lowStockBadge}`, `10 ${t.summary.retired}`],
      ['L', `0 ${t.summary.outOfStockBadge}`, '—'],
    ]);
    // Who only reads receives nothing and records nothing.
    expect(
      screen.queryByRole('button', { name: `${r.open}: Bota` })
    ).toBeNull();
    await press(cellName(BOOTS[1], t.summary.lowStockBadge));
    expect(screen.getByText('BOTA-3')).toBeTruthy();
    expect(screen.getByText('750')).toBeTruthy();
    expect(
      screen.queryByRole('button', { name: t.summary.recordMovement })
    ).toBeNull();
    await press(`${f.hide}: Bota`);
    expect(screen.queryByRole('table', { name: caption })).toBeNull();
  });

  it('goes from a cell to its ledger, or records a movement and comes back with the family open', async () => {
    api.listStock.mockResolvedValue(page([...BOOTS]));
    show();
    await press(`${f.show}: Bota`);
    await press(cellName(BOOTS[0], t.summary.okBadge));
    await press(t.summary.recordMovement);
    expect(screen.getByText(/BOTA-2 · Bota — Negro, S/)).toBeTruthy();
    await press(t.form.back);
    await press(cellName(BOOTS[0], t.summary.okBadge));
    api.listMovements.mockResolvedValue({
      ok: true,
      data: { items: [], nextCursor: null, hasMore: false, limit: 50 },
    });
    await press(t.summary.viewKardex);
    await waitFor(() =>
      expect(api.listMovements).toHaveBeenCalledWith(
        expect.objectContaining({ sku: 'BOTA-2' })
      )
    );
  });

  it('draws one grid per store, or only the one chosen, in the language of the page', async () => {
    const en = getMessages('en').account;
    const e = en.inventory.families;
    const both = [
      ...BOOTS,
      boot(2, 'Negro', 'S', { locationId: NORTH, stock: 0 }),
    ];
    api.listStock.mockResolvedValue(page(both));
    show({ stores: [store(WEB, 'Main'), store(NORTH, 'North')], locale: 'en' });
    await press(`${e.show}: Boot`);
    await screen.findByRole('table', {
      name: fill(e.gridIn, { name: 'Boot', store: 'Main' }),
    });
    const north = fill(e.gridIn, { name: 'Boot', store: 'North' });
    expect(grid(north)[1].slice(0, 1)).toEqual(['Negro']);
    expect(screen.getByText(e.everyStore)).toBeTruthy();
    fireEvent.click(
      within(screen.getByRole('table', { name: north })).getByRole('button')
    );
    expect(
      screen.getByText(`${en.inventory.store}:`).nextElementSibling?.textContent
    ).toBe('North');
    fireEvent.change(screen.getByLabelText(en.locations.picker.label), {
      target: { value: String(NORTH) },
    });
    await waitFor(() => expect(screen.queryByText(e.everyStore)).toBeNull());
  });

  it('lists a family of one property in one column', async () => {
    api.listStock.mockResolvedValue(
      page([boot(2, null, 'M'), boot(3, null, 'S')])
    );
    show();
    await press(`${f.show}: Bota`);
    const caption = fill(f.grid, { name: 'Bota' });
    await screen.findByRole('table', { name: caption });
    expect(grid(caption)).toEqual([
      ['Talla', t.summary.available],
      ['S', '10'],
      ['M', '10'],
    ]);
  });

  it('says why the grid could not be read, on any of its pages', async () => {
    show();
    await screen.findByText('Bota');
    api.listStock
      .mockResolvedValueOnce(page(BOOTS, 'more'))
      .mockResolvedValueOnce(no('rate_limited'));
    await press(`${f.show}: Bota`);
    expect((await screen.findByRole('alert')).textContent).toBe(
      t.errors.RATE_LIMITED
    );
  });

  it('forgets a grid that arrives once the family is closed', async () => {
    show();
    await screen.findByText('Bota');
    const late =
      Promise.withResolvers<Awaited<ReturnType<typeof client.listStock>>>();
    api.listStock.mockReturnValueOnce(late.promise);
    await press(`${f.show}: Bota`);
    await press(`${f.hide}: Bota`);
    await act(async () => late.resolve(page(BOOTS)));
    expect(
      screen.queryByRole('table', { name: fill(f.grid, { name: 'Bota' }) })
    ).toBeNull();
  });
});

describe('the merchandise of a family', () => {
  const received = { ok: true as const, data: { items: [] } };

  it('sends what was typed for one reason, and says how much entered', async () => {
    show();
    await press(`${r.open}: Bota`);
    await screen.findByLabelText(box(BOOTS[0]));
    // A retired variant is not received.
    expect(screen.queryByLabelText(box(BOOTS[4]))).toBeNull();
    expect(screen.getByText(fill(r.now, { n: 4 }))).toBeTruthy();
    expect(sendButton().disabled).toBe(true);
    type(box(BOOTS[0]), '5');
    type(t.form.reasonLabel, ' Factura F-104 ');
    type(box(BOOTS[3]), 'x');
    expect(screen.getByText(r.invalid)).toBeTruthy();
    expect(sendButton().disabled).toBe(true);
    type(box(BOOTS[3]), ' 7 ');
    expect(screen.getByText(fill(r.total, { units: 12, n: 2 }))).toBeTruthy();
    api.receiveBatch.mockResolvedValueOnce(no('INV_STOCK_CAP_EXCEEDED'));
    submit();
    expect(
      await screen.findByText(t.errors.INV_STOCK_CAP_EXCEEDED)
    ).toBeTruthy();
    api.receiveBatch.mockResolvedValueOnce(no('offline'));
    submit();
    await screen.findByText(t.errors.NETWORK);
    api.receiveBatch.mockResolvedValueOnce(received);
    submit();
    expect(
      await screen.findByText(fill(r.done, { units: 12, name: 'Bota' }))
    ).toBeTruthy();
    const [refused, lost, again] = api.receiveBatch.mock.calls;
    expect(again).toEqual([
      {
        items: [
          { productId: 2, quantityDelta: 5 },
          { productId: 5, quantityDelta: 7 },
        ],
        reason: 'Factura F-104',
      },
      lost[1],
    ]);
    expect(refused[1]).not.toBe(lost[1]);
  });

  it('asks in which store it arrived, and starts the grid again with another', async () => {
    show({ stores: [store(WEB, 'Bodega'), store(NORTH, 'Norte')] });
    await press(`${r.open}: Bota`);
    expect(screen.queryByRole('form')).toBeNull();
    const pickers = screen.getAllByLabelText(
      getMessages('es-MX').account.locations.picker.label
    );
    fireEvent.change(pickers[1], { target: { value: String(NORTH) } });
    await screen.findByLabelText(box(BOOTS[0]));
    expect(api.listStock).toHaveBeenLastCalledWith(
      expect.objectContaining({ q: 'Bota', locationId: NORTH })
    );
    type(box(BOOTS[0]), '5');
    type(t.form.reasonLabel, 'Factura F-104');
    api.receiveBatch.mockResolvedValueOnce(received);
    submit();
    await waitFor(() =>
      expect(api.receiveBatch).toHaveBeenCalledWith(
        expect.objectContaining({ locationId: NORTH }),
        expect.any(String)
      )
    );
  });

  it('receives in the store of the list, and goes back without saving', async () => {
    show({ stores: [store(WEB, 'Bodega'), store(NORTH, 'Norte')] });
    fireEvent.change(
      await screen.findByLabelText(
        getMessages('es-MX').account.locations.picker.label
      ),
      { target: { value: String(NORTH) } }
    );
    await press(`${r.open}: Bota`);
    expect(screen.getByText(`${t.store}:`).parentElement?.textContent).toBe(
      `${t.store}: Norte`
    );
    await press(t.form.back);
    expect(await screen.findByText('Bota')).toBeTruthy();
    expect(api.receiveBatch).not.toHaveBeenCalled();
  });

  it('says why the family could not be read', async () => {
    show();
    await screen.findByText('Bota');
    api.listStock.mockResolvedValueOnce(no('offline'));
    await press(`${r.open}: Bota`);
    expect((await screen.findByRole('alert')).textContent).toBe(
      t.errors.NETWORK
    );
  });
});
