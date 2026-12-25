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
import { getMessages } from '@/app/i18n';
import { recoverCustomer2fa } from '@/lib/api/accountSecurityClient';
import type { RoleView } from '@/lib/account/staffTypes';
import {
  createStaffRole,
  listStaffRoles,
  listStaffUsers,
  updateStaffRole,
} from '@/lib/api/staffClient';
import { AccountUsersConsole, type StaffSession } from './AccountUsersConsole';

vi.mock('@/lib/api/staffClient', () => ({
  listStaffUsers: vi.fn(),
  listStaffRoles: vi.fn(),
  inviteStaffUser: vi.fn(),
  updateStaffUser: vi.fn(),
  createStaffRole: vi.fn(),
  updateStaffRole: vi.fn(),
}));

vi.mock('@/lib/api/locationsClient', () => ({
  // A role that may not list the stores gets none: the panel works as with one (FC 131).
  listLocations: vi.fn(async () => ({ ok: false, reason: 'unknown' })),
}));
vi.mock('@/lib/api/accountSecurityClient', () => ({
  recoverCustomer2fa: vi.fn(),
}));

const api = {
  recover: vi.mocked(recoverCustomer2fa),
  users: vi.mocked(listStaffUsers),
  roles: vi.mocked(listStaffRoles),
  create: vi.mocked(createStaffRole),
  update: vi.mocked(updateStaffRole),
};

const texts = getMessages('es-MX').account.users;
const t = texts.rolesTab;
const m = texts.matrixTab;

const ok = <T,>(data: T) => ({ ok: true as const, data });
const no = (reason: string) => ({ ok: false as const, reason }) as never;

const role = (
  id: string,
  name: string,
  over: Partial<RoleView> = {}
): RoleView => ({
  id,
  name,
  description: null,
  isActive: true,
  isSystem: false,
  assignableByAdmin: true,
  permissions: ['account:self'],
  ...over,
});

const CATALOG = [
  'account:self',
  'orders:manage',
  'orders:read',
  'roles:manage',
  'returns:override_cancelled_card',
  'locations:manage',
  'users:manage',
  'ghost:power',
];
const ROLES: RoleView[] = [
  role('owner', 'Dueño', {
    isSystem: true,
    assignableByAdmin: false,
    permissions: [
      'account:self',
      'orders:read',
      'roles:manage',
      'users:manage',
    ],
  }),
  role('admin', 'Administrador', {
    assignableByAdmin: false,
    permissions: ['account:self', 'orders:read', 'users:manage'],
  }),
  role('staff_orders', 'Vendedor', {
    description: 'Mostrador',
    permissions: ['account:self', 'orders:manage', 'orders:read'],
  }),
  role('retired', 'Retirado', { isActive: false, assignableByAdmin: false }),
];

/** A cell of the matrix, by the name of its permission and of its role. */
const cell = (permission: string, name: string) =>
  screen.getByRole('checkbox', {
    name: `${(m.names as Record<string, string>)[permission] ?? permission}: ${name}`,
  }) as HTMLInputElement;

/** The owner, an administrator with the powers of FC 089, and one without them who only reads. */
const OWNER: StaffSession = {
  roles: ['customer', 'owner'],
  permissions: [
    'account:self',
    'orders:read',
    'roles:manage',
    'sellers:manage',
    'users:manage',
  ],
};
const ADMIN: StaffSession = {
  roles: ['admin', 'customer'],
  permissions: [
    'account:self',
    'orders:manage',
    'orders:read',
    'sellers:manage',
    'users:manage',
  ],
};
const READER: StaffSession = {
  roles: ['admin', 'customer'],
  permissions: ['account:self', 'orders:read'],
};

/** Opens the console on a tab, with the roles listed. */
async function open(session: StaffSession, tab?: string) {
  api.users.mockResolvedValue(ok({ items: [] }));
  // Each read of the API answers with new objects, as a real answer does.
  api.roles.mockImplementation(async () =>
    ok({ items: ROLES.map((item) => ({ ...item })), catalog: CATALOG })
  );
  render(<AccountUsersConsole texts={texts} session={session} />);
  await screen.findByText(texts.caption);
  if (tab) fireEvent.click(screen.getByRole('tab', { name: tab }));
}

