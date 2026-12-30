import { expect, type Page, type Route } from '@playwright/test';
import type { AdminUser } from '../lib/account/adminUserTypes';
import type { LocationView } from '../lib/account/locationTypes';
import type {
  CounterReturnOrder,
  ReturnView,
} from '../lib/account/returnTypes';
import type { TransferView } from '../lib/account/transferTypes';
import { mockAccountApi, openAccountPath } from './support/accountApi';
import { test } from './support/test';

/**
 * FC 131 F1 · A business with several stores in a real browser. The account API of the other suites
 * (e2e/support/accountApi.ts) knows one store, so this one answers the stores, the transfers and
 * the board of returns itself, with the rules the screens depend on: who works where, who sent a
 * transfer cannot receive it, and who prepared a refund cannot confirm it.
 *
 * Three people use the panel in turns on the same page: the owner, who reaches every store, and
 * one person of each counter.
 */

/** Someone of the staff: which stores they work in, and what they may do. */
interface Person {
  id: string;
  name: string;
  roles: string[];
  permissions: string[];
  /** The stores they work in; the owner reaches every active one. */
  stores: number[] | 'every';
}

const COUNTER = [
  'account:self',
  'inventory:read',
  'inventory:write',
  'returns:view',
  'returns:prepare',
  'returns:confirm',
];

const OWNER: Person = {
  id: 'd0000000-0000-4000-8000-000000000003',
  name: 'GrayMan',
  roles: ['owner'],
  permissions: [
    ...COUNTER,
    'locations:manage',
    'roles:manage',
    'sellers:manage',
    'users:manage',
  ],
  stores: 'every',
};

const clerk = (id: string, name: string, store: number): Person => ({
  id: `c0000000-0000-4000-8000-0000000000${id}`,
  name,
  roles: ['staff_pos'],
  permissions: COUNTER,
  stores: [store],
});

const LUIS = clerk('11', 'Luis Uno', 2);
const ROSA = clerk('12', 'Rosa Dos', 3);

const PRODUCT = {
  productId: 1,
  sku: 'E2E-0001',
  nameEs: 'Mochila E2E',
  nameEn: 'E2E backpack',
};

const store = (id: number, code: string, name: string): LocationView => ({
  id,
  code,
  name,
  isWebFulfillment: id === 1,
  isActive: true,
});

/** The world the three people share, and who is asking now. */
interface World {
  me: Person;
  stores: LocationView[];
  transfers: (TransferView & { sentBy?: string })[];
  returns: ReturnView[];
  /** Who prepared each return: it cannot be who confirms it. */
  preparedBy: Map<number, string>;
  /** Units of the product in each store. */
  stock: Map<number, number>;
  /** The people of the panel. */
  staff: AdminUser[];
}

const newWorld = (stores: LocationView[]): World => ({
  me: OWNER,
  stores,
  transfers: [],
  returns: [],
  preparedBy: new Map(),
  stock: new Map([
    [1, 0],
    [2, 10],
    [3, 0],
  ]),
  staff: [],
});

const BODEGA = store(1, 'BODEGA', 'Bodega');
const STORE_1 = store(2, 'TIENDA_1', 'Tienda Uno');
const STORE_2 = store(3, 'TIENDA_2', 'Tienda Dos');

const answer = (route: Route, status: number, body: unknown) =>
  route.fulfill({
    status,
    contentType: status < 400 ? 'application/json' : 'application/problem+json',
    headers: {
      'access-control-allow-origin': 'http://localhost:3100',
      'access-control-allow-credentials': 'true',
      'access-control-allow-methods': 'GET, POST, PATCH',
      'access-control-allow-headers': 'content-type, idempotency-key',
    },
    body: JSON.stringify(body),
  });

const refuse = (route: Route, status: number, detail: string) =>
  answer(route, status, { type: 'about:blank', title: detail, status, detail });

const pageOf = (items: unknown[]) => ({
  items,
  nextCursor: null,
  hasMore: false,
  limit: 50,
});

/** The stores the person asking may work in. */
const reached = (world: World) =>
  world.stores.filter(
    (row) =>
      world.me.stores === 'every' ||
      (row.isActive && world.me.stores.includes(row.id))
  );

