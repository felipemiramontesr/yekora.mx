// @vitest-environment jsdom
/**
 * FC 084 F1 evidence of the console of `/cuenta/inventario/` (T2.8): the stock and the ledger by
 * cursor, the form opened from a row with its product fixed, the key of idempotency of a retry
 * and of a new request, the refusals by name, and the way back from a cursor no longer valid.
 */
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getMessages, type Locale } from '@/app/i18n';
import * as client from '@/lib/api/inventoryClient';
import {
  listLocationDirectory,
  listLocations,
} from '@/lib/api/locationsClient';
import { listTransfers } from '@/lib/api/transfersClient';
import type { MovementRow, StockRow } from '@/lib/account/inventoryTypes';
import { fill } from '@/lib/catalog/format';
import { AccountInventoryConsole } from './AccountInventoryConsole';

vi.mock('@/lib/api/inventoryClient');
vi.mock('@/lib/api/locationsClient');
vi.mock('@/lib/api/transfersClient');

const api = vi.mocked(client);
const account = getMessages('es-MX').account;
const t = account.inventory;

const row = (patch: Partial<StockRow> = {}): StockRow => ({
  productId: 1,
  sku: 'YEK-MOCH-01',
  nameEs: 'Mochila ligera',
  nameEn: 'Light backpack',
  stock: 12,
  reservedStock: 2,
  isActive: true,
  ...patch,
});

const movement = (patch: Partial<MovementRow> = {}): MovementRow => ({
  id: 1,
  createdAt: '2026-11-30T18:00:00.000Z',
  productId: 1,
  sku: 'YEK-MOCH-01',
  nameEs: 'Mochila ligera',
  nameEn: 'Light backpack',
  movementType: 'STOCK_IN',
  quantityDelta: 5,
  stockBefore: 7,
  stockAfter: 12,
  reason: 'Recepción de proveedor',
  orderNumber: null,
  returnId: null,
  transferId: null,
  ...patch,
});

/** Two stores of the business: the warehouse, which sells online, and another one. */
const STORES = [
  {
    id: 4,
    code: 'BODEGA',
    name: 'Bodega',
    isWebFulfillment: true,
    isActive: true,
  },
  {
    id: 7,
    code: 'NORTE',
    name: 'Norte',
    isWebFulfillment: false,
    isActive: true,
  },
];
/** The session works in these stores. */
const worksIn = (items: typeof STORES) =>
  vi.mocked(listLocations).mockResolvedValue({ ok: true, data: { items } });

const page = <T,>(items: T[], nextCursor: string | null = null) => ({
  ok: true as const,
  data: { items, nextCursor, hasMore: nextCursor !== null, limit: 50 },
});
const no = (reason: client.InventoryFailure) => ({
  ok: false as const,
  reason,
});
const recorded = (stockAfter: number) => ({
  ok: true as const,
  data: {
    id: 9,
    productId: 1,
    movementType: 'STOCK_IN' as const,
    quantityDelta: 5,
    stockBefore: 12,
    stockAfter,
  },
});

