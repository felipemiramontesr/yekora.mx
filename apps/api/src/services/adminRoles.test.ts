/**
 * FC 072 F1 and FC 089 F0 evidence of the roles and the matrix: the 8 rows of 089 T1.1 and the 16
 * of 089 T1.2, the owner with every power of FC 072 and the administrator only downwards with
 * permissions it holds, the system roles that stay as they are, the invariants of the matrix
 * (072 T2.7) and the audit with who acted (089 T2.4).
 */
import { describe, expect, it } from 'vitest';
import { PERMISSIONS } from '../lib/permissions';
import { createRole, listRoles, patchRole } from './adminRoles';
import type { TxQuery } from './db';
import { decideRoleMutation } from './staffGates';

const OWNER = {
  userId: 'owner-1',
  roles: ['owner', 'customer'],
  permissions: ['account:self', 'roles:manage', 'sellers:manage'],
  totpEnabled: true,
  ip: '203.0.113.9',
};
const ADMIN = {
  userId: 'admin-1',
  roles: ['admin', 'customer'],
  permissions: [
    'account:self',
    'orders:manage',
    'orders:read',
    'sellers:manage',
    'users:manage',
  ],
  totpEnabled: true,
  ip: '203.0.113.10',
};
/** Someone of the staff below the administrators: it reaches no role. */
const SELLER = {
  ...ADMIN,
  userId: 'seller-1',
  roles: ['staff_orders', 'customer'],
  permissions: ['account:self', 'orders:read', 'sellers:manage'],
};

/** What the fake database answers. */
interface Scenario {
  taken: boolean;
  system: number | null;
  row: Record<string, unknown>;
  list: Record<string, unknown>[];
}

/** A role of support an administrator may give, with permissions the administrator holds. */
const BODEGA = {
  id: 'bodega',
  name: 'Bodega',
  description: null,
  is_active: 1,
  is_system: 0,
  assignable_by_admin: 1,
  permissions: 'account:self,orders:read',
};

function fakeDb(over: Partial<Scenario> = {}) {
  const s: Scenario = {
    taken: false,
    system: 0,
    row: BODEGA,
    list: [],
    ...over,
  };
  const log: { sql: string; params: readonly unknown[] }[] = [];
  async function query<Row>(
    sql: string,
    params: readonly unknown[] = []
  ): Promise<Row[]> {
    log.push({ sql, params });
    if (sql.startsWith('SELECT id FROM roles WHERE id = ?')) {
      return (s.taken ? [{ id: 'bodega' }] : []) as Row[];
    }
    if (sql.startsWith('SELECT is_system FROM roles')) {
      return (s.system === null ? [] : [{ is_system: s.system }]) as Row[];
    }
    if (sql.startsWith('SELECT r.id, r.name') && params.length === 0) {
      return s.list as Row[];
    }
    if (sql.startsWith('SELECT r.id, r.name')) return [s.row] as Row[];
    return { affectedRows: 1 } as unknown as Row[];
  }
  const db: TxQuery = { query };
  const wrote = (opening: string) =>
    log.filter((entry) => entry.sql.startsWith(opening));
  return { db, wrote };
}

/** Every combination of `count` truth values, ⊤ first, as the tables write them. */
const combinations = (count: number) =>
  Array.from({ length: 2 ** count }, (_unused, index) =>
    Array.from(
      { length: count },
      (_bit, position) => ((index >> (count - 1 - position)) & 1) === 0
    )
  );
const labelOf = (bits: readonly boolean[]) =>
  bits.map((bit) => (bit ? '⊤' : '⊥')).join('');

/** The row a gate gives: the first input that fails, in the order of the table. */
function expected(bits: readonly boolean[], codes: readonly string[]) {
  const failed = bits.findIndex((bit) => !bit);
  return failed === -1 ? 'ROLE_MUTATION_PERMITTED_200' : codes[failed];
}

describe('089 T1.1 · SupportRoleCreateGate(A, F, E), the 8 rows', () => {
  const ROWS = combinations(3).map((bits) => ({
    label: labelOf(bits),
    bits,
    code: expected(bits, [
      'OWNER_ONLY_FORBIDDEN_403',
      'ADMIN_SCOPE_FORBIDDEN_403',
      'PERMISSION_ESCALATION_FORBIDDEN_403',
    ]),
  }));

  it.each(ROWS)('$label → $code', ({ bits, code }) => {
    const [authorized, inScope, withinActor] = bits;
    expect(
      decideRoleMutation({ authorized, notSystem: true, inScope, withinActor })
    ).toBe(code);
  });

  it('permits in exactly one row', () => {
    expect(
      ROWS.filter((row) => row.code === 'ROLE_MUTATION_PERMITTED_200')
    ).toHaveLength(1);
  });
});

