/**
 * FC 131 evidence of the transfers: who may ask for one, send it, receive it and cancel it
 * (T1.1 to T1.3), that reserved units never leave, that a shortage needs a note that names nobody,
 * that only the web warehouse answers the back-in-stock alerts (T2.7) and that every lock comes
 * in the same order (T2.4). The SQL runs for real in db.integration.test.ts.
 */
import { describe, expect, it } from 'vitest';
import { MAX_STOCK } from '../../../../lib/account/inventoryTypes';
import type { TxQuery } from './db';
import {
  cancelTransfer,
  createTransfer,
  dispatchTransfer,
  getTransfer,
  listTransfers,
  receiveTransfer,
} from './stockTransfers';

const NOW = new Date('2026-12-24T18:00:00.000Z');
/** The web warehouse, another active store, and one nobody of these tests works in. */
const DEPOT = 4;
const NORTH = 7;
const SOUTH = 9;
const TENT = 11;
const LAMP = 12;

/** What the fake database holds; every test changes what it needs. */
const world = (over: object = {}) => ({
  row: {
    id: '6',
    from_location_id: String(DEPOT),
    to_location_id: String(NORTH),
    status: 'REQUESTED',
    dispatched_by: null as string | null,
  } as Record<string, unknown> | null,
  active: [DEPOT, NORTH, SOUTH],
  products: [TENT, LAMP],
  web: DEPOT,
  /** What the store of the step has: product, units, reserved. */
  held: [
    { product_id: TENT, stock: 10, reserved_stock: 4 },
    { product_id: LAMP, stock: 3, reserved_stock: 0 },
  ],
  ...over,
});

const ITEMS = [
  { product_id: String(TENT), quantity_requested: '6' },
  { product_id: String(LAMP), quantity_requested: '2' },
];

function fakeDb(state: ReturnType<typeof world>) {
  const log: { sql: string; params: readonly unknown[] }[] = [];
  const view = {
    from_name: 'Bodega',
    to_name: 'Norte',
    reason: 'Surtir la tienda',
    discrepancy_note: null,
    created_at: NOW,
    dispatched_at: null,
    received_at: null,
    cancelled_at: null,
  };
  const answers: [string, (p: readonly unknown[]) => unknown][] = [
    [
      'SELECT id, from_location_id',
      () => (state.row === null ? [] : [state.row]),
    ],
    [
      'SELECT id FROM store_locations WHERE id IN',
      (p) =>
        state.active
          .filter((id) => (p[0] as number[]).includes(id))
          .map((id) => ({ id })),
    ],
    [
      'SELECT id FROM store_locations WHERE is_web',
      () => [{ id: String(state.web) }],
    ],
    [
      'SELECT id FROM products',
      (p) =>
        state.products
          .filter((id) => (p[0] as number[]).includes(id))
          .map((id) => ({ id })),
    ],
    ['SELECT product_id, quantity_requested', () => ITEMS],
    ['SELECT product_id, stock', () => state.held],
    ['INSERT INTO stock_transfers', () => ({ insertId: 6 })],
    [
      'SELECT t.id',
      (p) =>
        state.row === null
          ? []
          : Array.from({ length: p.length > 1 ? 3 : 1 }, (_unused, at) => ({
              ...view,
              ...state.row,
              id: String(6 - at),
            })),
    ],
    [
      'SELECT i.transfer_id',
      () => [
        {
          transfer_id: '6',
          product_id: String(TENT),
          sku: 'TENT',
          name_es: 'Tienda',
          name_en: 'Tent',
          quantity_requested: '6',
          quantity_received: '5',
        },
        {
          transfer_id: '6',
          product_id: String(LAMP),
          sku: 'LAMP',
          name_es: 'Lámpara',
          name_en: 'Lamp',
          quantity_requested: '2',
          quantity_received: null,
        },
      ],
    ],
  ];
  const db: TxQuery = {
    async query<Row>(sql: string, params: readonly unknown[] = []) {
      log.push({ sql, params });
      const answer = answers.find(([start]) => sql.startsWith(start));
      return (answer ? answer[1](params) : []) as Row[];
    },
  };
  const wrote = (opening: string) =>
    log.filter((entry) => entry.sql.startsWith(opening));
  const changed = () =>
    log.filter(({ sql }) => /^(INSERT|UPDATE|DELETE)/.test(sql));
  return { db, log, wrote, changed };
}

const person = (userId: string, ...reached: number[]) => ({
  userId,
  ip: null,
  reached,
  now: NOW,
});

