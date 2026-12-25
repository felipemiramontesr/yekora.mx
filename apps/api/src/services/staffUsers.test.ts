/**
 * FC 072 F1 and FC 089 F0 evidence of the staff: the 8 rows of T1.1, the hierarchy Dueño ›
 * Administrador › Vendedor (T2.2) with an administrator that only gives roles within its own
 * permissions (089 T1.3), the owner that nothing reaches (T2.1), the access that ends with a switch off
 * or a change of roles (T2.3), no password for a new account (T2.4) and the audit (T2.5).
 */
import { describe, expect, it } from 'vitest';
import type { TxQuery } from './db';
import { decideResendInvite, decideStaffMutation } from './staffGates';
import {
  createStaff,
  listStaff,
  resendStaffInvite,
  updateStaff,
} from './staffUsers';

const NOW = new Date('2026-11-24T18:00:00.000Z');
const KEY = Buffer.alloc(32, 7);

const OWNER = {
  userId: 'owner-1',
  roles: ['owner', 'customer'],
  permissions: ['account:self', 'roles:manage', 'users:manage'],
  totpEnabled: true,
  ip: '203.0.113.9',
};
const ADMIN = {
  userId: 'admin-1',
  roles: ['admin', 'customer'],
  permissions: [
    'account:self',
    'catalog:write',
    'orders:read',
    'sellers:manage',
    'users:manage',
  ],
  totpEnabled: true,
  ip: '203.0.113.9',
};
const SELLER = {
  userId: 'seller-1',
  roles: ['staff_orders', 'customer'],
  permissions: ['account:self', 'orders:read'],
  totpEnabled: true,
  ip: '203.0.113.11',
};

/** The roles of the catalog as the check reads them. */
const CATALOG = [
  { id: 'admin', is_active: 1, assignable_by_admin: 0 },
  { id: 'staff_orders', is_active: 1, assignable_by_admin: 1 },
  { id: 'staff_catalog', is_active: 1, assignable_by_admin: 1 },
  { id: 'retired', is_active: 0, assignable_by_admin: 1 },
  { id: 'bodega', is_active: 1, assignable_by_admin: 1 },
  { id: 'gerente', is_active: 1, assignable_by_admin: 1 },
  { id: 'owner', is_active: 1, assignable_by_admin: 0 },
  { id: 'customer', is_active: 1, assignable_by_admin: 0 },
];

interface Scenario {
  /** The active stores, and those where the person already works (FC 127 O5). */
  stores: number[];
  works: number[];
  /** The id of the account with the e-mail, or null when there is none. */
  existing: string | null;
  /** The roles that account holds. */
  held: string[];
  /** The account as the panel reads it after the write. */
  roles: string;
  isActive: number;
  list: Record<string, unknown>[];
  /** Whether the account turned on its second factor. */
  totp: number;
  /** What the audit says of its password: completed resets and the `created` of its invitation. */
  audit: { resets: number; created: string | null };
}

/** The matrix of each role, as the check of FC 089 T1.3 reads it. */
const MATRIX: Readonly<Record<string, readonly string[]>> = {
  staff_orders: ['account:self', 'orders:read'],
  staff_catalog: ['account:self', 'catalog:write'],
  // A role of support an administrator may give that holds a permission the administrator lacks.
  bodega: ['account:self', 'inventory:write'],
  // A role of support an administrator may give that holds a permission of government.
  gerente: ['account:self', 'sellers:manage'],
};