describe('089 T1.2 · SupportRolePatchGate(A, S, D, E), the 16 rows', () => {
  const ROWS = combinations(4).map((bits) => ({
    label: labelOf(bits),
    bits,
    code: expected(bits, [
      'OWNER_ONLY_FORBIDDEN_403',
      'SYSTEM_ROLE_PROTECTED_403',
      'ADMIN_SCOPE_FORBIDDEN_403',
      'PERMISSION_ESCALATION_FORBIDDEN_403',
    ]),
  }));

  it.each(ROWS)('$label → $code', ({ bits, code }) => {
    const [authorized, notSystem, inScope, withinActor] = bits;
    expect(
      decideRoleMutation({ authorized, notSystem, inScope, withinActor })
    ).toBe(code);
  });

  it('permits in exactly one row', () => {
    expect(
      ROWS.filter((row) => row.code === 'ROLE_MUTATION_PERMITTED_200')
    ).toHaveLength(1);
  });
});

describe('listRoles', () => {
  it('lists the roles with their permissions, and the catalog the matrix is made of', async () => {
    const { db } = fakeDb({
      list: [
        {
          id: 'owner',
          name: 'Dueño',
          description: 'Todo',
          is_active: '1',
          is_system: '1',
          assignable_by_admin: '0',
          permissions: 'account:self,roles:manage',
        },
        {
          id: 'empty',
          name: 'Vacío',
          description: null,
          is_active: 0,
          is_system: 0,
          assignable_by_admin: 1,
          permissions: null,
        },
      ],
    });
    const { items, catalog } = await listRoles(db);
    expect(items[0]).toEqual({
      id: 'owner',
      name: 'Dueño',
      description: 'Todo',
      isActive: true,
      isSystem: true,
      assignableByAdmin: false,
      permissions: ['account:self', 'roles:manage'],
    });
    expect(items[1]).toMatchObject({ isActive: false, permissions: [] });
    expect(catalog).toEqual([...PERMISSIONS].sort());
  });
});

