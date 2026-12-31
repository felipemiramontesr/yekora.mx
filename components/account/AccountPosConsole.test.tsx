// @vitest-environment jsdom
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
import {
  closeTill,
  listCounterProducts,
  moveTillCash,
  openTill,
  readReceipt,
  readShift,
  sell,
} from '@/lib/api/posClient';
import { listLocations } from '@/lib/api/locationsClient';
import { readStoreStatus } from '@/lib/maintenance/status';
import { AccountPosConsole } from './AccountPosConsole';

vi.mock('@/lib/maintenance/status', () => ({ readStoreStatus: vi.fn() }));
const status = vi.mocked(readStoreStatus);
const STORE_OPEN = { active: false, endsAt: null, message: { es: '', en: '' } };

vi.mock('@/lib/api/locationsClient', () => ({ listLocations: vi.fn() }));
vi.mock('@/lib/api/posClient', () => ({
  readShift: vi.fn(),
  openTill: vi.fn(),
  moveTillCash: vi.fn(),
  closeTill: vi.fn(),
  listCounterProducts: vi.fn(),
  sell: vi.fn(),
  readReceipt: vi.fn(),
}));

const api = {
  shift: vi.mocked(readShift),
  open: vi.mocked(openTill),
  move: vi.mocked(moveTillCash),
  close: vi.mocked(closeTill),
  products: vi.mocked(listCounterProducts),
  sell: vi.mocked(sell),
  receipt: vi.mocked(readReceipt),
};

const t = getMessages('es-MX').account.pos;
const SHIFT = {
  id: 4,
  cashierUserId: 'u',
  openedAt: '2026-11-27T18:00:00.000Z',
  openingCashMxnCents: 50000,
};
const PACK = {
  sku: 'PACK',
  nameEs: 'Mochila',
  nameEn: 'Backpack',
  priceMxnCents: 116000,
  available: 3,
};
const NONE = { ...PACK, sku: 'EMPTY', available: 0 };
const ok = <T,>(data: T) => ({ ok: true as const, data });
const no = (reason: string) => ({ ok: false as const, reason }) as never;

/** The session works in stores with these ids and names. */
const worksIn = (...names: [number, string][]) =>
  vi.mocked(listLocations).mockResolvedValue({
    ok: true,
    data: {
      items: names.map(([id, name]) => ({
        id,
        code: name.toUpperCase(),
        name,
        isWebFulfillment: false,
        isActive: true,
      })),
    },
  });

/** The permissions of whoever opens the screen: both unless a test says so. */
const BOTH = { canSell: true, canShift: true };
const show = (locale: Locale = 'es-MX', can = BOTH) =>
  render(
    <AccountPosConsole
      texts={getMessages(locale).account.pos}
      storeTexts={getMessages(locale).account.locations.picker}
      locale={locale}
      {...can}
    />
  );
