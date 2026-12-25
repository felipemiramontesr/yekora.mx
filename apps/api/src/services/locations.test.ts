/**
 * FC 127 evidence of the stores: the 8 rows of T1.3 and of T1.4, what each person sees and which
 * store a request means, a new store born inactive (O4) and switched on later (FC 131 F1), exactly
 * one web warehouse (P2) and the stores of a person of the staff (O5).
 */
import { describe, expect, it } from 'vitest';
import type { TxQuery } from './db';
import { decideLocationAccess, resolveLocation } from './locationGates';
import {
  activeLocations,
  chooseLocation,
  chooseLocations,
  createLocation,
  listActiveLocationDirectory,
  listLocations,
  namesUnknownLocation,
  refuseOrderStore,
  replaceUserLocations,
  storesForStaff,
  updateLocation,
  webWarehouseId,
} from './locations';

const ACTOR = { userId: 'owner-1', ip: '203.0.113.9' };

/** Three stores: the web warehouse, another active one and one switched off. */
const STORES = [
  {
    id: 4,
    code: 'BODEGA',
    name: 'Bodega',
    is_web_fulfillment: 1,
    is_active: 1,
  },
  { id: 7, code: 'NORTE', name: 'Norte', is_web_fulfillment: 0, is_active: 1 },
  { id: 9, code: 'SUR', name: 'Sur', is_web_fulfillment: 0, is_active: 0 },
];

/** Nothing open in the store a request switches off (FC 131 T1.5). */
const QUIET = { open_till: 0, in_transit: 0, pending: '0' };

function fakeDb(member: number[] = [], stores = STORES, operations = QUIET) {
  const log: { sql: string; params: readonly unknown[] }[] = [];
  const db: TxQuery = {
    async query<Row>(sql: string, params: readonly unknown[] = []) {
      log.push({ sql, params });
      if (sql.startsWith('SELECT l.id')) {
        return stores.map((store) => ({
          ...store,
          member: member.includes(store.id) ? 1 : 0,
        })) as Row[];
      }
      if (sql.startsWith('SELECT id, code')) return STORES as Row[];
      if (sql.startsWith('SELECT EXISTS')) return [operations] as Row[];
      if (sql.includes('FROM store_locations WHERE is_web_fulfillment = 1')) {
        return stores.filter(
          (store) => store.is_web_fulfillment === 1
        ) as Row[];
      }
      if (sql.startsWith('SELECT location_id FROM orders')) {
        return (params[0] === 'YEK-NONE' ? [] : [{ location_id: 7 }]) as Row[];
      }
      if (sql.startsWith('SELECT id FROM store_locations')) {
        const wanted = params[0] as number[];
        return STORES.filter(
          (store) => store.is_active === 1 && wanted.includes(store.id)
        ) as Row[];
      }
      return { insertId: 12 } as unknown as Row[];
    },
  };
  const wrote = (opening: string) =>
    log.filter((entry) => entry.sql.startsWith(opening));
  return { db, log, wrote };
}

describe('T1.3 · StaffLocationAccessAllowed(A, O, M), the 8 rows', () => {
  it.each([
    [true, true, true, 'LOCATION_ACCESS_ALLOWED'],
    [true, true, false, 'LOCATION_ACCESS_ALLOWED'],
    [true, false, true, 'LOCATION_ACCESS_ALLOWED'],
    [true, false, false, 'LOCATION_ACCESS_FORBIDDEN'],
    [false, true, true, 'LOCATION_NOT_FOUND'],
    [false, true, false, 'LOCATION_NOT_FOUND'],
    [false, false, true, 'LOCATION_NOT_FOUND'],
    [false, false, false, 'LOCATION_NOT_FOUND'],
  ] as const)('A=%s O=%s M=%s → %s', (active, sovereign, member, effect) => {
    expect(decideLocationAccess({ active, sovereign, member })).toBe(effect);
  });
});