function fakeDb(over: Partial<Scenario> = {}) {
  const s: Scenario = {
    existing: null,
    held: [],
    roles: 'customer,staff_orders',
    isActive: 1,
    list: [],
    totp: 0,
    audit: { resets: 0, created: 'true' },
    stores: [4],
    works: [],
    ...over,
  };
  const log: { sql: string; params: readonly unknown[] }[] = [];
  const row = {
    id: 'u-1',
    email: 'ana@example.test',
    full_name: 'Ana',
    is_active: 1,
    created_at: NOW,
    totp_enabled: 0,
    location_ids: null,
  };
  async function query<Row>(
    sql: string,
    params: readonly unknown[] = []
  ): Promise<Row[]> {
    log.push({ sql, params });
    if (
      sql.startsWith('SELECT id, is_active, assignable_by_admin FROM roles')
    ) {
      const wanted = (params[0] as string[]) ?? [];
      return CATALOG.filter((item) => wanted.includes(item.id)) as Row[];
    }
    if (sql.startsWith('SELECT permission_id FROM role_permissions')) {
      const wanted = params[0] as string[];
      return wanted.flatMap((role) =>
        (MATRIX[role] ?? []).map((permission_id) => ({ permission_id }))
      ) as Row[];
    }
    if (sql.startsWith('SELECT id FROM users WHERE email')) {
      return (s.existing === null ? [] : [{ id: s.existing }]) as Row[];
    }
    if (sql.startsWith('SELECT l.id, l.code')) {
      return s.stores.map((id) => ({
        id,
        is_active: 1,
        member: s.works.includes(id) ? 1 : 0,
      })) as Row[];
    }
    if (sql.startsWith('SELECT id FROM store_locations')) {
      // Store 4 is the only active one.
      return (params[0] as number[])
        .filter((id) => id === 4)
        .map((id) => ({ id })) as Row[];
    }
    if (sql.startsWith('SELECT role_id FROM user_roles')) {
      return s.held.map((role_id) => ({ role_id })) as Row[];
    }
    if (sql.startsWith('SELECT u.id, u.email, u.full_name')) {
      if (params.length === 0) return s.list as Row[];
      return [
        { ...row, roles: s.roles, is_active: s.isActive, totp_enabled: s.totp },
      ] as Row[];
    }
    if (sql.startsWith('SELECT (SELECT COUNT(*) FROM audit_log')) {
      return [s.audit] as Row[];
    }
    return { affectedRows: 1 } as unknown as Row[];
  }
  const db: TxQuery = { query };
  const wrote = (opening: string) =>
    log.filter((entry) => entry.sql.startsWith(opening));
  return { db, log, wrote };
}

describe('T1.1 · StaffUserMutationGate(P, T, V), the 8 rows', () => {
  const rows = [
    [true, true, true, 'MUTATION_PERMITTED_200'],
    [true, true, false, 'VALIDATION_OR_2FA_FAILED_400'],
    [true, false, true, 'TARGET_ROLE_FORBIDDEN_403'],
    [true, false, false, 'TARGET_ROLE_FORBIDDEN_403'],
    [false, true, true, 'ACTOR_UNAUTHORIZED_403'],
    [false, true, false, 'ACTOR_UNAUTHORIZED_403'],
    [false, false, true, 'ACTOR_UNAUTHORIZED_403'],
    [false, false, false, 'ACTOR_UNAUTHORIZED_403'],
  ] as const;

  it.each(rows)(
    'P=%s T=%s V=%s → %s',
    (privileged, rolePermitted, valid, code) => {
      expect(decideStaffMutation({ privileged, rolePermitted, valid })).toBe(
        code
      );
    }
  );
});

describe('listStaff (T2.2: an administrator does not see the owner or the administrators)', () => {
  const LISTED = [
    {
      id: 'u-1',
      email: 'ana@example.test',
      full_name: 'Ana',
      is_active: '1',
      created_at: NOW,
      roles: 'customer,staff_orders',
      totp_enabled: '1',
      location_ids: '4,7',
    },
    {
      id: 'u-2',
      email: 'leo@example.test',
      full_name: 'Leo',
      is_active: '1',
      created_at: NOW,
      roles: 'customer,staff_orders',
      totp_enabled: '0',
      location_ids: null,
    },
  ];

  it('gives the owner the staff and an administrator the staff it may give', async () => {
    const owner = fakeDb({ list: LISTED });
    await expect(listStaff(owner.db, true)).resolves.toEqual([
      {
        id: 'u-1',
        email: 'ana@example.test',
        fullName: 'Ana',
        roles: ['customer', 'staff_orders'],
        isActive: true,
        totpEnabled: true,
        createdAt: NOW.toISOString(),
        // FC 131: the stores each person works in, so the panel never replaces them blindly.
        locationIds: [4, 7],
      },
      expect.objectContaining({ id: 'u-2', locationIds: [] }),
    ]);
    expect(owner.log[0].sql).not.toContain('assignable_by_admin');
    const admin = fakeDb({ list: [] });
    await expect(listStaff(admin.db, false)).resolves.toEqual([]);
    expect(admin.log[0].sql).toContain('r.assignable_by_admin = 0');
  });
});