function show(canWrite = true, locale: Locale = 'es-MX') {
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

const press = (name: string) =>
  fireEvent.click(screen.getByRole('button', { name }));
const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const submitButton = () =>
  screen.getByRole('button', { name: t.form.submit }) as HTMLButtonElement;
const send = () =>
  fireEvent.submit(screen.getByRole('form', { name: t.form.title }));

async function openForm() {
  show();
  fireEvent.click(
    await screen.findByRole('button', { name: t.summary.recordMovement })
  );
}

beforeEach(() => {
  api.listStock.mockResolvedValue(page([row()]));
  api.listMovements.mockResolvedValue(page([movement()]));
  api.recordMovement.mockResolvedValue(recorded(17));
  worksIn([]);
  vi.mocked(listLocationDirectory).mockResolvedValue({
    ok: false,
    reason: 'offline',
  });
  vi.mocked(listTransfers).mockResolvedValue(page([]));
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

describe('several stores (FC 131)', () => {
  const picker = account.locations.picker;

  it('says the store of each row, lists one store when it is chosen, and records the movement where the row is', async () => {
    worksIn(STORES);
    api.listStock.mockResolvedValue(
      page([row({ locationId: 4 }), row({ locationId: 7, stock: 1 })])
    );
    show();
    const choice = await screen.findByLabelText(picker.label);
    expect(screen.getByRole('columnheader', { name: t.store })).toBeTruthy();
    expect(
      screen
        .getAllByRole('row')
        .slice(1)
        .map((line) => line.querySelectorAll('td')[2].textContent)
    ).toEqual(['Bodega', 'Norte']);
    expect(api.listStock).toHaveBeenLastCalledWith(
      expect.objectContaining({ locationId: undefined })
    );
    api.listStock.mockResolvedValue(page([row({ locationId: 7 })]));
    fireEvent.change(choice, { target: { value: '7' } });
    await waitFor(() =>
      expect(api.listStock).toHaveBeenLastCalledWith(
        expect.objectContaining({ locationId: 7 })
      )
    );
    fireEvent.click(
      await screen.findByRole('button', { name: t.summary.recordMovement })
    );
    expect(screen.getByText(`${t.store}:`).parentElement?.textContent).toBe(
      `${t.store}: Norte`
    );
    type(t.form.quantityLabelIn, '5');
    type(t.form.reasonLabel, 'Recepción F-104');
    send();
    await waitFor(() =>
      expect(api.recordMovement).toHaveBeenCalledWith(
        expect.objectContaining({ productId: 1, locationId: 7 }),
        expect.any(String)
      )
    );
  });

  it('says the store of each movement, and its number when it no longer has a name', async () => {
    worksIn(STORES);
    api.listMovements.mockResolvedValue(
      page([
        movement({ locationId: 7, movementType: 'TRANSFER_IN' }),
        movement({ id: 2, locationId: 9 }),
      ])
    );
    show();
    await screen.findByLabelText(picker.label);
    fireEvent.click(screen.getByRole('tab', { name: t.tabs.kardex }));
    expect(
      await screen.findByText(t.types.TRANSFER_IN, { selector: 'td span' })
    ).toBeTruthy();
    expect(screen.getByText('Norte', { selector: 'td span' })).toBeTruthy();
    expect(screen.getByText('#9')).toBeTruthy();
    fireEvent.change(screen.getByLabelText(picker.label), {
      target: { value: '4' },
    });
    await waitFor(() =>
      expect(api.listMovements).toHaveBeenLastCalledWith(
        expect.objectContaining({ locationId: 4 })
      )
    );
  });

  it('opens the transfers of the store chosen', async () => {
    worksIn(STORES);
    show();
    fireEvent.change(await screen.findByLabelText(picker.label), {
      target: { value: '7' },
    });
    fireEvent.click(screen.getByRole('tab', { name: t.tabs.transfers }));
    expect(await screen.findByText(t.transfers.empty)).toBeTruthy();
    expect(listTransfers).toHaveBeenLastCalledWith(
      expect.objectContaining({ locationId: 7 })
    );
  });

  it('only names the store when there is one, and adds no column', async () => {
    worksIn(STORES.slice(0, 1));
    show();
    expect(
      await screen.findByText(fill(picker.only, { name: 'Bodega' }))
    ).toBeTruthy();
    await screen.findByText('YEK-MOCH-01');
    expect(screen.queryByRole('columnheader', { name: t.store })).toBeNull();
    expect(screen.queryByLabelText(picker.label)).toBeNull();
  });
});

describe('«Existencias»', () => {
  it('shows each product with its physical, reserved and available units and its state', async () => {
    api.listStock.mockResolvedValue(
      page([
        row(),
        row({ productId: 2, sku: 'LOW', stock: 4, reservedStock: 0 }),
        row({ productId: 3, sku: 'OUT', stock: 2, reservedStock: 2 }),
        row({ productId: 4, sku: 'OLD', isActive: false }),
      ])
    );
    show(false);
    expect(screen.getByText(account.catalog.loading)).toBeTruthy();
    await screen.findByText('YEK-MOCH-01');
    const cells = screen
      .getAllByRole('row')
      .slice(1)
      .map((line) =>
        Array.from(line.querySelectorAll('td'))
          .slice(2, 6)
          .map((cell) => cell.lastElementChild?.textContent)
      );
    expect(cells).toEqual([
      ['12', '2', '10', t.summary.okBadge],
      ['4', '0', '4', t.summary.lowStockBadge],
      ['2', '2', '0', t.summary.outOfStockBadge],
      ['12', '2', '10', t.summary.retired],
    ]);
    // Without inventory:write nothing is offered to record, and one page needs no pager.
    expect(
      screen.queryByRole('button', { name: t.summary.recordMovement })
    ).toBeNull();
    expect(screen.queryByRole('navigation')).toBeNull();
  });

  it('searches on the server, filters the low ones, clears, and says when nothing matches (FC 105 F2)', async () => {
    show();
    await screen.findByText('YEK-MOCH-01');
    api.listStock.mockResolvedValue(page([]));
    type(t.summary.search.label, ' moch ');
    await waitFor(() =>
      expect(api.listStock).toHaveBeenLastCalledWith({
        lowStockOnly: false,
        q: 'moch',
        lang: 'es-MX',
        cursor: undefined,
      })
    );
    await screen.findByText(t.summary.search.noMatches);
    fireEvent.click(screen.getByLabelText(t.filters.lowStockOnly));
    press(t.filters.apply);
    await waitFor(() =>
      expect(api.listStock).toHaveBeenLastCalledWith({
        lowStockOnly: true,
        q: 'moch',
        lang: 'es-MX',
        cursor: undefined,
      })
    );
    press(t.filters.clear);
    await waitFor(() =>
      expect(api.listStock).toHaveBeenLastCalledWith({
        lowStockOnly: false,
        q: 'moch',
        lang: 'es-MX',
        cursor: undefined,
      })
    );
    press(t.summary.search.clear);
    await waitFor(() =>
      expect(api.listStock).toHaveBeenLastCalledWith({
        lowStockOnly: false,
        q: '',
        lang: 'es-MX',
        cursor: undefined,
      })
    );
    await screen.findByText(t.summary.empty);
    // The box stays with an empty list, so the search can be typed again.
    expect(
      screen.getByRole('searchbox', { name: t.summary.search.label })
    ).toBeTruthy();
  });

  it('walks forward and back by cursor, and returns to the first page when it expires', async () => {
    api.listStock.mockResolvedValue(page([row()], 'second'));
    show();
    await screen.findByText(fill(account.cursorPager.pageNumber, { page: 1 }));
    press(account.cursorPager.next);
    await screen.findByText(fill(account.cursorPager.pageNumber, { page: 2 }));
    expect(api.listStock).toHaveBeenLastCalledWith(
      expect.objectContaining({ cursor: 'second' })
    );
    press(account.cursorPager.previous);
    await screen.findByText(fill(account.cursorPager.pageNumber, { page: 1 }));

    api.listStock
      .mockResolvedValueOnce(no('INVALID_CURSOR'))
      .mockResolvedValue(page([row()], 'second'));
    press(account.cursorPager.next);
    await screen.findByText(t.errors.INVALID_CURSOR);
    await screen.findByText(fill(account.cursorPager.pageNumber, { page: 1 }));
  });

  it.each([
    ['rate_limited', t.errors.RATE_LIMITED],
    ['offline', t.errors.NETWORK],
    ['timeout', t.errors.NETWORK],
    ['PERMISSION_DENIED', t.errors.INV_FORBIDDEN],
    ['unknown', t.errors.GENERIC],
  ] as const)(
    'says why the list could not be read: %s',
    async (reason, text) => {
      api.listStock.mockResolvedValue(no(reason));
      show();
      expect(await screen.findByRole('alert')).toHaveProperty(
        'textContent',
        text
      );
    }
  );

  it('opens the ledger of one product from its row', async () => {
    show();
    fireEvent.click(
      await screen.findByRole('button', { name: t.summary.viewKardex })
    );
    await screen.findByText('Recepción de proveedor');
    expect(api.listMovements).toHaveBeenCalledWith({
      sku: 'YEK-MOCH-01',
      movementType: undefined,
      q: '',
      lang: 'es-MX',
      cursor: undefined,
    });
    expect(
      (screen.getByLabelText(t.filters.skuLabel) as HTMLInputElement).value
    ).toBe('YEK-MOCH-01');
  });
});

describe('«Kardex»', () => {
  const openLedger = async () => {
    show();
    fireEvent.click(screen.getByRole('tab', { name: t.tabs.kardex }));
    await screen.findByRole('table');
  };

  it('shows the change, the balances, the reason a person wrote and what it points at', async () => {
    api.listMovements.mockResolvedValue(
      page(
        [
          movement(),
          movement({
            id: 2,
            movementType: 'RETURN_RESTOCK',
            quantityDelta: 1,
            reason: 'Devolución confirmada',
            orderNumber: 'YEK-2026-AB12CD34',
            returnId: 3,
            transferId: null,
          }),
          movement({
            id: 3,
            movementType: 'SHRINKAGE',
            quantityDelta: -2,
            reason: null,
          }),
        ],
        'older'
      )
    );
    await openLedger();
    const lines = screen.getAllByRole('row').slice(1);
    expect(lines[0].textContent).toContain('+5');
    expect(lines[0].textContent).toContain('7 → 12');
    expect(lines[0].textContent).toContain('Recepción de proveedor');
    // The store's own note stays internal; the type already says what happened.
    expect(lines[1].textContent).not.toContain('Devolución confirmada');
    expect(lines[1].textContent).toContain(
      `${fill(t.kardex.openOrder, { orderNumber: 'YEK-2026-AB12CD34' })} · ${fill(t.kardex.returnRef, { id: 3 })}`
    );
    expect(lines[2].textContent).toContain('-2');
    expect(
      Array.from(lines[2].querySelectorAll('td'))
        .slice(5)
        .map((cell) => cell.lastElementChild?.textContent)
    ).toEqual(['—', '—']);
    press(account.cursorPager.next);
    await waitFor(() =>
      expect(api.listMovements).toHaveBeenLastCalledWith(
        expect.objectContaining({ cursor: 'older' })
      )
    );
  });

  // FC 139 T1.1: O the order, R the return, T the transfer. Only without the three, a dash.
  it.each(
    (['es-MX', 'en'] as const).flatMap((locale) =>
      [0, 1, 2, 3, 4, 5, 6, 7].map((bits) => ({
        locale,
        order: (bits & 4) !== 0,
        back: (bits & 2) !== 0,
        transfer: (bits & 1) !== 0,
      }))
    )
  )(
    'names what it points at in $locale: order $order, return $back, transfer $transfer',
    async ({ locale, order, back, transfer }) => {
      const words = getMessages(locale).account.inventory;
      api.listMovements.mockResolvedValue(
        page([
          movement({
            orderNumber: order ? 'YEK-2026-AB12CD34' : null,
            returnId: back ? 3 : null,
            transferId: transfer ? 12 : null,
          }),
        ])
      );
      show(true, locale);
      fireEvent.click(screen.getByRole('tab', { name: words.tabs.kardex }));
      await screen.findByRole('table');
      const named = [
        order &&
          fill(words.kardex.openOrder, { orderNumber: 'YEK-2026-AB12CD34' }),
        back && fill(words.kardex.returnRef, { id: 3 }),
        transfer && (locale === 'en' ? 'Transfer #12' : 'Traspaso #12'),
      ].filter(Boolean);
      const cells = screen.getAllByRole('row')[1].querySelectorAll('td');
      expect(cells[cells.length - 1].lastElementChild?.textContent).toBe(
        named.join(' · ') || '—'
      );
    }
  );

  it('shows a dash for a movement of an API that does not send the transfer yet', async () => {
    api.listMovements.mockResolvedValue(
      page([movement({ transferId: undefined })])
    );
    await openLedger();
    const cells = screen.getAllByRole('row')[1].querySelectorAll('td');
    expect(cells[cells.length - 1].lastElementChild?.textContent).toBe('—');
  });

  it('filters by SKU and type, and clears', async () => {
    await openLedger();
    api.listMovements.mockResolvedValue(page([]));
    type(t.filters.skuLabel, 'YEK-MOCH-01');
    type(t.filters.typeLabel, 'POS_SALE');
    press(t.filters.apply);
    await screen.findByText(t.kardex.empty);
    expect(api.listMovements).toHaveBeenLastCalledWith({
      sku: 'YEK-MOCH-01',
      movementType: 'POS_SALE',
      q: '',
      lang: 'es-MX',
      cursor: undefined,
    });
    press(t.filters.clear);
    await waitFor(() =>
      expect(api.listMovements).toHaveBeenLastCalledWith({
        sku: '',
        movementType: undefined,
        q: '',
        lang: 'es-MX',
        cursor: undefined,
      })
    );
  });

  it('searches the ledger on the server in the language of the screen (FC 105 F2)', async () => {
    await openLedger();
    type(t.kardex.search.label, 'merma');
    await waitFor(() =>
      expect(api.listMovements).toHaveBeenLastCalledWith(
        expect.objectContaining({
          q: 'merma',
          lang: 'es-MX',
          cursor: undefined,
        })
      )
    );
  });

  it('speaks the language of the page', async () => {
    const en = getMessages('en').account.inventory;
    show(true, 'en');
    fireEvent.click(screen.getByRole('tab', { name: en.tabs.kardex }));
    await screen.findByRole('table');
    expect(screen.getByText('YEK-MOCH-01 · Light backpack')).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: en.tabs.summary }));
    expect(await screen.findByText('Light backpack')).toBeTruthy();
    fireEvent.click(
      screen.getByRole('button', { name: en.summary.recordMovement })
    );
    expect(screen.getByText('YEK-MOCH-01 · Light backpack')).toBeTruthy();
  });
});