describe('T1.4 Â· LocationResolutionAllowed(P, V, S), the 8 rows', () => {
  it.each([
    [true, true, true, 'LOCATION_RESOLVED_EXPLICIT'],
    [true, true, false, 'LOCATION_RESOLVED_EXPLICIT'],
    [true, false, true, 'LOCATION_INVALID_OR_FORBIDDEN'],
    [true, false, false, 'LOCATION_INVALID_OR_FORBIDDEN'],
    [false, true, true, 'LOCATION_RESOLVED_SINGLE'],
    [false, true, false, 'LOCATION_REQUIRED'],
    [false, false, true, 'LOCATION_RESOLVED_SINGLE'],
    [false, false, false, 'LOCATION_REQUIRED'],
  ] as const)('P=%s V=%s S=%s â†’ %s', (present, valid, single, effect) => {
    expect(resolveLocation({ present, valid, single })).toBe(effect);
  });
});

describe('which store a request means (T1.4)', () => {
  const owner = { userId: 'owner-1', roles: ['owner'] };
  const seller = { userId: 'person-1', roles: ['staff_orders'] };

  it.each([
    ['the owner names an active one', owner, [], 7, 7],
    ['the owner names an inactive one', owner, [], 9, 'LOCATION_NOT_FOUND'],
    ['the owner names an unknown one', owner, [], 99, 'LOCATION_NOT_FOUND'],
    ['the owner names none of two', owner, [], undefined, 'LOCATION_REQUIRED'],
    ['a seller names their own', seller, [7], 7, 7],
    // Never replaced by the only one they have.
    ['a seller names another', seller, [7], 4, 'LOCATION_ACCESS_FORBIDDEN'],
    ['a seller of one names none', seller, [7, 9], undefined, 7],
    [
      'a seller of two names none',
      seller,
      [4, 7],
      undefined,
      'LOCATION_REQUIRED',
    ],
    ['a seller of none', seller, [], undefined, 'LOCATION_REQUIRED'],
  ])('%s', async (_name, actor, member, asked, effect) => {
    const { db } = fakeDb(member);
    await expect(chooseLocation(db, actor, asked)).resolves.toBe(effect);
  });

  it('shows in a list every active store the person reaches, or the one it names (O4)', async () => {
    const list = (actor: typeof owner, member: number[], asked?: number) =>
      chooseLocations(fakeDb(member).db, actor, asked);
    await expect(list(owner, [])).resolves.toEqual([4, 7]);
    await expect(list(seller, [7, 9])).resolves.toEqual([7]);
    await expect(list(seller, [4, 7], 4)).resolves.toEqual([4]);
    await expect(list(seller, [7], 4)).resolves.toBe(
      'LOCATION_ACCESS_FORBIDDEN'
    );
    // No store has the id 0, so the list is empty and its SQL still valid.
    await expect(list(seller, [])).resolves.toEqual([0]);
  });

  it('reaches an order only from its store, and leaves an unknown one to its service', async () => {
    const reach = (member: number[], order = 'YEK-1') =>
      refuseOrderStore(fakeDb(member).db, seller, order);
    await expect(reach([7])).resolves.toBeNull();
    await expect(reach([4])).resolves.toBe('LOCATION_ACCESS_FORBIDDEN');
    await expect(reach([4], 'YEK-NONE')).resolves.toBeNull();
  });

  it('finds the web warehouse by its mark, never by a number', async () => {
    const moved = STORES.map((store) => ({
      ...store,
      is_web_fulfillment: store.id === 7 ? 1 : 0,
    }));
    await expect(webWarehouseId(fakeDb().db)).resolves.toBe(4);
    await expect(webWarehouseId(fakeDb([], moved).db)).resolves.toBe(7);
  });
});

describe('activeLocations (FC 131 C2)', () => {
  it('answers which of some stores are active, locked for the transaction', async () => {
    const { db, log } = fakeDb();
    await expect(activeLocations(db, [4, 7, 9])).resolves.toEqual([4, 7]);
    expect(log[0].sql).toMatch(/LOCK IN SHARE MODE$/);
  });
});

