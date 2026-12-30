// @vitest-environment jsdom
/**
 * FC 145 evidence of «Devolución de mostrador» (T2.2): the order is looked up by its number, nobody
 * types a SKU, the notices come before anything is sent, a terminal sale is only whole (T1.4) and a
 * request that waits in another store is received here (T1.5).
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
import { getMessages, type Locale } from '@/app/i18n';
import type { CounterReturnOrder } from '@/lib/account/returnTypes';
import {
  readCounterReturnOrder,
  requestCounterReturn,
} from '@/lib/api/returnsClient';
import { fill } from '@/lib/catalog/format';
import { CounterReturn } from './CounterReturn';

vi.mock('@/lib/api/returnsClient', () => ({
  readCounterReturnOrder: vi.fn(),
  requestCounterReturn: vi.fn(),
}));

const api = {
  read: vi.mocked(readCounterReturnOrder),
  send: vi.mocked(requestCounterReturn),
};
const t = getMessages('es-MX').account.returns;
const PICKER = getMessages('es-MX').account.locations.picker;
const NUMBER = 'YEK-2026-AAAA0001';

const line = (
  overrides: Partial<CounterReturnOrder['lines'][number]> = {}
): CounterReturnOrder['lines'][number] => ({
  sku: 'PACK',
  nameEs: 'Mochila',
  nameEn: 'Backpack',
  quantity: 3,
  returnedQuantity: 0,
  remainingQuantity: 3,
  allowsReturn: true,
  unitPriceMxnCents: 116000,
  ...overrides,
});
const LAMP = line({
  sku: 'LAMP',
  nameEs: 'Lámpara',
  nameEn: 'Lamp',
  quantity: 1,
  remainingQuantity: 1,
});
const HELMET = line({
  sku: 'HELMET',
  nameEs: 'Casco',
  nameEn: 'Helmet',
  quantity: 1,
  remainingQuantity: 1,
  allowsReturn: false,
});

const found = (
  overrides: Partial<CounterReturnOrder> = {}
): CounterReturnOrder => ({
  orderNumber: NUMBER,
  channel: 'pos',
  delivered: true,
  deliveredAt: '2026-12-29T18:00:00.000Z',
  withinWindow: true,
  withinRevocation: true,
  fullOrderOnly: false,
  expectedRefundMethod: 'CASH',
  orderLocationId: 4,
  lines: [line(), LAMP],
  openRequests: [],
  ...overrides,
});

const store = (id: number, name: string) => ({
  id,
  code: name.toUpperCase(),
  name,
  isWebFulfillment: id === 4,
  isActive: true,
});
const BODEGA = store(4, 'Bodega');
const NORTE = store(7, 'Norte');
const ok = (data: unknown) => ({ ok: true as const, data }) as never;
const no = (reason: string) => ({ ok: false as const, reason }) as never;
const click = (name: string) =>
  fireEvent.click(screen.getByRole('button', { name }));
const choose = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const mark = (name: string) => fireEvent.click(screen.getByLabelText(name));
const box = (name: string) => screen.getByLabelText<HTMLInputElement>(name);

const created = vi.fn();

/** The form open, with the stores the session reaches. */
function open(stores: (typeof BODEGA)[] = [], locale: Locale = 'es-MX') {
  render(
    <CounterReturn
      texts={getMessages(locale).account.returns}
      storeTexts={PICKER}
      locale={locale}
      stores={stores}
      names={new Map([[4, 'Bodega']])}
      onCreated={created}
    />
  );
  click(getMessages(locale).account.returns.counterTitle);
}

/** Looks up an order that the API answers with. */
async function lookUp(order: CounterReturnOrder, typed = NUMBER) {
  api.read.mockResolvedValueOnce(ok(order));
  choose(t.counterOrder, typed);
  click(t.counterFind);
  // The title says to choose only when there is something to choose.
  await waitFor(() =>
    expect(document.activeElement?.textContent).toMatch(
      new RegExp(`^Pedido ${NUMBER}`)
    )
  );
}