const reaches = (world: World, id: number | undefined) =>
  reached(world).some((row) => row.id === id);

/** Answers `/v1/admin/locations`: the list, the directory, a new store and a change of one. */
function answerStores(route: Route, world: World, path: string) {
  const request = route.request();
  if (request.method() === 'GET') {
    return answer(route, 200, {
      items: path.endsWith('/directory')
        ? world.stores
            .filter((row) => row.isActive)
            .map(({ id, code, name }) => ({ id, code, name }))
        : reached(world),
    });
  }
  if (world.me !== OWNER) return refuse(route, 403, 'PERMISSION_DENIED');
  const body = request.postDataJSON() as Partial<LocationView>;
  if (request.method() === 'POST') {
    const created = {
      ...store(world.stores.length + 1, body.code ?? '', body.name ?? ''),
      isActive: false,
    };
    world.stores.push(created);
    return answer(route, 201, created);
  }
  const row = world.stores.find(({ id }) => id === Number(path.split('/')[4]));
  if (row === undefined) return refuse(route, 404, 'LOCATION_NOT_FOUND');
  Object.assign(row, body);
  return answer(route, 200, row);
}

/** One transfer without the field only this suite keeps. */
const shown = (world: World, row: World['transfers'][number]) => {
  const { sentBy, ...transfer } = row;
  return { ...transfer, dispatchedByYou: sentBy === world.me.id };
};

/** Answers the step of a transfer: sent from the origin, received by someone else at the other end. */
function answerStep(
  route: Route,
  world: World,
  row: World['transfers'][number],
  step: string
) {
  const now = new Date().toISOString();
  const [line] = row.items;
  const move = (id: number, units: number) =>
    world.stock.set(id, (world.stock.get(id) ?? 0) + units);
  if (step === 'dispatch') {
    if (!reaches(world, row.fromLocationId)) {
      return refuse(route, 403, 'LOCATION_ACCESS_FORBIDDEN');
    }
    move(row.fromLocationId, -line.quantityRequested);
    Object.assign(row, {
      status: 'IN_TRANSIT',
      dispatchedAt: now,
      sentBy: world.me.id,
    });
    return answer(route, 200, shown(world, row));
  }
  if (!reaches(world, row.toLocationId)) {
    return refuse(route, 403, 'LOCATION_ACCESS_FORBIDDEN');
  }
  if (row.sentBy === world.me.id) {
    return refuse(route, 403, 'TRANSFER_FOUR_EYES_REQUIRED');
  }
  const body = route.request().postDataJSON() as {
    items: { quantityReceived: number }[];
    discrepancyNote?: string;
  };
  const units = body.items[0].quantityReceived;
  const short = units < line.quantityRequested;
  if (short && !body.discrepancyNote) {
    return refuse(route, 400, 'TRANSFER_NOTE_REQUIRED');
  }
  move(row.toLocationId, units);
  line.quantityReceived = units;
  Object.assign(row, {
    status: short ? 'DISCREPANCY' : 'RECEIVED',
    receivedAt: now,
    discrepancyNote: body.discrepancyNote ?? null,
  });
  return answer(route, 200, shown(world, row));
}