describe('listLocations', () => {
  const seen = async (roles: string[], member: number[]) =>
    (await listLocations(fakeDb(member).db, { userId: 'person-1', roles })).map(
      (store) => store.id
    );

  it('shows every store to the owner and the administrators, and their active ones to the rest', async () => {
    await expect(seen(['owner', 'customer'], [])).resolves.toEqual([4, 7, 9]);
    await expect(seen(['admin'], [])).resolves.toEqual([4, 7, 9]);
    await expect(seen(['staff_orders'], [7, 9])).resolves.toEqual([7]);
    await expect(seen(['staff_orders'], [])).resolves.toEqual([]);
  });
});

describe('listActiveLocationDirectory', () => {
  it('asks for the active stores only and says their id, code and name (FC 131, Enmienda 2)', async () => {
    const asked: string[] = [];
    const db = {
      query: async (sql: string) => {
        asked.push(sql);
        return [{ id: '7', code: 'NORTE', name: 'Norte' }];
      },
    } as unknown as Parameters<typeof listActiveLocationDirectory>[0];
    await expect(listActiveLocationDirectory(db)).resolves.toEqual([
      { id: 7, code: 'NORTE', name: 'Norte' },
    ]);
    expect(asked).toEqual([
      'SELECT id, code, name FROM store_locations WHERE is_active = 1 ORDER BY id',
    ]);
  });
});

describe('createLocation', () => {
  it('creates a store inactive and never as the web warehouse, with its audit entry (O4)', async () => {
    const { db, wrote } = fakeDb();
    await expect(
      createLocation(db, { code: 'CENTRO', name: 'Centro' }, ACTOR)
    ).resolves.toEqual({
      id: 12,
      code: 'CENTRO',
      name: 'Centro',
      isWebFulfillment: false,
      isActive: false,
    });
    expect(wrote('INSERT INTO store_locations')[0].sql).toContain(
      'VALUES (?, ?, 0, 0)'
    );
    expect(wrote('INSERT INTO audit_log')[0].params).toEqual(
      expect.arrayContaining(['LOCATION_CREATED', 'store_locations', '12'])
    );
  });

  it('refuses a code already taken, changing nothing', async () => {
    const { db, wrote } = fakeDb();
    await expect(
      createLocation(db, { code: 'NORTE', name: 'Otra' }, ACTOR)
    ).resolves.toBe('LOCATION_CODE_TAKEN');
    expect(wrote('INSERT')).toEqual([]);
  });
});