describe('createStaff', () => {
  const create = (
    actor: typeof OWNER,
    roles: string[],
    over: Partial<Scenario> = {},
    email = 'ana@example.test'
  ) => {
    const harness = fakeDb(over);
    return {
      harness,
      result: createStaff(
        harness.db,
        { email, fullName: 'Ana', roles, totpKey: KEY, now: NOW },
        actor
      ),
    };
  };

  it('lets the owner bring in an administrator: a new account with no password, a link mailed and an audit entry (T2.4, T2.5)', async () => {
    const { harness, result } = create(OWNER, ['admin']);
    await expect(result).resolves.toMatchObject({
      id: 'u-1',
      roles: ['customer', 'staff_orders'],
    });
    const born = harness.wrote('INSERT INTO users')[0];
    expect(born.params[1]).toBe('ana@example.test');
    expect(String(born.params[2])).toMatch(/^\$argon2id\$/);
    expect(harness.wrote('INSERT IGNORE INTO user_roles')[0].params).toEqual([
      [
        [expect.any(String), 'customer'],
        [expect.any(String), 'admin'],
      ],
    ]);
    const [mail] = harness.wrote('INSERT INTO outbox_events');
    // FC 100 T0.1: its own invitation, never the mail of «¿Olvidaste tu contraseña?».
    expect(mail.params[0]).toBe('STAFF_INVITED');
    expect(JSON.parse(String(mail.params[1]))).toMatchObject({
      roles: ['admin'],
      existing: false,
      token: expect.stringMatching(/^v1:/),
    });
    // FC 100 O2: the link of an invitation lasts 24 hours.
    const link = harness.wrote('INSERT INTO password_reset_tokens')[0];
    expect((link.params[2] as Date).getTime() - NOW.getTime()).toBe(
      24 * 60 * 60_000
    );
    expect(harness.wrote('INSERT INTO audit_log')[0].params).toContain(
      'STAFF_CREATED'
    );
  });

  it('lets an administrator bring in a seller and a support role', async () => {
    const { result } = create(ADMIN, ['staff_orders', 'staff_catalog']);
    await expect(result).resolves.toMatchObject({ id: 'u-1' });
  });

  it('refuses an administrator who reaches for the administrator role: ADMIN_CANNOT_ELEVATE_ADMIN (T2.2)', async () => {
    const { harness, result } = create(ADMIN, ['admin']);
    await expect(result).resolves.toBe('ADMIN_CANNOT_ELEVATE_ADMIN');
    expect(harness.wrote('INSERT')).toEqual([]);
  });

  it.each([
    ['a permission it does not hold', 'bodega'],
    ['a permission of government', 'gerente'],
  ])(
    'refuses an administrator giving a role with %s (089 T1.3 P)',
    async (_name, role) => {
      const { harness, result } = create(ADMIN, ['staff_orders', role]);
      await expect(result).resolves.toBe('ADMIN_CANNOT_ELEVATE_ADMIN');
      expect(harness.wrote('INSERT')).toEqual([]);
    }
  );

  it('lets the owner give a role with permissions no administrator holds (089 T1.3 O)', async () => {
    await expect(create(OWNER, ['bodega']).result).resolves.toMatchObject({
      id: 'u-1',
    });
  });

  it.each([['owner'], ['customer']])(
    'refuses the owner giving %s, which this panel never gives',
    async (role) => {
      await expect(create(OWNER, [role]).result).resolves.toBe(
        'TARGET_ROLE_FORBIDDEN'
      );
    }
  );

  it('refuses a role that does not exist or is retired, and one of the staff without the privilege', async () => {
    await expect(create(OWNER, ['nope']).result).resolves.toBe(
      'ROLE_NOT_FOUND'
    );
    await expect(create(OWNER, ['retired']).result).resolves.toBe(
      'ROLE_NOT_FOUND'
    );
    await expect(create(SELLER, ['staff_orders']).result).resolves.toBe(
      'ACTOR_UNAUTHORIZED'
    );
    await expect(
      create({ ...OWNER, totpEnabled: false }, ['staff_orders']).result
    ).resolves.toBe('VALIDATION_OR_2FA_FAILED');
  });

  it('brings in an existing buyer: switched on and with its access ended so no session inherits the roles', async () => {
    const { harness, result } = create(OWNER, ['staff_orders'], {
      existing: 'u-1',
      held: ['customer'],
    });
    await expect(result).resolves.toMatchObject({ id: 'u-1' });
    expect(harness.wrote('INSERT INTO users')).toEqual([]);
    expect(harness.wrote('UPDATE users SET is_active = 1')[0].params).toEqual([
      'u-1',
    ]);
    expect(harness.wrote('DELETE FROM user_sessions')).toHaveLength(1);
    expect(harness.wrote('DELETE FROM user_trusted_devices')).toHaveLength(1);
    // FC 100 O4: the invitation tells a buyer to sign in with the password it already has.
    const [mail] = harness.wrote('INSERT INTO outbox_events');
    expect(JSON.parse(String(mail.params[1]))).toMatchObject({
      roles: ['staff_orders'],
      existing: true,
    });
  });

  it('never touches the owner, and an account already in the staff is a conflict', async () => {
    await expect(
      create(OWNER, ['staff_orders'], {
        existing: 'u-9',
        held: ['owner', 'customer'],
      }).result
    ).resolves.toBe('OWNER_IMMUTABLE');
    await expect(
      create(OWNER, ['staff_orders'], {
        existing: 'u-9',
        held: ['customer', 'staff_catalog'],
      }).result
    ).resolves.toBe('STAFF_ALREADY_EXISTS');
  });
});