describe('createTransfer', () => {
  const input = {
    fromLocationId: DEPOT,
    toLocationId: NORTH,
    reason: ' Surtir la tienda ',
    items: [
      { productId: TENT, quantity: 6 },
      { productId: LAMP, quantity: 2 },
    ],
  };

  it('asks for it from either store, moving nothing', async () => {
    for (const store of [DEPOT, NORTH]) {
      const { db, wrote, changed } = fakeDb(world());
      await expect(
        createTransfer(db, input, person('asker', store))
      ).resolves.toMatchObject({ id: 6, status: 'REQUESTED' });
      expect(wrote('INSERT INTO stock_transfers')[0].params).toEqual([
        DEPOT,
        NORTH,
        'Surtir la tienda',
        'asker',
        NOW,
      ]);
      expect(wrote('INSERT INTO stock_transfer_items')[0].params).toEqual([
        [
          [6, TENT, 6],
          [6, LAMP, 2],
        ],
      ]);
      expect(wrote('INSERT INTO audit_log')[0].params).toContain(
        'STOCK_TRANSFER_REQUESTED'
      );
      expect(changed()).toHaveLength(3);
    }
  });

  it.each([
    [
      'a store switched off',
      { active: [DEPOT] },
      [DEPOT],
      'TRANSFER_LOCATION_INACTIVE',
    ],
    ['someone who works in neither', {}, [SOUTH], 'LOCATION_ACCESS_FORBIDDEN'],
    [
      'an unknown product',
      { products: [TENT] },
      [DEPOT],
      'TRANSFER_PRODUCT_NOT_FOUND',
    ],
  ])('refuses %s, writing nothing', async (_name, over, reached, code) => {
    const { db, changed } = fakeDb(world(over));
    await expect(
      createTransfer(db, input, person('asker', ...reached))
    ).resolves.toBe(code);
    expect(changed()).toEqual([]);
  });
});

describe('dispatchTransfer (T1.1)', () => {
  it('takes the units off the origin, locking in the order of the contract', async () => {
    const { db, log, wrote } = fakeDb(world());
    await expect(
      dispatchTransfer(db, 6, person('sender', DEPOT))
    ).resolves.toMatchObject({ id: 6 });
    expect(log.slice(0, 5).map(({ sql }) => sql.split(' FROM ')[1])).toEqual([
      expect.stringMatching(/^stock_transfers .*FOR UPDATE$/),
      expect.stringMatching(/^store_locations .*LOCK IN SHARE MODE$/),
      expect.stringMatching(/^stock_transfer_items .*LOCK IN SHARE MODE$/),
      expect.stringMatching(/^products .*LOCK IN SHARE MODE$/),
      expect.stringMatching(/^location_stock .*FOR UPDATE$/),
    ]);
    expect(wrote('UPDATE location_stock')[0].params).toEqual([6, DEPOT]);
    expect(wrote('INSERT INTO inventory_movements')[0].sql).toContain(
      "'TRANSFER_OUT'"
    );
    expect(wrote('UPDATE stock_transfers')[0].params).toEqual([
      'sender',
      NOW,
      6,
    ]);
    expect(wrote('INSERT INTO audit_log')[0].params).toContain(
      'STOCK_TRANSFER_DISPATCHED'
    );
  });

  const sent = { ...world().row, status: 'IN_TRANSIT' };
  it.each([
    ['one that does not exist', { row: null }, [DEPOT], 'TRANSFER_NOT_FOUND'],
    ['one of other stores', {}, [SOUTH], 'TRANSFER_NOT_FOUND'],
    ['one already sent', { row: sent }, [DEPOT], 'TRANSFER_STATUS_CONFLICT'],
    [
      'one to a store switched off',
      { active: [DEPOT] },
      [DEPOT],
      'TRANSFER_LOCATION_INACTIVE',
    ],
    ['whoever receives it', {}, [NORTH], 'LOCATION_ACCESS_FORBIDDEN'],
    [
      'units an order holds',
      {
        held: [
          { product_id: TENT, stock: 10, reserved_stock: 5 },
          { product_id: LAMP, stock: 3, reserved_stock: 0 },
        ],
      },
      [DEPOT],
      'TRANSFER_STOCK_INSUFFICIENT',
    ],
    [
      'a product the origin never had',
      { held: [{ product_id: TENT, stock: 10, reserved_stock: 0 }] },
      [DEPOT],
      'TRANSFER_STOCK_INSUFFICIENT',
    ],
  ])('refuses %s, moving nothing', async (_name, over, reached, code) => {
    const { db, changed } = fakeDb(world(over));
    await expect(
      dispatchTransfer(db, 6, person('sender', ...reached))
    ).resolves.toBe(code);
    expect(changed()).toEqual([]);
  });
});