const field = (label: string | RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const submit = (name: string) =>
  fireEvent.submit(screen.getByRole('form', { name }));

async function openShiftScreen(can = BOTH, pendingCashReturnsCount?: number) {
  api.shift.mockResolvedValue(ok({ shift: SHIFT, pendingCashReturnsCount }));
  show('es-MX', can);
  await screen.findByText(/^Caja abierta · desde /);
}

const tab = (name: string) => screen.getByRole('tab', { name });
const goTo = (name: string) => fireEvent.click(tab(name));
const value = (label: string) =>
  (screen.getByLabelText(label) as HTMLInputElement).value;

/** A promise the test settles when it wants: a request on its way. */
function held<T>() {
  const waiting: ((value: T) => void)[] = [];
  const promise = new Promise<T>((resolve) => {
    waiting.push(resolve);
  });
  return {
    promise,
    settle: (answer: T) => waiting.forEach((resolve) => resolve(answer)),
  };
}

const SOLD = ok({
  orderNumber: 'YEK-2026-AAAA0001',
  method: 'POS_CASH' as const,
  totalMxnCents: 116000,
  changeMxnCents: 0,
});

async function addToCart() {
  api.products.mockResolvedValue(ok({ items: [PACK, NONE] }));
  submit(t.searchTitle);
  fireEvent.click(
    await screen.findByRole('button', { name: `${t.add}: PACK` })
  );
}

beforeEach(() => {
  for (const mock of Object.values(api)) mock.mockReset();
  status.mockReset();
  status.mockResolvedValue(STORE_OPEN);
  worksIn();
});
afterEach(cleanup);

/** Closes the notice that says `text` with its own button, and checks it is gone. */
function dismiss(text: string) {
  const notice = screen.getByText(text).closest('[data-notice]') as HTMLElement;
  fireEvent.click(within(notice).getByRole('button', { name: t.dismiss }));
  expect(screen.queryByText(text)).toBeNull();
}

describe('the till of a store (FC 131)', () => {
  const picker = getMessages('es-MX').account.locations.picker;

  it('asks in which store before it shows a till, and names it in every request', async () => {
    worksIn([4, 'Bodega'], [7, 'Norte']);
    api.shift.mockResolvedValue(ok({ shift: null }));
    show();
    expect(await screen.findByText(t.chooseStore)).toBeTruthy();
    expect(api.shift).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText(picker.label), {
      target: { value: '7' },
    });
    await screen.findByRole('form', { name: t.openTitle });
    expect(api.shift).toHaveBeenLastCalledWith(7);
    field(t.openingCash, '500');
    api.open.mockResolvedValue(ok(SHIFT));
    submit(t.openTitle);
    await screen.findByText(/Caja abierta/);
    expect(api.open).toHaveBeenLastCalledWith({
      openingCashMxnCents: 50000,
      locationId: 7,
    });
    await addToCart();
    expect(api.products).toHaveBeenLastCalledWith('', 7);
    field(t.tendered, '1160');
    api.sell.mockResolvedValue(
      ok({
        orderNumber: 'YEK-2026-AAAA0001',
        method: 'POS_CASH',
        totalMxnCents: 116000,
        changeMxnCents: 0,
      })
    );
    submit(t.chargeTitle);
    await screen.findByText(/YEK-2026-AAAA0001 quedó registrada/);
    expect(api.sell).toHaveBeenLastCalledWith(
      expect.objectContaining({ locationId: 7 })
    );
  });

  it('starts over with the till of the other store, and with none when no store is chosen', async () => {
    worksIn([4, 'Bodega'], [7, 'Norte']);
    api.shift.mockResolvedValueOnce(ok({ shift: SHIFT }));
    show();
    const choice = await screen.findByLabelText(picker.label);
    fireEvent.change(choice, { target: { value: '4' } });
    await screen.findByText(/Caja abierta/);
    await addToCart();
    api.shift.mockResolvedValue(ok({ shift: null }));
    fireEvent.change(choice, { target: { value: '7' } });
    await screen.findByRole('form', { name: t.openTitle });
    expect(screen.queryByRole('form', { name: t.chargeTitle })).toBeNull();
    fireEvent.change(choice, { target: { value: '' } });
    expect(screen.getByText(t.chooseStore)).toBeTruthy();
    expect(screen.queryByRole('form', { name: t.openTitle })).toBeNull();
  });

  it('opens the only store without asking', async () => {
    worksIn([4, 'Bodega']);
    api.shift.mockResolvedValue(ok({ shift: null }));
    show();
    await screen.findByRole('form', { name: t.openTitle });
    expect(api.shift).toHaveBeenLastCalledWith(4);
    expect(
      screen.getByText(picker.only.replace('{name}', 'Bodega'))
    ).toBeTruthy();
  });
});