/** Answers `/v1/admin/inventory/*`: the stock of the stores of the person, and the transfers. */
function answerInventory(route: Route, world: World, url: URL) {
  const request = route.request();
  const asked = Number(url.searchParams.get('locationId')) || undefined;
  if (url.pathname.endsWith('/summary')) {
    return answer(
      route,
      200,
      pageOf(
        reached(world)
          .filter((row) => asked === undefined || row.id === asked)
          .map((row) => ({
            ...PRODUCT,
            stock: world.stock.get(row.id) ?? 0,
            reservedStock: 0,
            isActive: true,
            locationId: row.id,
          }))
      )
    );
  }
  if (!url.pathname.includes('/transfers')) {
    return answer(route, 200, pageOf([]));
  }
  if (request.method() === 'GET') {
    const mine = world.transfers.filter(
      (row) =>
        reaches(world, row.fromLocationId) || reaches(world, row.toLocationId)
    );
    return answer(
      route,
      200,
      pageOf(mine.toReversed().map((row) => shown(world, row)))
    );
  }
  if (!request.headers()['idempotency-key']) {
    return refuse(route, 400, 'IDEMP_KEY_MISSING');
  }
  const step = /\/transfers\/(\d+)\/(\w+)$/.exec(url.pathname);
  if (step !== null) {
    const row = world.transfers.find(({ id }) => id === Number(step[1]));
    return row === undefined
      ? refuse(route, 404, 'TRANSFER_NOT_FOUND')
      : answerStep(route, world, row, step[2]);
  }
  const body = request.postDataJSON() as {
    fromLocationId: number;
    toLocationId: number;
    reason: string;
    items: { productId: number; quantity: number }[];
  };
  const named = (id: number) =>
    world.stores.find((row) => row.id === id)?.name ?? '';
  const row: World['transfers'][number] = {
    id: world.transfers.length + 1,
    fromLocationId: body.fromLocationId,
    fromLocationName: named(body.fromLocationId),
    toLocationId: body.toLocationId,
    toLocationName: named(body.toLocationId),
    status: 'REQUESTED',
    reason: body.reason,
    discrepancyNote: null,
    createdAt: new Date().toISOString(),
    dispatchedAt: null,
    receivedAt: null,
    cancelledAt: null,
    dispatchedByYou: false,
    items: body.items.map((line) => ({
      ...PRODUCT,
      quantityRequested: line.quantity,
      quantityReceived: null,
    })),
  };
  world.transfers.push(row);
  return answer(route, 201, shown(world, row));
}

/** One request of the board, of a sale of the first store unless it says otherwise. */
const returned = (row: Partial<ReturnView>): ReturnView => ({
  id: 1,
  orderNumber: 'YEK-2026-E2E00001',
  status: 'REQUESTED',
  reason: 'CHANGED_MIND',
  comment: null,
  items: [{ sku: PRODUCT.sku, quantity: 1 }],
  refundMxnCents: null,
  restock: null,
  createdAt: '2026-12-20T16:00:00.000Z',
  preparedAt: null,
  confirmedAt: null,
  counter: true,
  processor: 'LOCAL',
  expectedRefundMethod: 'CASH',
  locationId: STORE_2.id,
  orderLocationId: STORE_1.id,
  ...row,
});

/** Answers the look up of the counter (FC 145): a cash sale of one piece, with its open requests. */
function answerLookUp(route: Route, world: World, path: string) {
  const orderNumber = path.split('/').at(-1) ?? '';
  if (!orderNumber.startsWith('YEK-2026-E2E')) {
    return refuse(route, 404, 'ORDER_NOT_FOUND');
  }
  const own = world.returns.filter((row) => row.orderNumber === orderNumber);
  const order: CounterReturnOrder = {
    orderNumber,
    channel: 'pos',
    delivered: true,
    deliveredAt: '2026-12-20T16:00:00.000Z',
    withinWindow: true,
    withinRevocation: true,
    fullOrderOnly: false,
    expectedRefundMethod: 'CASH',
    orderLocationId: STORE_1.id,
    lines: [
      {
        sku: PRODUCT.sku,
        nameEs: 'Mochila de prueba',
        nameEn: 'Test backpack',
        quantity: 1,
        returnedQuantity: own.length,
        remainingQuantity: 1 - own.length,
        allowsReturn: true,
        unitPriceMxnCents: 116000,
      },
    ],
    openRequests: own
      .filter((row) => row.status === 'REQUESTED')
      .map(({ id, locationId, items }) => ({
        id,
        locationId: locationId as number,
        reason: 'CHANGED_MIND',
        items,
      })),
  };
  return answer(route, 200, order);
}