// jsdom has no <dialog> methods: they only open and close it, as the browser does.
beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
  vi.clearAllMocks();
});
afterEach(cleanup);

describe('the tabs of the panel of users and roles (FC 072 F3)', () => {
  it('opens on the staff and moves between the three tabs, each tab labelled by its panel', async () => {
    await open(OWNER);
    expect(
      screen
        .getByRole('tab', { name: texts.tabs.staff })
        .getAttribute('aria-selected')
    ).toBe('true');
    fireEvent.click(screen.getByRole('tab', { name: texts.tabs.roles }));
    expect(screen.getByRole('table', { name: t.caption })).toBeTruthy();
    expect(screen.getByRole('tabpanel').getAttribute('aria-labelledby')).toBe(
      'users-tab-roles'
    );
    fireEvent.click(screen.getByRole('tab', { name: texts.tabs.matrix }));
    expect(screen.getByRole('table', { name: m.caption })).toBeTruthy();
  });

  it('keeps the tabs usable when the roles cannot be read: the roles tab is empty', async () => {
    api.users.mockResolvedValue(ok({ items: [] }));
    api.roles.mockResolvedValue(no('unknown'));
    render(<AccountUsersConsole texts={texts} session={OWNER} />);
    await screen.findByText(texts.caption);
    fireEvent.click(screen.getByRole('tab', { name: texts.tabs.roles }));
    expect(screen.getAllByRole('row')).toHaveLength(1);
  });
});