describe('createRole', () => {
  const NEW = {
    id: 'bodega',
    name: 'Bodega',
    permissions: ['account:self', 'orders:read'],
    assignableByAdmin: true,
  };
  const create = (
    input: Partial<typeof NEW> & { description?: string },
    actor: typeof OWNER = OWNER,
    over: Partial<Scenario> = {}
  ) => {
    const harness = fakeDb(over);
    return {
      harness,
      result: createRole(harness.db, { ...NEW, ...input }, actor),
    };
  };

  it('lets the owner create a role of support with its matrix and audits it', async () => {
    const { harness, result } = create({ description: 'Almacén' });
    await expect(result).resolves.toMatchObject({ id: 'bodega' });
    expect(harness.wrote('INSERT INTO roles')[0].params).toEqual([
      'bodega',
      'Bodega',
      'Almacén',
      1,
    ]);
    expect(harness.wrote('INSERT INTO role_permissions')[0].params).toEqual([
      [
        ['bodega', 'account:self'],
        ['bodega', 'orders:read'],
      ],
    ]);
    expect(harness.wrote('INSERT INTO audit_log')[0].params).toContain(
      'ROLE_CREATED'
    );
  });

  it('records a role that an administrator may not give, and no description as nothing', async () => {
    const { harness } = create({ assignableByAdmin: false });
    await createRole(harness.db, { ...NEW, assignableByAdmin: false }, OWNER);
    expect(harness.wrote('INSERT INTO roles')[0].params).toEqual([
      'bodega',
      'Bodega',
      null,
      0,
    ]);
  });

  it('lets an administrator create a role below it, with permissions it holds, and audits who acted', async () => {
    const { harness, result } = create({}, ADMIN);
    await expect(result).resolves.toMatchObject({ id: 'bodega' });
    expect(harness.wrote('INSERT INTO roles')[0].params).toEqual([
      'bodega',
      'Bodega',
      null,
      1,
    ]);
    expect(
      String(harness.wrote('INSERT INTO audit_log')[0].params[5])
    ).toContain('"actorRole":"admin"');
  });

  it('keeps a role an administrator creates within its own gift (ADMIN_SCOPE_FORBIDDEN)', async () => {
    const { harness, result } = create({ assignableByAdmin: false }, ADMIN);
    await expect(result).resolves.toBe('ADMIN_SCOPE_FORBIDDEN');
    expect(harness.wrote('INSERT')).toEqual([]);
  });

  it.each([
    ['a permission it does not hold', ['account:self', 'inventory:write']],
    ['sellers:manage, of government', ['account:self', 'sellers:manage']],
    ['users:manage, of government', ['account:self', 'users:manage']],
  ])(
    'refuses an administrator that would give %s (PERMISSION_ESCALATION_FORBIDDEN)',
    async (_name, permissions) => {
      const { harness, result } = create({ permissions }, ADMIN);
      await expect(result).resolves.toBe('PERMISSION_ESCALATION_FORBIDDEN');
      expect(harness.wrote('INSERT')).toEqual([]);
    }
  );

  it.each([
    ['someone below the administrators', SELLER],
    [
      'an owner without roles:manage',
      { ...OWNER, permissions: ['account:self'] },
    ],
    [
      'an administrator without users:manage',
      {
        ...ADMIN,
        permissions: ADMIN.permissions.filter((p) => p !== 'users:manage'),
      },
    ],
    [
      'an administrator without sellers:manage',
      {
        ...ADMIN,
        permissions: ADMIN.permissions.filter((p) => p !== 'sellers:manage'),
      },
    ],
    ['an owner without the second factor', { ...OWNER, totpEnabled: false }],
    [
      'an administrator without the second factor',
      { ...ADMIN, totpEnabled: false },
    ],
  ])('refuses %s (OWNER_ONLY_FORBIDDEN)', async (_name, actor) => {
    await expect(create({}, actor).result).resolves.toBe(
      'OWNER_ONLY_FORBIDDEN'
    );
  });

  it.each(['owner', 'admin', 'customer', 'staff_orders', 'staff_catalog'])(
    'refuses the slug %s, which belongs to the system',
    async (id) => {
      await expect(create({ id }).result).resolves.toBe('ROLE_ID_RESERVED');
    }
  );

  it('refuses a slug that is taken', async () => {
    await expect(create({}, OWNER, { taken: true }).result).resolves.toBe(
      'ROLE_ALREADY_EXISTS'
    );
  });

  it.each([
    ['gives roles:manage', ['account:self', 'roles:manage']],
    [
      'gives users:manage to a role that is not the administrator',
      ['account:self', 'users:manage'],
    ],
    [
      'gives cash for a cancelled card to a role that is not the administrator (FC 126)',
      ['account:self', 'returns:override_cancelled_card'],
    ],
    [
      'gives the stores to a role that is not the administrator (FC 127)',
      ['account:self', 'locations:manage'],
    ],
    ['leaves out account:self', ['orders:read']],
    ['names a permission outside the catalog', ['account:self', 'ghost:power']],
  ])('refuses a matrix that %s (T2.7)', async (_name, permissions) => {
    const { harness, result } = create({ permissions });
    await expect(result).resolves.toBe('MATRIX_INVARIANT_VIOLATED');
    expect(harness.wrote('INSERT')).toEqual([]);
  });
});