describe('updateStaff', () => {
  const update = (
    actor: typeof OWNER,
    input: { isActive?: boolean; roles?: string[] },
    held: string[],
    over: Partial<Scenario> = {}
  ) => {
    const harness = fakeDb({ held, ...over });
    return {
      harness,
      result: updateStaff(harness.db, { id: 'u-1', ...input }, actor),
    };
  };

  it('switches an account off and ends its sessions and devices in the same transaction (T2.3)', async () => {
    const { harness, result } = update(
      ADMIN,
      { isActive: false },
      ['customer', 'staff_orders'],
      { isActive: 0 }
    );
    await expect(result).resolves.toMatchObject({ isActive: false });
    expect(harness.wrote('UPDATE users SET is_active = ?')[0].params).toEqual([
      0,
      'u-1',
    ]);
    expect(harness.wrote('DELETE FROM user_sessions')).toHaveLength(1);
    expect(harness.wrote('DELETE FROM user_trusted_devices')).toHaveLength(1);
    expect(harness.wrote('INSERT INTO audit_log')[0].params).toContain(
      'STAFF_UPDATED'
    );
  });

  it('switching on does not end the access', async () => {
    const { harness } = update(ADMIN, { isActive: true }, [
      'customer',
      'staff_orders',
    ]);
    await expect(
      updateStaff(harness.db, { id: 'u-1', isActive: true }, ADMIN)
    ).resolves.toMatchObject({ id: 'u-1' });
    expect(harness.wrote('DELETE FROM user_sessions')).toEqual([]);
  });

  it('replaces the roles, keeps the buyer one and ends the access', async () => {
    const { harness, result } = update(OWNER, { roles: ['staff_catalog'] }, [
      'customer',
      'staff_orders',
    ]);
    await expect(result).resolves.toMatchObject({ id: 'u-1' });
    expect(harness.wrote('DELETE FROM user_roles')[0].sql).toContain(
      "role_id <> 'customer'"
    );
    expect(harness.wrote('INSERT IGNORE INTO user_roles')[0].params).toEqual([
      [['u-1', 'staff_catalog']],
    ]);
    expect(harness.wrote('DELETE FROM user_sessions')).toHaveLength(1);
  });

  it('refuses the owner account to everyone, the owner included (T2.1)', async () => {
    for (const actor of [OWNER, ADMIN]) {
      const { harness, result } = update(actor, { isActive: false }, [
        'owner',
        'customer',
      ]);
      await expect(result).resolves.toBe('OWNER_IMMUTABLE');
      expect(harness.wrote('UPDATE')).toEqual([]);
    }
  });

  it('refuses an administrator who reaches an administrator or gives a role it cannot (T2.2)', async () => {
    await expect(
      update(ADMIN, { isActive: false }, ['admin', 'customer']).result
    ).resolves.toBe('ADMIN_CANNOT_ELEVATE_ADMIN');
    await expect(
      update(ADMIN, { roles: ['admin'] }, ['customer', 'staff_orders']).result
    ).resolves.toBe('ADMIN_CANNOT_ELEVATE_ADMIN');
  });

  it('keeps an administrator off an account whose role holds more than it does (089 T1.3)', async () => {
    const { harness, result } = update(ADMIN, { isActive: false }, [
      'customer',
      'bodega',
    ]);
    await expect(result).resolves.toBe('ADMIN_CANNOT_ELEVATE_ADMIN');
    expect(harness.wrote('UPDATE')).toEqual([]);
    await expect(
      update(ADMIN, { roles: ['gerente'] }, ['customer', 'staff_orders']).result
    ).resolves.toBe('ADMIN_CANNOT_ELEVATE_ADMIN');
  });

  it('reads no matrix when an account of the staff holds only retired roles', async () => {
    const { harness, result } = update(ADMIN, { isActive: true }, [
      'customer',
      'retired',
    ]);
    await expect(result).resolves.toMatchObject({ id: 'u-1' });
    expect(harness.wrote('SELECT permission_id')).toEqual([]);
  });

  it('knows no buyer and no unknown account as staff: 404 USER_NOT_FOUND', async () => {
    await expect(
      update(OWNER, { isActive: false }, ['customer']).result
    ).resolves.toBe('USER_NOT_FOUND');
    await expect(update(OWNER, { isActive: false }, []).result).resolves.toBe(
      'USER_NOT_FOUND'
    );
  });

  it('refuses a role that does not exist and an actor outside the hierarchy', async () => {
    await expect(
      update(OWNER, { roles: ['nope'] }, ['customer', 'staff_orders']).result
    ).resolves.toBe('ROLE_NOT_FOUND');
    await expect(
      update(SELLER, { isActive: false }, ['customer', 'staff_orders']).result
    ).resolves.toBe('ACTOR_UNAUTHORIZED');
  });
});

