// @vitest-environment jsdom
/**
 * FC 131 F1 evidence of «Traspasos»: who is offered each step by the stores they work in, the count
 * on receiving with its note, what is said of the units lost (C4), and the request between any two
 * stores of the directory.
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
import type { TransferView } from '@/lib/account/transferTypes';
import { listStock } from '@/lib/api/inventoryClient';
import { listLocationDirectory } from '@/lib/api/locationsClient';
import * as client from '@/lib/api/transfersClient';
import { fill } from '@/lib/catalog/format';
import { StockTransfersPanel } from './StockTransfersPanel';

vi.mock('@/lib/api/transfersClient');
vi.mock('@/lib/api/inventoryClient');
vi.mock('@/lib/api/locationsClient');

const api = vi.mocked(client);
const stock = vi.mocked(listStock);
const directory = vi.mocked(listLocationDirectory);
const account = getMessages('es-MX').account;
const texts = account.inventory;
const t = texts.transfers;
const r = t.request;

const item = (patch: Partial<TransferView['items'][number]> = {}) => ({
  productId: 1,
  sku: 'YEK-1',
  nameEs: 'Mochila',
  nameEn: 'Backpack',
  quantityRequested: 3,
  quantityReceived: null,
  ...patch,
});
/** From the warehouse (4) to the north store (7). */
const transfer = (patch: Partial<TransferView> = {}): TransferView => ({
  id: 3,
  fromLocationId: 4,
  fromLocationName: 'Bodega',
  toLocationId: 7,
  toLocationName: 'Norte',
  status: 'REQUESTED',
  reason: 'Surtir la tienda',
  discrepancyNote: null,
  createdAt: '2026-12-25T18:00:00.000Z',
  dispatchedAt: null,
  receivedAt: null,
  cancelledAt: null,
  dispatchedByYou: false,
  items: [item()],
  ...patch,
});
const SENT = {
  status: 'IN_TRANSIT',
  dispatchedAt: '2026-12-25T19:00:00.000Z',
} as const;

const product = (patch: Partial<StockRow> = {}): StockRow => ({
  productId: 1,
  sku: 'YEK-1',
  nameEs: 'Mochila',
  nameEn: 'Backpack',
  stock: 9,
  reservedStock: 2,
  isActive: true,
  locationId: 4,
  ...patch,
});

const ok = <T,>(data: T) => ({ ok: true as const, data });
const no = (reason: client.TransfersFailure) => ({
  ok: false as const,
  reason,
});
const page = <T,>(items: T[], nextCursor: string | null = null) =>
  ok({ items, nextCursor, hasMore: nextCursor !== null, limit: 50 });
const NAMES = ['Bodega', 'Norte', 'Sur'].map((name, index) => ({
  id: [4, 7, 9][index],
  code: name.toUpperCase(),
  name,
}));

/** The panel for a person who works in the stores given. */
function show(
  worksIn: number[],
  options: { canWrite?: boolean; store?: number; locale?: Locale } = {}
) {
  const locale = options.locale ?? 'es-MX';
  const words = getMessages(locale).account;
  return render(
    <StockTransfersPanel
      words={{
        texts: words.inventory,
        pager: words.cursorPager,
        exampleLabel: words.catalog.exampleLabel,
        loading: words.catalog.loading,
        locale,
      }}
      canWrite={options.canWrite ?? true}
      reached={{
        ready: true,
        stores: [],
        reaches: (id) => id === undefined || worksIn.includes(id),
      }}
      store={options.store}
    />
  );
}
const card = () => screen.findByRole('heading', { name: 'Traspaso #3' });
const press = (name: string) =>
  fireEvent.click(screen.getByRole('button', { name }));
const button = (name: string) =>
  screen.queryByRole('button', { name }) as HTMLButtonElement | null;
const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const sendForm = (name: string) =>
  fireEvent.submit(screen.getByRole('form', { name }));