describe('patchRole', () => {
  const patch = (
    id: string,
    input: Parameters<typeof patchRole>[2],
    actor: typeof OWNER = OWNER,
    over: Partial<Scenario> = {}
  ) => {
    const harness = fakeDb(over);
    return { harness, result: patchRole(harness.db, id, input, actor) };
  };

  it('edits the name, the state and the matrix of a role, and audits before and after', async () => {
    const { harness, result } = patch('bodega', {
      name: 'Bodega y envíos',
      description: 'Nuevo',
      isActive: false,
      assignableByAdmin: false,
      permissions: ['account:self', 'orders:manage'],
    });
    await expect(result).resolves.toMatchObject({ id: 'bodega' });
    expect(harness.wrote('UPDATE roles')[0].params).toEqual([
      'Bodega y envíos',
      'Nuevo',
      0,
      0,
      'bodega',
    ]);
    expect(harness.wrote('DELETE FROM role_permissions')).toHaveLength(1);
    expect(harness.wrote('INSERT INTO role_permissions')).toHaveLength(1);
    expect(harness.wrote('INSERT INTO audit_log')[0].params).toContain(
      'ROLE_UPDATED'
    );
  });

  it('changes only what it is told: the rest of the columns stay and the matrix is not rewritten', async () => {
    const { harness, result } = patch('bodega', { isActive: true });
    await expect(result).resolves.toMatchObject({ id: 'bodega' });
    expect(harness.wrote('UPDATE roles')[0].params).toEqual([
      null,
      null,
      1,
      null,
      'bodega',
    ]);
    expect(harness.wrote('DELETE FROM role_permissions')).toEqual([]);
  });

  it('lets the owner edit the matrix of the administrator, which may hold users:manage', async () => {
    const { result } = patch('admin', {
      permissions: ['account:self', 'users:manage', 'sellers:manage'],
    });
    await expect(result).resolves.toMatchObject({ id: 'bodega' });
  });

  it('refuses a role of the system (owner, customer): SYSTEM_ROLE_PROTECTED', async () => {
    const { harness, result } = patch('owner', { name: 'Otro' }, OWNER, {
      system: 1,
    });
    await expect(result).resolves.toBe('SYSTEM_ROLE_PROTECTED');
    expect(harness.wrote('UPDATE roles')).toEqual([]);
  });

  it('refuses anyone outside the hierarchy before it even looks at the role', async () => {
    for (const actor of [SELLER, { ...OWNER, totpEnabled: false }]) {
      const { harness, result } = patch('bodega', { name: 'X1' }, actor);
      await expect(result).resolves.toBe('OWNER_ONLY_FORBIDDEN');
      expect(harness.wrote('SELECT is_system')).toEqual([]);
    }
  });

  it('knows no role that does not exist', async () => {
    await expect(
      patch('nada', { name: 'X1' }, OWNER, { system: null }).result
    ).resolves.toBe('ROLE_NOT_FOUND');
  });

  it('lets an administrator edit a role below it, within its permissions, and audits who acted', async () => {
    const { harness, result } = patch(
      'bodega',
      { isActive: false, permissions: ['account:self', 'orders:manage'] },
      ADMIN
    );
    await expect(result).resolves.toMatchObject({ id: 'bodega' });
    expect(harness.wrote('UPDATE roles')).toHaveLength(1);
    expect(
      String(harness.wrote('INSERT INTO audit_log')[0].params[5])
    ).toContain('"actorRole":"admin"');
  });

  it.each([
    ['the role admin', 'admin', {}, {}],
    [
      'a role it may not give',
      'bodega',
      {},
      { row: { ...BODEGA, assignable_by_admin: 0 } },
    ],
    [
      'taking a role out of its gift',
      'bodega',
      { assignableByAdmin: false },
      {},
    ],
  ] as const)(
    'keeps an administrator off %s (ADMIN_SCOPE_FORBIDDEN)',
    async (_name, id, input, over) => {
      const { harness, result } = patch(id, input, ADMIN, over);
      await expect(result).resolves.toBe('ADMIN_SCOPE_FORBIDDEN');
      expect(harness.wrote('UPDATE roles')).toEqual([]);
    }
  );

  it.each([
    [
      'a role that already holds a permission it lacks',
      {},
      { row: { ...BODEGA, permissions: 'account:self,inventory:write' } },
    ],
    [
      'a permission it does not hold',
      { permissions: ['account:self', 'inventory:write'] },
      {},
    ],
    [
      'a permission of government',
      { permissions: ['account:self', 'sellers:manage'] },
      {},
    ],
  ] as const)(
    'refuses an administrator over %s (PERMISSION_ESCALATION_FORBIDDEN)',
    async (_name, input, over) => {
      const { harness, result } = patch('bodega', input, ADMIN, over);
      await expect(result).resolves.toBe('PERMISSION_ESCALATION_FORBIDDEN');
      expect(harness.wrote('UPDATE roles')).toEqual([]);
    }
  );

  it('keeps an administrator off a role of the system too', async () => {
    await expect(
      patch('owner', { name: 'Otro' }, ADMIN, { system: 1 }).result
    ).resolves.toBe('SYSTEM_ROLE_PROTECTED');
  });

  it('keeps the administrator role out of its own gift and switched on', async () => {
    await expect(
      patch('admin', { assignableByAdmin: true }).result
    ).resolves.toBe('ROLE_INVARIANT_VIOLATED');
    await expect(patch('admin', { isActive: false }).result).resolves.toBe(
      'ROLE_INVARIANT_VIOLATED'
    );
  });

  it('refuses a matrix that breaks an invariant, and writes nothing (T2.7)', async () => {
    const { harness, result } = patch('bodega', {
      permissions: ['account:self', 'roles:manage'],
    });
    await expect(result).resolves.toBe('MATRIX_INVARIANT_VIOLATED');
    expect(harness.wrote('UPDATE roles')).toEqual([]);
  });
});