beforeEach(() => {
  api.read.mockReset();
  api.send.mockReset();
  created.mockReset();
});
afterEach(cleanup);

describe('looking the order up (FC 145 T1.1)', () => {
  it('asks for a whole number before asking the API, and accepts it in small letters', async () => {
    open();
    choose(t.counterOrder, 'YEK-1');
    click(t.counterFind);
    expect(screen.getByText(t.counterBadNumber)).toBeTruthy();
    expect(api.read).not.toHaveBeenCalled();
    await lookUp(found(), ' yek-2026-aaaa0001 ');
    expect(api.read).toHaveBeenCalledWith(NUMBER);
    expect(screen.queryByText(t.counterBadNumber)).toBeNull();
  });

  it('says that no order has that number, and anything else in general words', async () => {
    open();
    choose(t.counterOrder, NUMBER);
    api.read.mockResolvedValueOnce(no('ORDER_NOT_FOUND'));
    click(t.counterFind);
    expect(await screen.findByText(t.errors.ORDER_NOT_FOUND)).toBeTruthy();
    api.read.mockResolvedValueOnce(no('DATA_DOMAIN_FORBIDDEN'));
    click(t.counterFind);
    expect(await screen.findByText(t.errors.unknown)).toBeTruthy();
    click(t.dismiss);
    expect(screen.queryByText(t.errors.unknown)).toBeNull();
  });

  it('shows each product with its name, its SKU and what is left, in the language of the page', async () => {
    open();
    await lookUp(
      found({ lines: [line({ remainingQuantity: 2, returnedQuantity: 1 })] })
    );
    expect(screen.getByLabelText('Mochila')).toBeTruthy();
    expect(screen.getByText('Clave: PACK')).toBeTruthy();
    expect(
      screen.getByText(fill(t.counterLeft, { bought: 3, left: 2 }))
    ).toBeTruthy();
    cleanup();
    open([], 'en');
    const en = getMessages('en').account.returns;
    api.read.mockResolvedValueOnce(ok(found()));
    choose(en.counterOrder, NUMBER);
    click(en.counterFind);
    expect(await screen.findByLabelText('Backpack')).toBeTruthy();
    expect(screen.getByText('SKU: PACK')).toBeTruthy();
  });

  it('goes back to look for another order, and closes with Cancel', async () => {
    open();
    await lookUp(found());
    click(t.counterAnother);
    expect(box(t.counterOrder).value).toBe('');
    click(t.cancel);
    expect(screen.queryByRole('region', { name: t.counterTitle })).toBeNull();
  });
});