describe('receiveTransfer (T1.2)', () => {
  const onItsWay = {
    row: { ...world().row, status: 'IN_TRANSIT', dispatched_by: 'sender' },
    held: [
      { product_id: TENT, stock: 1, reserved_stock: 1 },
      { product_id: LAMP, stock: 0, reserved_stock: 0 },
    ],
  };
  const count = (tent: number, lamp: number, discrepancyNote?: string) => ({
    items: [
      { productId: TENT, quantityReceived: tent },
      { productId: LAMP, quantityReceived: lamp },
    ],
    discrepancyNote,
  });
  const NOTE = 'Faltó una pieza en la caja';

  it.each([
    ['RECEIVED', count(6, 2), null],
    ['DISCREPANCY', count(5, 2, ` ${NOTE} `), NOTE],
    // A note nobody asked for is kept too.
    ['RECEIVED', count(6, 2, NOTE), NOTE],
  ])('ends as %s with what arrived', async (status, counted, note) => {
    const { db, wrote } = fakeDb(world(onItsWay));
    await expect(
      receiveTransfer(db, 6, counted, person('receiver', NORTH))
    ).resolves.toMatchObject({ id: 6 });
    expect(
      wrote('UPDATE stock_transfer_items').map(({ params }) => params)
    ).toEqual(
      counted.items.map((item) => [item.quantityReceived, 6, item.productId])
    );
    // The destination may never have had the product: its row is opened first.
    expect(wrote('INSERT INTO location_stock')).toHaveLength(1);
    expect(wrote('UPDATE location_stock')[0].params).toEqual([6, NORTH]);
    expect(wrote('INSERT INTO inventory_movements')[0].sql).toContain(
      "'TRANSFER_IN'"
    );
    expect(wrote('UPDATE stock_transfers')[0].params).toEqual([
      status,
      'receiver',
      NOW,
      note,
      6,
    ]);
    // Norte is not the web warehouse: no alert of the online store leaves (T2.7).
    expect(wrote('SELECT a.')).toEqual([]);
  });

  it('answers the back-in-stock alerts only when the web warehouse receives', async () => {
    const reads = async (web: number) => {
      const { db, log } = fakeDb(world({ ...onItsWay, web }));
      await receiveTransfer(db, 6, count(6, 2), person('receiver', NORTH));
      return log.length;
    };
    expect(await reads(NORTH)).toBeGreaterThan(await reads(DEPOT));
  });

  it.each([
    [
      'one that does not exist',
      { row: null },
      count(6, 2),
      'receiver',
      NORTH,
      'TRANSFER_NOT_FOUND',
    ],
    [
      'one of other stores',
      {},
      count(6, 2),
      'receiver',
      SOUTH,
      'TRANSFER_NOT_FOUND',
    ],
    [
      'one not sent yet',
      { row: world().row },
      count(6, 2),
      'receiver',
      NORTH,
      'TRANSFER_STATUS_CONFLICT',
    ],
    [
      'whoever works only at the origin',
      {},
      count(6, 2),
      'receiver',
      DEPOT,
      'LOCATION_ACCESS_FORBIDDEN',
    ],
    [
      'the person who sent it',
      {},
      count(6, 2),
      'sender',
      NORTH,
      'TRANSFER_FOUR_EYES_REQUIRED',
    ],
    [
      'more than was sent',
      {},
      count(7, 2),
      'receiver',
      NORTH,
      'TRANSFER_QUANTITY_INVALID',
    ],
    [
      'a count that skips a product',
      {},
      { items: [{ productId: TENT, quantityReceived: 6 }] },
      'receiver',
      NORTH,
      'TRANSFER_QUANTITY_INVALID',
    ],
    [
      'a count of another product',
      {},
      {
        items: [
          { productId: TENT, quantityReceived: 6 },
          { productId: 99, quantityReceived: 2 },
        ],
      },
      'receiver',
      NORTH,
      'TRANSFER_QUANTITY_INVALID',
    ],
    [
      'a shortage without a note',
      {},
      count(5, 2),
      'receiver',
      NORTH,
      'TRANSFER_NOTE_REQUIRED',
    ],
    [
      'a note with a mail address',
      {},
      count(5, 2, 'Lo tiene ana@example.test'),
      'receiver',
      NORTH,
      'TRANSFER_NOTE_REQUIRED',
    ],
    [
      'more than a store can hold',
      {
        held: [
          { product_id: TENT, stock: MAX_STOCK, reserved_stock: 0 },
          { product_id: LAMP, stock: 0, reserved_stock: 0 },
        ],
      },
      count(6, 2),
      'receiver',
      NORTH,
      'INV_STOCK_CAP_EXCEEDED',
    ],
  ])(
    'refuses %s, adding nothing',
    async (_name, over, counted, userId, store, code) => {
      const { db, wrote } = fakeDb(world({ ...onItsWay, ...over }));
      await expect(
        receiveTransfer(db, 6, counted, person(userId, store))
      ).resolves.toBe(code);
      expect(wrote('UPDATE')).toEqual([]);
      expect(wrote('INSERT INTO inventory_movements')).toEqual([]);
    }
  );
});

