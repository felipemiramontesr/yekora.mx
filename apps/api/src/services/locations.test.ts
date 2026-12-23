/**
 * FC 127 F0 evidence of the stores: the 8 rows of T1.3, what each person sees, a new
 * store born inactive (O4), activation refused until 4B (P7), exactly one web warehouse (P2) and
 * the stores of a person, which read nothing when the request names none (O1).
 */
import { describe, expect, it } from 'vitest';
import type { TxQuery } from './db';
import { decideLocationAccess } from './locationGates';
import {
  createLocation,
  listLocations,
  namesUnknownLocation,
  replaceUserLocations,
  updateLocation,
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

function fakeDb(member: number[] = []) {
  const log: { sql: string; params: readonly unknown[] }[] = [];
  const db: TxQuery = {
    async query<Row>(sql: string, params: readonly unknown[] = []) {
      log.push({ sql, params });
      if (sql.startsWith('SELECT l.id')) {
        return STORES.map((store) => ({
          ...store,
          member: member.includes(store.id) ? 1 : 0,
        })) as Row[];
      }
      if (sql.startsWith('SELECT id, code')) return STORES as Row[];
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
      'switching on a store (P7)',
      9,
      { isActive: true },
      'LOCATION_ACTIVATION_DEFERRED_4B',
    ],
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
});

describe('the stores of a person', () => {
  it('reads and writes nothing when the request names none, so it works before migration 039 (O1)', async () => {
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