describe('choosing what comes back (FC 145 T1.2)', () => {
  it('sends the units marked and the reason, then starts again and tells the board', async () => {
    open([NORTE]);
    await lookUp(found());
    click(t.counterSubmit);
    expect(screen.getByText(t.counterInvalid)).toBeTruthy();
    choose(t.reasonLabel, 'DEFECT');
    click(t.counterSubmit);
    expect(api.send).not.toHaveBeenCalled();
    mark('Mochila');
    mark('Lámpara');
    mark('Lámpara');
    choose(fill(t.counterUnits, { name: 'Mochila' }), '2');
    api.send.mockResolvedValueOnce(no('WINDOW_EXPIRED_REJECT'));
    click(t.counterSubmit);
    expect(
      await screen.findByText(t.errors.WINDOW_EXPIRED_REJECT)
    ).toBeTruthy();
    api.send.mockResolvedValueOnce(ok({}));
    click(t.counterSubmit);
    expect(
      await screen.findByText(fill(t.counterDone, { number: NUMBER }))
    ).toBeTruthy();
    expect(api.send).toHaveBeenLastCalledWith({
      orderNumber: NUMBER,
      items: [{ sku: 'PACK', quantity: 2 }],
      reason: 'DEFECT',
      locationId: 7,
    });
    expect(created).toHaveBeenCalledTimes(1);
    expect(box(t.counterOrder).value).toBe('');
  });

  it('asks for the store that receives when there are several', async () => {
    open([BODEGA, NORTE]);
    await lookUp(found());
    choose(t.reasonLabel, 'DEFECT');
    mark('Mochila');
    click(t.counterSubmit);
    expect(screen.getByText(t.receivingRequired)).toBeTruthy();
    expect(api.send).not.toHaveBeenCalled();
    choose(t.receivingStore, '7');
    api.send.mockResolvedValueOnce(ok({}));
    click(t.counterSubmit);
    await waitFor(() =>
      expect(api.send).toHaveBeenCalledWith(
        expect.objectContaining({ locationId: 7 })
      )
    );
  });

  it('takes a final sale of the counter only for a defect or a wrong product (FC 142)', async () => {
    open();
    await lookUp(found({ lines: [HELMET, line()] }));
    expect(screen.getByText(t.counterFinal)).toBeTruthy();
    expect(box('Casco').disabled).toBe(true);
    choose(t.reasonLabel, 'NOT_AS_DESCRIBED');
    mark('Casco');
    expect(box('Casco').checked).toBe(true);
    // Another reason takes it out again, and it is not sent.
    choose(t.reasonLabel, 'CHANGED_MIND');
    expect(box('Casco').checked).toBe(false);
    expect(box('Casco').disabled).toBe(true);
    mark('Mochila');
    api.send.mockResolvedValueOnce(ok({}));
    click(t.counterSubmit);
    await waitFor(() =>
      expect(api.send).toHaveBeenCalledWith({
        orderNumber: NUMBER,
        items: [{ sku: 'PACK', quantity: 1 }],
        reason: 'CHANGED_MIND',
      })
    );
  });

  it('lets a final sale bought online be revoked inside its five business days', async () => {
    open();
    await lookUp(found({ channel: 'online', lines: [HELMET] }));
    expect(screen.getByText(t.counterFinalOnline)).toBeTruthy();
    choose(t.reasonLabel, 'CHANGED_MIND');
    expect(box('Casco').disabled).toBe(false);
  });

  it.each([
    [
      'not delivered',
      { delivered: false },
      t.errors.ORDER_NOT_DELIVERED_REJECT,
    ],
    ['window over', { withinWindow: false }, t.errors.WINDOW_EXPIRED_REJECT],
    [
      'nothing left',
      { lines: [line({ returnedQuantity: 3, remainingQuantity: 0 })] },
      t.counterNothingLeft,
    ],
  ])(
    'says before anything is sent why it cannot: %s',
    async (_, given, text) => {
      open();
      await lookUp(found(given));
      expect(screen.getByText(text)).toBeTruthy();
      expect(
        screen.queryByRole('button', { name: t.counterSubmit })
      ).toBeNull();
    }
  );

  it('does not offer a line with nothing left beside one that has', async () => {
    open();
    await lookUp(
      found({
        lines: [line(), { ...LAMP, returnedQuantity: 1, remainingQuantity: 0 }],
      })
    );
    expect(box('Lámpara').disabled).toBe(true);
    expect(box('Mochila').disabled).toBe(false);
  });
});

describe('a terminal sale (FC 145 T1.4)', () => {
  it('is marked whole and cannot be reduced', async () => {
    open();
    await lookUp(found({ fullOrderOnly: true }));
    expect(screen.getByText(t.counterWholeNote)).toBeTruthy();
    expect([box('Mochila'), box('Lámpara')]).toMatchObject([
      { checked: true, disabled: true },
      { checked: true, disabled: true },
    ]);
    expect(
      screen.queryByLabelText(fill(t.counterUnits, { name: 'Mochila' }))
    ).toBeNull();
    choose(t.reasonLabel, 'DEFECT');
    api.send.mockResolvedValueOnce(ok({}));
    click(t.counterSubmit);
    await waitFor(() =>
      expect(api.send).toHaveBeenCalledWith({
        orderNumber: NUMBER,
        items: [
          { sku: 'PACK', quantity: 3 },
          { sku: 'LAMP', quantity: 1 },
        ],
        reason: 'DEFECT',
      })
    );
  });

  it('is not sent in part when a final sale of it may not come back for that reason', async () => {
    open();
    await lookUp(found({ fullOrderOnly: true, lines: [line(), HELMET] }));
    choose(t.reasonLabel, 'CHANGED_MIND');
    click(t.counterSubmit);
    expect(
      screen.getByText(t.errors.PRODUCT_NON_RETURNABLE_REJECT)
    ).toBeTruthy();
    expect(api.send).not.toHaveBeenCalled();
  });

  it('with a piece already given back or asked for, takes no other return', async () => {
    open();
    await lookUp(
      found({
        fullOrderOnly: true,
        lines: [line({ returnedQuantity: 1, remainingQuantity: 2 }), LAMP],
      })
    );
    expect(screen.getByText(t.counterTerminalTaken)).toBeTruthy();
    expect(screen.queryByRole('button', { name: t.counterSubmit })).toBeNull();
  });
});