describe('the roles tab', () => {
  it('lists the roles for the owner, with who gives each, its permissions and its actions; the system role has none', async () => {
    await open(OWNER, texts.tabs.roles);
    const rows = screen.getAllByRole('row').map((row) => row.textContent);
    expect(rows[1]).toContain('Dueñoowner');
    expect(rows[1]).toContain(t.system);
    expect(rows[2]).toContain('Administradoradmin');
    for (const text of [
      'Vendedor',
      'staff_orders',
      'Mostrador',
      t.active,
      t.adminToo,
    ]) {
      expect(rows[3]).toContain(text);
    }
    expect(rows[4]).toContain(`${t.inactive}${t.ownerOnly}`);
    expect(
      screen.queryByRole('button', { name: `${t.deactivate}: Administrador` })
    ).toBeNull();
    expect(
      screen.getByRole('button', { name: `${t.deactivate}: Vendedor` })
    ).toBeTruthy();
    expect(
      screen.getByRole('button', { name: `${t.activate}: Retirado` })
    ).toBeTruthy();
  });

  it('shows an administrator without users:manage the roles and no control to change them', async () => {
    await open(READER, texts.tabs.roles);
    expect(screen.queryByRole('columnheader', { name: t.actions })).toBeNull();
    expect(
      screen.queryByRole('button', { name: new RegExp(t.deactivate) })
    ).toBeNull();
    expect(screen.getByText(t.readOnly)).toBeTruthy();
    expect(screen.queryByRole('heading', { name: t.new })).toBeNull();
  });

  it('switches a role off and on, and lets the administrators give it or not', async () => {
    await open(OWNER, texts.tabs.roles);
    api.update.mockResolvedValue(ok(ROLES[2]));
    fireEvent.click(
      screen.getByRole('button', { name: `${t.deactivate}: Vendedor` })
    );
    // FC 100 T1.2: under way, then confirmed by the role's name.
    expect(screen.getByText('Guardando el rol Vendedor…')).toBeTruthy();
    await screen.findByText('Listo. Guardamos el rol Vendedor.');
    expect(api.update).toHaveBeenLastCalledWith('staff_orders', {
      isActive: false,
    });
    fireEvent.click(
      screen.getByRole('button', { name: `${t.denyAdmin}: Vendedor` })
    );
    await waitFor(() =>
      expect(api.update).toHaveBeenLastCalledWith('staff_orders', {
        assignableByAdmin: false,
      })
    );
    fireEvent.click(
      screen.getByRole('button', { name: `${t.allowAdmin}: Retirado` })
    );
    await waitFor(() =>
      expect(api.update).toHaveBeenLastCalledWith('retired', {
        assignableByAdmin: true,
      })
    );
    await waitFor(() => expect(api.roles).toHaveBeenCalledTimes(4));
  });

  it('names the refusal of a change', async () => {
    await open(OWNER, texts.tabs.roles);
    api.update.mockResolvedValue(no('SYSTEM_ROLE_PROTECTED'));
    fireEvent.click(
      screen.getByRole('button', { name: `${t.deactivate}: Vendedor` })
    );
    expect(
      await screen.findByText(texts.errors.SYSTEM_ROLE_PROTECTED)
    ).toBeTruthy();
  });

  it('creates a role from a quick template, and clears the form', async () => {
    await open(OWNER, texts.tabs.roles);
    fireEvent.click(
      screen.getByRole('button', { name: t.templateList.warehouse.name })
    );
    expect((screen.getByLabelText(t.fieldSlug) as HTMLInputElement).value).toBe(
      'warehouse'
    );
    expect((screen.getByLabelText(t.fieldName) as HTMLInputElement).value).toBe(
      t.templateList.warehouse.name
    );
    api.create.mockResolvedValue(ok(ROLES[2]));
    fireEvent.click(screen.getByRole('button', { name: t.create }));
    await screen.findByText(
      `Listo. Creamos el rol ${t.templateList.warehouse.name}.`
    );
    expect(api.create).toHaveBeenCalledWith(
      {
        id: 'warehouse',
        name: t.templateList.warehouse.name,
        description: t.templateList.warehouse.description,
        permissions: ['account:self', 'orders:manage', 'orders:read'],
        assignableByAdmin: true,
      },
      expect.any(String)
    );
    expect((screen.getByLabelText(t.fieldSlug) as HTMLInputElement).value).toBe(
      ''
    );
  });

  it.each(['customer_care', 'accountant'] as const)(
    'fills the form from the %s template',
    async (key) => {
      await open(OWNER, texts.tabs.roles);
      fireEvent.click(
        screen.getByRole('button', { name: t.templateList[key].name })
      );
      expect(
        (screen.getByLabelText(t.fieldSlug) as HTMLInputElement).value
      ).toBe(key);
    }
  );

  it('creates a role from nothing: only what was typed, with no description when it is empty, and a role the administrators may not give', async () => {
    await open(OWNER, texts.tabs.roles);
    fireEvent.change(screen.getByLabelText(t.fieldSlug), {
      target: { value: 'bodega' },
    });
    fireEvent.change(screen.getByLabelText(t.fieldName), {
      target: { value: 'Bodega' },
    });
    fireEvent.click(screen.getByLabelText(t.assignable));
    api.create.mockResolvedValue(ok(ROLES[2]));
    fireEvent.click(screen.getByRole('button', { name: t.create }));
    expect(screen.getByRole('button', { name: t.creating })).toBeTruthy();
    await screen.findByText('Listo. Creamos el rol Bodega.');
    expect(api.create).toHaveBeenCalledWith(
      {
        id: 'bodega',
        name: 'Bodega',
        permissions: ['account:self'],
        assignableByAdmin: false,
      },
      expect.any(String)
    );
  });

  it('keeps what was typed and names the refusal when the role is refused', async () => {
    await open(OWNER, texts.tabs.roles);
    fireEvent.change(screen.getByLabelText(t.fieldSlug), {
      target: { value: 'bodega' },
    });
    fireEvent.change(screen.getByLabelText(t.fieldName), {
      target: { value: 'Bodega' },
    });
    fireEvent.change(screen.getByLabelText(t.fieldDescription), {
      target: { value: 'Almacén' },
    });
    api.create.mockResolvedValue(no('ROLE_ID_RESERVED'));
    fireEvent.click(screen.getByRole('button', { name: t.create }));
    await screen.findByText(texts.errors.ROLE_ID_RESERVED);
    expect((screen.getByLabelText(t.fieldSlug) as HTMLInputElement).value).toBe(
      'bodega'
    );
    // FC 100 T2.2: a refusal stays until it is closed.
    fireEvent.click(screen.getByRole('button', { name: texts.dismiss }));
    expect(screen.queryByText(texts.errors.ROLE_ID_RESERVED)).toBeNull();
    expect(
      (screen.getByLabelText(t.fieldDescription) as HTMLInputElement).value
    ).toBe('Almacén');
  });
});