describe('cancelTransfer (T1.3)', () => {
  it('withdraws one not sent, from either store, without touching any stock', async () => {
    for (const store of [DEPOT, NORTH]) {
      const { db, wrote } = fakeDb(world());
      await expect(
        cancelTransfer(db, 6, person('anyone', store))
      ).resolves.toMatchObject({ id: 6 });
      expect(wrote('UPDATE stock_transfers')[0].params).toEqual([
        'anyone',
        NOW,
        6,
      ]);
      expect(wrote('UPDATE location_stock')).toEqual([]);
    }
  });

  it('refuses one on its way, and one the person cannot see', async () => {
    const cancel = (over: object, store: number) =>
      cancelTransfer(fakeDb(world(over)).db, 6, person('anyone', store));
    const row = { ...world().row, status: 'IN_TRANSIT' };
    await expect(cancel({ row }, DEPOT)).resolves.toBe(
      'TRANSFER_STATUS_CONFLICT'
    );
    await expect(cancel({}, SOUTH)).resolves.toBe('TRANSFER_NOT_FOUND');
    await expect(cancel({ row: null }, DEPOT)).resolves.toBe(
      'TRANSFER_NOT_FOUND'
    );
  });
});

describe('reading the transfers', () => {
  const row = {
    ...world().row,
    status: 'DISCREPANCY',
    dispatched_by: 'sender',
    dispatched_at: NOW,
  };

  it('answers one to whoever works at either store, and tells the sender it was them', async () => {
    const read = (userId: string, store: number, over: object = { row }) =>
      getTransfer(fakeDb(world(over)).db, 6, { userId, reached: [store] });
    await expect(read('sender', DEPOT)).resolves.toEqual({
      id: 6,
      fromLocationId: DEPOT,
      fromLocationName: 'Bodega',
      toLocationId: NORTH,
      toLocationName: 'Norte',
      status: 'DISCREPANCY',
      reason: 'Surtir la tienda',
      discrepancyNote: null,
      createdAt: NOW.toISOString(),
      dispatchedAt: NOW.toISOString(),
      receivedAt: null,
      cancelledAt: null,
      dispatchedByYou: true,
      items: [
        {
          productId: TENT,
          sku: 'TENT',
          nameEs: 'Tienda',
          nameEn: 'Tent',
          quantityRequested: 6,
          quantityReceived: 5,
        },
        {
          productId: LAMP,
          sku: 'LAMP',
          nameEs: 'Lámpara',
          nameEn: 'Lamp',
          quantityRequested: 2,
          quantityReceived: null,
        },
      ],
    });
    await expect(read('receiver', NORTH)).resolves.toMatchObject({
      dispatchedByYou: false,
    });
    await expect(read('receiver', SOUTH)).resolves.toBeNull();
    await expect(read('receiver', NORTH, { row: null })).resolves.toBeNull();
  });

  it('lists those of some stores, a page at a time', async () => {
    const { db, log } = fakeDb(world({ row }));
    const query = {
      userId: 'sender',
      locationIds: [DEPOT],
      status: null,
      limit: 2,
      cursor: null,
    };
    const page = await listTransfers(db, query);
    expect(page).toMatchObject({ hasMore: true });
    expect(page.items.map((item) => item.items.length)).toEqual([2, 0]);
    expect(log[0].params.slice(0, 5)).toEqual([
      [DEPOT],
      [DEPOT],
      null,
      null,
      null,
    ]);
    await listTransfers(db, {
      ...query,
      status: 'IN_TRANSIT',
      cursor: { t: NOW.toISOString(), i: 5 },
    });
    expect(log[2].params.slice(2)).toEqual([
      'IN_TRANSIT',
      'IN_TRANSIT',
      NOW,
      NOW,
      NOW,
      5,
      3,
    ]);
    await expect(
      listTransfers(fakeDb(world({ row: null })).db, query)
    ).resolves.toMatchObject({ items: [], hasMore: false });
  });
});