describe('the point of sale screen (FC 076 F4)', () => {
  it('opens the till when it is closed, refusing a bad amount and naming a refusal', async () => {
    api.shift.mockResolvedValue(ok({ shift: null }));
    show();
    await screen.findByRole('form', { name: t.openTitle });
    field(t.openingCash, 'abc');
    submit(t.openTitle);
    expect(screen.getByText(t.invalidAmount)).toBeTruthy();
    dismiss(t.invalidAmount);
    field(t.openingCash, '500');
    api.open.mockResolvedValueOnce(no('POS_SHIFT_ALREADY_OPEN'));
    submit(t.openTitle);
    expect(
      await screen.findByText(t.errors.POS_SHIFT_ALREADY_OPEN)
    ).toBeTruthy();
    api.open.mockResolvedValue(ok(SHIFT));
    submit(t.openTitle);
    expect(await screen.findByText(/Caja abierta/)).toBeTruthy();
    expect(api.open).toHaveBeenLastCalledWith({ openingCashMxnCents: 50000 });
    const opened = 'Listo. El turno quedó abierto con $500.00 MXN en caja.';
    expect(screen.getByText(opened)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: t.dismiss }));
    expect(screen.queryByText(opened)).toBeNull();
  });

  it('says why the till cannot be read, in a generic way for an unknown reason', async () => {
    api.shift.mockResolvedValue(no('SOMETHING'));
    show();
    expect(await screen.findByText(t.errors.unknown)).toBeTruthy();
  });

  it('sells for cash: search, add twice, remove, change, e-mail, receipt and print', async () => {
    await openShiftScreen();
    await addToCart();
    fireEvent.click(screen.getByRole('button', { name: `${t.add}: PACK` }));
    expect(screen.getByText(/2 × Mochila/)).toBeTruthy();
    expect(
      (
        screen.getByRole('button', {
          name: `${t.add}: EMPTY`,
        }) as HTMLButtonElement
      ).disabled
    ).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: `${t.remove}: PACK` }));
    expect(screen.queryByRole('form', { name: t.chargeTitle })).toBeNull();
    await addToCart();
    field(t.tendered, '1200');
    expect(screen.getByText(/Cambio: \$40\.00 MXN/)).toBeTruthy();
    field(t.email, 'ana@example.test');
    api.sell.mockResolvedValue(
      ok({
        orderNumber: 'YEK-2026-AAAA0001',
        method: 'POS_CASH' as const,
        totalMxnCents: 116000,
        changeMxnCents: 4000,
      })
    );
    submit(t.chargeTitle);
    expect(
      await screen.findByText(/La venta YEK-2026-AAAA0001 quedó registrada/)
    ).toBeTruthy();
    expect(api.sell).toHaveBeenCalledWith({
      items: [{ sku: 'PACK', quantity: 1 }],
      payment: { method: 'POS_CASH', tenderedMxnCents: 120000 },
      customerEmail: 'ana@example.test',
    });
    api.receipt.mockResolvedValueOnce(no('offline'));
    fireEvent.click(screen.getByRole('button', { name: t.showReceipt }));
    expect(await screen.findByText(t.errors.offline)).toBeTruthy();
    dismiss(t.errors.offline);
    api.receipt.mockResolvedValue(
      ok({
        orderNumber: 'YEK-2026-AAAA0001',
        widthMm: 80 as const,
        lines: ['YEKORA', 'TOTAL $1160.00'],
      })
    );
    fireEvent.click(screen.getByRole('button', { name: t.showReceipt }));
    expect(await screen.findByText(/TOTAL \$1160\.00/)).toBeTruthy();
    const print = vi.fn();
    vi.stubGlobal('print', print);
    fireEvent.click(screen.getByRole('button', { name: t.print }));
    expect(print).toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it('sells on the terminal with only the voucher data, and keeps the cart on a refusal', async () => {
    await openShiftScreen();
    await addToCart();
    field(t.method, 'POS_CARD_MANUAL');
    expect(
      screen.getByText(/Cobra \$1,160\.00 MXN en la terminal Banorte/)
    ).toBeTruthy();
    field(t.authCode, ' A1B2 ');
    field(t.lastFour, '4242');
    field(t.brand, 'Visa');
    field(t.folio, 'F-1');
    api.sell.mockResolvedValue(no('INVALID_VOUCHER_DATA_REJECT'));
    submit(t.chargeTitle);
    expect(
      await screen.findByText(t.errors.INVALID_VOUCHER_DATA_REJECT)
    ).toBeTruthy();
    dismiss(t.errors.INVALID_VOUCHER_DATA_REJECT);
    expect(screen.getByRole('form', { name: t.chargeTitle })).toBeTruthy();
    expect(api.sell).toHaveBeenCalledWith({
      items: [{ sku: 'PACK', quantity: 1 }],
      payment: {
        method: 'POS_CARD_MANUAL',
        confirmedAmountMxnCents: 116000,
        terminalAuthCode: 'A1B2',
        cardLastFour: '4242',
        cardBrand: 'Visa',
        voucherFolio: 'F-1',
      },
    });
  });

  it('warns before mixing a final sale with the rest on a terminal charge (FC 126 O2)', async () => {
    await openShiftScreen();
    const FINAL = { ...PACK, sku: 'FINAL', allowsReturn: false };
    api.products.mockResolvedValue(ok({ items: [PACK, FINAL] }));
    submit(t.searchTitle);
    fireEvent.click(
      await screen.findByRole('button', { name: `${t.add}: FINAL` })
    );
    field(t.method, 'POS_CARD_MANUAL');
    // A final sale alone blocks nothing else.
    expect(screen.queryByText(t.mixedFinalSale)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: `${t.add}: PACK` }));
    expect(screen.getByText(t.mixedFinalSale)).toBeTruthy();
    // Cash is refunded by product, so there is nothing to warn about.
    field(t.method, 'POS_CASH');
    expect(screen.queryByText(t.mixedFinalSale)).toBeNull();
  });

  it('sends 0 as the cash when nothing was typed, and says why a search failed', async () => {
    await openShiftScreen();
    await addToCart();
    api.sell.mockResolvedValue(no('INSUFFICIENT_TENDERED_REJECT'));
    submit(t.chargeTitle);
    await screen.findByText(t.errors.INSUFFICIENT_TENDERED_REJECT);
    expect(api.sell.mock.calls[0][0].payment).toEqual({
      method: 'POS_CASH',
      tenderedMxnCents: 0,
    });
    api.products.mockResolvedValue(no('offline'));
    field(t.search, 'moch');
    submit(t.searchTitle);
    expect(await screen.findByText(t.errors.offline)).toBeTruthy();
    expect(api.products).toHaveBeenLastCalledWith('moch', undefined);
  });

  it('records a movement of cash, after checking amount and reason', async () => {
    await openShiftScreen();
    goTo(t.tabs.cash);
    submit(t.movementsTitle);
    expect(screen.getByText(t.invalidMovement)).toBeTruthy();
    dismiss(t.invalidMovement);
    field(t.movementType, 'IN');
    field(t.movementAmount, '200');
    field(t.movementReason, 'Cambio');
    api.move.mockResolvedValueOnce(no('INSUFFICIENT_DRAWER_CASH_REJECT'));
    submit(t.movementsTitle);
    expect(
      await screen.findByText(t.errors.INSUFFICIENT_DRAWER_CASH_REJECT)
    ).toBeTruthy();
    api.move.mockResolvedValue(
      ok({ id: 1, shiftId: 4, type: 'IN' as const, amountMxnCents: 20000 })
    );
    submit(t.movementsTitle);
    expect(
      await screen.findByText(
        'Listo. Quedó registrado el movimiento «Entrada» de $200.00 MXN: Cambio.'
      )
    ).toBeTruthy();
    field(t.movementType, 'OUT');
    field(t.movementAmount, '50');
    field(t.movementReason, 'Pago de garrafón');
    submit(t.movementsTitle);
    expect(
      await screen.findByText(
        'Listo. Quedó registrado el movimiento «Retiro» de $50.00 MXN: Pago de garrafón.'
      )
    ).toBeTruthy();
    expect(api.move).toHaveBeenNthCalledWith(2, {
      shiftId: 4,
      type: 'IN',
      amountMxnCents: 20000,
      reason: 'Cambio',
    });
  });

  it('closes with a blind count, with the notes when there are any', async () => {
    await openShiftScreen();
    goTo(t.tabs.close);
    const form = screen.getByRole('form', { name: t.closeTitle });
    expect(form.textContent).not.toMatch(/esperad|expected/i);
    submit(t.closeTitle);
    expect(within(form).getByText(t.invalidAmount)).toBeTruthy();
    field(t.counted, '490');
    api.close.mockResolvedValueOnce(no('MISSING_DIFF_JUSTIFICATION_REJECT'));
    submit(t.closeTitle);
    expect(
      await screen.findByText(t.errors.MISSING_DIFF_JUSTIFICATION_REJECT)
    ).toBeTruthy();
    dismiss(t.errors.MISSING_DIFF_JUSTIFICATION_REJECT);
    expect(api.close).toHaveBeenLastCalledWith(4, {
      countedCashMxnCents: 49000,
    });
    field(t.notes, 'faltó cambio en caja');
    api.close.mockResolvedValue(
      ok({
        id: 4,
        expectedCashMxnCents: 50000,
        countedCashMxnCents: 49000,
        differenceMxnCents: -1000,
      })
    );
    submit(t.closeTitle);
    expect(await screen.findByText(/El turno quedó cerrado/)).toBeTruthy();
    expect(screen.getByRole('form', { name: t.openTitle })).toBeTruthy();
    await waitFor(() =>
      expect(api.close).toHaveBeenLastCalledWith(4, {
        countedCashMxnCents: 49000,
        notes: 'faltó cambio en caja',
      })
    );
  });

  it('adds another unit to the product chosen again, leaving the other lines alone', async () => {
    await openShiftScreen();
    api.products.mockResolvedValue(
      ok({ items: [PACK, { ...PACK, sku: 'ROPE', nameEs: 'Cuerda' }] })
    );
    submit(t.searchTitle);
    const add = async (sku: string) =>
      fireEvent.click(
        await screen.findByRole('button', { name: `${t.add}: ${sku}` })
      );
    await add('PACK');
    await add('ROPE');
    await add('PACK');
    expect(screen.getByText(/2 × Mochila/)).toBeTruthy();
    expect(screen.getByText(/1 × Cuerda/)).toBeTruthy();
  });

  it('speaks English with the English name of the product', async () => {
    const en = getMessages('en').account.pos;
    api.shift.mockResolvedValue(ok({ shift: SHIFT }));
    show('en');
    await screen.findByText(/Till open/);
    api.products.mockResolvedValue(ok({ items: [PACK] }));
    fireEvent.submit(screen.getByRole('form', { name: en.searchTitle }));
    expect(await screen.findByText(/Backpack · PACK/)).toBeTruthy();
  });
});