/** Answers `/v1/admin/returns`: the board, a counter return, and its two steps by two people. */
function answerReturns(route: Route, world: World, path: string) {
  const request = route.request();
  if (path.includes('/pos/orders/')) return answerLookUp(route, world, path);
  if (request.method() === 'GET') {
    const mine = world.returns.filter(
      (row) =>
        reaches(world, row.locationId) || reaches(world, row.orderLocationId)
    );
    return answer(route, 200, pageOf(mine.toReversed()));
  }
  const body = request.postDataJSON() as Record<string, never>;
  if (path.endsWith('/pos')) {
    const waiting = world.returns.find(
      (row) =>
        row.orderNumber === body.orderNumber &&
        row.status === 'REQUESTED' &&
        row.locationId !== body.locationId
    );
    if (waiting) {
      waiting.locationId = body.locationId;
      return answer(route, 200, waiting);
    }
    const row = returned({
      id: world.returns.length + 1,
      orderNumber: body.orderNumber,
      reason: body.reason,
      items: body.items,
      locationId: body.locationId,
    });
    world.returns.push(row);
    return answer(route, 201, row);
  }
  const step = /\/returns\/(\d+)\/(prepare|confirm)$/.exec(path);
  const row = world.returns.find(({ id }) => id === Number(step?.[1]));
  if (step === null || row === undefined) {
    return refuse(route, 404, 'RETURN_NOT_FOUND');
  }
  const now = new Date().toISOString();
  if (step[2] === 'prepare') {
    Object.assign(row, {
      status: 'PREPARED',
      refundMxnCents: body.refundMxnCents,
      restock: body.restock,
      preparedAt: now,
    });
    world.preparedBy.set(row.id, world.me.id);
    return answer(route, 200, row);
  }
  if (world.preparedBy.get(row.id) === world.me.id) {
    return refuse(route, 403, 'DUAL_CONTROL_VIOLATION_REJECT');
  }
  Object.assign(row, { status: 'REFUNDED', confirmedAt: now });
  return answer(route, 200, row);
}

/** Answers `/v1/admin/users`: the people with their stores, a new one and a change of one. */
function answerStaff(route: Route, world: World, path: string) {
  const request = route.request();
  if (request.method() === 'GET') {
    return answer(route, 200, { items: world.staff });
  }
  const body = request.postDataJSON() as Partial<AdminUser>;
  if (request.method() === 'POST') {
    const created: AdminUser = {
      id: ROSA.id,
      email: body.email ?? '',
      fullName: body.fullName ?? '',
      roles: body.roles ?? [],
      isActive: true,
      totpEnabled: false,
      createdAt: '2026-12-25T16:00:00.000Z',
      locationIds: body.locationIds,
    };
    world.staff.push(created);
    return answer(route, 201, created);
  }
  const person = world.staff.find(({ id }) => path.endsWith(id));
  if (person === undefined) return refuse(route, 404, 'USER_NOT_FOUND');
  Object.assign(person, body);
  return answer(route, 200, person);
}

/** Puts the world in front of the account API of the other suites. */
async function openWorld(page: Page, world: World) {
  await mockAccountApi(page, { signedIn: 'owner' });
  await page.route('https://apiv1.yekora.mx/v1/**', (route) => {
    const request = route.request();
    if (request.method() === 'OPTIONS') return answer(route, 200, {});
    const url = new URL(request.url());
    const path = url.pathname;
    if (path === '/v1/account/me') {
      const { id, name, roles, permissions } = world.me;
      return answer(route, 200, {
        id,
        email: `${id.slice(-2)}@example.test`,
        fullName: name,
        roles,
        permissions,
        phone: null,
        addresses: [],
      });
    }
    if (path.startsWith('/v1/admin/locations')) {
      return answerStores(route, world, path);
    }
    if (path.startsWith('/v1/admin/inventory/')) {
      return answerInventory(route, world, url);
    }
    if (path.startsWith('/v1/admin/returns')) {
      return answerReturns(route, world, path);
    }
    if (path.startsWith('/v1/admin/users')) {
      return answerStaff(route, world, path);
    }
    return route.fallback();
  });
}

/** Signs a person in and opens a path of the area, as a click inside the page would. */
async function enter(page: Page, world: World, who: Person, path: string) {
  world.me = who;
  await page.goto('/cuenta/');
  await expect(
    page.getByRole('main').getByText(`Hola, ${who.name}`)
  ).toBeVisible();
  await openAccountPath(page, path);
  // Each console is a chunk of its own: it arrives before anything in it is judged.
  const main = page.getByRole('main');
  await expect(main.getByRole('heading', { level: 2 }).first()).toBeVisible({
    timeout: 20_000,
  });
  return main;
}