beforeEach(() => {
  api.listTransfers.mockResolvedValue(page([transfer()]));
  directory.mockResolvedValue(ok({ items: NAMES }));
  stock.mockResolvedValue(page([product()]));
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

describe('the list of transfers', () => {
  it('shows the route, the merchandise, the dates and the stage of each one', async () => {
    api.listTransfers.mockResolvedValue(
      page([
        transfer({
          ...SENT,
          status: 'DISCREPANCY',
          receivedAt: '2026-12-26T19:00:00.000Z',
          discrepancyNote: 'La caja llegó abierta',
          items: [item({ quantityReceived: 2 })],
        }),
      ])
    );
    show([4, 7]);
    expect(screen.getByText(account.catalog.loading)).toBeTruthy();
    await card();
    expect(screen.getByText('De Bodega a Norte')).toBeTruthy();
    expect(screen.getByText('YEK-1 · Mochila · llegaron 2 de 3')).toBeTruthy();
    expect(
      screen.getByText(/^Pedido el .* · Enviado el .* · Recibido el /)
    ).toBeTruthy();
    expect(screen.getByText('La caja llegó abierta')).toBeTruthy();
    // C4: the units lost are not taken off again.
    expect(screen.getByText(fill(t.lossNote, { id: 3 }))).toBeTruthy();
    for (const step of Object.values(t.steps)) expect(button(step)).toBeNull();
  });

  it('reads in English', async () => {
    show([4], { locale: 'en' });
    expect(await screen.findByText('From Bodega to Norte')).toBeTruthy();
    expect(screen.getByText('YEK-1 · Backpack · 3 units')).toBeTruthy();
  });

  it('asks for one stage, one store and the page after a cursor', async () => {
    api.listTransfers.mockResolvedValue(page([transfer()], 'second'));
    show([4], { store: 4 });
    await card();
    press(account.cursorPager.next);
    await waitFor(() =>
      expect(api.listTransfers).toHaveBeenLastCalledWith({
        status: undefined,
        locationId: 4,
        cursor: 'second',
      })
    );
    api.listTransfers.mockResolvedValue(page([]));
    type(t.filterLabel, 'CANCELLED');
    expect(await screen.findByText(t.empty)).toBeTruthy();
    expect(api.listTransfers).toHaveBeenLastCalledWith({
      status: 'CANCELLED',
      locationId: 4,
      cursor: undefined,
    });
  });

  it.each([
    ['rate_limited', texts.errors.RATE_LIMITED],
    ['offline', texts.errors.NETWORK],
    ['timeout', texts.errors.NETWORK],
    ['PERMISSION_DENIED', texts.errors.INV_FORBIDDEN],
    ['LOCATION_ACCESS_FORBIDDEN', texts.errors.LOCATION_ACCESS_FORBIDDEN],
    ['invalid', texts.errors.GENERIC],
  ] as const)('says why it did not load: %s', async (reason, words) => {
    api.listTransfers.mockResolvedValue(no(reason));
    show([4]);
    expect(await screen.findByText(words)).toBeTruthy();
  });
});

describe('whose turn it is', () => {
  it.each([
    ['the origin sends or cancels', {}, [4], ['dispatch', 'cancel'], null],
    [
      'the destination waits, and may cancel',
      {},
      [7],
      ['cancel'],
      fill(t.waitOrigin, { store: 'Bodega' }),
    ],
    [
      'the origin waits for what it sent',
      SENT,
      [4],
      [],
      fill(t.waitDestination, { store: 'Norte' }),
    ],
    ['someone else at the destination receives', SENT, [7], ['receive'], null],
    [
      'whoever sent it does not receive it',
      { ...SENT, dispatchedByYou: true },
      [4, 7],
      [],
      t.fourEyes,
    ],
    ['a cancelled one is over', { status: 'CANCELLED' }, [4, 7], [], null],
  ] as const)('%s', async (_name, patch, worksIn, steps, waits) => {
    api.listTransfers.mockResolvedValue(page([transfer(patch)]));
    show([...worksIn]);
    await card();
    for (const name of ['dispatch', 'cancel', 'receive'] as const) {
      expect(button(t.steps[name]) !== null, name).toBe(
        (steps as readonly string[]).includes(name)
      );
    }
    if (waits !== null) expect(screen.getByText(waits)).toBeTruthy();
  });

  it('offers nothing to whoever only reads', async () => {
    show([4, 7], { canWrite: false });
    await card();
    expect(button(t.steps.dispatch)).toBeNull();
    expect(button(r.open)).toBeNull();
    expect(directory).not.toHaveBeenCalled();
  });
});

describe('sending and cancelling', () => {
  it.each(['dispatch', 'cancel'] as const)(
    '%s: asks first, says what it left and reads the list again',
    async (step) => {
      show([4]);
      await card();
      press(t.steps[step]);
      const names = { id: 3, from: 'Bodega', to: 'Norte' };
      expect(screen.getByText(fill(t.ask[step], names))).toBeTruthy();
      press(t.back);
      expect(api.stepTransfer).not.toHaveBeenCalled();
      press(t.steps[step]);
      api.stepTransfer.mockResolvedValue(ok(transfer()));
      press(t.confirm);
      expect(screen.getByText(fill(t.working, { id: 3 }))).toBeTruthy();
      const done = fill(t.done[step], names);
      expect(await screen.findByText(done)).toBeTruthy();
      expect(api.stepTransfer).toHaveBeenCalledWith(
        3,
        step,
        expect.any(String)
      );
      await waitFor(() => expect(api.listTransfers).toHaveBeenCalledTimes(2));
      press(texts.dismiss);
      expect(screen.queryByText(done)).toBeNull();
    }
  );

  it('explains that the origin does not have enough units', async () => {
    show([4]);
    await card();
    press(t.steps.dispatch);
    api.stepTransfer.mockResolvedValue(no('TRANSFER_STOCK_INSUFFICIENT'));
    press(t.confirm);
    expect(
      await screen.findByText(texts.errors.TRANSFER_STOCK_INSUFFICIENT)
    ).toBeTruthy();
    expect(button(t.confirm)).not.toBeNull();
  });
});

describe('receiving', () => {
  const title = fill(t.receive.title, { id: 3 });
  const units = (sku: string) => fill(t.receive.units, { sku });
  const submitButton = () => button(t.receive.submit) as HTMLButtonElement;

  async function openReceive() {
    api.listTransfers.mockResolvedValue(
      page([
        transfer({
          ...SENT,
          items: [
            item(),
            item({ productId: 2, sku: 'YEK-2', quantityRequested: 1 }),
          ],
        }),
      ])
    );
    show([7]);
    await card();
    press(t.steps.receive);
  }

  it('waits for every count, never more than was sent, and receives in full', async () => {
    await openReceive();
    expect(submitButton().disabled).toBe(true);
    type(units('YEK-1'), '4');
    type(units('YEK-2'), '1');
    expect(submitButton().disabled).toBe(true);
    type(units('YEK-1'), '3');
    expect(submitButton().disabled).toBe(false);
    expect(screen.queryByLabelText(t.receive.note)).toBeNull();
    api.receiveTransfer.mockResolvedValue(ok(transfer({ status: 'RECEIVED' })));
    sendForm(title);
    expect(
      await screen.findByText(fill(t.done.receive, { id: 3, to: 'Norte' }))
    ).toBeTruthy();
    expect(api.receiveTransfer).toHaveBeenCalledWith(
      3,
      {
        items: [
          { productId: 1, quantityReceived: 3 },
          { productId: 2, quantityReceived: 1 },
        ],
      },
      expect.any(String)
    );
  });

  it('asks why units are missing and says not to record shrinkage for them (C4)', async () => {
    await openReceive();
    type(units('YEK-1'), '2');
    type(units('YEK-2'), '0');
    expect(submitButton().disabled).toBe(true);
    expect(screen.getByText(fill(t.lossNote, { id: 3 }))).toBeTruthy();
    type(t.receive.note, 'ana@correo.com');
    expect(submitButton().disabled).toBe(true);
    type(t.receive.note, ' La caja llegó abierta ');
    expect(submitButton().disabled).toBe(false);
    api.receiveTransfer.mockResolvedValueOnce(no('TRANSFER_STATUS_CONFLICT'));
    sendForm(title);
    expect(
      await screen.findByText(texts.errors.TRANSFER_STATUS_CONFLICT)
    ).toBeTruthy();
    api.receiveTransfer.mockResolvedValue(
      ok(transfer({ status: 'DISCREPANCY' }))
    );
    sendForm(title);
    expect(
      await screen.findByText(fill(t.done.discrepancy, { id: 3 }))
    ).toBeTruthy();
    expect(api.receiveTransfer).toHaveBeenLastCalledWith(
      3,
      expect.objectContaining({ discrepancyNote: 'La caja llegó abierta' }),
      expect.any(String)
    );
  });
});

describe('asking for a transfer', () => {
  const open = async (worksIn: number[], locale?: Locale) => {
    show(worksIn, { locale });
    const words = getMessages(locale ?? 'es-MX').account.inventory.transfers;
    fireEvent.click(
      await screen.findByRole('button', { name: words.request.open })
    );
  };
  const offered = (label: string) =>
    within(screen.getByLabelText(label))
      .getAllByRole('option')
      .slice(1)
      .map((option) => option.textContent);
  const submitButton = () => button(r.submit) as HTMLButtonElement;
  const find = (words: string) => type(r.search.label, words);
  const units = fill(r.units, { sku: 'YEK-1' });

  it('needs two stores, and stays quiet when it could not ask for them', async () => {
    directory.mockResolvedValue(ok({ items: NAMES.slice(0, 1) }));
    show([4]);
    expect(await screen.findByText(t.needTwo)).toBeTruthy();
    cleanup();
    directory.mockResolvedValue({ ok: false, reason: 'offline' });
    show([4]);
    await card();
    expect(button(r.open)).toBeNull();
    expect(screen.queryByText(t.needTwo)).toBeNull();
  });

  it('lets a person of one store ask any other, and offers only pairs that are valid', async () => {
    await open([7]);
    expect(offered(r.from)).toEqual(['Bodega', 'Norte', 'Sur']);
    expect(screen.queryByLabelText(r.to)).toBeNull();
    // From a store that is not theirs, only to their own.
    type(r.from, '4');
    expect(offered(r.to)).toEqual(['Norte']);
    // From their own, to any other.
    type(r.from, '7');
    expect(offered(r.to)).toEqual(['Bodega', 'Sur']);
    type(r.from, '');
    expect(screen.queryByLabelText(r.to)).toBeNull();
    press(t.back);
    expect(button(r.open)).not.toBeNull();
  });

  it('asks the origin for the products typed, and says what it has only to whoever works there', async () => {
    await open([4]);
    type(r.from, '4');
    type(r.to, '7');
    find('moch');
    expect(
      await screen.findByText('YEK-1 · Mochila · disponibles: 7')
    ).toBeTruthy();
    expect(stock).toHaveBeenLastCalledWith({
      q: 'moch',
      lang: 'es-MX',
      locationId: 4,
    });
    cleanup();
    await open([7]);
    type(r.from, '4');
    type(r.to, '7');
    find('moch');
    expect(await screen.findByText('YEK-1 · Mochila')).toBeTruthy();
    expect(stock).toHaveBeenLastCalledWith(
      expect.objectContaining({ locationId: 7 })
    );
  });

  it('lists a family in one line and adds the size chosen; only who works at the origin reads what is left (FC 148 F4)', async () => {
    const boot = (productId: number, size: string) =>
      product({
        productId,
        sku: `BOTA-${size}`,
        nameEs: `Bota — ${size}`,
        stock: 0,
        reservedStock: 0,
        family: { id: 9, nameEs: 'Bota', nameEn: 'Boot' },
        values: [
          {
            axisId: 1,
            axisEs: 'Talla',
            axisEn: 'Size',
            valueId: productId,
            valueEs: size,
            valueEn: size,
            position: productId,
          },
        ],
      });
    stock.mockResolvedValue(page([boot(2, '26'), boot(3, '27')]));
    for (const [mine, name] of [
      [4, `27 ${texts.variants.soldOut}`],
      [7, '27'],
    ] as const) {
      cleanup();
      await open([mine]);
      type(r.from, '4');
      type(r.to, '7');
      find('bota');
      fireEvent.click(await screen.findByRole('radio', { name }));
      press(`${r.add}: BOTA-27`);
      expect(
        screen.getByLabelText(fill(r.units, { sku: 'BOTA-27' }))
      ).toBeTruthy();
    }
  });

  it('says when nothing matches or the search fails, and ignores a late answer', async () => {
    await open([4]);
    type(r.from, '4');
    type(r.to, '7');
    stock.mockResolvedValueOnce(page([]));
    find('nada');
    expect(await screen.findByText(r.search.noMatches)).toBeTruthy();
    stock.mockResolvedValueOnce({ ok: false, reason: 'rate_limited' });
    find('otra');
    expect(await screen.findByText(texts.errors.RATE_LIMITED)).toBeTruthy();
    let late: (value: Awaited<ReturnType<typeof listStock>>) => void = vi.fn();
    stock.mockReturnValueOnce(
      new Promise((resolve) => {
        late = resolve;
      })
    );
    find('tarde');
    await waitFor(() =>
      expect(stock).toHaveBeenLastCalledWith(
        expect.objectContaining({ q: 'tarde' })
      )
    );
    press(t.back);
    await act(async () => late(page([product()])));
    expect(screen.queryByText(/YEK-1 · Mochila · disponibles/)).toBeNull();
  });

  it('asks for the units of each product once, and says who has to send them', async () => {
    await open([4]);
    expect(screen.getByText(r.noLines)).toBeTruthy();
    type(r.from, '4');
    type(r.to, '7');
    stock.mockResolvedValue(
      page([product(), product({ productId: 2, sku: 'YEK-2' })])
    );
    find('moch');
    const add = await screen.findByRole('button', { name: `${r.add}: YEK-1` });
    fireEvent.click(add);
    fireEvent.click(add);
    press(`${r.add}: YEK-2`);
    expect(screen.getAllByLabelText(units)).toHaveLength(1);
    type(r.reason, ' Surtir la tienda ');
    type(units, '0');
    expect(submitButton().disabled).toBe(true);
    type(units, '5');
    // The other product still has no units.
    expect(submitButton().disabled).toBe(true);
    press(`${r.remove}: YEK-2`);
    expect(submitButton().disabled).toBe(false);
    api.requestTransfer.mockResolvedValueOnce(no('TRANSFER_LOCATION_INACTIVE'));
    sendForm(r.title);
    expect(
      await screen.findByText(texts.errors.TRANSFER_LOCATION_INACTIVE)
    ).toBeTruthy();
    api.requestTransfer.mockResolvedValue(ok(transfer({ id: 12 })));
    sendForm(r.title);
    expect(
      await screen.findByText(fill(r.done, { id: 12, from: 'Bodega' }))
    ).toBeTruthy();
    expect(api.requestTransfer).toHaveBeenLastCalledWith(
      {
        fromLocationId: 4,
        toLocationId: 7,
        reason: 'Surtir la tienda',
        items: [{ productId: 1, quantity: 5 }],
      },
      expect.any(String)
    );
    expect(button(r.open)).not.toBeNull();
  });

  it('forgets the directory of a panel already closed', async () => {
    let late: (
      value: Awaited<ReturnType<typeof listLocationDirectory>>
    ) => void = vi.fn();
    directory.mockReturnValue(
      new Promise((resolve) => {
        late = resolve;
      })
    );
    const { unmount } = show([4]);
    unmount();
    await act(async () => late(ok({ items: NAMES })));
    expect(button(r.open)).toBeNull();
  });
});