describe('a request already made (FC 145 T1.5)', () => {
  const waiting = (locationId: number, terminal = false) =>
    found({
      fullOrderOnly: terminal,
      lines: [line({ returnedQuantity: 3, remainingQuantity: 0 })],
      openRequests: [
        {
          id: 9,
          locationId,
          reason: 'NOT_AS_DESCRIBED',
          items: [{ sku: 'PACK', quantity: 3 }],
        },
      ],
    });
  const words = (text: string, name = 'Bodega') =>
    fill(text, { store: name, items: '3 × PACK' });

  it.each([false, true])(
    'moves here the one that waits in another store, with its own units and reason (terminal: %s)',
    async (terminal) => {
      open([NORTE]);
      await lookUp(waiting(4, terminal));
      const list = screen.getByRole('list', { name: t.counterOpenTitle });
      expect(
        within(list).getByText(words(t.counterOpenElsewhere))
      ).toBeTruthy();
      api.send.mockResolvedValueOnce(ok({}));
      click(t.counterReceiveHere);
      expect(
        await screen.findByText(fill(t.counterMoved, { number: NUMBER }))
      ).toBeTruthy();
      expect(api.send).toHaveBeenCalledWith({
        orderNumber: NUMBER,
        items: [{ sku: 'PACK', quantity: 3 }],
        reason: 'NOT_AS_DESCRIBED',
        locationId: 7,
      });
      expect(created).toHaveBeenCalledTimes(1);
    }
  );

  it('does not name a store the directory leaves out', async () => {
    open([NORTE]);
    await lookUp(waiting(12));
    expect(
      screen.getByText(words(t.counterOpenElsewhere, t.otherStore))
    ).toBeTruthy();
  });

  it('only says that it exists when it already waits in this store', async () => {
    open([NORTE]);
    await lookUp(waiting(7));
    expect(screen.getByText(words(t.counterOpenHere))).toBeTruthy();
    expect(screen.getByText(fill(t.order, { number: NUMBER }))).toBeTruthy();
    expect(screen.queryByText(t.counterNothingLeft)).toBeNull();
    expect(
      screen.queryByRole('button', { name: t.counterReceiveHere })
    ).toBeNull();
  });

  it('keeps saying why the window is over beside an open request', async () => {
    open([NORTE]);
    await lookUp({ ...waiting(7), withinWindow: false });
    expect(screen.getByText(t.errors.WINDOW_EXPIRED_REJECT)).toBeTruthy();
  });

  it('asks which store receives before offering it, and offers nothing while the stores are unknown', async () => {
    open([BODEGA, NORTE]);
    await lookUp(waiting(4));
    expect(screen.getByText(words(t.counterOpenChoose))).toBeTruthy();
    choose(t.receivingStore, '7');
    expect(
      screen.getByRole('button', { name: t.counterReceiveHere })
    ).toBeTruthy();
    cleanup();
    open();
    await lookUp(waiting(4));
    expect(screen.getByText(words(t.counterOpenUnknown))).toBeTruthy();
    expect(
      screen.queryByRole('button', { name: t.counterReceiveHere })
    ).toBeNull();
  });
});