describe('the form of a movement', () => {
  it('fixes the product of the row and previews the balance of each kind', async () => {
    await openForm();
    expect(screen.getByText('YEK-MOCH-01 · Mochila ligera')).toBeTruthy();
    expect(
      screen.getByText(
        fill(t.form.currentStock, { stock: 12, reserved: 2, available: 10 })
      )
    ).toBeTruthy();
    const preview = (after: number) =>
      screen.queryByText(
        fill(t.form.preview, { before: 12, after, reserved: 2 })
      );

    type(t.form.quantityLabelIn, '5');
    expect(preview(17)).toBeTruthy();
    type(t.form.typeLabel, 'SHRINKAGE');
    type(t.form.quantityLabelOut, '2');
    expect(preview(10)).toBeTruthy();
    type(t.form.typeLabel, 'MANUAL_ADJUSTMENT');
    type(t.form.quantityLabelAdj, '-3');
    expect(preview(9)).toBeTruthy();
  });

  it.each([
    ['STOCK_IN', '0'],
    ['STOCK_IN', '-4'],
    ['SHRINKAGE', '-1'],
    ['MANUAL_ADJUSTMENT', '0'],
    ['MANUAL_ADJUSTMENT', '1.5'],
    ['MANUAL_ADJUSTMENT', '2000000'],
  ] as const)('does not send a %s of %s', async (kind, quantity) => {
    await openForm();
    type(t.form.typeLabel, kind);
    const label = {
      STOCK_IN: t.form.quantityLabelIn,
      SHRINKAGE: t.form.quantityLabelOut,
      MANUAL_ADJUSTMENT: t.form.quantityLabelAdj,
    }[kind];
    type(label, quantity);
    type(t.form.reasonLabel, 'Conteo físico');
    expect(submitButton().disabled).toBe(true);
  });

  it('records the movement with its signed units and returns to the list with the new balance', async () => {
    await openForm();
    type(t.form.typeLabel, 'SHRINKAGE');
    type(t.form.quantityLabelOut, '2');
    expect(submitButton().disabled).toBe(true);
    type(t.form.reasonLabel, '  Piezas dañadas  ');
    let answer: (value: ReturnType<typeof recorded>) => void = () => {};
    api.recordMovement.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      })
    );
    send();
    const busy = screen.getByRole('button', { name: t.form.submitting });
    expect(busy.getAttribute('aria-busy')).toBe('true');
    expect((busy as HTMLButtonElement).disabled).toBe(true);
    expect(
      screen.getByText('Registrando el movimiento de YEK-MOCH-01…')
    ).toBeTruthy();
    answer(recorded(10));
    const done = fill(t.form.success, { sku: 'YEK-MOCH-01', after: 10 });
    await screen.findByText(done);
    fireEvent.click(screen.getByRole('button', { name: t.dismiss }));
    expect(screen.queryByText(done)).toBeNull();
    expect(api.recordMovement).toHaveBeenCalledWith(
      {
        productId: 1,
        movementType: 'SHRINKAGE',
        quantityDelta: -2,
        reason: 'Piezas dañadas',
      },
      expect.stringMatching(/^[0-9a-f-]{36}$/)
    );
    // The list is asked for again after the success is shown: wait for it, not for the clock.
    await waitFor(() => expect(api.listStock).toHaveBeenCalledTimes(2));
  });

  it('repeats the key only for what got no answer, and takes a new one after an edit or an answer', async () => {
    await openForm();
    type(t.form.quantityLabelIn, '5');
    type(t.form.reasonLabel, 'Recepción F-104');
    api.recordMovement.mockResolvedValue(no('offline'));
    const keyOf = (call: number) => api.recordMovement.mock.calls[call][1];
    const attempt = async (calls: number) => {
      send();
      await waitFor(() =>
        expect(api.recordMovement).toHaveBeenCalledTimes(calls)
      );
      await waitFor(() => expect(submitButton().disabled).toBe(false));
    };

    await attempt(1);
    api.recordMovement.mockResolvedValue(no('timeout'));
    await attempt(2);
    expect(keyOf(1)).toBe(keyOf(0));
    type(t.form.reasonLabel, 'Recepción F-105');
    api.recordMovement.mockResolvedValue(no('INV_STOCK_BELOW_RESERVED'));
    await attempt(3);
    expect(keyOf(2)).not.toBe(keyOf(1));
    expect(screen.getByRole('alert').textContent).toBe(
      t.errors.INV_STOCK_BELOW_RESERVED
    );
    await attempt(4);
    expect(keyOf(3)).not.toBe(keyOf(2));
    fireEvent.click(screen.getByRole('button', { name: t.dismiss }));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('goes back to the list without recording', async () => {
    await openForm();
    press(t.form.back);
    await screen.findByText('YEK-MOCH-01');
    expect(api.recordMovement).not.toHaveBeenCalled();
  });
});

describe('an answer that arrives late', () => {
  it('is ignored once a newer question was asked', async () => {
    let late: (value: ReturnType<typeof page<StockRow>>) => void = () => {};
    api.listStock.mockReturnValueOnce(
      new Promise((resolve) => {
        late = resolve;
      })
    );
    show();
    fireEvent.click(screen.getByLabelText(t.filters.lowStockOnly));
    api.listStock.mockResolvedValue(page([row({ sku: 'NEW-1' })]));
    press(t.filters.apply);
    await screen.findByText('NEW-1');
    late(page([row({ sku: 'OLD-1' })]));
    await waitFor(() => expect(screen.queryByText('OLD-1')).toBeNull());
    expect(screen.getByText('NEW-1')).toBeTruthy();
  });
});