describe('updateLocation', () => {
  it.each([
    ['an unknown store', 5, { name: 'Nada' }, 'LOCATION_NOT_FOUND'],
    [
      'switching off the web warehouse',
      4,
      { isActive: false },
      'WEB_FULFILLMENT_LOCATION_REQUIRED',
    ],
    [
      'taking the mark off the web warehouse',
      4,
      { isWebFulfillment: false },
      'WEB_FULFILLMENT_LOCATION_REQUIRED',
    ],
    [
      'an inactive store as the web warehouse',
      9,
      { isWebFulfillment: true },
      'WEB_LOCATION_INACTIVE',
    ],
    [
      'the mark for a store switched off in the same request',
      7,
      { isWebFulfillment: true, isActive: false },
      'WEB_LOCATION_INACTIVE',
    ],
  ])('refuses %s, changing nothing', async (_name, id, change, refusal) => {
    const { db, log, wrote } = fakeDb();
    await expect(updateLocation(db, id, change, ACTOR)).resolves.toBe(refusal);
    expect(log[0].sql).toMatch(/FOR UPDATE$/);
    expect([...wrote('UPDATE'), ...wrote('INSERT')]).toEqual([]);
  });

  it('switches on a store, with its audit entry and without asking what is open in it (FC 131 F1)', async () => {
    const { db, wrote } = fakeDb();
    await expect(
      updateLocation(db, 9, { isActive: true }, ACTOR)
    ).resolves.toMatchObject({
      id: 9,
      isActive: true,
      isWebFulfillment: false,
    });
    expect(wrote('UPDATE store_locations')[0].params).toEqual(
      expect.arrayContaining([1, 9])
    );
    expect(wrote('INSERT INTO audit_log')[0].params).toEqual(
      expect.arrayContaining(['LOCATION_UPDATED', 'store_locations', '9'])
    );
    expect(wrote('SELECT EXISTS')).toEqual([]);
  });

  it('moves the mark to another active store: off the old one first, then on the new one (P2)', async () => {
    const { db, wrote } = fakeDb();
    await expect(
      updateLocation(db, 7, { isWebFulfillment: true }, ACTOR)
    ).resolves.toMatchObject({ id: 7, isWebFulfillment: true, isActive: true });
    const [off, on] = wrote('UPDATE store_locations');
    expect(off.sql).toContain('SET is_web_fulfillment = 0');
    expect(on.params).toEqual(['Norte', 1, 1, 7]);
  });

  it('renames the web warehouse without moving its mark, and switches off another store', async () => {
    const renamed = fakeDb();
    await expect(
      updateLocation(renamed.db, 4, { name: 'Bodega Central' }, ACTOR)
    ).resolves.toMatchObject({
      name: 'Bodega Central',
      isWebFulfillment: true,
    });
    expect(renamed.wrote('UPDATE')).toHaveLength(1);
    expect(renamed.wrote('INSERT INTO audit_log')[0].params).toContain(
      'LOCATION_UPDATED'
    );
    const off = fakeDb();
    await expect(
      updateLocation(off.db, 7, { isActive: false }, ACTOR)
    ).resolves.toMatchObject({ isActive: false });
    expect(off.wrote('UPDATE')[0].params).toEqual(['Norte', 0, 0, 7]);
  });

  it.each([
    ['its till open', { open_till: 1 }],
    ['a transfer on its way', { in_transit: 1 }],
    ['orders or returns to finish', { pending: '1' }],
  ])(
    'does not switch off a store with %s, but renames it (FC 131 T1.5)',
    async (_name, open) => {
      const busy = () => fakeDb([], STORES, { ...QUIET, ...open });
      const { db, log, wrote } = busy();
      await expect(
        updateLocation(db, 7, { isActive: false }, ACTOR)
      ).resolves.toBe('LOCATION_HAS_ACTIVE_OPERATIONS');
      // Every store is locked before looking at what is open.
      expect(log[0].sql).toMatch(/FOR UPDATE$/);
      expect([...wrote('UPDATE'), ...wrote('INSERT')]).toEqual([]);
      await expect(
        updateLocation(busy().db, 7, { name: 'Norte 2' }, ACTOR)
      ).resolves.toMatchObject({ name: 'Norte 2', isActive: true });
    }
  );
});

describe('the stores of a person', () => {
  it('gives a person who joins without naming a store the only active one, or asks which (O5)', async () => {
    const one = STORES.filter((store) => store.id !== 7);
    const given = (member: number[], stores: typeof STORES, asked?: number[]) =>
      storesForStaff(fakeDb(member, stores).db, 'u-1', asked);
    await expect(given([], one)).resolves.toEqual([4]);
    await expect(given([], STORES)).resolves.toBe('LOCATION_REQUIRED');
    await expect(given([], STORES, [7])).resolves.toEqual([7]);
    // The stores they already have stay as they are.
    await expect(given([7], STORES)).resolves.toBeUndefined();
  });

  it('reads and writes nothing when the request names none', async () => {
    const { db, log } = fakeDb();
    await expect(namesUnknownLocation(db, undefined)).resolves.toBe(false);
    await replaceUserLocations(db, 'u-1', undefined);
    expect(log).toEqual([]);
  });

  it('knows an unknown or inactive store, and counts a repeated one once', async () => {
    const { db } = fakeDb();
    await expect(namesUnknownLocation(db, [4, 7, 7])).resolves.toBe(false);
    await expect(namesUnknownLocation(db, [4, 9])).resolves.toBe(true);
    await expect(namesUnknownLocation(db, [99])).resolves.toBe(true);
  });

  it('replaces them, each one once', async () => {
    const { db, wrote } = fakeDb();
    await replaceUserLocations(db, 'u-1', [7, 4, 7]);
    expect(wrote('DELETE FROM user_locations')[0].params).toEqual(['u-1']);
    expect(wrote('INSERT INTO user_locations')[0].params).toEqual([
      [
        ['u-1', 7],
        ['u-1', 4],
      ],
    ]);
  });
});