describe('the matrix tab', () => {
  it('names the area and the two permissions of the inventory in both languages (FC 084 T2.5)', () => {
    expect(
      (['es-MX', 'en'] as const).map((locale) => {
        const { modules, names } = getMessages(locale).account.users.matrixTab;
        return [
          modules.inventory,
          names['inventory:read'],
          names['inventory:write'],
        ];
      })
    ).toEqual([
      [
        'Inventario',
        'Consultar existencias e historial de inventario',
        'Registrar movimientos de inventario',
      ],
      [
        'Inventory',
        'View stock and inventory history',
        'Record inventory movements',
      ],
    ]);
  });

  it('draws the permissions grouped by area and the roles in columns, with the rules of T2.7 locked into it', async () => {
    await open(OWNER, texts.tabs.matrix);
    expect(screen.getByRole('columnheader', { name: 'Vendedor' })).toBeTruthy();
    expect(screen.getByText(m.modules.orders)).toBeTruthy();
    expect(screen.getByText('ghost')).toBeTruthy();
    expect(screen.getByText('ghost:power')).toBeTruthy();
    // A role of the system, account:self, roles:manage and users:manage outside the administrator are locked.
    expect(cell('orders:read', 'Dueño').disabled).toBe(true);
    expect(cell('account:self', 'Vendedor').disabled).toBe(true);
    expect(cell('account:self', 'Vendedor').checked).toBe(true);
    expect(cell('roles:manage', 'Vendedor').disabled).toBe(true);
    expect(cell('users:manage', 'Vendedor').disabled).toBe(true);
    expect(cell('users:manage', 'Administrador').disabled).toBe(false);
    // FC 126: cash for a cancelled card is the administrator's too.
    const cash = 'returns:override_cancelled_card';
    expect(cell(cash, 'Vendedor').disabled).toBe(true);
    expect(cell(cash, 'Administrador').disabled).toBe(false);
    // FC 127: and so are the stores.
    expect(cell('locations:manage', 'Vendedor').disabled).toBe(true);
    expect(cell('locations:manage', 'Administrador').disabled).toBe(false);
    expect(cell('orders:manage', 'Vendedor').disabled).toBe(false);
    expect(cell('orders:manage', 'Vendedor').checked).toBe(true);
    expect(cell('orders:manage', 'Administrador').checked).toBe(false);
  });

  it('shows an administrator without users:manage the matrix and no button to change it', async () => {
    await open(READER, texts.tabs.matrix);
    expect(screen.getByText(m.readOnly)).toBeTruthy();
    expect(cell('orders:manage', 'Vendedor').disabled).toBe(true);
    expect(screen.queryByRole('button', { name: m.save })).toBeNull();
  });

  it('says there is nothing to save when nothing changed', async () => {
    await open(OWNER, texts.tabs.matrix);
    fireEvent.click(screen.getByRole('button', { name: m.save }));
    expect(screen.getByText(m.noChanges)).toBeTruthy();
    expect(api.update).not.toHaveBeenCalled();
  });

  it('shows what each role gains and loses, and saves only after the owner confirms', async () => {
    await open(OWNER, texts.tabs.matrix);
    fireEvent.click(cell('orders:manage', 'Vendedor'));
    fireEvent.click(cell('orders:manage', 'Administrador'));
    fireEvent.click(screen.getByRole('button', { name: m.save }));
    expect(screen.getByRole('heading', { name: m.summaryTitle })).toBeTruthy();
    expect(
      screen.getByText(`${m.removed}: Preparar, enviar y entregar pedidos`)
    ).toBeTruthy();
    expect(
      screen.getByText(`${m.added}: Preparar, enviar y entregar pedidos`)
    ).toBeTruthy();
    expect(api.update).not.toHaveBeenCalled();
    api.update.mockResolvedValue(ok(ROLES[2]));
    fireEvent.click(screen.getByRole('button', { name: m.confirm }));
    await screen.findByText(m.saved);
    expect(api.update).toHaveBeenCalledWith('staff_orders', {
      permissions: ['account:self', 'orders:read'],
    });
    expect(api.update).toHaveBeenCalledWith('admin', {
      permissions: [
        'account:self',
        'orders:manage',
        'orders:read',
        'users:manage',
      ],
    });
    expect(api.update).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(api.roles).toHaveBeenCalledTimes(2));
  });

  it('goes back from the summary without saving, and starts again when the changes are discarded', async () => {
    await open(OWNER, texts.tabs.matrix);
    fireEvent.click(cell('orders:manage', 'Vendedor'));
    fireEvent.click(screen.getByRole('button', { name: m.save }));
    fireEvent.click(screen.getByRole('button', { name: m.back }));
    expect(cell('orders:manage', 'Vendedor').checked).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: m.reset }));
    expect(cell('orders:manage', 'Vendedor').checked).toBe(true);
    expect(api.update).not.toHaveBeenCalled();
  });

  it('names the refusal when a save is refused, and reloads the roles as the API holds them', async () => {
    await open(OWNER, texts.tabs.matrix);
    fireEvent.click(cell('orders:manage', 'Vendedor'));
    fireEvent.click(screen.getByRole('button', { name: m.save }));
    api.update.mockResolvedValue(no('MATRIX_INVARIANT_VIOLATED'));
    fireEvent.click(screen.getByRole('button', { name: m.confirm }));
    expect(
      await screen.findByText(texts.errors.MATRIX_INVARIANT_VIOLATED)
    ).toBeTruthy();
    await waitFor(() => expect(api.roles).toHaveBeenCalledTimes(2));
    await waitFor(() =>
      expect(cell('orders:manage', 'Vendedor').checked).toBe(true)
    );
  });

  it('shows the busy label while the changes are being saved', async () => {
    await open(OWNER, texts.tabs.matrix);
    fireEvent.click(cell('orders:manage', 'Vendedor'));
    fireEvent.click(screen.getByRole('button', { name: m.save }));
    let finish!: (value: unknown) => void;
    api.update.mockReturnValue(
      new Promise((resolve) => (finish = resolve)) as never
    );
    fireEvent.click(screen.getByRole('button', { name: m.confirm }));
    expect(screen.getByRole('button', { name: m.saving })).toBeTruthy();
    finish(ok(ROLES[2]));
    await screen.findByText(m.saved);
  });

  it('labels a permission the texts do not know by its slug', async () => {
    await open(OWNER, texts.tabs.matrix);
    expect(
      within(screen.getByRole('table', { name: m.caption })).getByText(
        'ghost:power'
      )
    ).toBeTruthy();
  });
});