describe('FC 100 T1.4 · StaffInviteResendEligibilityGate(S, A, P), the 8 rows', () => {
  const rows = [
    [true, true, true, 'STAFF_INVITE_RESENT'],
    [true, true, false, 'STAFF_ALREADY_ONBOARDED'],
    [true, false, true, 'STAFF_INACTIVE'],
    [true, false, false, 'STAFF_INACTIVE'],
    [false, true, true, 'STAFF_NOT_ELIGIBLE'],
    [false, true, false, 'STAFF_NOT_ELIGIBLE'],
    [false, false, true, 'STAFF_NOT_ELIGIBLE'],
    [false, false, false, 'STAFF_NOT_ELIGIBLE'],
  ] as const;

  it.each(rows)('S=%s A=%s P=%s → %s', (staff, active, pending, code) => {
    expect(decideResendInvite({ staff, active, pending })).toBe(code);
  });
});

describe('resendStaffInvite (FC 100 O1, T1.4, T2.1)', () => {
  const resend = (actor: typeof OWNER, over: Partial<Scenario> = {}) => {
    const harness = fakeDb({ held: ['customer', 'staff_orders'], ...over });
    return {
      harness,
      result: resendStaffInvite(
        harness.db,
        { id: 'u-1', totpKey: KEY, now: NOW },
        actor
      ),
    };
  };

  it('spends the earlier links, mails a new 24-hour invitation and audits the resend', async () => {
    const { harness, result } = resend(OWNER);
    await expect(result).resolves.toMatchObject({
      id: 'u-1',
      totpEnabled: false,
    });
    const writes = harness.log.map((entry) => entry.sql);
    const spent = writes.findIndex((sql) =>
      sql.startsWith('UPDATE password_reset_tokens SET consumed_at')
    );
    const opened = writes.findIndex((sql) =>
      sql.startsWith('INSERT INTO password_reset_tokens')
    );
    expect(spent).toBeGreaterThan(-1);
    expect(opened).toBeGreaterThan(spent);
    expect(
      harness.wrote('UPDATE password_reset_tokens SET consumed_at')[0].params
    ).toEqual([NOW, 'u-1']);
    const [mail] = harness.wrote('INSERT INTO outbox_events');
    expect(mail.params[0]).toBe('STAFF_INVITED');
    expect(JSON.parse(String(mail.params[1]))).toMatchObject({
      userId: 'u-1',
      roles: ['staff_orders'],
      existing: false,
    });
    expect(harness.wrote('INSERT INTO audit_log')[0].params).toContain(
      'STAFF_INVITE_RESENT'
    );
  });

  it.each([
    ['a completed reset', { resets: 1, created: 'true' }],
    ['a buyer brought into the staff', { resets: 0, created: 'false' }],
  ])(
    'tells a person who already chose a password to sign in as usual: %s (O4)',
    async (_name, audit) => {
      const { harness, result } = resend(OWNER, { audit });
      await result;
      const [mail] = harness.wrote('INSERT INTO outbox_events');
      expect(JSON.parse(String(mail.params[1])).existing).toBe(true);
    }
  );

  it('takes an account without either entry as new', async () => {
    const { harness, result } = resend(OWNER, {
      audit: { resets: 0, created: null },
    });
    await result;
    const [mail] = harness.wrote('INSERT INTO outbox_events');
    expect(JSON.parse(String(mail.params[1])).existing).toBe(false);
  });

  it('lets an administrator resend to a seller', async () => {
    await expect(resend(ADMIN).result).resolves.toMatchObject({ id: 'u-1' });
  });

  it.each([
    [
      'an account that finished joining',
      { totp: 1 },
      'STAFF_ALREADY_ONBOARDED',
    ],
    ['an account switched off', { isActive: 0 }, 'STAFF_INACTIVE'],
    ['a buyer outside the staff', { held: ['customer'] }, 'STAFF_NOT_ELIGIBLE'],
    ['an unknown account', { held: [] }, 'USER_NOT_FOUND'],
    ['the owner', { held: ['owner', 'customer'] }, 'OWNER_IMMUTABLE'],
  ] as const)('sends nothing to %s: %s', async (_name, over, code) => {
    const { harness, result } = resend(OWNER, over as Partial<Scenario>);
    await expect(result).resolves.toBe(code);
    expect(harness.wrote('INSERT')).toEqual([]);
    expect(harness.wrote('UPDATE')).toEqual([]);
  });

  it('keeps the hierarchy of FC 072: no administrator reaches an administrator, no seller acts, no session without its second factor', async () => {
    await expect(
      resend(ADMIN, { held: ['admin', 'customer'] }).result
    ).resolves.toBe('ADMIN_CANNOT_ELEVATE_ADMIN');
    await expect(resend(SELLER).result).resolves.toBe('ACTOR_UNAUTHORIZED');
    await expect(resend({ ...OWNER, totpEnabled: false }).result).resolves.toBe(
      'VALIDATION_OR_2FA_FAILED'
    );
  });
});