describe('the counter during a maintenance window (FC 099 T2.2)', () => {
  it('explains that the sale and the return wait while the till goes on', async () => {
    status.mockResolvedValue({
      active: true,
      endsAt: '2026-12-10T20:30:00.000Z',
      message: { es: 'Volvemos pronto.', en: 'Back soon.' },
    });
    await openShiftScreen();
    const notice = await screen.findByRole('status');
    expect(notice.textContent).toMatch(/14:30|2:30/);
    expect(notice.textContent).toContain(t.maintenanceNotice.split(' {')[0]);
  });

  it('names the refusal of a sale during the window instead of a generic error', async () => {
    await openShiftScreen();
    expect(screen.queryByRole('status')).toBeNull();
    await addToCart();
    api.sell.mockResolvedValue(no('STORE_MAINTENANCE'));
    field(t.tendered, '1200');
    submit(t.chargeTitle);
    expect(await screen.findByText(t.errors.STORE_MAINTENANCE)).toBeTruthy();
  });

  it('ignores a status that arrives after the screen left', async () => {
    const answers: ((value: typeof STORE_OPEN) => void)[] = [];
    status.mockReturnValue(
      new Promise((resolve) => {
        answers.push(resolve);
      })
    );
    api.shift.mockResolvedValue(ok({ shift: null }));
    const view = show();
    view.unmount();
    answers[0]({ ...STORE_OPEN, active: true });
    await waitFor(() => expect(status).toHaveBeenCalled());
    expect(screen.queryByRole('status')).toBeNull();
  });
});