describe('an administrator shapes the roles of support below it (FC 089 T2.5)', () => {
  const createButton = () => screen.getByRole('button', { name: t.create });
  const keys = () => api.create.mock.calls.map((call) => call[1]);

  /** Fills the form of a new role from the template of the warehouse. */
  async function fromWarehouse() {
    await open(ADMIN, texts.tabs.roles);
    fireEvent.click(
      screen.getByRole('button', { name: t.templateList.warehouse.name })
    );
  }

  it('reads its scope, acts only on the roles within its reach and never chooses who gives a role', async () => {
    await open(ADMIN, texts.tabs.roles);
    expect(screen.getByText(t.adminIntro)).toBeTruthy();
    expect(screen.getByText(t.assignableFixed)).toBeTruthy();
    expect(screen.queryByLabelText(t.assignable)).toBeNull();
    const rows = screen.getAllByRole('row').map((row) => row.textContent);
    expect(rows[1]).toContain(t.system);
    expect(rows[2]).toContain(`Administradoradmin`);
    expect(rows[2]).toMatch(new RegExp(`${t.ownerOnly}$`));
    expect(rows[4]).toMatch(new RegExp(`${t.ownerOnly}$`));
    expect(
      screen.getByRole('button', { name: `${t.deactivate}: Vendedor` })
    ).toBeTruthy();
    expect(
      screen.queryByRole('button', { name: new RegExp(t.denyAdmin) })
    ).toBeNull();
    expect(
      screen.queryByRole('button', { name: new RegExp(t.allowAdmin) })
    ).toBeNull();
  });

  it('offers only the templates made of permissions it holds, and creates a role always assignable by administrators', async () => {
    await fromWarehouse();
    expect(
      screen.queryByRole('button', { name: t.templateList.customer_care.name })
    ).toBeNull();
    expect(
      screen.queryByRole('button', { name: t.templateList.accountant.name })
    ).toBeNull();
    api.create.mockResolvedValue(ok(ROLES[2]));
    fireEvent.click(createButton());
    await screen.findByText(
      `Listo. Creamos el rol ${t.templateList.warehouse.name}.`
    );
    expect(api.create).toHaveBeenCalledWith(
      expect.objectContaining({
        permissions: ['account:self', 'orders:manage', 'orders:read'],
        assignableByAdmin: true,
      }),
      expect.any(String)
    );
  });

  it('locks the button while the role is on its way', async () => {
    await fromWarehouse();
    let finish!: (value: unknown) => void;
    api.create.mockReturnValue(
      new Promise((resolve) => (finish = resolve)) as never
    );
    fireEvent.click(createButton());
    const busy = screen.getByRole('button', { name: t.creating });
    expect(busy.getAttribute('aria-busy')).toBe('true');
    expect(busy.hasAttribute('disabled')).toBe(true);
    finish(ok(ROLES[2]));
    await screen.findByText(
      `Listo. Creamos el rol ${t.templateList.warehouse.name}.`
    );
  });

  it.each([
    'ADMIN_SCOPE_FORBIDDEN',
    'PERMISSION_ESCALATION_FORBIDDEN',
  ] as const)('words the refusal %s in both languages', async (code) => {
    await fromWarehouse();
    api.create.mockResolvedValue(no(code));
    fireEvent.click(createButton());
    expect(await screen.findByText(texts.errors[code])).toBeTruthy();
    expect(getMessages('en').account.users.errors[code]).toMatch(/^[A-Z]/);
  });

  it.each(['offline', 'timeout'])(
    'repeats the key only to send again what got no answer (%s), and draws a new one for a new draft (T0.3)',
    async (reason) => {
      await fromWarehouse();
      api.create.mockResolvedValue(no(reason));
      fireEvent.click(createButton());
      await screen.findByText(texts.errors[reason as 'offline']);
      fireEvent.click(createButton());
      await waitFor(() => expect(api.create).toHaveBeenCalledTimes(2));
      expect(keys()[1]).toBe(keys()[0]);
      fireEvent.change(screen.getByLabelText(t.fieldName), {
        target: { value: 'Bodega norte' },
      });
      fireEvent.click(createButton());
      await waitFor(() => expect(api.create).toHaveBeenCalledTimes(3));
      expect(keys()[2]).not.toBe(keys()[1]);
    }
  );

  it('takes a new key after any answer (T0.3)', async () => {
    await fromWarehouse();
    api.create.mockResolvedValue(no('ROLE_ALREADY_EXISTS'));
    fireEvent.click(createButton());
    await screen.findByText(texts.errors.ROLE_ALREADY_EXISTS);
    fireEvent.click(createButton());
    await waitFor(() => expect(api.create).toHaveBeenCalledTimes(2));
    expect(keys()[1]).not.toBe(keys()[0]);
  });

  it('edits the matrix only in the columns within its reach and the rows it may give, and saves after confirming', async () => {
    await open(ADMIN, texts.tabs.matrix);
    expect(screen.getByText(m.adminScopeNote)).toBeTruthy();
    expect(screen.queryByText(m.readOnly)).toBeNull();
    expect(cell('orders:read', 'Dueño').disabled).toBe(true);
    expect(cell('orders:read', 'Administrador').disabled).toBe(true);
    expect(cell('orders:read', 'Retirado').disabled).toBe(true);
    expect(cell('users:manage', 'Vendedor').disabled).toBe(true);
    expect(cell('roles:manage', 'Vendedor').disabled).toBe(true);
    expect(cell('ghost:power', 'Vendedor').disabled).toBe(true);
    expect(cell('account:self', 'Vendedor').disabled).toBe(true);
    expect(cell('orders:manage', 'Vendedor').disabled).toBe(false);
    fireEvent.click(cell('orders:manage', 'Vendedor'));
    fireEvent.click(screen.getByRole('button', { name: m.save }));
    api.update.mockResolvedValue(ok(ROLES[2]));
    const confirm = screen.getByRole('button', { name: m.confirm });
    expect(confirm.getAttribute('aria-busy')).toBe('false');
    fireEvent.click(confirm);
    await screen.findByText(m.saved);
    expect(api.update).toHaveBeenCalledWith('staff_orders', {
      permissions: ['account:self', 'orders:read'],
    });
  });

  it('treats a role with a permission it lacks as out of its reach', async () => {
    api.users.mockResolvedValue(ok({ items: [] }));
    api.roles.mockResolvedValue(
      ok({
        items: [
          role('bodega', 'Bodega', {
            permissions: ['account:self', 'ghost:power'],
          }),
        ],
        catalog: CATALOG,
      })
    );
    render(<AccountUsersConsole texts={texts} session={ADMIN} />);
    await screen.findByText(texts.caption);
    fireEvent.click(screen.getByRole('tab', { name: texts.tabs.roles }));
    expect(screen.getAllByRole('row')[1].textContent).toMatch(
      new RegExp(`${t.ownerOnly}$`)
    );
    expect(screen.queryByRole('button', { name: /Bodega/ })).toBeNull();
  });
});