// Every person who takes a turn opens the area again, up to three times in one test.
test.describe.configure({ timeout: 90_000 });

test('an address of the area waits for the session, not for the greeting kept in the tab (FC 135 T1.2)', async ({
  page,
}) => {
  const world = newWorld([{ ...BODEGA }, { ...STORE_1 }]);
  await openWorld(page, world);
  // The first visit leaves the greeting in the cache of the tab.
  await enter(page, world, OWNER, '/cuenta/tiendas/');
  await page.route('**/v1/account/me', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 600));
    return route.fallback();
  });
  await page.goto('/cuenta/');
  // The skeleton already greets while nobody confirmed the session.
  await expect(
    page.locator('[data-session-skeleton]').getByText(/^Hola, /)
  ).toBeVisible();
  await openAccountPath(page, '/cuenta/tiendas/');
  await expect(page).toHaveURL(/\/cuenta\/tiendas\/$/);
  await expect(
    page.getByRole('main').getByRole('form', { name: 'Agregar una tienda' })
  ).toBeVisible({ timeout: 20_000 });
});

test('the owner adds a second store, switches it on, invites someone to work in it and changes their stores (FC 131)', async ({
  page,
}) => {
  const world = newWorld([{ ...BODEGA }, { ...STORE_1 }]);
  await openWorld(page, world);
  let main = await enter(page, world, OWNER, '/cuenta/tiendas/');
  const form = main.getByRole('form', { name: 'Agregar una tienda' });
  await form.getByLabel('Nombre').fill('Tienda Dos');
  await form.getByLabel('Clave').fill('tienda_2');
  await form.getByRole('button', { name: 'Agregar tienda' }).click();
  await expect(
    main.getByText(/Tienda Dos quedó agregada y apagada/)
  ).toBeVisible();
  await main.getByRole('button', { name: 'Encender: Tienda Dos' }).click();
  await main.getByRole('button', { name: 'Sí, continuar' }).click();
  await expect(
    main.getByText('Listo. Tienda Dos quedó encendida.')
  ).toBeVisible();
  await expect(
    main.getByRole('button', { name: 'Apagar: Tienda Dos' })
  ).toBeVisible();
  expect(world.stores.at(-1)).toMatchObject({
    code: 'TIENDA_2',
    isActive: true,
    isWebFulfillment: false,
  });

  main = await enter(page, world, OWNER, '/cuenta/usuarios/');
  await main.getByLabel('Nombre').fill('Rosa Dos');
  await main.getByLabel('Correo').fill('rosa@example.test');
  await main.getByRole('checkbox', { name: 'Vendedor' }).check();
  const invite = main.getByRole('button', { name: 'Enviar invitación' });
  await invite.click();
  await expect(main.getByText('Elige al menos una tienda.')).toBeVisible();
  expect(world.staff).toHaveLength(0);
  await main
    .getByRole('group', { name: 'Tiendas donde trabaja' })
    .getByRole('checkbox', { name: 'Tienda Dos' })
    .check();
  await invite.click();
  await expect(main.getByText(/^Listo. Invitamos a Rosa Dos/)).toBeVisible();
  expect(world.staff[0].locationIds).toEqual([STORE_2.id]);

  // Her stores come ticked, so adding one never takes the other away.
  await main.getByRole('button', { name: 'Cambiar tiendas: Rosa Dos' }).click();
  const stores = main.getByRole('group', { name: 'Tiendas de Rosa Dos' });
  await expect(
    stores.getByRole('checkbox', { name: 'Tienda Dos' })
  ).toBeChecked();
  await stores.getByRole('checkbox', { name: 'Tienda Uno' }).check();
  await main.getByRole('button', { name: 'Guardar tiendas' }).click();
  await expect(
    main.getByText('Listo. Quedaron guardadas las tiendas de Rosa Dos.')
  ).toBeVisible();
  expect(world.staff[0].locationIds).toEqual([STORE_1.id, STORE_2.id]);
});