describe('the three parts of an open till (FC 146)', () => {
  const NEXT = { ...SHIFT, id: 9 };

  it('opens on the sale and shows one part at a time (T2.2)', async () => {
    await openShiftScreen();
    expect(screen.getAllByRole('tab').map((each) => each.textContent)).toEqual([
      t.tabs.sell,
      t.tabs.cash,
      t.tabs.close,
    ]);
    expect(tab(t.tabs.sell).getAttribute('aria-selected')).toBe('true');
    expect(screen.queryByRole('form', { name: t.movementsTitle })).toBeNull();
    expect(screen.queryByRole('form', { name: t.closeTitle })).toBeNull();
    goTo(t.tabs.cash);
    expect(screen.getByRole('form', { name: t.movementsTitle })).toBeTruthy();
    expect(screen.queryByRole('form', { name: t.searchTitle })).toBeNull();
  });

  it('shows the cash and the closing, never the sale, to whoever only handles the till', async () => {
    await openShiftScreen({ canSell: false, canShift: true });
    expect(screen.getAllByRole('tab')).toHaveLength(2);
    expect(tab(t.tabs.cash).getAttribute('aria-selected')).toBe('true');
    expect(screen.queryByRole('form', { name: t.searchTitle })).toBeNull();
  });

  it('shows only the sale to whoever only sells, without asking for the till (T2.2, P5)', async () => {
    show('es-MX', { canSell: true, canShift: false });
    await screen.findByRole('form', { name: t.searchTitle });
    expect(api.shift).not.toHaveBeenCalled();
    expect(screen.queryByRole('tab')).toBeNull();
    await addToCart();
    api.sell.mockResolvedValueOnce(no('POS_SHIFT_CLOSED_REJECT'));
    submit(t.chargeTitle);
    expect(await screen.findByText(t.sellerTillClosed)).toBeTruthy();
    expect(screen.queryByText(t.errors.POS_SHIFT_CLOSED_REJECT)).toBeNull();
    api.sell.mockResolvedValue(SOLD);
    submit(t.chargeTitle);
    expect(await screen.findByText(/quedó registrada/)).toBeTruthy();
  });

  it('shows nothing to a session with neither permission', async () => {
    show('es-MX', { canSell: false, canShift: false });
    await waitFor(() => expect(screen.queryByText(t.loading)).toBeNull());
    expect(screen.queryByRole('form')).toBeNull();
  });

  it('says the hour of a till opened today, and the day too of another one (P3)', async () => {
    api.shift.mockResolvedValue(
      ok({ shift: { ...SHIFT, openedAt: new Date().toISOString() } })
    );
    show();
    const today = await screen.findByText(/^Caja abierta/);
    expect(today.textContent).not.toMatch(/20\d\d/);
    cleanup();
    await openShiftScreen();
    expect(screen.getByText(/^Caja abierta/).textContent).toMatch(
      /27 de noviembre de 2026.*12:00/
    );
  });

  it('keeps a half-made sale, a movement and a count while the parts change (T2.3)', async () => {
    await openShiftScreen();
    await addToCart();
    field(t.tendered, '1200');
    goTo(t.tabs.cash);
    field(t.movementReason, 'Cambio');
    goTo(t.tabs.close);
    expect(screen.getByText(t.unfinishedSale)).toBeTruthy();
    field(t.counted, '490');
    goTo(t.tabs.sell);
    expect(screen.getByText(/1 × Mochila/)).toBeTruthy();
    expect(value(t.tendered)).toBe('1200');
    goTo(t.tabs.cash);
    expect(value(t.movementReason)).toBe('Cambio');
    goTo(t.tabs.close);
    expect(value(t.counted)).toBe('490');
  });

  it('charges once although the part changes while the sale is on its way (O1, T1.5)', async () => {
    await openShiftScreen();
    await addToCart();
    field(t.tendered, '1160');
    const answer = held<typeof SOLD>();
    api.sell.mockReturnValue(answer.promise);
    submit(t.chargeTitle);
    submit(t.chargeTitle);
    goTo(t.tabs.cash);
    field(t.movementAmount, '50');
    field(t.movementReason, 'Garrafón');
    submit(t.movementsTitle);
    goTo(t.tabs.close);
    field(t.counted, '500');
    submit(t.closeTitle);
    goTo(t.tabs.sell);
    const again = screen.getByRole('button', { name: t.charging });
    expect((again as HTMLButtonElement).disabled).toBe(true);
    submit(t.chargeTitle);
    expect(api.sell).toHaveBeenCalledTimes(1);
    expect(api.move).not.toHaveBeenCalled();
    expect(api.close).not.toHaveBeenCalled();
    // It ends while another part is on screen: the receipt waits in «Vender».
    goTo(t.tabs.cash);
    answer.settle(SOLD);
    await waitFor(() =>
      expect(
        (
          screen.getByRole('button', {
            name: t.recordMovement,
          }) as HTMLButtonElement
        ).disabled
      ).toBe(false)
    );
    goTo(t.tabs.sell);
    expect(screen.getByText(/YEK-2026-AAAA0001 quedó registrada/)).toBeTruthy();
    expect(screen.getByRole('button', { name: t.showReceipt })).toBeTruthy();
    expect(screen.queryByRole('form', { name: t.chargeTitle })).toBeNull();
  });

  it('starts the next sale clean, with the focus in the search', async () => {
    await openShiftScreen();
    field(t.search, 'moch');
    await addToCart();
    api.sell.mockResolvedValue(SOLD);
    submit(t.chargeTitle);
    fireEvent.click(await screen.findByRole('button', { name: t.newSale }));
    expect(screen.queryByText(/quedó registrada/)).toBeNull();
    expect(screen.queryByRole('button', { name: t.showReceipt })).toBeNull();
    expect(document.activeElement).toBe(screen.getByLabelText(t.search));
    expect(value(t.search)).toBe('');
  });

  it('asks to accept the cash returns still to be paid, by number only (T1.3)', async () => {
    await openShiftScreen(BOTH, 2);
    goTo(t.tabs.close);
    const notice = screen.getByText(/Hay 2 devoluciones en efectivo/);
    expect(notice.textContent).not.toContain('$');
    field(t.counted, '490');
    submit(t.closeTitle);
    expect(screen.getByText(t.pendingReturnsRequired)).toBeTruthy();
    expect(api.close).not.toHaveBeenCalled();
    fireEvent.click(screen.getByLabelText(t.pendingReturnsAccept));
    api.close.mockResolvedValue(no('offline'));
    submit(t.closeTitle);
    expect(await screen.findByText(t.errors.offline)).toBeTruthy();
    expect(api.close).toHaveBeenCalledTimes(1);
  });

  it('unticks the box when more returns arrived since, and keeps it otherwise (P1)', async () => {
    await openShiftScreen(BOTH, 1);
    const box = () =>
      screen.getByLabelText(t.pendingReturnsAccept) as HTMLInputElement;
    goTo(t.tabs.close);
    expect(screen.getByText(t.pendingReturnsOne)).toBeTruthy();
    fireEvent.click(box());
    goTo(t.tabs.sell);
    goTo(t.tabs.close);
    await waitFor(() => expect(api.shift).toHaveBeenCalledTimes(3));
    expect(box().checked).toBe(true);
    api.shift.mockResolvedValue(
      ok({ shift: SHIFT, pendingCashReturnsCount: 3 })
    );
    goTo(t.tabs.close);
    expect(await screen.findByText(/Hay 3 devoluciones/)).toBeTruthy();
    expect(box().checked).toBe(false);
  });

  it('keeps what was typed when the till cannot be read again (P2)', async () => {
    await openShiftScreen(BOTH, 1);
    api.shift.mockResolvedValue(no('offline'));
    goTo(t.tabs.close);
    field(t.counted, '490');
    await waitFor(() => expect(api.shift).toHaveBeenCalledTimes(2));
    expect(value(t.counted)).toBe('490');
    expect(screen.getByText(t.pendingReturnsOne)).toBeTruthy();
    expect(screen.queryByText(t.errors.offline)).toBeNull();
  });

  it('goes back to the opening when someone else closed the till, and says it (P2)', async () => {
    await openShiftScreen();
    api.shift.mockResolvedValue(ok({ shift: null }));
    goTo(t.tabs.close);
    expect(await screen.findByText(t.closedElsewhere)).toBeTruthy();
    expect(screen.getByRole('form', { name: t.openTitle })).toBeTruthy();
  });

  it('moves to the new shift with clean drafts when there is another one (P2, O2)', async () => {
    await openShiftScreen(BOTH, 1);
    await addToCart();
    api.shift.mockResolvedValue(
      ok({ shift: NEXT, pendingCashReturnsCount: 1 })
    );
    goTo(t.tabs.close);
    expect(await screen.findByText(t.changedElsewhere)).toBeTruthy();
    expect(tab(t.tabs.sell).getAttribute('aria-selected')).toBe('true');
    expect(screen.queryByRole('form', { name: t.chargeTitle })).toBeNull();
    goTo(t.tabs.close);
    expect(
      (screen.getByLabelText(t.pendingReturnsAccept) as HTMLInputElement)
        .checked
    ).toBe(false);
  });

  it('waits for a request on its way before it leaves the shift someone else closed', async () => {
    await openShiftScreen();
    await addToCart();
    const answer = held<typeof SOLD>();
    api.sell.mockReturnValue(answer.promise);
    submit(t.chargeTitle);
    api.shift.mockResolvedValue(ok({ shift: null }));
    goTo(t.tabs.close);
    await waitFor(() => expect(api.shift).toHaveBeenCalledTimes(2));
    await Promise.resolve();
    expect(screen.queryByText(t.closedElsewhere)).toBeNull();
    answer.settle(SOLD);
    goTo(t.tabs.sell);
    expect(await screen.findByText(/quedó registrada/)).toBeTruthy();
  });

  it('carries nothing of a closed shift into the next one, not even a late answer (O2)', async () => {
    await openShiftScreen(BOTH, 1);
    await addToCart();
    const late = held<Awaited<ReturnType<typeof readShift>>>();
    api.shift.mockReturnValue(late.promise);
    goTo(t.tabs.close);
    field(t.counted, '500');
    fireEvent.click(screen.getByLabelText(t.pendingReturnsAccept));
    api.close.mockResolvedValue(
      ok({
        id: 4,
        expectedCashMxnCents: 50000,
        countedCashMxnCents: 50000,
        differenceMxnCents: 0,
      })
    );
    submit(t.closeTitle);
    await screen.findByRole('form', { name: t.openTitle });
    late.settle(ok({ shift: SHIFT, pendingCashReturnsCount: 1 }));
    await late.promise;
    expect(screen.getByRole('form', { name: t.openTitle })).toBeTruthy();
    field(t.openingCash, '500');
    api.open.mockResolvedValue(ok(NEXT));
    submit(t.openTitle);
    await screen.findByText(/Caja abierta/);
    expect(screen.queryByRole('form', { name: t.chargeTitle })).toBeNull();
    api.shift.mockResolvedValue(
      ok({ shift: NEXT, pendingCashReturnsCount: 1 })
    );
    goTo(t.tabs.close);
    expect(value(t.counted)).toBe('');
    await screen.findByText(t.pendingReturnsOne);
    expect(
      (screen.getByLabelText(t.pendingReturnsAccept) as HTMLInputElement)
        .checked
    ).toBe(false);
  });
});