describe('the recovery of a second factor (FC 083)', () => {
  const r = texts.recovery;
  const done = ok({ success: true as const });
  const VALID = {
    targetEmail: 'cliente@ejemplo.com',
    reason: 'Perdió el teléfono',
    ownerTotpCode: '123456',
  };
  const LABELS = {
    targetEmail: r.fields.email,
    reason: r.fields.reason,
    ownerTotpCode: r.fields.ownerCode,
  };

  const write = (field: keyof typeof VALID, value: string) =>
    fireEvent.change(screen.getByLabelText(LABELS[field]), {
      target: { value },
    });
  const valueOf = (field: keyof typeof VALID) =>
    (screen.getByLabelText(LABELS[field]) as HTMLInputElement).value;
  const submit = () => screen.getByRole('button', { name: r.submit });
  const accept = () => screen.getByRole('button', { name: r.confirm.accept });
  const keys = () => api.recover.mock.calls.map((call) => call[1]);
  const saidDone = r.success.replace('{email}', VALID.targetEmail);

  async function filled() {
    await open(OWNER, r.tab);
    write('targetEmail', ` ${VALID.targetEmail} `);
    write('reason', VALID.reason);
    write('ownerTotpCode', VALID.ownerTotpCode);
  }

  /** Submits the form and accepts the confirmation. */
  async function send() {
    fireEvent.click(submit());
    fireEvent.click(accept());
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  }

  it('is not there for an administrator (T2.1)', async () => {
    await open(ADMIN);
    expect(screen.queryByRole('tab', { name: r.tab })).toBeNull();
    expect(screen.queryByText(r.title)).toBeNull();
    expect(screen.getAllByRole('tab')).toHaveLength(3);
  });

  it('is the fourth tab of the owner, with its warning and its three required fields (T2.2)', async () => {
    await open(OWNER, r.tab);
    expect(screen.getByRole('heading', { name: r.title })).toBeTruthy();
    expect(screen.getByText(r.description)).toBeTruthy();
    expect(
      screen.getByText(r.fields.reasonHelp, { exact: false })
    ).toBeTruthy();
    for (const label of Object.values(LABELS))
      expect((screen.getByLabelText(label) as HTMLInputElement).required).toBe(
        true
      );
  });

  it.each<[keyof typeof VALID, string]>([
    ['targetEmail', 'cliente'],
    ['targetEmail', `${'a'.repeat(250)}@ejemplo.com`],
    ['reason', 'corto'],
    ['reason', 'escribir a ana@ejemplo.com'],
    ['reason', 'su teléfono es 5512345'],
    ['reason', 'x'.repeat(256)],
    ['ownerTotpCode', '12345'],
    ['ownerTotpCode', '12345a'],
  ])(
    'keeps the button locked while %s is «%s» (T2.3)',
    async (field, value) => {
      await filled();
      expect(submit().hasAttribute('disabled')).toBe(false);
      write(field, value);
      expect(submit().hasAttribute('disabled')).toBe(true);
    }
  );

  it('sends nothing without the confirmation, which can be cancelled', async () => {
    await filled();
    fireEvent.click(submit());
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText(r.confirm.message)).toBeTruthy();
    expect(within(dialog).getByText(VALID.targetEmail)).toBeTruthy();
    fireEvent.click(
      within(dialog).getByRole('button', { name: r.confirm.cancel })
    );
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(submit());
    fireEvent(screen.getByRole('dialog'), new Event('cancel'));
    expect(api.recover).not.toHaveBeenCalled();
  });

  it('says it was done and empties the form (T2.7)', async () => {
    api.recover.mockResolvedValue(done);
    await filled();
    await send();
    expect(await screen.findByText(saidDone)).toBeTruthy();
    expect(api.recover).toHaveBeenCalledWith(VALID, expect.any(String));
    expect(valueOf('targetEmail')).toBe('');
    fireEvent.click(screen.getByRole('button', { name: texts.dismiss }));
    expect(screen.queryByText(saidDone)).toBeNull();
  });

  it('locks the confirmation while the request is on its way (T2.9)', async () => {
    let answer: (value: typeof done) => void = () => {};
    api.recover.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      })
    );
    await filled();
    fireEvent.click(submit());
    expect(accept().getAttribute('aria-busy')).toBe('false');
    fireEvent.click(accept());
    const busy = screen.getByRole('button', { name: r.submitting });
    expect(busy.getAttribute('aria-busy')).toBe('true');
    expect(busy.hasAttribute('disabled')).toBe(true);
    expect(
      screen
        .getByRole('button', { name: r.confirm.cancel })
        .hasAttribute('disabled')
    ).toBe(true);
    // The dialog names the account being recovered while the API answers.
    expect(
      within(screen.getByRole('dialog')).getByText(
        r.workingNotice.replace('{email}', VALID.targetEmail)
      )
    ).toBeTruthy();
    fireEvent.click(busy);
    expect(api.recover).toHaveBeenCalledTimes(1);
    answer(done);
    expect(await screen.findByText(saidDone)).toBeTruthy();
  });

  it.each([
    ['INVALID_OWNER_STEPUP_OR_REASON', r.errors.INVALID_OWNER_STEPUP_OR_REASON],
    ['USER_NOT_FOUND', r.errors.USER_NOT_FOUND],
    ['STAFF_2FA_CANNOT_BE_RECOVERED', r.errors.STAFF_2FA_CANNOT_BE_RECOVERED],
    ['TOTP_NOT_ENABLED', r.errors.TOTP_NOT_ENABLED],
    ['rate_limited', r.errors.rateLimit],
    ['offline', r.errors.network],
    ['timeout', r.errors.network],
    ['INVALID_REQUEST', r.errors.generic],
    ['SESSION_INVALID_OR_EXPIRED', r.errors.generic],
    ['unknown', r.errors.generic],
  ])(
    'words %s and keeps the form to try again (T2.6, T2.8, T2.10)',
    async (reason, text) => {
      api.recover.mockResolvedValue(no(reason));
      await filled();
      await send();
      expect(await screen.findByText(text)).toBeTruthy();
      expect(valueOf('reason')).toBe(VALID.reason);
      expect(submit().hasAttribute('disabled')).toBe(false);
    }
  );

  it.each(['offline', 'timeout'])(
    'repeats the key only to send again what got no answer (%s) (T2.5)',
    async (reason) => {
      api.recover.mockResolvedValue(no(reason));
      await filled();
      await send();
      await send();
      expect(keys()[1]).toBe(keys()[0]);
      write('ownerTotpCode', '654321');
      await send();
      expect(keys()[2]).not.toBe(keys()[1]);
    }
  );

  it('takes a new key after any answer (T2.5)', async () => {
    api.recover.mockResolvedValueOnce(no('USER_NOT_FOUND'));
    api.recover.mockResolvedValue(done);
    await filled();
    await send();
    await send();
    expect(keys()[1]).not.toBe(keys()[0]);
  });
});