test('merchandise goes from one store to another and arrives with units missing (FC 131)', async ({
  page,
}) => {
  const world = newWorld([{ ...BODEGA }, { ...STORE_1 }, { ...STORE_2 }]);
  await openWorld(page, world);
  // The second store asks the first one, whose stock it does not see.
  let main = await enter(page, world, ROSA, '/cuenta/inventario/');
  await main.getByRole('tab', { name: 'Traspasos' }).click();
  await main.getByRole('button', { name: 'Pedir traspaso' }).click();
  const form = main.getByRole('form', { name: 'Pedir un traspaso' });
  await form.getByLabel('De qué tienda sale').selectOption('Tienda Uno');
  await form.getByLabel('A qué tienda llega').selectOption('Tienda Dos');
  await form.getByRole('searchbox', { name: 'Buscar producto' }).fill('E2E');
  await form.getByRole('button', { name: 'Agregar: E2E-0001' }).click();
  await expect(form.getByText(/disponibles:/)).toHaveCount(0);
  await form.getByLabel('Piezas de E2E-0001').fill('5');
  await form.getByLabel('Motivo del traspaso').fill('Surtir el fin de semana');
  await form.getByRole('button', { name: 'Pedir traspaso' }).click();
  await expect(main.getByText(/Quedó pedido el traspaso #1/)).toBeVisible();
  await expect(
    main.getByText('Falta que Tienda Uno envíe la mercancía.', { exact: true })
  ).toBeVisible();

  // The first store sends it, and whoever sent it only waits.
  main = await enter(page, world, LUIS, '/cuenta/inventario/');
  await main.getByRole('tab', { name: 'Traspasos' }).click();
  await main.getByRole('button', { name: 'Enviar mercancía' }).click();
  await main.getByRole('button', { name: 'Sí, continuar' }).click();
  await expect(main.getByText(/va en camino a Tienda Dos/)).toBeVisible();
  await expect(
    main.getByText('Falta que Tienda Dos reciba la mercancía.')
  ).toBeVisible();
  expect(world.stock.get(STORE_1.id)).toBe(5);

  // Three of the five arrive: the count asks why, and warns against recording it twice.
  main = await enter(page, world, ROSA, '/cuenta/inventario/');
  await main.getByRole('tab', { name: 'Traspasos' }).click();
  await main.getByRole('button', { name: 'Recibir mercancía' }).click();
  const receive = main.getByRole('form', { name: 'Recibir el traspaso #1' });
  const submit = receive.getByRole('button', { name: 'Confirmar lo recibido' });
  await receive.getByLabel('Piezas que llegaron de E2E-0001').fill('3');
  await expect(submit).toBeDisabled();
  await receive
    .getByLabel('Por qué faltan piezas')
    .fill('La caja llegó abierta');
  await submit.click();
  await expect(main.getByText(/quedó recibido con faltante/)).toBeVisible();
  await expect(main.getByText(/llegaron 3 de 5/)).toBeVisible();
  await expect(main.getByText(/No registres una merma/)).toBeVisible();
  expect(world.stock.get(STORE_1.id)).toBe(5);
  expect(world.stock.get(STORE_2.id)).toBe(3);
});

test('a store takes back in cash what another one sold, prepared and confirmed by two people (FC 131)', async ({
  page,
}) => {
  const world = newWorld([{ ...BODEGA }, { ...STORE_1 }, { ...STORE_2 }]);
  await openWorld(page, world);
  let main = await enter(page, world, ROSA, '/cuenta/devoluciones/');
  await main.getByRole('button', { name: 'Devolución de mostrador' }).click();
  const form = main.getByRole('region', { name: 'Devolución de mostrador' });
  await expect(form.getByText('Tienda: Tienda Dos')).toBeVisible();
  await form
    .getByLabel('Número de pedido del comprobante')
    .fill('YEK-2026-E2E00001');
  await form.getByRole('button', { name: 'Buscar pedido' }).click();
  await expect(form.getByText('Clave: E2E-0001')).toBeVisible();
  await form.getByLabel('Mochila de prueba').check();
  await form.getByLabel('Motivo').selectOption('CHANGED_MIND');
  await form.getByRole('button', { name: 'Crear solicitud' }).click();
  await expect(
    main.getByText(/Quedó creada la solicitud de devolución/)
  ).toBeVisible();
  await expect(main.getByText('Recibe: Tienda Dos')).toBeVisible();
  await expect(main.getByText('Vendió: Tienda Uno')).toBeVisible();
  await main.getByRole('button', { name: 'Preparar reembolso' }).click();
  await main.getByLabel('Monto a reembolsar (MXN)').fill('1160');
  await main.getByRole('button', { name: 'Preparar reembolso' }).click();
  await expect(main.getByText(/otra persona debe confirmarlo/)).toBeVisible();

  // The store that sold it sees the return and is told whose step it is.
  main = await enter(page, world, LUIS, '/cuenta/devoluciones/');
  await expect(
    main.getByText(
      'Este paso le toca a Tienda Dos, la tienda que recibió la mercancía.'
    )
  ).toBeVisible();
  await expect(
    main.getByRole('button', { name: 'Confirmar reembolso' })
  ).toHaveCount(0);

  main = await enter(page, world, OWNER, '/cuenta/devoluciones/');
  await main.getByRole('button', { name: 'Confirmar reembolso' }).click();
  await expect(main.getByText('En efectivo, de la caja abierta')).toBeVisible();
  await main.getByRole('button', { name: 'Confirmar reembolso' }).click();
  await expect(main.getByText(/quedó reembolsado por/)).toBeVisible();
  expect(world.returns[0].status).toBe('REFUNDED');
});

test('a request the buyer made for one store is received in the one they came to (FC 145)', async ({
  page,
}) => {
  const world = newWorld([{ ...BODEGA }, { ...STORE_1 }, { ...STORE_2 }]);
  world.returns.push(returned({ locationId: STORE_1.id }));
  await openWorld(page, world);
  const main = await enter(page, world, ROSA, '/cuenta/devoluciones/');
  await main.getByRole('button', { name: 'Devolución de mostrador' }).click();
  const form = main.getByRole('region', { name: 'Devolución de mostrador' });
  await form
    .getByLabel('Número de pedido del comprobante')
    .fill('yek-2026-e2e00001');
  await form.getByRole('button', { name: 'Buscar pedido' }).click();
  await expect(
    form.getByText(/La solicitud espera en Tienda Uno: 1 × E2E-0001/)
  ).toBeVisible();
  // Nothing is left to choose, and the page fits a phone.
  await expect(
    form.getByRole('button', { name: 'Crear solicitud' })
  ).toHaveCount(0);
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth
    )
  ).toBeLessThanOrEqual(0);
  await form.getByRole('button', { name: 'Recibir aquí' }).click();
  await expect(main.getByText(/ya está en esta tienda/)).toBeVisible();
  await expect(main.getByText('Recibe: Tienda Dos')).toBeVisible();
  expect(world.returns).toHaveLength(1);
});