describe('the stores of a person of the staff (FC 127 F0)', () => {
  const create = (locationIds?: number[], over: Partial<Scenario> = {}) => {
    const harness = fakeDb(over);
    return {
      harness,
      result: createStaff(
        harness.db,
        {
          email: 'ana@example.test',
          fullName: 'Ana',
          roles: ['staff_orders'],
          locationIds,
          totpKey: KEY,
          now: NOW,
        },
        OWNER
      ),
    };
  };
  const update = (locationIds: number[]) => {
    const harness = fakeDb({ held: ['customer', 'staff_orders'] });
    return {
      harness,
      result: updateStaff(harness.db, { id: 'u-1', locationIds }, ADMIN),
    };
  };

  it('gives them to a new person and says so in the audit', async () => {
    const { harness, result } = create([4]);
    await expect(result).resolves.toMatchObject({ id: 'u-1' });
    expect(harness.wrote('INSERT INTO user_locations')[0].params).toEqual([
      [[expect.any(String), 4]],
    ]);
    expect(
      String(harness.wrote('INSERT INTO audit_log')[0].params[5])
    ).toContain('"locationIds":[4]');
  });

  it('gives a person who joins the only store there is, and asks which when there are more (O5)', async () => {
    const one = create();
    await expect(one.result).resolves.toMatchObject({ id: 'u-1' });
    expect(one.harness.wrote('INSERT INTO user_locations')[0].params).toEqual([
      [[expect.any(String), 4]],
    ]);
    const several = create(undefined, { stores: [4, 7] });
    await expect(several.result).resolves.toBe('LOCATION_REQUIRED');
    expect(several.harness.wrote('INSERT')).toEqual([]);
  });

  it('gives a store to someone without one whose roles change, and never moves who has one (O5)', async () => {
    const change = (over: Partial<Scenario>) => {
      const harness = fakeDb({ held: ['customer', 'staff_orders'], ...over });
      return {
        harness,
        result: updateStaff(
          harness.db,
          { id: 'u-1', roles: ['staff_orders'] },
          OWNER
        ),
      };
    };
    const without = change({});
    await expect(without.result).resolves.toMatchObject({ id: 'u-1' });
    expect(without.harness.wrote('INSERT INTO user_locations')).toHaveLength(1);
    const placed = change({ stores: [4, 7], works: [7] });
    await expect(placed.result).resolves.toMatchObject({ id: 'u-1' });
    expect(placed.harness.wrote('DELETE FROM user_locations')).toEqual([]);
    const several = change({ stores: [4, 7] });
    await expect(several.result).resolves.toBe('LOCATION_REQUIRED');
    expect(several.harness.wrote('DELETE')).toEqual([]);
  });

  it('refuses an unknown or inactive store before writing anything', async () => {
    const created = create([4, 5]);
    await expect(created.result).resolves.toBe('LOCATION_NOT_FOUND');
    expect(created.harness.wrote('INSERT')).toEqual([]);
    const updated = update([5]);
    await expect(updated.result).resolves.toBe('LOCATION_NOT_FOUND');
    expect(updated.harness.wrote('DELETE')).toEqual([]);
  });

  it('replaces the stores of someone already in the staff without ending its sessions', async () => {
    const { harness, result } = update([4]);
    await expect(result).resolves.toMatchObject({ id: 'u-1' });
    expect(harness.wrote('DELETE FROM user_locations')[0].params).toEqual([
      'u-1',
    ]);
    expect(harness.wrote('DELETE FROM user_sessions')).toEqual([]);
  });
});