test('a refund on the terminal waits for the store that charged the sale (FC 131)', async ({
  page,
}) => {
  const world = newWorld([{ ...BODEGA }, { ...STORE_1 }, { ...STORE_2 }]);
  world.returns.push(
    returned({
      status: 'PREPARED',
      expectedRefundMethod: 'TERMINAL',
      fullOrderOnly: true,
      orderTotalMxnCents: 116000,
      cancelledCardExceptionAllowed: false,
      refundMxnCents: 116000,
      restock: true,
      preparedAt: '2026-12-20T17:00:00.000Z',
    })
  );
  world.preparedBy.set(1, ROSA.id);
  await openWorld(page, world);
  let main = await enter(page, world, ROSA, '/cuenta/devoluciones/');
  await expect(
    main.getByText(
      'El reembolso en la terminal le toca a Tienda Uno, la tienda que hizo el cobro.'
    )
  ).toBeVisible();
  await expect(
    main.getByRole('button', { name: 'Confirmar reembolso' })
  ).toHaveCount(0);

  main = await enter(page, world, LUIS, '/cuenta/devoluciones/');
  await main.getByRole('button', { name: 'Confirmar reembolso' }).click();
  await main
    .getByLabel('Folio de la devolución en la terminal')
    .fill('DEV-000123');
  await main.getByRole('button', { name: 'Confirmar reembolso' }).click();
  await expect(main.getByText(/quedó reembolsado por/)).toBeVisible();
  expect(world.returns[0].status).toBe('REFUNDED');
});
